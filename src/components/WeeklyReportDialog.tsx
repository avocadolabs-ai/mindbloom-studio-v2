import { useEffect, useState } from "react";
import { Download, Lock, FileBarChart } from "lucide-react";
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
import { ApiError, fetchWeeklyReport } from "@/lib/api";

export interface WeeklyReportDialogProps {
  open: boolean;
  onClose: () => void;
  isProPlus: boolean;
}

export function WeeklyReportDialog({ open, onClose, isProPlus }: WeeklyReportDialogProps) {
  const { t } = useI18n();
  const [weekOffset, setWeekOffset] = useState<"0" | "1">("0");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setWeekOffset("0");
  }, [open]);

  const handleDownload = async () => {
    if (!isProPlus || busy) return;
    setBusy(true);
    try {
      const { blob, filename } = await fetchWeeklyReport(Number(weekOffset) as 0 | 1);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(t("weeklyReportReady"));
      onClose();
    } catch (err) {
      const msg =
        err instanceof ApiError && err.status === 403
          ? t("weeklyReportProPlusOnly")
          : (err as Error).message || t("weeklyReportFailed");
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileBarChart className="h-4 w-4 text-primary" />
            {t("weeklyReportTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">{t("weeklyReportDesc")}</p>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">
              {t("weeklyReportPickWeek")}
            </label>
            <Select value={weekOffset} onValueChange={(v) => setWeekOffset(v as "0" | "1")}>
              <SelectTrigger data-testid="select-weekly-week">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">{t("weeklyReportThisWeek")}</SelectItem>
                <SelectItem value="1">{t("weeklyReportLastWeek")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {!isProPlus && (
            <p className="rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-400 px-3 py-2 text-xs flex items-center gap-2">
              <Lock className="h-3.5 w-3.5" />
              {t("weeklyReportProPlusOnly")}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} data-testid="button-weekly-cancel">
            {t("notesCancel")}
          </Button>
          <Button
            onClick={handleDownload}
            disabled={!isProPlus || busy}
            data-testid="button-weekly-download"
          >
            <Download className="h-3.5 w-3.5 mr-1.5" />
            {busy ? "…" : t("weeklyReportDownload")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
