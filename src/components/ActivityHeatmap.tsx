import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

interface ActivityDay {
  date: string;
  count: number;
}

interface ActivityHeatmapProps {
  data: ActivityDay[];
  className?: string;
}

export function ActivityHeatmap({ data, className }: ActivityHeatmapProps) {
  const { t } = useI18n();
  // 12 weeks = 84 days
  // We want to render a grid of 12 columns (weeks) and 7 rows (days)
  
  const weeks = useMemo(() => {
    const result: ActivityDay[][] = [];
    for (let i = 0; i < 12; i++) {
      result.push(data.slice(i * 7, (i + 1) * 7));
    }
    return result;
  }, [data]);

  const getColorClass = (count: number) => {
    if (count === 0) return "bg-muted/50 dark:bg-muted/20";
    if (count <= 2) return "bg-primary/30";
    if (count <= 5) return "bg-primary/60";
    return "bg-primary";
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {t("statsActivityTitle" as any)}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-muted-foreground">
            {t("statsLess" as any)}
          </span>
          <div className="h-2 w-2 rounded-sm bg-muted/50" />
          <div className="h-2 w-2 rounded-sm bg-primary/30" />
          <div className="h-2 w-2 rounded-sm bg-primary/60" />
          <div className="h-2 w-2 rounded-sm bg-primary" />
          <span className="text-[10px] text-muted-foreground">
            {t("statsMore" as any)}
          </span>
        </div>
      </div>

      <TooltipProvider delayDuration={0}>
        <div className="flex gap-1 overflow-x-auto pb-2 scrollbar-none">
          {weeks.map((week, weekIdx) => (
            <div key={weekIdx} className="flex flex-col gap-1 shrink-0">
              {week.map((day, dayIdx) => (
                <Tooltip key={day.date}>
                  <TooltipTrigger asChild>
                    <motion.div
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ delay: (weekIdx * 7 + dayIdx) * 0.005 }}
                      className={cn(
                        "h-3 w-3 rounded-sm cursor-pointer transition-colors",
                        getColorClass(day.count)
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-[10px] px-2 py-1">
                    <p className="font-medium">{day.date}</p>
                    <p className="text-muted-foreground">
                      {t("statsActivityCount" as any).replace("{n}", String(day.count))}
                    </p>
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          ))}
        </div>
      </TooltipProvider>
    </div>
  );
}
