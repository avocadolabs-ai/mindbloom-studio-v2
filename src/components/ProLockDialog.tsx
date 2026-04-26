import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Crown, Check, X, Sparkles, Infinity, Zap, Languages, Loader2, Wallet, CreditCard, WrenchIcon, Info } from "lucide-react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useApp } from "@/lib/store";
import { useI18n } from "@/lib/i18n";
import { isPaddleConfigured, openCheckout } from "@/lib/paddle";
import { CryptoPayDialog } from "@/components/CryptoPayDialog";
import { fetchUsage, formatTimeUntilReset, type UsageInfo } from "@/lib/api";

const proFeatures = [
  { icon: Infinity, zh: "每日 30 次生成", en: "30 generations per day" },
  { icon: Zap,      zh: "更高级 AI 模型（快速版）", en: "Advanced AI model (fast)" },
  { icon: Languages,zh: "Markdown / PDF 无水印导出", en: "Markdown / PDF without watermark" },
  { icon: Sparkles, zh: "长文档支持", en: "Long-document support" },
];

const proPlusFeatures = [
  { icon: Infinity, zh: "每日 50 次生成", en: "50 generations per day" },
  { icon: Zap,      zh: "多模态 / 长视频 / 大 PDF 自动顶级模型", en: "Top-tier model for photos, long videos & big PDFs" },
  { icon: Sparkles, zh: "每日 20 次「高级模型深度解答」", en: "20 premium deep-answer credits per day" },
  { icon: Languages,zh: "Anki 导出 · 每周学习报告 PDF", en: "Anki export · Weekly study report PDF" },
];

type Plan = "pro" | "proplus";

