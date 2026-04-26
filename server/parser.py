"""Source parser: resolves URLs or raw text into plain text for the AI.

Priority chain per source type
--------------------------------
YouTube / youtu.be   → youtube-transcript-api (v1.2.4 instance API)
                     → yt-dlp subtitle extraction (fallback)
                     → YouTube page scrape (title + description from page HTML)
                     → YouTube oEmbed metadata (title + channel, last resort)
Bilibili / Vimeo … → yt-dlp subtitles         → yt-dlp title+desc fallback
Any other URL        → Jina.ai reader          → newspaper3k fallback
Plain text           → pass-through

Note: YouTube blocks transcript access from cloud-provider IPs (AWS/GCP/Replit).
However, the YouTube watch page is still accessible via browser-like headers,
and ytInitialPlayerResponse contains the video description (often 500-2000 chars
summarizing what the video covers).  This gives the AI meaningful content even
without a full transcript.
"""
import asyncio
import logging
import re
import urllib.request
from typing import Any

import httpx

logger = logging.getLogger("server.parser")

URL_RE = re.compile(r"^https?://", re.IGNORECASE)
YOUTUBE_RE = re.compile(r"(youtube\.com/watch|youtu\.be/)", re.IGNORECASE)
VIDEO_HOST_RE = re.compile(
    r"(bilibili\.com|vimeo\.com|tiktok\.com|dailymotion\.com)",
    re.IGNORECASE,
)
YOUTUBE_ID_RE = re.compile(
    r"(?:v=|youtu\.be/|embed/|shorts/)([A-Za-z0-9_-]{11})", re.IGNORECASE
)

MAX_INPUT_CHARS = 6000
SUB_LANG_PREFERENCE = ("zh", "zh-CN", "zh-Hans", "zh-Hant", "en", "en-US", "en-GB")

JINA_TIMEOUT = 5
ARTICLE_TIMEOUT = 5
WEB_METADATA_TIMEOUT = 5


class YouTubeNoSubtitlesError(Exception):
    """Raised when a YouTube URL has no usable captions/subtitles for analysis."""


class UnsafeURLError(Exception):
    """Raised when a user-supplied URL resolves to a private / internal host."""


def _ensure_safe_url(url: str) -> None:
    """SSRF guard: only allow http(s) URLs that resolve to public IPs.

    Blocks localhost, RFC1918, link-local, multicast, reserved ranges, and
    cloud metadata endpoints (169.254.169.254). Re-resolves DNS each call so
    rebinding does not bypass the check at fetch time.
    """
    from urllib.parse import urlparse
    import ipaddress
    import socket

    try:
        parsed = urlparse(url)
    except Exception as exc:
        raise UnsafeURLError(f"invalid url: {exc}") from exc

    if parsed.scheme not in ("http", "https"):
        raise UnsafeURLError(f"unsupported scheme: {parsed.scheme!r}")
    host = parsed.hostname
    if not host:
        raise UnsafeURLError("missing host")

    # Resolve every A/AAAA record and ensure all are public.
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise UnsafeURLError(f"dns resolution failed: {exc}") from exc

    seen: set[str] = set()
    for info in infos:
        ip_str = info[4][0]
        if ip_str in seen:
            continue
        seen.add(ip_str)
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            raise UnsafeURLError(f"unparsable ip: {ip_str}")
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise UnsafeURLError(f"blocked private/internal ip: {ip_str}")


def _is_url(text: str) -> bool:
    return bool(URL_RE.match(text.strip()))


def _is_youtube(url: str) -> bool:
    return bool(YOUTUBE_RE.search(url))


def _is_other_video(url: str) -> bool:
    return bool(VIDEO_HOST_RE.search(url))


def _truncate(text: str, limit: int = MAX_INPUT_CHARS) -> str:
    text = (text or "").strip()
    if len(text) <= limit:
        return text
    truncated = text[:limit]
    last_space = truncated.rfind(" ", limit - 200, limit)
    if last_space > 0:
        truncated = truncated[:last_space]
    return truncated + "\n\n[Content truncated for length]"


def _extract_youtube_id(url: str) -> str | None:
    m = YOUTUBE_ID_RE.search(url)
    return m.group(1) if m else None


