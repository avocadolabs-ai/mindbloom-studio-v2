import asyncio
import hashlib
import io
import json
import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
load_dotenv()  # Load environment variables from .env file

import anthropic
from typing import Any, Literal

from fastapi import Depends, FastAPI, File, Header, HTTPException as FastAPIHTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from server.auth import enforce_budget, get_current_user
from server.db import (
    PRO_PLUS_TIER,
    get_user_tier,
    get_user_usage,
    increment_user_usage,
    increment_verify_usage,
    get_verify_count,
    get_verify_daily_limit,
    increment_photo_usage,
    get_photo_count,
    get_photo_daily_limit,
    increment_link_usage,
    get_link_count,
    get_link_daily_limit,
    increment_file_usage,
    get_file_count,
    get_file_daily_limit,
    get_file_size_mb_limit,
    get_file_page_limit,
    save_attachment,
    get_attachment,
    LINK_YOUTUBE_PRO_MAX_SECONDS,
    now_ny,
    reset_all_usage,
    seconds_until_next_midnight_ny,
)
from server.llm import (
    stream_for_tier,
    cached_system,
    log_cache_usage,
    resolve_model,
    is_sonnet,
    _HAIKU_MODEL,
    _SONNET_MODEL,
    MODE_STANDARD,
    MODE_CHAT_DAILY,
    MODE_PHOTO,
    MODE_EXAM,
    MODE_FILE_LARGE,
    MODE_URL_LONG,
    MODE_UTILITY,
)
from server.moderation import ensure_safe_input
from server.crypto import (
    check_order,
    create_order,
    get_receive_address,
    order_to_dict,
    POLL_INTERVAL_SEC,
)
from server.history import add_item as add_history, delete_item as del_history, get_item as get_history, list_items as list_history, record_route, get_route_counters
from server.notes import (
    _idx_key as _note_idx_key,
    _item_key as _note_item_key,
    add_note,
    delete_note,
    enroll_for_review,
    get_due_notes,
    get_note,
    get_upcoming_schedule,
    list_notes,
    set_pinned,
    update_note,
    update_review_result,
)
from replit import db
import time
from datetime import datetime, timedelta
from server.invite import credit_if_pending, get_stats as invite_stats, track_referral
from server.parser import (
    parse_source,
    fetch_youtube_metadata,
    fetch_web_metadata,
    YouTubeNoSubtitlesError,
    _is_url,
    _is_youtube,
    _extract_leading_url,
)
from server.prompts import build_messages, build_chat_messages

logger = logging.getLogger("server.main")
logging.basicConfig(level=logging.INFO)


async def _midnight_reset_loop() -> None:
    """Sleep until the next midnight America/New_York and reset all usage."""
    while True:
        sleep_for = seconds_until_next_midnight_ny()
        logger.info(
            "Next usage reset scheduled in %.0fs (NY now: %s)",
            sleep_for,
            now_ny().isoformat(timespec="seconds"),
        )
        try:
            await asyncio.sleep(sleep_for)
        except asyncio.CancelledError:
            raise
        try:
            count = reset_all_usage()
            logger.info(
                "Daily usage reset complete at %s — %d users reset.",
                now_ny().isoformat(timespec="seconds"),
                count,
            )
        except Exception:
            logger.exception("Daily usage reset failed.")
        # Tiny offset so we don't busy-loop if clock jitters.
        await asyncio.sleep(1)


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(_midnight_reset_loop())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="Backend API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5000",
    ],
    allow_origin_regex=r"https?://.*\.(replit\.dev|repl\.co|replit\.app)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class GenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=1)


class ProcessRequest(BaseModel):
    source: str = Field(..., min_length=1, description="URL or raw text input")
    scenario: Literal["smart_auto", "deep_learn", "url", "photo", "exam", "inspire", "work", "idea"] = "smart_auto"
    lang: Literal["zh", "en", "es", "lo", "th", "id", "vi"] = "zh"
    attachment_id: str | None = None


class AgentRequest(BaseModel):
    source: str = Field(..., min_length=1)
    lang: Literal["zh", "en", "es", "lo", "th", "id", "vi"] = "zh"


class ExamSessionRequest(BaseModel):
    exam_type: str
    lang: str = "zh"


class ExamAnswerRequest(BaseModel):
    question: str
    user_answer: str
    lang: str = "zh"


class CryptoOrderRequest(BaseModel):
    asset: Literal["USDT", "USDC"] = "USDT"
    plan_usd: float = Field(default=5.0, gt=0, le=10_000)


class InviteTrackRequest(BaseModel):
    ref: str = Field(..., min_length=1, max_length=128)


class AdminActivateRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    tier: Literal["free", "paid"] = "paid"



@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "ny_time": now_ny().isoformat(timespec="seconds")}


@app.get("/api/me")
async def me(user_id: str = Depends(get_current_user)) -> dict:
    from server.db import get_user_tier
    return {"user_id": user_id, "tier": get_user_tier(user_id)}


# ---------------------------------------------------------------------------
# History (Seed Vault)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Notes (Knowledge Base / Second Brain)
# ---------------------------------------------------------------------------

class NoteCreateRequest(BaseModel):
    title: str = ""
    content: str = ""
    tags: list[str] = []
    source: Literal["manual", "generated", "exam_mistake"] = "manual"
    source_meta: dict[str, Any] = {}


class NoteUpdateRequest(BaseModel):
    title: str | None = None
    content: str | None = None
    tags: list[str] | None = None


@app.get("/api/notes")
async def notes_list(
    tag: str | None = None,
    q: str | None = None,
    source: str | None = None,
    user_id: str = Depends(get_current_user),
) -> dict:
    from server.notes import list_notes, all_tags
    return {
        "items": list_notes(user_id, tag=tag, q=q, source=source),
        "tags": all_tags(user_id),
    }


@app.get("/api/notes/{note_id}")
async def notes_get(
    note_id: str, user_id: str = Depends(get_current_user)
) -> dict:
    from server.notes import get_note
    note = get_note(user_id, note_id)
    if not note:
        raise FastAPIHTTPException(status_code=404, detail="Note not found")
    return note


@app.post("/api/notes")
async def notes_create(
    body: NoteCreateRequest, user_id: str = Depends(get_current_user)
) -> dict:
    from server.notes import add_note
    if not (body.title.strip() or body.content.strip()):
        raise FastAPIHTTPException(status_code=400, detail="Empty note")
    return add_note(
        user_id,
        title=body.title,
        content=body.content,
        tags=body.tags,
        source=body.source,
        source_meta=body.source_meta,
    )


@app.patch("/api/notes/{note_id}")
async def notes_update(
    note_id: str,
    body: NoteUpdateRequest,
    user_id: str = Depends(get_current_user),
) -> dict:
    from server.notes import update_note
    note = update_note(
        user_id,
        note_id,
        title=body.title,
        content=body.content,
        tags=body.tags,
    )
    if not note:
        raise FastAPIHTTPException(status_code=404, detail="Note not found")
    return note


@app.delete("/api/notes/{note_id}")
async def notes_delete(
    note_id: str, user_id: str = Depends(get_current_user)
) -> dict:
    from server.notes import delete_note
    ok = delete_note(user_id, note_id)
    if not ok:
        raise FastAPIHTTPException(status_code=404, detail="Note not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Anki export (Pro Plus only)
# ---------------------------------------------------------------------------

@app.get("/api/notes/export/anki")
async def notes_export_anki(
    scope: Literal["all", "week", "tag"] = "all",
    tag: str | None = None,
    source: Literal["manual", "generated", "exam_mistake"] | None = None,
    user_id: str = Depends(get_current_user),
) -> StreamingResponse:
    """Export notes as an Anki .apkg file. Pro Plus tier only.

    Optional `source` narrows the export to a single note source — e.g. the
    Review page passes source=exam_mistake so it exports the wrong-question
    deck, not the whole note library.
    """
    tier = get_user_tier(user_id)
    if tier != PRO_PLUS_TIER:
        raise FastAPIHTTPException(
            status_code=403,
            detail={"reason": "pro_plus_required", "message": "Pro Plus required"},
        )

    from server.notes import list_notes, MAX_PER_USER
    from server.anki import build_apkg

    # Pull full note content (list_notes returns previews; fetch each fully).
    # Pass limit=MAX_PER_USER so scope=all truly covers the whole library,
    # not just the default page of 200.
    preview_items = list_notes(
        user_id,
        tag=tag if scope == "tag" else None,
        source=source,
        limit=MAX_PER_USER,
    )
    full_items: list[dict[str, Any]] = []
    from server.notes import get_note
    for item in preview_items:
        full = get_note(user_id, item["id"])
        if full:
            full_items.append(full)

    try:
        apkg_bytes, count = build_apkg(
            user_id=user_id,
            notes=full_items,
            scope=scope,
            tag=tag,
            deck_name="MindBloom",
        )
    except ValueError as exc:
        raise FastAPIHTTPException(
            status_code=400,
            detail={"reason": str(exc), "message": "No notes match the selected scope"},
        )

    date_stamp = now_ny().strftime("%Y%m%d")
    filename = f"mindbloom-{scope}-{date_stamp}.apkg"
    return StreamingResponse(
        io.BytesIO(apkg_bytes),
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Card-Count": str(count),
        },
    )


