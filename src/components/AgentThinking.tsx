import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Search, Globe, Brain, Zap, CheckCircle2, BookOpen, ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface AgentStep {
  id: string;
  type: "tool_call" | "tool_result" | "generating";
  name: string;
  icon: string;
  summary: string;
  done: boolean;
}

interface Props {
  visible: boolean;
  thinking: boolean;
  planTitle?: string;
  steps: AgentStep[];
  hasMemory?: boolean;
}

function ToolIcon({ icon, size = 13 }: { icon: string; size?: number }) {
  const cls = `shrink-0 text-primary/70`;
  if (icon === "search") return <Search size={size} className={cls} />;
  if (icon === "globe") return <Globe size={size} className={cls} />;
  if (icon === "brain") return <Brain size={size} className={cls} />;
  if (icon === "book") return <BookOpen size={size} className={cls} />;
  return <Zap size={size} className={cls} />;
}

export function AgentThinking({ visible, thinking, planTitle, steps }: Props) {
  const { t } = useI18n();
  const safeSteps = Array.isArray(steps) ? steps : [];
  const doneToolSteps = safeSteps.filter((s) => s.done && s.type === "tool_result");
  const isGenerating = safeSteps.some((s) => s.type === "generating");
  const activeStep = [...safeSteps].reverse().find((s) => !s.done);
  const inProgress = thinking || (!!activeStep && !isGenerating) || isGenerating;

  // Track elapsed seconds while in progress
  const startedAtRef = useRef<number | null>(null);
  const finishedAtRef = useRef<number | null>(null);
  const [, force] = useState(0);

  useEffect(() => {
    if (visible && startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
    if (!visible) {
      startedAtRef.current = null;
      finishedAtRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    if (!inProgress && startedAtRef.current !== null && finishedAtRef.current === null) {
      finishedAtRef.current = Date.now();
    }
  }, [inProgress]);

  useEffect(() => {
    if (!visible || !inProgress) return;
    const id = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [visible, inProgress]);

  // Auto-collapse when done; user can re-open
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (inProgress) setOpen(true);
    else setOpen(false);
  }, [inProgress]);

  const elapsedMs =
    startedAtRef.current !== null
      ? (finishedAtRef.current ?? Date.now()) - startedAtRef.current
      : 0;
  const elapsedSec = Math.max(1, Math.round(elapsedMs / 1000));

  const toolCount = doneToolSteps.length;
  const stepCount = safeSteps.filter((s) => s.type !== "generating").length;

  function getToolLabel(name: string): string {
    if (name === "search_web") return t("agentToolWebSearch");
    if (name === "fetch_url") return t("agentToolFetchUrl");
    if (name === "think") return t("agentToolReasoning");
    if (name === "search_notes") return t("agentToolSearchNotes");
    return name;
  }

  // One-line summary text
  const summaryLine = inProgress
    ? `${t("agentAnalyzing")}${toolCount > 0 ? ` · ${toolCount} ${toolCount === 1 ? "tool" : "tools"}` : ""} · ${elapsedSec}s`
    : `Done · ${stepCount} ${stepCount === 1 ? "step" : "steps"}${toolCount > 0 ? ` · ${toolCount} ${toolCount === 1 ? "source" : "sources"}` : ""} · ${elapsedSec}s`;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="agent-thinking"
          initial={{ opacity: 0, y: -4, height: 0 }}
          animate={{ opacity: 1, y: 0, height: "auto" }}
          exit={{ opacity: 0, y: -4, height: 0 }}
          transition={{ duration: 0.18 }}
          className="mx-auto w-full overflow-hidden md:max-w-3xl"
        >
          <div className="mb-3">
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className={cn(
                "group flex w-full items-center gap-2 rounded-lg border border-border/50 bg-muted/30 px-3 py-1.5 text-left transition-colors hover:bg-muted/50",
              )}
              aria-expanded={open}
              data-testid="agent-thinking-toggle"
            >
              {inProgress ? (
                <motion.div
                  className="h-3 w-3 shrink-0 rounded-full border-2 border-primary border-t-transparent"
                  animate={{ rotate: 360 }}
                  transition={{ duration: 0.85, repeat: Infinity, ease: "linear" }}
                />
              ) : (
                <CheckCircle2 size={13} className="shrink-0 text-green-500" />
              )}
              <span className="flex-1 truncate text-[12px] font-medium text-foreground/70">
                {summaryLine}
                {planTitle && (
                  <span className="ml-1.5 text-foreground/40"> — {planTitle}</span>
                )}
              </span>
              <ChevronDown
                size={13}
                className={cn(
                  "shrink-0 text-muted-foreground/60 transition-transform",
                  open && "rotate-180",
                )}
              />
            </button>

            <AnimatePresence initial={false}>
              {open && (safeSteps.length > 0 || activeStep) && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden"
                >
                  <div className="mt-1.5 space-y-1 rounded-lg border border-border/30 bg-background/40 px-3 py-2">
                    {doneToolSteps.map((step) => (
                      <div
                        key={step.id}
                        className="flex items-start gap-2 py-0.5"
                      >
                        <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-green-500/70" />
                        <ToolIcon icon={step.icon} size={12} />
                        <div className="min-w-0 flex-1">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {getToolLabel(step.name)}:
                          </span>
                          <span className="ml-1 text-[11px] text-foreground/70">
                            {step.summary}
                          </span>
                        </div>
                      </div>
                    ))}
                    {activeStep && !activeStep.done && (
                      <div className="flex items-start gap-2 py-0.5">
                        <motion.div
                          className="mt-0.5 h-3 w-3 shrink-0 rounded-full border-2 border-primary border-t-transparent"
                          animate={{ rotate: 360 }}
                          transition={{ duration: 0.85, repeat: Infinity, ease: "linear" }}
                        />
                        <ToolIcon icon={activeStep.icon} size={12} />
                        <span className="text-[11px] text-foreground/70">
                          {activeStep.summary}
                        </span>
                      </div>
                    )}
                    {isGenerating && (
                      <div className="flex items-center gap-2 py-0.5">
                        <Zap size={12} className="shrink-0 text-primary/70" />
                        <span className="text-[11px] text-foreground/70">
                          {t("agentWriting")}
                        </span>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
