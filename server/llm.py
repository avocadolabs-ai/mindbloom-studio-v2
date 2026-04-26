"""Multi-provider LLM routing.

Tier → Model mapping
--------------------
free     → Claude Haiku (Anthropic)
pro      → Claude Haiku (Anthropic)
proplus  → Claude Sonnet (Anthropic)

Legacy "paid" tier → same as pro.

Key required (set as Replit Secret):
  ANTHROPIC_API_KEY  — console.anthropic.com

If a key is missing the route falls back to mock streaming so the rest of
the UX (history, export, budget) still works end-to-end.
"""
from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import AsyncIterator

import anthropic
from server.db import (
    FREE_TIER,
    PRO_TIER,
    PRO_PLUS_TIER,
    MONTHLY_COST_CIRCUIT_BREAKER_USD,
    get_monthly_cost,
)

logger = logging.getLogger("server.llm")

# ── Model names ────────────────────────────────────────────────────────────
_HAIKU_MODEL = "claude-haiku-4-5"        # Claude 3.5 Haiku
_SONNET_MODEL = "claude-sonnet-4-5"      # Claude 3.5 Sonnet


def is_sonnet(model: str) -> bool:
    """True when the resolved model id is the Sonnet tier."""
    return model == _SONNET_MODEL

# ── Mode × tier → model registry ───────────────────────────────────────────
# Single source of truth for "which Anthropic model do we call in scenario X
# for tier Y".  Keeps margin predictable:
#   • Free / Pro always run Haiku
#   • Pro Plus runs Sonnet for multimodal / Mock Exam / large-document /
#     long-video modes (where Sonnet's extra reasoning is genuinely worth
#     the ~5× cost), AND runs Haiku for ordinary daily chat unless the
#     user clicks the "Answer with Sonnet" button (handled at the request
#     layer via force_sonnet + per-day quota).
#
# When callers supply ``user_id`` the invisible circuit breaker is applied:
# if that user has already burned through MONTHLY_COST_CIRCUIT_BREAKER_USD
# this calendar month, any Sonnet selection silently downgrades to Haiku.

MODE_CHAT_DAILY = "chat_daily"            # Pro Plus default: Haiku
MODE_STANDARD = "standard"                # deep_learn / url / inspire / text
MODE_DEEP_LEARN_HEAVY = "deep_learn_heavy"  # DL with large attachment
MODE_PHOTO = "photo"                      # vision/OCR
MODE_EXAM = "exam"                        # Mock Exam
MODE_FILE_LARGE = "file_large"            # big PDF / long doc
MODE_URL_LONG = "url_long"                # long YouTube / long article
MODE_AGENT = "agent"                      # tool-loop orchestration
MODE_UTILITY = "utility"                  # verify, memory, OCR helpers

# Which modes promote Pro Plus to Sonnet.  Everything else stays Haiku
# even on Pro Plus (cost protection for high-volume chat turns).
#
# Policy: daily chat + ordinary "standard" generations stay on Haiku on
# Pro Plus; only heavy multimodal / exam / large-PDF / long-video flows
# (plus explicit force_sonnet toggle) promote to Sonnet.
_PROPLUS_SONNET_MODES = frozenset({
    MODE_DEEP_LEARN_HEAVY,
    MODE_PHOTO,
    MODE_EXAM,
    MODE_FILE_LARGE,
    MODE_URL_LONG,
})


