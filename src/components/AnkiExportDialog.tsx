import { useEffect, useState } from "react";
import { Download, Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import {
  ApiError,
  exportAnkiDeck,
  type AnkiExportScope,
} from "@/lib/api";

export interface AnkiExportDialogProps {
  open: boolean;
  onClose: () => void;
  tags: string[];
  isProPlus: boolean;
  /** Optional source filter — passed through to the backend so callers like
   *  the Review page can scope the export to exam_mistake notes only. */
  source?: "exam_mistake" | "manual" | "generated";
}

export function AnkiExportDialog({ open, onClose, tags, isProPlus, source }: AnkiExportDialogProps) {
  const { t } = useI18n();
  const [scope, setScope] = useState<AnkiExportScope>("all");
  const [tag, setTag] = useState<string>(tags[0] ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setScope("all");
      setTag(tags[0] ?? "");
    }
  }, [open, tags]);

  const canSubmit = isProPlus && !busy && (scope !== "tag" || !!tag);

  const handleExport = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      const { blob, filename, count } = await exportAnkiDeck(
        scope,
        scope === "tag" ? tag : undefined,
        source,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(t("ankiExportReady").replace("{n}", String(count)));
      onClose();
    } catch (err) {
      const msg =
        err instanceof ApiError && err.status === 400
          ? t("ankiExportEmpty")
          : (err as Error).message || t("ankiExportFailed");
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("ankiExportTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">{t("ankiExportDesc")}</p>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">
              {t("ankiExportScope")}
            </label>
            <Select value={scope} onValueChange={(v) => setScope(v as AnkiExportScope)}>
              <SelectTrigger data-testid="select-anki-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("ankiScopeAll")}</SelectItem>
                <SelectItem value="week">{t("ankiScopeWeek")}</SelectItem>
                <SelectItem value="tag" disabled={tags.length === 0}>
                  {t("ankiScopeTag")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {scope === "tag" && tags.length > 0 && (
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                {t("ankiExportPickTag")}
              </label>
              <Select value={tag} onValueChange={setTag}>
                <SelectTrigger data-testid="select-anki-tag">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {tags.map((tg) => (
                    <SelectItem key={tg} value={tg}>
                      {tg}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {!isProPlus && (
            <p className="rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-400 px-3 py-2 text-xs flex items-center gap-2">
              <Lock className="h-3.5 w-3.5" />
              {t("ankiExportProPlusOnly")}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} data-testid="button-anki-cancel">
            {t("notesCancel")}
          </Button>
          <Button
            onClick={handleExport}
            disabled={!canSubmit}
            data-testid="button-anki-download"
          >
            <Download className="h-3.5 w-3.5 mr-1.5" />
            {busy ? "…" : t("ankiExportDownload")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
