from datetime import datetime, timedelta
from typing import Any

import os
from dotenv import load_dotenv
load_dotenv()

import pytz
import logging

logger = logging.getLogger("server.db")

# Force local db_adapter if REPLIT_DB_URL is missing (Local environment)
if not os.environ.get("REPLIT_DB_URL"):
    from server.db_adapter import db
    logger.info("Using local SQLite database (db_adapter).")
else:
    try:
        from replit import db
        logger.info("Using Replit Database.")
    except (ImportError, RuntimeError) as e:
        from server.db_adapter import db
        logger.warning(f"Failed to load Replit DB, falling back to SQLite: {e}")

NY_TZ = pytz.timezone("America/New_York")

USAGE_PREFIX = "usage:"
TIER_PREFIX = "tier:"

FREE_TIER = "free"
PRO_TIER = "pro"
PRO_PLUS_TIER = "proplus"

# Legacy value kept for backward-compat (old rows stored "paid")
_LEGACY_PAID_TIER = "paid"

# Per-tier daily call limits (content generation)
DAILY_CALL_LIMITS: dict[str, int] = {
    FREE_TIER: 5,
    PRO_TIER: 30,
    PRO_PLUS_TIER: 50,
    _LEGACY_PAID_TIER: 30,  # treat old "paid" rows same as pro
}

# Per-tier daily Verify Facts limits (free = blocked entirely)
VERIFY_DAILY_LIMITS: dict[str, int] = {
    FREE_TIER: 0,
    PRO_TIER: 3,
    PRO_PLUS_TIER: 5,
    _LEGACY_PAID_TIER: 3,
}

# Per-tier daily Photo Analysis limits (vision API)
PHOTO_DAILY_LIMITS: dict[str, int] = {
    FREE_TIER: 5,
    PRO_TIER: 30,
    PRO_PLUS_TIER: 50,
    _LEGACY_PAID_TIER: 30,
}

# Per-tier daily Link Analysis limits (web pages + YouTube)
LINK_DAILY_LIMITS: dict[str, int] = {
    FREE_TIER: 3,
    PRO_TIER: 30,
    PRO_PLUS_TIER: 50,
    _LEGACY_PAID_TIER: 30,
}

# Maximum YouTube duration (seconds) allowed for the Pro tier.
# Pro Plus has no duration cap.  Free is blocked from YouTube entirely.
LINK_YOUTUBE_PRO_MAX_SECONDS = 30 * 60

# Per-tier daily Attach File limits. 0 = unlimited (Pro Plus).
FILE_DAILY_LIMITS: dict[str, int] = {
    FREE_TIER: 5,
    PRO_TIER: 30,
    PRO_PLUS_TIER: 0,  # unlimited
    _LEGACY_PAID_TIER: 30,
}

# Per-tier per-file size cap in megabytes.
FILE_SIZE_MB_LIMITS: dict[str, int] = {
    FREE_TIER: 10,
    PRO_TIER: 25,
    PRO_PLUS_TIER: 50,
    _LEGACY_PAID_TIER: 25,
}

# Per-tier PDF page cap (applies to PDFs only).
FILE_PAGE_LIMITS: dict[str, int] = {
    FREE_TIER: 30,
    PRO_TIER: 100,
    PRO_PLUS_TIER: 300,
    _LEGACY_PAID_TIER: 100,
}

# Pro Plus "Answer with Sonnet" daily quota. Free/Pro cannot request Sonnet
# on demand at all; Pro Plus gets 20 manual Sonnet chat replies per day,
# above and beyond the automatic Sonnet routing applied to multimodal
# / Mock Exam / large-document scenarios.
SONNET_DAILY_LIMITS: dict[str, int] = {
    FREE_TIER: 0,
    PRO_TIER: 0,
    PRO_PLUS_TIER: 20,
    _LEGACY_PAID_TIER: 0,
}

FREE_DAILY_COST_LIMIT = 0.06

