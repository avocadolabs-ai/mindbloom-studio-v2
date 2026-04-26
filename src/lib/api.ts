import { getStableUserId } from "@/lib/userId";

export type Scenario =
  | "smart_auto"
  | "deep_learn" | "url" | "photo" | "exam" | "inspire";
export type Lang = "zh" | "en" | "es" | "lo" | "th" | "id" | "vi";

export interface ProcessRequest {
  source: string;
  scenario: Scenario;
  lang: Lang;
  attachment_id?: string | null;
}

export interface LinkPreview {
  kind: "youtube" | "web";
  url: string;
  title: string;
  thumbnail?: string;
  channel?: string;
  site?: string;
  duration_seconds?: number | null;
}

export interface ProcessMeta {
  type: "meta";
  kind: "video" | "article" | "url_fallback" | "text" | string;
  fallback: boolean;
  source: string;
  scenario: Scenario;
  lang: Lang;
  link_preview?: LinkPreview | null;
}

export interface StreamHandlers {
  onMeta?: (meta: ProcessMeta) => void;
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}

export class ApiError extends Error {
  status: number;
  payload: unknown;
  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export class BudgetExceededError extends ApiError {
  constructor(message: string, payload?: unknown) {
    super(403, message, payload);
    this.name = "BudgetExceededError";
  }
}

export class PhotoQuotaError extends ApiError {
  constructor(message: string, payload?: unknown) {
    super(429, message, payload);
    this.name = "PhotoQuotaError";
  }
}

export class LinkQuotaError extends ApiError {
  constructor(message: string, payload?: unknown) {
    super(429, message, payload);
    this.name = "LinkQuotaError";
  }
}

export class LinkYoutubeBlockedError extends ApiError {
  constructor(message: string, payload?: unknown) {
    super(429, message, payload);
    this.name = "LinkYoutubeBlockedError";
  }
}

export class LinkYoutubeTooLongError extends ApiError {
  durationSeconds: number;
  maxSeconds: number;
  constructor(message: string, durationSeconds: number, maxSeconds: number, payload?: unknown) {
    super(429, message, payload);
    this.name = "LinkYoutubeTooLongError";
    this.durationSeconds = durationSeconds;
    this.maxSeconds = maxSeconds;
  }
}

export class LinkYoutubeNoSubtitlesError extends ApiError {
  constructor(message: string, payload?: unknown) {
    super(422, message, payload);
    this.name = "LinkYoutubeNoSubtitlesError";
  }
}

export class RateLimitedError extends ApiError {
  retryAfter: number;
  constructor(message: string, retryAfter: number, payload?: unknown) {
    super(429, message, payload);
    this.name = "RateLimitedError";
    this.retryAfter = retryAfter;
  }
}

export function getUserId(): string {
  return getStableUserId();
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers ?? {});
  headers.set("X-MindBloom-User-Id", getUserId() || "anon-unknown");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    throw new ApiError(res.status, message, payload);
  }
  return (await res.json()) as T;
}

export type CryptoAsset = "USDT" | "USDC";

export interface CryptoConfig {
  enabled: boolean;
  address: string | null;
  assets: CryptoAsset[];
  network: "TRC20";
  poll_interval_sec: number;
  default_plan_usd: number;
}

export interface CryptoOrder {
  order_id: string;
  user_id: string;
  asset: CryptoAsset;
  address: string;
  base_usd: number;
  expected_amount: number;
  expected_units: number;
  created_at_ms: number;
  expires_at_ms: number;
  status: "pending" | "paid" | "expired";
  tx_hash: string | null;
  paid_at_ms: number | null;
  poll_interval_sec: number;
  explorer_url: string | null;
}

export const fetchCryptoConfig = () => apiFetch<CryptoConfig>("/api/crypto/config");

export const createCryptoOrder = (asset: CryptoAsset, plan_usd: number) =>
  apiFetch<CryptoOrder>("/api/crypto/order", {
    method: "POST",
    body: JSON.stringify({ asset, plan_usd }),
  });

