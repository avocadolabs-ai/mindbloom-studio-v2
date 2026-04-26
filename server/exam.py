"""MindBloom Exam Engine — per-user exam sessions with AI question generation and scoring."""
from __future__ import annotations

import json
import logging
import re
import time
import uuid
from typing import Any

from replit import db

from server.llm import (
    _get_anthropic,
    _HAIKU_MODEL,
    _SONNET_MODEL,
    cached_system,
    log_cache_usage,
    resolve_model,
    MODE_EXAM,
)
from server.db import FREE_TIER

logger = logging.getLogger("server.exam")

EXAM_TYPES: dict[str, str] = {
    "hsk1": "HSK Level 1",
    "hsk2": "HSK Level 2",
    "hsk3": "HSK Level 3",
    "hsk4": "HSK Level 4",
    "hsk5": "HSK Level 5",
    "hsk6": "HSK Level 6",
    "toefl": "TOEFL",
    "ielts_a": "IELTS Academic",
    "ielts_g": "IELTS General Training",
    "gre": "GRE",
    "gmat": "GMAT",
    "toeic": "TOEIC",
}

_QUESTION_SYSTEM = """You are an expert exam question generator for standardized tests.
Generate ONE realistic exam question of the specified type and difficulty.

Return ONLY a JSON object:
{
  "question": "The full question text (include multiple choice options A/B/C/D if applicable, formatted clearly)",
  "answer": "The correct/model answer with brief explanation (2-4 sentences)"
}

Rules:
- Match the authentic format and difficulty of the real exam
- For HSK: include vocabulary/grammar/reading questions with Chinese characters and pinyin where appropriate
- For TOEFL/IELTS: include writing tasks, reading comprehension, or grammar questions
- For GRE/GMAT: include verbal reasoning, critical reasoning, or quantitative questions
- Make questions that require real knowledge, not trivial
- No markdown fences, no extra text. JSON only."""

_SCORING_SYSTEM = """You are an expert exam evaluator. Score the student's answer and provide constructive feedback.

Return ONLY a JSON object:
{
  "score": <integer 0-100>,
  "is_correct": <true if score >= 60>,
  "feedback": "2-4 sentences: what was right, what was wrong, how to improve. Be specific and encouraging.",
  "model_answer": "The ideal answer or reference answer"
}

Rules:
- Be fair but rigorous — match the standards of the real exam
- For multiple choice: it's either right (100) or wrong (0), with explanation
- For writing tasks: grade on content, structure, vocabulary, grammar
- Feedback must be actionable
- No markdown fences. JSON only."""


def _session_key(user_id: str, session_id: str) -> str:
    return f"exam:{user_id}:{session_id}"


def _index_key(user_id: str) -> str:
    return f"exam_idx:{user_id}"


def _load_index(user_id: str) -> list[str]:
    try:
        raw = db.get(_index_key(user_id))
        if raw is None:
            return []
        if isinstance(raw, list):
            return raw
        return json.loads(str(raw))
    except Exception:
        return []


def _save_index(user_id: str, index: list[str]) -> None:
    db[_index_key(user_id)] = index


def load_session(user_id: str, session_id: str) -> dict[str, Any] | None:
    key = _session_key(user_id, session_id)
    logger.debug(f"load_session key={key!r}")
    try:
        raw = db.get(key)
        if raw is None:
            return None
        if isinstance(raw, dict):
            return raw
        return json.loads(str(raw))
    except Exception:
        return None


def save_session(user_id: str, session: dict[str, Any]) -> None:
    session_id = session["id"]
    key = _session_key(user_id, session_id)
    logger.debug(f"save_session key={key!r}")
    db[key] = session
    idx = _load_index(user_id)
    if session_id not in idx:
        idx.append(session_id)
        _save_index(user_id, idx)


def list_sessions(user_id: str, limit: int = 20) -> list[dict[str, Any]]:
    idx = _load_index(user_id)
    sessions = []
    for sid in reversed(idx[-limit:]):
        s = load_session(user_id, sid)
        if s:
            sessions.append({
                "id": s["id"],
                "exam_type": s["exam_type"],
                "exam_label": EXAM_TYPES.get(s["exam_type"], s["exam_type"]),
                "created_at": s.get("created_at", 0),
                "completed": s.get("completed", False),
                "question_count": len(s.get("questions", [])),
                "wrong_count": sum(1 for q in s.get("questions", []) if not q.get("is_correct", True)),
                "avg_score": (
                    sum(q.get("score", 0) for q in s.get("questions", []))
                    // max(1, len(s.get("questions", [])))
                ),
            })
    return sessions


