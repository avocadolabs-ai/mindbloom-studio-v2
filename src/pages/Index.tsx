import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ScenarioInput } from "@/components/ScenarioInput";
import { FirstRunBanner, TipBubble } from "@/components/FirstRunBanner";
import { ResultPanel, type ChatMessage } from "@/components/ResultPanel";
import { InlineMockExam } from "@/components/InlineMockExam";
import { AppSidebar } from "@/components/AppSidebar";
import { StatsBento } from "@/components/StatsBento";
import { SiteFooter } from "@/components/SiteFooter";
import { useI18n, useSlogan } from "@/lib/i18n";
import { ALL_LANGS, LANG_NATIVE_KEYS, type Lang } from "@/lib/i18n.constants";
import { useApp } from "@/lib/store";
import { type Scenario as ApiScenario } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { streamProcess, streamChat, streamAgent, streamPhoto, detectInputLang, BudgetExceededError, RateLimitedError, PhotoQuotaError, LinkQuotaError, LinkYoutubeBlockedError, LinkYoutubeTooLongError, LinkYoutubeNoSubtitlesError, fetchUsage, getUserId, generateChatQuiz, type AgentEvent, type CitedNote, type LinkPreview, type UsageInfo, fetchReviewDue } from "@/lib/api";
import { AgentThinking, type AgentStep } from "@/components/AgentThinking";
import { toast } from "sonner";
import { Sparkles, Sun, Moon, Monitor, Languages, Crown, UserCircle2, Mail, ChevronLeft, LogOut, Loader2, Menu, ArrowRight, Plus, Search, RotateCcw } from "lucide-react";
import { SiGoogle } from "react-icons/si";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const QUIZ_INTENT_RE = /出题|考我|考考我|出.*?题|quiz\s*me|test\s*me|give\s*me\s*(a\s*)?(few\s*)?questions?|hazme\s*(unas?\s*)?preguntas?|pon(me)?\s*a\s*prueba|exám[ei]na?me|preguntas?\s+sobre|ทดสอบฉัน|ออกข้อสอบ|ถาม.*?ข้อ|ra\s*đề\s*bài|đặt\s*câu\s*hỏi|buat\s*soal|latihan\s*soal|uji\s*(saya|pengetahuan)\b|tes\s+saya|ທົດສອບ|ອອກຂໍ້ສອບ|ຖາມ.*?ຂໍ້/i;

type TurnResult = { zh: string; en: string; translations: Partial<Record<Lang, string>> };

interface Turn {
  id: string;
  userText: string;
  scenario: ApiScenario;
  attachmentId: string | null;
  isExam: boolean;
  result: TurnResult | null;
  citedNotes: CitedNote[];
  agentMeta?: {
    elapsed_ms?: number;
    model?: string | null;
    usage?: { input_tokens?: number; output_tokens?: number } | null;
    tool_calls?: number;
    memory_used?: boolean;
  };
  linkPreview: LinkPreview | null;
  photoThumbs: string[];
  agentThinking: boolean;
  agentPlanTitle: string;
  agentSteps: AgentStep[];
  agentGenerating: boolean;
  chatThread: ChatMessage[];
  loading: boolean; // true while this turn's main response is streaming
}

function makeTurn(partial: Partial<Turn> & Pick<Turn, "userText" | "scenario">): Turn {
  return {
    id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    attachmentId: null,
    isExam: false,
    result: null,
    citedNotes: [],
    linkPreview: null,
    photoThumbs: [],
    agentThinking: false,
    agentPlanTitle: "",
    agentSteps: [],
    agentGenerating: false,
    chatThread: [],
    loading: false,
    ...partial,
  };
}

