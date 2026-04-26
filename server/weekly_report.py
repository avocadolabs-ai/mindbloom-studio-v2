"""Weekly Learning Report — Pro Plus exclusive.

Aggregates a user's last-7-day (or previous-week) study activity and renders
a styled PDF: cover + data cards + short AI-written encouragement.

The PDF is rendered with fpdf2 using DejaVuSans (shipped in the Nix image).
DejaVuSans reliably covers Latin + Vietnamese/Spanish/Indonesian diacritics.
CJK / Thai / Lao glyphs are not present in DejaVu; to avoid an unreadable
PDF for those locales we write the PDF's static labels in English and ask
Haiku to generate the summary paragraph in English too.  The entry-point
UI (button, dialog, grayed-for-non-pro hint) is still fully localized.
"""
from __future__ import annotations

import io
import logging
import time
from datetime import datetime
from typing import Any

from fpdf import FPDF

from server.db import increment_user_usage
from server.history import list_items as list_history_items
from server.notes import _idx_key, _item_key  # internal access for weekly scan
from replit import db

from server.llm import (
    _get_anthropic,
    cached_system,
    log_cache_usage,
    resolve_model,
    MODE_UTILITY,
    is_sonnet,
)

logger = logging.getLogger("server.weekly_report")

DAY_MS = 86_400_000
WEEK_MS = 7 * DAY_MS

_DEJAVU_REGULAR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
_DEJAVU_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


# ─── Aggregation ────────────────────────────────────────────────────────────

def _iter_user_notes(user_id: str):
    """Yield full note dicts for a user (newest-first index order)."""
    raw_ids = db.get(_idx_key(user_id)) or []
    for nid in [str(x) for x in raw_ids]:
        raw = db.get(_item_key(user_id, nid))
        if raw:
            yield dict(raw)


def _count_words(text: str) -> int:
    """Match the frontend heuristic: CJK chars count 1 each, latin words by whitespace."""
    if not text:
        return 0
    cjk = sum(
        1 for ch in text
        if "\u4e00" <= ch <= "\u9fff"
        or "\u3040" <= ch <= "\u30ff"
        or "\uac00" <= ch <= "\ud7af"
    )
    stripped = "".join(
        " " if (
            "\u4e00" <= ch <= "\u9fff"
            or "\u3040" <= ch <= "\u30ff"
            or "\uac00" <= ch <= "\ud7af"
        ) else ch
        for ch in text
    )
    ascii_words = len([w for w in stripped.split() if w.strip()])
    return cjk + ascii_words


def aggregate_week(user_id: str, week_offset: int = 0) -> dict[str, Any]:
    """Return a summary of the user's activity in the selected week.

    week_offset=0 → last 7 days (rolling), week_offset=1 → previous 7 days.
    """
    now_ms = int(time.time() * 1000)
    end_ms = now_ms - (week_offset * WEEK_MS)
    start_ms = end_ms - WEEK_MS

    notes_created = 0
    mistakes_created = 0
    reviews_completed = 0
    tag_counts: dict[str, int] = {}

    for d in _iter_user_notes(user_id):
        created = int(d.get("created_at_ms") or 0)
        updated = int(d.get("updated_at_ms") or 0)
        source = d.get("source") or "manual"
        if start_ms <= created < end_ms:
            notes_created += 1
            if source == "exam_mistake":
                mistakes_created += 1
            for t in (d.get("tags") or []):
                tag_counts[t] = tag_counts.get(t, 0) + 1
        # Review proxy: a note whose review_count>0 and was updated inside the
        # window was reviewed at least once this window. (update_review_result
        # bumps updated_at_ms on every review.)
        if (
            int(d.get("review_count") or 0) > 0
            and start_ms <= updated < end_ms
        ):
            reviews_completed += 1

    # Questions asked (generations) & words written — derived from history.
    # History is capped at 50 items per user; older activity silently drops.
    # Study time is estimated by summing gaps between consecutive history
    # items: gaps shorter than 30 min count as active study time, longer
    # gaps imply the user walked away and are discarded. We then add a
    # small per-event floor so an isolated single generation still registers
    # as meaningful effort rather than zero minutes.
    questions_asked = 0
    words = 0
    event_times: list[int] = []
    for item in list_history_items(user_id):
        ts = int(item.get("created_at_ms") or 0)
        if start_ms <= ts < end_ms:
            questions_asked += 1
            words += _count_words(item.get("preview", "")) + _count_words(
                item.get("source_preview", "")
            )
            event_times.append(ts)

    event_times.sort()
    active_ms = 0
    GAP_THRESHOLD_MS = 30 * 60 * 1000  # 30-minute break splits a session
    for a, b in zip(event_times, event_times[1:]):
        delta = b - a
        if 0 < delta < GAP_THRESHOLD_MS:
            active_ms += delta
    # Floor: each event implies ~90s of focused effort even in isolation,
    # each review round ~45s of self-quiz time.
    active_ms += questions_asked * 90_000
    active_ms += reviews_completed * 45_000
    study_minutes = max(0, round(active_ms / 60_000))

    top_tags = [
        {"tag": tag, "count": cnt}
        for tag, cnt in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:3]
    ]

    return {
        "week_offset": week_offset,
        "start_ms": start_ms,
        "end_ms": end_ms,
        "notes_created": notes_created,
        "mistakes_created": mistakes_created,
        "reviews_completed": reviews_completed,
        "questions_asked": questions_asked,
        "words": words,
        "study_minutes": study_minutes,
        "top_tags": top_tags,
    }


