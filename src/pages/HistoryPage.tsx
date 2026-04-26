import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  History, Trash2, Eye, ArrowLeft, Sparkles,
  BookOpen, Link2, Image as ImageIcon, GraduationCap, PenLine, Zap,
} from "lucide-react";
import { AppSidebar } from "@/components/AppSidebar";
import { SiteFooter } from "@/components/SiteFooter";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  fetchHistory,
  fetchHistoryItem,
  deleteHistoryItem,
  type HistoryListItem,
} from "@/lib/api";
import { toast } from "sonner";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

function formatDate(ms: number, lang: string) {
  try {
    return new Date(ms).toLocaleString(lang);
  } catch {
    return new Date(ms).toISOString();
  }
}

// Visual mapping from backend scenario slug → pill color/icon/i18n label.
// Covers every mode the generator can emit (+ legacy "work"/"idea" fallbacks).
const MODE_META: Record<
  string,
  { labelKey: string; icon: typeof BookOpen; cls: string }
> = {
  smart_auto:  { labelKey: "scenarioSmartAuto", icon: Zap,             cls: "bg-primary/10 text-primary border-primary/20" },
  deep_learn:  { labelKey: "scenarioDeepLearn", icon: BookOpen,        cls: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/20" },
  url:         { labelKey: "scenarioUrl",       icon: Link2,           cls: "bg-sky-500/10 text-sky-600 dark:text-sky-300 border-sky-500/20" },
  photo:       { labelKey: "scenarioPhoto",     icon: ImageIcon,       cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-500/20" },
  exam:        { labelKey: "scenarioExam",      icon: GraduationCap,   cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20" },
  inspire:     { labelKey: "scenarioInspire",   icon: PenLine,         cls: "bg-rose-500/10 text-rose-600 dark:text-rose-300 border-rose-500/20" },
  // Legacy rows from earlier versions — degrade gracefully.
  work:        { labelKey: "scenarioDeepLearn", icon: BookOpen,        cls: "bg-muted text-muted-foreground border-border" },
  idea:        { labelKey: "scenarioInspire",   icon: PenLine,         cls: "bg-muted text-muted-foreground border-border" },
};

function ModePill({ scenario }: { scenario: string }) {
  const { t } = useI18n();
  const meta = MODE_META[scenario];
  if (!meta) {
    return (
      <span className="rounded-full border border-border/60 bg-secondary px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        {scenario}
      </span>
    );
  }
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${meta.cls}`}
      data-testid={`pill-mode-${scenario}`}
    >
      <Icon className="h-2.5 w-2.5" />
      {t(meta.labelKey as never)}
    </span>
  );
}

function HistoryDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, lang } = useI18n();
  const { data, isLoading } = useQuery({
    queryKey: ["/api/history", id],
    queryFn: () => fetchHistoryItem(id),
  });

  return (
    <div className="bento-card">
      <div className="mb-4 flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          data-testid="button-history-back"
          className="gap-1.5"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {t("back")}
        </Button>
        {data && (
          <span className="text-[11px] text-muted-foreground">
            {formatDate(data.created_at_ms, lang)}
          </span>
        )}
      </div>
      {isLoading || !data ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="h-3 rounded bg-muted/60"
              style={{ width: `${90 - i * 10}%` }}
            />
          ))}
        </div>
      ) : (
        <div className="prose-mb">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{data.result_text}</ReactMarkdown>
        </div>
      )}
    </div>
  );
}

export default function HistoryPage() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["/api/history"],
    queryFn: fetchHistory,
  });

  const del = useMutation({
    mutationFn: (id: string) => deleteHistoryItem(id),
    onSuccess: () => {
      toast.success(t("histDeleted"));
      qc.invalidateQueries({ queryKey: ["/api/history"] });
    },
  });

  const items: HistoryListItem[] = data?.items ?? [];

  return (
    <div className="flex min-h-screen w-full bg-background">
      <AppSidebar />
      <main className="relative flex-1 overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[300px] bg-gradient-glow" />
        <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 py-8 md:px-10 md:py-12">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-3"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary shadow-glow">
              <History className="h-5 w-5 text-primary-foreground" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                {t("histTitle")}
              </h1>
              <p className="text-xs text-muted-foreground">{t("histSubtitle")}</p>
            </div>
          </motion.div>

          {openId ? (
            <HistoryDetail id={openId} onBack={() => setOpenId(null)} />
          ) : isLoading ? (
            <div className="space-y-3">
              {[...Array(3)].map((_, i) => (
                <div key={i} className="bento-card h-24 animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="bento-card flex flex-col items-center justify-center py-14 text-center">
              <Sparkles className="mb-3 h-8 w-8 text-muted-foreground/50" />
              <p className="mb-4 text-sm text-muted-foreground">{t("histEmpty")}</p>
              <Link to="/">
                <Button size="sm" data-testid="button-back-home">
                  {t("newDraft")}
                </Button>
              </Link>
            </div>
          ) : (
            <ul className="space-y-3">
              {items.map((it) => (
                <li
                  key={it.id}
                  className="bento-card group cursor-pointer transition hover:border-primary/40"
                  onClick={() => setOpenId(it.id)}
                  data-testid={`card-history-${it.id}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2">
                        <ModePill scenario={it.scenario} />
                        <span className="text-[11px] text-muted-foreground">
                          {formatDate(it.created_at_ms, lang)}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-[13.5px] leading-6 text-foreground/90">
                        {it.preview || it.source_preview}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenId(it.id);
                        }}
                        data-testid={`button-history-open-${it.id}`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          del.mutate(it.id);
                        }}
                        disabled={del.isPending}
                        data-testid={`button-history-delete-${it.id}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <SiteFooter />
        </div>
      </main>
    </div>
  );
}
