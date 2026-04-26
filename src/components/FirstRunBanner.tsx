import { useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Sparkles, MessageCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface FirstRunBannerProps {
  onTryExample: (prompt: string) => void;
  onDismiss: () => void;
}

export function FirstRunBanner({ onTryExample, onDismiss }: FirstRunBannerProps) {
  const { t } = useI18n();

  const handleTryExample = () => {
    const example = t("onboardingExample");
    onDismiss();
    onTryExample(example);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -10, height: 0 }}
      animate={{ opacity: 1, y: 0, height: "auto" }}
      exit={{ opacity: 0, y: -10, height: 0 }}
      transition={{ duration: 0.3 }}
      className="mx-auto w-full md:max-w-3xl overflow-hidden"
      data-testid="first-run-banner"
    >
      <div className="relative rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/5 via-surface-elevated/80 to-violet-500/5 px-5 py-4 shadow-soft backdrop-blur">
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          data-testid="button-dismiss-intro"
          className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground/50 transition-colors hover:bg-muted/40 hover:text-muted-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>

        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-primary shadow-glow">
            <Sparkles className="h-4 w-4 text-primary-foreground" />
          </div>
          <div className="min-w-0 flex-1 pr-4">
            <p className="text-[14px] font-semibold text-foreground">{t("onboardingTitle")}</p>
            <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{t("onboardingSubtitle")}</p>
          </div>
        </div>

        <div className="mt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={handleTryExample}
            data-testid="button-intro-try-example"
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-primary px-4 py-2 text-[12px] font-semibold text-primary-foreground shadow-soft transition-opacity hover:opacity-90"
          >
            {t("onboardingTryExample")}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            data-testid="button-intro-start-own"
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/60 bg-background px-4 py-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
          >
            {t("onboardingStartOwn")}
          </button>
        </div>
      </div>
    </motion.div>
  );
}

interface TipBubbleProps {
  visible: boolean;
  onDismiss: () => void;
}

export function TipBubble({ visible, onDismiss }: TipBubbleProps) {
  const { t } = useI18n();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (visible) {
      timerRef.current = setTimeout(() => {
        onDismiss();
      }, 8000);
    }
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [visible, onDismiss]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="tip-bubble"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.25 }}
          className="mx-auto w-full md:max-w-3xl"
          data-testid="tip-bubble"
        >
          <div className="flex items-center gap-2.5 rounded-xl border border-primary/15 bg-primary/5 px-4 py-2.5 backdrop-blur">
            <MessageCircle className="h-3.5 w-3.5 shrink-0 text-primary" />
            <p className="flex-1 text-[12px] leading-relaxed text-muted-foreground">{t("onboardingTip")}</p>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss tip"
              data-testid="button-dismiss-tip"
              className="shrink-0 text-muted-foreground/40 transition-colors hover:text-muted-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
