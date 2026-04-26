import { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, XCircle, BookOpen, ArrowLeft, Trophy, ChevronDown, Calendar, Download, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppSidebar } from "@/components/AppSidebar";
import { AnkiExportDialog } from "@/components/AnkiExportDialog";
import { useI18n } from "@/lib/i18n";
import { fetchReviewDue, submitReviewResult, fetchReviewSchedule, fetchUsage, type NoteDetail, type UsageInfo } from "@/lib/api";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ReviewResult {
  noteId: string;
  remembered: boolean;
}

function parseNoteContent(content: string): { question: string; modelAnswer: string } {
  const qMatch = content.match(/\*\*题目\*\*\n\n([\s\S]*?)(?:\n\n\*\*|$)/);
  const aMatch = content.match(/\*\*参考答案\*\*\n\n([\s\S]*?)(?:\n\n\*\*|$)/);
  return {
    question: qMatch?.[1]?.trim() ?? content.slice(0, 300),
    modelAnswer: aMatch?.[1]?.trim() ?? "",
  };
}

export default function ReviewPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [ankiOpen, setAnkiOpen] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["/api/review/due"],
    queryFn: fetchReviewDue,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: 2,
  });

  const { data: usage } = useQuery<UsageInfo>({
    queryKey: ["/api/usage"],
    queryFn: fetchUsage,
    staleTime: 30_000,
  });
  const isProPlus = usage?.tier === "proplus";

  // Snapshot the due notes once when data arrives — drives the entire session.
  // This prevents index drift when query invalidation shrinks the live notes array.
  const [queue, setQueue] = useState<NoteDetail[]>([]);
  const [queueReady, setQueueReady] = useState(false);
  const snapshotTaken = useRef(false);

  useEffect(() => {
    if (!isLoading && data && !snapshotTaken.current) {
      snapshotTaken.current = true;
      setQueue(data.notes ?? []);
      setQueueReady(true);
    }
  }, [isLoading, data]);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [results, setResults] = useState<ReviewResult[]>([]);
  const [sessionDone, setSessionDone] = useState(false);

  const total = queue.length;

  const resultMutation = useMutation({
    mutationFn: ({ noteId, outcome }: { noteId: string; outcome: "remembered" | "forgot" }) =>
      submitReviewResult(noteId, outcome),
  });

  const handleResult = async (remembered: boolean) => {
    const note = queue[currentIdx];
    if (!note) return;
    const outcome: "remembered" | "forgot" = remembered ? "remembered" : "forgot";
    try {
      await resultMutation.mutateAsync({ noteId: note.id, outcome });
      setResults((prev) => [...prev, { noteId: note.id, remembered }]);

      const isLast = currentIdx + 1 >= total;
      if (isLast) {
        setSessionDone(true);
        // Invalidate only at session end so banner count updates after review
        void queryClient.invalidateQueries({ queryKey: ["/api/review/due"] });
      } else {
        setCurrentIdx((i) => i + 1);
        setRevealed(false);
      }
    } catch {
      toast.error(t("reviewSubmitError"));
    }
  };

  if (isError) {
    return (
      <div className="flex min-h-screen w-full bg-background">
        <AppSidebar />
        <main className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <p className="text-sm text-muted-foreground">{t("reviewLoadError")}</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {t("reviewRetry")}
          </Button>
        </main>
      </div>
    );
  }

  if (isLoading || !queueReady) {
    return (
      <div className="flex min-h-screen w-full bg-background">
        <AppSidebar />
        <main className="flex flex-1 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </main>
      </div>
    );
  }

  const rememberedCount = results.filter((r) => r.remembered).length;

  const dailyDueCount = data?.count ?? 0;
  const dailyCompletedCount = data?.completed_today ?? 0;
  const totalDailyDue = dailyDueCount + dailyCompletedCount;
  const dailyProgressPct = totalDailyDue > 0 ? Math.round((dailyCompletedCount / totalDailyDue) * 100) : 0;

  return (
    <div className="flex min-h-screen w-full bg-background">
      <AppSidebar />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 py-8 md:py-12">
          {/* Daily Progress Bar */}
          <div className="mb-8 bento-card p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("statsReviewProgress" as any)}
              </span>
              <span className="text-xs font-medium text-primary">{dailyCompletedCount} / {totalDailyDue}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${dailyProgressPct}%` }}
                className="h-full bg-primary"
              />
            </div>
            <div className="mt-2 text-[10px] text-muted-foreground">
              {t("statsReviewProgress" as any)} {dailyCompletedCount} {t("statsCompleted" as any)}，{t("statsCompletionRate" as any)} {dailyProgressPct}%
            </div>
          </div>

          <div className="mb-6 flex items-center gap-3">
            <Link to="/" data-testid="link-review-back">
              <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
                <ArrowLeft className="h-3.5 w-3.5" />
                {t("back")}
              </Button>
            </Link>
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              <span className="font-semibold text-foreground">{t("reviewTitle")}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              className={cn("ml-auto gap-1.5", !isProPlus && "opacity-60 cursor-not-allowed")}
              onClick={() => {
                if (!isProPlus) {
                  toast.info(t("ankiExportProPlusOnly"));
                  return;
                }
                setAnkiOpen(true);
              }}
              aria-disabled={!isProPlus}
              title={isProPlus ? t("ankiExportTitle") : t("ankiExportProPlusOnly")}
              data-testid="button-anki-export-review"
            >
              {isProPlus ? (
                <Download className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {t("ankiExportBtn")}
            </Button>
          </div>

          {total === 0 ? (
            <>
              <EmptyState />
              <UpcomingSchedule />
            </>
          ) : sessionDone ? (
            <>
              <DoneState total={total} remembered={rememberedCount} />
              <UpcomingSchedule />
            </>
          ) : (
            <ReviewingState
              note={queue[currentIdx]}
              currentIdx={currentIdx}
              total={total}
              revealed={revealed}
              onReveal={() => setRevealed(true)}
              onResult={handleResult}
              isPending={resultMutation.isPending}
            />
          )}
        </div>
      </main>
      <AnkiExportDialog
        open={ankiOpen}
        onClose={() => setAnkiOpen(false)}
        tags={[]}
        isProPlus={isProPlus}
        source="exam_mistake"
      />
    </div>
  );
}

function EmptyState() {
  const { t } = useI18n();
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center justify-center gap-4 py-24 text-center"
      data-testid="review-empty-state"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10">
        <Trophy className="h-8 w-8 text-primary/60" />
      </div>
      <div>
        <p className="text-lg font-semibold text-foreground">{t("reviewNoDue")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t("reviewNoDueHint")}</p>
      </div>
      <Link to="/exam" data-testid="link-go-to-exam">
        <Button variant="outline" size="sm" className="gap-1.5 mt-2">
          {t("examTitle")} →
        </Button>
      </Link>
    </motion.div>
  );
}

function UpcomingSchedule() {
  const { t, lang } = useI18n();
  const { data, isLoading } = useQuery({
    queryKey: ["/api/review/schedule", { days: 14 }],
    queryFn: () => fetchReviewSchedule(14),
    staleTime: 60_000,
  });

  if (isLoading) return null;
  const items = data?.items ?? [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.2 }}
      className="mt-10 rounded-2xl border border-border/60 bg-surface-elevated/40 p-5"
      data-testid="review-upcoming-section"
    >
      <div className="mb-3 flex items-center gap-2">
        <Calendar className="h-4 w-4 text-primary/70" />
        <h3 className="text-sm font-semibold text-foreground">{t("reviewUpcomingTitle")}</h3>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground py-2" data-testid="review-upcoming-empty">
          {t("reviewUpcomingEmpty")}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.slice(0, 8).map((item) => (
            <li
              key={item.note.id}
              data-testid={`review-upcoming-item-${item.note.id}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-border/40 bg-background/40 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-foreground truncate">{item.note.title}</p>
                <p className="text-[10px] text-muted-foreground truncate">{item.note.preview}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[11px] font-semibold text-primary/80">
                  {t("reviewUpcomingDays").replace("{n}", String(item.days_from_now))}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {(() => {
                    try {
                      return new Date(item.date_ms).toLocaleDateString(lang, {
                        month: "short",
                        day: "numeric",
                      });
                    } catch {
                      return new Date(item.date_ms).toISOString().slice(0, 10);
                    }
                  })()}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </motion.div>
  );
}

