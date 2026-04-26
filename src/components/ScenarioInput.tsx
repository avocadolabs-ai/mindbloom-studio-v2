import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowUp, Square, Youtube, Globe, Plus, Paperclip, X, Loader2, Sparkles, BookOpen, Link2, Camera, FileText, ImagePlus, type LucideIcon } from "lucide-react";
import { useApp, type Scenario } from "@/lib/store";
import { type Scenario as ApiScenario, compressImage, getUserId } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { type I18nKey } from "@/lib/i18n.constants";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "sonner";

interface ModeConfig {
  id: Scenario;
  icon: LucideIcon;
  accent: string;
  nameKey: I18nKey;
  descKey: I18nKey;
  placeholderKey: I18nKey;
  guideKey: I18nKey;
  quickPromptKeys: I18nKey[];
  proOnly?: boolean;
}

const MODES: ModeConfig[] = [
  {
    id: "smart_auto",
    icon: Sparkles,
    accent: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
    nameKey: "scenarioSmartAuto",
    descKey: "scenarioSmartAutoDesc",
    placeholderKey: "inputPlaceholderSmartAuto",
    guideKey: "scenarioSmartAutoGuide",
    quickPromptKeys: [
      "quickPromptSmartAuto1",
      "quickPromptSmartAuto2",
      "quickPromptSmartAuto3",
      "quickPromptSmartAuto4",
      "quickPromptSmartAuto5",
      "quickPromptSmartAuto6",
      "quickPromptSmartAuto7",
      "quickPromptSmartAuto8",
      "quickPromptSmartAuto9",
      "quickPromptSmartAuto10",
      "quickPromptSmartAuto11",
    ],
  },
  {
    id: "deep_learn",
    icon: BookOpen,
    accent: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
    nameKey: "scenarioDeepLearn",
    descKey: "scenarioDeepLearnDesc",
    placeholderKey: "inputPlaceholderDeepLearn",
    guideKey: "scenarioDeepLearnGuide",
    quickPromptKeys: ["quickPromptDeepLearn1", "quickPromptDeepLearn2", "quickPromptDeepLearn3"],
  },
  {
    id: "url",
    icon: Link2,
    accent: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
    nameKey: "scenarioUrl",
    descKey: "scenarioUrlDesc",
    placeholderKey: "inputPlaceholderUrl",
    guideKey: "scenarioUrlGuide",
    quickPromptKeys: ["quickPromptUrl1", "quickPromptUrl2", "quickPromptUrl3"],
  },
  {
    id: "photo",
    icon: Camera,
    accent: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
    nameKey: "scenarioPhoto",
    descKey: "scenarioPhotoDesc",
    placeholderKey: "inputPlaceholderPhoto",
    guideKey: "scenarioPhotoGuide",
    quickPromptKeys: ["quickPromptPhoto1", "quickPromptPhoto2", "quickPromptPhoto3"],
  },
  {
    id: "exam",
    icon: FileText,
    accent: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    nameKey: "scenarioExam",
    descKey: "scenarioExamDesc",
    placeholderKey: "inputPlaceholderExam",
    guideKey: "scenarioExamGuide",
    quickPromptKeys: ["quickPromptExam1", "quickPromptExam2", "quickPromptExam3"],
  },
];

// Smart Auto router — pure rules, no LLM.
// Spec priority:
//   1) 附件         → deep_learn (Photo wired by Attach File task #21)
//   2) URL          → url
//   3) 图片意图     → photo  (textual image intent only; image-URLs were
//                              already caught by step 2 per spec order)
//   4) 考试关键词   → exam
//   5) else         → deep_learn
const EXAM_KEYWORDS = /考试|考考|测试|出题|做题|quiz|mock\s*exam|exam|test\s*me|帮我考|来考我|练习题|试题|hsk|toefl|ielts|gre|gmat|toeic/i;
const URL_ANY = /(?:https?:\/\/[^\s]+|(?:www\.|youtu\.be\/|youtube\.com\/)[^\s]+)/i;
const IMAGE_INTENT = /(图片|这张图|图中|拍照|照片|截图|看图|识图|看一下这张|帮我看这张|image|photo|picture|screenshot|see this image|read this image|ocr)/i;
function routeSmartAuto(text: string, hasAttachedFile: boolean): ApiScenario {
  if (hasAttachedFile) return "deep_learn";
  const t = text.trim();
  if (URL_ANY.test(t)) return "url";
  if (IMAGE_INTENT.test(t)) return "photo";
  if (EXAM_KEYWORDS.test(t)) return "exam";
  return "deep_learn";
}

