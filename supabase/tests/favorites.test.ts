import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FAVORITES_PER_WORKSPACE_LIMIT,
  applyFavoriteRemove,
  applyFavoriteReorder,
  applyFavoriteUpsert,
  favoriteHref,
  favoriteKey,
  folderAncestorNames,
  parseFavoriteTarget,
  resolveFavoriteItems,
  type FavoriteFolderRow,
  type FavoriteItem,
  type FavoriteProjectRow,
  type FavoriteRow,
} from "../shared/favorites.ts";

const dir = path.dirname(fileURLToPath(import.meta.url));

test("supabase/shared/favorites.ts matches apps/web/src/lib/favorites.ts (bodies)", () => {
  const marker = "export const FAVORITES_PER_WORKSPACE_LIMIT";
  const stripHeader = (src: string) => src.slice(src.indexOf(marker));
  const server = fs.readFileSync(path.join(dir, "../shared/favorites.ts"), "utf8");
  const web = fs.readFileSync(path.join(dir, "../../apps/web/src/lib/favorites.ts"), "utf8");
  assert.ok(server.includes(marker));
  assert.equal(stripHeader(server), stripHeader(web));
});

const WS = "ws-1";
const projects: FavoriteProjectRow[] = [
  { id: "p1", name: "Brand Refresh", workspace_id: WS, status: "active" },
  { id: "p2", name: "Old Campaign", workspace_id: WS, status: "archived" },
  { id: "p3", name: "Gone", workspace_id: WS, status: "deleted" },
  { id: "p4", name: "Other WS", workspace_id: "ws-2", status: "active" },
];
const folders: FavoriteFolderRow[] = [
  { id: "f1", name: "Social", workspace_id: WS, project_id: "p1", parent_folder_id: null, deleted_at: null },
  { id: "f2", name: "Stories", workspace_id: WS, project_id: "p1", parent_folder_id: "f1", deleted_at: null },
  { id: "f3", name: "Trashed", workspace_id: WS, project_id: "p1", parent_folder_id: null, deleted_at: "2026-01-01" },
  { id: "f4", name: "In deleted project", workspace_id: WS, project_id: "p3", parent_folder_id: null, deleted_at: null },
  { id: "f5", name: "Library", workspace_id: WS, project_id: null, parent_folder_id: null, deleted_at: null },
];

function row(id: string, target: { project_id?: string; folder_id?: string }, sort_order = 0, created_at = "2026-11-01T00:00:00Z"): FavoriteRow {
  return { id, project_id: target.project_id ?? null, folder_id: target.folder_id ?? null, sort_order, created_at };
}

test("favoriteKey is stable per kind and id", () => {
  assert.equal(favoriteKey("project", "p1"), "project:p1");
  assert.equal(favoriteKey("folder", "f1"), "folder:f1");
});

test("parseFavoriteTarget accepts exactly one of project_id / folder_id", () => {
  assert.deepEqual(parseFavoriteTarget({ project_id: " p1 " }), { kind: "project", id: "p1" });
  assert.deepEqual(parseFavoriteTarget({ folderId: "f1" }), { kind: "folder", id: "f1" });
  assert.equal(parseFavoriteTarget({}), null);
  assert.equal(parseFavoriteTarget({ project_id: "p1", folder_id: "f1" }), null);
  assert.equal(parseFavoriteTarget({ project_id: "" }), null);
  assert.equal(parseFavoriteTarget(null), null);
});

test("folderAncestorNames returns root-first names and survives cycles", () => {
  const byId = new Map(folders.map((f) => [f.id, f]));
  assert.deepEqual(folderAncestorNames("f2", byId), ["Social"]);
  assert.deepEqual(folderAncestorNames("f1", byId), []);
  const cyclic = new Map<string, FavoriteFolderRow>([
    ["a", { id: "a", name: "A", workspace_id: WS, project_id: "p1", parent_folder_id: "b", deleted_at: null }],
    ["b", { id: "b", name: "B", workspace_id: WS, project_id: "p1", parent_folder_id: "a", deleted_at: null }],
  ]);
  assert.doesNotThrow(() => folderAncestorNames("a", cyclic));
});