# ---------------------------------------------------------------------------
# Weekly Learning Report (Pro Plus only)
# ---------------------------------------------------------------------------

@app.get("/api/report/weekly")
async def report_weekly(
    week_offset: int = 0,
    user_id: str = Depends(get_current_user),
) -> StreamingResponse:
    """Render a one-page weekly learning report PDF.

    `week_offset=0` gives the trailing 7 days, `week_offset=1` the 7 days
    before that. Gated behind Pro Plus — Free/Pro see a greyed-out entry
    in the UI and would land on a 403 here if they somehow got through.
    """
    if week_offset not in (0, 1):
        week_offset = 0

    tier = get_user_tier(user_id)
    if tier != PRO_PLUS_TIER:
        raise FastAPIHTTPException(
            status_code=403,
            detail={"reason": "pro_plus_required", "message": "Pro Plus required"},
        )

    from server.weekly_report import aggregate_week, generate_summary, build_pdf

    metrics = aggregate_week(user_id, week_offset)
    summary = await generate_summary(metrics, tier=tier, user_id=user_id)
    pdf_bytes = build_pdf(user_id=user_id, metrics=metrics, summary=summary)

    week_tag = "this-week" if week_offset == 0 else "last-week"
    date_stamp = now_ny().strftime("%Y%m%d")
    filename = f"mindbloom-weekly-{week_tag}-{date_stamp}.pdf"
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Notes-Count": str(metrics["notes_created"]),
            "X-Reviews-Count": str(metrics["reviews_completed"]),
        },
    )


# ---------------------------------------------------------------------------
# Memory layer
# ---------------------------------------------------------------------------

@app.get("/api/memory")
async def get_memory(user_id: str = Depends(get_current_user)) -> dict:
    from server.memory import load_memory
    return load_memory(user_id)


@app.delete("/api/memory")
async def delete_memory(user_id: str = Depends(get_current_user)) -> dict:
    from server.memory import clear_memory
    clear_memory(user_id)
    return {"ok": True}


@app.get("/api/history")
async def history_list(user_id: str = Depends(get_current_user)) -> dict:
    return {"items": list_history(user_id)}


@app.get("/api/history/{item_id}")
async def history_get(item_id: str, user_id: str = Depends(get_current_user)) -> dict:
    item = get_history(user_id, item_id)
    if not item:
        raise FastAPIHTTPException(status_code=404, detail="Not found")
    return item


@app.delete("/api/history/{item_id}")
async def history_delete(item_id: str, user_id: str = Depends(get_current_user)) -> dict:
    ok = del_history(user_id, item_id)
    if not ok:
        raise FastAPIHTTPException(status_code=404, detail="Not found")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Invite / Referral
# ---------------------------------------------------------------------------

@app.get("/api/invite/stats")
async def invite_get_stats(user_id: str = Depends(get_current_user)) -> dict:
    return invite_stats(user_id)


@app.post("/api/invite/track")
async def invite_post_track(
    body: InviteTrackRequest,
    user_id: str = Depends(get_current_user),
) -> dict:
    track_referral(invitee=user_id, referrer=body.ref)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Admin (gated by ADMIN_TOKEN secret)
# ---------------------------------------------------------------------------

async def require_admin(
    x_admin_token: str | None = Header(default=None, alias="X-Admin-Token"),
) -> None:
    """Dependency: require ``X-Admin-Token`` header to match the secret.

    Always uses constant-time comparison to avoid timing-based token leaks
    and rejects requests when the secret is unset (closed-by-default).
    """
    import hmac

    expected = os.environ.get("ADMIN_TOKEN")
    if not expected or not x_admin_token or not hmac.compare_digest(
        x_admin_token, expected
    ):
        raise FastAPIHTTPException(status_code=401, detail="Admin auth required")


@app.post("/api/admin/activate")
async def admin_activate(
    body: AdminActivateRequest,
    _admin: None = Depends(require_admin),
) -> dict:
    from server.db import set_user_tier
    set_user_tier(body.user_id, body.tier)
    return {"ok": True, "user_id": body.user_id, "tier": body.tier}


@app.get("/api/usage")
async def read_usage(user_id: str = Depends(get_current_user)) -> dict:
    return get_user_usage(user_id)


@app.post("/api/usage/increment")
async def add_usage(
    cost: float = 0.0,
    user_id: str = Depends(enforce_budget),
) -> dict:
    return increment_user_usage(user_id, cost)


@app.post("/api/admin/reset-usage")
async def admin_reset_usage(_admin: None = Depends(require_admin)) -> dict:
    """Manual trigger for the daily reset (also runs automatically at NY 00:00)."""
    count = reset_all_usage()
    return {"reset": count, "at": now_ny().isoformat(timespec="seconds")}


@app.get("/api/admin/route-counters")
async def admin_route_counters(
    days: int = 7,
    _admin: None = Depends(require_admin),
) -> dict:
    """Aggregate Smart Auto routing + scenario hit-rates (Task #34).

    Returns per-day counters and a totals roll-up for the requested window
    (max 30 days). Counter keys are namespaced ``scenario:<name>`` for the
    resolved user-visible mode and ``agent_route:<name>`` for the Smart Auto
    router's chosen sub-scenario.
    """
    return get_route_counters(days=days)


# ---------------------------------------------------------------------------
# Stats & Activity
# ---------------------------------------------------------------------------

@app.get("/api/stats/knowledge")
async def stats_knowledge(user_id: str = Depends(get_current_user)) -> dict:
    """Return knowledge base stats: total count and language distribution."""
    # We don't store explicit lang on notes yet, so we'll infer it from content
    # or tags if available, but for now we'll use a heuristic or return placeholders
    # as requested by the user.
    # Note: History has 'lang', but Notes don't. We'll try to find 'lang' in source_meta
    # or use history as a proxy for generated notes.
    ids = db.get(_note_idx_key(user_id)) or []
    total_notes = len(ids)
    
    lang_counts: dict[str, int] = {}
    for nid in [str(x) for x in ids]:
        raw = db.get(_note_item_key(user_id, nid))
        if not raw: continue
        # Try to get lang from source_meta or fallback to 'unknown'
        meta = raw.get("source_meta") or {}
        lang = meta.get("lang") or "unknown"
        lang_counts[lang] = lang_counts.get(lang, 0) + 1
    
    return {
        "total": total_notes,
        "languages": lang_counts
    }

@app.get("/api/stats/activity")
async def stats_activity(user_id: str = Depends(get_current_user)) -> dict:
    """Return activity heatmap data for the last 12 weeks."""
    # 12 weeks = 84 days
    now = now_ny()
    start_date = (now - timedelta(days=83)).replace(hour=0, minute=0, second=0, microsecond=0)
    start_ms = int(start_date.timestamp() * 1000)
    
    # Track notes created per day
    daily_counts: dict[str, int] = {}
    
    # Scan notes
    ids = db.get(_note_idx_key(user_id)) or []
    for nid in [str(x) for x in ids]:
        raw = db.get(_note_item_key(user_id, nid))
        if not raw: continue
        created = raw.get("created_at_ms") or 0
        if created >= start_ms:
            day_str = datetime.fromtimestamp(created / 1000).strftime("%Y-%m-%d")
            daily_counts[day_str] = daily_counts.get(day_str, 0) + 1
            
    # Format as list of {date, count} for the frontend
    activity = []
    for i in range(84):
        d = start_date + timedelta(days=i)
        ds = d.strftime("%Y-%m-%d")
        activity.append({
            "date": ds,
            "count": daily_counts.get(ds, 0)
        })
        
    return {"activity": activity}


