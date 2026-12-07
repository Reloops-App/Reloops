// What goes into a downloaded ZIP, and under which path. One set of rules for
// every in-app download (whole project, one folder, a selection), matching how
// Google Drive / Dropbox / Frame.io behave:
//
// - Folder:    "Parent.zip"  -> Parent/...            (no project prefix in the
//              zip name; unzip tools create a folder named after the zip, so
//              "Project - Parent.zip" extracted as Project - Parent/Parent/...)
// - Project:   "Project.zip" -> Project/...           (one top folder)
// - Selection: "<where you are> (N items).zip" -> each selected folder is a
//              top-level folder, each selected file sits at the top; a file or
//              folder already inside a selected folder isn't added twice.
//              Exactly one folder = that folder's download; exactly one file =
//              a direct download (singleFile), no zip.
// - Only the current version of each version stack (what the grid shows).
// - Same-named files/folders get " (2)" instead of overwriting each other.
//
// Dependency-free (no "@/" imports) so it is unit-tested with plain node; the
// app's sanitize / duplicate-suffix helpers are passed in.
import { topOfEachStack } from "./shareProjectGrid.ts";

export type PlanFolder = { id: string; name: string; parent_folder_id?: string | null };
export type PlanAsset = {
  id: string;
  folder_id?: string | null;
  name?: string | null;
  title?: string | null;
  parent_asset_id?: string | null;
  version_no?: number | null;
  created_at?: string | null;
};
export type ArchivePlan<A> = {
  archiveName: string;
  entries: Array<{ asset: A; path: string }>;
  /** Set when the selection is exactly one file: download it directly. */
  singleFile?: A;
};
type Helpers = {
  sanitize: (name: string) => string;
  appendSuffix: (path: string, occurrence: number) => string;
};

const rootIdOf = (a: PlanAsset) => (a.parent_asset_id ? String(a.parent_asset_id) : String(a.id));

function makeTools<A extends PlanAsset>(assets: A[], folders: PlanFolder[], { sanitize, appendSuffix }: Helpers) {
  const byId = new Map(folders.map((f) => [String(f.id), f]));
  const clean = (name: string | null | undefined, fallback: string) => sanitize(String(name ?? "")) || fallback;
  const fileName = (a: A) => clean(a.name ?? a.title, "asset");

  /** Folder names from `stopAt` (inclusive; or the project root) down to folderId. */
  function partsFrom(folderId: string | null | undefined, stopAt: string | null): string[] | null {
    const parts: string[] = [];
    const seen = new Set<string>();
    let cursor = folderId ? String(folderId) : null;
    while (cursor) {
      if (seen.has(cursor)) return null;
      seen.add(cursor);
      const folder = byId.get(cursor);
      if (!folder) return null;
      parts.unshift(clean(folder.name, "folder"));
      if (stopAt && cursor === stopAt) return parts;
      cursor = folder.parent_folder_id ? String(folder.parent_folder_id) : null;
    }
    return stopAt ? null : parts; // null: not inside stopAt
  }

  function isWithin(folderId: string | null | undefined, ancestorId: string) {
    let cursor = folderId ? String(folderId) : null;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      if (cursor === ancestorId) return true;
      seen.add(cursor);
      cursor = byId.get(cursor)?.parent_folder_id ? String(byId.get(cursor)!.parent_folder_id) : null;
    }
    return false;
  }

  const current = topOfEachStack(assets);
  const currentByRoot = new Map(current.map((a) => [rootIdOf(a), a]));

  function finalize(rows: Array<{ asset: A; path: string }>) {
    const used = new Map<string, number>();
    return rows.map(({ asset, path }) => {
      const key = path.toLowerCase();
      const seen = used.get(key) ?? 0;
      used.set(key, seen + 1);
      return { asset, path: appendSuffix(path, seen) };
    });
  }

  return { byId, clean, fileName, partsFrom, isWithin, current, currentByRoot, finalize };
}

export function planFolderArchive<A extends PlanAsset>(input: { folderId: string; assets: A[]; folders: PlanFolder[] } & Helpers): ArchivePlan<A> {
  const t = makeTools(input.assets, input.folders, input);
  const folderId = String(input.folderId);
  const top = t.clean(t.byId.get(folderId)?.name, "folder");
  const rows: Array<{ asset: A; path: string }> = [];
  for (const asset of t.current) {
    const parts = t.partsFrom(asset.folder_id, folderId);
    if (!parts) continue;
    rows.push({ asset, path: [...parts, t.fileName(asset)].join("/") });
  }
  return { archiveName: `${top}.zip`, entries: t.finalize(rows) };
}

export function planProjectArchive<A extends PlanAsset>(input: { projectName: string; assets: A[]; folders: PlanFolder[] } & Helpers): ArchivePlan<A> {
  const t = makeTools(input.assets, input.folders, input);
  const top = t.clean(input.projectName, "project");
  const rows = t.current.map((asset) => ({
    asset,
    path: [top, ...(t.partsFrom(asset.folder_id, null) ?? []), t.fileName(asset)].join("/"),
  }));
  return { archiveName: `${top}.zip`, entries: t.finalize(rows) };
}

export function planSelectionArchive<A extends PlanAsset>(input: {
  contextName: string;
  folderIds: string[];
  rootIds: string[];
  assets: A[];
  folders: PlanFolder[];
} & Helpers): ArchivePlan<A> {
  const t = makeTools(input.assets, input.folders, input);
  const selected = [...new Set(input.folderIds.map(String))].filter((id) => t.byId.has(id));
  // drop folders that sit inside another selected folder
  const topFolders = selected.filter((id) => !selected.some((other) => other !== id && t.isWithin(id, other)));
  const files = [...new Set(input.rootIds.map(String))]
    .map((rootId) => t.currentByRoot.get(rootId))
    .filter((a): a is A => Boolean(a))
    .filter((a) => !topFolders.some((fid) => t.isWithin(a.folder_id, fid)));

  if (topFolders.length === 1 && files.length === 0) {
    return planFolderArchive({ ...input, folderId: topFolders[0] });
  }
  if (topFolders.length === 0 && files.length === 1) {
    return { archiveName: `${t.fileName(files[0])}`, entries: [{ asset: files[0], path: t.fileName(files[0]) }], singleFile: files[0] };
  }

  const rows: Array<{ asset: A; path: string }> = [];
  const topNames = new Map<string, number>();
  for (const folderId of topFolders) {
    const base = t.clean(t.byId.get(folderId)?.name, "folder");
    const n = (topNames.get(base.toLowerCase()) ?? 0) + 1;
    topNames.set(base.toLowerCase(), n);
    const top = n === 1 ? base : `${base} (${n})`;
    for (const asset of t.current) {
      const parts = t.partsFrom(asset.folder_id, folderId);
      if (!parts) continue;
      rows.push({ asset, path: [top, ...parts.slice(1), t.fileName(asset)].join("/") });
    }
  }
  for (const asset of files) rows.push({ asset, path: t.fileName(asset) });

  const count = topFolders.length + files.length;
  const context = t.clean(input.contextName, "selection");
  return { archiveName: `${context} (${count} item${count === 1 ? "" : "s"}).zip`, entries: t.finalize(rows) };
}
