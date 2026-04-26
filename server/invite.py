"""Referral / invite tracking.

Storage layout
--------------
- ``ref_pending:<invitee>``  → ``<referrer>``  : referral attribution waiting
                                                  for the invitee's first
                                                  successful generation.
- ``ref_credited:<invitee>`` → ``True``         : invitee already credited
                                                  (one-time per invitee).
- ``ref_count:<referrer>:<YYYY-MM>`` → int      : how many credits this month
                                                  (cap at ``MONTHLY_CAP``).
- ``ref_total:<referrer>``  → int               : lifetime credit count.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import pytz
from replit import db

MONTHLY_CAP = 5
NY_TZ = pytz.timezone("America/New_York")


def _month_tag() -> str:
    return datetime.now(NY_TZ).strftime("%Y-%m")


def _pending_key(invitee: str) -> str:
    return f"ref_pending:{invitee}"


def _credited_key(invitee: str) -> str:
    return f"ref_credited:{invitee}"


def _count_key(referrer: str, month: str | None = None) -> str:
    return f"ref_count:{referrer}:{month or _month_tag()}"


def _total_key(referrer: str) -> str:
    return f"ref_total:{referrer}"


def track_referral(invitee: str, referrer: str) -> None:
    """Called when a new visitor lands with ``?ref=<referrer>``. Idempotent
    and never overrides a previous referrer or self-refers."""
    if not invitee or not referrer or invitee == referrer:
        return
    if db.get(_credited_key(invitee)):
        return  # already credited from a prior visit
    if db.get(_pending_key(invitee)):
        return  # don't override the first attribution
    db[_pending_key(invitee)] = referrer


def credit_if_pending(invitee: str) -> dict[str, Any] | None:
    """Called after the invitee completes their first AI generation. Returns
    a dict describing the credit if one was applied, else None."""
    if db.get(_credited_key(invitee)):
        return None
    referrer = db.get(_pending_key(invitee))
    if not referrer:
        return None
    referrer = str(referrer)

    month = _month_tag()
    cur = int(db.get(_count_key(referrer, month)) or 0)
    if cur >= MONTHLY_CAP:
        # Mark credited so we don't keep checking; monthly cap reached.
        db[_credited_key(invitee)] = True
        try:
            del db[_pending_key(invitee)]
        except KeyError:
            pass
        return {"referrer": referrer, "applied": False, "reason": "monthly_cap"}

    db[_count_key(referrer, month)] = cur + 1
    db[_total_key(referrer)] = int(db.get(_total_key(referrer)) or 0) + 1
    db[_credited_key(invitee)] = True
    try:
        del db[_pending_key(invitee)]
    except KeyError:
        pass
    return {
        "referrer": referrer,
        "applied": True,
        "month_count": cur + 1,
        "month_cap": MONTHLY_CAP,
    }


def get_stats(user_id: str) -> dict[str, Any]:
    month = _month_tag()
    return {
        "user_id": user_id,
        "month": month,
        "month_count": int(db.get(_count_key(user_id, month)) or 0),
        "month_cap": MONTHLY_CAP,
        "all_time": int(db.get(_total_key(user_id)) or 0),
    }
