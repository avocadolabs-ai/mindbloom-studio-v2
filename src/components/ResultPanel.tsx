import { useCallback, useEffect, useMemo, useRef, useState, KeyboardEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Copy, Check, RefreshCw, Sparkles, FileDown, FileText,
  ShieldAlert, Columns2, AlignJustify, BookOpen, HelpCircle,
  CreditCard, Map, Crown, ChevronDown, ChevronUp, RotateCcw,
  Zap, Send, MessageSquare, Share2,
  BookmarkPlus, Bookmark, Loader2, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { ALL_LANGS, LANG_I18N_KEYS, LANG_NATIVE_KEYS, type Lang, type I18nKey } from "@/lib/i18n.constants";
import { useApp } from "@/lib/store";
import { copyMarkdown, downloadPdf } from "@/lib/exporters";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { VerifyPanel } from "@/components/VerifyPanel";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createNote, type LinkPreview } from "@/lib/api";
import { LinkPreviewCard } from "@/components/LinkPreviewCard";
import { InlineChatQuiz, type ChatQuizQuestion } from "@/components/InlineChatQuiz";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type ViewMode = "single" | "bilingual";
const VIEW_MODE_KEY = "mindbloom.viewMode";

const MODE_LABEL_KEYS: Record<string, I18nKey> = {
  deep_learn: "scenarioDeepLearn",
  url: "scenarioUrl",
  photo: "scenarioPhoto",
  exam: "scenarioExam",
  inspire: "scenarioInspire",
};

// ── Section parsing ──────────────────────────────────────────────────────────

interface DeepLearnSections {
  main: string;
  socratic: string[] | null;
  flashcards: Array<{ q: string; a: string }> | null;
  mindmap: string | null;
}

function parseDeepLearnSections(content: string): DeepLearnSections {
  const socraticMatch = content.match(/<!--SOCRATIC_START-->([\s\S]*?)<!--SOCRATIC_END-->/);
  const flashcardMatch = content.match(/<!--FLASHCARDS_START-->([\s\S]*?)<!--FLASHCARDS_END-->/);
  const mindmapMatch = content.match(/<!--MINDMAP_START-->([\s\S]*?)<!--MINDMAP_END-->/);

  const firstDelim = content.indexOf("<!--SOCRATIC_START-->");
  const main = firstDelim > 0 ? content.slice(0, firstDelim).trim() : content.trim();

  const socratic = socraticMatch
    ? socraticMatch[1]
        .trim()
        .split("\n")
        .map((l) => l.replace(/^\d+[\.\)]\s*/, "").trim())
        .filter(Boolean)
    : null;

  const flashcards = flashcardMatch
    ? flashcardMatch[1]
        .trim()
        .split("\n")
        .map((l) => {
          const pipeIdx = l.indexOf(" | A: ");
          if (pipeIdx === -1) return null;
          const q = l.slice(l.indexOf("Q: ") + 3, pipeIdx).trim();
          const a = l.slice(pipeIdx + 6).trim();
          return q && a ? { q, a } : null;
        })
        .filter((x): x is { q: string; a: string } => x !== null)
    : null;

  const mindmap = mindmapMatch ? mindmapMatch[1].trim() : null;

  return { main, socratic, flashcards, mindmap };
}

// ── Thinking indicator ────────────────────────────────────────────────────────

function ThinkingIndicator() {
  const { t } = useI18n();
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const STAGE_KEYS = [
    "thinkingLabel0",
    "thinkingLabel1",
    "thinkingLabel2",
    "thinkingLabel3",
  ] as const;
  const stageIdx = Math.min(Math.floor(elapsed / 5), STAGE_KEYS.length - 1);
  const stageKey = STAGE_KEYS[stageIdx];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="flex flex-col items-center justify-center py-14 gap-5"
    >
      {/* Pulsing icon */}
      <div className="relative">
        <div className="absolute inset-0 rounded-full bg-primary/20 blur-2xl animate-pulse-glow" />
        <motion.div
          animate={{ scale: [1, 1.08, 1] }}
          transition={{ repeat: Infinity, duration: 2, ease: "easeInOut" }}
          className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-primary shadow-glow"
        >
          <Sparkles className="h-5 w-5 text-primary-foreground" />
        </motion.div>
      </div>

      {/* Stage label + timer */}
      <div className="text-center">
        <AnimatePresence mode="wait">
          <motion.p
            key={stageKey}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.3 }}
            className="text-sm font-medium text-foreground"
          >
            {t(stageKey)}
            <span className="ml-0.5 animate-pulse">…</span>
          </motion.p>
        </AnimatePresence>
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">{elapsed}s</p>
      </div>
      <p className="max-w-sm text-center text-xs leading-relaxed text-muted-foreground">
        {t("thinkingHint")}
      </p>

      {/* Bouncing dots */}
      <div className="flex items-center gap-1.5">
        {[0, 1, 2].map((i) => (
          <motion.div
            key={i}
            className="h-1.5 w-1.5 rounded-full bg-primary/70"
            animate={{ y: [0, -6, 0] }}
            transition={{
              repeat: Infinity,
              duration: 0.9,
              delay: i * 0.18,
              ease: "easeInOut",
            }}
          />
        ))}
      </div>
    </motion.div>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────────