# ---------------------------------------------------------------------------
# Exam Practice
# ---------------------------------------------------------------------------

@app.get("/api/exam/types")
async def exam_types() -> dict:
    from server.exam import EXAM_TYPES
    return {"types": [{"id": k, "label": v} for k, v in EXAM_TYPES.items()]}


@app.post("/api/exam/session")
async def create_exam_session(
    body: ExamSessionRequest,
    user_id: str = Depends(enforce_budget),
) -> dict:
    from server.exam import create_session, generate_question
    tier = get_user_tier(user_id)
    session = create_session(user_id, body.exam_type)
    question_data = await generate_question(
        body.exam_type, body.lang, tier=tier, user_id=user_id,
    )
    q_entry = {
        "index": 0,
        "question": question_data["question"],
        "model_answer": question_data["answer"],
        "user_answer": None,
        "score": None,
        "is_correct": None,
        "feedback": None,
    }
    session["questions"].append(q_entry)
    from server.exam import save_session
    save_session(user_id, session)
    # Record actual cost so the monthly circuit breaker is accurate.
    # Key the amount to the model that would have been served at this
    # instant (breaker may have downgraded Sonnet→Haiku silently).
    exam_model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    exam_cost = 0.012 if is_sonnet(exam_model) else 0.003
    increment_user_usage(user_id, cost=exam_cost)
    return {"session": session, "question": q_entry}


@app.post("/api/exam/session/{session_id}/answer")
async def submit_exam_answer(
    session_id: str,
    body: ExamAnswerRequest,
    user_id: str = Depends(enforce_budget),
) -> dict:
    from server.exam import load_session, save_session, score_answer, generate_question
    session = load_session(user_id, session_id)
    if not session:
        raise FastAPIHTTPException(status_code=404, detail="Session not found")

    tier = get_user_tier(user_id)
    current_q = session["questions"][-1]
    scoring = await score_answer(
        session["exam_type"],
        body.question,
        body.user_answer,
        body.lang,
        tier=tier,
        user_id=user_id,
    )
    current_q["user_answer"] = body.user_answer
    current_q["score"] = scoring.get("score", 0)
    current_q["is_correct"] = scoring.get("is_correct", False)
    current_q["feedback"] = scoring.get("feedback", "")
    current_q["model_answer"] = scoring.get("model_answer", current_q["model_answer"])

    next_question = None
    if len(session["questions"]) < 5:
        next_data = await generate_question(
            session["exam_type"], body.lang, tier=tier, user_id=user_id,
        )
        next_question = {
            "index": len(session["questions"]),
            "question": next_data["question"],
            "model_answer": next_data["answer"],
            "user_answer": None,
            "score": None,
            "is_correct": None,
            "feedback": None,
        }
        session["questions"].append(next_question)
    else:
        session["completed"] = True

    save_session(user_id, session)
    # Scoring + (optionally) next-question generation. Key cost to the
    # actual model that would be served (breaker may downgrade silently).
    answer_model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    answer_cost = 0.02 if is_sonnet(answer_model) else 0.005
    increment_user_usage(user_id, cost=answer_cost)

    # Archive wrong answers to knowledge base (idempotent via source_meta key)
    archived = False
    q_idx = current_q["index"]
    if not current_q.get("is_correct", True):
        from server.notes import add_note, find_by_source_meta
        exam_key = f"{session_id}:{q_idx}"
        existing = find_by_source_meta(user_id, "exam_key", exam_key)
        if not existing:
            exam_label = session.get("exam_label", session["exam_type"])
            note_title = f"[{exam_label}] 错题 #{q_idx + 1}"
            note_content = (
                f"**题目**\n\n{current_q.get('question', '')}\n\n"
                f"**你的答案**\n\n{current_q.get('user_answer', '') or '（未作答）'}\n\n"
                f"**参考答案**\n\n{current_q.get('model_answer', '')}\n\n"
                f"**AI 点评**\n\n{current_q.get('feedback', '')}"
            )
            tags = ["错题", exam_label]
            import time as _time
            one_day_ms = int(_time.time() * 1000) + 86_400_000
            add_note(
                user_id,
                title=note_title,
                content=note_content,
                tags=tags,
                source="exam_mistake",
                source_meta={
                    "exam_key": exam_key, 
                    "session_id": session_id, 
                    "question_index": q_idx,
                    "lang": body.lang
                },
                next_review_at_ms=one_day_ms,
                review_interval_days=1,
            )
            archived = True

    return {
        "result": current_q,
        "next_question": next_question,
        "completed": session["completed"],
        "session": session,
        "archived_mistake": archived,
    }


# ---------------------------------------------------------------------------
# Review (Spaced Repetition)
# ---------------------------------------------------------------------------

from typing import Literal as _Literal


class ReviewResultRequest(BaseModel):
    outcome: _Literal["remembered", "forgot"]


@app.get("/api/review/due")
async def review_due(user_id: str = Depends(get_current_user)) -> dict:
    """Return due-for-review exam_mistake notes and their count (accurate, no cap)."""
    from server.notes import get_due_notes, _idx_key as _note_idx_key, _item_key as _note_item_key
    due_notes = get_due_notes(user_id)
    
    # Calculate completed today
    # "Today" in NY time for consistency with usage resets
    now = now_ny()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_start_ms = int(today_start.timestamp() * 1000)
    
    completed_today = 0
    ids = db.get(_note_idx_key(user_id)) or []
    for nid in [str(x) for x in ids]:
        raw = db.get(_note_item_key(user_id, nid))
        if not raw: continue
        # If it has a review schedule and was updated today, count as reviewed
        if raw.get("next_review_at_ms") is not None:
            updated = raw.get("updated_at_ms") or 0
            if updated >= today_start_ms:
                # We also want to make sure it was actually reviewed, not just created.
                # Usually created_at_ms == updated_at_ms on first creation.
                created = raw.get("created_at_ms") or 0
                if updated > created: # Simple heuristic: updated after creation
                    completed_today += 1

    return {
        "count": len(due_notes), 
        "notes": due_notes,
        "completed_today": completed_today
    }


@app.post("/api/review/{note_id}/result")
async def review_result(
    note_id: str,
    body: ReviewResultRequest,
    user_id: str = Depends(get_current_user),
) -> dict:
    """Record review outcome and update the spaced-repetition schedule."""
    from server.notes import update_review_result
    remembered = body.outcome == "remembered"
    note = update_review_result(user_id, note_id, remembered)
    if not note:
        raise FastAPIHTTPException(status_code=404, detail="Note not found or not reviewable")
    return note


@app.get("/api/review/schedule")
async def review_schedule(
    days: int = 14,
    user_id: str = Depends(get_current_user),
) -> dict:
    """Return upcoming (future-scheduled) review items within the next `days` days."""
    from server.notes import get_upcoming_schedule
    days = max(1, min(int(days), 90))
    items = get_upcoming_schedule(user_id, days=days)
    return {"days": days, "items": items}


class PinRequest(BaseModel):
    pinned: bool


@app.get("/api/notes/{note_id}/related")
async def notes_related(
    note_id: str,
    limit: int = 5,
    user_id: str = Depends(get_current_user),
) -> dict:
    """Find related notes for a given note."""
    from server.notes import find_related_notes
    limit = max(1, min(int(limit), 10))
    items = find_related_notes(user_id, note_id, limit=limit)
    return {"items": items}


@app.post("/api/notes/{note_id}/pin")
async def notes_set_pin(
    note_id: str,
    body: PinRequest,
    user_id: str = Depends(get_current_user),
) -> dict:
    """Pin or unpin a note (pinned notes sort to the top of the list)."""
    from server.notes import set_pinned
    note = set_pinned(user_id, note_id, body.pinned)
    if not note:
        raise FastAPIHTTPException(status_code=404, detail="Note not found")
    return note


