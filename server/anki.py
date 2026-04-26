"""Anki .apkg export for Pro Plus users.

Builds a single-deck .apkg from a user's notes using genanki. Front of each
card = note title; back = full content + tags footer. Pure packaging — no
LLM calls, so zero API cost.
"""
from __future__ import annotations

import html
import io
import random
import re
import time
from typing import Any, Iterable, Literal

import genanki


# Exam-mistake notes are stored with a fixed structured body (see server/main.py
# submit-answer endpoint):
#     **题目**\n\n{question}\n\n**你的答案**\n\n...\n\n**参考答案**\n\n{model}\n\n**AI 点评**\n\n{feedback}
# These regexes pull out the question (front of card) and the reference answer
# plus AI feedback (back of card) so exam-mistake cards act as proper
# question→answer flashcards, not title→dump cards.
_RE_QUESTION = re.compile(r"\*\*题目\*\*\s*\n+([\s\S]*?)(?:\n\n\*\*|$)")
_RE_MODEL_ANSWER = re.compile(r"\*\*参考答案\*\*\s*\n+([\s\S]*?)(?:\n\n\*\*|$)")
_RE_FEEDBACK = re.compile(r"\*\*AI 点评\*\*\s*\n+([\s\S]*?)(?:\n\n\*\*|$)")


def _parse_exam_mistake(content: str) -> tuple[str, str] | None:
    """Split an exam_mistake note into (question, answer+analysis).

    Returns None if the content doesn't match the expected exam-mistake layout,
    in which case the caller should fall back to the generic title/body mapping.
    """
    q = _RE_QUESTION.search(content or "")
    a = _RE_MODEL_ANSWER.search(content or "")
    if not q or not a:
        return None
    question = q.group(1).strip()
    model_answer = a.group(1).strip()
    fb = _RE_FEEDBACK.search(content or "")
    feedback = fb.group(1).strip() if fb else ""
    if not question or not model_answer:
        return None
    back_parts = [f"<strong>参考答案</strong><br/>{html.escape(model_answer)}"]
    if feedback:
        back_parts.append(f"<strong>AI 点评</strong><br/>{html.escape(feedback)}")
    back_html = "<br/><br/>".join(p.replace("\n", "<br/>") for p in back_parts)
    return html.escape(question).replace("\n", "<br/>"), back_html

ExportScope = Literal["all", "week", "tag"]

# Stable model id so re-imports update cards instead of creating duplicates.
_MODEL_ID = 1735241201
# Deck id is per-export (derived from user_id + timestamp) so each download
# lands as a fresh deck the user can rename in Anki.
_CSS = """\
.card {
  font-family: -apple-system, 'Helvetica Neue', Arial, sans-serif;
  font-size: 18px;
  line-height: 1.6;
  color: #1f2937;
  background: #f9fafb;
  padding: 16px;
}
.mb-title { font-weight: 600; font-size: 20px; margin-bottom: 8px; }
.mb-body { white-space: pre-wrap; }
.mb-tags {
  margin-top: 14px; padding-top: 10px; border-top: 1px solid #e5e7eb;
  font-size: 13px; color: #6b7280;
}
.mb-tag {
  display: inline-block; padding: 2px 8px; margin: 0 4px 4px 0;
  border-radius: 10px; background: #eef2ff; color: #4338ca;
}
"""

_MODEL = genanki.Model(
    _MODEL_ID,
    "MindBloom Basic",
    fields=[{"name": "Front"}, {"name": "Back"}, {"name": "Tags"}],
    templates=[
        {
            "name": "MindBloom Card",
            "qfmt": '<div class="mb-title">{{Front}}</div>',
            "afmt": (
                '<div class="mb-title">{{Front}}</div>'
                "<hr/>"
                '<div class="mb-body">{{Back}}</div>'
                "{{#Tags}}"
                '<div class="mb-tags">{{Tags}}</div>'
                "{{/Tags}}"
            ),
        }
    ],
    css=_CSS,
)


DAY_MS = 86_400_000


def _normalize_tag(t: str) -> str:
    # Anki tags cannot contain spaces. Replace with underscores and strip
    # anything outside a conservative whitelist.
    out = []
    for ch in (t or "").strip():
        if ch.isalnum() or ch in ("_", "-"):
            out.append(ch)
        elif ch.isspace():
            out.append("_")
    return "".join(out)[:40]


def _tags_html(tags: list[str]) -> str:
    if not tags:
        return ""
    spans = "".join(
        f'<span class="mb-tag">{html.escape(t)}</span>' for t in tags
    )
    return spans


def _select_notes(
    notes: Iterable[dict[str, Any]],
    scope: ExportScope,
    tag: str | None,
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    cutoff = int(time.time() * 1000) - 7 * DAY_MS
    for n in notes:
        title = (n.get("title") or "").strip()
        content = (n.get("content") or "").strip()
        if not (title or content):
            continue
        if scope == "week":
            if int(n.get("updated_at_ms") or 0) < cutoff:
                continue
        elif scope == "tag":
            if not tag or tag not in (n.get("tags") or []):
                continue
        out.append(n)
    return out


def build_apkg(
    user_id: str,
    notes: list[dict[str, Any]],
    scope: ExportScope = "all",
    tag: str | None = None,
    deck_name: str = "MindBloom",
) -> tuple[bytes, int]:
    """Build a .apkg file in-memory from the given notes.

    Returns (bytes, card_count). Raises ValueError when the selection is empty.
    """
    selected = _select_notes(notes, scope, tag)
    if not selected:
        raise ValueError("no_notes_in_scope")

    deck_id = random.Random(f"{user_id}:{int(time.time())}").randrange(
        1 << 30, 1 << 31
    )
    deck = genanki.Deck(deck_id, deck_name)

    for n in selected:
        title = (n.get("title") or "").strip() or "(Untitled)"
        body = (n.get("content") or "").strip()
        source = n.get("source")

        # For exam-mistake notes, map question→front and model_answer+feedback→back
        # so each card acts as a proper Q/A flashcard. Fall back to title/body
        # for any mistake note that doesn't match the expected layout.
        parsed = _parse_exam_mistake(body) if source == "exam_mistake" else None
        if parsed is not None:
            front, body_html = parsed
        else:
            body_html = html.escape(body).replace("\n", "<br/>")
            front = html.escape(title)

        tags_list = [t for t in (n.get("tags") or []) if t]
        tags_html = _tags_html(tags_list)
        anki_tags = [_normalize_tag(t) for t in tags_list if _normalize_tag(t)]
        if source == "exam_mistake":
            anki_tags.append("mindbloom_exam")
        elif source == "generated":
            anki_tags.append("mindbloom_generated")
        else:
            anki_tags.append("mindbloom")

        deck.add_note(
            genanki.Note(
                model=_MODEL,
                fields=[front, body_html, tags_html],
                tags=anki_tags,
            )
        )

    buf = io.BytesIO()
    genanki.Package(deck).write_to_file(buf)
    return buf.getvalue(), len(selected)
