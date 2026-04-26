import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CheckCircle2,
  XCircle,
  ArrowRight,
  Trophy,
  AlertCircle,
  Loader2,
  Archive,
  HelpCircle,
} from "lucide-react";
import { toast } from "sonner";
import { getUserId, scoreChatQuizAnswer, type ChatQuizQuestion } from "@/lib/api";

export type { ChatQuizQuestion };

interface QuestionState {
  index: number;
  user_answer: string | null;
  score: number | null;
  is_correct: boolean | null;
  feedback: string | null;
  model_answer: string;
}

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
  questions: ChatQuizQuestion[];
  context: string;
  lang: string;
}

export function InlineChatQuiz({ questions, context, lang }: Props) {
  const { t } = useI18n();
  const qc = useQueryClient();

  const [states, setStates] = useState<QuestionState[]>(
    questions.map((q, i) => ({
      index: i,
      user_answer: null,
      score: null,
      is_correct: null,
      feedback: null,
      model_answer: q.model_answer,
    }))
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [showingResult, setShowingResult] = useState(false);
  const [archivedCount, setArchivedCount] = useState(0);
  const [showingCompletion, setShowingCompletion] = useState(false);

  const total = questions.length;
  const currentQ = questions[currentIndex];
  const currentState = states[currentIndex];
  const isLastQuestion = currentIndex === total - 1;

  const MISTAKE_TAG: Record<string, string> = {
    zh: "错题", en: "mistake", es: "error",
    th: "ข้อผิดพลาด", vi: "lỗi", id: "kesalahan", lo: "ຜິດ",
  };
  const mistakeTag = MISTAKE_TAG[lang] ?? "mistake";

  const submitMutation = useMutation({
    mutationFn: async () =>
      scoreChatQuizAnswer({
        context,
        question: currentQ.question,
        model_answer: currentQ.model_answer,
        user_answer: answer.trim(),
        lang,
        question_index: currentIndex,
        userId: getUserId() || "anon-unknown",
      }),
    onSuccess: (data) => {
      setStates((prev) =>
        prev.map((s) =>
          s.index === currentIndex
            ? {
                ...s,
                user_answer: answer.trim(),
                score: data.score,
                is_correct: data.is_correct,
                feedback: data.feedback,
                model_answer: data.model_answer || s.model_answer,
              }
            : s
        )
      );
      setShowingResult(true);
      if (data.archived_mistake) {
        setArchivedCount((c) => c + 1);
        void qc.invalidateQueries({ queryKey: ["/api/notes"] });
      }
    },
    onError: () => toast.error(t("chatQuizSubmitError")),
  });

  const handleNext = () => {
    if (currentIndex < total - 1) {
      setCurrentIndex((i) => i + 1);
      setAnswer("");
      setShowingResult(false);
    }
  };

  const answeredCount = states.filter((s) => s.user_answer !== null).length;
  const wrongCount = states.filter((s) => s.is_correct === false).length;

  return (
    <div
      className="rounded-2xl border border-border bg-surface-elevated p-4 sm:p-5 space-y-3"
      data-testid="inline-chat-quiz"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <HelpCircle size={16} />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold">{t("chatQuizTitle")}</h3>
          <p className="text-[11px] text-muted-foreground">{t("chatQuizSubtitle")}</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1">
          {Array.from({ length: total }).map((_, i) => {
            const s = states[i];
            return (
              <div
                key={i}
                className={cn(
                  "h-1.5 flex-1 rounded-full transition-colors",
                  s.is_correct === true
                    ? "bg-green-500"
                    : s.is_correct === false
                    ? "bg-red-400"
                    : i === currentIndex && !showingCompletion
                    ? "bg-primary animate-pulse"
                    : "bg-muted"
                )}
              />
            );
          })}
        </div>
        <span className="text-[11px] font-medium text-foreground/60">
          {answeredCount}/{total}
        </span>
      </div>

      <AnimatePresence mode="wait">
        {showingCompletion ? (
          <motion.div
            key="done"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-2.5"
          >
            <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-4 text-center">
              <Trophy size={22} className="mx-auto mb-2 text-yellow-500" />
              <p className="text-sm font-semibold">{t("chatQuizDone")}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("chatQuizWrongCount").replace("{n}", String(wrongCount))}
              </p>
            </div>

            {archivedCount > 0 && (
              <div
                className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2"
                data-testid="banner-chat-quiz-mistakes"
              >
                <div className="flex items-center gap-2">
                  <Archive size={12} className="text-amber-500" />
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    {t("chatQuizMistakesArchived").replace("{n}", String(archivedCount))}
                  </p>
                </div>
                <Link
                  to={`/notes?tag=${encodeURIComponent(mistakeTag)}`}
                  className="shrink-0 text-[11px] font-medium text-amber-600 underline"
                  data-testid="link-view-chat-quiz-mistakes"
                >
                  {t("examViewMistakes")}
                </Link>
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key={`q-${currentIndex}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="space-y-2.5"
          >
            <div className="rounded-xl border bg-card p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-primary/50">
                  {t("examQuestion")} {currentIndex + 1}
                </span>
                {showingResult && currentState.score !== null && (
                  <ScoreBadge score={currentState.score} isCorrect={currentState.is_correct ?? false} />
                )}
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{currentQ.question}</p>
            </div>

            <AnimatePresence mode="wait">
              {!showingResult ? (
                <motion.div
                  key="input"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="space-y-2"
                >
                  <Textarea
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder={t("examYourAnswer") + "…"}
                    className="min-h-24 resize-none text-sm"
                    data-testid={`textarea-chat-quiz-answer-${currentIndex}`}
                  />
                  <Button
                    className="w-full gap-2"
                    disabled={!answer.trim() || submitMutation.isPending}
                    onClick={() => submitMutation.mutate()}
                    data-testid={`button-chat-quiz-submit-${currentIndex}`}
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
              ) : (
                <motion.div
                  key="result"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-2"
                >
                  <div className="rounded-lg border bg-muted/30 p-3">
                    <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                      {t("examYourAnswer")}
                    </p>
                    <p className="text-sm">{currentState.user_answer}</p>
                  </div>

                  <div
                    className={cn(
                      "rounded-lg border p-3",
                      currentState.is_correct
                        ? "border-green-500/20 bg-green-500/5"
                        : "border-red-500/20 bg-red-500/5"
                    )}
                  >
                    <div className="mb-1 flex items-center gap-1.5">
                      {currentState.is_correct ? (
                        <CheckCircle2 size={12} className="text-green-500" />
                      ) : (
                        <AlertCircle size={12} className="text-red-500" />
                      )}
                      <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                        {t("examFeedback")}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed">{currentState.feedback}</p>
                  </div>

                  {currentState.model_answer && (
                    <div className="rounded-lg border border-primary/15 bg-primary/5 p-3">
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-primary/50">
                        {t("examCorrectAnswer")}
                      </p>
                      <p className="text-sm leading-relaxed">{currentState.model_answer}</p>
                    </div>
                  )}

                  {!isLastQuestion ? (
                    <Button
                      className="w-full gap-2"
                      onClick={handleNext}
                      data-testid={`button-chat-quiz-next-${currentIndex}`}
                    >
                      {t("examNext")}
                      <ArrowRight size={14} />
                    </Button>
                  ) : (
                    <Button
                      className="w-full gap-2"
                      onClick={() => setShowingCompletion(true)}
                      data-testid="button-chat-quiz-finish"
                    >
                      <Trophy size={14} />
                      {t("chatQuizDone")}
                    </Button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
