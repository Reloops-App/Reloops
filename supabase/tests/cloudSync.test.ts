// Contract checks for features ported from Reloops cloud (Dec 2026): share links follow the
// project's sort, project PATCH/DELETE map to the right action, and favorites use OSS's folders.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { normalizeShareSort, projectSortToSave, sortShareRows } from "../shared/shareLinkSort.ts";

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => fs.readFileSync(path.join(dir, "..", ...p), "utf8");
const migration = (suffix: string) => {
  const file = fs.readdirSync(path.join(dir, "..", "migrations")).find((f) => f.endsWith(suffix));
  assert.ok(file, `migration *${suffix} exists`);
  return read("migrations", file!);
};

test("the server copy of shareLinkSort is the web copy verbatim", () => {
  assert.equal(read("shared", "shareLinkSort.ts"), fs.readFileSync(path.join(dir, "..", "..", "apps", "web", "src", "lib", "shareLinkSort.ts"), "utf8"));
});

test("projects get a nullable, validated sort (null = date added, newest first)", () => {
  const sql = migration("_projects_asset_sort.sql");
  assert.match(sql, /add column if not exists asset_sort_key text;/);
  assert.match(sql, /add column if not exists asset_sort_dir text;/);
  assert.match(sql, /\(asset_sort_key is null\) = \(asset_sort_dir is null\)/);
});

test("project function: PATCH updates and DELETE deletes (they used to fall through to create)", () => {
  const src = read("functions", "project", "index.ts");
  assert.match(src, /if \(method === "PATCH" \|\| method === "PUT"\) return "update";/);
  assert.match(src, /if \(method === "DELETE"\) return "delete";/);
  assert.match(src, /const action = body\.action \?\? defaultAction\(req\.method\);/);
  assert.match(src, /searchParams\.get\("id"\)/);
  assert.match(src, /if \("asset_sort_key" in body\) \{/);
  assert.match(src, /if \(!sort && body\.asset_sort_key !== null\) return json\(\{ error: "Unknown sort order" \}, \{ status: 400 \}\);/);
  // Only provided fields are written: a sort save must not blank the name.
  assert.match(src, /if \(typeof body\.name === "string"\)/);
});

test("project-share get returns files in the project's sort", () => {
  const src = read("functions", "project-share", "index.ts");
  assert.match(src, /\.select\("id, name, workspace_id, status, asset_sort_key, asset_sort_dir"\)/);
  assert.match(src, /const orderedAssetRows = sortShareRows\(/);
  assert.match(src, /await withCommentCounts\(orderedAssetRows\)/);
});

test("server ordering: default is newest first; names compare number-aware", () => {
  const rows = [
    { id: "2", title: "IMG_10.jpg", created_at: "2026-01-01T00:00:00Z" },
    { id: "1", title: "IMG_9.jpg", created_at: "2026-01-02T00:00:00Z" },
  ];
  assert.deepEqual(sortShareRows(rows, null).map((r) => r.title), ["IMG_9.jpg", "IMG_10.jpg"]);
  assert.deepEqual(sortShareRows(rows, normalizeShareSort("name", "asc")).map((r) => r.title), ["IMG_9.jpg", "IMG_10.jpg"]);
  assert.deepEqual(sortShareRows(rows, normalizeShareSort("name", "desc")).map((r) => r.title), ["IMG_10.jpg", "IMG_9.jpg"]);
  assert.deepEqual(projectSortToSave("none", "desc"), { asset_sort_key: null, asset_sort_dir: null });
});

test("favorites: table references OSS's folders table; function reads folders, tolerates no project guests", () => {
  const sql = migration("_user_favorites.sql");
  assert.match(sql, /folder_id uuid null references public\.folders\(id\) on delete cascade/);
  assert.match(sql, /revoke all on public\.user_favorites from anon, authenticated;/);
  const fn = read("functions", "favorites", "index.ts");
  assert.doesNotMatch(fn, /asset_folders/);
  assert.match(fn, /\.from\("folders"\)/);
  assert.match(fn, /if \(error\) return new Set\(\);/);
});

test("new migrations sort after every earlier one, so existing installs apply them on db push", () => {
  const files = fs.readdirSync(path.join(dir, "..", "migrations")).sort();
  const last = (suffix: string) => files.indexOf(files.find((f) => f.endsWith(suffix))!);
  assert.ok(last("_user_favorites.sql") > last("_realtime_asset_comments.sql"));
  assert.ok(last("_projects_asset_sort.sql") > last("_realtime_asset_comments.sql"));
});

test("collections: the collection's own workspace decides access for get / update / delete", () => {
  const src = read("functions", "collections", "index.ts");
  for (const action of ["get", "update", "delete"]) {
    const start = src.indexOf(`if (action === "${action}")`);
    const block = src.slice(start, src.indexOf("if (action ===", start + 10));
    assert.match(block, /loadCollectionForMember\(/, `${action} checks membership`);
  }
  assert.match(src, /isWorkspaceMember\(String\(data\.workspace_id\), userId\)/);
});

test("collections: a source list is stored with selections[0] mirrored in the scalars, and validated", () => {
  const src = read("functions", "collections", "index.ts");
  assert.match(src, /"source_selections" in body/);
  assert.match(src, /type: first\.type, project_id: first\.project_id, folder_id: first\.folder_id/);
  assert.match(src, /const invalid = await validateSourceSelections\(String\(current\.workspace_id\)/);
  assert.match(src, /if \(sourceChanged\) \{/);
  assert.match(src, /\.from\("folders"\)\.select\("id, project_id"\)\.eq\("workspace_id", workspaceId\)/);
});
