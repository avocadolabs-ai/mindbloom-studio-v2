import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { AppSidebar } from "@/components/AppSidebar";
import { useI18n } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  GraduationCap,
  CheckCircle2,
  XCircle,
  ChevronRight,
  RotateCcw,
  BookOpen,
  Clock,
  Trophy,
  AlertCircle,
  Loader2,
  History,
  Plus,
  Archive,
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
interface SessionSummary {
  id: string;
  exam_type: string;
  exam_label: string;
  created_at: number;
  completed: boolean;
  question_count: number;
  wrong_count: number;
  avg_score: number;
}

const EXAM_GROUPS = [
  { group: "HSK", ids: ["hsk1", "hsk2", "hsk3", "hsk4", "hsk5", "hsk6"] },
  { group: "English Proficiency", ids: ["toefl", "ielts_a", "ielts_g", "toeic"] },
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
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-bold",
        color
      )}
    >
      {isCorrect ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
      {score}
    </span>
  );
}

function HistoryPanel({
  sessions,
  onResume,
  onNew,
}: {
  sessions: SessionSummary[];
  onResume: (id: string) => void;
  onNew: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <History size={16} />
          {t("examHistory")}
        </h2>
        <Button size="sm" onClick={onNew} className="gap-1.5" data-testid="button-exam-new">
          <Plus size={14} />
          {t("examStartNew")}
        </Button>
      </div>
      {sessions.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-12 text-center text-muted-foreground">
          <GraduationCap size={32} className="opacity-40" />
          <p className="text-sm">{t("examNoHistory")}</p>
          <Button size="sm" onClick={onNew} variant="outline" className="mt-2" data-testid="button-exam-start-first">
            {t("examStart")}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {sessions.map((s) => (
            <motion.div
              key={s.id}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex cursor-pointer items-center gap-3 rounded-xl border bg-card p-3.5 hover:border-primary/30 transition-colors"
              onClick={() => onResume(s.id)}
              data-testid={`card-session-${s.id}`}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <GraduationCap size={16} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{s.exam_label}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(s.created_at * 1000).toLocaleDateString()} ·{" "}
                  {s.question_count} {t("examQuestion").toLowerCase()}
                  {s.wrong_count > 0 && (
                    <span className="ml-1 text-red-500">
                      · {s.wrong_count} {t("examWrongCount")}
                    </span>
                  )}
                </p>
              </div>
              <div className="shrink-0 flex items-center gap-2">
                {s.completed ? (
                  <Trophy size={13} className="text-yellow-500" />
                ) : (
                  <Clock size={13} className="text-muted-foreground" />
                )}
                <span className="text-xs font-bold text-foreground/70">{s.avg_score}</span>
                <ChevronRight size={13} className="text-muted-foreground" />
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ExamPage() {
  const { t, lang } = useI18n();
  const { sidebarOpen } = useApp();
  const qc = useQueryClient();

  const [view, setView] = useState<"history" | "select" | "session">("history");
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

  const { data: historyData, isLoading: historyLoading } = useQuery<{ sessions: SessionSummary[] }>({
    queryKey: ["/api/exam/sessions"],
    queryFn: () => fetch("/api/exam/sessions", { headers: { "X-MindBloom-User-Id": getStableUserId() } }).then((r) => r.json()),
    staleTime: 30_000,
  });

  const { data: sessionDetail } = useQuery<Session>({
    queryKey: ["/api/exam/session", session?.id],
    enabled: !!session?.id,
    queryFn: () =>
      fetch(`/api/exam/session/${session!.id}`, { headers: { "X-MindBloom-User-Id": getStableUserId() } }).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }),
    staleTime: 0,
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
    onError: () => toast.error("Failed to start session"),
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
      if (data.completed) {
        setSession((prev) => prev ? { ...prev, completed: true } : prev);
        void qc.invalidateQueries({ queryKey: ["/api/exam/sessions"] });
      }
      if (data.next_question) {
        setSession((prev) =>
          prev ? { ...prev, questions: [...prev.questions] } : prev
        );
      }
    },
    onError: () => toast.error("Failed to submit answer"),
  });

  const handleNext = () => {
    if (!session) return;
    const fullSession = sessionDetail ?? session;
    const nextQ = fullSession.questions[fullSession.questions.length - 1];
    if (nextQ && nextQ.user_answer === null) {
      setCurrentQ(nextQ);
      setAnswer("");
      setResult(null);
      setShowingResult(false);
    }
  };

  const handleResume = (sessionId: string) => {
    const s = historyData?.sessions.find((x) => x.id === sessionId);
    if (s) {
      fetch(`/api/exam/session/${sessionId}`, { headers: { "X-MindBloom-User-Id": getStableUserId() } })
        .then((r) => r.json())
        .then((data: Session) => {
          setSession(data);
          const lastQ = data.questions[data.questions.length - 1];
          if (lastQ.user_answer === null) {
            setCurrentQ(lastQ);
          } else {
            setCurrentQ(lastQ);
            setResult(lastQ);
            setShowingResult(true);
          }
          setAnswer("");
          setView("session");
        });
    }
  };

  const types = typesData?.types ?? [];

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <AppSidebar />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 py-8">
          {/* Page header */}
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <GraduationCap size={20} />
            </div>
            <div>
              <h1 className="text-xl font-bold">{t("examTitle")}</h1>
              <p className="text-xs text-muted-foreground">
                HSK · TOEFL · IELTS · GRE · GMAT · TOEIC
              </p>
            </div>
            {view !== "history" && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto gap-1.5 text-muted-foreground"
                onClick={() => { setView("history"); setSession(null); setCurrentQ(null); setResult(null); }}
                data-testid="button-exam-back"
              >
                <History size={14} />
                {t("examHistory")}
              </Button>
            )}
          </div>

          <AnimatePresence mode="wait">
            {/* History view */}
            {view === "history" && (
              <motion.div
                key="history"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
              >
                {historyLoading ? (
                  <div className="flex justify-center py-16">
                    <Loader2 className="animate-spin text-muted-foreground" size={24} />
                  </div>
                ) : (
                  <HistoryPanel
                    sessions={historyData?.sessions ?? []}
                    onResume={handleResume}
                    onNew={() => setView("select")}
                  />
                )}
              </motion.div>
            )}

            {/* Exam type selection */}
            {view === "select" && (
              <motion.div
                key="select"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="space-y-5"
              >
                <h2 className="text-base font-semibold">{t("examTypeSelect")}</h2>
                {EXAM_GROUPS.map((group) => (
                  <div key={group.group}>
                    <p className="mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                      {group.group}
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {group.ids.map((id) => {
                        const info = types.find((x) => x.id === id);
                        const label = info?.label ?? id.toUpperCase();
                        return (
                          <motion.button
                            key={id}
                            whileHover={{ scale: 1.02 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={() => setSelectedType(id)}
                            className={cn(
                              "rounded-xl border px-3 py-3 text-left text-sm font-medium transition-all",
                              selectedType === id
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border bg-card hover:border-primary/40 hover:bg-accent"
                            )}
                            data-testid={`button-exam-type-${id}`}
                          >
                            {label}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <Button
                  className="w-full gap-2"
                  disabled={!selectedType || startMutation.isPending}
                  onClick={() => selectedType && startMutation.mutate(selectedType)}
                  data-testid="button-exam-start"
                >
                  {startMutation.isPending ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      {t("examLoading")}
                    </>
                  ) : (
                    <>
                      <BookOpen size={15} />
                      {t("examStart")}
                    </>
                  )}
                </Button>
              </motion.div>
            )}

            {/* Active session */}
            {view === "session" && session && currentQ && (
              <motion.div
                key="session"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="space-y-4"
              >
                {/* Progress bar */}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {session.exam_label}
                  </span>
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
                  <span className="text-xs font-medium text-foreground/60">
                    {session.questions.filter((q) => q.user_answer !== null).length}/5
                  </span>
                </div>

                {/* Question card */}
                <div className="rounded-xl border bg-card p-5">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-primary/50">
                      {t("examQuestion")} {currentQ.index + 1}
                    </span>
                    {showingResult && result && result.score !== null && (
                      <ScoreBadge score={result.score} isCorrect={result.is_correct ?? false} />
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                    {currentQ.question}
                  </p>
                </div>

                {/* Answer area or result */}
                <AnimatePresence mode="wait">
                  {!showingResult ? (
                    <motion.div
                      key="answer-input"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="space-y-3"
                    >
                      <Textarea
                        value={answer}
                        onChange={(e) => setAnswer(e.target.value)}
                        placeholder={t("examYourAnswer") + "…"}
                        className="min-h-28 resize-none text-sm"
                        data-testid="textarea-exam-answer"
                      />
                      <Button
                        className="w-full gap-2"
                        disabled={!answer.trim() || submitMutation.isPending}
                        onClick={() => submitMutation.mutate()}
                        data-testid="button-exam-submit"
                      >
                        {submitMutation.isPending ? (
                          <>
                            <Loader2 size={15} className="animate-spin" />
                            {t("examScoring")}
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={15} />
                            {t("examSubmitAnswer")}
                          </>
                        )}
                      </Button>
                    </motion.div>
                  ) : result ? (
                    <motion.div
                      key="result"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-3"
                    >
                      {/* User answer recap */}
                      <div className="rounded-lg border bg-muted/30 p-3">
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                          {t("examYourAnswer")}
                        </p>
                        <p className="text-sm">{result.user_answer}</p>
                      </div>

                      {/* Feedback */}
                      <div
                        className={cn(
                          "rounded-lg border p-3",
                          result.is_correct
                            ? "border-green-500/20 bg-green-500/5"
                            : "border-red-500/20 bg-red-500/5"
                        )}
                      >
                        <div className="mb-1 flex items-center gap-1.5">
                          {result.is_correct ? (
                            <CheckCircle2 size={13} className="text-green-500" />
                          ) : (
                            <AlertCircle size={13} className="text-red-500" />
                          )}
                          <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                            {t("examFeedback")}
                          </span>
                          {result.score !== null && (
                            <ScoreBadge score={result.score} isCorrect={result.is_correct ?? false} />
                          )}
                        </div>
                        <p className="text-sm leading-relaxed">{result.feedback}</p>
                      </div>

                      {/* Model answer */}
                      {result.model_answer && (
                        <div className="rounded-lg border border-primary/15 bg-primary/5 p-3">
                          <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-primary/50">
                            {t("examCorrectAnswer")}
                          </p>
                          <p className="text-sm leading-relaxed">{result.model_answer}</p>
                        </div>
                      )}

                      {/* Next / Done */}
                      {session.completed ? (
                        <div className="space-y-2">
                          <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-4 text-center">
                            <Trophy size={24} className="mx-auto mb-2 text-yellow-500" />
                            <p className="font-semibold">{t("examDone")}</p>
                            <p className="text-xs text-muted-foreground mt-1">
                              {t("examWrongCount")}:{" "}
                              {session.questions.filter((q) => !q.is_correct).length}
                            </p>
                          </div>
                          {archivedCount > 0 && (
                            <motion.div
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3.5 py-2.5"
                              data-testid="banner-mistakes-archived"
                            >
                              <div className="flex items-center gap-2">
                                <Archive size={14} className="shrink-0 text-amber-500" />
                                <p className="text-xs text-amber-700 dark:text-amber-400">
                                  {t("examMistakesArchived").replace("{n}", String(archivedCount))}
                                </p>
                              </div>
                              <Link
                                to="/notes?tag=错题"
                                className="shrink-0 text-xs font-medium text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 underline underline-offset-2 transition-colors"
                                data-testid="link-view-mistakes"
                              >
                                {t("examViewMistakes")}
                              </Link>
                            </motion.div>
                          )}
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              variant="outline"
                              onClick={() => { setView("select"); setArchivedCount(0); }}
                              className="gap-1.5"
                              data-testid="button-exam-retry"
                            >
                              <RotateCcw size={14} />
                              {t("examRetry")}
                            </Button>
                            <Button
                              onClick={() => { setView("history"); setArchivedCount(0); }}
                              className="gap-1.5"
                              data-testid="button-exam-history"
                            >
                              <History size={14} />
                              {t("examHistory")}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button
                          className="w-full gap-2"
                          onClick={handleNext}
                          data-testid="button-exam-next"
                        >
                          {t("examNext")}
                          <ChevronRight size={15} />
                        </Button>
                      )}
                    </motion.div>
                  ) : (
                    <motion.div
                      key="score-error"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-3 text-center py-4"
                    >
                      <p className="text-sm text-muted-foreground">{t("examScoreError")}</p>
                      <Button
                        variant="outline"
                        onClick={() => { setShowingResult(false); setResult(null); }}
                        data-testid="button-exam-score-retry"
                      >
                        {t("retry")}
                      </Button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}
