import { Link } from "react-router-dom";
import { useI18n } from "@/lib/i18n";

export function SiteFooter() {
  const { t } = useI18n();
  return (
    <footer className="mt-8 border-t border-border/40 px-5 py-6 md:px-10">
      <div className="mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-3 text-[11px] text-muted-foreground/80 sm:flex-row">
        <span data-testid="text-built-by">© MindBloom · {t("builtBy")}</span>
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link to="/pricing" className="hover:text-foreground" data-testid="link-footer-pricing">
            {t("pricing")}
          </Link>
          <Link to="/legal#tos" className="hover:text-foreground" data-testid="link-footer-tos">
            {t("legalToS")}
          </Link>
          <Link to="/legal#privacy" className="hover:text-foreground" data-testid="link-footer-privacy">
            {t("legalPrivacy")}
          </Link>
          <Link to="/legal#refund" className="hover:text-foreground" data-testid="link-footer-refund">
            {t("legalRefund")}
          </Link>
          <Link to="/invite" className="hover:text-foreground" data-testid="link-footer-invite">
            {t("invite")}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