def resolve_model(
    tier: str,
    mode: str,
    *,
    force_sonnet: bool = False,
    user_id: str | None = None,
) -> str:
    """Return the Anthropic model id for ``(tier, mode)``.

    ``force_sonnet`` is only honoured for Pro Plus and only after the
    caller has confirmed the user still has daily Sonnet quota remaining.

    When ``user_id`` is provided and that user has crossed the monthly
    cost circuit-breaker threshold, any Sonnet selection is silently
    downgraded to Haiku.
    """
    # Free / Pro: always Haiku, regardless of mode or force_sonnet.
    if tier in (FREE_TIER, PRO_TIER, "paid"):
        return _HAIKU_MODEL

    # Pro Plus routing.
    wants_sonnet = force_sonnet or mode in _PROPLUS_SONNET_MODES
    if not wants_sonnet:
        return _HAIKU_MODEL

    # Invisible circuit breaker — fall back to Haiku silently when the
    # user has already exceeded the monthly cost ceiling.
    if user_id:
        try:
            if get_monthly_cost(user_id) >= MONTHLY_COST_CIRCUIT_BREAKER_USD:
                logger.info(
                    "circuit-breaker: downgrading proplus→haiku for user=%s mode=%s",
                    user_id, mode,
                )
                return _HAIKU_MODEL
        except Exception:
            logger.debug("circuit-breaker lookup failed", exc_info=True)

    return _SONNET_MODEL

# ── Token budgets per tier ─────────────────────────────────────────────────
# Pro/ProPlus get higher budgets to accommodate Socratic questions,
# flashcards, and mindmap sections appended to deep_learn outputs.
_MAX_TOKENS: dict[str, int] = {
    FREE_TIER: 1200,
    PRO_TIER: 2500,
    PRO_PLUS_TIER: 3000,
    "paid": 2500,          # legacy
}

# ── Lazy client cache ──────────────────────────────────────────────────────
_anthropic_client: anthropic.AsyncAnthropic | None = None


def _get_anthropic() -> anthropic.AsyncAnthropic | None:
    global _anthropic_client
    key = os.environ.get("ANTHROPIC_API_KEY", "")
    if not key:
        return None
    if _anthropic_client is None:
        _anthropic_client = anthropic.AsyncAnthropic(api_key=key)
    return _anthropic_client


# ── Public streaming API ───────────────────────────────────────────────────

async def stream_for_tier(
    tier: str,
    messages: list[dict],
    *,
    lang: str = "en",
    mock: bool = False,
    mock_text: str = "",
    mode: str = MODE_STANDARD,
    force_sonnet: bool = False,
    user_id: str | None = None,
    on_final: callable | None = None,
) -> AsyncIterator[str]:
    """Yield text deltas for the given ``(tier, mode)`` pair.

    All callers are expected to pass one of the ``MODE_*`` constants so the
    centralised :func:`resolve_model` matrix can decide whether to route
    the turn to Haiku or Sonnet.  ``force_sonnet`` is only honoured for
    Pro Plus chat turns where the user has spent one of their daily
    "Answer with Sonnet" credits (validated at the request layer).

    Falls back to mock streaming when the required API key is absent.
    """
    if mock:
        async for chunk in _mock_stream(mock_text):
            yield chunk
        return

    max_tokens = _MAX_TOKENS.get(tier, 1200)
    model = resolve_model(tier, mode, force_sonnet=force_sonnet, user_id=user_id)

    client = _get_anthropic()
    if client is None:
        logger.warning("ANTHROPIC_API_KEY not set – falling back to mock stream")
        async for chunk in _mock_stream(mock_text):
            yield chunk
        return
    async for delta in _anthropic_stream(client, model, messages, max_tokens, on_final=on_final):
        yield delta


# ── Provider-specific helpers ──────────────────────────────────────────────

async def _openai_compat_stream(
    client: AsyncOpenAI,
    model: str,
    messages: list[dict],
    max_tokens: int,
) -> AsyncIterator[str]:
    try:
        stream = await client.chat.completions.create(
            model=model,
            messages=messages,
            stream=True,
            max_tokens=max_tokens,
            temperature=0.7,
        )
        async for chunk in stream:
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta.content or ""
            if delta:
                yield delta
    except Exception as exc:
        logger.exception("DeepSeek stream failed: %s", exc)
        yield f"\n[error] {exc}"


