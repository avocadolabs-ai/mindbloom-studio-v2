import { createContext, useContext, useState, type ReactNode } from "react";

export type Scenario =
  | "smart_auto"
  | "deep_learn" | "url" | "photo" | "exam" | "inspire";

interface AppCtx {
  scenario: Scenario;
  setScenario: (s: Scenario) => void;
  isPro: boolean;
  setPro: (v: boolean) => void;
  proLockOpen: boolean;
  proLockReason: string | null;
  openProLock: (reason?: string) => void;
  closeProLock: () => void;
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  darkMood: "dark" | "calm" | "spooky";
  setDarkMood: (v: "dark" | "calm" | "spooky") => void;
  weeklyReportOpen: boolean;
  openWeeklyReport: () => void;
  closeWeeklyReport: () => void;
}

const Ctx = createContext<AppCtx | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [scenario, setScenario] = useState<Scenario>("smart_auto");
  const [isPro, setPro] = useState(false);
  const [proLockOpen, setProLockOpen] = useState(false);
  const [proLockReason, setProLockReason] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [darkMood, setDarkMood] = useState<"dark" | "calm" | "spooky">("dark");
  const [weeklyReportOpen, setWeeklyReportOpen] = useState(false);
  return (
    <Ctx.Provider
      value={{
        scenario,
        setScenario,
        isPro,
        setPro,
        proLockOpen,
        proLockReason,
        openProLock: (reason?: string) => {
          setProLockReason(reason ?? null);
          setProLockOpen(true);
        },
        closeProLock: () => {
          setProLockOpen(false);
          setProLockReason(null);
        },
        sidebarOpen,
        setSidebarOpen,
        sidebarCollapsed,
        setSidebarCollapsed,
        darkMood,
        setDarkMood,
        weeklyReportOpen,
        openWeeklyReport: () => setWeeklyReportOpen(true),
        closeWeeklyReport: () => setWeeklyReportOpen(false),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
