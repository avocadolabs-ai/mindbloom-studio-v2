import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ScrollText } from "lucide-react";
import { AppSidebar } from "@/components/AppSidebar";
import { SiteFooter } from "@/components/SiteFooter";
import { useI18n } from "@/lib/i18n";
import { getLegalDoc, LEGAL_LAST_UPDATED, type LegalDoc } from "@/lib/legal";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

export default function LegalPage() {
  const { t, lang } = useI18n();
  const location = useLocation();
  const [tab, setTab] = useState<LegalDoc>("tos");

  useEffect(() => {
    const hash = location.hash.replace("#", "");
    if (hash === "privacy" || hash === "refund" || hash === "tos") {
      setTab(hash as LegalDoc);
    }
  }, [location.hash]);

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
              <ScrollText className="h-5 w-5 text-primary-foreground" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{t("legal")}</h1>
              <p className="text-xs text-muted-foreground">
                {t("legalLastUpdated")}: {LEGAL_LAST_UPDATED}
              </p>
            </div>
          </motion.div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as LegalDoc)}>
            <TabsList className="w-full">
              <TabsTrigger value="tos" data-testid="tab-tos" className="flex-1">{t("legalToS")}</TabsTrigger>
              <TabsTrigger value="privacy" data-testid="tab-privacy" className="flex-1">{t("legalPrivacy")}</TabsTrigger>
              <TabsTrigger value="refund" data-testid="tab-refund" className="flex-1">{t("legalRefund")}</TabsTrigger>
            </TabsList>
            {(["tos", "privacy", "refund"] as LegalDoc[]).map((d) => (
              <TabsContent key={d} value={d} className="mt-5">
                <div className="bento-card prose-mb">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {getLegalDoc(d, lang)}
                  </ReactMarkdown>
                </div>
              </TabsContent>
            ))}
          </Tabs>

          <SiteFooter />
        </div>
      </main>
    </div>
  );
}
