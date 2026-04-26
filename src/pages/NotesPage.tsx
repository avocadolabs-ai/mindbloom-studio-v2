import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import {
  BookOpen,
  Plus,
  Search,
  Trash2,
  Pencil,
  Check,
  X,
  Tag as TagIcon,
  Sparkles,
  GraduationCap,
  PenLine,
  Pin,
  CalendarPlus,
  Download,
  Lock,
  Link2,
  Image as ImageIcon,
  Zap,
  ChevronRight,
  Clock,
  Languages,
  LayoutGrid,
  History,
  Hash,
  Type,
} from "lucide-react";
import { ActivityHeatmap } from "@/components/ActivityHeatmap";
import { AppSidebar } from "@/components/AppSidebar";
import { SiteFooter } from "@/components/SiteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { AnkiExportDialog } from "@/components/AnkiExportDialog";
import { useI18n } from "@/lib/i18n";
import {
  fetchNotes,
  fetchNote,
  fetchRelatedNotes,
  createNote,
  updateNote,
  deleteNote,
  togglePinNote,
  enrollNoteForReview,
  fetchUsage,
  fetchActivityStats,
  fetchKnowledgeStats,
  type NoteItem,
  type NoteDetail,
  type NoteSource,
  type UsageInfo,
} from "@/lib/api";
import { toast } from "sonner";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

