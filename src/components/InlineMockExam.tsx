import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  GraduationCap,
  CheckCircle2,
  XCircle,
  RotateCcw,
  BookOpen,
  Trophy,
  AlertCircle,
  Loader2,
  Archive,
  ArrowRight,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { getStableUserId } from "@/lib/userId";

interface ExamType { id: string; label: string }
interface Question {
  index: number;
  question: string;
  model_answer: string;
  user_answer: string | null;
  score: number | null;
  is_correct: boolean | null;
  feedback: string | null;
}
interface Session {
  id: string;
  exam_type: string;
  exam_label: string;
  created_at: number;
  completed: boolean;
  questions: Question[];
}

const EXAM_GROUPS = [
  { group: "HSK", ids: ["hsk1", "hsk2", "hsk3", "hsk4", "hsk5", "hsk6"] },
  { group: "English", ids: ["toefl", "ielts_a", "ielts_g", "toeic"] },
  { group: "Graduate", ids: ["gre", "gmat"] },
];

function ScoreBadge({ score, isCorrect }: { score: number; isCorrect: boolean }) {
  const color =
    score >= 80
      ? "text-green-600 bg-green-500/10 border-green-500/20"
      : score >= 60
      ? "text-yellow-600 bg-yellow-500/10 border-yellow-500/20"
      : "text-red-600 bg-red-500/10 border-red-500/20";
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold", color)}>
      {isCorrect ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
      {score}
    </span>
  );
}

interface Props {
  initialPrompt?: string;
}