export const fetchCryptoOrder = (orderId: string) =>
  apiFetch<CryptoOrder>(`/api/crypto/order/${encodeURIComponent(orderId)}`);

// ---------- History (Seed Vault) ----------

export interface HistoryListItem {
  id: string;
  scenario: Scenario;
  lang: Lang;
  source_preview: string;
  preview: string;
  created_at_ms: number;
}

export interface HistoryDetailItem {
  id: string;
  user_id: string;
  scenario: Scenario;
  lang: Lang;
  source_preview: string;
  result_text: string;
  created_at_ms: number;
}

export interface UsageInfo {
  daily_calls: number;
  daily_cost: number;
  daily_call_limit: number;
  tier: string;
  sonnet_calls?: number;
  sonnet_daily_limit?: number;
  reset_at?: number;
}

export function formatTimeUntilReset(resetAtSec: number | undefined): string {
  if (!resetAtSec) return "soon";
  const diffMs = resetAtSec * 1000 - Date.now();
  if (diffMs <= 0) return "soon";
  const totalMinutes = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

export const FREE_DAILY_CALL_LIMIT = 5;

export const fetchUsage = () => apiFetch<UsageInfo>("/api/usage");

// ---------- Verify ----------
export interface VerifySource {
  title: string;
  url: string;
}

export interface VerifyClaim {
  claim: string;
  verdict: "accurate" | "uncertain" | "inaccurate";
  explanation: string;
  tip?: string;
  sources?: VerifySource[];
}

export interface VerifyResult {
  claims: VerifyClaim[];
  model?: string;
  error?: string;
  web_search?: boolean;
  verify_calls_used?: number;
  verify_calls_remaining?: number;
  verify_daily_limit?: number;
}

export const verifyContent = (text: string, lang: string) =>
  apiFetch<VerifyResult>("/api/verify", {
    method: "POST",
    body: JSON.stringify({ text, lang }),
  });

export const fetchHistory = () => apiFetch<{ items: HistoryListItem[] }>("/api/history");
export const fetchHistoryItem = (id: string) =>
  apiFetch<HistoryDetailItem>(`/api/history/${encodeURIComponent(id)}`);
export const deleteHistoryItem = (id: string) =>
  apiFetch<{ ok: boolean }>(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });

// ---------- Stats & Activity ----------

export interface ActivityDay {
  date: string;
  count: number;
}

export interface ActivityResponse {
  activity: ActivityDay[];
}

export interface KnowledgeStatsResponse {
  total: number;
  languages: Record<string, number>;
}

export const fetchActivityStats = () =>
  apiFetch<ActivityResponse>("/api/stats/activity");

export const fetchKnowledgeStats = () =>
  apiFetch<KnowledgeStatsResponse>("/api/stats/knowledge");

// ---------- Notes (Knowledge Base) ----------

export type NoteSource = "manual" | "generated" | "exam_mistake";

export interface NoteItem {
  id: string;
  title: string;
  preview: string;
  tags: string[];
  source: NoteSource;
  source_meta?: Record<string, unknown>;
  pinned?: boolean;
  created_at_ms: number;
  updated_at_ms: number;
  next_review_at_ms?: number | null;
  review_count?: number;
  review_interval_days?: number;
}

export interface NoteDetail extends NoteItem {
  content: string;
}

export interface NoteListResponse {
  items: NoteItem[];
  tags: { tag: string; count: number }[];
}

export interface NoteCreateInput {
  title: string;
  content: string;
  tags?: string[];
  source?: NoteSource;
  source_meta?: Record<string, unknown>;
}

export interface NoteUpdateInput {
  title?: string;
  content?: string;
  tags?: string[];
}

export const fetchNotes = (params: { tag?: string; q?: string; source?: NoteSource } = {}) => {
  const qs = new URLSearchParams();
  if (params.tag) qs.set("tag", params.tag);
  if (params.q) qs.set("q", params.q);
  if (params.source) qs.set("source", params.source);
  const query = qs.toString();
  return apiFetch<NoteListResponse>(`/api/notes${query ? `?${query}` : ""}`);
};
export const fetchNote = (id: string) =>
  apiFetch<NoteDetail>(`/api/notes/${encodeURIComponent(id)}`);