# ─── AI summary ─────────────────────────────────────────────────────────────

_SUMMARY_SYSTEM = (
    "You are an encouraging, concise learning coach for the MindBloom AI "
    "learning app. Given a compact JSON of the user's past-week study "
    "metrics, write 2-4 short sentences (~80-120 words) that: (1) praise "
    "what went well, (2) point out one concrete pattern (e.g. a dominant "
    "tag or a skew toward mistakes), (3) suggest one focused action for "
    "next week. Warm but not saccharine. Plain text only — no markdown, "
    "no bullet lists, no headings."
)


async def generate_summary(
    metrics: dict[str, Any],
    *,
    tier: str,
    user_id: str,
) -> str:
    """Call Haiku once for a short motivational summary.  Costs ~ $0.0005."""
    client = _get_anthropic()
    if client is None:
        return (
            "Great job staying engaged this week. Keep showing up — "
            "small consistent sessions compound faster than you think."
        )

    # Pass the data compactly so the model anchors on real numbers.
    prompt = (
        "Here are the user's metrics for the past 7 days. Write the "
        "summary paragraph now.\n"
        f"- Questions asked: {metrics['questions_asked']}\n"
        f"- New notes: {metrics['notes_created']}\n"
        f"- Study time (est. minutes): {metrics['study_minutes']}\n"
        f"- Exam mistakes captured: {metrics['mistakes_created']}\n"
        f"- Review rounds completed: {metrics['reviews_completed']}\n"
        f"- Words written: {metrics['words']}\n"
        f"- Top tags: {', '.join(t['tag'] for t in metrics['top_tags']) or '(none)'}\n"
    )

    model = resolve_model(tier, MODE_UTILITY, user_id=user_id)
    try:
        response = await client.messages.create(
            model=model,
            max_tokens=260,
            system=cached_system(_SUMMARY_SYSTEM),
            messages=[{"role": "user", "content": prompt}],
            temperature=0.6,
        )
        log_cache_usage(getattr(response, "usage", None), label=f"weekly.summary:{model}")
        text = (response.content[0].text or "").strip()
        # Record the tiny cost so the monthly circuit breaker stays honest.
        cost = 0.012 if is_sonnet(model) else 0.0008
        try:
            increment_user_usage(user_id, cost=cost)
        except Exception:
            pass
        return text or "Strong progress this week — keep the momentum going."
    except Exception:
        logger.exception("weekly summary LLM call failed")
        return (
            "Strong effort this week. Keep the streak alive — even 10 "
            "focused minutes tomorrow will compound."
        )


# ─── PDF rendering ─────────────────────────────────────────────────────────

_PRIMARY = (139, 92, 246)      # violet-500 — matches brand
_PRIMARY_DARK = (91, 33, 182)  # violet-800
_TEXT = (34, 34, 46)
_MUTED = (120, 120, 138)
_BG_ACCENT = (246, 243, 255)   # subtle violet tint


def _fmt_date(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000).strftime("%b %d, %Y")


class _ReportPDF(FPDF):
    """Light extension so we can draw a footer on every page."""

    def footer(self) -> None:  # noqa: D401 — fpdf2 hook name
        self.set_y(-15)
        self.set_font("DejaVu", "", 8)
        self.set_text_color(*_MUTED)
        self.cell(
            0, 10,
            f"MindBloom · Weekly Learning Report · Page {self.page_no()}",
            align="C",
        )


