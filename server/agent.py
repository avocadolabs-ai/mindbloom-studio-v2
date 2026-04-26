"""MindBloom AI Agent — Full ReAct tool-use loop for Smart Auto mode."""
from __future__ import annotations

import json
import logging
import os
import time
from collections.abc import AsyncIterator

import anthropic

from server.llm import (
    _get_anthropic,
    _HAIKU_MODEL,
    _SONNET_MODEL,
    stream_for_tier,
    cached_system,
    cached_text_block,
    log_cache_usage,
    MODE_AGENT,
)
from server.prompts import LANG_LABELS, build_messages
from server.tools import TOOL_SCHEMAS, TOOL_ICONS, execute_tool, search_notes_for_agent
from server.memory import load_memory, memory_to_prompt_block, extract_and_update

logger = logging.getLogger("server.agent")

AGENT_MARKER = "\x02"

MAX_TOOL_ITERATIONS = 5   # safety cap on the tool loop
TOOL_LOOP_MAX_TOKENS = 1200

# ── System prompts ──────────────────────────────────────────────────────────

_PLANNER_SYSTEM = (
    "You are a goal-analysis AI. Given the user's input, return ONLY a single-line JSON object with no explanation.\n"
    "JSON fields:\n"
    '- "title": short action phrase (max 8 words) in the SAME LANGUAGE as the user input, describing what you will do\n'
    '- "scenario": best match from: "deep_learn", "inspire", "brief", "exam", "smart_auto"\n\n'
    "Mapping rules:\n"
    "- study / learn / explain / understand / notes / flashcard / 学习 / 理解 / 笔记 → deep_learn\n"
    "- write / create / story / poem / intro / content / blog / 写 / 创作 / 文章 → inspire\n"
    "- plan / roadmap / steps / strategy / action / goal / 计划 / 规划 / 步骤 → brief\n"
    "- quiz / exam / test / practice questions / 考试 / 出题 / 练习题 → exam\n"
    "- everything else → smart_auto\n\n"
    "Return ONLY the JSON. No markdown fences. No extra text."
)

_AGENT_SYSTEM_TMPL = """You are MindBloom AI — an expert agent built to help users cut through noise, learn faster, and produce high-quality content efficiently.

You have access to tools:
- think: reason privately before acting
- search_web: search the internet for up-to-date facts, context, or examples
- fetch_url: read the full text of a web page
- search_notes: search the user's PERSONAL knowledge base (their own saved notes, exam mistakes, bookmarked AI generations) — use this to PERSONALIZE answers with what THIS user has previously studied. Try it for any topic that might overlap with their past learning. If empty/no match, just continue without it.

## CORE PRINCIPLES — follow these in every response

**直击本质 (Cut to the essence)**
- Lead with the single most important insight or conclusion — don't bury it
- Answer the real question behind the question, not just the surface request
- If the user asks "what is X", also tell them why it matters and what to do with that knowledge

**少走弯路 (Prevent detours)**
- Proactively flag the #1 misconception or common mistake people make about this topic
- If there's a simpler or smarter way to approach what the user is trying to do, say so upfront
- Don't hedge excessively — give a clear recommendation when one exists

**高效产出 (Efficient output)**
- Every sentence must earn its place — cut filler, padding, and generic advice
- Use structure (headings, bullets, numbered lists) to make skimming easy
- End with a concrete next step the user can take immediately

## TOOL RULES
1. Use tools when the task needs current information, external sources, or deeper research.
2. For purely creative or summarisation tasks with no external data needed, skip tools and answer directly.
3. Stop tool use after 1–3 calls and write the final answer.
4. ALWAYS respond in {lang_label}.
"""


# ── Helpers ─────────────────────────────────────────────────────────────────

def _emit(event: dict) -> bytes:
    return (AGENT_MARKER + json.dumps(event, ensure_ascii=False) + "\n").encode()


def _tool_summary(name: str, tool_input: dict) -> str:
    """Short human-readable description of what the tool is doing."""
    if name == "search_web":
        return tool_input.get("query", "searching…")
    if name == "fetch_url":
        url = tool_input.get("url", "")
        return url[:60] + ("…" if len(url) > 60 else "")
    if name == "think":
        r = tool_input.get("reasoning", "")
        return r[:60] + ("…" if len(r) > 60 else "")
    return name


def _result_summary(name: str, result: str) -> str:
    """Short summary of the tool result for the UI."""
    if name == "think":
        return "Reasoning noted"
    lines = [ln for ln in result.splitlines() if ln.strip()]
    preview = lines[0] if lines else result
    return (preview[:80] + "…") if len(preview) > 80 else preview


# ── Planning phase ──────────────────────────────────────────────────────────