export const fetchRelatedNotes = (id: string, limit: number = 5) =>
  apiFetch<{ items: NoteItem[] }>(`/api/notes/${encodeURIComponent(id)}/related?limit=${limit}`);
export const createNote = (input: NoteCreateInput) =>
  apiFetch<NoteDetail>("/api/notes", { method: "POST", body: JSON.stringify(input) });
export const updateNote = (id: string, input: NoteUpdateInput) =>
  apiFetch<NoteDetail>(`/api/notes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
export const deleteNote = (id: string) =>
  apiFetch<{ ok: boolean }>(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" });

// ---------- Review (Spaced Repetition) ----------

export interface ReviewDueResponse {
  count: number;
  notes: NoteItem[];
  completed_today: number;
}

export const fetchReviewDue = () =>
  apiFetch<ReviewDueResponse>("/api/review/due");

export const submitReviewResult = (noteId: string, outcome: "remembered" | "forgot") =>
  apiFetch<NoteDetail>(`/api/review/${encodeURIComponent(noteId)}/result`, {
    method: "POST",
    body: JSON.stringify({ outcome }),
  });

export interface ReviewScheduleItem {
  date_ms: number;
  days_from_now: number;
  note: NoteItem;
}

export interface ReviewScheduleResponse {
  days: number;
  items: ReviewScheduleItem[];
}

export const fetchReviewSchedule = (days = 14) =>
  apiFetch<ReviewScheduleResponse>(`/api/review/schedule?days=${days}`);

export const togglePinNote = (noteId: string, pinned: boolean) =>
  apiFetch<NoteDetail>(`/api/notes/${encodeURIComponent(noteId)}/pin`, {
    method: "POST",
    body: JSON.stringify({ pinned }),
  });

export type AnkiExportScope = "all" | "week" | "tag";

export async function exportAnkiDeck(
  scope: AnkiExportScope,
  tag?: string,
  source?: "exam_mistake" | "manual" | "generated",
): Promise<{ blob: Blob; filename: string; count: number }> {
  const params = new URLSearchParams({ scope });
  if (scope === "tag" && tag) params.set("tag", tag);
  if (source) params.set("source", source);
  const res = await fetch(`/api/notes/export/anki?${params.toString()}`, {
    method: "GET",
    headers: { "X-MindBloom-User-Id": getStableUserId() },
  });
  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    throw new ApiError(res.status, message, payload);
  }
  const blob = await res.blob();
  const disp = res.headers.get("Content-Disposition") || "";
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : `mindbloom-${scope}.apkg`;
  const count = Number(res.headers.get("X-Card-Count") || "0");
  return { blob, filename, count };
}

export async function fetchWeeklyReport(
  weekOffset: 0 | 1,
): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`/api/report/weekly?week_offset=${weekOffset}`, {
    method: "GET",
    headers: { "X-MindBloom-User-Id": getStableUserId() },
  });
  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    throw new ApiError(res.status, message, payload);
  }
  const blob = await res.blob();
  const disp = res.headers.get("Content-Disposition") || "";
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : `mindbloom-weekly.pdf`;
  return { blob, filename };
}

export const enrollNoteForReview = (noteId: string) =>
  apiFetch<NoteDetail>(`/api/notes/${encodeURIComponent(noteId)}/enroll-review`, {
    method: "POST",
  });

// ---------- Invite ----------

export interface InviteStats {
  user_id: string;
  month: string;
  month_count: number;
  month_cap: number;
  all_time: number;
}

export const fetchInviteStats = () => apiFetch<InviteStats>("/api/invite/stats");
export const trackReferral = (ref: string) =>
  apiFetch<{ ok: boolean }>("/api/invite/track", {
    method: "POST",
    body: JSON.stringify({ ref }),
  });

// ---------- Me ----------

export interface MeInfo {
  user_id: string;
  tier: "free" | "paid";
}

export const fetchMe = () => apiFetch<MeInfo>("/api/me");

export function detectInputLang(text: string, fallback: Lang = "en"): Lang {
  const t = text.trim();
  if (!t) return fallback;
  if (/[\u4e00-\u9fff]/.test(t)) return "zh";
  if (/[ก-๙]/.test(t)) return "th";
  if (/[ກ-ຂຄ-ຮຯ-ູົ-ໆ]/.test(t)) return "lo";
  if (/[ა-ჰ]/.test(t)) return fallback;
  if (/[à-ž]/i.test(t)) return fallback;
  if (/\b(español|hola|gracias)\b/i.test(t)) return "es";
  if (/\b(indonesia|terima kasih|halo)\b/i.test(t)) return "id";
  if (/\b(xin chào|cảm ơn)\b/i.test(t)) return "vi";
  return fallback;
}

async function readErrorBody(res: Response): Promise<{ message: string; payload: unknown }> {
  let payload: unknown = undefined;
  let message = `HTTP ${res.status}`;
  const text = await res.text().catch(() => "");
  if (text) {
    try {
      payload = JSON.parse(text);
      const detail = (payload as { detail?: unknown })?.detail;
      if (typeof detail === "string") message = detail;
      else if (detail && typeof detail === "object") {
        const m = (detail as { message?: string }).message;
        if (m) message = m;
        else message = JSON.stringify(detail);
      }
    } catch {
      message = text;
    }
  }
  return { message, payload };
}

export async function streamProcess(
  body: ProcessRequest,
  handlers: StreamHandlers
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-MindBloom-User-Id": getUserId() || "anon-unknown",
  };
  const res = await fetch("/api/process", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: handlers.signal,
  });

  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    if (res.status === 403) throw new BudgetExceededError(message, payload);
    if (res.status === 422) {
      const detailRaw = (payload as { detail?: unknown } | undefined)?.detail;
      const detailStr = typeof detailRaw === "string" ? detailRaw : "";
      const errStr = detailStr || message || "";
      if (errStr.startsWith("link_youtube_no_subtitles")) {
        throw new LinkYoutubeNoSubtitlesError(errStr, payload);
      }
    }
    if (res.status === 429) {
      const detailRaw = (payload as { detail?: unknown } | undefined)?.detail;
      const detailStr = typeof detailRaw === "string" ? detailRaw : "";
      const errStr = detailStr || message || "";
      if (errStr.startsWith("link_limit_reached")) {
        throw new LinkQuotaError(errStr, payload);
      }
      if (errStr.startsWith("link_youtube_blocked")) {
        throw new LinkYoutubeBlockedError(errStr, payload);
      }
      if (errStr.startsWith("link_youtube_too_long") || errStr.startsWith("link_youtube_unknown_duration")) {
        const m = errStr.match(/:(\d+)\/(\d+)/);
        const dur = m ? Number(m[1]) : 0;
        const max = m ? Number(m[2]) : 1800;
        throw new LinkYoutubeTooLongError(errStr, dur, max, payload);
      }
      const detail = (typeof detailRaw === "object" && detailRaw)
        ? (detailRaw as { retry_after?: number })
        : undefined;
      const retry = Number(detail?.retry_after ?? res.headers.get("Retry-After") ?? 8);
      throw new RateLimitedError(message, Number.isFinite(retry) ? retry : 8, payload);
    }
    throw new ApiError(res.status, message, payload);
  }

  if (!res.body) {
    throw new ApiError(0, "Streaming not supported in this browser");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let metaParsed = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    if (!metaParsed) {
      const nl = buffer.indexOf("\n");
      if (nl === -1) continue;
      const headLine = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      try {
        const meta = JSON.parse(headLine) as ProcessMeta;
        handlers.onMeta?.(meta);
      } catch {
        handlers.onDelta(headLine);
      }
      metaParsed = true;
    }

    if (buffer) {
      handlers.onDelta(buffer);
      buffer = "";
    }
  }

  const tail = decoder.decode();
  if (tail) handlers.onDelta(tail);
}

// ---------- AI Agent (Smart Auto) ----------

export interface AgentPlanEvent { type: "agent_plan"; title: string; scenario: string }
export interface AgentStepEvent { type: "agent_step"; index: number; label: string }
export interface AgentToolCallEvent { type: "agent_tool_call"; name: string; icon: string; summary: string }
export interface AgentToolResultEvent { type: "agent_tool_result"; name: string; icon: string; summary: string }
export interface AgentGeneratingEvent { type: "agent_generating"; label: string }
export interface AgentDoneEvent {
  type: "agent_done";
  elapsed_ms?: number;
  model?: string | null;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  } | null;
  tool_calls?: number;
  memory_used?: boolean;
  cited_notes_count?: number;
}
export interface AgentErrorEvent { type: "agent_error"; message: string }
export interface CitedNote { id: string; title: string; tags: string[] }
export interface AgentNotesCitedEvent { type: "agent_notes_cited"; notes: CitedNote[] }
export type AgentEvent =
  | AgentPlanEvent
  | AgentStepEvent
  | AgentToolCallEvent
  | AgentToolResultEvent
  | AgentGeneratingEvent
  | AgentDoneEvent
  | AgentErrorEvent
  | AgentNotesCitedEvent;

export interface AgentHandlers {
  signal?: AbortSignal;
  onEvent: (event: AgentEvent) => void;
  onDelta: (delta: string) => void;
}

const AGENT_MARKER = "\x02";

export async function streamAgent(
  body: { source: string; lang: Lang },
  handlers: AgentHandlers
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-MindBloom-User-Id": getUserId() || "anon-unknown",
  };
  const res = await fetch("/api/agent", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: handlers.signal,
  });

  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    if (res.status === 403) throw new BudgetExceededError(message, payload);
    if (res.status === 429) {
      const detail = (payload as { detail?: { retry_after?: number } } | undefined)?.detail;
      const retry = Number(detail?.retry_after ?? res.headers.get("Retry-After") ?? 8);
      throw new RateLimitedError(message, Number.isFinite(retry) ? retry : 8, payload);
    }
    throw new ApiError(res.status, message, payload);
  }
  if (!res.body) throw new ApiError(0, "Streaming not supported");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (line.startsWith(AGENT_MARKER)) {
        try {
          const event = JSON.parse(line.slice(1)) as AgentEvent;
          handlers.onEvent(event);
        } catch { /* ignore malformed */ }
      } else if (line) {
        handlers.onDelta(line + "\n");
      }
      nl = buffer.indexOf("\n");
    }
    if (buffer && !buffer.startsWith(AGENT_MARKER)) {
      handlers.onDelta(buffer);
      buffer = "";
    }
  }

  const tail = decoder.decode();
  if (tail && !tail.startsWith(AGENT_MARKER)) handlers.onDelta(tail);
}

// ---------- Photo Analysis (Vision) ----------

export interface PhotoHandlers {
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
}

export async function streamPhoto(
  images: Blob[],
  question: string,
  lang: string,
  handlers: PhotoHandlers,
): Promise<void> {
  const fd = new FormData();
  for (const img of images) {
    const name = (img as File).name || `image-${Date.now()}.jpg`;
    fd.append("images", img, name);
  }
  fd.append("question", question);
  fd.append("lang", lang);

  const res = await fetch("/api/photo", {
    method: "POST",
    headers: { "X-MindBloom-User-Id": getUserId() || "anon-unknown" },
    body: fd,
    signal: handlers.signal,
  });

  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    if (res.status === 403) throw new BudgetExceededError(message, payload);
    if (res.status === 429) {
      // Distinguish photo-specific quota exhaustion from generic rate limiting,
      // so the UI can show the correct soft-prompt message.
      const detailRaw = (payload as { detail?: unknown } | undefined)?.detail;
      const detailStr = typeof detailRaw === "string" ? detailRaw : "";
      if (detailStr.startsWith("photo_limit_reached") || message.includes("photo_limit_reached")) {
        throw new PhotoQuotaError(message || "photo_limit_reached", payload);
      }
      const detailObj = (typeof detailRaw === "object" && detailRaw) ? (detailRaw as { retry_after?: number }) : undefined;
      const retry = Number(detailObj?.retry_after ?? res.headers.get("Retry-After") ?? 8);
      throw new RateLimitedError(message, Number.isFinite(retry) ? retry : 8, payload);
    }
    throw new ApiError(res.status, message, payload);
  }
  if (!res.body) throw new ApiError(0, "Streaming not supported");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    handlers.onDelta(decoder.decode(value, { stream: true }));
  }
  const tail = decoder.decode();
  if (tail) handlers.onDelta(tail);
}

/**
 * Resize an image File so its longest edge ≤ maxEdge (default 1568px),
 * encoded as JPEG. Returns the original File untouched if it's already smaller
 * AND already JPEG/WebP under the byte budget.
 */
export async function compressImage(
  file: File,
  maxEdge = 1568,
  quality = 0.85,
): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error(`Not an image: ${file.type}`);
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Failed to decode image"));
      i.src = url;
    });
    const longEdge = Math.max(img.width, img.height);
    const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
    if (scale === 1 && file.size < 800_000 && (file.type === "image/jpeg" || file.type === "image/webp")) {
      return file;
    }
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");
    ctx.drawImage(img, 0, 0, w, h);
    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
        "image/jpeg",
        quality,
      ),
    );
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- Chat continuation ----------

export interface ChatHandlers {
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  onDone?: () => void;
  onError?: (err: Error) => void;
}

export async function streamChat(
  previousContent: string,
  userReply: string,
  lang: string,
  handlers: ChatHandlers,
  attachmentId?: string | null,
  forceSonnet?: boolean,
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-MindBloom-User-Id": getUserId() || "anon-unknown",
  };
  const res = await fetch("/api/chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      previous_content: previousContent,
      user_reply: userReply,
      lang,
      attachment_id: attachmentId ?? null,
      force_sonnet: !!forceSonnet,
    }),
    signal: handlers.signal,
  });

  if (!res.ok) {
    const { message, payload } = await readErrorBody(res);
    if (res.status === 403) throw new BudgetExceededError(message, payload);
    if (res.status === 429) {
      const detail = (payload as { detail?: { retry_after?: number } } | undefined)?.detail;
      const retry = Number(detail?.retry_after ?? res.headers.get("Retry-After") ?? 8);
      throw new RateLimitedError(message, Number.isFinite(retry) ? retry : 8, payload);
    }
    throw new ApiError(res.status, message, payload);
  }

  if (!res.body) throw new ApiError(0, "Streaming not supported");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as { delta?: string; error?: string };
        if (parsed.error) throw new ApiError(500, parsed.error);
        if (parsed.delta) handlers.onDelta(parsed.delta);
      } catch (e) {
        if (e instanceof ApiError) throw e;
      }
    }
  }

  const tail = decoder.decode();
  if (tail.trim()) {
    try {
      const parsed = JSON.parse(tail) as { delta?: string };
      if (parsed.delta) handlers.onDelta(parsed.delta);
    } catch {}
  }

  handlers.onDone?.();
}

export interface ChatQuizQuestion {
  question: string;
  model_answer: string;
}

export async function generateChatQuiz(params: {
  context: string;
  lang: string;
  count?: number;
  userId: string;
}): Promise<{ questions: ChatQuizQuestion[] }> {
  const res = await fetch("/api/chat/quiz", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MindBloom-User-Id": params.userId,
    },
    body: JSON.stringify({ context: params.context, lang: params.lang, count: params.count ?? 5 }),
  });
  if (!res.ok) throw new Error(`Chat quiz generation failed: ${res.status}`);
  return res.json();
}

export async function scoreChatQuizAnswer(params: {
  context: string;
  question: string;
  model_answer: string;
  user_answer: string;
  lang: string;
  question_index: number;
  userId: string;
}): Promise<{
  is_correct: boolean;
  score: number;
  feedback: string;
  model_answer: string;
  archived_mistake: boolean;
}> {
  const { userId, ...body } = params;
  const res = await fetch("/api/chat/quiz/answer", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MindBloom-User-Id": userId,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Chat quiz scoring failed: ${res.status}`);
  return res.json();
}
