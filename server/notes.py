"""Per-user knowledge base — the 'Second Brain' notes layer.

Each note is stored under ``note:<user_id>:<id>`` with an index list at
``note_idx:<user_id>`` (newest first). We cap per-user notes at MAX_PER_USER
and prune the oldest on insert.

A note has these fields:
- id, user_id
- title (short)
- content (full text)
- tags (list of strings)
- source: "manual" | "generated" | "exam_mistake"
- source_meta (optional dict; e.g. exam session/question id for dedup)
- pinned (bool — pinned notes sort to top in lists)
- created_at_ms, updated_at_ms
- next_review_at_ms, review_count, review_interval_days (used by review scheduler)
"""
from __future__ import annotations

import time
import uuid
from typing import Any, Literal

from replit import db

ITEM_PREFIX = "note:"
INDEX_PREFIX = "note_idx:"
MAX_PER_USER = 500
PREVIEW_CHARS = 200

NoteSource = Literal["manual", "generated", "exam_mistake"]


def _item_key(user_id: str, item_id: str) -> str:
    return f"{ITEM_PREFIX}{user_id}:{item_id}"


def _idx_key(user_id: str) -> str:
    return f"{INDEX_PREFIX}{user_id}"


def _load_index(user_id: str) -> list[str]:
    raw = db.get(_idx_key(user_id)) or []
    return [str(x) for x in raw]


def _save_index(user_id: str, ids: list[str]) -> None:
    db[_idx_key(user_id)] = ids


def _now_ms() -> int:
    return int(time.time() * 1000)


def _normalize_tags(tags: list[str] | None) -> list[str]:
    if not tags:
        return []
    seen: set[str] = set()
    out: list[str] = []
    for t in tags:
        s = (t or "").strip()
        if not s or s in seen:
            continue
        seen.add(s)
        out.append(s[:40])
        if len(out) >= 8:
            break
    return out


def _to_public(d: dict[str, Any], full: bool = True) -> dict[str, Any]:
    """Project storage dict to API-safe shape."""
    content = d.get("content") or ""
    return {
        "id": d.get("id"),
        "title": d.get("title") or "",
        "content": content if full else content[:PREVIEW_CHARS],
        "preview": content[:PREVIEW_CHARS],
        "tags": list(d.get("tags") or []),
        "source": d.get("source") or "manual",
        "source_meta": dict(d.get("source_meta") or {}),
        "pinned": bool(d.get("pinned", False)),
        "created_at_ms": d.get("created_at_ms", 0),
        "updated_at_ms": d.get("updated_at_ms", 0),
        "next_review_at_ms": d.get("next_review_at_ms"),
        "review_count": d.get("review_count", 0),
        "review_interval_days": d.get("review_interval_days"),
    }


def add_note(
    user_id: str,
    title: str,
    content: str,
    tags: list[str] | None = None,
    source: str = "manual",
    source_meta: dict[str, Any] | None = None,
    next_review_at_ms: int | None = None,
    review_interval_days: int | None = None,
) -> dict[str, Any]:
    now = _now_ms()
    note: dict[str, Any] = {
        "id": uuid.uuid4().hex[:12],
        "user_id": user_id,
        "title": (title or "").strip()[:200],
        "content": content or "",
        "tags": _normalize_tags(tags),
        "source": source if source in ("manual", "generated", "exam_mistake") else "manual",
        "source_meta": dict(source_meta or {}),
        "pinned": False,
        "created_at_ms": now,
        "updated_at_ms": now,
        "next_review_at_ms": next_review_at_ms,
        "review_count": 0,
        "review_interval_days": review_interval_days,
    }
    db[_item_key(user_id, note["id"])] = note

    ids = _load_index(user_id)
    ids.insert(0, note["id"])
    if len(ids) > MAX_PER_USER:
        for old in ids[MAX_PER_USER:]:
            try:
                del db[_item_key(user_id, old)]
            except KeyError:
                pass
        ids = ids[:MAX_PER_USER]
    _save_index(user_id, ids)
    return _to_public(note)


def get_note(user_id: str, note_id: str) -> dict[str, Any] | None:
    raw = db.get(_item_key(user_id, note_id))
    if not raw:
        return None
    return _to_public(dict(raw))


def update_note(
    user_id: str,
    note_id: str,
    title: str | None = None,
    content: str | None = None,
    tags: list[str] | None = None,
) -> dict[str, Any] | None:
    raw = db.get(_item_key(user_id, note_id))
    if not raw:
        return None
    note = dict(raw)
    if title is not None:
        note["title"] = title.strip()[:200]
    if content is not None:
        note["content"] = content
    if tags is not None:
        note["tags"] = _normalize_tags(tags)
    note["updated_at_ms"] = _now_ms()
    db[_item_key(user_id, note_id)] = note
    return _to_public(note)


