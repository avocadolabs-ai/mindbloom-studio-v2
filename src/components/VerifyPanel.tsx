import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShieldCheck, ShieldAlert, ShieldX, ChevronDown, ChevronUp,
  Lightbulb, Loader2, Crown, Info, ExternalLink, Globe, Ban,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { verifyContent, ApiError, type VerifyClaim } from "@/lib/api";
import { cn } from "@/lib/utils";

type Verdict = "accurate" | "uncertain" | "inaccurate";

const VERDICT_CONFIG: Record<Verdict, {
  icon: typeof ShieldCheck;
  labelKey: "verifyAccurate" | "verifyUncertain" | "verifyInaccurate";
  bg: string;
  border: string;
  text: string;
  iconColor: string;
}> = {
  accurate: {
    icon: ShieldCheck,
    labelKey: "verifyAccurate",
    bg: "bg-emerald-500/8 dark:bg-emerald-500/10",
    border: "border-emerald-500/25",
    text: "text-emerald-700 dark:text-emerald-400",
    iconColor: "text-emerald-500",
  },
  uncertain: {
    icon: ShieldAlert,
    labelKey: "verifyUncertain",
    bg: "bg-amber-500/8 dark:bg-amber-500/10",
    border: "border-amber-500/25",
    text: "text-amber-700 dark:text-amber-400",
    iconColor: "text-amber-500",
  },
  inaccurate: {
    icon: ShieldX,
    labelKey: "verifyInaccurate",
    bg: "bg-red-500/8 dark:bg-red-500/10",
    border: "border-red-500/25",
    text: "text-red-700 dark:text-red-400",
    iconColor: "text-red-500",
  },
};