def _extract_leading_url(text: str) -> tuple[str, str]:
    """Split 'https://... trailing user text' into (url, trailing).

    Users sometimes paste a URL followed by a question/instruction in the
    same input box.  We want only the URL for fetching, and can append the
    trailing text to the AI context separately.
    """
    m = re.match(r"(https?://[^\s]+)(.*)", text.strip(), re.DOTALL)
    if m:
        return m.group(1).rstrip(".,;"), m.group(2).strip()
    return text.strip(), ""


def _vtt_to_text(vtt: str) -> str:
    out: list[str] = []
    for line in vtt.splitlines():
        line = line.strip()
        if not line or line.startswith(("WEBVTT", "NOTE", "Kind:", "Language:")):
            continue
        if "-->" in line or line.isdigit():
            continue
        out.append(re.sub(r"<[^>]+>", "", line))
    deduped: list[str] = []
    for line in out:
        if not deduped or deduped[-1] != line:
            deduped.append(line)
    return " ".join(deduped)


# ── YouTube ────────────────────────────────────────────────────────────────

def _fetch_youtube_transcript(url: str) -> str | None:
    """Use youtube-transcript-api (v1.2.4+ instance API).

    v1.2.4 changed the API: YouTubeTranscriptApi must be instantiated.
    May be blocked from cloud-provider IPs — that is handled upstream.
    """
    video_id = _extract_youtube_id(url)
    if not video_id:
        logger.warning("Could not extract YouTube video ID from: %s", url)
        return None

    try:
        from youtube_transcript_api import YouTubeTranscriptApi

        api = YouTubeTranscriptApi()

        # Strategy 1: list all available transcripts, try preferred languages first
        try:
            transcript_list = api.list(video_id)
            # Preferred languages
            for lang_code in ["zh-Hans", "zh-CN", "zh-TW", "zh", "en", "en-US", "en-GB"]:
                try:
                    transcript = transcript_list.find_transcript([lang_code])
                    entries = transcript.fetch()
                    text = " ".join(e.text for e in entries if e.text)
                    if text.strip():
                        logger.info(
                            "YT transcript via list (lang=%s) %d chars for %s",
                            lang_code, len(text), video_id,
                        )
                        return text
                except Exception:
                    continue

            # Any available transcript (including auto-generated)
            for transcript in transcript_list:
                try:
                    entries = transcript.fetch()
                    text = " ".join(e.text for e in entries if e.text)
                    if text.strip():
                        logger.info(
                            "YT transcript via list (any, lang=%s) %d chars for %s",
                            transcript.language_code, len(text), video_id,
                        )
                        return text
                except Exception:
                    continue

        except Exception as list_exc:
            logger.debug("YT transcript list() failed for %s: %s", video_id, list_exc)

        # Strategy 2: direct fetch shortcut
        try:
            ft = api.fetch(video_id)
            text = " ".join(e.text for e in ft if e.text)
            if text.strip():
                logger.info("YT transcript via fetch() %d chars for %s", len(text), video_id)
                return text
        except Exception as fetch_exc:
            logger.debug("YT transcript fetch() failed for %s: %s", video_id, fetch_exc)

    except ImportError:
        logger.warning("youtube-transcript-api not installed")
    except Exception as exc:
        logger.warning("youtube-transcript-api error for %s: %s", video_id, exc)

    return None


