"""Per-user generation history (the 'Seed Vault').

Each item is stored under ``hist:<user_id>:<id>`` and an index list lives at
``hist_idx:<user_id>`` (newest first). We cap the per-user list at
``MAX_PER_USER`` and prune the oldest entries on insert.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import asdict, dataclass
from typing import Any, Literal

from replit import db

ITEM_PREFIX = "hist:"
INDEX_PREFIX = "hist_idx:"
MAX_PER_USER = 50
PREVIEW_CHARS = 200

# ── Route counters (Task #34) ───────────────────────────────────────────────
# Aggregate per-day counters of which scenario each generation resolved to,
# plus (for Smart Auto) the router's chosen sub-scenario. No PII is stored.
ROUTE_COUNTER_PREFIX = "route_counters:"
ROUTE_COUNTER_DAYS_KEY = "route_counter_days"
ROUTE_COUNTER_KEEP_DAYS = 30


def _today_utc() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())


def record_route(scenario: str, agent_route: str | None = None) -> None:
    """Bump aggregate counters for a single generation request.

    ``scenario`` is the resolved user-visible mode (deep_learn / url / photo /
    exam / inspire / work / idea / smart_auto / file). ``agent_route`` is only
    set for Smart Auto and is the planner's chosen sub-scenario.

    Failures are swallowed: counters must never break a generation.
    """
    try:
        day = _today_utc()
        key = f"{ROUTE_COUNTER_PREFIX}{day}"
        counters = dict(db.get(key) or {})
        sk = f"scenario:{scenario or 'unknown'}"
        counters[sk] = int(counters.get(sk, 0)) + 1
        if agent_route:
            ak = f"agent_route:{agent_route}"
            counters[ak] = int(counters.get(ak, 0)) + 1
        db[key] = counters

        days = [str(x) for x in (db.get(ROUTE_COUNTER_DAYS_KEY) or [])]
        if day not in days:
            days.insert(0, day)
            # Prune old days and their counter blobs.
            if len(days) > ROUTE_COUNTER_KEEP_DAYS:
                for old in days[ROUTE_COUNTER_KEEP_DAYS:]:
                    try:
                        del db[f"{ROUTE_COUNTER_PREFIX}{old}"]
                    except KeyError:
                        pass
                days = days[:ROUTE_COUNTER_KEEP_DAYS]
            db[ROUTE_COUNTER_DAYS_KEY] = days
    except Exception:
        pass


def get_route_counters(days: int = 7) -> dict[str, Any]:
    """Return per-day counters for the most recent ``days`` (newest first)."""
    days = max(1, min(int(days or 7), ROUTE_COUNTER_KEEP_DAYS))
    known = [str(x) for x in (db.get(ROUTE_COUNTER_DAYS_KEY) or [])][:days]
    out: list[dict[str, Any]] = []
    totals: dict[str, int] = {}
    for d in known:
        raw = db.get(f"{ROUTE_COUNTER_PREFIX}{d}") or {}
        counters = {str(k): int(v) for k, v in dict(raw).items()}
        for k, v in counters.items():
            totals[k] = totals.get(k, 0) + v
        out.append({"day": d, "counters": counters})
    return {"days": out, "totals": totals}


@dataclass
class HistoryItem:
    id: str
    user_id: str
    scenario: Literal["work", "exam", "idea"]
    lang: Literal["zh", "en"]
    source_preview: str
    result_text: str
    created_at_ms: int


def _item_key(user_id: str, item_id: str) -> str:
    return f"{ITEM_PREFIX}{user_id}:{item_id}"


def _idx_key(user_id: str) -> str:
    return f"{INDEX_PREFIX}{user_id}"


def _load_index(user_id: str) -> list[str]:
    raw = db.get(_idx_key(user_id)) or []
    return [str(x) for x in raw]


def _save_index(user_id: str, ids: list[str]) -> None:
    db[_idx_key(user_id)] = ids


def add_item(
    user_id: str,
    scenario: str,
    lang: str,
    source_text: str,
    result_text: str,
) -> HistoryItem:
    item = HistoryItem(
        id=uuid.uuid4().hex[:12],
        user_id=user_id,
        scenario=scenario,  # type: ignore[arg-type]
        lang=lang,  # type: ignore[arg-type]
        source_preview=(source_text or "")[:PREVIEW_CHARS],
        result_text=result_text or "",
        created_at_ms=int(time.time() * 1000),
    )
    db[_item_key(user_id, item.id)] = asdict(item)

    ids = _load_index(user_id)
    ids.insert(0, item.id)
    # Prune
    if len(ids) > MAX_PER_USER:
        for old in ids[MAX_PER_USER:]:
            try:
                del db[_item_key(user_id, old)]
            except KeyError:
                pass
        ids = ids[:MAX_PER_USER]
    _save_index(user_id, ids)
    return item


def list_items(user_id: str, limit: int = 50) -> list[dict[str, Any]]:
    ids = _load_index(user_id)[:limit]
    out: list[dict[str, Any]] = []
    for iid in ids:
        raw = db.get(_item_key(user_id, iid))
        if not raw:
            continue
        d = dict(raw)
        # Only include preview in list view; full text on detail.
        out.append({
            "id": d["id"],
            "scenario": d["scenario"],
            "lang": d["lang"],
            "source_preview": d.get("source_preview", ""),
            "preview": (d.get("result_text") or "")[:PREVIEW_CHARS],
            "created_at_ms": d.get("created_at_ms", 0),
        })
    return out


def get_item(user_id: str, item_id: str) -> dict[str, Any] | None:
    raw = db.get(_item_key(user_id, item_id))
    return dict(raw) if raw else None


def delete_item(user_id: str, item_id: str) -> bool:
    try:
        del db[_item_key(user_id, item_id)]
    except KeyError:
        return False
    ids = _load_index(user_id)
    ids = [x for x in ids if x != item_id]
    _save_index(user_id, ids)
    return True
