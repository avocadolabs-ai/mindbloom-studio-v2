"""TRC20 (Tron) USDT/USDC payment orders.

Flow
----
1.  Client calls ``POST /api/crypto/order`` with ``{asset, plan_usd}``.
    We mint an order with a *unique* amount (base price + a per-order offset
    in the last micro-USDT digits) so that an unattended TronGrid poller can
    match the incoming transfer back to the user without on-chain memos
    (TRC20 has no memo field).

2.  Frontend shows the receive address + amount + QR code and polls
    ``GET /api/crypto/order/{order_id}`` every ``POLL_INTERVAL_SEC`` seconds.

3.  Each poll asks TronGrid for incoming TRC20 transfers to our wallet
    since the order was created and looks for one whose value matches the
    order's expected amount. If found, the order is marked ``paid`` and the
    user's tier is bumped to ``paid``.

Configuration (env vars)
------------------------
``TRC20_RECEIVE_ADDRESS``  — required, your Tron T... address.
``TRONGRID_API_KEY``       — optional, raises rate limits if set.
"""

from __future__ import annotations

import logging
import os
import secrets
import time
import uuid
from dataclasses import asdict, dataclass
from typing import Any, Literal

import httpx
from replit import db

from server.db import set_user_tier, PRO_TIER as PAID_TIER

logger = logging.getLogger("server.crypto")

ORDER_PREFIX = "order:"
ORDER_TTL_SEC = 30 * 60          # 30 minutes to pay
POLL_INTERVAL_SEC = 12           # client polling cadence (also used in UI)

# TRC20 contract addresses on Tron mainnet (both have 6 decimals).
TRC20_CONTRACTS: dict[str, str] = {
    "USDT": "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    "USDC": "TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8",
}
TRC20_DECIMALS = 6

TRONGRID_BASE = "https://api.trongrid.io"

Asset = Literal["USDT", "USDC"]


def get_receive_address() -> str | None:
    addr = os.environ.get("TRC20_RECEIVE_ADDRESS", "").strip()
    return addr or None


def _trongrid_headers() -> dict[str, str]:
    key = os.environ.get("TRONGRID_API_KEY", "").strip()
    return {"TRON-PRO-API-KEY": key} if key else {}


@dataclass
class CryptoOrder:
    order_id: str
    user_id: str
    asset: Asset
    address: str
    base_usd: float           # plan price in whole USD (e.g. 5.0)
    expected_amount: float    # base_usd + uniqueness offset, 6-decimal precision
    expected_units: int       # expected_amount expressed in 10^6 units (TRC20 raw)
    created_at_ms: int
    expires_at_ms: int
    status: Literal["pending", "paid", "expired"] = "pending"
    tx_hash: str | None = None
    paid_at_ms: int | None = None


def _key(order_id: str) -> str:
    return f"{ORDER_PREFIX}{order_id}"


def _save(order: CryptoOrder) -> None:
    db[_key(order.order_id)] = asdict(order)


def _load(order_id: str) -> CryptoOrder | None:
    raw = db.get(_key(order_id))
    if raw is None:
        return None
    data = dict(raw)
    return CryptoOrder(**data)


def _unique_offset_units() -> int:
    """A small random offset in raw TRC20 units (10^-6 USDT) ranging from
    100..999_999 (i.e., $0.000100 .. $0.999999) so two open orders almost
    never collide on amount."""
    return secrets.randbelow(900_000) + 100_000  # 100_000 .. 999_999


def create_order(user_id: str, asset: Asset, base_usd: float) -> CryptoOrder:
    address = get_receive_address()
    if not address:
        raise RuntimeError("TRC20_RECEIVE_ADDRESS is not configured")
    if asset not in TRC20_CONTRACTS:
        raise ValueError(f"Unsupported asset: {asset}")
    if base_usd <= 0:
        raise ValueError("base_usd must be positive")

    base_units = int(round(base_usd * (10 ** TRC20_DECIMALS)))
    expected_units = base_units + _unique_offset_units()
    expected_amount = expected_units / (10 ** TRC20_DECIMALS)

    now_ms = int(time.time() * 1000)
    order = CryptoOrder(
        order_id=uuid.uuid4().hex[:16],
        user_id=user_id,
        asset=asset,
        address=address,
        base_usd=float(base_usd),
        expected_amount=expected_amount,
        expected_units=expected_units,
        created_at_ms=now_ms,
        expires_at_ms=now_ms + ORDER_TTL_SEC * 1000,
    )
    _save(order)
    return order


async def _fetch_recent_transfers(asset: Asset, address: str, since_ms: int) -> list[dict[str, Any]]:
    contract = TRC20_CONTRACTS[asset]
    params = {
        "only_to": "true",
        "contract_address": contract,
        "min_timestamp": since_ms,
        "limit": 50,
    }
    url = f"{TRONGRID_BASE}/v1/accounts/{address}/transactions/trc20"
    async with httpx.AsyncClient(timeout=10.0) as c:
        r = await c.get(url, params=params, headers=_trongrid_headers())
        r.raise_for_status()
        data = r.json() or {}
        return list(data.get("data") or [])


async def check_order(order_id: str) -> CryptoOrder | None:
    """Refresh an order's status by polling TronGrid. Returns the (possibly
    updated) order, or None if it doesn't exist."""
    order = _load(order_id)
    if order is None:
        return None
    if order.status != "pending":
        return order

    now_ms = int(time.time() * 1000)
    if now_ms > order.expires_at_ms:
        order.status = "expired"
        _save(order)
        return order

    try:
        # Look back a bit before created_at to tolerate clock skew.
        transfers = await _fetch_recent_transfers(
            order.asset, order.address, order.created_at_ms - 60_000
        )
    except Exception as exc:  # network / rate-limit hiccup — just stay pending
        logger.warning("trongrid poll failed for %s: %s", order_id, exc)
        return order

    for tx in transfers:
        try:
            value = int(tx.get("value", 0))
            to_addr = tx.get("to") or ""
            if to_addr != order.address:
                continue
            if value == order.expected_units:
                order.status = "paid"
                order.tx_hash = tx.get("transaction_id")
                order.paid_at_ms = int(tx.get("block_timestamp") or now_ms)
                _save(order)
                try:
                    set_user_tier(order.user_id, PAID_TIER)
                except Exception as exc:
                    logger.exception("set_user_tier failed for %s: %s", order.user_id, exc)
                return order
        except (TypeError, ValueError):
            continue

    return order


def order_to_dict(order: CryptoOrder) -> dict[str, Any]:
    d = asdict(order)
    d["poll_interval_sec"] = POLL_INTERVAL_SEC
    d["explorer_url"] = (
        f"https://tronscan.org/#/transaction/{order.tx_hash}" if order.tx_hash else None
    )
    return d