def fetch_youtube_metadata(url: str) -> dict[str, Any] | None:
    """Lightweight metadata fetch for the YouTube link-preview card.

    Returns {video_id, title, channel, thumbnail, duration_seconds} or None.
    Tries the watch-page first (gives us duration via lengthSeconds), falls
    back to oEmbed (no duration but always reachable).
    """
    import json as _json

    video_id = _extract_youtube_id(url)
    if not video_id:
        return None

    thumbnail = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    try:
        _ensure_safe_url(watch_url)
    except UnsafeURLError:
        return None
    browser_headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }

    try:
        resp = httpx.get(watch_url, headers=browser_headers, timeout=8, follow_redirects=True)
        if resp.status_code == 200 and "ytInitialPlayerResponse" in resp.text:
            m = re.search(r"ytInitialPlayerResponse\s*=\s*(\{.+?\});", resp.text)
            if m:
                data = _json.loads(m.group(1))
                details = data.get("videoDetails", {}) or {}
                title = (details.get("title") or "").strip()
                author = (details.get("author") or "").strip()
                length = details.get("lengthSeconds")
                try:
                    duration = int(length) if length is not None else None
                except (TypeError, ValueError):
                    duration = None
                if title:
                    return {
                        "video_id": video_id,
                        "title": title,
                        "channel": author,
                        "thumbnail": thumbnail,
                        "duration_seconds": duration,
                    }
    except Exception as exc:
        logger.debug("YT metadata watch-page fetch failed for %s: %s", video_id, exc)

    # Fallback: oEmbed (no duration, but always works)
    try:
        resp = httpx.get(
            "https://www.youtube.com/oembed",
            params={"url": watch_url, "format": "json"},
            timeout=8,
            follow_redirects=True,
        )
        if resp.status_code == 200:
            data = resp.json()
            title = (data.get("title") or "").strip()
            author = (data.get("author_name") or "").strip()
            if title:
                return {
                    "video_id": video_id,
                    "title": title,
                    "channel": author,
                    "thumbnail": thumbnail,
                    "duration_seconds": None,
                }
    except Exception as exc:
        logger.debug("YT metadata oEmbed failed for %s: %s", video_id, exc)

    # Last resort: still return a card with only the thumbnail
    return {
        "video_id": video_id,
        "title": "",
        "channel": "",
        "thumbnail": thumbnail,
        "duration_seconds": None,
    }


def fetch_web_metadata(url: str) -> dict[str, Any] | None:
    """Lightweight metadata fetch for the web-article link-preview card.

    Pulls <title> + og:image (or twitter:image) from the page HTML.
    Returns {title, thumbnail, site} or None.  Best-effort; failure is fine.
    """
    try:
        _ensure_safe_url(url)
    except UnsafeURLError:
        return None
    try:
        resp = httpx.get(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
                ),
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
            timeout=WEB_METADATA_TIMEOUT,
            follow_redirects=False,
        )
        if resp.status_code != 200:
            return None
        html = resp.text[:200_000]
    except Exception as exc:
        logger.debug("Web metadata fetch failed for %s: %s", url, exc)
        return None

    def _meta(prop: str) -> str | None:
        m = re.search(
            rf'<meta[^>]+(?:property|name)=["\']{re.escape(prop)}["\'][^>]+content=["\']([^"\']+)["\']',
            html, re.IGNORECASE,
        )
        if m:
            return m.group(1).strip()
        m = re.search(
            rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']{re.escape(prop)}["\']',
            html, re.IGNORECASE,
        )
        return m.group(1).strip() if m else None

    title_m = re.search(r"<title[^>]*>([^<]+)</title>", html, re.IGNORECASE)
    title = (_meta("og:title") or _meta("twitter:title")
             or (title_m.group(1).strip() if title_m else "")).strip()
    thumbnail = (_meta("og:image") or _meta("twitter:image") or "").strip()

    try:
        from urllib.parse import urlparse
        site = urlparse(url).netloc
    except Exception:
        site = ""

    if not title and not thumbnail:
        return None
    return {"title": title, "thumbnail": thumbnail, "site": site}


def _fetch_youtube_page_data(url: str) -> str | None:
    """Scrape the YouTube watch page to extract title + description.

    YouTube's watch page is accessible from cloud IPs with browser-like headers.
    The page embeds ytInitialPlayerResponse JSON which contains:
      - videoDetails.title        – full video title
      - videoDetails.author       – channel name
      - videoDetails.shortDescription – creator-written description (500-2000 chars)

    The description is much more informative than just the title and often
    summarises the key topics/timestamps of the video.
    """
    import json

    video_id = _extract_youtube_id(url)
    if not video_id:
        return None

    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    browser_headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9,zh;q=0.8",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }
    try:
        resp = httpx.get(watch_url, headers=browser_headers, timeout=15, follow_redirects=True)
        if resp.status_code != 200:
            return None

        html = resp.text
        if "ytInitialPlayerResponse" not in html:
            logger.debug("YT page fetch: ytInitialPlayerResponse not found (bot-check page?)")
            return None

        m = re.search(r"ytInitialPlayerResponse\s*=\s*(\{.+?\});", html)
        if not m:
            return None

        data = json.loads(m.group(1))
        details = data.get("videoDetails", {})
        title = (details.get("title") or "").strip()
        author = (details.get("author") or "").strip()
        description = (details.get("shortDescription") or "").strip()

        if not title:
            return None

        logger.info(
            "YT page data: title=%r desc_len=%d for %s",
            title[:50], len(description), video_id,
        )

        parts = [
            "[VIDEO DESCRIPTION — transcript could not be retrieved; "
            "YouTube blocks transcript access from cloud server IPs]\n",
            f"Title: {title}",
            f"Channel: {author}",
        ]
        if description:
            parts.append(f"\nDescription:\n{description}")
        parts.append(
            "\n\nAnalyze this video based on the title and description above. "
            "The description was written by the creator and captures the key topics. "
            "Be explicit that the full transcript was not available and this analysis "
            "is based on the video description only."
        )
        return "\n".join(parts)

    except Exception as exc:
        logger.warning("YT page scrape failed for %s: %s", url, exc)
        return None


