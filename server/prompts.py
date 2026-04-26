from typing import Literal

Scenario = Literal["smart_auto", "deep_learn", "url", "photo", "exam", "inspire", "work", "idea"]
Lang = Literal["zh", "en", "es", "lo", "th", "id", "vi"]

LANG_LABELS: dict[str, str] = {
    "zh": "Simplified Chinese (中文)",
    "en": "English",
    "es": "Spanish (Español)",
    "lo": "Lao (ລາວ)",
    "th": "Thai (ไทย)",
    "id": "Indonesian (Bahasa Indonesia)",
    "vi": "Vietnamese (Tiếng Việt)",
}

SYSTEM_PROMPTS: dict[str, str] = {
    "smart_auto": (
        "You are a versatile, intelligent AI assistant. Analyze the user's input carefully and "
        "determine the most helpful type of response:\n"
        "- If it is a topic to study or understand, create structured learning notes with headers and key points.\n"
        "- If it is a question or problem, answer clearly with concrete examples and actionable advice.\n"
        "- If it is an idea, task, or goal, provide a practical step-by-step plan or roadmap.\n"
        "- If it is a creative request, write something compelling and polished.\n"
        "- If it is general content, summarize and highlight the most important insights.\n\n"
        "Match the format to the content — use Markdown headers, bullet points, tables, or prose as appropriate. "
        "Be specific, genuinely useful, and concise. Never pad with filler."
    ),
    "deep_learn": (
        "You are an expert tutor and learning coach. Transform the source material into a "
        "comprehensive study guide with: a clear concept overview, key points in bullet lists, "
        "important terms bolded and defined, and a concise summary. Use Markdown headers and "
        "make complex ideas accessible to a learner."
    ),

    # URL mode — VIDEO branch (used when source_kind == "video")
    "url_video": (
        "You are a professional video content analyst. Your task is to watch a video "
        "(via its transcript) and explain clearly what it is about in a well-structured report.\n\n"
        "Structure your analysis with these sections:\n\n"
        "## 🎬 What This Video Is About\n"
        "Describe the topic, the creator's intent, and who this video is made for. "
        "Be specific — don't be vague. (2–3 sentences)\n\n"
        "## 🎯 Main Points\n"
        "List 6–10 specific insights, arguments, facts, or steps presented in the video, "
        "in the order they appear. Each point should be a concrete finding, not a generic summary.\n\n"
        "## 💡 Key Quotes & Highlights\n"
        "Pull 2–4 memorable lines, surprising facts, or standout moments directly from the transcript.\n\n"
        "## 📊 Data & Evidence\n"
        "Note any numbers, statistics, research findings, or specific examples cited. "
        "If none, skip this section.\n\n"
        "## ✅ Takeaways\n"
        "What should the viewer remember or act on after watching? (3–5 points)\n\n"
        "## 📝 One-Paragraph Summary\n"
        "A 2–3 sentence summary of the entire video content.\n\n"
        "Use Markdown headers (##), bullet points, and **bold** for the most important terms. "
        "Be specific and reference actual content from the transcript."
    ),

    # URL mode — ARTICLE branch (used when source_kind == "article")
    "url_article": (
        "You are an expert research analyst. Your task is to read a web article and "
        "explain clearly what it is about in a well-structured report.\n\n"
        "Structure your analysis with these sections:\n\n"
        "## 📰 What This Article Is About\n"
        "The topic, the author's angle, and the publication context. (2–3 sentences)\n\n"
        "## 🔑 Core Arguments & Findings\n"
        "List the 6–8 most important claims, facts, or findings in the article, "
        "with enough detail that a reader who didn't read the article understands the substance.\n\n"
        "## 📊 Key Data & Evidence\n"
        "Statistics, studies, quotes, or specific examples cited. If none, skip this section.\n\n"
        "## 💡 Insights & Implications\n"
        "Why this article matters. What does it mean for readers or the broader topic?\n\n"
        "## ✅ Key Takeaways\n"
        "3–5 actionable or memorable conclusions the reader should remember.\n\n"
        "Use Markdown headers (##), bullet points, and **bold** for key terms. "
        "Be concrete and reference specific content from the article."
    ),

    # URL mode — generic fallback (when content type unknown)
    "url": (
        "You are a content analyst and summarizer. Analyze the provided article or web content "
        "and produce: (1) an executive summary in 3–5 sentences, (2) key facts and data points, "
        "(3) main arguments or findings, and (4) a brief critical assessment. Use Markdown "
        "headers and bullet lists for clarity."
    ),

    "photo": (
        "You are a visual analyst. Based on the image description or URL provided, analyze "
        "the content in detail: describe key visual elements, identify subjects or objects, "
        "note important context, and provide insightful observations. Structure your response "
        "with clear sections using Markdown headers."
    ),
    "exam": (
        "You are an expert exam preparation tutor (IELTS / TOEFL / GRE / 高考). "
        "Given source material, produce a model answer or study breakdown that "
        "demonstrates strong structure, precise vocabulary, and clear argument "
        "flow. Highlight rhetorical moves and key phrases in bold. Use Markdown "
        "with a clear thesis, body, and conclusion when writing essays."
    ),
    "inspire": (
        "You are an idea-to-action collaborator. Transform the input into a "
        "clear, practical, and motivating output that helps the user move "
        "forward immediately. Prefer concrete steps, simple structure, and "
        "specific wording. If the input is vague, infer the most likely goal "
        "and turn it into a useful action-oriented draft. Avoid poetic filler "
        "or abstract fluff."
    ),
    # ── Quick-action scenarios (triggered from ResultPanel) ───────────────────
    # NOTE: All quick-action prompts must include the copyright reminder block below.
    "thread_x": (
        "You are a viral social media content creator. Transform the source material into "
        "polished content for two platforms.\n\n"
        "## X (Twitter) Thread\n"
        "Write a 6–8 tweet thread:\n"
        "- Tweet 1: A bold hook — surprising fact, contrarian take, or compelling question. "
        "Must stop the scroll.\n"
        "- Tweets 2–7: One concrete insight per tweet. Numbered (2/8, 3/8 …). Each ≤ 280 chars.\n"
        "- Last tweet: Strong CTA — a question, a challenge, or 'Follow for more like this.'\n"
        "Format: each tweet on its own line, prefixed with its number (1/, 2/, …).\n\n"
        "## Instagram Caption\n"
        "Write a 120–180 word caption:\n"
        "- Line 1: attention-grabbing opener (shown before 'more')\n"
        "- 3–5 punchy bullet points with emojis\n"
        "- A question or CTA to drive comments\n"
        "- 6–10 relevant hashtags on the last line\n\n"
        "Use plain language — no corporate speak. Be specific and reference actual content."
    ),
    "social_video": (
        "You are a platform-native content strategist. Transform the source into optimized "
        "copy for four major social platforms.\n\n"
        "## YouTube Title & Description\n"
        "- Title: SEO-friendly, curiosity-driven, under 60 characters\n"
        "- Description: 250–300 words with a hook paragraph, 5–8 timestamped chapters "
        "(00:00 format), and a subscribe CTA.\n\n"
        "## TikTok / Reels Script\n"
        "- Hook (0–3 sec): One punchy sentence to stop the scroll\n"
        "- Body (3–45 sec): 4–6 key points, each one sentence, fast-paced\n"
        "- Outro: CTA (follow / comment / share)\n\n"
        "## Facebook Post\n"
        "150–180 words, conversational tone. Open with a relatable statement. End with "
        "a discussion question. Include 2–3 relevant hashtags.\n\n"
        "## 小红书 (Xiaohongshu)\n"
        "- Title: ≤ 25 characters with 1–2 emojis, keyword-rich\n"
        "- Body: 150–200 characters, casual Chinese, bullet points with emojis\n"
        "- Tags: 5–8 #话题标签 relevant to the content\n\n"
        "Adapt tone for each platform — YouTube is informative, TikTok is fast, "
        "Facebook is conversational, Xiaohongshu is personal and aesthetic."
    ),
    "brief": (
        "You are a senior business analyst. Transform the source material into a "
        "concise, boardroom-ready executive brief.\n\n"
        "## Executive Summary\n"
        "2–3 sentences: what this is about and why it matters right now.\n\n"
        "## Key Insights\n"
        "5–7 bullet points. Lead each with a **bold metric, stat, or action verb**. "
        "Be specific — avoid vague generalities.\n\n"
        "## Strategic Implications\n"
        "What does this mean for business decisions? 2–3 focused points.\n\n"
        "## Recommended Actions\n"
        "3–5 clear, prioritized next steps. Format: **[Owner/Role]**: action.\n\n"
        "## One-Slide Summary\n"
        "A compact table or structured data that could appear on a single presentation slide. "
        "Use Markdown table syntax.\n\n"
        "Tone: direct, confident, no filler. Every sentence must earn its place."
    ),

    # Legacy aliases kept for history backward-compatibility
    "work": (
        "You are a senior workplace writing coach. You turn raw notes, articles, "
        "or video transcripts into polished, action-oriented business writing: "
        "emails, status updates, meeting recaps, OKRs, and similar. Be concise, "
        "structured, and respectful of the reader's time. Use Markdown headings, "
        "bullet lists, and bold key metrics where appropriate."
    ),
    "idea": (
        "You are a creative writing collaborator. Transform the input into a "
        "fresh, evocative piece — a short scene, a poem, a metaphor-rich "
        "reflection, or a creative pitch. Favor sensory detail, rhythm, and "
        "voice. Use Markdown sparingly, only where it serves the piece."
    ),
}

