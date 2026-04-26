import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Gift, Copy, Check } from "lucide-react";
import { AppSidebar } from "@/components/AppSidebar";
import { SiteFooter } from "@/components/SiteFooter";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { fetchInviteStats, getUserId } from "@/lib/api";
import { toast } from "sonner";

export default function InvitePage() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const { data } = useQuery({ queryKey: ["/api/invite/stats"], queryFn: fetchInviteStats });

  const inviteLink = useMemo(() => {
    const uid = getUserId();
    if (typeof window === "undefined") return `?ref=${uid}`;
    const url = new URL(window.location.origin);
    url.searchParams.set("ref", uid);
    return url.toString();
  }, []);

  const onCopy = async () => {
    await navigator.clipboard.writeText(inviteLink);
    setCopied(true);
    toast.success(t("inviteLinkCopied"));
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex min-h-screen w-full bg-background">
      <AppSidebar />
      <main className="relative flex-1 overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[300px] bg-gradient-glow" />
        <div className="relative mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-8 md:px-10 md:py-12">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-3"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary shadow-glow">
              <Gift className="h-5 w-5 text-primary-foreground" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{t("inviteTitle")}</h1>
              <p className="text-xs text-muted-foreground">{t("inviteSubtitle")}</p>
            </div>
          </motion.div>

          <div className="bento-card">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {t("inviteLinkLabel")}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code
                className="flex-1 truncate rounded-md bg-secondary px-3 py-2 font-mono text-[12.5px] text-foreground"
                data-testid="text-invite-link"
              >
                {inviteLink}
              </code>
              <Button
                onClick={onCopy}
                className="gap-1.5 bg-gradient-primary text-primary-foreground hover:opacity-90"
                data-testid="button-copy-invite"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {t("inviteCopyLink")}
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="bento-card text-center">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("inviteThisMonth")}
              </p>
              <p className="text-2xl font-semibold text-foreground" data-testid="text-invite-month">
                {data?.month_count ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {t("inviteCap")}: {data?.month_cap ?? 5}
              </p>
            </div>
            <div className="bento-card text-center">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("inviteAllTime")}
              </p>
              <p className="text-2xl font-semibold text-foreground" data-testid="text-invite-total">
                {data?.all_time ?? 0}
              </p>
            </div>
            <div className="bento-card text-center">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("inviteCap")}
              </p>
              <p className="text-2xl font-semibold text-foreground">{data?.month_cap ?? 5}</p>
            </div>
          </div>

          <SiteFooter />
        </div>
      </main>
    </div>
  );
}
