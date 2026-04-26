import os

from fastapi import Depends, Header, HTTPException, status

from server.db import (
    FREE_DAILY_COST_LIMIT,
    FREE_TIER,
    get_daily_call_limit,
    get_user_tier,
    get_user_usage,
)
from server.ratelimit import MIN_INTERVAL_SECONDS, check_and_record


async def get_current_user(x_mindbloom_user_id: str | None = Header(default=None)) -> str:
    if not x_mindbloom_user_id:
        # Local development fallback
        if os.environ.get("REPLIT_DB_URL") is None:
            return "local-dev-user"
            
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-MindBloom-User-Id header",
        )
    return x_mindbloom_user_id


async def enforce_budget(user_id: str = Depends(get_current_user)) -> str:
    """Block users that exceed their tier's daily call limit or the 8-second
    per-user rate limit. Cost gate applies only to the Free tier."""
    allowed, retry_after = await check_and_record(user_id)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "error": "rate_limited",
                "message": (
                    f"Please wait {retry_after:.1f}s before sending another "
                    f"request (limit: 1 per {MIN_INTERVAL_SECONDS:.0f}s)."
                ),
                "retry_after": retry_after,
            },
            headers={"Retry-After": str(int(retry_after) + 1)},
        )

    # TEST_UNLIMITED=1 bypasses all quota checks (for development testing only)
    if os.environ.get("TEST_UNLIMITED", "").strip() in {"1", "true", "yes"}:
        return user_id

    tier = get_user_tier(user_id)
    usage = get_user_usage(user_id)
    daily_limit = get_daily_call_limit(tier)

    if usage["daily_calls"] >= daily_limit:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": "daily_call_limit_reached",
                "message": (
                    f"Daily call limit reached "
                    f"({usage['daily_calls']}/{daily_limit}) for {tier} tier."
                ),
                "usage": usage,
            },
        )

    # Extra cost gate for free tier
    if tier == FREE_TIER and usage["daily_cost"] >= FREE_DAILY_COST_LIMIT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "error": "free_tier_cost_limit_reached",
                "message": (
                    f"Free tier daily cost limit reached "
                    f"(${usage['daily_cost']:.4f}/${FREE_DAILY_COST_LIMIT:.2f})."
                ),
                "usage": usage,
            },
        )

    return user_id
