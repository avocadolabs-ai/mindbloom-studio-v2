import { motion } from "framer-motion";
import { Check, Crown, Sparkles } from "lucide-react";
import { AppSidebar } from "@/components/AppSidebar";
import { SiteFooter } from "@/components/SiteFooter";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { getTiers } from "@/lib/pricing";
import { cn } from "@/lib/utils";

export default function PricingPage() {
  const { t, lang } = useI18n();
  const { isPro, openProLock } = useApp();
  const tiers = getTiers(lang);

  const labels: Record<string, string> = {
    free: t("pricingFreeName"),
    pro: t("pricingProName"),
    proplus: t("pricingProPlusName"),
  };
  const ctaLabels: Record<string, string> = {
    free: t("pricingFreeCTA"),
    pro: isPro ? t("pricingFreeCTA") : t("pricingProCTA"),
    proplus: t("pricingProPlusCTA"),
  };

  return (
    <div className="flex min-h-screen w-full bg-background">
      <AppSidebar />
      <main className="relative flex-1 overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-gradient-glow" />
        <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-8 px-5 py-8 md:px-10 md:py-12">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center"
          >
            <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-elevated/60 px-3 py-1 backdrop-blur">
              <Sparkles className="h-3 w-3 text-primary" />
              <span className="text-[11px] font-medium tracking-wide text-muted-foreground">
                {t("pricing")}
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {t("pricingTitle")}
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              {t("pricingSubtitle")}
            </p>
          </motion.div>

          <div className="grid gap-5 md:grid-cols-3">
            {tiers.map((tier, i) => (
              <motion.div
                key={tier.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 * i }}
                className={cn(
                  "bento-card relative flex flex-col overflow-visible",
                  tier.popular && "border-primary/40 shadow-glow"
                )}
                data-testid={`card-tier-${tier.id}`}
              >
                {tier.popular && (
                  <span className="absolute -top-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-primary px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary-foreground shadow-soft">
                    {t("pricingMostPopular")}
                  </span>
                )}
                <div className="mb-4 flex items-center gap-2">
                  {tier.id === "proplus" && (
                    <Crown className="h-4 w-4 text-primary" />
                  )}
                  <h3 className="text-base font-semibold tracking-tight">{labels[tier.id]}</h3>
                </div>
                <div className="mb-1 flex items-baseline gap-1">
                  <span className="text-3xl font-semibold tracking-tight text-foreground">
                    {tier.price}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {tier.id === "free" ? "" : t("pricingPerMonth")}
                  </span>
                </div>
                <ul className="mb-5 mt-4 space-y-2">
                  {tier.features.map((f, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-[13px] leading-6 text-foreground/90">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto">
                  {tier.id === "free" ? (
                    <Button variant="outline" disabled className="w-full" data-testid={`button-cta-${tier.id}`}>
                      {ctaLabels[tier.id]}
                    </Button>
                  ) : tier.id === "pro" ? (
                    <Button
                      onClick={() => openProLock()}
                      disabled={isPro}
                      className="w-full bg-gradient-primary text-primary-foreground hover:opacity-90 shadow-soft"
                      data-testid={`button-cta-${tier.id}`}
                    >
                      {ctaLabels[tier.id]}
                    </Button>
                  ) : (
                    <Button
                      className="w-full bg-gradient-primary text-primary-foreground hover:opacity-90 shadow-soft"
                      onClick={() => openProLock()}
                      data-testid={`button-cta-${tier.id}`}
                    >
                      {ctaLabels[tier.id]}
                    </Button>
                  )}
                </div>
              </motion.div>
            ))}
          </div>

          <SiteFooter />
        </div>
      </main>
    </div>
  );
}
