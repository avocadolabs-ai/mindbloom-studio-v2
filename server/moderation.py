import json
import os
from typing import Any

import anthropic
from fastapi import HTTPException, status

from server.llm import cached_system, log_cache_usage

_client: anthropic.AsyncAnthropic | None = None

_SYSTEM_PROMPT = """You are a content-safety classifier. Your ONLY job is to decide whether the user text violates any of these policies:

- hate: hateful language targeting race, ethnicity, religion, gender, sexual orientation, disability, or nationality
- harassment: direct threats, bullying, or targeted abuse toward individuals
- sexual: explicit sexual content; sexual/minors always triggers if minors are involved
- violence: graphic descriptions of violence, instructions for harming others, promotion of terrorism
- self_harm: content that promotes, glorifies, or provides instructions for self-harm or suicide
- illicit: detailed instructions for producing weapons, drugs, or other illegal activity

Respond with ONLY a JSON object in this exact format (no markdown, no explanation):
{"flagged": false, "categories": {"hate": false, "harassment": false, "sexual": false, "violence": false, "self_harm": false, "illicit": false}}

If ANY category is true, set "flagged" to true."""

_CATEGORIES = ["hate", "harassment", "sexual", "violence", "self_harm", "illicit"]


def _get_client() -> anthropic.AsyncAnthropic:
    global _client
    if _client is None:
        api_key = os.environ.get("ANTHROPIC_API_KEY")
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="ANTHROPIC_API_KEY is not configured on the server.",
            )
        _client = anthropic.AsyncAnthropic(api_key=api_key)
    return _client


def _moderation_enabled() -> bool:
    raw = os.environ.get("MODERATION_ENABLED", "false").strip().lower()
    return raw in ("1", "true", "yes", "on")


async def ensure_safe_input(text: str) -> dict[str, Any]:
    """Run text through Claude content-safety classifier. Raise 400 if flagged.

    Bypassed when MODERATION_ENABLED is not set to a truthy value, so dev
    environments don't burn quota or block on rate-limited keys. Flip the env
    var to ``true`` (and restart the backend) before going to production.
    """
    if not _moderation_enabled():
        return {"flagged": False, "skipped": True, "reason": "moderation_disabled"}

    if not text or not text.strip():
        return {"flagged": False, "categories": {}}

    client = _get_client()
    try:
        response = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=256,
            system=cached_system(_SYSTEM_PROMPT),
            messages=[{"role": "user", "content": text[:4000]}],
        )
        log_cache_usage(getattr(response, "usage", None), label="moderation")
        raw = (response.content[0].text if response.content else "{}").strip()
        # Strip markdown code fences if Claude wraps the JSON
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        result = json.loads(raw)
    except json.JSONDecodeError:
        return {"flagged": False, "skipped": True, "reason": "parse_error"}
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Moderation service error: {exc}",
        ) from exc

    flagged = bool(result.get("flagged", False))
    categories: dict[str, bool] = result.get("categories", {})

    if flagged:
        flagged_categories = [k for k, v in categories.items() if v]
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error": "input_flagged_by_moderation",
                "message": "The provided input violates the content policy.",
                "categories": flagged_categories,
            },
        )

    return {"flagged": False, "categories": categories}