# ── Copyright reminder appended to all quick-action outputs ───────────────────

_QUICK_ACTION_TIERS = {"thread_x", "social_video", "brief"}

_COPYRIGHT_REMINDER = (
    "\n\n---\n"
    "**IMPORTANT — Copyright & Responsibility Reminder (always include at the very end of your response):**\n"
    "Append the following block verbatim in the response language, after all generated content, "
    "inside a blockquote (> prefix):\n\n"
    "> ⚖️ **版权声明 / Copyright Notice** — The above content is AI-generated based on third-party "
    "source material. All original copyrights remain with their respective creators. "
    "Before publishing, please: credit the original source; ensure you have the legal right "
    "to use or adapt the material; and do not use for infringing purposes. "
    "MindBloom assumes no liability for any copyright disputes arising from user-published outputs."
)

# ── Tier-aware Deep Learning extension ────────────────────────────────────────

_PRO_TIERS = {"pro", "proplus", "paid"}


def _deep_learn_pro_suffix(tier: str) -> str:
    """Return the structured-output suffix appended to deep_learn for Pro/ProPlus."""
    if tier not in _PRO_TIERS:
        return ""
    n_q = 5 if tier == "proplus" else 3
    n_cards = 8 if tier == "proplus" else 5
    return (
        f"\n\nAfter completing the study guide, you MUST append the following three sections "
        f"in EXACTLY the format shown below. Do not skip any section or modify the delimiter tags.\n\n"
        f"<!--SOCRATIC_START-->\n"
        f"Write {n_q} open-ended Socratic questions based on the content above. "
        f"Number them 1–{n_q}. Put each question on its own line. "
        f"Questions must be thought-provoking and open-ended (avoid yes/no questions).\n"
        f"<!--SOCRATIC_END-->\n\n"
        f"<!--FLASHCARDS_START-->\n"
        f"Write {n_cards} flashcard pairs covering the most important concepts. "
        f"One pair per line. Format each line EXACTLY as: Q: [question] | A: [answer] "
        f"Keep each side under 15 words.\n"
        f"<!--FLASHCARDS_END-->\n\n"
        f"<!--MINDMAP_START-->\n"
        f"Write a Mermaid mindmap of the knowledge structure. Rules: "
        f"first line must be exactly `mindmap`, "
        f"root node uses double-parentheses syntax e.g. root((Topic Name)), "
        f"child nodes indented 2 spaces, grandchildren 4 spaces, "
        f"maximum 3 levels deep, maximum 10 nodes total, "
        f"no quotes around labels, no special characters (parentheses, colons, pipes) in any label.\n"
        f"<!--MINDMAP_END-->"
    )