function ViewModeToggle({
  mode, onChange, isPro, onProGate,
}: {
  mode: ViewMode;
  onChange: (m: ViewMode) => void;
  isPro: boolean;
  onProGate: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-center rounded-md border border-border/60 bg-muted/40 p-0.5">
      <button
        type="button"
        onClick={() => onChange("single")}
        data-testid="button-view-single"
        className={cn(
          "flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
          mode === "single" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
        )}
      >
        <AlignJustify className="h-3 w-3" />
        {t("single")}
      </button>
      <button
        type="button"
        onClick={() => { if (!isPro) { onProGate(); return; } onChange("bilingual"); }}
        data-testid="button-view-bilingual"
        className={cn(
          "flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
          mode === "bilingual" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
        )}
      >
        <Columns2 className="h-3 w-3" />
        {t("bilingual")}
        <Crown className="h-2.5 w-2.5 text-amber-500" />
      </button>
    </div>
  );
}

function MarkdownView({
  children,
  loading,
  withInlineCitations,
  CitationLink,
}: {
  children: string;
  loading?: boolean;
  withInlineCitations?: (md: string) => string;
  CitationLink?: (p: { n: number }) => React.ReactNode;
}) {
  const md = withInlineCitations ? withInlineCitations(children) : children;
  return (
    <div className="prose-mb relative">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ node, ...p }) => <h1 className="mb-3 mt-2 text-xl font-semibold tracking-tight text-foreground" {...p} />,
          h2: ({ node, ...p }) => <h2 className="mb-2 mt-5 text-base font-semibold tracking-tight text-foreground" {...p} />,
          h3: ({ node, ...p }) => <h3 className="mb-2 mt-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground" {...p} />,
          p: ({ node, ...p }) => <p className="mb-3 text-[14.5px] leading-7 text-foreground/90" {...p} />,
          ul: ({ node, ...p }) => <ul className="mb-3 space-y-1.5 pl-5 text-[14.5px] leading-7 text-foreground/90 list-disc marker:text-muted-foreground/60" {...p} />,
          ol: ({ node, ...p }) => <ol className="mb-3 space-y-1.5 pl-5 text-[14.5px] leading-7 text-foreground/90 list-decimal marker:text-muted-foreground/60" {...p} />,
          li: ({ node, ...p }) => <li className="pl-1" {...p} />,
          strong: ({ node, ...p }) => <strong className="font-semibold text-foreground" {...p} />,
          em: ({ node, ...p }) => <em className="text-foreground/90" {...p} />,
          code: ({ node, ...p }) => <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[12.5px] text-foreground" {...p} />,
          blockquote: ({ node, ...p }) => <blockquote className="my-3 border-l-2 border-primary/40 pl-4 italic text-muted-foreground" {...p} />,
          hr: () => <hr className="my-5 border-border/60" />,
          a: ({ node, href, children: aChildren, ...p }) => {
            if (typeof href === "string" && href.startsWith("cite:")) {
              const n = Number(href.slice("cite:".length));
              if (Number.isFinite(n) && CitationLink) return CitationLink({ n }) as any;
              return <span className="text-muted-foreground">[{String(href).slice(5)}]</span>;
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline underline-offset-2 hover:text-primary/90"
                {...p}
              >
                {aChildren}
              </a>
            );
          },
        }}
      >
        {md}
      </ReactMarkdown>
      {loading && (
        <span className="inline-block h-[1.1em] w-[0.5em] translate-y-[0.2em] animate-cursor-blink bg-primary ml-1" />
      )}
    </div>
  );
}

function SocraticCard({ question, index }: { question: string; index: number }) {
  const [open, setOpen] = useState(false);
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.07 }}
      className="rounded-xl border border-border/60 bg-muted/30 p-3 sm:p-3.5"
    >
      <button
        className="flex w-full items-start gap-3 text-left"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">
          {index + 1}
        </span>
        <span className="flex-1 text-[13px] font-medium leading-snug text-foreground sm:text-[13.5px]">
          {question}
        </span>
        {open ? (
          <ChevronUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <p className="mt-3 pl-8 text-[12px] leading-relaxed text-muted-foreground italic sm:text-[12.5px]">
              Think through this before looking up the answer — active recall strengthens memory.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function FlashCard({ q, a, index }: { q: string; a: string; index: number }) {
  const [flipped, setFlipped] = useState(false);
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.06 }}
      className="h-28 cursor-pointer sm:h-32"
      style={{ perspective: 800 }}
      onClick={() => setFlipped((v) => !v)}
    >
      <div
        className="relative h-full w-full transition-transform duration-500"
        style={{
          transformStyle: "preserve-3d",
          transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
        }}
      >
        {/* Front */}
        <div
          className="absolute inset-0 flex flex-col items-center justify-center rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 text-center sm:px-4 sm:py-3"
          style={{ backfaceVisibility: "hidden" }}
        >
          <p className="text-[12px] font-medium leading-snug text-foreground sm:text-[13px]">{q}</p>
          <p className="mt-2 flex items-center gap-1 text-[9px] text-muted-foreground/60 sm:text-[10px]">
            <RotateCcw className="h-2.5 w-2.5" /> tap to flip
          </p>
        </div>
        {/* Back */}
        <div
          className="absolute inset-0 flex items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3 py-2.5 text-center sm:px-4 sm:py-3"
          style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}
        >
          <p className="text-[12px] font-medium leading-snug text-emerald-700 dark:text-emerald-400 sm:text-[13px]">{a}</p>
        </div>
      </div>
    </motion.div>
  );
}