function DoneState({ total, remembered }: { total: number; remembered: number }) {
  const { t } = useI18n();
  const pct = total > 0 ? Math.round((remembered / total) * 100) : 0;
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="flex flex-col items-center gap-6 py-16 text-center"
      data-testid="review-done-state"
    >
      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-green-500/15">
        <Trophy className="h-10 w-10 text-green-500" />
      </div>
      <div>
        <h2 className="text-2xl font-bold text-foreground">{t("reviewDone")}</h2>
        <p className="mt-2 text-muted-foreground">
          {t("reviewDoneStats")
            .replace("{remembered}", String(remembered))
            .replace("{total}", String(total))}
        </p>
      </div>

      <div className="w-full max-w-xs rounded-2xl border border-border/60 bg-surface-elevated/60 p-6">
        <div className="mb-3 flex justify-between text-sm text-muted-foreground">
          <span>{t("reviewRemembered")}</span>
          <span className="font-semibold text-green-600 dark:text-green-400">{remembered}/{total}</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
          <motion.div
            className="h-full rounded-full bg-green-500"
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.8, ease: "easeOut" }}
          />
        </div>
        <p className="mt-2 text-right text-xs text-muted-foreground">{pct}%</p>
      </div>

      <div className="flex gap-3">
        <Link to="/" data-testid="link-done-home">
          <Button variant="outline" size="sm" className="gap-1.5">
            <ArrowLeft className="h-3.5 w-3.5" />
            {t("reviewBackToHome")}
          </Button>
        </Link>
        <Link to="/exam" data-testid="link-done-exam">
          <Button size="sm" className="gap-1.5">
            {t("examTitle")} →
          </Button>
        </Link>
      </div>
    </motion.div>
  );
}