export function InlineMockExam({ initialPrompt }: Props) {
  const { t, lang } = useI18n();
  const qc = useQueryClient();

  const [view, setView] = useState<"select" | "session">("select");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [currentQ, setCurrentQ] = useState<Question | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<Question | null>(null);
  const [showingResult, setShowingResult] = useState(false);
  const [archivedCount, setArchivedCount] = useState(0);

  const { data: typesData } = useQuery<{ types: ExamType[] }>({
    queryKey: ["/api/exam/types"],
    queryFn: () => fetch("/api/exam/types").then((r) => r.json()),
    staleTime: Infinity,
  });

  const startMutation = useMutation({
    mutationFn: (exam_type: string) =>
      fetch("/api/exam/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MindBloom-User-Id": getStableUserId() },
        body: JSON.stringify({ exam_type, lang }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }),
    onSuccess: (data) => {
      setSession(data.session);
      setCurrentQ(data.question);
      setAnswer("");
      setResult(null);
      setShowingResult(false);
      setArchivedCount(0);
      setView("session");
      void qc.invalidateQueries({ queryKey: ["/api/exam/sessions"] });
    },
    onError: () => toast.error(t("examFailedToStart")),
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      fetch(`/api/exam/session/${session!.id}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MindBloom-User-Id": getStableUserId() },
        body: JSON.stringify({ question: currentQ!.question, user_answer: answer, lang }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }),
    onSuccess: (data) => {
      setResult(data.result);
      setShowingResult(true);
      if (data.archived_mistake) {
        setArchivedCount((c) => c + 1);
        void qc.invalidateQueries({ queryKey: ["/api/notes"] });
      }
      // Sync local session with the authoritative response. Prefer
      // data.session if the backend returns the full updated session;
      // otherwise patch the answered question in place and append next.
      setSession((prev) => {
        if (!prev) return prev;
        if (data.session) {
          return {
            ...data.session,
            completed: data.completed ?? data.session.completed ?? prev.completed,
          };
        }
        const patched = prev.questions.map((q) =>
          q.index === data.result.index
            ? {
                ...q,
                user_answer: data.result.user_answer,
                score: data.result.score,
                is_correct: data.result.is_correct,
                feedback: data.result.feedback,
                model_answer: data.result.model_answer ?? q.model_answer,
              }
            : q
        );
        const withNext = data.next_question
          ? [...patched, data.next_question]
          : patched;
        return {
          ...prev,
          completed: data.completed ?? prev.completed,
          questions: withNext,
        };
      });
      if (data.completed) {
        void qc.invalidateQueries({ queryKey: ["/api/exam/sessions"] });
      }
    },
    onError: () => toast.error(t("examFailedToSubmit")),
  });

  const handleNext = () => {
    if (!session) return;
    const nextQ = session.questions[session.questions.length - 1];
    if (nextQ && nextQ.user_answer === null) {
      setCurrentQ(nextQ);
      setAnswer("");
      setResult(null);
      setShowingResult(false);
    }
  };

  const types = typesData?.types ?? [];

  return (
    <div className="rounded-2xl border border-border bg-surface-elevated p-4 sm:p-5" data-testid="inline-mock-exam">
      <div className="mb-4 flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <GraduationCap size={17} />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold">{t("examTitle")}</h3>
          <p className="truncate text-[11px] text-muted-foreground">
            {initialPrompt ? initialPrompt.slice(0, 60) : "HSK · TOEFL · IELTS · GRE · GMAT · TOEIC"}
          </p>
        </div>
        <Link
          to="/exam"
          className="hidden sm:inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
          data-testid="link-exam-fullpage"
        >
          {t("examHistory")}
          <ExternalLink size={11} />
        </Link>
      </div>

      <AnimatePresence mode="wait">
        {view === "select" && (
          <motion.div
            key="select"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="space-y-3.5"
          >
            <p className="text-xs font-medium text-muted-foreground">{t("examTypeSelect")}</p>
            {EXAM_GROUPS.map((group) => (
              <div key={group.group}>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">
                  {group.group}
                </p>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                  {group.ids.map((id) => {
                    const info = types.find((x) => x.id === id);
                    const label = info?.label ?? id.toUpperCase();
                    return (
                      <button
                        key={id}
                        onClick={() => setSelectedType(id)}
                        className={cn(
                          "rounded-lg border px-2 py-1.5 text-xs font-medium transition-all",
                          selectedType === id
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-card hover:border-primary/40"
                        )}
                        data-testid={`button-inline-exam-type-${id}`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <Button
              className="w-full gap-2"
              disabled={!selectedType || startMutation.isPending}
              onClick={() => selectedType && startMutation.mutate(selectedType)}
              data-testid="button-inline-exam-start"
            >
              {startMutation.isPending ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  {t("examLoading")}
                </>
              ) : (
                <>
                  <BookOpen size={14} />
                  {t("examStart")}
                </>
              )}
            </Button>
          </motion.div>
        )}

        {view === "session" && session && currentQ && (
          <motion.div
            key="session"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="space-y-3"
          >
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-muted-foreground">{session.exam_label}</span>
              <div className="flex flex-1 gap-1">
                {Array.from({ length: 5 }).map((_, i) => {
                  const q = session.questions[i];
                  return (
                    <div
                      key={i}
                      className={cn(
                        "h-1.5 flex-1 rounded-full transition-colors",
                        q?.is_correct === true
                          ? "bg-green-500"
                          : q?.is_correct === false
                          ? "bg-red-400"
                          : q?.user_answer === null && i === session.questions.length - 1
                          ? "bg-primary animate-pulse"
                          : "bg-muted"
                      )}
                    />
                  );
                })}
              </div>
              <span className="text-[11px] font-medium text-foreground/60">
                {session.questions.filter((q) => q.user_answer !== null).length}/5
              </span>
            </div>

            <div className="rounded-xl border bg-card p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-primary/50">
                  {t("examQuestion")} {currentQ.index + 1}
                </span>
                {showingResult && result && result.score !== null && (
                  <ScoreBadge score={result.score} isCorrect={result.is_correct ?? false} />
                )}
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{currentQ.question}</p>
            </div>

            <AnimatePresence mode="wait">
              {!showingResult ? (
                <motion.div key="ans" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-2">
                  <Textarea
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder={t("examYourAnswer") + "…"}
                    className="min-h-24 resize-none text-sm"
                    data-testid="textarea-inline-exam-answer"
                  />
                  <Button
                    className="w-full gap-2"
                    disabled={!answer.trim() || submitMutation.isPending}
                    onClick={() => submitMutation.mutate()}
                    data-testid="button-inline-exam-submit"
                  >
                    {submitMutation.isPending ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        {t("examScoring")}
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={14} />
                        {t("examSubmitAnswer")}
                      </>
                    )}
                  </Button>
                </motion.div>
              ) : result ? (
                <motion.div key="res" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="space-y-2.5">
                  <div className="rounded-lg border bg-muted/30 p-3">
                    <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                      {t("examYourAnswer")}
                    </p>
                    <p className="text-sm">{result.user_answer}</p>
                  </div>

                  <div
                    className={cn(
                      "rounded-lg border p-3",
                      result.is_correct ? "border-green-500/20 bg-green-500/5" : "border-red-500/20 bg-red-500/5"
                    )}
                  >
                    <div className="mb-1 flex items-center gap-1.5">
                      {result.is_correct ? (
                        <CheckCircle2 size={12} className="text-green-500" />
                      ) : (
                        <AlertCircle size={12} className="text-red-500" />
                      )}
                      <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                        {t("examFeedback")}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed">{result.feedback}</p>
                  </div>

                  {result.model_answer && (
                    <div className="rounded-lg border border-primary/15 bg-primary/5 p-3">
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-primary/50">
                        {t("examCorrectAnswer")}
                      </p>
                      <p className="text-sm leading-relaxed">{result.model_answer}</p>
                    </div>
                  )}

                  {session.completed ? (
                    <div className="space-y-2">
                      <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-3.5 text-center">
                        <Trophy size={20} className="mx-auto mb-1 text-yellow-500" />
                        <p className="text-sm font-semibold">{t("examDone")}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {t("examWrongCount")}: {session.questions.filter((q) => !q.is_correct).length}
                        </p>
                      </div>
                      {archivedCount > 0 && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2" data-testid="banner-mistakes-archived">
                          <div className="flex items-center gap-2">
                            <Archive size={12} className="text-amber-500" />
                            <p className="text-[11px] text-amber-700 dark:text-amber-400">
                              {t("examMistakesArchived").replace("{n}", String(archivedCount))}
                            </p>
                          </div>
                          <Link to="/notes?tag=错题" className="shrink-0 text-[11px] font-medium text-amber-600 underline" data-testid="link-view-mistakes">
                            {t("examViewMistakes")}
                          </Link>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <Button variant="outline" size="sm" onClick={() => { setView("select"); setSelectedType(null); setSession(null); }} className="gap-1.5" data-testid="button-inline-exam-retry">
                          <RotateCcw size={12} />
                          {t("examRetry")}
                        </Button>
                        <Link to="/exam">
                          <Button size="sm" className="w-full gap-1.5" data-testid="button-inline-exam-history">
                            {t("examHistory")}
                            <ArrowRight size={12} />
                          </Button>
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <Button className="w-full gap-2" onClick={handleNext} data-testid="button-inline-exam-next">
                      {t("examNext")}
                      <ArrowRight size={14} />
                    </Button>
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
