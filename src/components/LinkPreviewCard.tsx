import { ExternalLink, Globe, Youtube, Clock } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { LinkPreview } from "@/lib/api";

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface Props {
  preview: LinkPreview;
  className?: string;
}

export function LinkPreviewCard({ preview, className }: Props) {
  const [imgFailed, setImgFailed] = useState(false);
  const isYoutube = preview.kind === "youtube";
  const Icon = isYoutube ? Youtube : Globe;
  const subtitle = isYoutube ? (preview.channel || "YouTube") : (preview.site || "");
  const duration = formatDuration(preview.duration_seconds);
  const showImage = !!preview.thumbnail && !imgFailed;

  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="card-link-preview"
      className={cn(
        "group flex items-stretch gap-3 rounded-xl border border-border/60 bg-surface-elevated/60 p-2 pr-3 transition hover:border-border hover:bg-surface-elevated",
        className,
      )}
    >
      {showImage ? (
        <div className="relative flex-shrink-0 overflow-hidden rounded-lg bg-muted">
          <img
            src={preview.thumbnail}
            alt=""
            onError={() => setImgFailed(true)}
            className="h-16 w-28 object-cover sm:h-20 sm:w-36"
            data-testid="img-link-preview"
          />
          {isYoutube && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition group-hover:opacity-100">
              <Youtube className="h-6 w-6 text-white drop-shadow" />
            </div>
          )}
          {duration && (
            <div className="absolute bottom-1 right-1 rounded bg-black/70 px-1 py-0.5 text-[10px] font-medium text-white">
              {duration}
            </div>
          )}
        </div>
      ) : (
        <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground sm:h-20 sm:w-20">
          <Icon className="h-6 w-6" />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div className="line-clamp-2 text-sm font-medium leading-snug" data-testid="text-link-preview-title">
          {preview.title || preview.url}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className="h-3 w-3 flex-shrink-0" />
          <span className="truncate" data-testid="text-link-preview-subtitle">
            {subtitle || new URL(preview.url).hostname}
          </span>
          {duration && !showImage && (
            <span className="flex items-center gap-0.5">
              <Clock className="h-3 w-3" /> {duration}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center text-muted-foreground opacity-0 transition group-hover:opacity-100">
        <ExternalLink className="h-4 w-4" />
      </div>
    </a>
  );
}