@app.post("/api/notes/{note_id}/enroll-review")
async def notes_enroll_review(
    note_id: str,
    user_id: str = Depends(get_current_user),
) -> dict:
    """Manually enroll a note into the spaced-repetition review queue."""
    from server.notes import enroll_for_review
    note = enroll_for_review(user_id, note_id)
    if not note:
        raise FastAPIHTTPException(status_code=404, detail="Note not found")
    return note


@app.get("/api/exam/sessions")
async def list_exam_sessions(user_id: str = Depends(get_current_user)) -> dict:
    from server.exam import list_sessions
    return {"sessions": list_sessions(user_id)}


@app.get("/api/exam/session/{session_id}")
async def get_exam_session(
    session_id: str,
    user_id: str = Depends(get_current_user),
) -> dict:
    from server.exam import load_session
    session = load_session(user_id, session_id)
    if not session:
        raise FastAPIHTTPException(status_code=404, detail="Session not found")
    return session


@app.get("/api/crypto/config")
async def crypto_config() -> dict:
    """Public crypto-payment metadata for the upgrade dialog."""
    addr = get_receive_address()
    return {
        "enabled": bool(addr),
        "address": addr,
        "assets": ["USDT", "USDC"],
        "network": "TRC20",
        "poll_interval_sec": POLL_INTERVAL_SEC,
        "default_plan_usd": 5.0,
    }


@app.post("/api/crypto/order")
async def crypto_order(
    body: CryptoOrderRequest,
    user_id: str = Depends(get_current_user),
) -> dict:
    if not get_receive_address():
        raise FastAPIHTTPException(
            status_code=503,
            detail={"error": "crypto_not_configured",
                    "message": "TRC20_RECEIVE_ADDRESS is not configured."},
        )
    try:
        order = create_order(user_id=user_id, asset=body.asset, base_usd=body.plan_usd)
    except (RuntimeError, ValueError) as exc:
        raise FastAPIHTTPException(status_code=400, detail=str(exc)) from exc
    return order_to_dict(order)


@app.get("/api/crypto/order/{order_id}")
async def crypto_order_status(
    order_id: str,
    user_id: str = Depends(get_current_user),
) -> dict:
    order = await check_order(order_id)
    if order is None:
        raise FastAPIHTTPException(status_code=404, detail="Order not found")
    if order.user_id != user_id:
        raise FastAPIHTTPException(status_code=403, detail="Not your order")
    return order_to_dict(order)


@app.post("/api/process")
async def process(
    body: ProcessRequest,
    user_id: str = Depends(enforce_budget),
) -> StreamingResponse:
    """Parse a source (URL/text), then stream a GPT-4o response."""
    tier = get_user_tier(user_id)

    # ── Link Analysis quotas (web pages + YouTube) ──────────────────────
    # Only applies when the user is in Link Analysis mode AND the source
    # actually starts with a URL.  Plain-text sources still go through.
    link_meta: dict | None = None
    is_link_request = False
    if body.scenario == "url":
        url_only, _ = _extract_leading_url(body.source or "")
        if _is_url(url_only):
            is_link_request = True
            link_limit = get_link_daily_limit(tier)
            link_used = get_link_count(user_id)
            if link_used >= link_limit:
                raise FastAPIHTTPException(
                    status_code=429,
                    detail=f"link_limit_reached:{link_used}/{link_limit}",
                )
            if _is_youtube(url_only):
                if tier == "free":
                    raise FastAPIHTTPException(
                        status_code=429,
                        detail="link_youtube_blocked:free",
                    )
                yt_meta = await asyncio.to_thread(fetch_youtube_metadata, url_only)
                duration = yt_meta.get("duration_seconds") if yt_meta else None
                if tier in ("pro", "paid"):
                    # Pro (and the legacy "paid" tier, which maps to Pro) is
                    # hard-capped at 30 min per video. If we can't determine
                    # the duration we must refuse rather than silently let an
                    # over-length video through.
                    if not isinstance(duration, int) or duration <= 0:
                        raise FastAPIHTTPException(
                            status_code=429,
                            detail=(
                                f"link_youtube_unknown_duration:0/"
                                f"{LINK_YOUTUBE_PRO_MAX_SECONDS}"
                            ),
                        )
                    if duration > LINK_YOUTUBE_PRO_MAX_SECONDS:
                        raise FastAPIHTTPException(
                            status_code=429,
                            detail=(
                                f"link_youtube_too_long:{duration}/"
                                f"{LINK_YOUTUBE_PRO_MAX_SECONDS}"
                            ),
                        )
                if yt_meta:
                    link_meta = {
                        "kind": "youtube",
                        "url": url_only,
                        "title": yt_meta.get("title", ""),
                        "channel": yt_meta.get("channel", ""),
                        "thumbnail": yt_meta.get("thumbnail", ""),
                        "duration_seconds": duration,
                    }
                else:
                    link_meta = {
                        "kind": "youtube",
                        "url": url_only,
                        "title": "",
                        "channel": "",
                        "thumbnail": "",
                        "duration_seconds": None,
                    }
            else:
                web_meta = await asyncio.to_thread(fetch_web_metadata, url_only)
                if web_meta:
                    link_meta = {
                        "kind": "web",
                        "url": url_only,
                        "title": web_meta.get("title", ""),
                        "site": web_meta.get("site", ""),
                        "thumbnail": web_meta.get("thumbnail", ""),
                    }
                else:
                    from urllib.parse import urlparse as _urlparse
                    link_meta = {
                        "kind": "web",
                        "url": url_only,
                        "title": "",
                        "site": _urlparse(url_only).netloc,
                        "thumbnail": "",
                    }

    try:
        parsed = await parse_source(body.source)
    except YouTubeNoSubtitlesError:
        raise FastAPIHTTPException(
            status_code=422,
            detail="link_youtube_no_subtitles",
        )
    if not parsed["text"]:
        async def err() -> "asyncio.AsyncIterator[bytes]":
            yield b"[error] empty source"
        return StreamingResponse(err(), status_code=400, media_type="text/plain")

    await ensure_safe_input(parsed["text"])

    # Resolve an attachment if the caller referenced one. Inject its parsed
    # text as a dedicated cached system block so follow-up turns reuse the
    # same prefix and hit Anthropic's prompt cache.
    attach_text = ""
    attach_name = ""
    if body.attachment_id:
        rec = get_attachment(user_id, body.attachment_id)
        if rec:
            attach_text = rec.get("text", "") or ""
            attach_name = rec.get("filename", "") or ""

    messages = build_messages(
        scenario=body.scenario,
        lang=body.lang,
        source_text=parsed["text"],
        source_kind=parsed["kind"],
        fallback=parsed["fallback"],
        tier=tier,
        attachment_text=attach_text,
        attachment_filename=attach_name,
    )
    mock = os.environ.get("MOCK_GENERATION", "").lower() in {"1", "true", "yes"}
    mock_samples = {
        "zh": "【演示模式】这是 MindBloom 的离线示例输出。\n\n- 你的输入已被解析\n- 流式渲染、种子库与导出功能均可正常体验\n- 配置 API Key 后即可获得真实 AI 结果\n",
        "en": "**[Demo mode]** This is an offline sample from MindBloom.\n\n- Your input has been parsed\n- Streaming, Seed Vault and export all work end-to-end\n- Add your API keys to enable real AI results\n",
        "es": "**[Modo demo]** Esta es una muestra offline de MindBloom.\n\n- Tu entrada se ha procesado\n- El streaming, la bóveda y la exportación funcionan\n- Añade tus API keys para resultados reales\n",
        "lo": "**[ໂໝດສາທິດ]** ນີ້ແມ່ນຕົວຢ່າງອອບລາຍຂອງ MindBloom.\n\n- ປ້ອນຂອງທ່ານຖືກປະມວນຜົນແລ້ວ\n- ຕື່ມ API Key ເພື່ອໄດ້ຜົນ AI ຈິງ\n",
        "th": "**[โหมดเดโม]** นี่คือตัวอย่างออฟไลน์ของ MindBloom\n\n- รับและประมวลผลอินพุตของคุณแล้ว\n- เพิ่ม API Key เพื่อใช้ผล AI จริง\n",
        "id": "**[Mode demo]** Ini contoh offline dari MindBloom.\n\n- Input Anda telah diproses\n- Tambahkan API Key untuk hasil AI sungguhan\n",
        "vi": "**[Chế độ demo]** Đây là bản mẫu offline của MindBloom.\n\n- Đầu vào của bạn đã được xử lý\n- Thêm API Key để nhận kết quả AI thật\n",
    }
    mock_text = mock_samples.get(body.lang, mock_samples["en"])

    async def event_stream():
        # Tell the client which parser branch was used (one JSON header line).
        meta = {
            "type": "meta",
            "kind": parsed["kind"],
            "fallback": parsed["fallback"],
            "source": parsed["source"],
            "scenario": body.scenario,
            "lang": body.lang,
            "link_preview": link_meta,
        }
        yield (json.dumps(meta, ensure_ascii=False) + "\n").encode("utf-8")

        acc = ""
        try:
            # Pick a semantic mode so the Pro Plus routing matrix knows
            # when to promote this turn to Sonnet (Mock Exam / long video /
            # large attachment / plain deep-learn all map through here).
            if body.scenario == "exam":
                _process_mode = MODE_EXAM
            elif is_link_request and isinstance(link_meta, dict) and (
                (link_meta.get("duration_seconds") or 0) > 15 * 60
            ):
                _process_mode = MODE_URL_LONG
            elif attach_text and len(attach_text) > 20_000:
                _process_mode = MODE_FILE_LARGE
            else:
                _process_mode = MODE_STANDARD
            async for delta in stream_for_tier(
                tier, messages,
                lang=body.lang, mock=mock, mock_text=mock_text,
                mode=_process_mode, user_id=user_id,
            ):
                if delta.startswith("\n[error]"):
                    err_payload = {"type": "error", "message": delta.strip()}
                    yield (b"\n" + json.dumps(err_payload, ensure_ascii=False).encode("utf-8"))
                    return
                acc += delta
                yield delta.encode("utf-8")
        except Exception as exc:
            logger.exception("stream_for_tier failed")
            err_payload = {"type": "error", "message": str(exc)}
            yield (b"\n" + json.dumps(err_payload, ensure_ascii=False).encode("utf-8"))
            return

        # Charge a notional cost; refine later with real token usage.
        increment_user_usage(user_id, cost=0.01)
        if is_link_request:
            try:
                increment_link_usage(user_id)
            except Exception:
                logger.exception("link usage increment failed")

        # Persist to Seed Vault and credit any pending referral.
        try:
            add_history(
                user_id=user_id,
                scenario=body.scenario,
                lang=body.lang,
                source_text=parsed.get("source") or parsed.get("text", ""),
                result_text=acc,
            )
        except Exception:
            logger.exception("history save failed")
        # Aggregate routing counters (Task #34). When an attachment is
        # included we record it as the "file" route so the file mode is
        # visible separately from the underlying scenario.
        try:
            resolved = "file" if attach_text else body.scenario
            record_route(resolved)
        except Exception:
            logger.exception("route counter failed")
        try:
            credit_if_pending(user_id)
        except Exception:
            logger.exception("referral credit failed")

    return StreamingResponse(
        event_stream(),
        media_type="text/plain; charset=utf-8",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )


@app.post("/api/agent")
async def agent_endpoint(
    body: AgentRequest,
    user_id: str = Depends(enforce_budget),
) -> StreamingResponse:
    """AI Agent: plan + streamed execution for Smart Auto mode."""
    from server.agent import run_agent_stream, AGENT_MARKER

    agent_route_holder: dict[str, str] = {}
    parsed = await parse_source(body.source)
    if not parsed["text"]:
        async def _err():
            yield b"[error] empty source"
        return StreamingResponse(_err(), status_code=400, media_type="text/plain")

    await ensure_safe_input(parsed["text"])
    tier = get_user_tier(user_id)

    async def event_stream():
        acc = ""
        async for chunk in run_agent_stream(parsed["text"], body.lang, tier, user_id=user_id):
            yield chunk
            try:
                decoded = chunk.decode("utf-8")
                if decoded.startswith(AGENT_MARKER):
                    # Sniff agent_plan events to capture the router's choice
                    # so we can record it as the Smart Auto sub-route.
                    try:
                        evt = json.loads(decoded[len(AGENT_MARKER):].strip())
                        if isinstance(evt, dict) and evt.get("type") == "agent_plan":
                            sc = evt.get("scenario")
                            if isinstance(sc, str) and sc:
                                agent_route_holder["scenario"] = sc
                    except Exception:
                        pass
                else:
                    acc += decoded
            except Exception:
                pass

        increment_user_usage(user_id, cost=0.015)
        try:
            add_history(
                user_id=user_id,
                scenario="smart_auto",
                lang=body.lang,
                source_text=parsed.get("source") or parsed.get("text", ""),
                result_text=acc,
            )
        except Exception:
            logger.exception("agent history save failed")
        try:
            record_route("smart_auto", agent_route=agent_route_holder.get("scenario"))
        except Exception:
            logger.exception("route counter failed")
        try:
            credit_if_pending(user_id)
        except Exception:
            logger.exception("agent referral credit failed")

    return StreamingResponse(
        event_stream(),
        media_type="text/plain; charset=utf-8",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )


@app.get("/api/memory")
async def get_memory(user_id: str = Depends(get_current_user)) -> dict:
    """Return the current user's Agent memory."""
    from server.memory import load_memory
    mem = load_memory(user_id)
    return {
        "topics": mem.get("topics", []),
        "goals": mem.get("goals", []),
        "lang": mem.get("lang", ""),
        "level": mem.get("level", ""),
        "session_count": mem.get("session_count", 0),
        "updated_at": mem.get("updated_at", 0),
    }


@app.delete("/api/memory")
async def delete_memory(user_id: str = Depends(get_current_user)) -> dict:
    """Clear the current user's Agent memory."""
    from server.memory import clear_memory
    clear_memory(user_id)
    return {"ok": True}


_ATTACH_SUPPORTED_EXTS = {"docx", "pdf", "txt", "md", "markdown", "jpg", "jpeg", "png", "gif", "webp"}
_ATTACH_IMAGE_EXTS = {"jpg", "jpeg", "png", "gif", "webp"}
_ATTACH_TEXT_EXTS = {"txt", "md", "markdown"}