def build_pdf(
    *,
    user_id: str,
    metrics: dict[str, Any],
    summary: str,
) -> bytes:
    """Render the weekly report PDF and return raw bytes."""
    pdf = _ReportPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=18)
    # fpdf2 ≥ 2.5 accepts uni=True implicitly; fallback to explicit for older.
    pdf.add_font("DejaVu", "", _DEJAVU_REGULAR)
    pdf.add_font("DejaVu", "B", _DEJAVU_BOLD)
    pdf.add_page()

    page_w = pdf.w - pdf.l_margin - pdf.r_margin

    # ── Cover band ──
    pdf.set_fill_color(*_PRIMARY)
    pdf.rect(0, 0, pdf.w, 45, style="F")
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("DejaVu", "B", 22)
    pdf.set_xy(pdf.l_margin, 14)
    pdf.cell(page_w, 9, "Weekly Learning Report", ln=1)
    pdf.set_font("DejaVu", "", 11)
    pdf.set_x(pdf.l_margin)
    pdf.cell(
        page_w, 7,
        f"{_fmt_date(metrics['start_ms'])}  —  {_fmt_date(metrics['end_ms'])}",
        ln=1,
    )
    pdf.set_font("DejaVu", "", 9)
    pdf.set_x(pdf.l_margin)
    pdf.cell(page_w, 6, "Personal report  —  MindBloom AI", ln=1)

    pdf.ln(16)  # leave room below banner
    pdf.set_text_color(*_TEXT)

    # ── Headline number cards (3x2 grid, 6 metrics) ──
    minutes = int(metrics["study_minutes"])
    if minutes >= 60:
        time_value = f"{minutes // 60}h {minutes % 60}m"
    else:
        time_value = f"{minutes}m"
    cards = [
        ("Questions asked", str(metrics["questions_asked"])),
        ("Notes created", str(metrics["notes_created"])),
        ("Study time (est.)", time_value),
        ("Exam mistakes captured", str(metrics["mistakes_created"])),
        ("Notes reviewed", str(metrics["reviews_completed"])),
        ("Words written", str(metrics["words"])),
    ]
    cols = 3
    gap = 4
    card_w = (page_w - gap * (cols - 1)) / cols
    card_h = 26
    start_y = pdf.get_y()
    for i, (label, value) in enumerate(cards):
        row, col = divmod(i, cols)
        x = pdf.l_margin + col * (card_w + gap)
        y = start_y + row * (card_h + gap)
        pdf.set_fill_color(*_BG_ACCENT)
        pdf.set_draw_color(230, 225, 250)
        pdf.rect(x, y, card_w, card_h, style="DF")
        pdf.set_xy(x + 4, y + 4)
        pdf.set_text_color(*_MUTED)
        pdf.set_font("DejaVu", "", 7.5)
        pdf.cell(card_w - 8, 4, label.upper())
        pdf.set_xy(x + 4, y + 10)
        pdf.set_text_color(*_PRIMARY_DARK)
        pdf.set_font("DejaVu", "B", 17)
        pdf.cell(card_w - 8, 12, value)
    pdf.set_y(start_y + 2 * (card_h + gap) + 2)

    # ── Top tags ──
    pdf.set_text_color(*_TEXT)
    pdf.set_font("DejaVu", "B", 13)
    pdf.cell(page_w, 8, "Top knowledge tags this week", ln=1)
    pdf.ln(1)
    if metrics["top_tags"]:
        max_count = max(t["count"] for t in metrics["top_tags"])
        for tag in metrics["top_tags"]:
            safe_name = tag["tag"].encode("latin-1", "replace").decode("latin-1")
            pdf.set_font("DejaVu", "", 10)
            pdf.set_text_color(*_TEXT)
            pdf.cell(60, 6, safe_name[:40], border=0)
            # Bar
            bar_full = page_w - 60 - 22
            bar_len = max(1, int(bar_full * (tag["count"] / max_count)))
            y = pdf.get_y()
            x = pdf.get_x()
            pdf.set_fill_color(*_PRIMARY)
            pdf.rect(x, y + 1, bar_len, 4, style="F")
            pdf.set_fill_color(230, 225, 250)
            pdf.rect(x + bar_len, y + 1, bar_full - bar_len, 4, style="F")
            pdf.set_x(x + bar_full + 3)
            pdf.set_text_color(*_MUTED)
            pdf.set_font("DejaVu", "", 10)
            pdf.cell(20, 6, f"× {tag['count']}", ln=1)
    else:
        pdf.set_text_color(*_MUTED)
        pdf.set_font("DejaVu", "", 10)
        pdf.cell(
            page_w, 6,
            "No tagged notes this week. Tag notes to see your focus areas.",
            ln=1,
        )

    pdf.ln(6)

    # ── AI summary card ──
    pdf.set_text_color(*_TEXT)
    pdf.set_font("DejaVu", "B", 13)
    pdf.cell(page_w, 8, "Coach's note", ln=1)
    pdf.ln(1)
    pdf.set_fill_color(*_BG_ACCENT)
    summary_safe = summary.encode("latin-1", "replace").decode("latin-1")
    start_y = pdf.get_y()
    pdf.set_font("DejaVu", "", 10.5)
    pdf.set_text_color(*_TEXT)
    # Draw text first on scratch to measure… simpler: draw a fixed-height
    # box and then multi_cell inside.  Use estimated height.
    line_h = 5.5
    # very rough: ~85 chars per line at this font/page width
    approx_lines = max(3, (len(summary_safe) // 85) + summary_safe.count("\n") + 2)
    box_h = approx_lines * line_h + 8
    pdf.rect(pdf.l_margin, start_y, page_w, box_h, style="F")
    pdf.set_xy(pdf.l_margin + 4, start_y + 4)
    pdf.multi_cell(page_w - 8, line_h, summary_safe or "—")

    # ── Footer disclaimer ──
    pdf.ln(6)
    pdf.set_text_color(*_MUTED)
    pdf.set_font("DejaVu", "", 8)
    pdf.multi_cell(
        page_w, 4,
        "Metrics reflect activity in the selected 7-day window, measured in "
        "the MindBloom app. The coach's note is AI-generated and is meant "
        "as a friendly nudge — not a formal evaluation.",
    )

    buf = io.BytesIO()
    pdf.output(buf)
    return buf.getvalue()
