// The order files appear in on a project's share links: the project's last
// chosen sort on the project page, saved on the project
// (projects.asset_sort_key / asset_sort_dir) whenever someone changes it.
// A project without one uses DEFAULT_SHARE_SORT.
//
// Dependency-free on purpose: supabase/shared/shareLinkSort.ts is this file
// verbatim (a test checks it), so the project page and the project-share
// function can never disagree about keys or order.

export const SHARE_SORT_KEYS = ["name", "createdAt", "updatedAt", "fileExtension", "fileType", "sizeBytes", "status"] as const;
export type ShareSortKey = (typeof SHARE_SORT_KEYS)[number];
export type ShareSortDir = "asc" | "desc";
export type ShareSort = { key: ShareSortKey; dir: ShareSortDir };

/**
 * Date added, newest first: what share links always showed (listProjectAssetRows
 * returns rows newest first) and the project page's own default ("none").
 */
export const DEFAULT_SHARE_SORT: ShareSort = { key: "createdAt", dir: "desc" };

export function normalizeShareSort(key: unknown, dir: unknown): ShareSort | null {
  if (typeof key !== "string" || !(SHARE_SORT_KEYS as readonly string[]).includes(key)) return null;
  if (dir !== "asc" && dir !== "desc") return null;
  return { key: key as ShareSortKey, dir };
}

/** The project page's sort as saved on the project. Its default ("none") clears it. */
export function projectSortToSave(sortKey: string, sortDir: string): { asset_sort_key: ShareSortKey | null; asset_sort_dir: ShareSortDir | null } {
  const sort = normalizeShareSort(sortKey, sortDir);
  return { asset_sort_key: sort?.key ?? null, asset_sort_dir: sort?.dir ?? null };
}

// ---- Ordering (mirrors the project page's comparators; names compare number-aware: IMG_9 before IMG_10) ----

type SortableRow = {
  id: string;
  title?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  mime_type?: string | null;
  size_bytes?: number | null;
  status?: string | null;
  storage_path?: string | null;
};

const MIME_KIND_ORDER = ["image", "video", "audio", "pdf", "html5", "text", "application", "other"];
const STATUS_ORDER: Record<string, number> = { none: 0, needs_review: 1, in_review: 2, approved: 3 };

// Number-aware, case-insensitive name order. The project page uses it too, so both orders match.
export function compareText(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function mimeKind(type: string | null | undefined) {
  if (!type) return "other";
  const [major, minor] = type.split("/");
  if (!major) return "other";
  if (minor === "pdf") return "pdf";
  if (major === "text" && minor === "html") return "html5";
  return major;
}

function mimeRank(type: string | null | undefined) {
  const index = MIME_KIND_ORDER.indexOf(mimeKind(type));
  return index === -1 ? MIME_KIND_ORDER.length : index;
}

function extensionOf(row: SortableRow) {
  const source = row.title ?? row.storage_path ?? "";
  const dot = source.lastIndexOf(".");
  return dot === -1 || dot === source.length - 1 ? "" : source.slice(dot + 1).toLowerCase();
}

function time(value: string | null | undefined) {
  const t = value ? new Date(value).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
}

function statusRank(status: string | null | undefined) {
  return STATUS_ORDER[status ?? "none"] ?? 0;
}

function primaryCompare(key: ShareSortKey, a: SortableRow, b: SortableRow): number {
  switch (key) {
    case "createdAt":
      return time(a.created_at) - time(b.created_at);
    case "updatedAt":
      return time(a.updated_at ?? a.created_at) - time(b.updated_at ?? b.created_at);
    case "fileExtension":
      return compareText(extensionOf(a), extensionOf(b));
    case "fileType":
      return mimeRank(a.mime_type) - mimeRank(b.mime_type) || compareText(mimeKind(a.mime_type), mimeKind(b.mime_type));
    case "sizeBytes":
      return (a.size_bytes ?? -1) - (b.size_bytes ?? -1);
    case "status":
      return statusRank(a.status) - statusRank(b.status);
    default:
      return 0;
  }
}

/** A sorted copy. Name ties fall back to the id, so the order is stable between loads. */
export function sortShareRows<T extends SortableRow>(rows: T[], sort: ShareSort | null): T[] {
  const { key, dir } = sort ?? DEFAULT_SHARE_SORT;
  const sign = dir === "asc" ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const nameCompare = compareText(a.title ?? "", b.title ?? "");
    const idCompare = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    if (key === "name") return sign * nameCompare || idCompare;
    return sign * primaryCompare(key, a, b) || nameCompare || idCompare;
  });
}
