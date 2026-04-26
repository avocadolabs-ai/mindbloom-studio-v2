import * as React from "react";
import { useNavigate } from "react-router-dom";
import {
  Search,
  History,
  BookOpen,
  RotateCcw,
  PenLine,
  GraduationCap,
  Sparkles,
  Link2,
  Camera,
  Keyboard,
  ArrowRight,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useI18n } from "@/lib/i18n";
import { useApp } from "@/lib/store";

export function CommandPalette() {
  const [open, setOpen] = React.useState(false);
  const { t } = useI18n();
  const navigate = useNavigate();
  const { setScenario } = useApp();

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const runCommand = (command: () => void) => {
    setOpen(false);
    command();
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder={t("notesSearch")} />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Navigation">
          <CommandItem
            onSelect={() => runCommand(() => navigate("/"))}
            className="gap-2"
          >
            <PenLine className="h-4 w-4" />
            <span>{t("newDraft")}</span>
            <CommandShortcut>⌘N</CommandShortcut>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => navigate("/history"))}
            className="gap-2"
          >
            <History className="h-4 w-4" />
            <span>{t("history")}</span>
            <CommandShortcut>⌘H</CommandShortcut>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => navigate("/notes"))}
            className="gap-2"
          >
            <BookOpen className="h-4 w-4" />
            <span>{t("notesTitle")}</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => navigate("/review"))}
            className="gap-2"
          >
            <RotateCcw className="h-4 w-4" />
            <span>{t("reviewTitle")}</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => navigate("/exam"))}
            className="gap-2"
          >
            <GraduationCap className="h-4 w-4" />
            <span>{t("examTitle")}</span>
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Switch Mode">
          <CommandItem
            onSelect={() => runCommand(() => { setScenario("smart_auto"); navigate("/"); })}
            className="gap-2"
          >
            <Sparkles className="h-4 w-4" />
            <span>{t("scenarioSmartAuto")}</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => { setScenario("deep_learn"); navigate("/"); })}
            className="gap-2"
          >
            <BookOpen className="h-4 w-4" />
            <span>{t("scenarioDeepLearn")}</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => { setScenario("url"); navigate("/"); })}
            className="gap-2"
          >
            <Link2 className="h-4 w-4" />
            <span>{t("scenarioUrl")}</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => { setScenario("photo"); navigate("/"); })}
            className="gap-2"
          >
            <Camera className="h-4 w-4" />
            <span>{t("scenarioPhoto")}</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => { setScenario("exam"); navigate("/"); })}
            className="gap-2"
          >
            <GraduationCap className="h-4 w-4" />
            <span>{t("scenarioExam")}</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