def delete_note(user_id: str, note_id: str) -> bool:
    try:
        del db[_item_key(user_id, note_id)]
    except KeyError:
        return False
    ids = _load_index(user_id)
    ids = [x for x in ids if x != note_id]
    _save_index(user_id, ids)
    return True


def set_pinned(user_id: str, note_id: str, pinned: bool) -> dict[str, Any] | None:
    """Toggle pin state on a note. Pinned notes sort to top in list_notes()."""
    raw = db.get(_item_key(user_id, note_id))
    if not raw:
        return None
    note = dict(raw)
    note["pinned"] = bool(pinned)
    note["updated_at_ms"] = _now_ms()
    db[_item_key(user_id, note_id)] = note
    return _to_public(note)


def list_notes(
    user_id: str,
    tag: str | None = None,
    q: str | None = None,
    source: str | None = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    """List notes (pinned first, then newest first), optionally filtered."""
    ids = _load_index(user_id)
    needle = (q or "").strip().lower()
    tag_norm = (tag or "").strip()
    out: list[dict[str, Any]] = []
    for nid in ids:
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        d = dict(raw)
        if tag_norm and tag_norm not in (d.get("tags") or []):
            continue
        if source and d.get("source") != source:
            continue
        if needle:
            hay = (d.get("title") or "") + "\n" + (d.get("content") or "")
            if needle not in hay.lower():
                continue
        out.append(_to_public(d, full=False))
    # Sort: pinned first (descending), then by updated_at_ms (newest first)
    out.sort(key=lambda n: (not n.get("pinned", False), -int(n.get("updated_at_ms") or 0)))
    return out[:limit]


def search_notes(user_id: str, query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Relevance-ranked keyword search across title + content.

    Scoring:
    - Title exact substring match: +10 (very strong signal)
    - Title token match: +3 per token
    - Content token match: +1 per token (capped per term)
    - Pinned bonus: +5
    - Recency decay: +2 if updated within 7 days, +1 within 30 days
    """
    needle = (query or "").strip().lower()
    if not needle:
        return []
    tokens = [t for t in needle.split() if t]
    now_ms = _now_ms()
    week_ms = 7 * DAY_MS
    month_ms = 30 * DAY_MS

    ids = _load_index(user_id)
    scored: list[tuple[float, dict[str, Any]]] = []
    for nid in ids:
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        d = dict(raw)
        title = (d.get("title") or "").lower()
        content = (d.get("content") or "").lower()
        if needle not in title and needle not in content:
            # Quick reject: at least the full query OR every token must hit somewhere
            if not all(tok in title or tok in content for tok in tokens):
                continue

        score = 0.0
        if needle in title:
            score += 10.0
        for tok in tokens:
            if tok in title:
                score += 3.0
            if tok in content:
                score += 1.0
        if d.get("pinned"):
            score += 5.0
        updated = int(d.get("updated_at_ms") or 0)
        if updated > 0:
            age = now_ms - updated
            if age <= week_ms:
                score += 2.0
            elif age <= month_ms:
                score += 1.0
        scored.append((score, _to_public(d)))

    scored.sort(key=lambda kv: -kv[0])
    return [n for _, n in scored[:limit]]


def find_related_notes(user_id: str, note_id: str, limit: int = 5) -> list[dict[str, Any]]:
    """Find notes related to a given note based on shared tags, language, and content overlap."""
    source_raw = db.get(_item_key(user_id, note_id))
    if not source_raw:
        return []
    source = dict(source_raw)
    source_tags = set(source.get("tags") or [])
    source_lang = source.get("source_meta", {}).get("lang")
    source_text = ((source.get("title") or "") + " " + (source.get("content") or "")).lower()
    
    # Extract simple keywords from title (3+ chars)
    source_tokens = [t for t in (source.get("title") or "").lower().split() if len(t) > 2]

    ids = _load_index(user_id)
    scored: list[tuple[float, dict[str, Any]]] = []
    
    for nid in ids:
        if nid == note_id:
            continue
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        d = dict(raw)
        score = 0.0
        
        # Shared tags: +5 per tag
        d_tags = d.get("tags") or []
        for t in d_tags:
            if t in source_tags:
                score += 5.0
        
        # Language match: +2
        d_lang = d.get("source_meta", {}).get("lang")
        if source_lang and d_lang == source_lang:
            score += 2.0
            
        # Title token match: +3 per token
        d_title = (d.get("title") or "").lower()
        for tok in source_tokens:
            if tok in d_title:
                score += 3.0
                
        # Content overlap: if many source tokens appear in d's content
        d_content = (d.get("content") or "").lower()
        match_count = 0
        for tok in source_tokens:
            if tok in d_content:
                match_count += 1
        if match_count > 0:
            score += min(5.0, match_count * 0.5)

        if score > 0:
            scored.append((score, _to_public(d, full=False)))

    scored.sort(key=lambda kv: -kv[0])
    return [n for _, n in scored[:limit]]


def all_tags(user_id: str) -> list[dict[str, Any]]:
    """Aggregate distinct tags with counts (ordered by count desc)."""
    ids = _load_index(user_id)
    counts: dict[str, int] = {}
    for nid in ids:
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        for t in raw.get("tags") or []:
            counts[t] = counts.get(t, 0) + 1
    ordered = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [{"tag": t, "count": c} for t, c in ordered]


DAY_MS = 86_400_000  # 1 day in milliseconds
# Review uses exponential doubling (1→2→4→8→16→30 days, capped at 30)


def get_due_notes(user_id: str, now_ms: int | None = None) -> list[dict[str, Any]]:
    """Return all notes whose next_review_at_ms is in the past (due for review).

    Includes any note enrolled in spaced repetition (exam_mistake notes auto-enroll;
    other notes can be enrolled manually via enroll_for_review()).
    """
    if now_ms is None:
        now_ms = _now_ms()
    ids = _load_index(user_id)
    out: list[dict[str, Any]] = []
    for nid in ids:
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        d = dict(raw)
        nrat = d.get("next_review_at_ms")
        # Legacy exam_mistake notes without schedule — auto-enroll as due
        if nrat is None and d.get("source") == "exam_mistake":
            d["next_review_at_ms"] = now_ms - 1
            d["review_count"] = 0
            d["review_interval_days"] = 1
            db[_item_key(user_id, nid)] = d
            nrat = now_ms - 1
        if nrat is None:
            continue
        if nrat <= now_ms:
            out.append(_to_public(d))
    return out


def get_upcoming_schedule(
    user_id: str, days: int = 14, now_ms: int | None = None
) -> list[dict[str, Any]]:
    """Return notes scheduled for review within the next `days` days (excluding already-due).

    Each item: { date_ms, days_from_now, note }
    Sorted by next_review_at_ms ascending.
    """
    if now_ms is None:
        now_ms = _now_ms()
    horizon_ms = now_ms + days * DAY_MS
    ids = _load_index(user_id)
    items: list[dict[str, Any]] = []
    for nid in ids:
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        d = dict(raw)
        nrat = d.get("next_review_at_ms")
        if nrat is None:
            continue
        # Only future-scheduled (skip already due, those go to /api/review/due)
        if nrat <= now_ms or nrat > horizon_ms:
            continue
        items.append(
            {
                "date_ms": int(nrat),
                "days_from_now": max(0, int((nrat - now_ms) // DAY_MS)),
                "note": _to_public(d, full=False),
            }
        )
    items.sort(key=lambda x: x["date_ms"])
    return items


def enroll_for_review(user_id: str, note_id: str) -> dict[str, Any] | None:
    """Manually enroll a note into the spaced-repetition queue (sets it as due now)."""
    raw = db.get(_item_key(user_id, note_id))
    if not raw:
        return None
    note = dict(raw)
    now = _now_ms()
    note["next_review_at_ms"] = now  # immediately due
    note["review_interval_days"] = 1
    if note.get("review_count") is None:
        note["review_count"] = 0
    note["updated_at_ms"] = now
    db[_item_key(user_id, note_id)] = note
    return _to_public(note)


def update_review_result(user_id: str, note_id: str, remembered: bool) -> dict[str, Any] | None:
    """Update spaced-repetition schedule after a review.

    Operates on any note that has been enrolled in spaced repetition (i.e. has
    next_review_at_ms set). Notes without a schedule are rejected to prevent
    accidental enrollment via the review endpoint.

    remembered=True  → double the interval (cap at 30 days)
    remembered=False → reset to 1-day interval
    """
    raw = db.get(_item_key(user_id, note_id))
    if not raw:
        return None
    note = dict(raw)
    if note.get("next_review_at_ms") is None:
        return None  # Guard: only review-enrolled notes can be reviewed
    now = _now_ms()

    current_interval = int(note.get("review_interval_days") or 1)
    review_count = int(note.get("review_count") or 0)

    if remembered:
        new_interval = min(current_interval * 2, 30)
    else:
        new_interval = 1

    note["review_interval_days"] = new_interval
    note["review_count"] = review_count + 1
    note["next_review_at_ms"] = now + new_interval * DAY_MS
    note["updated_at_ms"] = now

    db[_item_key(user_id, note_id)] = note
    return _to_public(note)


def find_by_source_meta(user_id: str, key: str, value: Any) -> dict[str, Any] | None:
    """Find the first note whose source_meta[key] == value. Used for idempotent archiving."""
    ids = _load_index(user_id)
    for nid in ids:
        raw = db.get(_item_key(user_id, nid))
        if not raw:
            continue
        meta = raw.get("source_meta") or {}
        if meta.get(key) == value:
            return _to_public(dict(raw))
    return None
