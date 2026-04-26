"""MindBloom Agent — Tool definitions and execution."""
from __future__ import annotations

import logging
from urllib.parse import quote_plus

import httpx
from bs4 import BeautifulSoup

from server import notes as notes_store

logger = logging.getLogger("server.tools")

# ── Anthropic tool schemas ──────────────────────────────────────────────────

TOOL_SCHEMAS = [
    {
        "name": "think",
        "description": (
            "Use this to reason step-by-step before deciding what to do next. "
            "Write your internal reasoning here. This does NOT produce visible output."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "reasoning": {
                    "type": "string",
                    "description": "Your private reasoning or plan.",
                }
            },
            "required": ["reasoning"],
        },
    },
    {
        "name": "search_web",
        "description": (
            "Search the web for up-to-date information on a topic. "
            "Use this when you need facts, current events, or context you don't know."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "A concise search query (max 15 words).",
                }
            },
            "required": ["query"],
        },
    },
    {
        "name": "fetch_url",
        "description": (
            "Fetch and extract the readable text content from a web page URL. "
            "Use this to read an article, documentation, or any page the user linked."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "url": {
                    "type": "string",
                    "description": "Full URL starting with http:// or https://",
                }
            },
            "required": ["url"],
        },
    },
    {
        "name": "search_notes",
        "description": (
            "Search the user's PERSONAL knowledge base (their saved notes, exam mistakes, "
            "and bookmarked AI generations) for content relevant to the current task. "
            "Use this BEFORE writing the final answer when the topic might overlap with what "
            "the user has previously studied or saved — it lets you personalize the response "
            "with their own past learning. Returns up to 5 matching notes with title and excerpt. "
            "If nothing matches or the knowledge base is empty, the answer is 'no notes found' — "
            "just continue without it."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Keyword(s) to search the user's notes (max 8 words).",
                }
            },
            "required": ["query"],
        },
    },
]

# ── Tool icons (for frontend display) ──────────────────────────────────────

TOOL_ICONS: dict[str, str] = {
    "think": "brain",
    "search_web": "search",
    "fetch_url": "globe",
    "search_notes": "book",
}

# ── Execution ───────────────────────────────────────────────────────────────


async def execute_tool(name: str, tool_input: dict, user_id: str = "anon") -> str:
    """Dispatch a tool call and return its string result."""
    try:
        if name == "think":
            return f"[Reasoning noted]"
        elif name == "search_web":
            return await _search_web(tool_input.get("query", ""))
        elif name == "fetch_url":
            return await _fetch_url(tool_input.get("url", ""))
        elif name == "search_notes":
            return _search_notes(user_id, tool_input.get("query", ""))
        else:
            return f"[Unknown tool: {name}]"
    except Exception as exc:
        logger.warning("Tool %s failed: %s", name, exc)
        return f"[Tool error: {exc}]"


def search_notes_for_agent(user_id: str, query: str, limit: int = 5) -> list[dict]:
    """Return raw note dicts (id, title, preview, tags) for the agent and citation tracking."""
    if not query.strip() or not user_id:
        return []
    try:
        hits = notes_store.search_notes(user_id, query.strip(), limit=limit)
        return hits or []
    except Exception as exc:
        logger.warning("search_notes lookup failed: %s", exc)
        return []


def _search_notes(user_id: str, query: str) -> str:
    """Format the user's matching notes as a compact string for Claude."""
    hits = search_notes_for_agent(user_id, query, limit=5)
    if not hits:
        return "[No matching notes in user's knowledge base]"
    out: list[str] = []
    for h in hits:
        title = (h.get("title") or "").strip() or "(untitled)"
        preview = (h.get("preview") or h.get("content") or "").strip()
        tags = ", ".join(h.get("tags") or [])
        tag_part = f" — tags: {tags}" if tags else ""
        out.append(f"• {title}{tag_part}\n  {preview[:240]}")
    return "\n\n".join(out)


async def _search_web(query: str) -> str:
    """Scrape DuckDuckGo HTML results — no API key needed."""
    if not query.strip():
        return "[No query provided]"

    url = f"https://html.duckduckgo.com/html/?q={quote_plus(query)}"
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/124.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9",
    }

    try:
        async with httpx.AsyncClient(timeout=12, follow_redirects=True) as client:
            res = await client.get(url, headers=headers)
        soup = BeautifulSoup(res.text, "html.parser")

        snippets: list[str] = []
        for result in soup.select(".result")[:6]:
            title_el = result.select_one(".result__title")
            snippet_el = result.select_one(".result__snippet")
            if title_el and snippet_el:
                title = title_el.get_text(strip=True)
                snippet = snippet_el.get_text(strip=True)
                snippets.append(f"• {title}\n  {snippet}")

        if not snippets:
            return f"[No results found for: {query}]"
        return "\n\n".join(snippets)

    except Exception as exc:
        return f"[Search failed: {exc}]"


async def _fetch_url(url: str) -> str:
    """Fetch a URL and return up to 3000 chars of readable text."""
    if not url.startswith(("http://", "https://")):
        return "[Invalid URL — must start with http:// or https://]"

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (compatible; MindBloomBot/1.0)"
        )
    }
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            res = await client.get(url, headers=headers)
        ctype = res.headers.get("content-type", "")
        if "text" not in ctype and "html" not in ctype:
            return f"[Non-text content ({ctype}), cannot extract text]"

        soup = BeautifulSoup(res.text, "html.parser")
        for tag in soup(["script", "style", "nav", "footer", "header", "aside"]):
            tag.decompose()

        text = soup.get_text(separator="\n", strip=True)
        lines = [ln for ln in text.splitlines() if ln.strip()]
        content = "\n".join(lines)[:3000]
        return content if content else "[No readable text found]"

    except Exception as exc:
        return f"[Fetch failed: {exc}]"
