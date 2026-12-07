import * as React from "react";
import { ChevronRight, Folder, FolderOpen, Search, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import {
  type CollectionFolderRow,
  type CollectionProjectSummary,
  type CollectionSourceSelection,
  MAX_COLLECTION_SOURCE_SELECTIONS,
  collectionSelectionKey,
  getCollectionSelectionsLabel,
  getCollectionSourceLabel,
  getFolderPath,
  normalizeCollectionSourceSelections,
} from "@/lib/collections";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: CollectionProjectSummary[];
  folders: CollectionFolderRow[];
  /** What the collection pulls from now. */
  value: CollectionSourceSelection[];
  onApply: (value: CollectionSourceSelection[]) => void;
  trigger: React.ReactNode;
};

// Pick any mix of projects and folders (e.g. two folders of one project to
// share with a client). Checking a project or folder covers everything inside
// it, so those rows show as included and can't be picked on their own.
export function CollectionSourcePickerDialog({
  open,
  onOpenChange,
  projects,
  folders,
  value,
  onApply,
  trigger,
}: Props) {
  const [query, setQuery] = React.useState("");
  const [draft, setDraft] = React.useState<CollectionSourceSelection[]>(value);
  const [expandedProjectIds, setExpandedProjectIds] = React.useState<Set<string>>(() => new Set());
  const [expandedFolderIds, setExpandedFolderIds] = React.useState<Set<string>>(() => new Set());

  const foldersById = React.useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders]);
  const projectsById = React.useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);

  React.useEffect(() => {
    if (!open) return;
    setQuery("");
    setDraft(value);

    // open the tree down to every picked folder
    const nextProjects = new Set<string>();
    const nextFolders = new Set<string>();
    for (const entry of value) {
      if (entry.project_id) nextProjects.add(entry.project_id);
      let cursor = entry.folder_id ? foldersById.get(entry.folder_id)?.parent_folder_id ?? null : null;
      while (cursor) {
        nextFolders.add(cursor);
        cursor = foldersById.get(cursor)?.parent_folder_id ?? null;
      }
    }
    setExpandedProjectIds(nextProjects);
    setExpandedFolderIds(nextFolders);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const normalizedQuery = query.trim().toLowerCase();

  const folderChildrenByParent = React.useMemo(() => {
    const next = new Map<string | null, CollectionFolderRow[]>();
    for (const folder of folders) {
      const key = folder.parent_folder_id ?? null;
      next.set(key, [...(next.get(key) ?? []), folder]);
    }
    for (const [key, rows] of next.entries()) {
      next.set(
        key,
        [...rows].sort((left, right) => {
          const sortDelta = (left.sort_order ?? 0) - (right.sort_order ?? 0);
          if (sortDelta !== 0) return sortDelta;
          return left.name.localeCompare(right.name);
        }),
      );
    }
    return next;
  }, [folders]);

  const libraryRootFolders = React.useMemo(
    () => (folderChildrenByParent.get(null) ?? []).filter((folder) => (folder.project_id ?? null) === null),
    [folderChildrenByParent],
  );

  const projectRootFoldersByProjectId = React.useMemo(() => {
    const next = new Map<string, CollectionFolderRow[]>();
    for (const folder of folderChildrenByParent.get(null) ?? []) {
      if (!folder.project_id) continue;
      next.set(folder.project_id, [...(next.get(folder.project_id) ?? []), folder]);
    }
    return next;
  }, [folderChildrenByParent]);

  const matchesFolder = React.useCallback((folder: CollectionFolderRow) => {
    if (!normalizedQuery) return true;
    const path = getFolderPath(folder.id, foldersById).join(" / ").toLowerCase();
    return folder.name.toLowerCase().includes(normalizedQuery) || path.includes(normalizedQuery);
  }, [foldersById, normalizedQuery]);

  const folderBranchMatches = React.useCallback((folderId: string): boolean => {
    const folder = foldersById.get(folderId);
    if (!folder) return false;
    if (matchesFolder(folder)) return true;
    return (folderChildrenByParent.get(folderId) ?? []).some((child) => folderBranchMatches(child.id));
  }, [folderChildrenByParent, foldersById, matchesFolder]);

  const visibleProjects = React.useMemo(
    () => projects.filter((project) => {
      if (!normalizedQuery) return true;
      return (
        project.name.toLowerCase().includes(normalizedQuery) ||
        (projectRootFoldersByProjectId.get(project.id) ?? []).some((folder) => folderBranchMatches(folder.id))
      );
    }),
    [folderBranchMatches, normalizedQuery, projectRootFoldersByProjectId, projects],
  );

  const draftKeys = React.useMemo(() => new Set(draft.map(collectionSelectionKey)), [draft]);
  const atLimit = draft.length >= MAX_COLLECTION_SOURCE_SELECTIONS;
  const changed = React.useMemo(
    () => draft.map(collectionSelectionKey).join("|") !== value.map(collectionSelectionKey).join("|"),
    [draft, value],
  );

  /** The picked entry that already covers this row (an ancestor folder or the project / library root). */
  const coveringSelection = React.useCallback((projectId: string | null, folderId: string) => {
    let cursor = foldersById.get(folderId)?.parent_folder_id ?? null;
    while (cursor) {
      const key = collectionSelectionKey(projectId
        ? { type: "project_folder", project_id: projectId, folder_id: cursor }
        : { type: "workspace_folder", project_id: null, folder_id: cursor });
      if (draftKeys.has(key)) return foldersById.get(cursor)?.name ?? "a parent folder";
      cursor = foldersById.get(cursor)?.parent_folder_id ?? null;
    }
    const rootKey = collectionSelectionKey(projectId
      ? { type: "project_root", project_id: projectId, folder_id: null }
      : { type: "workspace_root", project_id: null, folder_id: null });
    if (draftKeys.has(rootKey)) return projectId ? projectsById.get(projectId)?.name ?? "the project" : "Workspace Library";
    return null;
  }, [draftKeys, foldersById, projectsById]);

  function toggleSelection(entry: CollectionSourceSelection) {
    const key = collectionSelectionKey(entry);
    setDraft((prev) => {
      if (prev.some((item) => collectionSelectionKey(item) === key)) {
        return prev.filter((item) => collectionSelectionKey(item) !== key);
      }
      // adding a root / folder drops picks it now covers
      return normalizeCollectionSourceSelections({ selections: [...prev, entry] }, folders);
    });
  }

  function removeSelection(entry: CollectionSourceSelection) {
    const key = collectionSelectionKey(entry);
    setDraft((prev) => prev.filter((item) => collectionSelectionKey(item) !== key));
  }

  const toggleExpanded = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  function renderChevron(hasChildren: boolean, expanded: boolean, onToggle: () => void, label: string) {
    if (!hasChildren) return <span className="inline-flex h-5 w-5 shrink-0" />;
    return (
      <button
        type="button"
        aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
        aria-expanded={expanded}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        disabled={Boolean(normalizedQuery)}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
      >
        <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-90")} />
      </button>
    );
  }

  function renderRow(options: {
    entry: CollectionSourceSelection;
    label: string;
    depth: number;
    icon: React.ReactNode;
    chevron: React.ReactNode;
    coveredBy: string | null;
    bold?: boolean;
  }) {
    const { entry, label, depth, icon, chevron, coveredBy, bold } = options;
    const checked = draftKeys.has(collectionSelectionKey(entry));
    const disabled = Boolean(coveredBy) || (!checked && atLimit);
    return (
      <div
        role="treeitem"
        aria-selected={checked || Boolean(coveredBy)}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-sm transition-colors",
          checked ? "bg-accent text-accent-foreground" : "text-foreground/80",
          !disabled && !checked && "hover:bg-accent/50 hover:text-accent-foreground",
        )}
        style={{ paddingLeft: `${6 + depth * 16}px` }}
        title={coveredBy ? `Included with ${coveredBy}` : !checked && atLimit ? `Up to ${MAX_COLLECTION_SOURCE_SELECTIONS} sources` : undefined}
      >
        {chevron}
        <label className={cn("flex min-w-0 flex-1 items-center gap-2", disabled ? "cursor-default" : "cursor-pointer")}>
          <Checkbox
            checked={checked || Boolean(coveredBy)}
            disabled={disabled}
            onCheckedChange={() => toggleSelection(entry)}
            aria-label={`${checked ? "Remove" : "Add"} ${label}`}
            className={cn(coveredBy && "opacity-50")}
          />
          {icon}
          <span className={cn("truncate", bold && "font-medium", coveredBy && "text-muted-foreground")}>{label}</span>
          {coveredBy ? <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">Included</span> : null}
        </label>
      </div>
    );
  }

  function renderFolderTree(folder: CollectionFolderRow, depth: number, scopeProjectId: string | null): React.ReactNode {
    const children = (folderChildrenByParent.get(folder.id) ?? []).filter((child) => (child.project_id ?? null) === scopeProjectId);
    const expanded = normalizedQuery ? true : expandedFolderIds.has(folder.id);
    if (normalizedQuery && !folderBranchMatches(folder.id)) return null;
    const entry: CollectionSourceSelection = scopeProjectId
      ? { type: "project_folder", project_id: scopeProjectId, folder_id: folder.id }
      : { type: "workspace_folder", project_id: null, folder_id: folder.id };

    return (
      <div key={folder.id} role="group">
        {renderRow({
          entry,
          label: folder.name,
          depth,
          icon: <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />,
          chevron: renderChevron(children.length > 0, expanded, () => toggleExpanded(setExpandedFolderIds, folder.id), folder.name),
          coveredBy: coveringSelection(scopeProjectId, folder.id),
        })}
        {expanded && children.length > 0 ? (
          <div>{children.map((child) => renderFolderTree(child, depth + 1, scopeProjectId))}</div>
        ) : null}
      </div>
    );
  }

  const summaryLabel = getCollectionSelectionsLabel(draft, projectsById, foldersById);
  const helpText = draft.length === 0
    ? "Pick one or more projects or folders. Everything inside them, including new uploads, shows in this collection."
    : atLimit
      ? `That's the maximum of ${MAX_COLLECTION_SOURCE_SELECTIONS} sources.`
      : "New uploads to these folders show up automatically.";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={12}
        avoidCollisions={false}
        collisionPadding={12}
        sticky="always"
        // the tree shrinks so the footer (Set Source) never falls below the window
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[360px] flex-col border-border/70 p-0"
      >
        <div className="shrink-0 border-b border-border px-3 py-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Auto-Import Sources</div>
            <Badge variant="secondary">{draft.length > 0 ? `${draft.length} selected` : "Live"}</Badge>
          </div>
          {draft.length > 0 ? (
            <div className="mb-3 flex max-h-[76px] flex-wrap gap-1.5 overflow-y-auto" aria-label="Selected sources">
              {draft.map((entry) => {
                const label = getCollectionSourceLabel(entry.type, entry.project_id, entry.folder_id, projectsById, foldersById);
                return (
                  <span
                    key={collectionSelectionKey(entry)}
                    className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/60 bg-muted/40 py-0.5 pl-2 pr-0.5 text-xs text-foreground/90"
                    title={label}
                  >
                    {entry.folder_id ? <FolderOpen className="h-3 w-3 shrink-0 text-primary" /> : <Folder className="h-3 w-3 shrink-0 text-primary" />}
                    <span className="truncate">{label}</span>
                    <button
                      type="button"
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={`Remove ${label}`}
                      onClick={() => removeSelection(entry)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          ) : (
            <div className="mb-3 flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="truncate">{summaryLabel}</span>
            </div>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search folders and projects"
              className="h-9 border-border/70 bg-background/60 pl-9"
            />
          </div>
          <div className="mt-2 text-[11px] leading-5 text-muted-foreground">{helpText}</div>
        </div>

        <ScrollArea className="h-[316px] min-h-[120px] shrink px-2.5 py-2">
          <div className="space-y-3 pb-3" role="tree" aria-multiselectable="true" aria-label="Sources">
            <div className="px-2 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Workspace Library
            </div>
            <div className="mx-1">
              {renderRow({
                entry: { type: "workspace_root", project_id: null, folder_id: null },
                label: "Workspace Library",
                depth: 0,
                icon: <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />,
                chevron: renderChevron(false, false, () => undefined, "Workspace Library"),
                coveredBy: null,
              })}
              {libraryRootFolders.map((folder) => renderFolderTree(folder, 1, null))}
            </div>

            <div className="px-2 pt-1 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Projects
            </div>

            {visibleProjects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/60 px-4 py-8 text-center text-sm text-muted-foreground">
                No folders or projects matched your search.
              </div>
            ) : (
              visibleProjects.map((project) => {
                const rootFolders = projectRootFoldersByProjectId.get(project.id) ?? [];
                const expanded = normalizedQuery ? true : expandedProjectIds.has(project.id);
                return (
                  <div key={project.id} className="rounded-lg border border-border/60 bg-muted/20 p-0.5" role="group">
                    {renderRow({
                      entry: { type: "project_root", project_id: project.id, folder_id: null },
                      label: project.name,
                      depth: 0,
                      icon: <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />,
                      chevron: renderChevron(rootFolders.length > 0, expanded, () => toggleExpanded(setExpandedProjectIds, project.id), project.name),
                      coveredBy: null,
                      bold: true,
                    })}
                    {expanded && rootFolders.length > 0 ? (
                      <div className="pb-1">{rootFolders.map((folder) => renderFolderTree(folder, 1, project.id))}</div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </ScrollArea>

        <div className="shrink-0 border-t border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <Button variant="ghost" size="sm" disabled={draft.length === 0} onClick={() => setDraft([])}>
              Clear all
            </Button>
            <Button
              size="sm"
              disabled={!changed}
              onClick={() => {
                onApply(draft);
                onOpenChange(false);
              }}
            >
              {draft.length > 1 ? `Use ${draft.length} sources` : "Set Source"}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