export default function Index() {
  const { t, lang, setLang } = useI18n();
  const { tagline, heroHint, brandTagline } = useSlogan();
  const { openProLock, sidebarOpen, setSidebarOpen } = useApp();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [bilingualTargetLang, setBilingualTargetLang] = useState<Lang>(() => lang === "zh" ? "en" : "zh");
  const [chatLoading, setChatLoading] = useState(false);
  const [forceSonnet, setForceSonnet] = useState(false);

  // Derived "last turn" view for backward-compatible logic.
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
  const result = lastTurn?.result ?? null;
  const lastScenario = lastTurn?.scenario ?? ("idea" as ApiScenario);
  const lastSource = lastTurn?.userText ?? "";
  const lastAttachmentId = lastTurn?.attachmentId ?? null;
  const agentThinking = lastTurn?.agentThinking ?? false;
  const agentPlanTitle = lastTurn?.agentPlanTitle ?? "";
  const agentSteps = lastTurn?.agentSteps ?? [];
  const agentGenerating = lastTurn?.agentGenerating ?? false;
  const citedNotes = lastTurn?.citedNotes ?? [];
  const photoThumbs = lastTurn?.photoThumbs ?? [];
  const linkPreview = lastTurn?.linkPreview ?? null;
  const chatThread = lastTurn?.chatThread ?? [];

  // Update helper: patch the last turn (the active/streaming one).
  const patchLastTurn = (patch: Partial<Turn> | ((prev: Turn) => Partial<Turn>)) => {
    setTurns((prev) => {
      if (prev.length === 0) return prev;
      const next = [...prev];
      const idx = next.length - 1;
      const p = typeof patch === "function" ? patch(next[idx]) : patch;
      next[idx] = { ...next[idx], ...p };
      return next;
    });
  };

  const { data: usageData } = useQuery<UsageInfo>({
    queryKey: ["/api/usage"],
    queryFn: fetchUsage,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });
  const [showIntro, setShowIntro] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("mindbloom.intro.seen") !== "1";
  });
  const tierStr = (usageData as (UsageInfo & { tier?: string }) | undefined)?.tier ?? "";
  // Pre-warm /api/review/due so sidebar badge shows promptly on first paint
  useQuery({
    queryKey: ["/api/review/due"],
    queryFn: fetchReviewDue,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const { data: memoryData } = useQuery<{ topics: string[]; session_count: number }>({
    queryKey: ["/api/memory"],
    queryFn: () => fetch("/api/memory").then((r) => r.json()),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const hasMemory = (memoryData?.topics?.length ?? 0) > 0 || (memoryData?.session_count ?? 0) > 0;
  const abortRef = useRef<AbortController | null>(null);
  const translateAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const [showTip, setShowTip] = useState(false);
  const [pendingExample, setPendingExample] = useState("");
  const introWasShownRef = useRef(showIntro);
  const tipShownRef = useRef(false);

  const hideIntro = () => {
    introWasShownRef.current = true;
    setShowIntro(false);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("mindbloom.intro.seen", "1");
    }
  };


  // Backward-compatible setters that route writes into the *last* turn,
  // letting the existing stream/agent/photo/chat code keep working unchanged.
  type Updater<T> = T | ((prev: T) => T);
  const apply = <K extends keyof Turn>(key: K, val: Updater<Turn[K]>) =>
    patchLastTurn((prev) => ({
      [key]: typeof val === "function" ? (val as (p: Turn[K]) => Turn[K])(prev[key]) : val,
    } as Partial<Turn>));
  const setResult = (val: Updater<TurnResult | null>) => apply("result", val);
  const setChatThread = (val: Updater<ChatMessage[]>) => apply("chatThread", val);
  const setLinkPreview = (val: Updater<LinkPreview | null>) => apply("linkPreview", val);
  const setAgentThinking = (val: Updater<boolean>) => apply("agentThinking", val);
  const setAgentPlanTitle = (val: Updater<string>) => apply("agentPlanTitle", val);
  const setAgentSteps = (val: Updater<AgentStep[]>) => apply("agentSteps", val);
  const setAgentGenerating = (val: Updater<boolean>) => apply("agentGenerating", val);
  const setCitedNotes = (val: Updater<CitedNote[]>) => apply("citedNotes", val);
  const setPhotoThumbs = (val: Updater<string[]>) => apply("photoThumbs", val);
  const setLastScenario = (_val: ApiScenario) => { /* derived from last turn now */ };
  const setLastSource = (_val: string) => { /* derived from last turn now */ };
  const setLastAttachmentId = (_val: string | null) => { /* derived from last turn now */ };

  useEffect(() => {
    const hasContent = !!(result?.zh || result?.en);
    if (hasContent && introWasShownRef.current && !loading && !tipShownRef.current) {
      tipShownRef.current = true;
      setShowTip(true);
    }
  }, [result, loading]);


  const handleReply = async (userText: string) => {
    if (!result || chatLoading || loading) return;
    setShowTip(false);
    const primaryContent = lang === "zh" ? result.zh : (result.en || result.zh);
    const replyLang = detectInputLang(userText, lang);

    if (QUIZ_INTENT_RE.test(userText) && primaryContent.trim().length > 50) {
      chatAbortRef.current?.abort();
      setChatLoading(true);
      const userMsg: ChatMessage = { role: "user", text: userText };
      const loadingMsg: ChatMessage = { role: "ai", text: "" };
      setChatThread((prev) => [...prev, userMsg, loadingMsg]);
      try {
        const data = await generateChatQuiz({
          context: primaryContent.slice(0, 3000),
          lang: replyLang,
          userId: getUserId() || "anon-unknown",
        });
        const questions = data.questions ?? [];
        if (questions.length === 0) throw new Error("No questions returned");
        const quizMsg: ChatMessage = {
          role: "ai",
          text: "",
          widget: {
            type: "quiz",
            questions,
            context: primaryContent.slice(0, 3000),
            lang: replyLang,
          },
        };
        setChatThread((prev) => [...prev.slice(0, -1), quizMsg]);
        void queryClient.invalidateQueries({ queryKey: ["/api/usage"] });
      } catch (err) {
        setChatThread((prev) => prev.slice(0, -1));
        toast.error(t("chatQuizLoadError"));
      } finally {
        setChatLoading(false);
      }
      return;
    }

    chatAbortRef.current?.abort();
    const ctrl = new AbortController();
    chatAbortRef.current = ctrl;
    const userMsg: ChatMessage = { role: "user", text: userText };
    const aiMsg: ChatMessage = { role: "ai", text: "" };
    setChatThread((prev) => [...prev, userMsg, aiMsg]);
    setChatLoading(true);
    let acc = "";
    try {
      await streamChat(primaryContent, userText, replyLang, {
        signal: ctrl.signal,
        onDelta: (delta) => {
          acc += delta;
          setChatThread((prev) => {
            const next = [...prev];
            next[next.length - 1] = { role: "ai", text: acc };
            return next;
          });
        },
      }, lastAttachmentId, forceSonnet);
      if (forceSonnet) {
        setForceSonnet(false);
      }
      void queryClient.invalidateQueries({ queryKey: ["/api/usage"] });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setChatThread((prev) => prev.slice(0, -1));
      const anyErr = err as { status?: number; payload?: { detail?: { reason?: string } }; message?: string; name?: string };
      const reason = anyErr?.payload?.detail?.reason;
      if (anyErr?.status === 429 && reason === "sonnet_limit_reached") {
        toast.error(t("sonnetLimitReached"));
        openProLock("sonnet");
        setForceSonnet(false);
      } else {
        toast.error(anyErr?.message || "Chat failed");
      }
    } finally {
      setChatLoading(false);
    }
  };

  const runStream = async (text: string, scenario: ApiScenario, attachmentId: string | null = null) => {
    abortRef.current?.abort();
    translateAbortRef.current?.abort();
    chatAbortRef.current?.abort();
    setChatThread([]);
    setChatLoading(false);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setLinkPreview(null);
    setResult({ zh: "", en: "", translations: {} });

    let acc = "";
    const detectedLang = detectInputLang(text, lang);
    try {
      await streamProcess(
        { source: text, scenario, lang: detectedLang, attachment_id: attachmentId },
        {
          signal: ctrl.signal,
          onMeta: (meta) => {
            if (meta.link_preview) {
              setLinkPreview(meta.link_preview);
            }
          },
          onDelta: (delta) => {
            acc += delta;
            setResult({
              zh: lang === "zh" ? acc : "",
              en: lang !== "zh" ? acc : "",
              translations: {},
            });
          },
        }
      );
      if (!acc.trim()) {
        setResult(null);
      } else {
        void queryClient.invalidateQueries({ queryKey: ["/api/usage"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/history"] });
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      if (err instanceof LinkQuotaError) {
        toast.warning(t("linkQuotaExhausted"));
        openProLock("link");
        setResult(null);
        return;
      }
      if (err instanceof LinkYoutubeBlockedError) {
        toast.message(t("linkYoutubeFreeBlocked"));
        openProLock("youtube");
        setResult(null);
        return;
      }
      if (err instanceof LinkYoutubeNoSubtitlesError) {
        toast.warning(t("linkVideoNoSubtitles"));
        setResult(null);
        return;
      }
      if (err instanceof LinkYoutubeTooLongError) {
        const minutes = Math.ceil(err.durationSeconds / 60);
        toast.message(
          t("linkYoutubeTooLong").replace("{min}", String(minutes)),
          { description: t("linkYoutubeTooLongDesc") },
        );
        openProLock("youtubeLong");
        setResult(null);
        return;
      }
      if (err instanceof BudgetExceededError) {
        toast.message(t("budgetExceededTitle"), {
          description: t("budgetExceededDesc"),
          action: { label: t("upgrade"), onClick: () => openProLock("budget") },
        });
        openProLock("budget");
        setResult(null);
        return;
      }
      if (err instanceof RateLimitedError) {
        const secs = Math.max(1, Math.ceil(err.retryAfter));
        toast.warning(t("rateLimitedTitle"), {
          description: t("rateLimitedDesc").replace("{s}", String(secs)),
        });
        setResult(null);
        return;
      }
      const msg = (err as Error).message || "Generation failed";
      toast.error(msg);
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const runAgent = async (text: string) => {
    abortRef.current?.abort();
    translateAbortRef.current?.abort();
    chatAbortRef.current?.abort();
    setChatThread([]);
    setChatLoading(false);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setAgentThinking(true);
    setAgentPlanTitle("");
    setAgentSteps([]);
    setAgentGenerating(false);
    setCitedNotes([]);
    setLinkPreview(null);
    setResult({ zh: "", en: "", translations: {} });

    let acc = "";
    let stepCounter = 0;
    const detectedLang = detectInputLang(text, lang);

    try {
      await streamAgent(
        { source: text, lang: detectedLang },
        {
          signal: ctrl.signal,
          onEvent: (event: AgentEvent) => {
            if (event.type === "agent_plan") {
              setAgentThinking(false);
              setAgentPlanTitle(event.title);
            } else if (event.type === "agent_tool_call") {
              const id = `step-${stepCounter++}`;
              setAgentSteps((prev) => [
                ...prev,
                {
                  id,
                  type: "tool_call",
                  name: event.name,
                  icon: event.icon,
                  summary: event.summary,
                  done: false,
                },
              ]);
            } else if (event.type === "agent_tool_result") {
              setAgentSteps((prev) => {
                const updated = [...prev];
                // Mark the last tool_call for this tool as done, add result
                let callIdx = -1;
                for (let i = updated.length - 1; i >= 0; i--) {
                  if (updated[i].type === "tool_call" && updated[i].name === event.name && !updated[i].done) {
                    callIdx = i;
                    break;
                  }
                }
                if (callIdx !== -1) updated[callIdx] = { ...updated[callIdx], done: true };
                return [
                  ...updated,
                  {
                    id: `step-${stepCounter++}`,
                    type: "tool_result",
                    name: event.name,
                    icon: event.icon,
                    summary: event.summary,
                    done: true,
                  },
                ];
              });
            } else if (event.type === "agent_generating") {
              setAgentGenerating(true);
            } else if (event.type === "agent_notes_cited") {
              setCitedNotes(event.notes);
            } else if (event.type === "agent_done") {
              setAgentGenerating(false);
              patchLastTurn((prev) => ({
                agentMeta: {
                  elapsed_ms: event.elapsed_ms,
                  model: event.model ?? null,
                  usage: event.usage ? { input_tokens: event.usage.input_tokens, output_tokens: event.usage.output_tokens } : null,
                  tool_calls: event.tool_calls,
                  memory_used: event.memory_used,
                },
              }));
            }
          },
          onDelta: (delta) => {
            acc += delta;
            setResult({
              zh: detectedLang === "zh" ? acc : "",
              en: detectedLang !== "zh" ? acc : "",
              translations: {},
            });
          },
        }
      );
      if (!acc.trim()) {
        setResult(null);
      } else {
        void queryClient.invalidateQueries({ queryKey: ["/api/usage"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/history"] });
        setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: ["/api/memory"] });
        }, 3000);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      if (err instanceof BudgetExceededError) {
        toast.message(t("budgetExceededTitle"), {
          description: t("budgetExceededDesc"),
          action: { label: t("upgrade"), onClick: () => openProLock("budget") },
        });
        openProLock("budget");
        setResult(null);
        return;
      }
      if (err instanceof RateLimitedError) {
        const secs = Math.max(1, Math.ceil(err.retryAfter));
        toast.warning(t("rateLimitedTitle"), { description: t("rateLimitedDesc").replace("{s}", String(secs)) });
        setResult(null);
        return;
      }
      toast.error((err as Error).message || "Agent failed");
      setResult(null);
    } finally {
      setLoading(false);
      setAgentThinking(false);
      setAgentGenerating(false);
    }
  };

  const runPhoto = async (text: string, images: File[]) => {
    abortRef.current?.abort();
    translateAbortRef.current?.abort();
    chatAbortRef.current?.abort();
    setChatThread([]);
    setChatLoading(false);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    // Photo thumbnails are already attached to the current turn by handleGenerate.


    setLoading(true);
    setLinkPreview(null);
    setResult({ zh: "", en: "", translations: {} });

    let acc = "";
    const detectedLang = detectInputLang(text || "image", lang);

    try {
      await streamPhoto(images, text, detectedLang, {
        signal: ctrl.signal,
        onDelta: (delta) => {
          acc += delta;
          setResult({
            zh: detectedLang === "zh" ? acc : "",
            en: detectedLang !== "zh" ? acc : "",
            translations: {},
          });
        },
      });
      if (!acc.trim()) {
        setResult(null);
      } else {
        void queryClient.invalidateQueries({ queryKey: ["/api/usage"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/history"] });
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      // Photo-specific quota exhaustion takes precedence over generic 429 handling.
      if (err instanceof PhotoQuotaError) {
        toast.warning(t("photoQuotaExhausted"));
        openProLock("photo");
        setResult(null);
        return;
      }
      if (err instanceof BudgetExceededError) {
        toast.message(t("budgetExceededTitle"), {
          description: t("budgetExceededDesc"),
          action: { label: t("upgrade"), onClick: () => openProLock("budget") },
        });
        openProLock("budget");
        setResult(null);
        return;
      }
      if (err instanceof RateLimitedError) {
        const secs = Math.max(1, Math.ceil(err.retryAfter));
        toast.warning(t("rateLimitedTitle"), { description: t("rateLimitedDesc").replace("{s}", String(secs)) });
        setResult(null);
        return;
      }
      const msg = (err as Error).message || "Photo analysis failed";
      toast.error(msg);
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const handleGenerate = (
    text: string,
    scenario: ApiScenario,
    images?: File[],
    attachmentId?: string | null,
  ) => {
    // Push a new turn for this request. All subsequent stream/agent/photo
    // writes target the *last* turn via the apply() helpers above.
    const initialPhotoThumbs =
      scenario === "photo" && images && images.length > 0
        ? images.map((f) => URL.createObjectURL(f))
        : [];
    setTurns((prev) => [
      ...prev,
      makeTurn({
        userText: text,
        scenario,
        attachmentId: attachmentId ?? null,
        isExam: scenario === "exam",
        photoThumbs: initialPhotoThumbs,
        loading: scenario !== "exam",
      }),
    ]);
    stickToBottomRef.current = true;

    // Mock Exam mode is handled inline by <InlineMockExam/> in the result area —
    // ScenarioInput merely signals intent, no server call here.
    if (scenario === "exam") {
      return;
    }
    // Photo mode goes through the vision endpoint.
    if (scenario === "photo" && images && images.length > 0) {
      void runPhoto(text, images);
      return;
    }
    // Smart Auto resolves to a concrete scenario inside ScenarioInput, so by the
    // time we get here scenario is one of: deep_learn / url / photo / exam.
    // Defensive fallback: if smart_auto somehow leaks through, run the agent.
    if (scenario === "smart_auto") {
      void runAgent(text);
    } else {
      void runStream(text, scenario, attachmentId ?? null);
    }
  };

  const handleRegenerate = () => {
    // Photo runs cannot be regenerated — original image files are not retained
    // (we only keep object-URL previews). Ask user to re-upload instead.
    if (lastScenario === "photo") {
      toast.info(t("photoRegenerateUnavailable"));
      return;
    }
    if (!lastSource) return;
    // Reset the last turn's response so it streams fresh into the same slot.
    patchLastTurn({
      result: null,
      citedNotes: [],
      linkPreview: null,
      agentSteps: [],
      agentPlanTitle: "",
      agentThinking: false,
      agentGenerating: false,
      chatThread: [],
      loading: true,
    });
    if (lastScenario === "smart_auto") {
      void runAgent(lastSource);
    } else {
      void runStream(lastSource, lastScenario, lastAttachmentId);
    }
  };


  // Generate secondary language on demand when user picks a target language.
  const handleBilingualRequest = async (targetLang: Lang) => {
    if (!result || translating || loading) return;
    // Check cache — zh/en stored in top-level fields; others in translations map
    const cached =
      targetLang === "zh" ? result.zh
      : targetLang === "en" ? result.en
      : result.translations?.[targetLang];
    if (cached) return;
    const sourceText = lastSource || (lang === "zh" ? result.zh : result.en);
    if (!sourceText) return;

    translateAbortRef.current?.abort();
    const ctrl = new AbortController();
    translateAbortRef.current = ctrl;
    setTranslating(true);
    let acc = "";
    try {
      await streamProcess(
        { source: sourceText, scenario: lastScenario, lang: targetLang },
        {
          signal: ctrl.signal,
          onDelta: (delta) => {
            acc += delta;
            setResult((prev) => {
              if (!prev) return prev;
              if (targetLang === "zh") return { ...prev, zh: acc };
              if (targetLang === "en") return { ...prev, en: acc };
              return { ...prev, translations: { ...prev.translations, [targetLang]: acc } };
            });
          },
        }
      );
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      toast.error((err as Error).message || "Translation failed");
    } finally {
      setTranslating(false);
    }
  };

  // Auto-scroll to bottom when new content streams in (unless user scrolled up).
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [turns, loading]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  };

  const isEmpty = turns.length === 0;
  const sonnetQuota = usageData?.tier === "proplus" && (usageData?.sonnet_daily_limit ?? 0) > 0
    ? {
        remaining: Math.max(0, (usageData.sonnet_daily_limit ?? 0) - (usageData.sonnet_calls ?? 0)),
        limit: usageData.sonnet_daily_limit ?? 0,
        forceSonnet,
        onToggle: setForceSonnet,
        label: t("sonnetToggleLabel"),
        leftLabel: t("sonnetRemaining").replace(
          "{count}",
          String(Math.max(0, (usageData.sonnet_daily_limit ?? 0) - (usageData.sonnet_calls ?? 0)))
        ),
        outLabel: t("sonnetOut"),
      }
    : undefined;

  return (
    <div className="flex h-[100dvh] w-full bg-background">
      <AppSidebar />

      <main className="relative flex flex-1 flex-col overflow-hidden">
        {/* Subtle ambient glow only when empty */}
        {isEmpty && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-gradient-glow" />
        )}

        {/* Top user bar (mobile + desktop) */}
        <div className="relative shrink-0 px-4 py-3 md:px-8 md:py-4">
          <MobileBar onMenuClick={() => setSidebarOpen(!sidebarOpen)} />
          <DesktopUserBar />
        </div>

        {/* Scrollable conversation area */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn(
            "scroll-thin relative flex-1 overflow-y-auto",
            isEmpty && "flex flex-col overflow-y-hidden"
          )}
          data-testid="conversation-stream"
        >
          <div className={cn("mx-auto w-full max-w-3xl px-4 pb-6 md:px-6", isEmpty && "flex-1 flex flex-col")}>
            {isEmpty ? (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4 }}
                className="flex flex-1 flex-col items-center justify-end pb-10 text-center"
              >
                <div className="flex flex-col items-center mb-8">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-primary shadow-glow md:h-14 md:w-14">
                    <Sparkles className="h-6 w-6 text-primary-foreground md:h-7 md:w-7" />
                  </div>
                  <p className="mt-3 text-[14px] font-medium text-muted-foreground md:text-[15px]">
                    {tagline}
                  </p>
                </div>
                <AnimatePresence>
                  {showIntro && (
                    <div className="w-full max-w-2xl">
                      <FirstRunBanner
                        key="first-run-banner"
                        onTryExample={(prompt) => setPendingExample(prompt)}
                        onDismiss={hideIntro}
                      />
                    </div>
                  )}
                </AnimatePresence>

                <div className="mt-6 w-full md:hidden">
                  <StatsBento />
                </div>
              </motion.div>
            ) : (
              <div className="flex flex-col gap-8 pt-6">
                {/* Review banner removed — replaced by sidebar badge on /review */}

                {turns.map((turn, idx) => {
                  const isLast = idx === turns.length - 1;
                  return (
                    <motion.div
                      key={turn.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="flex flex-col gap-4"
                      data-testid={`turn-${idx}`}
                    >
                      {/* User bubble */}
                      <div className="flex justify-end" data-testid={`turn-user-${idx}`}>
                        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-[14px] leading-relaxed text-primary-foreground shadow-soft whitespace-pre-wrap">
                          {turn.userText || (turn.isExam ? t("scenarioExam") : "")}
                        </div>
                      </div>

                      {/* AI side */}
                      {turn.isExam ? (
                        <InlineMockExam initialPrompt={turn.userText} />
                      ) : (
                        <>
                          {isLast && (
                            <AgentThinking
                              visible={loading && (turn.agentThinking || turn.agentSteps.length > 0 || turn.agentGenerating)}
                              thinking={turn.agentThinking}
                              planTitle={turn.agentPlanTitle}
                              steps={turn.agentSteps}
                              hasMemory={hasMemory}
                            />
                          )}
                          <ResultPanel
                            zh={turn.result?.zh ?? ""}
                            en={turn.result?.en ?? ""}
                            translations={turn.result?.translations}
                            bilingualTargetLang={bilingualTargetLang}
                            onBilingualTargetChange={setBilingualTargetLang}
                            loading={isLast && loading}
                            translating={isLast && translating}
                            onRegenerate={isLast ? handleRegenerate : undefined}
                            onBilingualRequest={isLast ? handleBilingualRequest : undefined}
                            scenario={turn.scenario}
                            photoThumbs={turn.photoThumbs}
                            chatThread={isLast ? chatThread : turn.chatThread}
                            chatLoading={isLast && chatLoading}
                            onReply={isLast ? handleReply : undefined}
                            chatSonnetQuota={isLast ? sonnetQuota : undefined}
                            citedNotes={turn.citedNotes}
                            linkPreview={turn.linkPreview}
                            agentPlanTitle={turn.agentPlanTitle}
                            agentSteps={turn.agentSteps}
                            agentMeta={turn.agentMeta}
                            embedded
                            hideRegenerate={!isLast}
                            hoverActions
                          />
                        </>
                      )}
                    </motion.div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Sticky bottom input */}
        <div className="relative shrink-0 border-t border-border/40 bg-background/85 backdrop-blur-md">
          <div className="mx-auto w-full max-w-3xl px-4 py-3 md:px-6 md:py-4">
            <ScenarioInput
              onGenerate={handleGenerate}
              onCancel={() => { abortRef.current?.abort(); }}
              loading={loading}
              onFirstInteract={showIntro ? hideIntro : undefined}
              pendingFill={pendingExample || undefined}
              onPendingFillConsumed={() => setPendingExample("")}
            />
            {isEmpty && (
              <div className="mt-2 text-center">
                <SiteFooter />
              </div>
            )}
          </div>
          <TipBubble
            visible={showTip}
            onDismiss={() => setShowTip(false)}
          />
        </div>
      </main>
    </div>
  );
}

function MobileBar({ onMenuClick }: { onMenuClick: () => void }) {
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme } = useTheme();
  const { openProLock, isPro, darkMood, setDarkMood } = useApp();
  const { user, signOut } = useAuth();
  const isLight = theme === "light";
  const isSystem = theme === "system";
  const isDark = theme === "dark" && darkMood === "dark";
  const isCalm = theme === "dark" && darkMood === "calm";
  const isSpooky = theme === "dark" && darkMood === "spooky";
  const themeLabel = theme === "light"
    ? "Light"
    : theme === "system"
      ? "System"
      : darkMood === "calm"
        ? "Calm"
        : darkMood === "spooky"
          ? "Spooky"
          : "Dark";

  return (
    <div className="md:hidden">
      <div className="mb-4 flex items-center justify-between">
            <button
              type="button"
              onClick={onMenuClick}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-border/60 bg-surface-elevated/80 shadow-soft backdrop-blur"
              data-testid="button-mobile-menu"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full" data-testid="button-mobile-lang">
                <Languages className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              {ALL_LANGS.map((l: Lang) => (
                <DropdownMenuItem key={l} onClick={() => setLang(l)} data-testid={`mobile-lang-${l}`}>
                  {t(LANG_NATIVE_KEYS[l])}
                  {lang === l && <span className="ml-auto text-muted-foreground">·</span>}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full relative" data-testid="button-mobile-theme" aria-label={`Theme ${themeLabel}`}>
                {isLight ? (
                  <Sun className="h-4 w-4" />
                ) : isSystem ? (
                  <Monitor className="h-4 w-4" />
                ) : isCalm ? (
                  <span className="text-[11px] font-semibold">〰</span>
                ) : isSpooky ? (
                  <span className="text-[11px] font-semibold">👻</span>
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem onClick={() => { setTheme("light"); document.documentElement.removeAttribute("data-mood"); }}>
                <Sun className="mr-2 h-3.5 w-3.5" /> Light {isLight ? "·" : ""}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { setTheme("dark"); setDarkMood("dark"); document.documentElement.setAttribute("data-mood", "dark"); }}>
                <Moon className="mr-2 h-3.5 w-3.5" /> Dark {isDark ? "·" : ""}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { setTheme("dark"); setDarkMood("calm"); document.documentElement.setAttribute("data-mood", "calm"); }}>
                <span className="mr-2">〰</span> Calm {isCalm ? "·" : ""}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { setTheme("dark"); setDarkMood("spooky"); document.documentElement.setAttribute("data-mood", "spooky"); }}>
                <span className="mr-2">👻</span> Spooky {isSpooky ? "·" : ""}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { setTheme("system"); document.documentElement.removeAttribute("data-mood"); }}>
                <Monitor className="mr-2 h-3.5 w-3.5" /> Automatic {isSystem ? "·" : ""}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-full"
            onClick={() => {
              if (user) {
                void signOut();
                return;
              }
              const el = document.querySelector<HTMLElement>('[data-testid="button-user-account"]');
              el?.click();
            }}
            data-testid="button-mobile-account"
          >
            <UserCircle2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function DesktopUserBar() {
  const { t } = useI18n();
  const { openProLock, isPro } = useApp();
  const { user, signInWithGoogle, signInWithEmail, signUpWithEmail, signOut, resetPassword } = useAuth();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"choose" | "email" | "account">("choose");
  const [emailMode, setEmailMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const planLabel = isPro ? t("userPlanPro") : t("userPlanFree");

  const openDialog = () => {
    setView(user ? "account" : "choose");
    setEmail("");
    setPassword("");
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setTimeout(() => { setView("choose"); setEmail(""); setPassword(""); }, 300);
  };

  const handleGoogle = async () => {
    setBusy(true);
    try {
      await signInWithGoogle();
      toast.success(t("loginWelcome"));
      close();
    } catch (e: any) {
      if (e?.code !== "auth/popup-closed-by-user") {
        toast.error(t("loginErrorInvalidCredential"));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (emailMode === "signin") {
        await signInWithEmail(email, password);
      } else {
        await signUpWithEmail(email, password);
      }
      toast.success(t("loginWelcome"));
      close();
    } catch (e: any) {
      const code = e?.code ?? "";
      if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
        toast.error(t("loginErrorInvalidCredential"));
      } else if (code === "auth/email-already-in-use") {
        toast.error(t("loginErrorEmailInUse"));
      } else if (code === "auth/weak-password") {
        toast.error(t("loginErrorWeakPassword"));
      } else {
        toast.error(t("loginErrorInvalidCredential"));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) return;
    setBusy(true);
    try {
      await resetPassword(email);
      toast.success(t("loginResetSent"));
    } catch {
      toast.error(t("loginErrorInvalidCredential"));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    close();
  };

  const avatarLetters = user?.displayName
    ? user.displayName.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase()
    : user?.email?.[0]?.toUpperCase() ?? "?";

  return (
    <>
      {/* Keep an invisible trigger in the DOM so sidebar/mobile can open the dialog,
          but avoid duplicate top-right account entry (sidebar already has one). */}
      <button
        onClick={openDialog}
        data-testid="button-user-account"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      <Dialog open={open} onOpenChange={(v) => { if (!v) close(); }}>
        <DialogContent className="w-full max-w-sm rounded-2xl p-0 overflow-hidden">

          {/* Header */}
          <div className="bg-gradient-primary px-6 pt-7 pb-6 text-center relative">
            {view === "email" && (
              <button
                onClick={() => setView("choose")}
                className="absolute left-4 top-4 flex h-7 w-7 items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/30 transition-colors"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-white/20 backdrop-blur overflow-hidden">
              {view === "account" && user?.photoURL ? (
                <img src={user.photoURL} alt="" className="h-full w-full object-cover" />
              ) : view === "account" && user ? (
                <span className="text-xl font-bold text-white">{avatarLetters}</span>
              ) : (
                <UserCircle2 className="h-7 w-7 text-white" />
              )}
            </div>
            <DialogHeader>
              <DialogTitle className="text-lg font-semibold text-white">
                {view === "account" && user
                  ? (user.displayName || user.email?.split("@")[0] || t("loginTitle"))
                  : t("loginTitle")}
              </DialogTitle>
            </DialogHeader>
          </div>

          {/* Body */}
          <div className="px-6 py-5 space-y-3">

            {/* ── CHOOSE view ── */}
            {view === "choose" && (
              <>
                <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 px-4 py-3">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("loginCurrentPlan")}
                    </p>
                    <p className="mt-0.5 text-[13px] font-semibold text-foreground">{planLabel}</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground/70">{t("loginGuestSession")}</span>
                </div>

                <button
                  onClick={handleGoogle}
                  disabled={busy}
                  data-testid="button-login-google"
                  className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-border/60 bg-background py-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted/40 disabled:opacity-60"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <SiGoogle className="h-4 w-4 text-[#4285F4]" />}
                  {t("loginWithGoogle")}
                </button>

                <button
                  onClick={() => setView("email")}
                  data-testid="button-login-email"
                  className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-border/60 bg-background py-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted/40"
                >
                  <Mail className="h-4 w-4 text-muted-foreground" />
                  {t("loginWithEmail")}
                </button>

                <div className="flex items-center gap-3 py-1">
                  <div className="h-px flex-1 bg-border/50" />
                  <span className="text-[11px] text-muted-foreground/60">or</span>
                  <div className="h-px flex-1 bg-border/50" />
                </div>

                <button
                  onClick={close}
                  data-testid="button-login-guest"
                  className="w-full rounded-xl py-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t("loginGuest")}
                </button>

                <Link
                  to="/pricing"
                  onClick={close}
                  data-testid="link-view-plans"
                  className="flex w-full items-center justify-center gap-1 rounded-xl bg-gradient-primary py-2.5 text-[13px] font-semibold text-primary-foreground shadow-soft transition-opacity hover:opacity-90"
                >
                  <Crown className="h-3.5 w-3.5" />
                  {t("loginViewPlans")}
                </Link>
              </>
            )}

            {/* ── EMAIL view ── */}
            {view === "email" && (
              <>
                <div className="flex rounded-xl border border-border/60 overflow-hidden text-[12px] font-medium">
                  <button
                    onClick={() => setEmailMode("signin")}
                    className={`flex-1 py-2 transition-colors ${emailMode === "signin" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted/40"}`}
                  >
                    {t("loginSignIn")}
                  </button>
                  <button
                    onClick={() => setEmailMode("signup")}
                    className={`flex-1 py-2 transition-colors ${emailMode === "signup" ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted/40"}`}
                  >
                    {t("loginCreateAccount")}
                  </button>
                </div>

                <form onSubmit={handleEmailSubmit} className="space-y-2.5">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t("loginEmailAddress")}
                    data-testid="input-login-email"
                    className="w-full rounded-xl border border-border/60 bg-background px-4 py-2.5 text-[13px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t("loginPassword")}
                    data-testid="input-login-password"
                    className="w-full rounded-xl border border-border/60 bg-background px-4 py-2.5 text-[13px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />

                  {emailMode === "signin" && (
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={!email || busy}
                      className="text-[11px] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
                    >
                      {t("loginForgotPassword")}
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    data-testid="button-login-submit"
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-primary py-2.5 text-[13px] font-semibold text-primary-foreground shadow-soft transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {busy ? t("loginSigningIn") : emailMode === "signin" ? t("loginSignIn") : t("loginCreateAccount")}
                  </button>
                </form>
              </>
            )}

            {/* ── ACCOUNT view ── */}
            {view === "account" && user && (
              <>
                <div className="flex items-center justify-between rounded-xl border border-border/60 bg-muted/30 px-4 py-3">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("loginCurrentPlan")}
                    </p>
                    <p className="mt-0.5 text-[13px] font-semibold text-foreground">{planLabel}</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground/70 truncate max-w-[120px]">{user.email}</span>
                </div>

                <Link
                  to="/pricing"
                  onClick={close}
                  data-testid="link-view-plans-account"
                  className="flex w-full items-center justify-center gap-1 rounded-xl bg-gradient-primary py-2.5 text-[13px] font-semibold text-primary-foreground shadow-soft transition-opacity hover:opacity-90"
                >
                  <Crown className="h-3.5 w-3.5" />
                  {t("loginViewPlans")}
                </Link>

                <button
                  onClick={handleSignOut}
                  data-testid="button-sign-out"
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-border/60 bg-background py-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
                >
                  <LogOut className="h-4 w-4" />
                  {t("loginSignOut")}
                </button>
              </>
            )}

          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