function MindMapView({ mermaidCode }: { mermaidCode: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    if (!mermaidCode || !ref.current) return;
    setStatus("loading");

    import("mermaid").then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        theme: document.documentElement.classList.contains("dark") ? "dark" : "neutral",
        mindmap: { padding: 20 },
      });
      const id = `mm-${Date.now()}`;
      mermaid
        .render(id, mermaidCode)
        .then(({ svg }) => {
          if (ref.current) {
            ref.current.innerHTML = svg;
            setStatus("ok");
          }
        })
        .catch(() => setStatus("error"));
    });
  }, [mermaidCode]);

  if (status === "error") {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <Map className="h-8 w-8 text-muted-foreground/40" />
        <p className="text-sm text-muted-foreground">{t("mindMapError")}</p>
      </div>
    );
  }

  return (
    <div className="relative">
      {status === "loading" && (
        <div className="flex items-center justify-center py-10">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      )}
      <div
        ref={ref}
        className={cn(
          "w-full overflow-auto [&_svg]:mx-auto [&_svg]:max-w-full",
          status !== "ok" && "hidden"
        )}
      />
    </div>
  );
}

// ── Tab types ────────────────────────────────────────────────────────────────

type DLTab = "guide" | "questions" | "flashcards" | "mindmap";

interface TabConfig {
  id: DLTab;
  icon: typeof BookOpen;
  labelKey: "tabStudyGuide" | "tabQuestions" | "tabFlashcards" | "tabMindMap";
  count?: number;
}

// ── Main component ───────────────────────────────────────────────────────────

export interface ChatMessage {
  role: "user" | "ai";
  text: string;
  widget?: {
    type: "quiz";
    questions: ChatQuizQuestion[];
    context: string;
    lang: string;
  };
}

// ── Follow-up chips ──────────────────────────────────────────────────────────

const FOLLOW_UP_MAP: Record<string, [I18nKey, I18nKey, I18nKey]> = {
  deep_learn: ["followUpDeepLearn1", "followUpDeepLearn2", "followUpDeepLearn3"],
  inspire:    ["followUpInspire1",   "followUpInspire2",   "followUpInspire3"],
  exam:       ["followUpExam1",      "followUpExam2",      "followUpExam3"],
  url:        ["followUpUrl1",       "followUpUrl2",       "followUpUrl3"],
};
const FOLLOW_UP_DEFAULT: [I18nKey, I18nKey, I18nKey] = [
  "followUpSmartAuto1", "followUpSmartAuto2", "followUpSmartAuto3",
];

interface CitedNoteRef { id: string; title: string; tags: string[] }

type AgentMeta = {
  elapsed_ms?: number;
  model?: string | null;
  usage?: { input_tokens?: number; output_tokens?: number } | null;
  tool_calls?: number;
  memory_used?: boolean;
};

interface Props {
  zh: string;
  en: string;
  translations?: Partial<Record<Lang, string>>;
  bilingualTargetLang?: Lang;
  onBilingualTargetChange?: (lang: Lang) => void;
  loading?: boolean;
  translating?: boolean;
  onRegenerate?: () => void;
  onBilingualRequest?: (targetLang: Lang) => void;
  scenario?: string;
  photoThumbs?: string[];
  chatThread?: ChatMessage[];
  chatLoading?: boolean;
  onReply?: (text: string) => void;
  chatSonnetQuota?: SonnetQuota;
  citedNotes?: CitedNoteRef[];
  agentPlanTitle?: string;
  agentSteps?: AgentStep[];
  agentMeta?: AgentMeta;
  linkPreview?: LinkPreview | null;
  /** When true, renders without outer card chrome and inner scroll, for embedding inside a conversation stream. */
  embedded?: boolean;
  /** When true, hides the regenerate action (e.g. for past turns where regeneration would replace the wrong message). */
  hideRegenerate?: boolean;
  /** When true, the action toolbar is only revealed on hover/focus of the message. */
  hoverActions?: boolean;
}