function formatDate(ms: number, lang: string) {
  try {
    return new Date(ms).toLocaleDateString(lang, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

const MODE_PILL_META: Record<
  string,
  { labelKey: string; icon: typeof Sparkles; cls: string }
> = {
  smart_auto: { labelKey: "scenarioSmartAuto", icon: Zap,           cls: "bg-primary/10 text-primary border-primary/20" },
  deep_learn: { labelKey: "scenarioDeepLearn", icon: BookOpen,      cls: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/20" },
  url:        { labelKey: "scenarioUrl",       icon: Link2,         cls: "bg-sky-500/10 text-sky-600 dark:text-sky-300 border-sky-500/20" },
  photo:      { labelKey: "scenarioPhoto",     icon: ImageIcon,     cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-500/20" },
  exam:       { labelKey: "scenarioExam",      icon: GraduationCap, cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20" },
  inspire:    { labelKey: "scenarioInspire",   icon: PenLine,       cls: "bg-rose-500/10 text-rose-600 dark:text-rose-300 border-rose-500/20" },
};

function ModePill({ mode }: { mode?: string | null }) {
  const { t } = useI18n();
  if (!mode) return null;
  const meta = MODE_PILL_META[mode];
  if (!meta) {
    // Unknown/legacy slug: render a neutral fallback pill rather than hiding,
    // so users can still tell the note came from some generator mode.
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[10px] font-medium bg-muted text-muted-foreground border-border"
        data-testid={`pill-note-mode-${mode}`}
      >
        <Sparkles className="h-2.5 w-2.5" />
        {mode}
      </Badge>
    );
  }
  const Icon = meta.icon;
  return (
    <Badge
      variant="outline"
      className={cn("gap-1 text-[10px] font-medium", meta.cls)}
      data-testid={`pill-note-mode-${mode}`}
    >
      <Icon className="h-2.5 w-2.5" />
      {t(meta.labelKey as never)}
    </Badge>
  );
}

function noteMode(note: Pick<NoteItem, "source_meta">): string | null {
  const raw = note.source_meta?.mode;
  return typeof raw === "string" ? raw : null;
}

function SourceBadge({ source }: { source: NoteSource }) {
  const { t } = useI18n();
  const map: Record<NoteSource, { label: string; icon: typeof Sparkles; cls: string }> = {
    manual: { label: t("notesSourceManual"), icon: PenLine, cls: "bg-muted text-muted-foreground" },
    generated: {
      label: t("notesSourceGenerated"),
      icon: Sparkles,
      cls: "bg-primary/10 text-primary border-primary/20",
    },
    exam_mistake: {
      label: t("notesSourceExamMistake"),
      icon: GraduationCap,
      cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
    },
  };
  const meta = map[source];
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={cn("gap-1 text-[10px] font-medium", meta.cls)}>
      <Icon className="h-2.5 w-2.5" />
      {meta.label}
    </Badge>
  );
}

interface NoteEditorProps {
  open: boolean;
  onClose: () => void;
  note?: NoteDetail | null;
}

function NoteEditor({ open, onClose, note }: NoteEditorProps) {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const isEdit = !!note;
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");

  useEffect(() => {
    if (open) {
      setTitle(note?.title ?? "");
      setContent(note?.content ?? "");
      setTags(note?.tags ?? []);
      setTagInput("");
    }
  }, [open, note]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (isEdit && note) {
        return updateNote(note.id, { title, content, tags });
      }
      return createNote({
        title,
        content,
        tags,
        source: "manual",
        source_meta: { lang }
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["/api/notes"] });
      toast.success(t("notesUpdated"));
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addTag = () => {
    const v = tagInput.trim();
    if (!v) return;
    if (!tags.includes(v)) setTags([...tags, v]);
    setTagInput("");
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? t("notesEdit") : t("notesNew")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">{t("notesNoteTitle")}</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("notesNoteTitle")}
              data-testid="input-note-title"
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">{t("notesNoteContent")}</label>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={10}
              placeholder={t("notesNoteContent")}
              data-testid="input-note-content"
              className="resize-none font-mono text-sm"
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">
              <TagIcon className="inline h-3 w-3 mr-1" />
              Tags
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="gap-1 cursor-pointer"
                  onClick={() => setTags(tags.filter((x) => x !== tag))}
                  data-testid={`badge-edit-tag-${tag}`}
                >
                  {tag}
                  <X className="h-2.5 w-2.5" />
                </Badge>
              ))}
            </div>
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTag();
                }
              }}
              placeholder={t("notesAddTag")}
              data-testid="input-note-tag"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} data-testid="button-note-cancel">
            {t("notesCancel")}
          </Button>
          <Button
            onClick={() => saveMutation.mutate()}
            disabled={!title.trim() || !content.trim() || saveMutation.isPending}
            data-testid="button-note-save"
          >
            {saveMutation.isPending ? "…" : t("notesSave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface NoteDetailViewProps {
  noteId: string;
  onClose: () => void;
  onEdit: (note: NoteDetail) => void;
}

function NoteDetailView({ noteId, onClose, onEdit }: NoteDetailViewProps) {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const { data: note, isLoading } = useQuery<NoteDetail>({
    queryKey: ["/api/notes", noteId],
    queryFn: () => fetchNote(noteId),
  });

  const { data: relatedData, isLoading: relatedLoading } = useQuery({
    queryKey: ["/api/notes", noteId, "related"],
    queryFn: () => fetchRelatedNotes(noteId, 3),
    enabled: !!note,
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteNote(noteId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["/api/notes"] });
      toast.success(t("notesDeleted"));
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const enrollMutation = useMutation({
    mutationFn: () => enrollNoteForReview(noteId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["/api/notes"] });
      void qc.invalidateQueries({ queryKey: ["/api/notes", noteId] });
      void qc.invalidateQueries({ queryKey: ["/api/review/due"] });
      void qc.invalidateQueries({ queryKey: ["/api/review/schedule"] });
      toast.success(t("noteAddedToReview"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
        {isLoading || !note ? (
          <div className="py-12 text-center text-muted-foreground">…</div>
        ) : (
          <>
            <DialogHeader>
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <DialogTitle className="text-lg" data-testid="text-note-detail-title">
                    {note.title}
                  </DialogTitle>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <SourceBadge source={note.source} />
                    <ModePill mode={noteMode(note)} />
                    {note.tags.map((tag) => (
                      <Badge
                        key={tag}
                        variant="secondary"
                        className="text-[10px]"
                        data-testid={`badge-detail-tag-${tag}`}
                      >
                        {tag}
                      </Badge>
                    ))}
                    <span className="text-[11px] text-muted-foreground ml-auto">
                      {formatDate(note.updated_at_ms, lang)}
                    </span>
                  </div>
                </div>
              </div>
            </DialogHeader>
            <div className="prose prose-sm dark:prose-invert max-w-none mt-2">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{note.content}</ReactMarkdown>
            </div>

            {(relatedLoading || (relatedData?.items && relatedData.items.length > 0)) && (
              <div className="mt-8 border-t pt-6">
                <h4 className="text-sm font-semibold flex items-center gap-2 mb-4">
                  <Link2 className="h-4 w-4 text-primary" />
                  {t("statsRelatedKnowledge" as any)}
                </h4>
                {relatedLoading ? (
                  <div className="space-y-3">
                    {[1, 2].map(i => (
                      <div key={i} className="h-16 rounded-xl bg-muted animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <div className="grid gap-3">
                    {relatedData?.items.map((item) => (
                      <button
                        key={item.id}
                        onClick={() => {
                          onClose();
                          // Small delay to let dialog close before opening new one
                          setTimeout(() => {
                            const event = new CustomEvent("view-note", { detail: item.id });
                            window.dispatchEvent(event);
                          }, 100);
                        }}
                        className="group flex items-start gap-3 p-3 rounded-xl border border-border/50 bg-muted/30 hover:bg-muted/50 transition-colors text-left"
                      >
                        <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-background group-hover:bg-primary/10 transition-colors">
                          <BookOpen className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-sm truncate group-hover:text-primary transition-colors">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-muted-foreground line-clamp-1 mt-0.5">
                            {item.preview}
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground/30 mt-1" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="gap-2 flex-wrap">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (confirm(t("notesConfirmDelete"))) deleteMutation.mutate();
                }}
                disabled={deleteMutation.isPending}
                data-testid="button-note-delete"
                className="text-destructive hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> {t("notesDelete")}
              </Button>
              {note.next_review_at_ms == null && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => enrollMutation.mutate()}
                  disabled={enrollMutation.isPending}
                  data-testid="button-note-enroll-review"
                >
                  <CalendarPlus className="h-3.5 w-3.5 mr-1" /> {t("addToReview")}
                </Button>
              )}
              <Button size="sm" onClick={() => onEdit(note)} data-testid="button-note-edit">
                <Pencil className="h-3.5 w-3.5 mr-1" /> {t("notesEdit")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function NotesPage() {
  const { t, lang } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(() => searchParams.get("tag"));
  const [viewMode, setViewMode] = useState<"grid" | "language" | "date" | "topic">("grid");

  const handleSetActiveTag = (tag: string | null) => {
    setActiveTag(tag);
    if (tag) {
      setSearchParams({ tag }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteDetail | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [ankiOpen, setAnkiOpen] = useState(false);

  const { data: usage } = useQuery<UsageInfo>({
    queryKey: ["/api/usage"],
    queryFn: fetchUsage,
    staleTime: 30_000,
  });
  const isProPlus = usage?.tier === "proplus";

  const { data: notesData, isLoading } = useQuery({
    queryKey: ["/api/notes", { tag: activeTag, q: search }],
    queryFn: () => fetchNotes({ tag: activeTag ?? undefined, q: search || undefined }),
  });

  const items: NoteItem[] = notesData?.items ?? [];
  const allTags: { tag: string; count: number }[] = notesData?.tags ?? [];

  const { data: activityData } = useQuery({
    queryKey: ["/api/stats/activity"],
    queryFn: fetchActivityStats,
  });

  const { data: knowledgeStats } = useQuery({
    queryKey: ["/api/stats/knowledge"],
    queryFn: fetchKnowledgeStats,
  });

  const [selectedLang, setSelectedLang] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    let result = items;
    if (selectedLang) {
      result = result.filter(item => (item.source_meta as any)?.lang === selectedLang);
    }
    return result;
  }, [items, selectedLang]);

  const groupedItems = useMemo(() => {
    if (viewMode === "grid") return [{ title: "", items: filteredItems }];

    const groups: Record<string, NoteItem[]> = {};

    if (viewMode === "language") {
      filteredItems.forEach(item => {
        const l = (item.source_meta as any)?.lang || "unknown";
        const label = getLangLabel(l);
        if (!groups[label]) groups[label] = [];
        groups[label].push(item);
      });
    } else if (viewMode === "date") {
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const yesterday = today - 86400000;
      const thisWeek = today - 86400000 * 7;

      filteredItems.forEach(item => {
        const ts = item.created_at_ms;
        let label = t("statsEarlier" as any);
        if (ts >= today) label = t("statsToday" as any);
        else if (ts >= yesterday) label = t("statsYesterday" as any);
        else if (ts >= thisWeek) label = t("statsThisWeek" as any);

        if (!groups[label]) groups[label] = [];
        groups[label].push(item);
      });
    } else if (viewMode === "topic") {
      filteredItems.forEach(item => {
        const tags = item.tags && item.tags.length > 0 ? item.tags : ["Untagged"];
        tags.forEach(tag => {
          if (!groups[tag]) groups[tag] = [];
          groups[tag].push(item);
        });
      });
    }

    return Object.entries(groups).map(([title, items]) => ({ title, items }));
  }, [filteredItems, viewMode, t, lang]);

  const langDistribution = useMemo(() => {
    if (!knowledgeStats?.languages) return [];
    const entries = Object.entries(knowledgeStats.languages);
    const total = entries.reduce((sum, [_, count]) => sum + count, 0);
    return entries.map(([lang, count]) => ({
      lang,
      count,
      percent: total > 0 ? (count / total) * 100 : 0
    })).sort((a, b) => b.count - a.count);
  }, [knowledgeStats]);

  const getLangLabel = (code: string) => {
    return t(`lang_${code}` as any) || code;
  };

  const qc = useQueryClient();
  const pinMutation = useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => togglePinNote(id, pinned),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["/api/notes"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const enrollMutation = useMutation({
    mutationFn: (id: string) => enrollNoteForReview(id),
    onSuccess: (_data, id) => {
      void qc.invalidateQueries({ queryKey: ["/api/notes"] });
      void qc.invalidateQueries({ queryKey: ["/api/notes", id] });
      void qc.invalidateQueries({ queryKey: ["/api/review/due"] });
      void qc.invalidateQueries({ queryKey: ["/api/review/schedule"] });
      toast.success(t("noteAddedToReview"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    document.title = `${t("notesTitle")} · MindBloom`;
  }, [t]);

  const openEditor = (note: NoteDetail | null) => {
    setEditingNote(note);
    setEditorOpen(true);
  };

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar />
      <div className="flex-1 flex flex-col min-w-0">
        <main className="flex-1 px-4 py-8 md:px-10 md:py-12 max-w-6xl w-full mx-auto">
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8"
          >
            <div className="flex items-center gap-3 mb-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary shadow-glow">
                <BookOpen className="h-5 w-5 text-primary-foreground" />
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight" data-testid="text-notes-title">
                  {t("notesTitle")}
                </h1>
                <p className="text-sm text-muted-foreground">{t("notesSubtitle")}</p>
              </div>
              <div className="ml-auto flex items-center gap-2">
                <Button
                  variant="outline"
                  className={cn("gap-1.5", !isProPlus && "opacity-60 cursor-not-allowed")}
                  onClick={() => {
                    if (!isProPlus) {
                      toast.info(t("ankiExportProPlusOnly"));
                      return;
                    }
                    setAnkiOpen(true);
                  }}
                  aria-disabled={!isProPlus}
                  title={isProPlus ? t("ankiExportTitle") : t("ankiExportProPlusOnly")}
                  data-testid="button-anki-export"
                >
                  {isProPlus ? (
                    <Download className="h-4 w-4" />
                  ) : (
                    <Lock className="h-4 w-4" />
                  )}
                  {t("ankiExportBtn")}
                </Button>
                <Button
                  className="gap-1.5"
                  onClick={() => openEditor(null)}
                  data-testid="button-notes-new"
                >
                  <Plus className="h-4 w-4" />
                  {t("notesNew")}
                </Button>
              </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-3"
          >
            <div className="lg:col-span-2 bento-card p-4">
              <ActivityHeatmap data={activityData?.activity ?? []} />
            </div>
            <div className="bento-card p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("statsKnowledgeDist" as any)}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {items.length} {t("notesCount")}
                </span>
              </div>
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
                {langDistribution.map((item, idx) => (
                  <div
                    key={item.lang}
                    className={cn(
                      "h-full transition-all",
                      idx === 0 ? "bg-primary" : idx === 1 ? "bg-indigo-500" : idx === 2 ? "bg-sky-500" : "bg-muted-foreground/30"
                    )}
                    style={{ width: `${item.percent}%` }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                {langDistribution.slice(0, 4).map((item, idx) => (
                  <button
                    key={item.lang}
                    onClick={() => setSelectedLang(selectedLang === item.lang ? null : item.lang)}
                    className={cn(
                      "flex items-center gap-1.5 text-[10px] transition-colors hover:opacity-80",
                      selectedLang === item.lang ? "text-foreground font-semibold" : "text-muted-foreground"
                    )}
                  >
                    <div className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      idx === 0 ? "bg-primary" : idx === 1 ? "bg-indigo-500" : idx === 2 ? "bg-sky-500" : "bg-muted-foreground/30"
                    )} />
                    {getLangLabel(item.lang)} {item.count}
                  </button>
                ))}
              </div>
            </div>
          </motion.div>

          <div className="mb-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {[
                { id: "grid", icon: LayoutGrid, label: t("notesViewModeGrid" as any) },
                { id: "language", icon: Type, label: t("notesViewModeLanguage" as any) },
                { id: "date", icon: History, label: t("notesViewModeDate" as any) },
                { id: "topic", icon: Hash, label: t("notesViewModeTopic" as any) },
              ].map((mode) => (
                <Button
                  key={mode.id}
                  variant={viewMode === mode.id ? "default" : "outline"}
                  size="sm"
                  onClick={() => setViewMode(mode.id as any)}
                  className="gap-1.5 h-8 text-xs"
                >
                  <mode.icon className="h-3.5 w-3.5" />
                  {mode.label}
                </Button>
              ))}
            </div>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("notesSearch")}
                className="pl-9"
                data-testid="input-notes-search"
              />
            </div>
            {allTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <Badge
                  variant={activeTag === null ? "default" : "outline"}
                  onClick={() => handleSetActiveTag(null)}
                  className="cursor-pointer"
                  data-testid="badge-tag-all"
                >
                  {t("notesAllTags")}
                </Badge>
                {allTags.map(({ tag }) => (
                  <Badge
                    key={tag}
                    variant={activeTag === tag ? "default" : "outline"}
                    className="cursor-pointer"
                    onClick={() => handleSetActiveTag(activeTag === tag ? null : tag)}
                    data-testid={`badge-tag-${tag}`}
                  >
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-40 rounded-xl bg-muted/50 animate-pulse" />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="bento-card text-center py-16" data-testid="text-notes-empty">
              <BookOpen className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
              <h3 className="font-semibold mb-1">
                {search || activeTag ? t("notesNoMatch") : t("notesEmpty")}
              </h3>
              {!search && !activeTag && (
                <p className="text-sm text-muted-foreground max-w-md mx-auto">
                  {t("notesEmptyHint")}
                </p>
              )}
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground mb-3" data-testid="text-notes-count">
                {filteredItems.length} {t("notesCount")}
              </p>
              <div className="space-y-8">
                {groupedItems.map((group, groupIdx) => (
                  <div key={group.title || "all"} className="space-y-4">
                    {group.title && (
                      <h3 className="text-sm font-semibold flex items-center gap-2 text-muted-foreground/80">
                        <div className="h-1 w-1 rounded-full bg-primary" />
                        {group.title}
                        <span className="text-[10px] font-normal opacity-60 ml-1">
                          ({group.items.length})
                        </span>
                      </h3>
                    )}
                    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                      {group.items.map((note, i) => (
                        <motion.div
                          key={note.id + (group.title ? `-${group.title}` : "")}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: 0.02 * i + groupIdx * 0.05 }}
                          onClick={() => setViewingId(note.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setViewingId(note.id);
                            }
                          }}
                          data-testid={`card-note-${note.id}`}
                          className={cn(
                            "bento-card text-left hover:shadow-glow transition-all hover-elevate active-elevate-2 flex flex-col min-h-[160px] cursor-pointer relative",
                            note.pinned && "ring-1 ring-primary/30"
                          )}
                        >
                          <div className="absolute top-2 right-2 flex items-center gap-1">
                            {note.next_review_at_ms == null && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  enrollMutation.mutate(note.id);
                                }}
                                disabled={enrollMutation.isPending}
                                data-testid={`button-enroll-review-${note.id}`}
                                title={t("addToReview")}
                                aria-label={t("addToReview")}
                                className="h-7 w-7 rounded-md flex items-center justify-center transition-colors hover-elevate text-muted-foreground/50 hover:text-foreground"
                              >
                                <CalendarPlus className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                pinMutation.mutate({ id: note.id, pinned: !note.pinned });
                              }}
                              disabled={pinMutation.isPending}
                              data-testid={`button-pin-${note.id}`}
                              title={note.pinned ? t("unpinNote") : t("pinNote")}
                              aria-label={note.pinned ? t("unpinNote") : t("pinNote")}
                              className={cn(
                                "h-7 w-7 rounded-md flex items-center justify-center transition-colors hover-elevate",
                                note.pinned
                                  ? "text-primary bg-primary/10"
                                  : "text-muted-foreground/50 hover:text-foreground"
                                )}
                            >
                              {note.pinned ? (
                                <Pin className="h-3.5 w-3.5 fill-current" />
                              ) : (
                                <Pin className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                          <div className="flex items-start justify-between gap-2 mb-2 pr-16">
                            <h3 className="font-semibold text-sm line-clamp-2 flex-1">{note.title}</h3>
                            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                              <SourceBadge source={note.source} />
                              <ModePill mode={noteMode(note)} />
                            </div>
                          </div>
                          <p className="text-xs text-muted-foreground line-clamp-3 flex-1">
                            {note.preview}
                          </p>
                          <div className="mt-3 flex items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1 min-w-0">
                              {note.tags.slice(0, 3).map((tag) => (
                                <Badge
                                  key={tag}
                                  variant="secondary"
                                  className="text-[10px] px-1.5 py-0"
                                >
                                  {tag}
                                </Badge>
                              ))}
                            </div>
                            <span className="text-[10px] text-muted-foreground shrink-0">
                              {formatDate(note.updated_at_ms, lang)}
                            </span>
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </main>
        <SiteFooter />
      </div>

      <NoteEditor
        open={editorOpen}
        onClose={() => {
          setEditorOpen(false);
          setEditingNote(null);
        }}
        note={editingNote}
      />
      {viewingId && (
        <NoteDetailView
          noteId={viewingId}
          onClose={() => setViewingId(null)}
          onEdit={(note) => {
            setViewingId(null);
            openEditor(note);
          }}
        />
      )}
      <AnkiExportDialog
        open={ankiOpen}
        onClose={() => setAnkiOpen(false)}
        tags={allTags.map(({ tag }) => tag)}
        isProPlus={isProPlus}
      />
    </div>
  );
}