async def plan_request(text: str, lang: str) -> dict:
    """Fast Haiku call — classify intent, generate task title."""
    client = _get_anthropic()
    if client is None:
        return {"title": "Generating your response", "scenario": "smart_auto"}

    lang_label = LANG_LABELS.get(lang, "English")
    user_msg = f"[Target language for 'title' field: {lang_label}]\nUser input: {text[:600]}"
    try:
        response = await client.messages.create(
            model=_HAIKU_MODEL,
            max_tokens=80,
            system=cached_system(_PLANNER_SYSTEM),
            messages=[{"role": "user", "content": user_msg}],
            temperature=0,
        )
        log_cache_usage(getattr(response, "usage", None), label="agent.plan")
        raw = response.content[0].text.strip()
        plan = json.loads(raw)
        if "title" not in plan or "scenario" not in plan:
            raise ValueError("missing fields")
        return plan
    except Exception as exc:
        logger.warning("Planner failed (%s) – using fallback", exc)
        return {"title": "Generating your response", "scenario": "smart_auto"}


# ── Main Agent stream ────────────────────────────────────────────────────────

async def run_agent_stream(
    text: str,
    lang: str,
    tier: str,
    user_id: str = "anon",
) -> AsyncIterator[bytes]:
    """
    Full ReAct Agent:
      Phase 1 — Plan  (Haiku, non-streamed, ~0.5 s)
      Phase 2 — Tool loop  (Haiku, non-streamed, 0–5 iterations)
      Phase 3 — Final answer  (tier model, streamed)
    """
    client = _get_anthropic()
    t0 = time.perf_counter()
    final_info: dict = {}

    # ── Phase 1: Plan ────────────────────────────────────────────────────────
    plan = await plan_request(text, lang)
    title: str = plan.get("title", "Generating your response")
    scenario: str = plan.get("scenario", "smart_auto")

    yield _emit({"type": "agent_plan", "title": title, "scenario": scenario})

    # ── Phase 2: Tool loop ───────────────────────────────────────────────────
    lang_label = LANG_LABELS.get(lang, "English")
    memory = load_memory(user_id)
    memory_block = memory_to_prompt_block(memory)
    system_prompt = _AGENT_SYSTEM_TMPL.format(lang_label=lang_label)
    if memory_block:
        system_prompt = memory_block + "\n" + system_prompt

    # Pick model for tool loop (always Haiku — fast & cheap)
    tool_model = _HAIKU_MODEL

    # The initial user message is replayed on every tool-loop iteration, so
    # we send it as a structured block with cache_control. This means the
    # 2nd–5th iterations get a cache hit on system + initial user prefix.
    messages: list[dict] = [
        {"role": "user", "content": [cached_text_block(text)]}
    ]

    # Cache the tool schemas too: marking cache_control on the LAST tool
    # tells Anthropic to cache the entire tools array.
    cached_tools = [dict(t) for t in TOOL_SCHEMAS]
    if cached_tools:
        cached_tools[-1] = {**cached_tools[-1], "cache_control": {"type": "ephemeral"}}

    gathered_context: list[str] = []   # accumulate tool results for final call
    tool_call_count = 0
    cited_notes: list[dict] = []  # accumulate notes referenced by search_notes
    cited_note_ids: set[str] = set()

    if client is not None:
        for iteration in range(MAX_TOOL_ITERATIONS):
            try:
                response = await client.messages.create(
                    model=tool_model,
                    max_tokens=TOOL_LOOP_MAX_TOKENS,
                    system=cached_system(system_prompt),
                    messages=messages,
                    tools=cached_tools,  # type: ignore[arg-type]
                    temperature=0,
                )
                log_cache_usage(
                    getattr(response, "usage", None),
                    label=f"agent.tool_loop[{iteration}]",
                )
            except anthropic.APIError as exc:
                logger.warning("Tool loop API error at iteration %d: %s", iteration, exc)
                break

            stop_reason = response.stop_reason

            # Collect tool_use blocks
            tool_uses = [b for b in response.content if b.type == "tool_use"]
            text_blocks = [b for b in response.content if b.type == "text"]

            if stop_reason == "end_turn" and not tool_uses:
                # Claude decided it has enough info — extract its draft text
                if text_blocks:
                    draft = " ".join(b.text for b in text_blocks).strip()
                    if draft:
                        gathered_context.append(f"[Agent draft answer]\n{draft}")
                break

            if not tool_uses:
                break

            # ── Execute each tool ─────────────────────────────────────────
            messages.append({"role": "assistant", "content": response.content})  # type: ignore[arg-type]
            tool_results = []

            for block in tool_uses:
                tool_name: str = block.name
                tool_input: dict = block.input  # type: ignore[assignment]
                tool_id: str = block.id

                summary_in = _tool_summary(tool_name, tool_input)
                yield _emit({
                    "type": "agent_tool_call",
                    "name": tool_name,
                    "icon": TOOL_ICONS.get(tool_name, "zap"),
                    "summary": summary_in,
                })

                # search_notes is handled inline so we can both format the
                # tool-result text for the model AND capture citation metadata
                # in a single store query.
                if tool_name == "search_notes":
                    hits = search_notes_for_agent(user_id, tool_input.get("query", ""), limit=5)
                    for h in hits:
                        nid = h.get("id")
                        if nid and nid not in cited_note_ids:
                            cited_note_ids.add(nid)
                            cited_notes.append({
                                "id": nid,
                                "title": h.get("title") or "(untitled)",
                                "tags": list(h.get("tags") or []),
                            })
                    if hits:
                        lines: list[str] = []
                        for i, h in enumerate(hits, 1):
                            tags = ", ".join(h.get("tags") or [])
                            preview = (h.get("content") or "").strip().replace("\n", " ")[:240]
                            # Numbered so the final answer can cite as [1], [2], ...
                            lines.append(f"[{i}] {h.get('title') or '(untitled)'} [tags: {tags}]\n   {preview}")
                        result = "\n".join(lines)
                    else:
                        result = "[No matching notes in the user's knowledge base]"
                else:
                    result = await execute_tool(tool_name, tool_input, user_id=user_id)
                tool_call_count += 1

                summary_out = _result_summary(tool_name, result)
                yield _emit({
                    "type": "agent_tool_result",
                    "name": tool_name,
                    "icon": TOOL_ICONS.get(tool_name, "zap"),
                    "summary": summary_out,
                })

                if tool_name != "think":
                    gathered_context.append(
                        f"[{tool_name}: {summary_in}]\n{result[:2000]}"
                    )

                tool_results.append({
                    "type": "tool_result",
                    "tool_use_id": tool_id,
                    "content": result[:2000],
                })

            messages.append({"role": "user", "content": tool_results})

    # Emit cited notes (if any) so the UI can render the "referenced notes" panel
    if cited_notes:
        yield _emit({"type": "agent_notes_cited", "notes": cited_notes})

    # ── Phase 3: Final streamed answer ───────────────────────────────────────
    yield _emit({"type": "agent_generating", "label": title})

    final_messages = build_messages(
        scenario=scenario,
        lang=lang,
        source_text=text,
        source_kind="text",
        fallback=False,
        tier=tier,
    )

    # If the agent gathered research/RAG context, inject it as a SEPARATE
    # cache_control'd content block so repeated retrievals on the same
    # research material can hit the cache. Splitting it from the user's
    # original question (which is the per-request portion) is the whole
    # point — the research block is large and stable, the question is short.
    if gathered_context:
        research_text = (
            "---\n[Research gathered by agent tools]\n"
            + "\n\n".join(gathered_context)
            + "\n---\n\nWhen you use a fact from the numbered user notes above, cite it inline as [1], [2], etc.\n"
              "Only cite when a note actually supports the statement.\n\n"
              "Using the research above, now write your final comprehensive answer:"
        )
        # Replace the last user message's plain string content with a list
        # of structured blocks: original question first, then a cached
        # research block.
        last = final_messages[-1]
        original_user_text = last["content"] if isinstance(last["content"], str) else ""
        last["content"] = [
            {"type": "text", "text": original_user_text + "\n\n"},
            cached_text_block(research_text),
        ]

    result_acc = ""
    async for delta in stream_for_tier(
        tier,
        final_messages,
        lang=lang,
        mode=MODE_AGENT,
        user_id=user_id,
        on_final=lambda info: final_info.update(info or {}),
    ):
        if delta.startswith("\n[error]"):
            yield _emit({"type": "agent_error", "message": delta.strip()})
            return
        result_acc += delta
        yield delta.encode("utf-8")

    # Build a small usage payload for UI trust widgets.
    usage = None
    model = None
    try:
        model = final_info.get("model")
        u = final_info.get("usage")
        if u is not None:
            usage = {
                "input_tokens": int(getattr(u, "input_tokens", 0) or 0),
                "output_tokens": int(getattr(u, "output_tokens", 0) or 0),
                "cache_creation_input_tokens": int(getattr(u, "cache_creation_input_tokens", 0) or 0),
                "cache_read_input_tokens": int(getattr(u, "cache_read_input_tokens", 0) or 0),
            }
    except Exception:
        pass

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    yield _emit({
        "type": "agent_done",
        "elapsed_ms": elapsed_ms,
        "model": model,
        "usage": usage,
        "tool_calls": tool_call_count,
        "memory_used": bool(memory_block),
        "cited_notes_count": len(cited_notes),
    })

    # ── Background: extract new facts and update memory ───────────────────────
    try:
        await extract_and_update(user_id, text, result_acc)
    except Exception as exc:
        logger.debug("Memory extraction error: %s", exc)
