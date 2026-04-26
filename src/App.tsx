import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/ThemeProvider";
import { I18nProvider } from "@/lib/i18n";
import { AppProvider } from "@/lib/store";
import { AuthProvider } from "@/lib/auth";
import { ProLockDialog } from "@/components/ProLockDialog";
import { CommandPalette } from "@/components/CommandPalette";
import { ShortcutsDialog } from "@/components/ShortcutsDialog";
import { trackReferral } from "@/lib/api";
import Index from "./pages/Index.tsx";
import HistoryPage from "./pages/HistoryPage.tsx";
import PricingPage from "./pages/PricingPage.tsx";
import LegalPage from "./pages/LegalPage.tsx";
import InvitePage from "./pages/InvitePage.tsx";
import ExamPage from "./pages/ExamPage.tsx";
import NotesPage from "./pages/NotesPage.tsx";
import ReviewPage from "./pages/ReviewPage.tsx";
import NotFound from "./pages/NotFound.tsx";

const queryClient = new QueryClient();

function ReferralCatcher() {
  const loc = useLocation();
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("ref");
    if (!ref) return;
    // Fire-and-forget; backend ignores self-refers and double-attribution.
    trackReferral(ref).catch(() => {});
    // Strip the ref param from the URL so it doesn't keep refiring.
    params.delete("ref");
    const qs = params.toString();
    const url = window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash;
    window.history.replaceState({}, "", url);
  }, [loc.pathname]);
  return null;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <I18nProvider>
        <AuthProvider>
        <AppProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrowserRouter>
              <ReferralCatcher />
              <Routes>
                <Route path="/" element={<Index />} />
                <Route path="/history" element={<HistoryPage />} />
                <Route path="/pricing" element={<PricingPage />} />
                <Route path="/invite" element={<InvitePage />} />
                <Route path="/exam" element={<ExamPage />} />
                <Route path="/notes" element={<NotesPage />} />
                <Route path="/review" element={<ReviewPage />} />
                <Route path="/legal" element={<LegalPage />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
              <ProLockDialog />
              <CommandPalette />
              <ShortcutsDialog />
            </BrowserRouter>
          </TooltipProvider>
        </AppProvider>
        </AuthProvider>
      </I18nProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