export function ResultPanel({
  zh, en, translations, bilingualTargetLang: bilingualTargetLangProp,
  onBilingualTargetChange, loading, onRegenerate, onBilingualRequest, scenario,
  photoThumbs = [],
  chatThread = [], chatLoading = false, onReply, chatSonnetQuota, citedNotes = [],
  agentPlanTitle = "",
  agentSteps = [],
  agentMeta,
  linkPreview = null,
  embedded = false, hideRegenerate = false, hoverActions = false,
}: Props) {
  const { t, lang } = useI18n();
  const { isPro, openProLock } = useApp();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<DLTab>("guide");
  const [mode, setMode] = useState<ViewMode>(() => {
    if (typeof window === "undefined") return "single";
    const stored = window.localStorage.getItem(VIEW_MODE_KEY);
    return stored === "bilingual" ? "bilingual" : "single";
  });
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveTitleInput, setSaveTitleInput] = useState("");
  const [saveContentInput, setSaveContentInput] = useState("");
  const [saveTagsInput, setSaveTagsInput] = useState("");
  const [savedPrimaryRef, setSavedPrimaryRef] = useState<string | null>(null);
  const primaryAtDialogOpen = useRef<string>("");
  const [citedExpanded, setCitedExpanded] = useState(true);
  const [explainOpen, setExplainOpen] = useState(false);

  const citeMap = useMemo(() => {
    const map = new Map<number, CitedNoteRef>();
    citedNotes.forEach((n, idx) => map.set(idx + 1, n));
    return map;
  }, [citedNotes]);

  const withInlineCitations = useCallback((md: string) => {
    if (!md || citeMap.size === 0) return md;
    // Convert bare [1] into markdown links [1](cite:1) so we can render hover cards.
    // Skip existing links: [text](...)
    return md.replace(/\[(\d+)\](?!\()/g, (_m, nStr) => {
      const n = Number(nStr);
      return Number.isFinite(n) && citeMap.has(n) ? `[${n}](cite:${n})` : `[${nStr}]`;
    });
  }, [citeMap]);

  const CitationLink = ({ n }: { n: number }) => {
    const note = citeMap.get(n);
    if (!note) return <span className="text-muted-foreground">[{n}]</span>;
    return (
      <Tooltip delayDuration={120}>
        <TooltipTrigger asChild>
          <Link
            to="/notes"
            className="mx-0.5 inline-flex items-center rounded-md border border-border/60 bg-muted/20 px-1.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-muted/40"
            data-testid={`inline-cite-${n}`}
            aria-label={`Citation ${n}`}
          >
            [{n}]
          </Link>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          align="start"
          className="max-w-xs rounded-xl border border-border/60 bg-surface-elevated p-3 shadow-soft"
        >
          <div className="text-[12px] font-semibold text-foreground">{note.title}</div>
          {note.tags?.length ? (
            <div className="mt-1 text-[10px] text-muted-foreground">
              {note.tags.slice(0, 3).join(" · ")}
            </div>
          ) : null}
          <div className="mt-2 text-[10px] text-muted-foreground/80">
            {t("notesCitedSubtitle")}
          </div>
        </TooltipContent>
      </Tooltip>
    );
  };

  const isAgentTurn = scenario === "smart_auto";
  const traceModel = (agentMeta?.model || "").toLowerCase();
  const modelLabel =
    traceModel.includes("sonnet") ? "Sonnet" : traceModel.includes("haiku") ? "Haiku" : (agentMeta?.model ?? "");
  const elapsedSec = agentMeta?.elapsed_ms != null ? Math.max(0.1, Math.round(agentMeta.elapsed_ms / 100) / 10) : null;
  const tokenSum =
    agentMeta?.usage
      ? (Number(agentMeta.usage.input_tokens || 0) + Number(agentMeta.usage.output_tokens || 0))
      : null;

  useEffect(() => {
    if (mode === "bilingual" && !isPro) setMode("single");
  }, [isPro, mode]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(VIEW_MODE_KEY, mode);
    }
  }, [mode]);

  // Effective bilingual target: prop if provided, else sensible default
  const bilingualTarget: Lang = bilingualTargetLangProp ?? (lang === "zh" ? "en" : "zh");

  useEffect(() => {
    if (mode !== "bilingual" || loading) return;
    const hasPrimary = lang === "zh" ? !!zh : !!en;
    if (!hasPrimary) return;
    if (bilingualTarget === lang) return; // same lang makes no sense
    const cached =
      bilingualTarget === "zh" ? !!zh
      : bilingualTarget === "en" ? !!en
      : !!(translations?.[bilingualTarget]);
    if (!cached) onBilingualRequest?.(bilingualTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, loading, lang, bilingualTarget]);

  // Reset to guide tab on new generation; reset saved state when content changes
  useEffect(() => {
    if (!loading) setActiveTab("guide");
  }, [loading]);

  const saveNoteMutation = useMutation({
    mutationFn: createNote,
    onSuccess: () => {
      setSavedPrimaryRef(primaryAtDialogOpen.current);
      setSaveDialogOpen(false);
      toast.success(t("notesUpdated"));
      void queryClient.invalidateQueries({ queryKey: ["/api/notes"] });
    },
    onError: () => {
      toast.error(t("notesSaveError"));
    },
  });

  const handleOpenSaveDialog = () => {
    const content = primary || "";
    primaryAtDialogOpen.current = content;
    const firstLine = content.split("\n").find((l) => l.trim()) ?? "";
    const cleanTitle = firstLine.replace(/^#+\s*/, "").slice(0, 20).trim();
    setSaveTitleInput(cleanTitle || content.slice(0, 20).trim());
    setSaveContentInput(content);
    setSaveTagsInput("");
    setSaveDialogOpen(true);
  };

  const handleConfirmSave = () => {
    if (!saveTitleInput.trim() || !saveContentInput.trim()) return;
    const tags = saveTagsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    saveNoteMutation.mutate({
      title: saveTitleInput.trim(),
      content: saveContentInput.trim(),
      tags,
      source: "generated",
      source_meta: {
        ...(scenario ? { mode: scenario } : {}),
        lang
      },
    });
  };

  const hasContent = !!zh || !!en;
  const primary = lang === "zh" ? zh : en;
  const savedThisResult = !!savedPrimaryRef && savedPrimaryRef === primary;
  const secondary =
    bilingualTarget === "zh" ? zh
    : bilingualTarget === "en" ? en
    : translations?.[bilingualTarget] ?? "";

  // Parse deep_learn sections (only when not loading and scenario matches)
  const isDeepLearn = scenario === "deep_learn";
  const sections = isDeepLearn && !loading && primary
    ? parseDeepLearnSections(primary)
    : null;
  const hasProSections = !!(
    sections && (sections.socratic || sections.flashcards || sections.mindmap)
  );

  const tabs: TabConfig[] = [
    { id: "guide", icon: BookOpen, labelKey: "tabStudyGuide" },
    { id: "questions", icon: HelpCircle, labelKey: "tabQuestions", count: sections?.socratic?.length },
    { id: "flashcards", icon: CreditCard, labelKey: "tabFlashcards", count: sections?.flashcards?.length },
    { id: "mindmap", icon: Map, labelKey: "tabMindMap" },
  ];

  const handleCopy = async () => {
    const text = mode === "bilingual" && secondary
      ? `${primary}\n\n---\n\n${secondary}` : primary;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const exportText = mode === "bilingual" && secondary
    ? `${primary}\n\n---\n\n${secondary}` : primary;

  const handleExportMd = async () => {
    await copyMarkdown(exportText);
    toast.success(t("exportCopied"));
  };

  const handleExportPdf = () => {
    downloadPdf({
      markdown: exportText,
      filename: `mindbloom-${Date.now()}.pdf`,
      watermark: isPro ? null : "MindBloom — Free plan",
    });
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "MindBloom", text: exportText });
        return;
      } catch {
        // User cancelled or share failed — fall through to clipboard
      }
    }
    await navigator.clipboard.writeText(exportText);
    toast.success(t("shareSuccess"));
  };

  return (
    <div
      className={cn(
        embedded
          ? "group/msg flex flex-col"
          : "bento-card flex h-full flex-col"
      )}
    >
      {/* Header */}
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3",
          embedded ? "pb-2" : "border-b border-border/60 pb-4",
          hoverActions && hasContent && "md:opacity-0 md:group-hover/msg:opacity-100 md:focus-within:opacity-100 md:transition-opacity"
        )}
      >
        <div className="flex items-center gap-3">
          {!embedded && (
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                {t("result")}
              </h3>
            </div>
          )}
          {embedded && hasContent && scenario && scenario !== "smart_auto" && (
            <span
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/70"
              data-testid="text-mode-label"
            >
              <Sparkles className="h-3 w-3 opacity-60" />
              {t("answeredAsMode").replace(
                "{mode}",
                t(MODE_LABEL_KEYS[scenario] ?? "scenarioDeepLearn")
              )}
            </span>
          )}
          <ViewModeToggle
            mode={mode}
            onChange={setMode}
            isPro={isPro}
            onProGate={openProLock}
          />
        </div>


        {hasContent && (
          <div className="flex flex-wrap items-center gap-2">
            {!hideRegenerate && (
              <Button size="sm" variant="ghost" onClick={onRegenerate} disabled={loading}
                data-testid="button-regenerate"
                className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground">
                <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
                {t("regenerate")}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={handleExportMd}
              data-testid="button-export-md"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground">
              <FileText className="h-3 w-3" />
              {t("exportMd")}
            </Button>
            <Button size="sm" variant="ghost" onClick={handleExportPdf}
              data-testid="button-export-pdf"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground">
              <FileDown className="h-3 w-3" />
              {t("exportPdf")}
            </Button>
            <Button size="sm" variant="ghost" onClick={handleCopy}
              data-testid="button-copy"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground">
              <AnimatePresence mode="wait" initial={false}>
                {copied ? (
                  <motion.span key="ok" initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} className="flex items-center gap-1.5 text-primary">
                    <Check className="h-3 w-3" />{t("copied")}
                  </motion.span>
                ) : (
                  <motion.span key="copy" initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} className="flex items-center gap-1.5">
                    <Copy className="h-3 w-3" />{t("copy")}
                  </motion.span>
                )}
              </AnimatePresence>
            </Button>
            <Button size="sm" variant="ghost" onClick={handleShare}
              data-testid="button-share"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground">
              <Share2 className="h-3 w-3" />
              {t("shareContent")}
            </Button>
            <Button
              size="sm"
              variant={savedThisResult ? "secondary" : "ghost"}
              onClick={savedThisResult ? undefined : handleOpenSaveDialog}
              disabled={savedThisResult}
              data-testid="button-save-to-notes"
              className={cn(
                "h-7 gap-1.5 px-2 text-xs transition-colors",
                savedThisResult
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {savedThisResult ? (
                <><Bookmark className="h-3 w-3 fill-current" />{t("saveToNotesSaved")}</>
              ) : (
                <><BookmarkPlus className="h-3 w-3" />{t("saveToNotes")}</>
              )}
            </Button>
          </div>
        )}
      </div>

      {/* Save to Knowledge Base dialog */}
      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogContent className="sm:max-w-md" data-testid="dialog-save-to-notes">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <BookmarkPlus className="h-4 w-4 text-primary" />
              {t("notesSaveTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="save-note-title" className="text-xs font-medium text-muted-foreground">
                {t("notesNoteTitle")}
              </Label>
              <Input
                id="save-note-title"
                value={saveTitleInput}
                onChange={(e) => setSaveTitleInput(e.target.value)}
                placeholder={t("notesNoteTitle")}
                data-testid="input-save-note-title"
                className="text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="save-note-content" className="text-xs font-medium text-muted-foreground">
                {t("notesNoteContent")}
              </Label>
              <textarea
                id="save-note-content"
                value={saveContentInput}
                onChange={(e) => setSaveContentInput(e.target.value)}
                placeholder={t("notesNoteContent")}
                data-testid="textarea-save-note-content"
                rows={6}
                className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm font-mono leading-relaxed text-foreground placeholder:text-muted-foreground/50 outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/30 transition-colors"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="save-note-tags" className="text-xs font-medium text-muted-foreground">
                {t("notesTags")}
              </Label>
              <Input
                id="save-note-tags"
                value={saveTagsInput}
                onChange={(e) => setSaveTagsInput(e.target.value)}
                placeholder={t("notesTags")}
                data-testid="input-save-note-tags"
                className="text-sm"
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="ghost"
              onClick={() => setSaveDialogOpen(false)}
              data-testid="button-save-note-cancel"
              className="text-sm"
            >
              {t("notesCancel")}
            </Button>
            <Button
              onClick={handleConfirmSave}
              disabled={!saveTitleInput.trim() || !saveContentInput.trim() || saveNoteMutation.isPending}
              data-testid="button-save-note-confirm"
              className="text-sm"
            >
              {saveNoteMutation.isPending ? (
                <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />{t("notesSave")}</>
              ) : (
                t("notesSave")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Deep-learn tab bar — shown after generation completes */}
      {isDeepLearn && hasContent && !loading && (
        <div className="mt-3 flex items-center gap-1 border-b border-border/40 pb-0">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            const needsPro = tab.id !== "guide" && !hasProSections;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  if (needsPro) { openProLock("proFeature"); return; }
                  setActiveTab(tab.id);
                }}
                data-testid={`tab-dl-${tab.id}`}
                className={cn(
                  "relative flex items-center gap-1.5 px-3 py-2 text-[11px] font-medium transition-colors",
                  active
                    ? "text-primary after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:rounded-t after:bg-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <tab.icon className="h-3 w-3" />
                {t(tab.labelKey)}
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-bold text-primary leading-none">
                    {tab.count}
                  </span>
                )}
                {needsPro && (
                  <Crown className="h-2.5 w-2.5 text-amber-500" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Body */}
      <div className={cn("relative mt-4", embedded ? "" : "scroll-thin flex-1 overflow-y-auto pr-1")} data-testid="result-body">
        <AnimatePresence mode="wait">
          {loading && !hasContent ? (
            <ThinkingIndicator />
          ) : !hasContent ? (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="flex h-full min-h-[280px] flex-col items-center justify-center px-4 text-center">
              <div className="relative mb-4">
                <div className="absolute inset-0 rounded-full bg-primary/20 blur-2xl animate-pulse-glow" />
                <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-primary shadow-glow">
                  <Sparkles className="h-5 w-5 text-primary-foreground" />
                </div>
              </div>
              <h4 className="mb-1.5 text-sm font-semibold text-foreground">{t("emptyResult")}</h4>
              <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{t("emptyResultDesc")}</p>
            </motion.div>
          ) : mode === "bilingual" ? (
            <motion.div key="bilingual" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
              {/* Language picker */}
              <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-border/40 pb-3">
                <span className="mr-1 text-[10px] font-medium text-muted-foreground">{t("bilingualPick")}:</span>
                {ALL_LANGS.filter((l) => l !== lang).map((l) => (
                  <button
                    key={l}
                    data-testid={`button-bilingual-lang-${l}`}
                    onClick={() => {
                      onBilingualTargetChange?.(l);
                      const cached =
                        l === "zh" ? !!zh
                        : l === "en" ? !!en
                        : !!(translations?.[l]);
                      if (!cached) onBilingualRequest?.(l);
                    }}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all",
                      bilingualTarget === l
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-border/50 bg-transparent text-muted-foreground hover:border-primary/30 hover:text-foreground"
                    )}
                  >
                    {t(LANG_NATIVE_KEYS[l])}
                  </button>
                ))}
              </div>
              {/* Two-column content */}
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-0 md:divide-x md:divide-border/60">
                <section aria-label={t(LANG_I18N_KEYS[lang])} className="md:pr-5">
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">{t(LANG_I18N_KEYS[lang])}</div>
                  {primary ? (
                    <MarkdownView
                      loading={loading}
                      withInlineCitations={withInlineCitations}
                      CitationLink={(p) => <CitationLink {...p} />}
                    >
                      {primary}
                    </MarkdownView>
                  ) : (
                    <TranslatingPlaceholder label={t("translating")} />
                  )}
                </section>
                <section aria-label={t(LANG_I18N_KEYS[bilingualTarget])} className="md:pl-5">
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">{t(LANG_I18N_KEYS[bilingualTarget])}</div>
                  {secondary ? (
                    <MarkdownView
                      loading={loading}
                      withInlineCitations={withInlineCitations}
                      CitationLink={(p) => <CitationLink {...p} />}
                    >
                      {secondary}
                    </MarkdownView>
                  ) : (
                    <TranslatingPlaceholder label={t("translating")} />
                  )}
                </section>
              </div>
            </motion.div>
          ) : isDeepLearn && hasProSections ? (
            // Deep-learn with Pro sections — tab content
            <motion.div key={`dl-${activeTab}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {activeTab === "guide" && sections && (
                <>
                  <MarkdownView
                    loading={loading}
                    withInlineCitations={withInlineCitations}
                    CitationLink={(p) => <CitationLink {...p} />}
                  >
                    {sections.main || primary}
                  </MarkdownView>
                  {/* Upgrade nudge if somehow no sections parsed */}
                </>
              )}
              {activeTab === "questions" && (
                <div className="space-y-2.5">
                  {sections?.socratic?.map((q, i) => (
                    <SocraticCard key={i} question={q} index={i} />
                  ))}
                </div>
              )}
              {activeTab === "flashcards" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {sections?.flashcards?.map((card, i) => (
                    <FlashCard key={i} q={card.q} a={card.a} index={i} />
                  ))}
                </div>
              )}
              {activeTab === "mindmap" && sections?.mindmap && (
                <MindMapView mermaidCode={sections.mindmap} />
              )}
            </motion.div>
          ) : (
            // Default single view
            <motion.div key="single" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
              {linkPreview && (
                <div className="mb-4">
                  <LinkPreviewCard preview={linkPreview} />
                </div>
              )}
              {scenario === "photo" && photoThumbs.length > 0 && (
                <div className="mb-4 flex flex-wrap gap-2" data-testid="result-photo-thumbs">
                  {photoThumbs.map((src, i) => (
                    <a
                      key={i}
                      href={src}
                      target="_blank"
                      rel="noreferrer"
                      className="block h-20 w-20 overflow-hidden rounded-lg border border-border/60 bg-muted/30 shadow-soft transition-transform hover:scale-105"
                      data-testid={`result-photo-thumb-${i}`}
                    >
                      <img src={src} alt={`uploaded ${i + 1}`} className="h-full w-full object-cover" />
                    </a>
                  ))}
                </div>
              )}
              <MarkdownView
                loading={loading}
                withInlineCitations={withInlineCitations}
                CitationLink={(p) => <CitationLink {...p} />}
              >
                {sections?.main || primary}
              </MarkdownView>

              {/* Upgrade nudge for free deep_learn users */}
              {isDeepLearn && !hasProSections && !loading && (
                <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}
                  className="mt-6 flex gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
                  <Crown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <div>
                    <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">{t("proOnlySection")}</p>
                    <p className="text-[11px] leading-relaxed text-muted-foreground/80">{t("upgradeForSections")}</p>
                  </div>
                </motion.div>
              )}

              {scenario === "url" && (
                <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}
                  data-testid="copyright-disclaimer"
                  className="mt-6 flex gap-2.5 rounded-xl border border-border/50 bg-muted/40 px-4 py-3">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
                  <p className="text-[11px] leading-relaxed text-muted-foreground/80">{t("copyrightDisclaimer")}</p>
                </motion.div>
              )}

            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Verify Panel — shown after generation completes */}
      {hasContent && !loading && primary && (
        <VerifyPanel text={primary} lang={lang} />
      )}

      {/* Trust & explainability (Agent turns) */}
      {hasContent && isAgentTurn && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExplainOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/20 px-3 py-1 text-[11px] font-medium text-foreground/70 hover:bg-muted/35"
            data-testid="button-why-this-answer"
            aria-expanded={explainOpen}
          >
            <HelpCircle className="h-3.5 w-3.5 text-primary/80" />
            {t("whyThisAnswer")}
            <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground/60 transition-transform", explainOpen && "rotate-180")} />
          </button>

          {/* Cursor-style footer metrics */}
          {(modelLabel || elapsedSec != null || tokenSum != null) && (
            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">
              {modelLabel ? <span>{modelLabel}</span> : null}
              {elapsedSec != null ? <span>{modelLabel ? " · " : ""}{elapsedSec}s</span> : null}
              {tokenSum != null ? <span>{(modelLabel || elapsedSec != null) ? " · " : ""}{tokenSum} tok</span> : null}
            </span>
          )}
        </div>
      )}

      <AnimatePresence initial={false}>
        {explainOpen && isAgentTurn && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="mt-2 rounded-xl border border-border/60 bg-muted/20 px-4 py-3">
              {agentPlanTitle ? (
                <div className="text-[12px] font-semibold text-foreground">
                  {agentPlanTitle}
                </div>
              ) : null}
              <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-muted-foreground">
                {typeof agentMeta?.tool_calls === "number" ? (
                  <span className="rounded-full border border-border/60 bg-background/40 px-2 py-0.5">
                    tools · {agentMeta.tool_calls}
                  </span>
                ) : null}
                {agentMeta?.memory_used ? (
                  <span className="rounded-full border border-border/60 bg-background/40 px-2 py-0.5">
                    memory used
                  </span>
                ) : null}
              </div>

              {agentSteps.length > 0 ? (
                <div className="mt-3 space-y-2">
                  {agentSteps
                    .filter((s) => s.type === "tool_call" || s.type === "tool_result")
                    .slice(-10)
                    .map((s) => (
                      <div key={s.id} className="flex items-start gap-2 text-[11px]">
                        <span className={cn("mt-0.5 inline-block h-1.5 w-1.5 rounded-full", s.type === "tool_result" ? "bg-green-500/70" : "bg-primary/60")} />
                        <span className="font-medium text-foreground/70">{s.name}</span>
                        <span className="text-muted-foreground/80">— {s.summary}</span>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="mt-2 text-[11px] text-muted-foreground/80">
                  — 
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cited Notes Panel — RAG references from user's knowledge base */}
      {citedNotes.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          data-testid="panel-cited-notes"
          className="mt-4 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3"
        >
          <button
            type="button"
            onClick={() => setCitedExpanded((v) => !v)}
            className="flex w-full items-center gap-2 text-left"
            data-testid="button-toggle-cited-notes"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="flex-1 text-[12px] font-semibold text-primary/80">
              {t("notesCitedTitle").replace("{n}", String(citedNotes.length))}
            </span>
            {citedExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-primary/60" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-primary/60" />
            )}
          </button>
          <AnimatePresence initial={false}>
            {citedExpanded && (
              <motion.div
                key="cited-list"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <p className="mt-1 mb-2 text-[10.5px] text-muted-foreground/80">
                  {t("notesCitedSubtitle")}
                </p>
                <ul className="space-y-1">
                  {citedNotes.map((n) => (
                    <li key={n.id}>
                      <Link
                        to={`/notes`}
                        className="group flex items-start gap-2 rounded-md px-2 py-1.5 text-[12px] hover-elevate active-elevate-2"
                        data-testid={`link-cited-note-${n.id}`}
                      >
                        <span className="mt-1 inline-block h-1 w-1 shrink-0 rounded-full bg-primary/50 group-hover:bg-primary" />
                        <span className="min-w-0 flex-1 truncate text-foreground/85 group-hover:text-foreground">
                          {n.title}
                        </span>
                        {n.tags.length > 0 && (
                          <span className="shrink-0 text-[10px] text-muted-foreground/70">
                            {n.tags.slice(0, 2).join(" · ")}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}

      {/* Follow-up chips — contextual next actions */}
      <AnimatePresence>
        {hasContent && !loading && onReply && chatThread.length === 0 && (
          <motion.div
            key="followup-chips"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ delay: 0.2, duration: 0.25 }}
            className="mt-4 border-t border-border/40 pt-3"
          >
            <div className="flex items-center gap-1.5 mb-2">
              <Zap className="h-3 w-3 text-primary" />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t("followUpLabel")}
              </span>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(FOLLOW_UP_MAP[scenario ?? ""] ?? FOLLOW_UP_DEFAULT).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onReply(t(key))}
                  className="shrink-0 rounded-full border border-primary/30 bg-primary/5 px-3 py-1.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/15 hover:border-primary/60"
                >
                  {t(key)}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Chat thread — conversational follow-up */}
      <AnimatePresence>
        {hasContent && !loading && onReply && (
          <motion.div
            key="chat-area"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ delay: 0.15, duration: 0.3 }}
            className="mt-5 border-t border-border/50 pt-4 space-y-3"
          >
            {/* Section header */}
            <div className="flex items-center gap-1.5">
              <MessageSquare className="h-3 w-3 text-primary" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t("replyLabel")}
              </span>
            </div>

            {/* Message bubbles */}
            {chatThread.length > 0 && (
              <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                {chatThread.map((msg, i) => {
                  if (msg.role === "ai" && msg.widget?.type === "quiz") {
                    return (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2 }}
                      >
                        <InlineChatQuiz
                          questions={msg.widget.questions}
                          context={msg.widget.context}
                          lang={msg.widget.lang}
                        />
                      </motion.div>
                    );
                  }
                  return (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2 }}
                      className={cn("flex gap-2", msg.role === "user" ? "flex-row-reverse" : "flex-row")}
                    >
                      {/* Avatar */}
                      <div className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold mt-0.5",
                        msg.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted border border-border/60 text-foreground"
                      )}>
                        {msg.role === "user" ? t("replyYou")[0] : "✦"}
                      </div>

                      {/* Bubble */}
                      <div className={cn(
                        "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed",
                        msg.role === "user"
                          ? "bg-primary text-primary-foreground rounded-tr-sm"
                          : "bg-muted/60 border border-border/50 text-foreground rounded-tl-sm"
                      )}>
                        {msg.role === "ai" ? (
                          msg.text
                            ? <MarkdownView
                                loading={chatLoading && i === chatThread.length - 1}
                                withInlineCitations={withInlineCitations}
                                CitationLink={(p) => <CitationLink {...p} />}
                              >
                                {msg.text}
                              </MarkdownView>
                            : <span className="flex items-center gap-1.5 text-muted-foreground text-[12px]">
                                <span className="inline-flex gap-0.5">
                                  {[0, 1, 2].map(j => (
                                    <span key={j} className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 animate-bounce"
                                      style={{ animationDelay: `${j * 0.15}s` }} />
                                  ))}
                                </span>
                                {t("replyThinking")}
                              </span>
                        ) : (
                          <span>{msg.text}</span>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}

            {/* Reply input */}
            <ReplyInput
              onSend={onReply!}
              disabled={chatLoading}
              placeholder={t("replyPlaceholder")}
              sendLabel={t("replySend")}
              sonnetQuota={chatSonnetQuota}
            />
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}

export interface SonnetQuota {
  remaining: number;
  limit: number;
  forceSonnet: boolean;
  onToggle: (v: boolean) => void;
  label: string;     // i18n label for the toggle
  leftLabel: string; // i18n remaining-count label, e.g. "12 left today"
  outLabel: string;  // i18n "no credits left" fallback
}

function ReplyInput({
  onSend, disabled, placeholder, sendLabel, sonnetQuota,
}: {
  onSend: (text: string) => void;
  disabled: boolean;
  placeholder: string;
  sendLabel: string;
  sonnetQuota?: SonnetQuota;
}) {
  const [value, setValue] = useState("");

  const handleSend = () => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setValue("");
  };

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-end gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 focus-within:border-primary/40 transition-colors">
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKey}
          disabled={disabled}
          placeholder={placeholder}
          data-testid="input-chat-reply"
          rows={1}
          className="flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/50 outline-none disabled:opacity-50 min-h-[24px] max-h-[120px] overflow-y-auto"
          style={{ height: "auto" }}
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = "auto";
            el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
          }}
        />
        <button
          onClick={handleSend}
          disabled={disabled || !value.trim()}
          data-testid="button-chat-send"
          aria-label={sendLabel}
          className={cn(
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-all duration-150",
            value.trim() && !disabled
              ? "bg-primary text-primary-foreground hover:opacity-90"
              : "bg-muted text-muted-foreground/40 cursor-not-allowed"
          )}
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
      {sonnetQuota && (
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => {
              if (sonnetQuota.remaining <= 0) return;
              sonnetQuota.onToggle(!sonnetQuota.forceSonnet);
            }}
            disabled={sonnetQuota.remaining <= 0}
            data-testid="button-toggle-sonnet"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
              sonnetQuota.forceSonnet
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border/60 text-muted-foreground hover:text-foreground",
              sonnetQuota.remaining <= 0 && "opacity-50 cursor-not-allowed"
            )}
          >
            <Sparkles className="h-3 w-3" />
            {sonnetQuota.label}
          </button>
          <span className="text-[10.5px] text-muted-foreground/70" data-testid="text-sonnet-remaining">
            {sonnetQuota.remaining > 0 ? sonnetQuota.leftLabel : sonnetQuota.outLabel}
          </span>
        </div>
      )}
    </div>
  );
}

function TranslatingPlaceholder({ label }: { label: string }) {
  return (
    <div className="space-y-2.5 pt-1">
      <div className="text-[11px] text-muted-foreground/80">{label}</div>
      {[88, 76, 92, 64].map((w, i) => (
        <div key={i} className="h-2.5 rounded bg-gradient-to-r from-muted via-muted-foreground/10 to-muted bg-[length:200%_100%] animate-shimmer"
          style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}
