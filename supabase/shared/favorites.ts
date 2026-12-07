// Favorites (starred projects and folders): pure logic shared by the
// `favorites` edge function. Mirrored verbatim (below this header) in
// apps/web/src/lib/favorites.ts; tests/favorites.test.ts enforces that.

export const FAVORITES_PER_WORKSPACE_LIMIT = 200;

export type FavoriteKind = "project" | "folder";

export type FavoriteTarget = { kind: FavoriteKind; id: string };

export type FavoriteRow = {
  id: string;
  project_id: string | null;
  folder_id: string | null;
  sort_order: number | null;
  created_at: string | null;
};

export type FavoriteProjectRow = {
  id: string;
  name: string;
  workspace_id: string;
  status?: string | null;
};

export type FavoriteFolderRow = {
  id: string;
  name: string;
  workspace_id: string;
  project_id: string | null;
  parent_folder_id: string | null;
  deleted_at: string | null;
};

export type FavoriteItem = {
  /** favorite row id (or a temporary id while an optimistic add is in flight) */
  id: string;
  kind: FavoriteKind;
  /** project id or folder id */
  target_id: string;
  name: string;
  /** owning project (the project itself for kind=project) */
  project_id: string;
  project_name: string;
  /** names of the folder's ancestors, root first (empty for projects / root folders) */
  folder_path: string[];
  archived: boolean;
  sort_order: number;
  created_at: string;
};

export function favoriteKey(kind: FavoriteKind, id: string): string {
  return `${kind}:${id}`;
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseFavoriteTarget(body: unknown): FavoriteTarget | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const projectId = cleanId(record.project_id ?? record.projectId);
  const folderId = cleanId(record.folder_id ?? record.folderId);
  if (projectId && folderId) return null;
  if (projectId) return { kind: "project", id: projectId };
  if (folderId) return { kind: "folder", id: folderId };
  return null;
}

export function folderAncestorNames(folderId: string, foldersById: Map<string, FavoriteFolderRow>): string[] {
  const names: string[] = [];
  const seen = new Set<string>([folderId]);
  let parentId = foldersById.get(folderId)?.parent_folder_id ?? null;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = foldersById.get(parentId);
    if (!parent) break;
    names.unshift(parent.name);
    parentId = parent.parent_folder_id;
  }
  return names;
}

function compareFavorites(a: FavoriteItem, b: FavoriteItem): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Turns raw favorite rows into display items for one workspace. Targets that
 * are deleted, missing, in another workspace, or (for folders) not inside a
 * live project are hidden, not dropped: the row stays so a restore brings the
 * favorite back.
 */
export function resolveFavoriteItems(
  rows: FavoriteRow[],
  projects: FavoriteProjectRow[],
  folders: FavoriteFolderRow[],
  workspaceId: string,
): FavoriteItem[] {
  const projectsById = new Map(projects.map((p) => [String(p.id), p]));
  const foldersById = new Map(folders.map((f) => [String(f.id), f]));
  const liveProject = (id: string | null | undefined) => {
    if (!id) return null;
    const project = projectsById.get(String(id));
    if (!project || project.status === "deleted") return null;
    if (String(project.workspace_id) !== String(workspaceId)) return null;
    return project;
  };

  const items: FavoriteItem[] = [];
  for (const row of rows) {
    const base = {
      id: String(row.id),
      sort_order: Number(row.sort_order ?? 0) || 0,
      created_at: String(row.created_at ?? ""),
    };
    if (row.project_id) {
      const project = liveProject(row.project_id);
      if (!project) continue;
      items.push({
        ...base,
        kind: "project",
        target_id: String(project.id),
        name: project.name,
        project_id: String(project.id),
        project_name: project.name,
        folder_path: [],
        archived: project.status === "archived",
      });
      continue;
    }
    if (row.folder_id) {
      const folder = foldersById.get(String(row.folder_id));
      if (!folder || folder.deleted_at) continue;
      if (String(folder.workspace_id) !== String(workspaceId)) continue;
      const project = liveProject(folder.project_id);
      if (!project) continue;
      items.push({
        ...base,
        kind: "folder",
        target_id: String(folder.id),
        name: folder.name,
        project_id: String(project.id),
        project_name: project.name,
        folder_path: folderAncestorNames(String(folder.id), foldersById),
        archived: project.status === "archived",
      });
    }
  }
  return items.sort(compareFavorites);
}

export function favoriteHref(workspaceId: string, item: Pick<FavoriteItem, "kind" | "target_id" | "project_id">): string {
  const projectPath = `/workspace/${workspaceId}/projects/${item.project_id}`;
  return item.kind === "folder" ? `${projectPath}?folder=${encodeURIComponent(item.target_id)}` : projectPath;
}

export function applyFavoriteUpsert(items: FavoriteItem[], next: FavoriteItem): FavoriteItem[] {
  const index = items.findIndex((i) => i.kind === next.kind && i.target_id === next.target_id);
  if (index === -1) return [...items, next];
  const copy = items.slice();
  copy[index] = next;
  return copy;
}

export function applyFavoriteRemove(items: FavoriteItem[], target: FavoriteTarget): FavoriteItem[] {
  return items.filter((i) => !(i.kind === target.kind && i.target_id === target.id));
}

export function applyFavoriteReorder(items: FavoriteItem[], orderedIds: string[]): FavoriteItem[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const ordered: FavoriteItem[] = [];
  const used = new Set<string>();
  for (const id of orderedIds) {
    const found = byId.get(id);
    if (!found || used.has(id)) continue;
    used.add(id);
    ordered.push(found);
  }
  for (const i of items) if (!used.has(i.id)) ordered.push(i);
  return ordered.map((i, index) => ({ ...i, sort_order: index }));
}