@app.post("/api/upload")
async def upload_file(
    file: UploadFile = File(...),
    user_id: str = Depends(get_current_user),
) -> dict:
    """Extract text from an uploaded file (PDF / DOCX / TXT / MD / image).

    Tier-aware quotas:
      * Free    — 5 uploads/day · 10 MB · 30 pages
      * Pro     — 30 uploads/day · 25 MB · 100 pages
      * Pro Plus — unlimited · 50 MB · 300 pages

    Image files are OCR'd via Claude Vision (Pro Plus uses Sonnet; others use Haiku).

    Error responses use machine-parseable ``detail`` strings so the UI can
    render tier-aware messages:
      * 429 ``attach_limit_reached:used/limit``
      * 413 ``attach_too_large:mb/limit``
      * 422 ``attach_too_many_pages:pages/limit``
      * 415 ``attach_unsupported_type:.ext``
      * 422 ``attach_parse_failed:<short reason>``
    """
    import base64
    import io

    tier = get_user_tier(user_id)

    # ── Daily quota (Pro Plus = unlimited, signalled by limit == 0) ──
    daily_limit = get_file_daily_limit(tier)
    used = get_file_count(user_id)
    if daily_limit > 0 and used >= daily_limit:
        raise FastAPIHTTPException(
            status_code=429,
            detail=f"attach_limit_reached:{used}/{daily_limit}",
        )

    filename = file.filename or ""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in _ATTACH_SUPPORTED_EXTS:
        raise FastAPIHTTPException(
            status_code=415,
            detail=f"attach_unsupported_type:.{ext}",
        )

    content = await file.read()
    size_mb_limit = get_file_size_mb_limit(tier)
    max_bytes = size_mb_limit * 1024 * 1024
    if len(content) > max_bytes:
        actual_mb = len(content) / (1024 * 1024)
        raise FastAPIHTTPException(
            status_code=413,
            detail=f"attach_too_large:{actual_mb:.1f}/{size_mb_limit}",
        )

    text = ""
    kind = ""
    meta: dict[str, Any] = {}

    try:
        if ext == "docx":
            kind = "docx"
            import docx  # python-docx
            doc = docx.Document(io.BytesIO(content))
            text = "\n".join(p.text for p in doc.paragraphs if p.text.strip())

        elif ext == "pdf":
            kind = "pdf"
            import pdfplumber
            page_limit = get_file_page_limit(tier)
            with pdfplumber.open(io.BytesIO(content)) as pdf:
                total_pages = len(pdf.pages)
                if total_pages > page_limit:
                    raise FastAPIHTTPException(
                        status_code=422,
                        detail=f"attach_too_many_pages:{total_pages}/{page_limit}",
                    )
                pages = [page.extract_text() or "" for page in pdf.pages]
            text = "\n\n".join(p for p in pages if p.strip()).strip()
            meta["page_count"] = total_pages

        elif ext in _ATTACH_TEXT_EXTS:
            kind = "text"
            try:
                text = content.decode("utf-8")
            except UnicodeDecodeError:
                text = content.decode("utf-8", errors="replace")

        elif ext in _ATTACH_IMAGE_EXTS:
            kind = "image"
            client = anthropic.AsyncAnthropic()
            b64 = base64.b64encode(content).decode()
            mime = f"image/{'jpeg' if ext in ('jpg', 'jpeg') else ext}"
            model = resolve_model(tier, MODE_PHOTO, user_id=user_id)
            response = await client.messages.create(
                model=model,
                max_tokens=2000,
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": mime,
                                    "data": b64,
                                },
                            },
                            {
                                "type": "text",
                                "text": (
                                    "Extract and transcribe all text visible in this image, "
                                    "preserving the structure. If there is minimal text, "
                                    "describe the image content in detail."
                                ),
                            },
                        ],
                    }
                ],
            )
            text = (response.content[0].text if response.content else "").strip()
            log_cache_usage(getattr(response, "usage", None), label=f"attach.ocr:{model}")
            # Record OCR cost so the monthly circuit breaker sees it. Key
            # cost to the ACTUAL model chosen (Haiku vs Sonnet) so silent
            # downgrades by the breaker don't overcharge.
            ocr_cost = 0.015 if is_sonnet(model) else 0.003
            increment_user_usage(user_id, cost=ocr_cost)

    except FastAPIHTTPException:
        raise
    except Exception as exc:
        logger.exception("attach parse failed for %s", filename)
        reason = str(exc).splitlines()[0][:120] if str(exc) else type(exc).__name__
        raise FastAPIHTTPException(
            status_code=422,
            detail=f"attach_parse_failed:{reason}",
        )

    # Persist the parsed attachment so later /api/process and /api/chat turns
    # can re-inject it (as a cached system block) without re-uploading.
    # Failure here must be fatal — returning an attachment_id that does not
    # resolve on later turns would silently drop the file context. We only
    # increment the per-user daily counter AFTER a successful persist so a
    # failed upload does not burn through the user's quota.
    import secrets
    attachment_id = secrets.token_urlsafe(9)
    try:
        save_attachment(
            user_id,
            attachment_id,
            filename=filename,
            kind=kind,
            text=text,
            meta=meta,
        )
    except Exception as exc:
        logger.exception("save_attachment failed")
        raise FastAPIHTTPException(
            status_code=500,
            detail=f"attach_parse_failed:persist:{type(exc).__name__}",
        )

    try:
        increment_file_usage(user_id)
    except Exception:
        logger.exception("increment_file_usage failed")

    return {
        "attachment_id": attachment_id,
        "text": text,
        "filename": filename,
        "kind": kind,
        "char_count": len(text),
        **meta,
    }


_PHOTO_SYSTEM = """You are a multimodal study companion. The user has uploaded one or more images (photos of notes, textbook pages, handwritten formulas, exam questions, screenshots, diagrams, charts, etc.) along with a question or request.

Carefully look at every image, then answer the user's question with clarity and structure:
- If they ask you to read text, transcribe accurately and preserve formatting (lists, tables, equations).
- If they ask you to explain a concept shown in the image, give a clear breakdown with key terms.
- If they ask you to solve an exam question, show your reasoning step-by-step and state the final answer.
- If the user gives no specific instruction, summarize what's in the image and offer 2–3 useful follow-up actions.

Reply entirely in {lang_name}. Use Markdown formatting (headings, bullets, **bold** for key terms, code/math fences when appropriate)."""


_PHOTO_LANG_NAMES = {
    "zh": "Chinese (中文)", "en": "English", "es": "Spanish",
    "th": "Thai", "lo": "Lao", "id": "Indonesian", "vi": "Vietnamese",
}

_PHOTO_MAX_IMAGES = 5
_PHOTO_MAX_BYTES = 5 * 1024 * 1024  # 5 MB per image after frontend compression
_PHOTO_ALLOWED_MIME = {"image/jpeg", "image/png", "image/webp", "image/gif"}


@app.post("/api/photo")
async def photo_analyze(
    images: list[UploadFile] = File(...),
    question: str = "",
    lang: str = "zh",
    user_id: str = Depends(enforce_budget),
) -> StreamingResponse:
    """Vision-powered photo analysis. Free/Pro → Haiku, Pro Plus → Sonnet."""
    import base64

    if not images:
        raise FastAPIHTTPException(status_code=400, detail="No images provided")
    if len(images) > _PHOTO_MAX_IMAGES:
        raise FastAPIHTTPException(
            status_code=400,
            detail=f"Too many images (max {_PHOTO_MAX_IMAGES})",
        )

    tier = get_user_tier(user_id)
    photo_limit = get_photo_daily_limit(tier)
    photo_used = get_photo_count(user_id)
    if photo_used >= photo_limit:
        raise FastAPIHTTPException(
            status_code=429,
            detail=f"photo_limit_reached:{photo_used}/{photo_limit}",
        )

    image_blocks: list[dict] = []
    for upload in images:
        raw = await upload.read()
        if len(raw) > _PHOTO_MAX_BYTES:
            raise FastAPIHTTPException(
                status_code=413,
                detail=f"Image '{upload.filename}' too large (max 5 MB after compression)",
            )
        mime = (upload.content_type or "image/jpeg").lower()
        if mime not in _PHOTO_ALLOWED_MIME:
            raise FastAPIHTTPException(
                status_code=415,
                detail=f"Unsupported image type '{mime}'. Use JPEG/PNG/WebP/GIF.",
            )
        image_blocks.append({
            "type": "image",
            "source": {
                "type": "base64",
                "media_type": mime,
                "data": base64.b64encode(raw).decode(),
            },
        })

    q = (question or "").strip()
    if q:
        await ensure_safe_input(q)
    else:
        q = "Please read these images and explain what they contain. Highlight key concepts and offer 2–3 useful follow-up actions."

    lang_name = _PHOTO_LANG_NAMES.get(lang, "English")
    system_text = _PHOTO_SYSTEM.replace("{lang_name}", lang_name)
    model = resolve_model(tier, MODE_PHOTO, user_id=user_id)

    user_content = image_blocks + [{"type": "text", "text": q}]

    async def event_stream():
        client = anthropic.AsyncAnthropic()
        acc = ""
        try:
            async with client.messages.stream(
                model=model,
                max_tokens=2000,
                system=cached_system(system_text),
                messages=[{"role": "user", "content": user_content}],
            ) as stream:
                async for text_chunk in stream.text_stream:
                    acc += text_chunk
                    yield text_chunk.encode("utf-8")
                final = await stream.get_final_message()
                log_cache_usage(getattr(final, "usage", None), label=f"photo:{model}")
        except Exception as exc:
            logger.exception("photo analyze failed")
            yield f"\n\n[error] {exc}".encode("utf-8")
            return

        # Increment counters only after a successful generation.
        try:
            increment_photo_usage(user_id)
            cost = 0.02 if is_sonnet(model) else 0.008
            increment_user_usage(user_id, cost=cost)
            add_history(
                user_id=user_id,
                scenario="photo",
                lang=lang,
                source_text=f"[{len(image_blocks)} image(s)] {q[:200]}",
                result_text=acc,
            )
            record_route("photo")
        except Exception:
            logger.exception("photo post-processing failed")

    return StreamingResponse(
        event_stream(),
        media_type="text/plain; charset=utf-8",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )


@app.post("/api/generate")
async def generate(
    body: GenerateRequest,
    user_id: str = Depends(enforce_budget),
) -> dict:
    """Demo endpoint that runs all three guardrails before doing work."""
    await ensure_safe_input(body.prompt)
    # Real generation work would go here. We charge a notional cost per call.
    usage = increment_user_usage(user_id, cost=0.01)
    return {
        "ok": True,
        "echo": body.prompt,
        "usage": usage,
    }


class VerifyRequest(BaseModel):
    text: str
    lang: str = "en"


_LANG_NAMES = {
    "zh": "Chinese", "en": "English", "es": "Spanish",
    "th": "Thai", "lo": "Lao", "id": "Indonesian", "vi": "Vietnamese",
}

_EXTRACT_SYSTEM = """Extract the 3 most important verifiable factual claims from the following AI-generated educational content.

Return ONLY a JSON array of exactly 3 plain strings — one claim per item, no markdown, no explanation:
["claim 1", "claim 2", "claim 3"]

Rules:
- Each claim must be a self-contained factual statement (dates, numbers, scientific facts, historical events).
- Exclude opinions, recommendations, or stylistic statements.
- Keep each claim under 20 words."""

_EVALUATE_SYSTEM = """You are a knowledge accuracy verifier with access to real-time web search results.

For EACH claim provided, evaluate its accuracy using both your training knowledge and the supplied web search snippets.

Assign exactly one verdict:
- "accurate"   — confirmed by search results and/or established knowledge
- "uncertain"  — conflicting sources, outdated info, or insufficient evidence
- "inaccurate" — contradicted by search results or established knowledge

Return ONLY a valid JSON array — no markdown fences, no extra text:
[{{"claim":"...","verdict":"accurate|uncertain|inaccurate","explanation":"...","tip":"what to check if needed (optional)"}}]

Rules:
- Keep each explanation under 90 words.
- Respond entirely in {lang_name}.
- The "tip" field is optional — include it only when there's something genuinely worth verifying further."""


def _strip_json_fences(raw: str) -> str:
    raw = raw.strip()
    if raw.startswith("```"):
        parts = raw.split("```")
        raw = parts[1] if len(parts) > 1 else raw
        if raw.startswith("json"):
            raw = raw[4:]
    return raw.strip()


async def _tavily_search(claim: str, api_key: str) -> list[dict]:
    """Search Tavily for a single claim; returns up to 2 result snippets."""
    import httpx
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": api_key,
                    "query": claim,
                    "search_depth": "basic",
                    "max_results": 1,
                    "include_answer": False,
                    "include_raw_content": False,
                },
            )
            data = resp.json()
            return [
                {
                    "title": r.get("title", ""),
                    "url": r.get("url", ""),
                    "snippet": (r.get("content") or "")[:250],
                }
                for r in data.get("results", [])[:1]
            ]
    except Exception:
        return []


@app.post("/api/verify")
async def verify_content(
    body: VerifyRequest,
    user_id: str = Depends(get_current_user),
) -> dict:
    """Extract key claims, search web for each, then synthesize verdicts. Pro-only."""
    tier = get_user_tier(user_id)
    if tier == "free":
        raise FastAPIHTTPException(status_code=403, detail="Pro feature required")

    # ── Daily verify limit check ─────────────────────────────────────────────
    daily_limit = get_verify_daily_limit(tier)
    current_count = get_verify_count(user_id)
    if current_count >= daily_limit:
        raise FastAPIHTTPException(
            status_code=429,
            detail=f"verify_limit_reached:{current_count}/{daily_limit}",
        )

    text = body.text.strip()[:4000]
    if not text:
        return {"claims": []}

    tavily_key = os.environ.get("TAVILY_API_KEY", "")
    lang_name = _LANG_NAMES.get(body.lang, "English")
    client = anthropic.AsyncAnthropic()

    try:
        # ── Phase 1: Extract claims (max 3) ──────────────────────────────────
        extract_resp = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=300,
            system=cached_system(_EXTRACT_SYSTEM),
            messages=[{"role": "user", "content": text}],
        )
        log_cache_usage(getattr(extract_resp, "usage", None), label="verify.extract")
        raw_claims = _strip_json_fences(extract_resp.content[0].text if extract_resp.content else "[]")
        claim_strings: list[str] = json.loads(raw_claims)
        if not isinstance(claim_strings, list):
            claim_strings = []
        claim_strings = [c for c in claim_strings if isinstance(c, str)][:3]

        if not claim_strings:
            return {"claims": [], "web_search": False}

        # ── Phase 2: Parallel Tavily searches (1 result per claim) ───────────
        web_search = bool(tavily_key)
        search_results: list[list[dict]] = []
        if web_search:
            search_tasks = [_tavily_search(c, tavily_key) for c in claim_strings]
            search_results = list(await asyncio.gather(*search_tasks))
        else:
            search_results = [[] for _ in claim_strings]

        # ── Phase 3: Synthesize verdicts with context ─────────────────────────
        evidence_blocks = []
        for i, (claim, results) in enumerate(zip(claim_strings, search_results), 1):
            block = f"CLAIM {i}: {claim}"
            if results:
                snippets = "\n".join(
                    f"  - [{r['title']}] {r['snippet']}" for r in results
                )
                block += f"\nWeb search results:\n{snippets}"
            else:
                block += "\nWeb search results: (none available)"
            evidence_blocks.append(block)

        evidence_text = "\n\n".join(evidence_blocks)
        eval_system = _EVALUATE_SYSTEM.replace("{lang_name}", lang_name)

        eval_resp = await client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=1200,
            system=cached_system(eval_system),
            messages=[{"role": "user", "content": evidence_text}],
        )
        log_cache_usage(getattr(eval_resp, "usage", None), label="verify.evaluate")
        raw_eval = _strip_json_fences(eval_resp.content[0].text if eval_resp.content else "[]")
        verdicts: list[dict] = json.loads(raw_eval)
        if not isinstance(verdicts, list):
            verdicts = []

        # Attach source URLs to each verdict from the search results
        for i, verdict in enumerate(verdicts):
            if i < len(search_results) and search_results[i]:
                verdict["sources"] = [
                    {"title": r["title"], "url": r["url"]}
                    for r in search_results[i]
                    if r.get("url")
                ]

        # ── Increment verify usage counter ────────────────────────────────────
        new_count = increment_verify_usage(user_id)
        remaining = max(0, daily_limit - new_count)

        return {
            "claims": verdicts,
            "model": "claude-haiku-4-5",
            "web_search": web_search,
            "verify_calls_used": new_count,
            "verify_calls_remaining": remaining,
            "verify_daily_limit": daily_limit,
        }

    except json.JSONDecodeError:
        return {"claims": [], "error": "parse_error", "web_search": False}
    except Exception as exc:
        raise FastAPIHTTPException(status_code=502, detail=f"Verification failed: {exc}")


class ChatRequest(BaseModel):
    previous_content: str
    user_reply: str
    lang: str = "en"
    attachment_id: str | None = None
    # Pro Plus only: opt-in to answer this single turn with Sonnet instead
    # of the usual Haiku default. Consumes one of the user's daily
    # SONNET_DAILY_LIMITS credits.  Silently ignored on Free/Pro.
    force_sonnet: bool = False