def _fetch_youtube_oembed(url: str) -> str | None:
    """Fetch YouTube video metadata via oEmbed (always accessible, no auth).

    Returns a structured text with title + channel name so the AI can still
    produce a title-based analysis when the full transcript is unavailable.
    """
    video_id = _extract_youtube_id(url)
    watch_url = f"https://www.youtube.com/watch?v={video_id}" if video_id else url
    try:
        resp = httpx.get(
            "https://www.youtube.com/oembed",
            params={"url": watch_url, "format": "json"},
            timeout=10,
            follow_redirects=True,
        )
        if resp.status_code == 200:
            data = resp.json()
            title = (data.get("title") or "").strip()
            author = (data.get("author_name") or "").strip()
            if title:
                note = (
                    f"[VIDEO METADATA ONLY — transcript could not be retrieved "
                    f"due to platform restrictions on server IPs]\n\n"
                    f"Title: {title}\n"
                    f"Channel: {author}\n\n"
                    f"Please base your analysis on the video title and channel context. "
                    f"Acknowledge that the full transcript was not available, "
                    f"and note that the user may need to paste the transcript manually "
                    f"for a more accurate analysis."
                )
                logger.info("YT oEmbed metadata: title=%r author=%r for %s", title, author, video_id)
                return note
    except Exception as exc:
        logger.warning("YT oEmbed failed for %s: %s", url, exc)
    return None


def _fetch_yt_dlp(url: str, subtitles_only: bool = False) -> str | None:
    """yt-dlp subtitle extraction (covers Bilibili and other video hosts).

    When `subtitles_only` is True, return None if no caption track yields
    text — do NOT fall back to title/description. Used for YouTube where
    we treat "no captions" as an unanalyzable video.
    """
    import yt_dlp

    opts: dict[str, Any] = {
        "skip_download": True,
        "quiet": True,
        "no_warnings": True,
        "extract_flat": False,
    }
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)

        title = (info.get("title") or "").strip()
        description = (info.get("description") or "").strip()

        for source in (info.get("subtitles") or {}, info.get("automatic_captions") or {}):
            for lang in SUB_LANG_PREFERENCE:
                tracks = source.get(lang)
                if not tracks:
                    continue
                for track in tracks:
                    if track.get("ext") != "vtt":
                        continue
                    try:
                        raw = urllib.request.urlopen(track["url"], timeout=15).read()
                        text = _vtt_to_text(raw.decode("utf-8", errors="ignore"))
                        if text:
                            prefix = f"{title}\n\n" if title else ""
                            return prefix + text
                    except Exception as exc:
                        logger.warning("subtitle fetch failed: %s", exc)

        if subtitles_only:
            return None
        fallback = "\n\n".join(filter(None, [title, description])).strip()
        return fallback or None
    except Exception as exc:
        logger.warning("yt-dlp failed for %s: %s", url, exc)
        return None


# ── Web articles ───────────────────────────────────────────────────────────