export function ProLockDialog() {
  const { proLockOpen, proLockReason, closeProLock, setPro } = useApp();
  const { t, lang } = useI18n();
  const [checking, setChecking] = useState(false);
  const [cryptoOpen, setCryptoOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<Plan>("pro");

  const { data: usage } = useQuery<UsageInfo>({
    queryKey: ["/api/usage"],
    queryFn: fetchUsage,
    staleTime: 5_000,
  });
  const resetIn = formatTimeUntilReset(usage?.reset_at);

  const isZh = lang === "zh";
  const features = selectedPlan === "pro" ? proFeatures : proPlusFeatures;
  const price = selectedPlan === "pro" ? "$12.9" : "$19.9";
  const planLabel = selectedPlan === "pro"
    ? (isZh ? "Pro" : "Pro")
    : (isZh ? "Pro Plus" : "Pro Plus");

  const reasonBannerKey = proLockReason
    ? (`proLockReason_${proLockReason}` as Parameters<typeof t>[0])
    : null;
  const reasonBanner = reasonBannerKey
    ? t(reasonBannerKey).replace("{t}", resetIn)
    : null;

  const handleUpgrade = async () => {
    if (checking) return;
    if (!isPaddleConfigured()) {
      toast.message(t("checkoutMissingConfig"));
      setPro(true);
      closeProLock();
      return;
    }
    setChecking(true);
    try {
      const opened = await openCheckout({
        onSuccess: () => {
          toast.success(t("checkoutSuccess"));
          setPro(true);
          closeProLock();
        },
        onClose: () => toast.message(t("checkoutClosed")),
        onError: (e) => {
          console.error("paddle error", e);
          toast.error("Checkout error");
        },
      });
      if (!opened) {
        toast.error(t("checkoutMissingConfig"));
      } else {
        toast.message(t("checkoutOpening"));
      }
    } catch (e) {
      toast.error((e as Error).message || "Checkout failed");
    } finally {
      setChecking(false);
    }
  };

  return (
    <AnimatePresence>
      {proLockOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={closeProLock}
            className="fixed inset-0 z-50 bg-background/40 backdrop-blur-md"
          />

          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: "spring", stiffness: 320, damping: 28 }}
              className="pointer-events-auto relative w-full max-w-md overflow-hidden rounded-2xl border border-border/70 bg-surface-elevated/95 backdrop-blur-2xl shadow-elevated"
            >
              <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[120%] -translate-x-1/2 bg-gradient-glow" />
              <div className="pointer-events-none absolute inset-0 bg-gradient-mesh opacity-60" />

              <button
                onClick={closeProLock}
                className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="relative px-7 pt-8 pb-7">
                {/* Context reason banner */}
                {reasonBanner && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className="mb-4 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2"
                    data-testid="text-prolock-reason"
                  >
                    <Info className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span className="text-xs text-amber-700 dark:text-amber-400">{reasonBanner}</span>
                  </motion.div>
                )}

                {/* Icon */}
                <motion.div
                  initial={{ scale: 0.5, rotate: -10 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ delay: 0.1, type: "spring", stiffness: 260, damping: 18 }}
                  className="mb-4 flex justify-center"
                >
                  <div className="relative">
                    <div className="absolute inset-0 rounded-2xl bg-primary/40 blur-2xl animate-pulse-glow" />
                    <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-primary shadow-glow">
                      <Crown className="h-7 w-7 text-primary-foreground" strokeWidth={2.2} />
                    </div>
                  </div>
                </motion.div>

                {/* Plan toggle */}
                <div className="mb-4 flex gap-2 rounded-xl border border-border/50 bg-background/40 p-1">
                  {(["pro", "proplus"] as Plan[]).map((plan) => (
                    <button
                      key={plan}
                      onClick={() => setSelectedPlan(plan)}
                      data-testid={`button-plan-${plan}`}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition-all ${
                        selectedPlan === plan
                          ? "bg-gradient-primary text-primary-foreground shadow-glow"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {plan === "pro" ? (isZh ? "Pro — $12.9/月" : "Pro — $12.9/mo") : (isZh ? "Pro Plus — $19.9/月" : "Pro Plus — $19.9/mo")}
                    </button>
                  ))}
                </div>

                {/* Price display */}
                <div className="mb-1 flex items-center justify-center gap-2">
                  <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-primary">
                    {planLabel.toUpperCase()}
                  </span>
                </div>
                <h2 className="text-center text-xl font-semibold tracking-tight text-foreground">
                  {isZh ? `解锁 MindBloom ${planLabel}` : `Unlock MindBloom ${planLabel}`}
                </h2>
                <p className="mx-auto mt-1 max-w-sm text-center text-sm leading-relaxed text-muted-foreground">
                  {t("proLockDesc")}
                </p>

                {/* Features */}
                <AnimatePresence mode="wait">
                  <motion.ul
                    key={selectedPlan}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="mt-5 space-y-2"
                  >
                    {features.map((f, i) => (
                      <motion.li
                        key={i}
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: i * 0.05 }}
                        className="flex items-center gap-3 rounded-lg border border-border/50 bg-background/40 px-3 py-2"
                      >
                        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10">
                          <f.icon className="h-3.5 w-3.5 text-primary" strokeWidth={2.4} />
                        </div>
                        <span className="text-sm font-medium text-foreground">
                          {isZh ? f.zh : f.en}
                        </span>
                        <Check className="ml-auto h-4 w-4 shrink-0 text-primary" strokeWidth={2.5} />
                      </motion.li>
                    ))}
                  </motion.ul>
                </AnimatePresence>

                {/* Price badge */}
                <div className="mt-4 flex items-center justify-center gap-1">
                  <span className="text-2xl font-bold text-foreground">{price}</span>
                  <span className="text-sm text-muted-foreground">{isZh ? "/月" : "/month"}</span>
                </div>

                {/* Actions */}
                <div className="mt-4 flex flex-col gap-2">
                  <Button
                    disabled
                    data-testid="button-pay-card"
                    className="h-10 w-full gap-2 bg-gradient-primary text-sm font-semibold text-primary-foreground shadow-glow opacity-50 cursor-not-allowed"
                  >
                    <CreditCard className="h-3.5 w-3.5 shrink-0" />
                    {t("payWithCard")}
                    <span className="ml-auto flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-medium">
                      <WrenchIcon className="h-2.5 w-2.5" />
                      {t("cardMaintenance")}
                    </span>
                  </Button>
                  <div className="relative">
                    <span className="absolute -top-2.5 right-3 z-10 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-sm">
                      SALE −20%
                    </span>
                    <Button
                      onClick={() => setCryptoOpen(true)}
                      variant="outline"
                      data-testid="button-pay-crypto"
                      className="h-10 w-full gap-2 border-red-500/40 text-sm font-semibold hover:border-red-500/60"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      {t("payWithCrypto")} ({selectedPlan === "pro" ? "$10.32" : "$15.92"})
                    </Button>
                  </div>
                  <Button
                    onClick={closeProLock}
                    variant="ghost"
                    data-testid="button-prolock-later"
                    className="h-9 w-full text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    {t("later")}
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>

          <CryptoPayDialog open={cryptoOpen} onClose={() => setCryptoOpen(false)} initialPlan={selectedPlan} />
        </>
      )}
    </AnimatePresence>
  );
}
