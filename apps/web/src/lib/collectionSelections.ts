// Where a collection pulls its assets from. A collection source is a list of
// selections (a whole project, a folder of a project, the workspace library or
// a library folder); an asset is in the collection when it matches ANY of
// them. Older collections stored a single selection in the scalar
// source.type / project_id / folder_id fields; those still work and are kept
// in sync with selections[0].
//
// Kept body-identical to supabase/shared/collectionSelections.ts (two
// runtimes, one algorithm); supabase/tests/collectionSelections.test.ts diffs
// them. Dependency-free so plain node can unit test it.
export type CollectionSourceSelection = {
  type: CollectionSourceSelectionType;
  project_id: string | null;
  folder_id: string | null;
};
export type CollectionSourceSelectionType = "project_root" | "project_folder" | "workspace_root" | "workspace_folder";

export const MAX_COLLECTION_SOURCE_SELECTIONS = 10;

type SelectionFolder = { id: string; parent_folder_id?: string | null };
type SelectionAsset = {
  folder_id?: string | null;
  project_id?: string | null;
  collection_source_project_id?: string | null;
};

const SELECTION_TYPES = new Set<string>(["project_root", "project_folder", "workspace_root", "workspace_folder"]);

function selectionId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** One raw entry -> a clean selection (irrelevant ids nulled), or null when unusable. */
export function toCollectionSourceSelection(value: unknown): CollectionSourceSelection | null {
  if (!isObject(value)) return null;
  const type = selectionId(value.type);
  if (!type || !SELECTION_TYPES.has(type)) return null;
  const projectId = selectionId(value.project_id ?? value.projectId);
  const folderId = selectionId(value.folder_id ?? value.folderId);
  if (type === "workspace_root") return { type, project_id: null, folder_id: null };
  if (type === "workspace_folder") return folderId ? { type, project_id: null, folder_id: folderId } : null;
  if (type === "project_root") return projectId ? { type, project_id: projectId, folder_id: null } : null;
  return projectId && folderId ? { type: "project_folder", project_id: projectId, folder_id: folderId } : null;
}

export function collectionSelectionKey(selection: CollectionSourceSelection) {
  return `${selection.type}:${selection.project_id ?? ""}:${selection.folder_id ?? ""}`;
}

function folderParentMap(folders: SelectionFolder[] | null | undefined) {
  const parents = new Map<string, string | null>();
  for (const folder of folders ?? []) parents.set(String(folder.id), folder.parent_folder_id ? String(folder.parent_folder_id) : null);
  return parents;
}

function isFolderInside(folderId: string | null | undefined, ancestorId: string, parents: Map<string, string | null>) {
  let cursor = folderId ? String(folderId) : null;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === ancestorId) return true;
    seen.add(cursor);
    cursor = parents.get(cursor) ?? null;
  }
  return false;
}

/** Same scope = same project (or both in the library). */
function sameScope(left: CollectionSourceSelection, right: CollectionSourceSelection) {
  const leftLibrary = left.type === "workspace_root" || left.type === "workspace_folder";
  const rightLibrary = right.type === "workspace_root" || right.type === "workspace_folder";
  if (leftLibrary !== rightLibrary) return false;
  return leftLibrary || left.project_id === right.project_id;
}

/** True when `inner` is already covered by `outer` (a root covers its folders; a folder covers its subfolders). */
function coveredBy(inner: CollectionSourceSelection, outer: CollectionSourceSelection, parents: Map<string, string | null>) {
  if (!sameScope(inner, outer) || collectionSelectionKey(inner) === collectionSelectionKey(outer)) return false;
  if (outer.type === "project_root" || outer.type === "workspace_root") return true;
  if (!inner.folder_id || !outer.folder_id) return false;
  return isFolderInside(inner.folder_id, outer.folder_id, parents);
}

/**
 * The selection list of a collection source. Reads `source.selections`; an
 * older writer that only knows the scalar fields wins when it changed them
 * (its scalar no longer matches selections[0]). Deduped, entries already
 * covered by another entry dropped (needs `folders` for folder-in-folder),
 * capped at MAX_COLLECTION_SOURCE_SELECTIONS.
 */