test("resolveFavoriteItems resolves projects and folders, hides deleted/out-of-workspace targets, flags archived", () => {
  const rows = [
    row("r1", { project_id: "p1" }, 0),
    row("r2", { project_id: "p2" }, 1),
    row("r3", { project_id: "p3" }, 2),
    row("r4", { project_id: "p4" }, 3),
    row("r5", { folder_id: "f2" }, 4),
    row("r6", { folder_id: "f3" }, 5),
    row("r7", { folder_id: "f4" }, 6),
    row("r8", { folder_id: "f5" }, 7),
    row("r9", { project_id: "missing" }, 8),
  ];
  const items = resolveFavoriteItems(rows, projects, folders, WS);
  assert.deepEqual(items.map((i) => i.id), ["r1", "r2", "r5"]);

  const [p1, p2, f2] = items;
  assert.equal(p1.kind, "project");
  assert.equal(p1.target_id, "p1");
  assert.equal(p1.name, "Brand Refresh");
  assert.equal(p1.archived, false);
  assert.equal(p2.archived, true);
  assert.equal(f2.kind, "folder");
  assert.equal(f2.project_id, "p1");
  assert.equal(f2.project_name, "Brand Refresh");
  assert.deepEqual(f2.folder_path, ["Social"]);
});

test("a folder inside an archived project is flagged archived", () => {
  const items = resolveFavoriteItems(
    [row("r1", { folder_id: "fa" })],
    [{ id: "pa", name: "Archived", workspace_id: WS, status: "archived" }],
    [{ id: "fa", name: "Final", workspace_id: WS, project_id: "pa", parent_folder_id: null, deleted_at: null }],
    WS,
  );
  assert.equal(items[0].archived, true);
});

test("a folder moved to another project follows the folder (href uses its current project)", () => {
  const moved = folders.map((f) => (f.id === "f1" ? { ...f, project_id: "p2" } : f));
  const [item] = resolveFavoriteItems([row("r1", { folder_id: "f1" })], projects, moved, WS);
  assert.equal(item.project_id, "p2");
  assert.equal(favoriteHref(WS, item), "/workspace/ws-1/projects/p2?folder=f1");
});

test("resolveFavoriteItems orders by sort_order then created_at", () => {
  const rows = [
    row("b", { project_id: "p1" }, 1, "2026-11-02T00:00:00Z"),
    row("a", { project_id: "p2" }, 1, "2026-11-01T00:00:00Z"),
    row("c", { folder_id: "f1" }, 0, "2026-11-03T00:00:00Z"),
  ];
  assert.deepEqual(resolveFavoriteItems(rows, projects, folders, WS).map((i) => i.id), ["c", "a", "b"]);
});

test("favoriteHref builds project and folder URLs", () => {
  const base: Omit<FavoriteItem, "kind" | "target_id"> = {
    id: "r", name: "x", project_id: "p1", project_name: "Brand Refresh", folder_path: [], archived: false, sort_order: 0, created_at: "",
  };
  assert.equal(favoriteHref(WS, { ...base, kind: "project", target_id: "p1" }), "/workspace/ws-1/projects/p1");
  assert.equal(favoriteHref(WS, { ...base, kind: "folder", target_id: "f 1" }), "/workspace/ws-1/projects/p1?folder=f%201");
});

function item(id: string, kind: "project" | "folder", target_id: string, sort_order: number): FavoriteItem {
  return { id, kind, target_id, name: id, project_id: kind === "project" ? target_id : "p1", project_name: "P", folder_path: [], archived: false, sort_order, created_at: "" };
}

test("applyFavoriteUpsert appends new items and replaces an existing one for the same target", () => {
  const list = [item("a", "project", "p1", 0)];
  const added = applyFavoriteUpsert(list, item("tmp", "folder", "f1", 1));
  assert.deepEqual(added.map((i) => i.id), ["a", "tmp"]);
  const replaced = applyFavoriteUpsert(added, item("real", "folder", "f1", 1));
  assert.deepEqual(replaced.map((i) => i.id), ["a", "real"]);
  assert.equal(list.length, 1, "does not mutate the input");
});

test("applyFavoriteRemove removes by target", () => {
  const list = [item("a", "project", "p1", 0), item("b", "folder", "f1", 1)];
  assert.deepEqual(applyFavoriteRemove(list, { kind: "folder", id: "f1" }).map((i) => i.id), ["a"]);
  assert.deepEqual(applyFavoriteRemove(list, { kind: "folder", id: "nope" }).map((i) => i.id), ["a", "b"]);
});

test("applyFavoriteReorder follows the given ids, renumbers sort_order, and keeps unknown items at the end", () => {
  const list = [item("a", "project", "p1", 0), item("b", "project", "p2", 1), item("c", "folder", "f1", 2)];
  const next = applyFavoriteReorder(list, ["c", "a", "ghost"]);
  assert.deepEqual(next.map((i) => i.id), ["c", "a", "b"]);
  assert.deepEqual(next.map((i) => i.sort_order), [0, 1, 2]);
});

test("there is a sane per-workspace limit", () => {
  assert.ok(FAVORITES_PER_WORKSPACE_LIMIT >= 50 && FAVORITES_PER_WORKSPACE_LIMIT <= 500);
});