@app.post("/api/chat")
async def chat_continue(
    body: ChatRequest,
    user_id: str = Depends(enforce_budget),
) -> StreamingResponse:
    """Continue a conversation from a previous AI-generated content block.

    When ``attachment_id`` references a still-valid attachment for this user,
    the parsed file text is injected as its own system block so Anthropic's
    prompt cache hits the same attachment on every follow-up turn.
    """
    from server.db import (
        get_sonnet_count,
        get_sonnet_daily_limit,
        increment_sonnet_usage,
    )

    tier = get_user_tier(user_id)
    attach_text = ""
    attach_name = ""
    if body.attachment_id:
        rec = get_attachment(user_id, body.attachment_id)
        if rec:
            attach_text = rec.get("text", "") or ""
            attach_name = rec.get("filename", "") or ""

    # ── "Answer with Sonnet" gate (Pro Plus only) ────────────────────────
    # We only honour force_sonnet for Pro Plus.  Free/Pro simply get their
    # usual Haiku reply without an error — the UI hides the toggle anyway.
    sonnet_turn = False
    if body.force_sonnet and tier == PRO_PLUS_TIER:
        daily_limit = get_sonnet_daily_limit(tier)
        used = get_sonnet_count(user_id)
        if used >= daily_limit:
            raise FastAPIHTTPException(
                status_code=429,
                detail={
                    "reason": "sonnet_limit_reached",
                    "used": used,
                    "limit": daily_limit,
                },
            )
        sonnet_turn = True

    messages = build_chat_messages(
        previous_content=body.previous_content[:2500],
        user_reply=body.user_reply.strip()[:1000],
        lang=body.lang,
        attachment_text=attach_text,
        attachment_filename=attach_name,
    )

    # Resolve the ACTUAL model here so cost accounting and Sonnet-credit
    # consumption track what was really served, not just what was
    # requested. If the invisible monthly circuit-breaker silently
    # downgrades Sonnet→Haiku, we must not burn one of the user's 20
    # daily Sonnet credits or overcharge the monthly counter.
    resolved_model = resolve_model(
        tier, MODE_CHAT_DAILY, force_sonnet=sonnet_turn, user_id=user_id,
    )
    actually_sonnet = is_sonnet(resolved_model)

    async def event_stream() -> "asyncio.AsyncIterator[bytes]":
        streamed_ok = False
        try:
            async for chunk in stream_for_tier(
                messages=messages,
                tier=tier,
                lang=body.lang,
                mode=MODE_CHAT_DAILY,
                force_sonnet=sonnet_turn,
                user_id=user_id,
            ):
                if chunk.startswith("[error]"):
                    yield json.dumps({"error": chunk}).encode() + b"\n"
                    return
                streamed_ok = True
                yield json.dumps({"delta": chunk}).encode() + b"\n"
        except Exception as exc:
            yield json.dumps({"error": str(exc)}).encode() + b"\n"
        finally:
            chat_cost = 0.02 if actually_sonnet else 0.005
            increment_user_usage(user_id, cost=chat_cost)
            if actually_sonnet and streamed_ok:
                try:
                    increment_sonnet_usage(user_id)
                except Exception:
                    logger.exception("increment_sonnet_usage failed")

    return StreamingResponse(
        event_stream(),
        media_type="text/plain; charset=utf-8",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )


# ---------------------------------------------------------------------------
# Chat Quiz (content-based interactive quiz in the chat panel)
# ---------------------------------------------------------------------------

class ChatQuizRequest(BaseModel):
    context: str
    lang: str = "en"
    count: int = 5


class ChatQuizAnswerRequest(BaseModel):
    context: str
    question: str
    model_answer: str
    user_answer: str
    lang: str = "en"
    question_index: int = 0


@app.post("/api/chat/quiz")
async def chat_quiz_generate(
    body: ChatQuizRequest,
    user_id: str = Depends(enforce_budget),
) -> dict:
    """Generate content-based quiz questions for the chat panel."""
    from server.exam import generate_content_questions
    tier = get_user_tier(user_id)
    questions = await generate_content_questions(
        context=body.context,
        lang=body.lang,
        count=max(1, min(body.count, 5)),
        tier=tier,
        user_id=user_id,
    )
    model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    cost = 0.012 if is_sonnet(model) else 0.003
    increment_user_usage(user_id, cost=cost)
    return {"questions": questions}


@app.post("/api/chat/quiz/answer")
async def chat_quiz_answer(
    body: ChatQuizAnswerRequest,
    user_id: str = Depends(enforce_budget),
) -> dict:
    """Score a user's answer to a chat quiz question and archive mistakes."""
    from server.exam import score_content_answer
    tier = get_user_tier(user_id)
    scoring = await score_content_answer(
        context=body.context,
        question=body.question,
        model_answer=body.model_answer,
        user_answer=body.user_answer,
        lang=body.lang,
        tier=tier,
        user_id=user_id,
    )
    model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    cost = 0.02 if is_sonnet(model) else 0.005
    increment_user_usage(user_id, cost=cost)

    archived = False
    if not scoring.get("is_correct", True):
        from server.notes import add_note, find_by_source_meta
        import time as _time
        ctx_hash = hashlib.sha256(body.context[:500].encode()).hexdigest()[:8]
        q_hash = hashlib.sha256(body.question.encode()).hexdigest()[:8]
        quiz_key = f"chatquiz:{user_id}:{ctx_hash}:{q_hash}:{body.question_index}"
        existing = find_by_source_meta(user_id, "quiz_key", quiz_key)
        if not existing:
            _loc: dict[str, dict[str, str]] = {
                "zh": {"mistake": "错题", "chat_quiz": "聊天测验", "q": "问题", "ua": "你的答案", "ra": "参考答案", "fb": "AI 点评", "na": "（未作答）"},
                "en": {"mistake": "mistake", "chat_quiz": "chat-quiz", "q": "Question", "ua": "Your Answer", "ra": "Reference Answer", "fb": "AI Feedback", "na": "(no answer)"},
                "es": {"mistake": "error", "chat_quiz": "quiz-chat", "q": "Pregunta", "ua": "Tu respuesta", "ra": "Respuesta de referencia", "fb": "Comentario AI", "na": "(sin respuesta)"},
                "th": {"mistake": "ข้อผิดพลาด", "chat_quiz": "แบบทดสอบ", "q": "คำถาม", "ua": "คำตอบของคุณ", "ra": "คำตอบอ้างอิง", "fb": "ข้อเสนอแนะ AI", "na": "(ไม่มีคำตอบ)"},
                "vi": {"mistake": "lỗi", "chat_quiz": "quiz-trò-chuyện", "q": "Câu hỏi", "ua": "Câu trả lời của bạn", "ra": "Câu trả lời tham khảo", "fb": "Nhận xét AI", "na": "(không có câu trả lời)"},
                "id": {"mistake": "kesalahan", "chat_quiz": "kuis-obrolan", "q": "Pertanyaan", "ua": "Jawaban Anda", "ra": "Jawaban Referensi", "fb": "Umpan Balik AI", "na": "(tidak ada jawaban)"},
                "lo": {"mistake": "ຜິດ", "chat_quiz": "ແບບທົດສອບ", "q": "ຄຳຖາມ", "ua": "ຄຳຕອບຂອງທ່ານ", "ra": "ຄຳຕອບອ້າງອີງ", "fb": "ຄຳຄິດເຫັນ AI", "na": "(ບໍ່ມີຄຳຕອບ)"},
            }
            lc = _loc.get(body.lang, _loc["en"])
            title = f"[{lc['mistake']}] Q{body.question_index + 1}: {body.question[:60]}"
            content = (
                f"**{lc['q']}**\n\n{body.question}\n\n"
                f"**{lc['ua']}**\n\n{body.user_answer or lc['na']}\n\n"
                f"**{lc['ra']}**\n\n{scoring.get('model_answer', body.model_answer)}\n\n"
                f"**{lc['fb']}**\n\n{scoring.get('feedback', '')}"
            )
            one_day_ms = int(_time.time() * 1000) + 86_400_000
            canonical_tags = list(dict.fromkeys(["错题", lc["mistake"], lc["chat_quiz"]]))
            add_note(
                user_id,
                title=title,
                content=content,
                tags=canonical_tags,
                source="exam_mistake",
                source_meta={
                    "quiz_key": quiz_key, 
                    "question_index": body.question_index,
                    "lang": body.lang
                },
                next_review_at_ms=one_day_ms,
                review_interval_days=1,
            )
            archived = True

    return {
        "is_correct": scoring.get("is_correct", False),
        "score": scoring.get("score", 0),
        "feedback": scoring.get("feedback", ""),
        "model_answer": scoring.get("model_answer", body.model_answer),
        "archived_mistake": archived,
    }


_DIST_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "dist")
if os.path.isdir(_DIST_DIR):
    _assets_dir = os.path.join(_DIST_DIR, "assets")
    if os.path.isdir(_assets_dir):
        app.mount("/assets", StaticFiles(directory=_assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        candidate = os.path.join(_DIST_DIR, full_path)
        if full_path and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(_DIST_DIR, "index.html"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("server.main:app", host="0.0.0.0", port=8000, reload=True)