export function normalizeCollectionSourceSelections(
  source: unknown,
  folders?: SelectionFolder[] | null,
): CollectionSourceSelection[] {
  const input = isObject(source) ? source : {};
  const listed = Array.isArray(input.selections)
    ? input.selections.map(toCollectionSourceSelection).filter((entry): entry is CollectionSourceSelection => Boolean(entry))
    : null;
  const hasScalar = input.type !== undefined;
  const scalar = toCollectionSourceSelection(input);

  let raw: CollectionSourceSelection[];
  if (listed && (!hasScalar || (listed.length > 0 && scalar && collectionSelectionKey(listed[0]) === collectionSelectionKey(scalar)))) {
    raw = listed;
  } else {
    raw = scalar ? [scalar] : [];
  }

  const seen = new Set<string>();
  const unique = raw.filter((entry) => {
    const key = collectionSelectionKey(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const parents = folderParentMap(folders);
  return unique
    .filter((entry) => !unique.some((other) => coveredBy(entry, other, parents)))
    .slice(0, MAX_COLLECTION_SOURCE_SELECTIONS);
}

/** Distinct project ids the selections read from. */
export function collectionSelectionProjectIds(selections: CollectionSourceSelection[]) {
  return [...new Set(selections.map((entry) => entry.project_id).filter((id): id is string => Boolean(id)))];
}

/** True when any selection reads from the workspace library. */
export function collectionSelectionsUseLibrary(selections: CollectionSourceSelection[]) {
  return selections.some((entry) => entry.type === "workspace_root" || entry.type === "workspace_folder");
}

/** The project an asset was loaded for (null = workspace library). */
export function collectionAssetProjectId(asset: SelectionAsset) {
  return selectionId(asset.collection_source_project_id) ?? selectionId(asset.project_id);
}

// The workspace library listing is every asset of the workspace (as before
// selections existed), so library selections match on folder only.
function assetMatchesSelection(asset: SelectionAsset, selection: CollectionSourceSelection, parents: Map<string, string | null>) {
  if (selection.type === "workspace_root") return true;
  if (selection.type === "workspace_folder") return isFolderInside(asset.folder_id, selection.folder_id!, parents);
  const projectId = collectionAssetProjectId(asset);
  if (projectId !== selection.project_id) return false;
  if (selection.type === "project_root") return true;
  return isFolderInside(asset.folder_id, selection.folder_id!, parents);
}

/** Assets that match any selection (a folder selection includes its subfolders). */
export function filterAssetsForSelections<A extends SelectionAsset>(
  assets: A[],
  selections: CollectionSourceSelection[],
  folders: SelectionFolder[],
): A[] {
  if (selections.length === 0) return [];
  const parents = folderParentMap(folders);
  return assets.filter((asset) => selections.some((selection) => assetMatchesSelection(asset, selection, parents)));
}

/**
 * The selection an asset's folder is shown under: the deepest selected folder
 * that contains it, else the root selection of its project / the library.
 * Used to label folder sections relative to what was picked.
 */
export function collectionSelectionForFolder(
  projectId: string | null,
  folderId: string | null,
  selections: CollectionSourceSelection[],
  folders: SelectionFolder[],
): CollectionSourceSelection | null {
  const parents = folderParentMap(folders);
  const inScope = selections.filter((entry) =>
    projectId ? entry.project_id === projectId : entry.type === "workspace_root" || entry.type === "workspace_folder");
  let best: CollectionSourceSelection | null = null;
  let bestDepth = -1;
  for (const entry of inScope) {
    if (!entry.folder_id) {
      if (bestDepth < 0) {
        best = entry;
        bestDepth = 0;
      }
      continue;
    }
    if (!isFolderInside(folderId, entry.folder_id, parents)) continue;
    let depth = 1;
    let cursor = parents.get(entry.folder_id) ?? null;
    while (cursor && depth < 1000) {
      depth += 1;
      cursor = parents.get(cursor) ?? null;
    }
    if (depth > bestDepth) {
      best = entry;
      bestDepth = depth;
    }
  }
  return best;
}