async def _anthropic_stream(
    client: anthropic.AsyncAnthropic,
    model: str,
    messages: list[dict],
    max_tokens: int,
    *,
    on_final: callable | None = None,
) -> AsyncIterator[str]:
    # Anthropic messages API requires system prompt separate from messages list.
    # Each system-role entry becomes its own cached block so a stable prefix
    # (e.g. an attachment's parsed text) can be cached separately from the
    # dynamic task prompt that follows it.
    system_parts = [m["content"] for m in messages if m["role"] == "system"]
    user_messages = [m for m in messages if m["role"] != "system"]
    non_empty = [p for p in system_parts if isinstance(p, str) and p.strip()]
    if non_empty:
        system = [cached_text_block(p) for p in non_empty]
    else:
        system = anthropic.NOT_GIVEN

    try:
        async with client.messages.stream(
            model=model,
            max_tokens=max_tokens,
            system=system,
            messages=user_messages,
            temperature=1,  # Anthropic only allows 1 for extended thinking; fine for normal too
        ) as stream:
            async for delta in stream.text_stream:
                yield delta
            # After the stream completes, the SDK exposes the final message
            # with usage stats including cache_creation_input_tokens and
            # cache_read_input_tokens.
            try:
                final = await stream.get_final_message()
                log_cache_usage(getattr(final, "usage", None), label=f"stream:{model}")
                if on_final is not None:
                    try:
                        on_final({"model": model, "usage": getattr(final, "usage", None)})
                    except Exception:
                        logger.debug("on_final callback failed", exc_info=True)
            except Exception:
                logger.debug("could not read final message usage", exc_info=True)
    except Exception as exc:
        logger.exception("Anthropic stream failed: %s", exc)
        yield f"\n[error] {exc}"


# ── Prompt-caching helpers ─────────────────────────────────────────────────
#
# Anthropic caches stable prefixes of the request when content blocks are
# marked with `cache_control: {type: "ephemeral"}`. Cached prefixes return
# at ~10% of normal input cost. Practical wins for MindBloom:
#   • The system prompt for chat/deep_learn/url/exam (reused every turn).
#   • The exam question generator + scorer system prompts (reused per Q).
#   • The agent tool-loop system prompt + initial user message (reused
#     across 1–5 ReAct iterations within a single request).
#   • The verify extract/evaluate system prompts.
# Cache minimums are 1024 (Sonnet) / 2048 (Haiku) tokens — short prompts
# simply will not be cached, which is harmless.

def cached_text_block(text: str) -> dict:
    """Return a single text content block with ephemeral cache_control."""
    return {
        "type": "text",
        "text": text,
        "cache_control": {"type": "ephemeral"},
    }


def cached_system(text: str) -> list[dict]:
    """Wrap a system prompt as a structured block list with ephemeral
    cache_control so Anthropic can cache the prefix."""
    return [cached_text_block(text)]


def log_cache_usage(usage: object | None, *, label: str) -> None:
    """Log Anthropic cache hit/miss token counts at INFO so we can verify
    that prompt caching is engaged. Safe no-op when usage is missing or
    the SDK shape changes."""
    if usage is None:
        return
    try:
        created = int(getattr(usage, "cache_creation_input_tokens", 0) or 0)
        read = int(getattr(usage, "cache_read_input_tokens", 0) or 0)
        in_tok = int(getattr(usage, "input_tokens", 0) or 0)
        out_tok = int(getattr(usage, "output_tokens", 0) or 0)
        if created or read:
            logger.info(
                "cache[%s] read=%d created=%d input=%d output=%d",
                label, read, created, in_tok, out_tok,
            )
        else:
            logger.debug(
                "cache[%s] miss (no cache tokens) input=%d output=%d",
                label, in_tok, out_tok,
            )
    except Exception:
        logger.debug("log_cache_usage failed", exc_info=True)


async def _mock_stream(text: str) -> AsyncIterator[str]:
    i = 0
    while i < len(text):
        chunk = text[i: i + 6]
        yield chunk
        await asyncio.sleep(0.04)
        i += 6