function ClaimCard({ claim, index }: { claim: VerifyClaim; index: number }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const verdict = (claim.verdict ?? "uncertain") as Verdict;
  const cfg = VERDICT_CONFIG[verdict] ?? VERDICT_CONFIG.uncertain;
  const Icon = cfg.icon;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.08 }}
      className={cn("rounded-xl border p-3.5 transition-colors", cfg.bg, cfg.border)}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-2.5 text-left"
        data-testid={`button-verify-claim-${index}`}
      >
        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", cfg.iconColor)} />
        <div className="min-w-0 flex-1">
          <span className={cn(
            "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border",
            cfg.text, cfg.bg, cfg.border
          )}>
            {t(cfg.labelKey)}
          </span>
          <p className="mt-1.5 text-[13px] font-medium leading-snug text-foreground">
            {claim.claim}
          </p>
        </div>
        <span className="mt-0.5 shrink-0 text-muted-foreground">
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <p className="mt-2.5 pl-6 text-[12.5px] leading-relaxed text-muted-foreground">
              {claim.explanation}
            </p>

            {claim.tip && (
              <div className="mt-2 flex items-start gap-1.5 pl-6">
                <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
                <p className="text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-400">
                  <span className="font-semibold">{t("verifyTip")}: </span>
                  {claim.tip}
                </p>
              </div>
            )}

            {claim.sources && claim.sources.length > 0 && (
              <div className="mt-2.5 flex flex-col gap-1 pl-6">
                {claim.sources.map((src, i) => (
                  <a
                    key={i}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`link-verify-source-${index}-${i}`}
                    className="inline-flex items-center gap-1 text-[11px] text-primary/70 hover:text-primary transition-colors underline-offset-2 hover:underline truncate max-w-full"
                  >
                    <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">{src.title || src.url}</span>
                  </a>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

interface VerifyPanelProps {
  text: string;
  lang: string;
}

export function VerifyPanel({ text, lang }: VerifyPanelProps) {
  const { t } = useI18n();
  const { isPro, openProLock } = useApp();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [claims, setClaims] = useState<VerifyClaim[] | null>(null);
  const [webSearch, setWebSearch] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleVerify = async () => {
    if (!isPro) { openProLock("verify"); return; }
    if (!text.trim()) return;

    // Toggle close if results already showing
    if (open && claims) { setOpen(false); return; }

    setOpen(true);
    if (claims) return; // cached — just re-open

    setLoading(true);
    setError(null);
    setLimitReached(false);
    try {
      const res = await verifyContent(text, lang);
      setClaims(res.claims ?? []);
      setWebSearch(res.web_search ?? false);
      if (res.verify_calls_remaining !== undefined) setRemaining(res.verify_calls_remaining);
      if (res.verify_daily_limit !== undefined) setDailyLimit(res.verify_daily_limit);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        setLimitReached(true);
        setOpen(true);
      } else {
        setError((e as Error).message ?? "Verification failed");
      }
    } finally {
      setLoading(false);
    }
  };

  const accurate = claims?.filter((c) => c.verdict === "accurate").length ?? 0;
  const uncertain = claims?.filter((c) => c.verdict === "uncertain").length ?? 0;
  const inaccurate = claims?.filter((c) => c.verdict === "inaccurate").length ?? 0;

  const quotaLabel = remaining !== null && dailyLimit !== null
    ? t("verifyQuotaLeft").replace("{n}", String(remaining))
    : null;

  return (
    <div className="mt-4 border-t border-border/40 pt-4">
      {/* Trigger button row */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleVerify}
          data-testid="button-verify"
          disabled={limitReached}
          className={cn(
            "flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-all",
            limitReached
              ? "cursor-not-allowed border-border/40 text-muted-foreground/50"
              : open
                ? "border-primary/40 bg-primary/8 text-primary"
                : "border-border/60 bg-transparent text-muted-foreground hover:border-primary/30 hover:text-foreground"
          )}
        >
          {limitReached
            ? <Ban className="h-3.5 w-3.5" />
            : <ShieldCheck className="h-3.5 w-3.5" />
          }
          {t("verifyBtn")}
          {!isPro && <Crown className="h-2.5 w-2.5 text-amber-500" />}
          {claims && !limitReached && (
            <span className="ml-1 flex items-center gap-1">
              {accurate > 0 && (
                <span className="rounded-full bg-emerald-500/15 px-1.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                  {accurate}✓
                </span>
              )}
              {uncertain > 0 && (
                <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                  {uncertain}?
                </span>
              )}
              {inaccurate > 0 && (
                <span className="rounded-full bg-red-500/15 px-1.5 text-[10px] font-bold text-red-600 dark:text-red-400">
                  {inaccurate}✗
                </span>
              )}
            </span>
          )}
        </button>

        {/* Remaining quota pill */}
        {quotaLabel && !limitReached && (
          <span
            data-testid="text-verify-quota"
            className={cn(
              "rounded-full px-2 py-0.5 text-[10px] font-medium",
              remaining === 0
                ? "bg-red-500/10 text-red-500"
                : remaining === 1
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : "bg-muted text-muted-foreground"
            )}
          >
            {quotaLabel}
          </span>
        )}
      </div>

      {/* Panel */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="verify-panel"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22 }}
            className="overflow-hidden"
          >
            <div className="mt-3 space-y-2.5">
              {loading ? (
                <div className="flex items-center gap-2.5 py-6 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  {t("verifyLoading")}
                </div>
              ) : limitReached ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-red-500/20 bg-red-500/6 px-4 py-3.5">
                  <Ban className="h-4 w-4 shrink-0 text-red-500" />
                  <p className="text-[12.5px] text-red-600 dark:text-red-400">
                    {t("verifyLimitReached")}
                  </p>
                </div>
              ) : error ? (
                <p className="py-3 text-sm text-red-500">{error}</p>
              ) : claims && claims.length > 0 ? (
                <>
                  {claims.map((c, i) => (
                    <ClaimCard key={i} claim={c} index={i} />
                  ))}

                  {/* Disclaimer */}
                  <div className="flex items-start gap-1.5 pt-1">
                    {webSearch
                      ? <Globe className="mt-0.5 h-3 w-3 shrink-0 text-primary/50" />
                      : <Info className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground/50" />
                    }
                    <p className="text-[10.5px] leading-relaxed text-muted-foreground/60">
                      {webSearch ? t("verifyDisclaimerWeb") : t("verifyDisclaimer")}
                    </p>
                  </div>
                </>
              ) : (
                <p className="py-3 text-sm text-muted-foreground">{t("verifyEmpty")}</p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