# Invisible circuit-breaker: once a single user's estimated monthly API
# spend crosses this threshold, Sonnet requests silently downgrade to
# Haiku for the rest of the calendar month.  No UI surface — purely a
# cost safety net.
MONTHLY_COST_CIRCUIT_BREAKER_USD = 20.0
MONTHLY_COST_PREFIX = "monthly_cost:"


def now_ny() -> datetime:
    return datetime.now(NY_TZ)


def seconds_until_next_midnight_ny() -> float:
    now = now_ny()
    tomorrow = (now + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return (tomorrow - now).total_seconds()


def _usage_key(user_id: str) -> str:
    return f"{USAGE_PREFIX}{user_id}"


def _tier_key(user_id: str) -> str:
    return f"{TIER_PREFIX}{user_id}"


def get_user_tier(user_id: str) -> str:
    import os
    dev_tier = os.environ.get("DEV_TIER", "").strip().lower()
    if dev_tier in (FREE_TIER, PRO_TIER, PRO_PLUS_TIER):
        return dev_tier
    return str(db.get(_tier_key(user_id), FREE_TIER))


def set_user_tier(user_id: str, tier: str) -> None:
    if tier not in (FREE_TIER, PRO_TIER, PRO_PLUS_TIER, _LEGACY_PAID_TIER):
        raise ValueError(f"Unknown tier: {tier}")
    db[_tier_key(user_id)] = tier


def get_daily_call_limit(tier: str) -> int:
    return DAILY_CALL_LIMITS.get(tier, DAILY_CALL_LIMITS[FREE_TIER])


def get_verify_daily_limit(tier: str) -> int:
    return VERIFY_DAILY_LIMITS.get(tier, 0)


def get_photo_daily_limit(tier: str) -> int:
    return PHOTO_DAILY_LIMITS.get(tier, PHOTO_DAILY_LIMITS[FREE_TIER])


def get_link_daily_limit(tier: str) -> int:
    return LINK_DAILY_LIMITS.get(tier, LINK_DAILY_LIMITS[FREE_TIER])


def get_file_daily_limit(tier: str) -> int:
    """Return the daily file-upload limit for *tier*. 0 means unlimited."""
    return FILE_DAILY_LIMITS.get(tier, FILE_DAILY_LIMITS[FREE_TIER])


def get_file_size_mb_limit(tier: str) -> int:
    return FILE_SIZE_MB_LIMITS.get(tier, FILE_SIZE_MB_LIMITS[FREE_TIER])


def get_file_page_limit(tier: str) -> int:
    return FILE_PAGE_LIMITS.get(tier, FILE_PAGE_LIMITS[FREE_TIER])


def _empty_usage_record() -> dict[str, Any]:
    return {
        "daily_calls": 0,
        "daily_cost": 0.0,
        "verify_calls": 0,
        "photo_calls": 0,
        "link_calls": 0,
        "file_calls": 0,
        "sonnet_calls": 0,
    }


def _normalize_record(record: dict[str, Any] | None) -> dict[str, Any]:
    rec = record or {}
    return {
        "daily_calls": int(rec.get("daily_calls", 0)),
        "daily_cost": float(rec.get("daily_cost", 0.0)),
        "verify_calls": int(rec.get("verify_calls", 0)),
        "photo_calls": int(rec.get("photo_calls", 0)),
        "link_calls": int(rec.get("link_calls", 0)),
        "file_calls": int(rec.get("file_calls", 0)),
        "sonnet_calls": int(rec.get("sonnet_calls", 0)),
    }


def get_sonnet_daily_limit(tier: str) -> int:
    return SONNET_DAILY_LIMITS.get(tier, 0)


def get_sonnet_count(user_id: str) -> int:
    record = db.get(_usage_key(user_id))
    if record is None:
        return 0
    return int(record.get("sonnet_calls", 0))


def increment_sonnet_usage(user_id: str) -> int:
    """Increment the Pro Plus per-day Sonnet quota counter."""
    rec = _normalize_record(db.get(_usage_key(user_id)))
    rec["sonnet_calls"] += 1
    db[_usage_key(user_id)] = rec
    return rec["sonnet_calls"]


def _monthly_cost_key(user_id: str) -> str:
    return f"{MONTHLY_COST_PREFIX}{user_id}:{now_ny().strftime('%Y-%m')}"


def get_monthly_cost(user_id: str) -> float:
    return float(db.get(_monthly_cost_key(user_id), 0.0))


def increment_monthly_cost(user_id: str, cost: float) -> float:
    """Accumulate per-user monthly API spend used by the invisible circuit
    breaker.  Stored under a YYYY-MM-keyed entry so the counter naturally
    rolls over each month without an explicit cron."""
    if cost <= 0:
        return get_monthly_cost(user_id)
    key = _monthly_cost_key(user_id)
    new_total = float(db.get(key, 0.0)) + float(cost)
    db[key] = new_total
    return new_total


def get_user_usage(user_id: str) -> dict[str, Any]:
    record = db.get(_usage_key(user_id))
    if record is None:
        record = _empty_usage_record()
        db[_usage_key(user_id)] = record
    rec = _normalize_record(record)
    tier = get_user_tier(user_id)
    now = now_ny()
    tomorrow_midnight = (now + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    reset_at = int(tomorrow_midnight.timestamp())
    return {
        "user_id": user_id,
        "tier": tier,
        "daily_calls": rec["daily_calls"],
        "daily_cost": rec["daily_cost"],
        "daily_call_limit": get_daily_call_limit(tier),
        "verify_calls": rec["verify_calls"],
        "verify_daily_limit": get_verify_daily_limit(tier),
        "photo_calls": rec["photo_calls"],
        "photo_daily_limit": get_photo_daily_limit(tier),
        "link_calls": rec["link_calls"],
        "link_daily_limit": get_link_daily_limit(tier),
        "file_calls": rec["file_calls"],
        "file_daily_limit": get_file_daily_limit(tier),
        "file_size_mb_limit": get_file_size_mb_limit(tier),
        "file_page_limit": get_file_page_limit(tier),
        "sonnet_calls": rec["sonnet_calls"],
        "sonnet_daily_limit": get_sonnet_daily_limit(tier),
        "reset_at": reset_at,
    }


def increment_user_usage(user_id: str, cost: float = 0.0) -> dict[str, Any]:
    rec = _normalize_record(db.get(_usage_key(user_id)))
    rec["daily_calls"] += 1
    rec["daily_cost"] += float(cost)
    db[_usage_key(user_id)] = rec
    # Mirror into the monthly counter used by the invisible circuit breaker.
    try:
        increment_monthly_cost(user_id, float(cost))
    except Exception:
        pass
    tier = get_user_tier(user_id)
    return {
        "user_id": user_id,
        "tier": tier,
        "daily_calls": rec["daily_calls"],
        "daily_cost": rec["daily_cost"],
        "daily_call_limit": get_daily_call_limit(tier),
        "verify_calls": rec["verify_calls"],
        "verify_daily_limit": get_verify_daily_limit(tier),
        "photo_calls": rec["photo_calls"],
        "photo_daily_limit": get_photo_daily_limit(tier),
        "link_calls": rec["link_calls"],
        "link_daily_limit": get_link_daily_limit(tier),
        "file_calls": rec["file_calls"],
        "file_daily_limit": get_file_daily_limit(tier),
        "sonnet_calls": rec["sonnet_calls"],
        "sonnet_daily_limit": get_sonnet_daily_limit(tier),
    }


def increment_file_usage(user_id: str) -> int:
    """Increment file_calls counter and return the new count."""
    rec = _normalize_record(db.get(_usage_key(user_id)))
    rec["file_calls"] += 1
    db[_usage_key(user_id)] = rec
    return rec["file_calls"]


def get_file_count(user_id: str) -> int:
    record = db.get(_usage_key(user_id))
    if record is None:
        return 0
    return int(record.get("file_calls", 0))


def increment_link_usage(user_id: str) -> int:
    """Increment link_calls counter and return the new count."""
    rec = _normalize_record(db.get(_usage_key(user_id)))
    rec["link_calls"] += 1
    db[_usage_key(user_id)] = rec
    return rec["link_calls"]


def get_link_count(user_id: str) -> int:
    record = db.get(_usage_key(user_id))
    if record is None:
        return 0
    return int(record.get("link_calls", 0))


def increment_verify_usage(user_id: str) -> int:
    """Increment verify_calls counter and return the new count."""
    rec = _normalize_record(db.get(_usage_key(user_id)))
    rec["verify_calls"] += 1
    db[_usage_key(user_id)] = rec
    return rec["verify_calls"]


def get_verify_count(user_id: str) -> int:
    record = db.get(_usage_key(user_id))
    if record is None:
        return 0
    return int(record.get("verify_calls", 0))


def increment_photo_usage(user_id: str) -> int:
    """Increment photo_calls counter and return the new count."""
    rec = _normalize_record(db.get(_usage_key(user_id)))
    rec["photo_calls"] += 1
    db[_usage_key(user_id)] = rec
    return rec["photo_calls"]


def get_photo_count(user_id: str) -> int:
    record = db.get(_usage_key(user_id))
    if record is None:
        return 0
    return int(record.get("photo_calls", 0))


def reset_user_usage(user_id: str) -> None:
    db[_usage_key(user_id)] = _empty_usage_record()


def reset_all_usage() -> int:
    count = 0
    for key in list(db.keys()):
        if key.startswith(USAGE_PREFIX):
            db[key] = _empty_usage_record()
            count += 1
    return count


# ── Attachments (persisted file context for multi-turn reuse) ─────────────
# Stored so the parsed text can be re-injected into later generate/chat
# turns without re-uploading, and so the same text is guaranteed to land
# inside a cacheable system-prefix block on Anthropic.

ATTACH_PREFIX = "attach:"
_ATTACH_TTL_SECONDS = 24 * 60 * 60  # 24 h
_ATTACH_MAX_TEXT_CHARS = 200_000    # hard cap stored per attachment


def _attach_key(user_id: str, attachment_id: str) -> str:
    return f"{ATTACH_PREFIX}{user_id}:{attachment_id}"


def save_attachment(
    user_id: str,
    attachment_id: str,
    *,
    filename: str,
    kind: str,
    text: str,
    meta: dict[str, Any] | None = None,
) -> None:
    """Persist a parsed attachment so later turns can reuse it.

    Text is truncated to ``_ATTACH_MAX_TEXT_CHARS``. The record carries an
    ISO created_at used for TTL on read.
    """
    db[_attach_key(user_id, attachment_id)] = {
        "filename": filename or "",
        "kind": kind or "",
        "text": (text or "")[:_ATTACH_MAX_TEXT_CHARS],
        "meta": meta or {},
        "created_at": datetime.utcnow().isoformat(),
    }


def get_attachment(user_id: str, attachment_id: str) -> dict[str, Any] | None:
    """Return a saved attachment dict or ``None`` if missing/expired."""
    if not attachment_id:
        return None
    key = _attach_key(user_id, attachment_id)
    raw = db.get(key)
    if raw is None:
        return None
    rec = dict(raw) if not isinstance(raw, dict) else raw
    created = rec.get("created_at", "")
    try:
        age = (datetime.utcnow() - datetime.fromisoformat(created)).total_seconds()
    except (TypeError, ValueError):
        age = _ATTACH_TTL_SECONDS + 1
    if age > _ATTACH_TTL_SECONDS:
        try:
            del db[key]
        except Exception:
            pass
        return None
    return rec