def create_session(user_id: str, exam_type: str) -> dict[str, Any]:
    if exam_type not in EXAM_TYPES:
        raise ValueError(f"Unknown exam type: {exam_type}")
    session: dict[str, Any] = {
        "id": str(uuid.uuid4())[:8],
        "user_id": user_id,
        "exam_type": exam_type,
        "exam_label": EXAM_TYPES[exam_type],
        "questions": [],
        "created_at": int(time.time()),
        "completed": False,
    }
    save_session(user_id, session)
    return session


async def generate_question(
    exam_type: str,
    lang: str = "en",
    *,
    tier: str = FREE_TIER,
    user_id: str | None = None,
) -> dict[str, Any]:
    client = _get_anthropic()
    if client is None:
        raise RuntimeError("AI client not available")

    exam_label = EXAM_TYPES.get(exam_type, exam_type)
    lang_note = f"Write the question in {'Chinese (Simplified) with pinyin where helpful' if lang == 'zh' else 'English'}."

    prompt = f"Exam type: {exam_label}\n{lang_note}\nGenerate one realistic question."

    def _parse_question_json(text: str) -> dict[str, Any]:
        raw = text.strip()
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            match = re.search(r'\{[\s\S]*\}', raw)
            if match:
                try:
                    return json.loads(match.group())
                except json.JSONDecodeError:
                    pass
            raise RuntimeError(f"Could not parse question JSON from model response: {raw[:200]!r}")

    model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    messages = [{"role": "user", "content": prompt}]
    response = await client.messages.create(
        model=model,
        max_tokens=1000,
        system=cached_system(_QUESTION_SYSTEM),
        messages=messages,
        temperature=0.9,
    )
    log_cache_usage(getattr(response, "usage", None), label=f"exam.generate:{model}")
    try:
        return _parse_question_json(response.content[0].text)
    except RuntimeError:
        retry_messages = messages + [
            {"role": "assistant", "content": response.content[0].text},
            {"role": "user", "content": "Return ONLY valid JSON. No extra text, no line breaks inside strings."},
        ]
        retry_response = await client.messages.create(
            model=model,
            max_tokens=1000,
            system=cached_system(_QUESTION_SYSTEM),
            messages=retry_messages,
            temperature=0.9,
        )
        log_cache_usage(getattr(retry_response, "usage", None), label=f"exam.generate.retry:{model}")
        return _parse_question_json(retry_response.content[0].text)


async def score_answer(
    exam_type: str,
    question: str,
    user_answer: str,
    lang: str = "en",
    *,
    tier: str = FREE_TIER,
    user_id: str | None = None,
) -> dict[str, Any]:
    client = _get_anthropic()
    if client is None:
        raise RuntimeError("AI client not available")

    exam_label = EXAM_TYPES.get(exam_type, exam_type)
    lang_note = f"Write the feedback in {'Chinese (Simplified)' if lang == 'zh' else 'English'}."

    prompt = (
        f"Exam: {exam_label}\n"
        f"Question: {question}\n"
        f"Student answer: {user_answer or '(no answer provided)'}\n"
        f"{lang_note}"
    )

    def _parse_score_json(text: str) -> dict[str, Any]:
        raw = text.strip()
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            match = re.search(r'\{[\s\S]*\}', raw)
            if match:
                try:
                    return json.loads(match.group())
                except json.JSONDecodeError:
                    pass
            raise RuntimeError(f"Could not parse score JSON from model response: {raw[:200]!r}")

    model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    response = await client.messages.create(
        model=model,
        max_tokens=600,
        system=cached_system(_SCORING_SYSTEM),
        messages=[{"role": "user", "content": prompt}],
        temperature=0,
    )
    log_cache_usage(getattr(response, "usage", None), label=f"exam.score:{model}")
    return _parse_score_json(response.content[0].text)


# ---------------------------------------------------------------------------
# Content-based chat quiz helpers (no fixed exam type)
# ---------------------------------------------------------------------------

_CONTENT_QUESTION_SYSTEM = """You are an expert quiz question generator.
Given the provided learning content, generate open-ended questions that test the
reader's understanding of the key ideas, concepts, and details.

Return ONLY a JSON array (no markdown fences, no extra text):
[
  {"question": "...", "model_answer": "A clear, complete answer in 1-3 sentences"},
  ...
]

Rules:
- Questions must be directly answerable from the provided content
- Avoid trivial or yes/no questions — ask for explanations, comparisons, or applications
- The model_answer should be a concise but complete reference answer
- Match the language specified"""

_CONTENT_SCORING_SYSTEM = """You are an expert evaluator. Score the student's answer to a content-based question.

Return ONLY a JSON object (no markdown fences):
{
  "score": <integer 0-100>,
  "is_correct": <true if score >= 60>,
  "feedback": "2-3 sentences: what was right, what was wrong, how to improve.",
  "model_answer": "The ideal reference answer"
}

Rules:
- Be fair but rigorous — partial credit is allowed
- Score >= 60 is correct, < 60 is incorrect
- Feedback must be specific and encouraging
- Write feedback in the language specified"""


