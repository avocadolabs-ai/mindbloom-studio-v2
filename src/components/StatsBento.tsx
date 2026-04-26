import { useEffect } from "react";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { TrendingUp, FileText, Type, BookOpen, RotateCcw } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import {
  fetchUsage,
  fetchHistory,
  fetchNotes,
  fetchReviewDue,
  formatTimeUntilReset,
  type UsageInfo,
  type HistoryListItem,
} from "@/lib/api";

function countWords(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const ascii = text
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + ascii;
}

function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function StatsBento() {
  const { t } = useI18n();
  const { isPro, setPro, openProLock } = useApp();

  const { data: usage } = useQuery<UsageInfo>({
    queryKey: ["/api/usage"],
    queryFn: fetchUsage,
    staleTime: 5_000,
  });
  const { data: history } = useQuery<{ items: HistoryListItem[] }>({
    queryKey: ["/api/history"],
    queryFn: fetchHistory,
    staleTime: 5_000,
  });
  const { data: notes } = useQuery({
    queryKey: ["/api/notes"],
    queryFn: () => fetchNotes(),
    staleTime: 5_000,
  });
  const { data: reviewDue } = useQuery({
    queryKey: ["/api/review/due"],
    queryFn: fetchReviewDue,
    staleTime: 5_000,
  });

  // Sync isPro from server tier so payment-based access works across sessions
  useEffect(() => {
    if (!usage) return;
    const tier = (usage as UsageInfo & { tier?: string }).tier ?? "";
    setPro(tier === "pro" || tier === "proplus" || tier === "paid");
  }, [usage, setPro]);

  const calls = usage?.daily_calls ?? 0;
  const limit = (usage as (UsageInfo & { daily_call_limit?: number }) | undefined)?.daily_call_limit ?? 5;
  const resetIn = formatTimeUntilReset(usage?.reset_at);
  const drafts = history?.items.length ?? 0;
  const totalNotes = (notes as any)?.items?.length ?? 0;
  const dueCount = reviewDue?.count ?? 0;
  const completedToday = reviewDue?.completed_today ?? 0;
  const totalDueToday = dueCount + completedToday;
  const reviewProgressPct = totalDueToday > 0 ? Math.round((completedToday / totalDueToday) * 100) : 0;
  const words = (history?.items ?? []).reduce(
    (sum, it) => sum + countWords(it.preview || "") + countWords(it.source_preview || ""),
    0,
  );
  const pct = isPro ? 100 : Math.min(100, Math.round((calls / limit) * 100));
  const remaining = limit - calls;
  const usageRatio = limit > 0 ? calls / limit : 0;
  const isLowQuota = !isPro && remaining >= 0 && (remaining <= 2 || usageRatio >= 0.8);

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.05 }}
        className="bento-card col-span-2 lg:col-span-2"
        data-testid="card-usage"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("todayUsage")}
          </span>
          <TrendingUp className={`h-3.5 w-3.5 ${isLowQuota ? "text-amber-500" : "text-primary"}`} />
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span
            className={`text-2xl font-semibold tracking-tight tabular-nums ${isLowQuota ? "text-amber-600 dark:text-amber-400" : "text-foreground"}`}
            data-testid="text-usage-calls"
          >
            {isPro ? "∞" : calls}
          </span>
          <span className="text-xs text-muted-foreground">
            / {isPro ? "∞" : limit} {t("freeQuota")}
          </span>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ delay: 0.3, duration: 0.8, ease: "easeOut" }}
            className={`h-full rounded-full ${isLowQuota ? "bg-amber-500" : "bg-gradient-primary"}`}
          />
        </div>
        {isLowQuota && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.3 }}
            className="mt-2 flex items-center justify-between"
          >
            <span className="text-[11px] text-amber-600 dark:text-amber-400" data-testid="text-low-quota-hint">
              {t("lowQuotaHint").replace("{n}", String(remaining)).replace("{t}", resetIn)}
            </span>
            <button
              onClick={() => openProLock("budget")}
              className="text-[11px] font-semibold text-primary underline-offset-2 hover:underline"
              data-testid="button-low-quota-upgrade"
            >
              {t("upgrade")}
            </button>
          </motion.div>
        )}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="bento-card"
        data-testid="card-notes"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("notesTitle")}
          </span>
          <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
        </div>
        <div
          className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums"
          data-testid="text-notes-count"
        >
          {totalNotes}
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15 }}
        className="bento-card"
        data-testid="card-review-due"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("reviewDueToday")}
          </span>
          <RotateCcw className={`h-3.5 w-3.5 ${dueCount > 0 ? "text-primary" : "text-muted-foreground"}`} />
        </div>
        <div
          className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${dueCount > 0 ? "text-primary" : "text-foreground"}`}
          data-testid="text-review-due-count"
        >
          {dueCount}
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            / {totalDueToday}
          </span>
        </div>
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-secondary">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${reviewProgressPct}%` }}
            transition={{ delay: 0.5, duration: 0.8 }}
            className="h-full bg-primary"
          />
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
          <span>{completedToday} {t("statsCompleted" as any)}</span>
          <span>{reviewProgressPct}%</span>
        </div>
      </motion.div>
    </div>
  );
}