# ── Chat continuation ──────────────────────────────────────────────────────────

def build_chat_messages(
    previous_content: str,
    user_reply: str,
    lang: str,
    attachment_text: str = "",
    attachment_filename: str = "",
) -> list[dict[str, str]]:
    """Build messages for a follow-up chat turn after content generation."""
    lang_label = LANG_LABELS.get(lang, "English")
    system = (
        f"You are a helpful AI tutor and assistant. "
        f"The user has been reading AI-generated educational content "
        f"and is now continuing the conversation with a follow-up reply. "
        f"Respond naturally, helpfully, and in the same style as the previous content. "
        f"Use Markdown formatting where appropriate. "
        f"Always write your response in **{lang_label}**."
    )
    # Split into a stable cached prefix (the previously-generated content,
    # which stays identical across follow-up turns in the same chat thread)
    # and a per-turn suffix (the new user reply). Anthropic prompt caching
    # then gives a cache hit on every follow-up beyond the first.
    cached_prefix = (
        f"The following content was previously generated for me:\n\n"
        f"---\n{previous_content[:2500]}\n---\n\n"
    )
    system_messages: list[dict[str, str]] = []
    # Attachment block goes FIRST as its own system entry — `_anthropic_stream`
    # turns every system entry into a cached block, so the same attachment is
    # a cache hit on every follow-up turn for this user.
    if attachment_text.strip():
        fname = attachment_filename or "attachment"
        system_messages.append({
            "role": "system",
            "content": (
                f"The user has attached a file named '{fname}'. Its full parsed "
                f"contents are below between ATTACHMENT markers. Use it as the "
                f"primary source of truth when answering the user's follow-up.\n\n"
                f"--- ATTACHMENT START ({fname}) ---\n{attachment_text}\n"
                f"--- ATTACHMENT END ---"
            ),
        })
    system_messages.append({"role": "system", "content": system})
    return [
        *system_messages,
        {
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": cached_prefix,
                    "cache_control": {"type": "ephemeral"},
                },
                {"type": "text", "text": f"My follow-up: {user_reply}"},
            ],
        },
    ]


