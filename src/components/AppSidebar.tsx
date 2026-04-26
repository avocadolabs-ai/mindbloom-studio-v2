import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link, useLocation } from "react-router-dom";
import {
  Sparkles,
  PenLine,
  History,
  Gift,
  CreditCard,
  Crown,
  Languages,
  Sun,
  Moon,
  Monitor,
  Ghost,
  Wind,
  PanelLeftClose,
  PanelLeftOpen,
  Brain,
  Trash2,
  GraduationCap,
  BookOpen,
  RotateCcw,
  CalendarDays,
  UserCircle2,
  LogOut,
  X,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { useI18n, useSlogan } from "@/lib/i18n";
import { ALL_LANGS, LANG_NATIVE_KEYS, type Lang } from "@/lib/i18n.constants";
import { useApp } from "@/lib/store";
import { useAuth } from "@/lib/auth";
import { fetchUsage, fetchReviewDue, type UsageInfo } from "@/lib/api";
import { WeeklyReportDialog } from "@/components/WeeklyReportDialog";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

interface MemoryData {
  topics: string[];
  goals: string[];
  session_count: number;
  updated_at: number;
}

// ─── Memory drawer (sheet) ──────────────────────────────────────────────
function MemoryDrawer({
  open,
  onOpenChange,
  memory,
  onClear,
  clearing,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  memory: MemoryData | undefined;
  onClear: () => void;
  clearing: boolean;
}) {
  const topics = memory?.topics ?? [];
  const goals = memory?.goals ?? [];
  const sessionCount = memory?.session_count ?? 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" className="w-[340px] sm:w-[380px] p-0 flex flex-col">
        <SheetHeader className="px-5 pt-6 pb-4 border-b border-border/60">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12">
              <Brain className="h-4 w-4 text-primary" />
            </div>
            <div className="flex-1 text-left">
              <SheetTitle className="text-base">Memory</SheetTitle>
              <SheetDescription className="text-xs">
                What the agent remembers about you
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 scroll-thin">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                Topics
              </p>
              <p className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
                {topics.length}
              </p>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                Sessions
              </p>
              <p className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
                {sessionCount}
              </p>
            </div>
          </div>

          {topics.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                Topics you've explored
              </p>
              <div className="flex flex-wrap gap-1.5">
                {topics.map((t, i) => (
                  <span
                    key={`${t}-${i}`}
                    className="inline-flex items-center rounded-full bg-primary/8 border border-primary/15 px-2 py-0.5 text-[11px] text-foreground/80"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}

          {goals.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                Goals
              </p>
              <ul className="space-y-1.5 text-xs text-foreground/80">
                {goals.map((g, i) => (
                  <li key={`${g}-${i}`} className="flex gap-2">
                    <span className="text-muted-foreground">·</span>
                    <span className="leading-relaxed">{g}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {topics.length === 0 && goals.length === 0 && (
            <p className="text-xs text-muted-foreground/80 leading-relaxed">
              The agent will start remembering your topics and goals after a few
              conversations. Memory is stored locally for your account.
            </p>
          )}
        </div>

        <div className="border-t border-border/60 px-5 py-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onClear}
            disabled={clearing || (topics.length === 0 && sessionCount === 0)}
            className="w-full justify-center gap-2 text-xs text-muted-foreground hover:text-destructive"
            data-testid="button-clear-memory"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear memory
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── Compact bottom bar (lang + theme + user) ───────────────────────────
function BottomBar({ collapsed }: { collapsed: boolean }) {
  const { t, lang, setLang } = useI18n();
  const { theme, setTheme } = useTheme();
  const { darkMood, setDarkMood } = useApp();
  const { user, signOut } = useAuth();

  const isLight = theme === "light";
  const isSystem = theme === "system";
  const isDark = theme === "dark" && darkMood === "dark";
  const isCalm = theme === "dark" && darkMood === "calm";
  const isSpooky = theme === "dark" && darkMood === "spooky";
  const themeLabel = theme === "light"
    ? "Light"
    : theme === "system"
      ? "System"
      : darkMood === "calm"
        ? "Calm"
        : darkMood === "spooky"
          ? "Spooky"
          : "Dark";

  const avatarLetters = user?.displayName
    ? user.displayName.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase()
    : user?.email?.[0]?.toUpperCase() ?? "?";

  const triggerAccountDialog = () => {
    const el = document.querySelector<HTMLElement>('[data-testid="button-user-account"]');
    el?.click();
  };

  return (
    <div
      className={cn(
        "flex items-center gap-1",
        collapsed && "flex-col"
      )}
    >
      {/* Lang */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-sidebar-foreground hover:bg-sidebar-accent"
            data-testid="button-lang-dropdown"
            aria-label={`Language ${t(LANG_NATIVE_KEYS[lang])}`}
          >
            <Languages className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-36">
          {ALL_LANGS.map((l: Lang) => (
            <DropdownMenuItem
              key={l}
              onClick={() => setLang(l)}
              data-testid={`menu-lang-${l}`}
            >
              {t(LANG_NATIVE_KEYS[l])}
              {lang === l && <span className="ml-auto text-muted-foreground">·</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Theme */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-sidebar-foreground hover:bg-sidebar-accent"
            aria-label={`Theme ${themeLabel}`}
            data-testid="button-theme-dropdown"
          >
            {isLight ? (
              <Sun className="h-3.5 w-3.5" />
            ) : isSystem ? (
              <Monitor className="h-3.5 w-3.5" />
            ) : isCalm ? (
              <Wind className="h-3.5 w-3.5" />
            ) : isSpooky ? (
              <Ghost className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-36">
          <DropdownMenuItem onClick={() => { setTheme("light"); document.documentElement.removeAttribute("data-mood"); }}>
            <Sun className="mr-2 h-3.5 w-3.5" /> Light {isLight ? "·" : ""}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => { setTheme("dark"); setDarkMood("dark"); document.documentElement.setAttribute("data-mood", "dark"); }}>
            <Moon className="mr-2 h-3.5 w-3.5" /> Dark {isDark ? "·" : ""}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => { setTheme("dark"); setDarkMood("calm"); document.documentElement.setAttribute("data-mood", "calm"); }}>
            <Wind className="mr-2 h-3.5 w-3.5" /> Calm {isCalm ? "·" : ""}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => { setTheme("dark"); setDarkMood("spooky"); document.documentElement.setAttribute("data-mood", "spooky"); }}>
            <Ghost className="mr-2 h-3.5 w-3.5" /> Spooky {isSpooky ? "·" : ""}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => { setTheme("system"); document.documentElement.removeAttribute("data-mood"); }}>
            <Monitor className="mr-2 h-3.5 w-3.5" /> Automatic {isSystem ? "·" : ""}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* User avatar */}
      {user ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="flex h-8 w-8 items-center justify-center rounded-full border border-border/50 bg-sidebar-accent/40 text-sidebar-foreground hover:bg-sidebar-accent overflow-hidden transition-colors"
              data-testid="button-sidebar-user"
              aria-label="Account"
            >
              {user.photoURL ? (
                <img src={user.photoURL} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-[10px] font-bold">{avatarLetters}</span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <div className="px-2 py-1.5 text-xs">
              <p className="truncate font-medium text-foreground">
                {user.displayName || user.email?.split("@")[0]}
              </p>
              {user.email && (
                <p className="truncate text-[10px] text-muted-foreground">
                  {user.email}
                </p>
              )}
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => { void signOut(); }} data-testid="menu-signout">
              <LogOut className="mr-2 h-3.5 w-3.5" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-sidebar-foreground hover:bg-sidebar-accent"
          onClick={triggerAccountDialog}
          aria-label="Sign in"
          data-testid="button-sidebar-signin"
        >
          <UserCircle2 className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}

// ─── Nav config ─────────────────────────────────────────────────────────
const primaryNav = [
  { to: "/", icon: PenLine, key: "newDraft" as const },
  { to: "/notes", icon: BookOpen, key: "notesTitle" as const },
  { to: "/review", icon: RotateCcw, key: "reviewTitle" as const },
  { to: "/history", icon: History, key: "history" as const },
  { to: "/exam", icon: GraduationCap, key: "examTitle" as const },
];
const secondaryNav = [
  { to: "/pricing", icon: CreditCard, key: "pricing" as const },
  { to: "/invite", icon: Gift, key: "invite" as const },
];

export function AppSidebar() {
  const { t } = useI18n();
  const { tagline } = useSlogan();
  const {
    sidebarOpen,
    setSidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    openWeeklyReport,
    weeklyReportOpen,
    closeWeeklyReport,
  } = useApp();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [memoryOpen, setMemoryOpen] = useState(false);

  const { data: usageData } = useQuery<UsageInfo>({
    queryKey: ["/api/usage"],
    queryFn: fetchUsage,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const { data: reviewDueData } = useQuery({
    queryKey: ["/api/review/due"],
    queryFn: fetchReviewDue,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const { data: memoryData } = useQuery<MemoryData>({
    queryKey: ["/api/memory"],
    queryFn: () => fetch("/api/memory").then((r) => r.json()),
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
  const clearMemory = useMutation({
    mutationFn: () => fetch("/api/memory", { method: "DELETE" }).then((r) => r.json()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/memory"] });
      toast.success("Memory cleared");
      setMemoryOpen(false);
    },
  });

  const reviewDueCount = reviewDueData?.count ?? 0;
  const memoryTopicCount = memoryData?.topics?.length ?? 0;
  const isProPlus = (usageData as (UsageInfo & { tier?: string }) | undefined)?.tier === "proplus";

  const renderNavItem = (
    item: { to: string; icon: typeof PenLine; key: "newDraft" | "history" | "notesTitle" | "examTitle" | "reviewTitle" | "pricing" | "invite" },
    onClick?: () => void,
  ) => {
    const active = location.pathname === item.to;
    const showReviewBadge = item.to === "/review" && reviewDueCount > 0;
    const showMemoryBadge = item.to === "/" && memoryTopicCount > 0;
    return (
      <Link
        to={item.to}
        onClick={onClick}
        data-testid={`link-${item.key}`}
        className={cn(
          "group relative flex w-full items-center rounded-lg py-2 text-sm font-medium transition-all",
          sidebarCollapsed ? "justify-center px-0" : "gap-2.5 px-3",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
        )}
      >
        <span className="relative inline-flex">
          <item.icon className="h-4 w-4" strokeWidth={2} />
          {showReviewBadge && sidebarCollapsed && (
            <span
              className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-destructive ring-2 ring-sidebar"
              aria-label={`${reviewDueCount} due`}
            />
          )}
          {showMemoryBadge && sidebarCollapsed && (
            <span
              className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-primary ring-2 ring-sidebar"
              aria-label={`${memoryTopicCount} memories`}
            />
          )}
        </span>
        <span className={cn("flex-1", sidebarCollapsed && "hidden")}>{t(item.key)}</span>
        {showReviewBadge && !sidebarCollapsed && (
          <span
            className="ml-auto inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-destructive-foreground"
            data-testid="badge-review-due"
          >
            {reviewDueCount > 99 ? "99+" : reviewDueCount}
          </span>
        )}
        {showMemoryBadge && !sidebarCollapsed && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMemoryOpen(true);
            }}
            className="ml-auto inline-flex items-center gap-1 rounded-full bg-primary/10 border border-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/20 transition-colors"
            data-testid="badge-memory"
            aria-label={`Open memory · ${memoryTopicCount}`}
            title="Open memory"
          >
            <Brain className="h-3 w-3" />
            {memoryTopicCount > 99 ? "99+" : memoryTopicCount}
          </button>
        )}
      </Link>
    );
  };

  return (
    <>
      <aside className={cn("hidden md:flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar/80 backdrop-blur-xl transition-all duration-300", sidebarCollapsed ? "w-16" : "w-64")}>
        {/* Collapse trigger */}
        <div className="flex items-center justify-between px-3 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-sidebar-foreground hover:bg-sidebar-accent"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            data-testid="button-sidebar-collapse"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>
        </div>

        {/* Brand */}
        <Link to="/" className={cn("flex items-center gap-2.5 px-5 pt-4 pb-6", sidebarCollapsed && "justify-center px-0")} data-testid="link-home">
          <div className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-primary shadow-glow">
            <Sparkles className="h-4 w-4 text-primary-foreground" strokeWidth={2.5} />
          </div>
          <div className={cn("flex flex-col leading-none", sidebarCollapsed && "hidden")}>
            <span className="text-sm font-semibold tracking-tight text-sidebar-foreground">
              MindBloom
            </span>
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mt-1">
              {tagline}
            </span>
          </div>
        </Link>

        {/* Three-segment nav */}
        <nav className={cn("flex-1 overflow-y-auto scroll-thin", sidebarCollapsed ? "px-2" : "px-3")}>
          {/* Primary */}
          <div className="space-y-0.5">
            {primaryNav.map((item, i) => (
              <motion.div
                key={item.to}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.04 * i, duration: 0.25 }}
              >
                {renderNavItem(item)}
              </motion.div>
            ))}
          </div>

          {/* Divider */}
          <div className={cn("my-3 h-px bg-sidebar-border/70", sidebarCollapsed ? "mx-1" : "mx-1")} />

          {/* Secondary */}
          <div className="space-y-0.5">
            {secondaryNav.map((item, i) => (
              <motion.div
                key={item.to}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.04 * (primaryNav.length + i), duration: 0.25 }}
              >
                {renderNavItem(item)}
              </motion.div>
            ))}
          </div>

          {/* Pro+ weekly report (utility, not Pro upsell) */}
          {isProPlus && (
            <div className="mt-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={openWeeklyReport}
                data-testid="button-weekly-report-sidebar"
                className={cn(
                  "h-8 w-full text-xs text-sidebar-foreground hover:bg-sidebar-accent",
                  sidebarCollapsed ? "justify-center px-0" : "justify-start gap-2 px-2.5",
                )}
              >
                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                <span className={cn(sidebarCollapsed && "hidden")}>{t("weeklyReportBtn")}</span>
              </Button>
            </div>
          )}
        </nav>

        {/* Bottom compact bar */}
        <div className={cn("border-t border-sidebar-border", sidebarCollapsed ? "p-2" : "p-3")}>
          <BottomBar collapsed={sidebarCollapsed} />
        </div>
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {sidebarOpen && (
          <>
            <motion.button
              type="button"
              className="fixed inset-0 z-40 bg-black/30 md:hidden"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close sidebar"
            />
            <motion.aside
              initial={{ x: -320 }}
              animate={{ x: 0 }}
              exit={{ x: -320 }}
              transition={{ type: "spring", stiffness: 280, damping: 30 }}
              className="fixed left-0 top-0 z-50 h-screen w-72 max-w-[86vw] flex flex-col border-r border-sidebar-border bg-sidebar/95 backdrop-blur-xl md:hidden"
            >
              <div className="flex items-center justify-between px-4 pt-4">
                <Link to="/" onClick={() => setSidebarOpen(false)} className="flex items-center gap-2.5" data-testid="link-home-mobile">
                  <div className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-primary shadow-glow">
                    <Sparkles className="h-4 w-4 text-primary-foreground" strokeWidth={2.5} />
                  </div>
                  <div className="flex flex-col leading-none">
                    <span className="text-sm font-semibold tracking-tight text-sidebar-foreground">
                      MindBloom
                    </span>
                    <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mt-1">
                      {tagline}
                    </span>
                  </div>
                </Link>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-sidebar-foreground"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <nav className="flex-1 overflow-y-auto scroll-thin px-3 pt-6 pb-4">
                <div className="space-y-0.5">
                  {primaryNav.map((item) => renderNavItem(item, () => setSidebarOpen(false)))}
                </div>
                <div className="my-3 h-px bg-sidebar-border/70" />
                <div className="space-y-0.5">
                  {secondaryNav.map((item) => renderNavItem(item, () => setSidebarOpen(false)))}
                </div>
              </nav>

              <div className="border-t border-sidebar-border p-3">
                <BottomBar collapsed={false} />
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <MemoryDrawer
        open={memoryOpen}
        onOpenChange={setMemoryOpen}
        memory={memoryData}
        onClear={() => clearMemory.mutate()}
        clearing={clearMemory.isPending}
      />

      <WeeklyReportDialog
        open={weeklyReportOpen}
        onClose={closeWeeklyReport}
        isProPlus={isProPlus}
      />
    </>
  );
}
