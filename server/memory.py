"""MindBloom Agent Memory — per-user persistent context across sessions."""
from __future__ import annotations

import json
import logging
import time
from typing import Any

from replit import db

from server.llm import _get_anthropic, _HAIKU_MODEL, cached_system, log_cache_usage

logger = logging.getLogger("server.memory")

MEMORY_PREFIX = "memory:"
MAX_TOPICS = 12
MAX_GOALS = 6

_EXTRACTOR_SYSTEM = """You are a memory-extraction assistant. Given a user's request and the AI's response, extract concise facts to remember about the user.

Return ONLY a JSON object with these fields (omit fields you have no evidence for):
{
  "topics": ["topic1", "topic2"],       // subjects/domains the user is studying or working on (max 3 new items)
  "goals": ["goal1", "goal2"],          // explicit learning or creation goals mentioned (max 2 new items)
  "lang": "zh",                          // user's preferred language code (zh/en/es/lo/th/id/vi)
  "level": "beginner|intermediate|advanced"  // user's apparent knowledge level in their domain
}

Rules:
- Keep topics SHORT (2-5 words max each)
- Only include goals that were EXPLICITLY stated by the user
- Only include "level" if there is clear evidence
- Return {} if nothing meaningful to remember
- No markdown, no explanation. JSON only."""


def _mem_key(user_id: str) -> str:
    return f"{MEMORY_PREFIX}{user_id}"


def load_memory(user_id: str) -> dict[str, Any]:
    """Load user memory from KV store. Returns empty dict if none."""
    try:
        raw = db.get(_mem_key(user_id))
        if raw is None:
            return {}
        if isinstance(raw, dict):
            return raw
        return json.loads(str(raw))
    except Exception as exc:
        logger.warning("load_memory failed for %s: %s", user_id, exc)
        return {}


def save_memory(user_id: str, memory: dict[str, Any]) -> None:
    """Persist memory to KV store."""
    try:
        memory["updated_at"] = int(time.time())
        db[_mem_key(user_id)] = memory
    except Exception as exc:
        logger.warning("save_memory failed for %s: %s", user_id, exc)


def clear_memory(user_id: str) -> None:
    """Delete all memory for a user."""
    try:
        key = _mem_key(user_id)
        if key in db:
            del db[key]
    except Exception as exc:
        logger.warning("clear_memory failed for %s: %s", user_id, exc)


def memory_to_prompt_block(memory: dict[str, Any]) -> str:
    """Format memory as a compact system-prompt block for injection."""
    if not memory:
        return ""

    lines: list[str] = []
    topics = memory.get("topics", [])
    goals = memory.get("goals", [])
    level = memory.get("level", "")
    lang = memory.get("lang", "")
    session_count = memory.get("session_count", 0)

    if topics:
        lines.append(f"- Interests/topics: {', '.join(topics)}")
    if goals:
        lines.append(f"- Goals: {', '.join(goals)}")
    if level:
        lines.append(f"- Knowledge level: {level}")
    if lang:
        lines.append(f"- Preferred language: {lang}")
    if session_count:
        lines.append(f"- Sessions together: {session_count}")

    if not lines:
        return ""

    return (
        "[What you already know about this user — use this to personalise your response]\n"
        + "\n".join(lines)
        + "\n"
    )


def _merge_memory(existing: dict[str, Any], extracted: dict[str, Any]) -> dict[str, Any]:
    """Merge newly extracted facts into existing memory."""
    merged = dict(existing)

    # Merge topics (unique, capped)
    existing_topics: list[str] = merged.get("topics", [])
    new_topics: list[str] = extracted.get("topics", [])
    combined = existing_topics[:]
    for t in new_topics:
        if t and t not in combined:
            combined.append(t)
    merged["topics"] = combined[-MAX_TOPICS:]  # keep most recent

    # Merge goals (unique, capped)
    existing_goals: list[str] = merged.get("goals", [])
    new_goals: list[str] = extracted.get("goals", [])
    combined_goals = existing_goals[:]
    for g in new_goals:
        if g and g not in combined_goals:
            combined_goals.append(g)
    merged["goals"] = combined_goals[-MAX_GOALS:]

    # Update scalar fields only if present in extraction
    if "lang" in extracted and extracted["lang"]:
        merged["lang"] = extracted["lang"]
    if "level" in extracted and extracted["level"]:
        merged["level"] = extracted["level"]

    # Increment session counter
    merged["session_count"] = int(merged.get("session_count", 0)) + 1

    return merged


async def extract_and_update(
    user_id: str,
    user_input: str,
    result_text: str,
) -> None:
    """Background task: extract new facts from this session and merge into memory.

    Called after agent finishes — non-blocking, errors are swallowed.
    """
    client = _get_anthropic()
    if client is None:
        return

    prompt = (
        f"User request:\n{user_input[:400]}\n\n"
        f"AI response (first 400 chars):\n{result_text[:400]}"
    )

    try:
        response = await client.messages.create(
            model=_HAIKU_MODEL,
            max_tokens=200,
            system=cached_system(_EXTRACTOR_SYSTEM),
            messages=[{"role": "user", "content": prompt}],
            temperature=0,
        )
        log_cache_usage(getattr(response, "usage", None), label="memory.extract")
        raw = response.content[0].text.strip()
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        extracted = json.loads(raw)
    except Exception as exc:
        logger.debug("Memory extraction failed: %s", exc)
        return

    if not extracted:
        return

    existing = load_memory(user_id)
    merged = _merge_memory(existing, extracted)
    save_memory(user_id, merged)
    logger.debug("Memory updated for %s: %s topics, %s goals",
                 user_id, len(merged.get("topics", [])), len(merged.get("goals", [])))