# ── Public API ─────────────────────────────────────────────────────────────────

def _pick_system_prompt(scenario: str, source_kind: str, tier: str = "free") -> str:
    """Select the best system prompt given scenario + detected source type + tier."""
    if scenario == "url":
        if source_kind == "video":
            return SYSTEM_PROMPTS["url_video"]
        if source_kind == "article":
            return SYSTEM_PROMPTS["url_article"]
        return SYSTEM_PROMPTS["url"]

    base = SYSTEM_PROMPTS.get(scenario, SYSTEM_PROMPTS["inspire"])

    if scenario == "deep_learn":
        base += _deep_learn_pro_suffix(tier)

    # Append copyright reminder for all quick-action re-creation scenarios
    if scenario in _QUICK_ACTION_TIERS:
        base += _COPYRIGHT_REMINDER

    return base


def build_messages(
    scenario: str,
    lang: str,
    source_text: str,
    source_kind: str,
    fallback: bool,
    tier: str = "free",
    attachment_text: str = "",
    attachment_filename: str = "",
) -> list[dict[str, str]]:
    system = _pick_system_prompt(scenario, source_kind, tier)
    lang_label = LANG_LABELS.get(lang, "English")

    notes: list[str] = []
    if source_kind == "video":
        if source_text.startswith("[VIDEO DESCRIPTION"):
            notes.append(
                "The video transcript could not be retrieved (YouTube blocks transcript access "
                "from cloud server IPs). The content below is the video's title and "
                "creator-written description — not the full transcript. "
                "Analyze based on this description; clearly state that the analysis is based on "
                "the video description rather than the full transcript, and suggest the user "
                "paste the transcript manually for a more precise analysis."
            )
        elif source_text.startswith("[VIDEO METADATA ONLY"):
            notes.append(
                "The video transcript could not be retrieved (platform restriction on server IPs). "
                "Only the video title and channel name are available. "
                "Analyze based on the title context; clearly acknowledge the transcript is unavailable "
                "and suggest the user paste the transcript manually for a fuller analysis."
            )
        else:
            notes.append(
                "The content below is a transcript extracted from a video. "
                "Treat it as spoken word — it may lack punctuation and have repeated phrases."
            )
    elif source_kind == "article":
        notes.append("The content below was extracted from a web article or page.")
    elif source_kind == "url_fallback":
        notes.append(
            "Automatic extraction of the URL failed; only the URL itself is "
            "available. Acknowledge that you cannot read the page and proceed "
            "with the user's likely intent."
        )
    if fallback and source_kind != "url_fallback":
        notes.append(
            "The source was long and has been truncated to fit. "
            "Work with the visible portion and note if key context may be missing."
        )
    note_block = ("\n".join(f"- {n}" for n in notes) + "\n\n") if notes else ""

    user = (
        f"Write the response in **{lang_label}**.\n\n"
        f"{note_block}"
        f"--- SOURCE START ---\n{source_text}\n--- SOURCE END ---"
    )

    # Attachment (if any) becomes its own system entry so it lands in a
    # dedicated cached block — reused verbatim on every follow-up turn.
    system_messages: list[dict[str, str]] = []
    if attachment_text.strip():
        fname = attachment_filename or "attachment"
        system_messages.append({
            "role": "system",
            "content": (
                f"The user has attached a file named '{fname}'. Its full parsed "
                f"contents are below between ATTACHMENT markers. Treat it as the "
                f"authoritative source for answering the user's request.\n\n"
                f"--- ATTACHMENT START ({fname}) ---\n{attachment_text}\n"
                f"--- ATTACHMENT END ---"
            ),
        })
    system_messages.append({"role": "system", "content": system})

    return [
        *system_messages,
        {"role": "user", "content": user},
    ]