function ReviewingState({
  note,
  currentIdx,
  total,
  revealed,
  onReveal,
  onResult,
  isPending,
}: {
  note: NoteDetail;
  currentIdx: number;
  total: number;
  revealed: boolean;
  onReveal: () => void;
  onResult: (remembered: boolean) => void;
  isPending: boolean;
}) {
  const { t } = useI18n();
  const { question, modelAnswer } = parseNoteContent(note.content ?? "");

  return (
    <div className="space-y-4" data-testid="review-card-container">
      <div className="flex items-center justify-between">
        <p className="text-[12px] font-medium uppercase tracking-wider text-muted-foreground/60">
          {t("reviewProgress").replace("{current}", String(currentIdx + 1)).replace("{total}", String(total))}
        </p>
        <div className="h-1.5 flex-1 mx-4 overflow-hidden rounded-full bg-muted/60">
          <motion.div
            className="h-full rounded-full bg-primary"
            animate={{ width: `${((currentIdx + 1) / total) * 100}%` }}
            transition={{ duration: 0.4 }}
          />
        </div>
        <span className="text-[12px] font-semibold text-primary/70">
          {Math.round(((currentIdx + 1) / total) * 100)}%
        </span>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={note.id}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
        >
          <div className="rounded-2xl border border-border/60 bg-surface-elevated/60 p-6 shadow-soft">
            <div className="mb-1 flex items-center gap-1.5">
              {note.tags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary/70"
                >
                  {tag}
                </span>
              ))}
            </div>
            <h3
              className="mb-4 text-base font-semibold text-foreground leading-snug"
              data-testid="review-note-title"
            >
              {note.title}
            </h3>

            <div className="rounded-xl border border-border/40 bg-muted/30 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/60 mb-2">
                {t("examQuestion")}
              </p>
              <p
                className="text-sm leading-relaxed text-foreground/85 whitespace-pre-wrap"
                data-testid="review-question"
              >
                {question}
              </p>
            </div>

            <AnimatePresence>
              {revealed ? (
                <motion.div
                  key="answer"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.25 }}
                  className="overflow-hidden"
                >
                  <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600/70 dark:text-emerald-400/70 mb-2">
                      {t("examCorrectAnswer")}
                    </p>
                    <p
                      className="text-sm leading-relaxed text-foreground/85 whitespace-pre-wrap"
                      data-testid="review-answer"
                    >
                      {modelAnswer || "—"}
                    </p>
                  </div>
                </motion.div>
              ) : (
                <motion.button
                  key="reveal-btn"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  type="button"
                  onClick={onReveal}
                  data-testid="button-reveal-answer"
                  className="mt-4 w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 py-3 text-sm text-muted-foreground hover:border-primary/40 hover:text-primary transition-colors"
                >
                  <ChevronDown className="h-4 w-4" />
                  {t("reviewShowAnswer")}
                </motion.button>
              )}
            </AnimatePresence>
          </div>

          {revealed && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="mt-4 flex gap-3"
            >
              <Button
                variant="outline"
                className={cn(
                  "flex-1 gap-2 border-red-500/30 text-red-600 hover:bg-red-500/10 hover:border-red-500/50 dark:text-red-400",
                  isPending && "opacity-60 pointer-events-none"
                )}
                onClick={() => onResult(false)}
                data-testid="button-forgot"
                disabled={isPending}
              >
                <XCircle className="h-4 w-4" />
                {t("reviewForgot")}
              </Button>
              <Button
                className={cn(
                  "flex-1 gap-2 bg-green-600 hover:bg-green-700 text-white",
                  isPending && "opacity-60 pointer-events-none"
                )}
                onClick={() => onResult(true)}
                data-testid="button-remembered"
                disabled={isPending}
              >
                <CheckCircle2 className="h-4 w-4" />
                {t("reviewRemembered")}
              </Button>
            </motion.div>
          )}
        </motion.div>
      </AnimatePresence>

      <p className="text-center text-[11px] text-muted-foreground/50">
        {t("reviewNextHint")}
      </p>
    </div>
  );
}