def _fetch_via_jina(url: str) -> str | None:
    """Jina.ai Reader API: returns clean Markdown text from any URL."""
    jina_url = f"https://r.jina.ai/{url}"
    try:
        resp = httpx.get(
            jina_url,
            headers={
                "User-Agent": "MindBloom/1.0",
                "Accept": "text/plain, text/markdown",
                "X-Return-Format": "text",
            },
            timeout=JINA_TIMEOUT,
            follow_redirects=True,
        )
        if resp.status_code == 200:
            text = resp.text.strip()
            if text and len(text) > 100:
                logger.info("Jina fetched %d chars for %s", len(text), url)
                return text
    except Exception as exc:
        logger.warning("Jina fetch failed for %s: %s", url, exc)
    return None


def _fetch_article_newspaper(url: str) -> str | None:
    """newspaper3k fallback for general articles."""
    try:
        from newspaper import Article
        article = Article(url)
        article.download()
        article.parse()
        body = (article.text or "").strip()
        title = (article.title or "").strip()
        if not body and not title:
            return None
        return f"{title}\n\n{body}".strip() if title else body
    except Exception as exc:
        logger.warning("newspaper3k failed for %s: %s", url, exc)
        return None


# ── Main entry point ───────────────────────────────────────────────────────

async def parse_source(raw: str) -> dict[str, Any]:
    """Resolve user input into plain text + metadata.

    Strategy:
      YouTube URL    → youtube-transcript-api (new instance API)
                     → yt-dlp (may be blocked on cloud IPs)
                     → oEmbed metadata  (title + channel, always works)
      Other video    → yt-dlp subtitles
      Web URL        → Jina.ai reader   → newspaper3k fallback
      Plain text     → pass-through

    Result is always truncated to MAX_INPUT_CHARS.
    """
    raw = (raw or "").strip()
    if not raw:
        return {"text": "", "kind": "empty", "source": raw, "fallback": False}

    if not _is_url(raw):
        return {
            "text": _truncate(raw),
            "kind": "text",
            "source": "user_input",
            "fallback": False,
        }

    # Extract just the URL; strip any trailing instruction text the user may
    # have typed in the same box (e.g. "https://youtu.be/xxx 请帮我整理内容")
    url, trailing_instruction = _extract_leading_url(raw)

    # SSRF guard: refuse private/internal/link-local/metadata hosts before
    # any outbound fetch (Jina, newspaper3k, yt-dlp all hit the network).
    try:
        _ensure_safe_url(url)
    except UnsafeURLError as exc:
        logger.warning("refused unsafe URL %s: %s", url, exc)
        return {"text": "", "kind": "empty", "source": raw, "fallback": False}

    text: str | None = None
    kind = "article"

    try:
        if _is_youtube(url):
            # YouTube analysis requires real captions/subtitles. We try the
            # transcript API first, then yt-dlp's caption tracks. If neither
            # yields text, we fail with YouTubeNoSubtitlesError instead of
            # silently degrading to title/description-only analysis.
            text = await asyncio.to_thread(_fetch_youtube_transcript, url)

            if not text:
                logger.info("YT transcript API empty, trying yt-dlp captions for %s", url)
                text = await asyncio.to_thread(_fetch_yt_dlp, url, True)

            if not text:
                logger.info("YT no captions available for %s", url)
                raise YouTubeNoSubtitlesError(url)

            kind = "video"

        elif _is_other_video(url):
            text = await asyncio.to_thread(_fetch_yt_dlp, url)
            kind = "video"

        else:
            text = await asyncio.to_thread(_fetch_via_jina, url)
            if not text:
                logger.info("Jina empty, trying newspaper3k for %s", url)
                text = await asyncio.to_thread(_fetch_article_newspaper, url)
            kind = "article"

    except YouTubeNoSubtitlesError:
        # Propagate so the API layer can emit a dedicated 422 rather than
        # silently degrading to url_fallback.
        raise
    except Exception as exc:
        logger.warning("Parser error for %s: %s", url, exc)

    # Append trailing user instruction (e.g. "请帮我整理内容") if present
    if trailing_instruction and text:
        text = f"{text}\n\n[User note: {trailing_instruction}]"

    if text and text.strip():
        return {
            "text": _truncate(text),
            "kind": kind,
            "source": url,
            "fallback": False,
        }

    logger.info("All parsers failed for %s — using url_fallback", url)
    return {
        "text": _truncate(url),
        "kind": "url_fallback",
        "source": url,
        "fallback": True,
    }