async def generate_content_questions(
    context: str,
    lang: str = "en",
    count: int = 5,
    *,
    tier: str = FREE_TIER,
    user_id: str | None = None,
) -> list[dict[str, Any]]:
    """Generate quiz questions based on a content block."""
    client = _get_anthropic()
    if client is None:
        raise RuntimeError("AI client not available")

    lang_names = {
        "zh": "Chinese (Simplified)",
        "en": "English",
        "es": "Spanish",
        "lo": "Lao",
        "th": "Thai",
        "id": "Indonesian",
        "vi": "Vietnamese",
    }
    lang_name = lang_names.get(lang, "English")
    lang_note = f"Write ALL questions and answers in {lang_name}."
    prompt = (
        f"Content:\n{context[:3000]}\n\n"
        f"{lang_note}\n"
        f"Generate exactly {count} questions as a JSON array."
    )

    def _parse_valid(raw: str) -> list[dict[str, Any]]:
        if raw.startswith("```"):
            raw = raw.split("```")[1]
            if raw.startswith("json"):
                raw = raw[4:]
            raw = raw.strip()
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return []
        if not isinstance(parsed, list):
            parsed = parsed.get("questions", []) if isinstance(parsed, dict) else []
        return [
            q for q in parsed
            if isinstance(q, dict)
            and isinstance(q.get("question"), str) and q["question"].strip()
            and isinstance(q.get("model_answer"), str) and q["model_answer"].strip()
        ]

    model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    response = await client.messages.create(
        model=model,
        max_tokens=1200,
        system=cached_system(_CONTENT_QUESTION_SYSTEM),
        messages=[{"role": "user", "content": prompt}],
        temperature=0.8,
    )
    log_cache_usage(getattr(response, "usage", None), label=f"chat_quiz.generate:{model}")
    valid = _parse_valid(response.content[0].text.strip())

    if len(valid) < count:
        needed = count - len(valid)
        prior_qs = "\n".join(f"- {q['question']}" for q in valid)
        retry_prompt = (
            f"Content:\n{context[:3000]}\n\n"
            f"{lang_note}\n"
            f"Already generated:\n{prior_qs}\n\n"
            f"Generate exactly {needed} ADDITIONAL questions as a JSON array. "
            f"Do not repeat any question from the 'Already generated' list."
        )
        retry_response = await client.messages.create(
            model=model,
            max_tokens=800,
            system=cached_system(_CONTENT_QUESTION_SYSTEM),
            messages=[{"role": "user", "content": retry_prompt}],
            temperature=0.9,
        )
        log_cache_usage(getattr(retry_response, "usage", None), label=f"chat_quiz.retry:{model}")
        valid.extend(_parse_valid(retry_response.content[0].text.strip()))

    return valid[:count]


async def score_content_answer(
    context: str,
    question: str,
    model_answer: str,
    user_answer: str,
    lang: str = "en",
    *,
    tier: str = FREE_TIER,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Score a user's answer to a content-based quiz question."""
    client = _get_anthropic()
    if client is None:
        raise RuntimeError("AI client not available")

    lang_names = {
        "zh": "Chinese (Simplified)",
        "en": "English",
        "es": "Spanish",
        "lo": "Lao",
        "th": "Thai",
        "id": "Indonesian",
        "vi": "Vietnamese",
    }
    lang_name = lang_names.get(lang, "English")
    lang_note = f"Write ALL feedback in {lang_name}."
    prompt = (
        f"Reference content:\n{context[:1500]}\n\n"
        f"Question: {question}\n"
        f"Reference answer: {model_answer}\n"
        f"Student answer: {user_answer or '(no answer provided)'}\n"
        f"{lang_note}"
    )

    model = resolve_model(tier, MODE_EXAM, user_id=user_id)
    response = await client.messages.create(
        model=model,
        max_tokens=400,
        system=cached_system(_CONTENT_SCORING_SYSTEM),
        messages=[{"role": "user", "content": prompt}],
        temperature=0,
    )
    log_cache_usage(getattr(response, "usage", None), label=f"chat_quiz.score:{model}")
    raw = response.content[0].text.strip()
    if raw.startswith("```"):
        raw = raw.split("```")[1]
        if raw.startswith("json"):
            raw = raw[4:]
        raw = raw.strip()
    try:
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise ValueError("expected dict")
        return {
            "score": int(parsed["score"]) if isinstance(parsed.get("score"), (int, float)) else 0,
            "is_correct": bool(parsed.get("is_correct", False)),
            "feedback": str(parsed.get("feedback", "")),
            "model_answer": str(parsed.get("model_answer") or model_answer),
        }
    except (json.JSONDecodeError, ValueError, KeyError):
        return {
            "score": 50,
            "is_correct": True,
            "feedback": "",
            "model_answer": model_answer,
            "scoring_error": True,
        }
