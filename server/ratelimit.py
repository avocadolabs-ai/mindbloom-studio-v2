"""Per-user in-memory rate limiter.

A request is allowed if the time since the user's last accepted request is at
least ``MIN_INTERVAL_SECONDS``. The check + update is performed under an
``asyncio.Lock`` so two requests racing in the same event loop can't both pass.
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

MIN_INTERVAL_SECONDS: float = 8.0


@dataclass
class _Hit:
    timestamp: float


_hits: dict[str, _Hit] = {}
_lock = asyncio.Lock()


async def check_and_record(user_id: str) -> tuple[bool, float]:
    """Return ``(allowed, retry_after_seconds)`` for ``user_id``.

    On ``allowed=True`` the user's last-call timestamp is updated. On
    ``allowed=False`` the timestamp is left untouched so subsequent rejected
    requests don't keep extending the cooldown.
    """
    now = time.monotonic()
    async with _lock:
        prev = _hits.get(user_id)
        if prev is not None:
            elapsed = now - prev.timestamp
            if elapsed < MIN_INTERVAL_SECONDS:
                return False, MIN_INTERVAL_SECONDS - elapsed
        _hits[user_id] = _Hit(timestamp=now)
        return True, 0.0


def reset(user_id: str | None = None) -> None:
    """Test helper to clear rate-limit state."""
    if user_id is None:
        _hits.clear()
    else:
        _hits.pop(user_id, None)