type UrlChipType = "youtube" | "web" | null;

function detectUrlType(text: string): UrlChipType {
  const t = text.trim();
  if (/youtube\.com\/watch|youtu\.be\//i.test(t)) return "youtube";
  if (/^https?:\/\//i.test(t)) return "web";
  return null;
}

function detectIntent(text: string): Scenario | null {
  const lower = text.toLowerCase();
  if (
    /考试|考考|测试|出题|做题|quiz|mock exam|mock|练习题|试题|exam|test me|帮我考|来考我/.test(lower)
  )
    return "exam";
  if (
    /深度学|帮我学|flashcard|概念|解释一下|帮我理解|复习|notes|breakdown|explain|summarize|概要|整理知识/.test(lower)
  )
    return "deep_learn";
  return null;
}

const FREE_INTENT_LIMIT = 5;

function getIntentUsage(): number {
  try {
    const today = new Date().toDateString();
    if (localStorage.getItem("mb_intent_date") !== today) {
      localStorage.setItem("mb_intent_date", today);
      localStorage.setItem("mb_intent_count", "0");
      return 0;
    }
    return parseInt(localStorage.getItem("mb_intent_count") ?? "0", 10);
  } catch {
    return 0;
  }
}

function incrementIntentUsage() {
  try {
    const count = getIntentUsage();
    localStorage.setItem("mb_intent_count", String(count + 1));
  } catch {
    // ignore
  }
}

const URL_CHIP_CONFIG: Record<
  NonNullable<UrlChipType>,
  { icon: typeof Youtube; labelKey: I18nKey; color: string }
> = {
  youtube: {
    icon: Youtube,
    labelKey: "urlChipYoutube",
    color: "text-red-500 bg-red-500/10 border-red-500/20",
  },
  web: {
    icon: Globe,
    labelKey: "urlChipWeb",
    color: "text-emerald-500 bg-emerald-500/10 border-emerald-500/20",
  },
};

interface Props {
  onGenerate: (
    text: string,
    scenario: ApiScenario,
    images?: File[],
    attachmentId?: string | null,
  ) => void;
  onCancel?: () => void;
  loading?: boolean;
  onFirstInteract?: () => void;
  pendingFill?: string;
  onPendingFillConsumed?: () => void;
}

const MAX_PHOTO_IMAGES = 5;
const MAX_PHOTO_INPUT_BYTES = 15 * 1024 * 1024; // pre-compression cap per file

interface PhotoAttachment {
  id: string;
  file: File;
  previewUrl: string;
}

export function ScenarioInput({ onGenerate, onCancel, loading, onFirstInteract, pendingFill, onPendingFillConsumed }: Props) {
  const { scenario, setScenario, isPro, openProLock } = useApp();
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [urlChip, setUrlChip] = useState<UrlChipType>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modeChosen, setModeChosen] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [attachedFile, setAttachedFile] = useState<string | null>(null);
  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [smartRouted, setSmartRouted] = useState<ApiScenario | null>(null);
  const [photoImages, setPhotoImages] = useState<PhotoAttachment[]>([]);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const lastIntentRef = useRef<Scenario | null>(null);
  const firstInteractFiredRef = useRef(false);

  // Revoke object URLs when component unmounts or images change.
  useEffect(() => {
    return () => {
      photoImages.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear photo attachments if user leaves photo mode.
  useEffect(() => {
    if (scenario !== "photo" && photoImages.length > 0) {
      photoImages.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setPhotoImages([]);
    }
  }, [scenario]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeMode = MODES.find((m) => m.id === scenario) ?? MODES[0];
  const [guideDismissed, setGuideDismissed] = useState(false);
  const showGuide = !value.trim() && !attachedFile && !urlChip && !guideDismissed;
  const emptySuggestionKeys: I18nKey[] = ["quickPromptDeepLearn2", "quickPromptUrl1", "followUpDeepLearn1"];

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 240) + "px";
  }, [value]);

  useEffect(() => {
    if (!pendingFill) return;
    setValue(pendingFill);
    onPendingFillConsumed?.();
    handleSubmit(pendingFill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFill]);

  const handleInputFocus = () => {
    if (!firstInteractFiredRef.current && onFirstInteract) {
      firstInteractFiredRef.current = true;
      onFirstInteract();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newVal = e.target.value;
    setValue(newVal);

    if (newVal.length > 0 && !firstInteractFiredRef.current && onFirstInteract) {
      firstInteractFiredRef.current = true;
      onFirstInteract();
    }

    const detected = detectUrlType(newVal);
    setUrlChip(detected);
    if (detected && scenario !== "url") {
      // Silent top-level routing — no toast. Mode label is shown on the result.
      setScenario("url");
      setModeChosen(true);
      lastIntentRef.current = null;
      return;
    }
    if (!detected && scenario === "url" && urlChip) {
      setUrlChip(null);
    }

    if (!detected && scenario !== "smart_auto") {
      const intent = detectIntent(newVal);
      if (intent && intent !== scenario && intent !== lastIntentRef.current) {
        lastIntentRef.current = intent;
        const usage = getIntentUsage();
        if (!isPro && usage >= FREE_INTENT_LIMIT) {
          // Silent quota — limit reached but don't interrupt the user.
          return;
        }
        // Silent top-level routing — no toast. Mode label is shown on the result.
        setScenario(intent);
        setModeChosen(true);
        incrementIntentUsage();
      }
    }
  };

  const handleSubmit = (valueOverride?: string) => {
    const submitValue = typeof valueOverride === 'string' ? valueOverride : value;
    if (loading || photoProcessing) return;
    // Photo mode with captured images still goes through the vision endpoint.
    // When an attachment is present but no photo images, fall through to the
    // text path so the parsed file reaches the LLM.
    if (scenario === "photo" && photoImages.length > 0) {
      setSmartRouted(null);
      const files = photoImages.map((p) => p.file);
      onGenerate(submitValue.trim(), "photo", files, attachmentId);
      // Clear local image previews after dispatch — Index.tsx now owns them.
      photoImages.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setPhotoImages([]);
      setValue("");
      return;
    }
    if (scenario === "photo" && !attachmentId) {
      toast.info(t("photoNeedsImage"));
      return;
    }
    if (!submitValue.trim() && !attachmentId) return;
    let resolved: ApiScenario = scenario;
    if (scenario === "smart_auto") {
      resolved = routeSmartAuto(submitValue, !!attachedFile);
      setSmartRouted(resolved);
    } else {
      setSmartRouted(null);
    }
    // Cross-mode: Exam mode is handled inline (no backend /api/process call)
    // and Photo without images can't use the vision path. In both cases,
    // if the user has attached a file they want AI to read, reroute to
    // deep_learn so the attachment is actually sent to the LLM.
    if (attachmentId && (resolved === "exam" || resolved === "photo")) {
      resolved = "deep_learn";
      setSmartRouted("deep_learn");
    }
    const promptText = submitValue.trim() || (attachedFile ? `[attachment: ${attachedFile}]` : "");
    onGenerate(promptText, resolved, undefined, attachmentId);
  };

  const handlePhotoPick = () => {
    if (photoImages.length >= MAX_PHOTO_IMAGES) {
      toast.info(t("photoMaxReached").replace("{n}", String(MAX_PHOTO_IMAGES)));
      return;
    }
    photoInputRef.current?.click();
  };

  const handlePhotoFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    await ingestPhotoFiles(files);
  };

  const removePhoto = (id: string) => {
    setPhotoImages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  // ─── Drag & drop for Photo mode ────────────────────────────────────────
  const [photoDragOver, setPhotoDragOver] = useState(false);

  const ingestPhotoFiles = async (rawFiles: File[]) => {
    const remaining = MAX_PHOTO_IMAGES - photoImages.length;
    if (remaining <= 0) {
      toast.info(t("photoMaxReached").replace("{n}", String(MAX_PHOTO_IMAGES)));
      return;
    }
    const slice = rawFiles.slice(0, remaining);
    if (rawFiles.length > remaining) {
      toast.info(t("photoMaxReached").replace("{n}", String(MAX_PHOTO_IMAGES)));
    }
    setPhotoProcessing(true);
    const added: PhotoAttachment[] = [];
    for (const file of slice) {
      if (!file.type.startsWith("image/")) {
        toast.error(t("photoUnsupportedType"));
        continue;
      }
      if (file.size > MAX_PHOTO_INPUT_BYTES) {
        toast.error(t("photoTooLarge"));
        continue;
      }
      try {
        const compressed = await compressImage(file);
        const blobFile = compressed instanceof File
          ? compressed
          : new File([compressed], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file: blobFile,
          previewUrl: URL.createObjectURL(blobFile),
        });
      } catch {
        toast.error(t("photoCompressFailed"));
      }
    }
    setPhotoImages((prev) => [...prev, ...added]);
    setPhotoProcessing(false);
  };

  const handlePhotoDragOver = (e: React.DragEvent) => {
    if (scenario !== "photo") return;
    if (!Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!photoDragOver) setPhotoDragOver(true);
  };

  const handlePhotoDragLeave = (e: React.DragEvent) => {
    if (scenario !== "photo") return;
    // Only clear when leaving the outer wrapper (not a child).
    if (e.currentTarget === e.target) setPhotoDragOver(false);
  };

  const handlePhotoDrop = (e: React.DragEvent) => {
    if (scenario !== "photo") return;
    e.preventDefault();
    e.stopPropagation();
    setPhotoDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    void ingestPhotoFiles(files);
  };

  const dismissSmartRouted = () => setSmartRouted(null);

  const switchFromSmartRouted = () => {
    if (smartRouted) {
      setScenario(smartRouted);
      setModeChosen(true);
    }
    setSmartRouted(null);
    setMenuOpen(true);
  };

  const routedMode = smartRouted ? MODES.find((m) => m.id === smartRouted) ?? null : null;

  const applyPrompt = (prompt: string) => {
    setValue(prompt);
    taRef.current?.focus();
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleModeSelect = (mode: ModeConfig) => {
    setMenuOpen(false);
    if (mode.proOnly && !isPro) {
      openProLock("proMode");
      return;
    }
    if (mode.proOnly && isPro) {
      toast.info("Photo analysis coming soon — stay tuned!");
      return;
    }
    lastIntentRef.current = mode.id;
    setScenario(mode.id);
    setModeChosen(true);
    taRef.current?.focus();
  };

  const handleUploadClick = () => {
    setMenuOpen(false);
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    // Upper-bound guard matching Pro Plus (50 MB). Backend enforces the
    // exact per-tier limit and returns a tier-aware 413 otherwise.
    const CLIENT_MAX_MB = 50;
    if (file.size > CLIENT_MAX_MB * 1024 * 1024) {
      const actualMb = (file.size / (1024 * 1024)).toFixed(1);
      toast.error(
        t("attachFileTooLarge")
          .replace("{mb}", actualMb)
          .replace("{limit}", String(CLIENT_MAX_MB))
      );
      return;
    }

    setUploading(true);
    toast.loading(t("uploadProcessing"), { id: "upload" });

    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
        headers: { "X-MindBloom-User-Id": getUserId() || "anon-unknown" },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const detail: string = typeof err?.detail === "string" ? err.detail : "";

        // Attach-specific error codes — show tier-aware localized toast.
        if (detail.startsWith("attach_limit_reached")) {
          toast.error(t("attachFileQuotaExhausted"), { id: "upload" });
          if (!isPro) openProLock("attach");
          return;
        }
        if (detail.startsWith("attach_too_large:")) {
          const [, rest] = detail.split(":");
          const [mb, limit] = (rest || "").split("/");
          toast.error(
            t("attachFileTooLarge")
              .replace("{mb}", mb || "?")
              .replace("{limit}", limit || "?"),
            { id: "upload" }
          );
          return;
        }
        if (detail.startsWith("attach_too_many_pages:")) {
          const [, rest] = detail.split(":");
          const [pages, limit] = (rest || "").split("/");
          toast.error(
            t("attachFileTooManyPages")
              .replace("{pages}", pages || "?")
              .replace("{limit}", limit || "?"),
            { id: "upload" }
          );
          if (!isPro) openProLock("attach");
          return;
        }
        if (detail.startsWith("attach_unsupported_type:")) {
          const ext = detail.split(":")[1] || "";
          toast.error(t("attachFileUnsupportedType").replace("{ext}", ext), { id: "upload" });
          return;
        }
        if (detail.startsWith("attach_parse_failed")) {
          toast.error(t("attachFileParseFailed"), { id: "upload" });
          return;
        }
        throw new Error(detail || "Upload failed");
      }
      const data = await res.json();
      const text = (data.text || "").trim();
      if (!text) throw new Error("No text extracted");

      // Persist the server-side attachment reference so follow-up turns
      // (generate + chat) can re-inject the parsed file from cache instead
      // of dumping the full text into the textarea.
      setAttachedFile(file.name);
      setAttachmentId(typeof data.attachment_id === "string" ? data.attachment_id : null);
      // Leave the textarea for the user's question. Drop a short preview
      // line only if the field is empty, so they know what's attached.
      if (!value.trim()) {
        setValue("");
      }
      toast.success(t("uploadDone"), { id: "upload" });
      taRef.current?.focus();
    } catch (err) {
      toast.error(t("uploadError") + `: ${(err as Error).message}`, { id: "upload" });
    } finally {
      setUploading(false);
    }
  };

  const clearAttached = () => {
    setAttachedFile(null);
    setAttachmentId(null);
    setValue("");
    taRef.current?.focus();
  };

  const chipConfig = urlChip ? URL_CHIP_CONFIG[urlChip] : null;

  return (
    <div
      className="relative w-full"
      onDragOver={handlePhotoDragOver}
      onDragLeave={handlePhotoDragLeave}
      onDrop={handlePhotoDrop}
    >
      <div className="absolute -inset-px rounded-2xl bg-gradient-primary opacity-0 blur-xl transition-opacity duration-500 focus-within:opacity-20" />

      {/* Drag-and-drop overlay (Photo mode only) */}
      <AnimatePresence>
        {scenario === "photo" && photoDragOver && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-rose-400 bg-rose-500/10 backdrop-blur-[2px]"
            data-testid="photo-drop-overlay"
          >
            <div className="flex items-center gap-2 rounded-full bg-background/95 px-4 py-2 text-sm font-medium text-rose-600 shadow-lg dark:text-rose-300">
              <ImagePlus className="h-4 w-4" />
              <span>{t("photoAddImage")}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="group relative rounded-2xl border border-border bg-surface-elevated shadow-soft transition-all duration-300 focus-within:border-primary/40 focus-within:shadow-glow">
        {/* Textarea */}
        <div className="px-3 pt-3 pb-2 sm:px-4 sm:pt-4">
          <textarea
            ref={taRef}
            value={value}
            onChange={handleChange}
            onKeyDown={handleKey}
            onFocus={handleInputFocus}
            rows={3}
            placeholder={t(activeMode.placeholderKey)}
            data-testid="input-source"
            className="scroll-thin w-full resize-none bg-transparent text-[14px] leading-relaxed text-foreground placeholder:text-muted-foreground/60 focus:outline-none sm:text-[15px]"
          />
        </div>

        <AnimatePresence>
          {showGuide && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="px-3 pb-2.5 sm:px-4 sm:pb-3"
            >
              <div className="relative rounded-2xl border border-border/60 bg-muted/30 p-3 sm:p-4">
                <button
                  type="button"
                  onClick={() => setGuideDismissed(true)}
                  data-testid="button-dismiss-guide"
                  className="absolute right-2 top-2 rounded-full p-0.5 text-muted-foreground/50 transition-colors hover:bg-muted hover:text-muted-foreground"
                  aria-label="Close"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <p className="text-[10px] leading-relaxed text-muted-foreground sm:text-[11px]">{t("inputHint")}</p>
                <div className="mt-2.5 grid gap-2 sm:mt-3 sm:grid-cols-3">
                  {emptySuggestionKeys.map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyPrompt(t(key))}
                      data-testid={`empty-suggestion-${key}`}
                      className="group rounded-xl border border-border/60 bg-background/60 p-3 text-left shadow-soft transition-colors hover:border-primary/40 hover:bg-background"
                    >
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-foreground sm:text-[12px]">
                            {t(key)}
                          </div>
                          <div className="mt-0.5 text-[10px] leading-snug text-muted-foreground/80">
                            {t("tapToFill")}
                          </div>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* URL detection chip */}
        <AnimatePresence>
          {chipConfig && urlChip && (
            <motion.div
              key="url-chip"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden px-4 pb-2"
            >
              <div
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
                  chipConfig.color
                )}
              >
                <chipConfig.icon className="h-3 w-3" />
                <span>{t(chipConfig.labelKey)}</span>
                <span className="opacity-50">·</span>
                <span className="opacity-70">{t("urlChipReady")}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Smart Auto routed feedback chip */}
        <AnimatePresence>
          {routedMode && (
            <motion.div
              key="smart-routed-chip"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden px-4 pb-2"
            >
              <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/25 bg-violet-500/8 px-2.5 py-1 text-[11px] text-violet-700 dark:text-violet-300">
                <Sparkles className="h-3 w-3" />
                <span>
                  {t("smartAutoRoutedTo").replace("{mode}", t(routedMode.nameKey))}
                </span>
                <button
                  type="button"
                  onClick={switchFromSmartRouted}
                  className="ml-1 underline underline-offset-2 hover:text-violet-900 dark:hover:text-violet-100"
                  data-testid="button-smart-change-mode"
                >
                  {t("smartAutoChangeMode")}
                </button>
                <button
                  type="button"
                  onClick={dismissSmartRouted}
                  className="text-violet-500/70 hover:text-violet-700"
                  aria-label="Dismiss"
                  data-testid="button-smart-routed-dismiss"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Photo image previews */}
        <AnimatePresence>
          {scenario === "photo" && photoImages.length > 0 && (
            <motion.div
              key="photo-previews"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden px-3 pb-2 sm:px-4"
            >
              <div className="flex flex-wrap gap-2" data-testid="photo-previews">
                {photoImages.map((p) => (
                  <div
                    key={p.id}
                    className="group relative h-16 w-16 overflow-hidden rounded-lg border border-border/60 bg-muted/30 shadow-soft"
                    data-testid={`photo-thumb-${p.id}`}
                  >
                    <img
                      src={p.previewUrl}
                      alt={p.file.name}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removePhoto(p.id)}
                      aria-label="Remove image"
                      data-testid={`button-remove-photo-${p.id}`}
                      className="absolute right-0.5 top-0.5 rounded-full bg-background/90 p-0.5 text-foreground shadow-soft opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {photoProcessing && (
                  <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-dashed border-border/60 bg-muted/20 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Attached file chip */}
        <AnimatePresence>
          {attachedFile && (
            <motion.div
              key="file-chip"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="overflow-hidden px-4 pb-2"
            >
              <div className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-[11px] font-medium text-violet-500">
                <Paperclip className="h-3 w-3" />
                <span className="max-w-[200px] truncate">{attachedFile}</span>
                <button
                  onClick={clearAttached}
                  className="ml-0.5 rounded-full hover:text-violet-700"
                  data-testid="button-clear-attachment"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Bottom toolbar */}
        <div className="flex items-center gap-2 border-t border-border/40 px-3 py-2">
          {/* "+" menu + active mode chip */}
          <div className="flex items-center gap-1.5" data-testid="mode-capsules">
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <button
                  data-testid="button-mode-menu"
                  title="Switch mode or attach file"
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-full border transition-all duration-200",
                    menuOpen
                      ? "border-primary/50 bg-primary/10 text-primary"
                      : "border-border/50 text-muted-foreground hover:border-border hover:text-foreground"
                  )}
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                </button>
              </PopoverTrigger>

              <PopoverContent
                side="top"
                align="start"
                sideOffset={8}
                className="w-56 rounded-xl border border-border/60 bg-surface-elevated p-1.5 shadow-soft"
              >
                <div className="mb-1 px-2 py-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                    Modes
                  </p>
                </div>
                {MODES.map((mode) => {
                  const active = scenario === mode.id;
                  const Icon = mode.icon;
                  return (
                    <button
                      key={mode.id}
                      onClick={() => handleModeSelect(mode)}
                      data-testid={`button-mode-${mode.id}`}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                        active
                          ? "bg-primary/10 text-primary"
                          : "text-foreground hover:bg-muted/60"
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors",
                          active
                            ? "bg-primary text-primary-foreground"
                            : mode.accent
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12px] font-semibold">{t(mode.nameKey)}</span>
                          {mode.proOnly && (
                            <span className="rounded-full bg-primary/15 px-1 py-px text-[8px] font-bold text-primary">
                              PRO
                            </span>
                          )}
                        </div>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {t(mode.descKey)}
                        </span>
                      </div>
                      {active && (
                        <div className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                      )}
                    </button>
                  );
                })}

                <div className="my-1 border-t border-border/40" />

                {/* Upload file — enabled in all modes (Task #21). */}
                <button
                  type="button"
                  onClick={handleUploadClick}
                  disabled={uploading}
                  data-testid="button-attach-file"
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                    uploading
                      ? "cursor-wait opacity-60"
                      : "text-foreground hover:bg-muted/60"
                  )}
                >
                  <Paperclip className="h-4 w-4 shrink-0 text-violet-500" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12px] font-semibold">{t("attachFile")}</span>
                    </div>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {t("attachFileDesc")}
                    </span>
                  </div>
                </button>
              </PopoverContent>
            </Popover>

            {/* Photo picker — only shown in photo mode */}
            {scenario === "photo" && (
              <button
                type="button"
                onClick={handlePhotoPick}
                disabled={photoProcessing || photoImages.length >= MAX_PHOTO_IMAGES}
                title={t("photoAddImage")}
                data-testid="button-photo-pick"
                className={cn(
                  "flex h-7 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors",
                  photoImages.length >= MAX_PHOTO_IMAGES
                    ? "cursor-not-allowed border-border/40 text-muted-foreground/50"
                    : "border-rose-500/30 bg-rose-500/8 text-rose-600 hover:bg-rose-500/15 dark:text-rose-300"
                )}
              >
                <ImagePlus className="h-3 w-3" strokeWidth={2} />
                <span>{t("photoAddImage")}</span>
                {photoImages.length > 0 && (
                  <span className="ml-0.5 rounded-full bg-rose-500/20 px-1 text-[9px] font-bold">
                    {photoImages.length}/{MAX_PHOTO_IMAGES}
                  </span>
                )}
              </button>
            )}

            {/* Mode indicator — "Select Mode" prompt OR active mode chip */}
            {modeChosen ? (
              <button
                onClick={() => setMenuOpen(true)}
                data-testid="button-active-mode"
                className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-primary transition-colors hover:bg-primary/15"
              >
                <activeMode.icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span className="text-[11px] font-semibold">{t(activeMode.nameKey)}</span>
              </button>
            ) : (
              <button
                onClick={() => setMenuOpen(true)}
                data-testid="button-select-mode"
                className="flex items-center gap-1 text-[11px] text-muted-foreground/60 transition-colors hover:text-muted-foreground"
              >
                <span>{t("selectMode")}</span>
              </button>
            )}
          </div>

          <div className="flex-1" />

          {/* Upload spinner indicator */}
          <AnimatePresence>
            {uploading && (
              <motion.div
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="flex items-center gap-1 text-[11px] text-muted-foreground"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{t("uploadProcessing")}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Submit button */}
          <Button
            onClick={loading ? onCancel : () => handleSubmit()}
            disabled={loading ? false : (!value.trim() || uploading)}
            size="icon"
            data-testid={loading ? "button-stop" : "button-generate"}
            className={cn(
              "h-8 w-8 shrink-0 rounded-xl text-primary-foreground shadow-soft transition-all disabled:opacity-40 disabled:shadow-none",
              loading
                ? "bg-foreground/80 hover:bg-foreground"
                : "bg-gradient-primary hover:opacity-90 hover:shadow-glow"
            )}
          >
            <AnimatePresence mode="wait">
              {loading ? (
                <motion.span
                  key="stop"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                >
                  <Square className="h-3 w-3 fill-current" />
                </motion.span>
              ) : (
                <motion.span
                  key="send"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                >
                  <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                </motion.span>
              )}
            </AnimatePresence>
          </Button>
        </div>
      </div>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.pdf,.txt,.md,.markdown,.jpg,.jpeg,.png,.gif,.webp"
        onChange={handleFileChange}
        className="hidden"
        data-testid="input-file-upload"
      />

      {/* Hidden photo (vision) input — multiple */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        onChange={handlePhotoFiles}
        className="hidden"
        data-testid="input-photo-upload"
      />
    </div>
  );
}
