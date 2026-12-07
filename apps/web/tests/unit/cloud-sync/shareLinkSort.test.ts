import assert from "node:assert/strict";
import { test } from "vitest";

import { DEFAULT_SHARE_SORT, normalizeShareSort, projectSortToSave, sortShareRows } from "@/lib/shareLinkSort";

const names = (rows: { title?: string | null }[]) => rows.map((r) => r.title);

test("no saved project sort = date added, newest first: exactly what share links showed before", () => {
  const rows = [
    { id: "c", title: "IMG_10.jpg", created_at: "2026-01-01T00:00:00Z" },
    { id: "a", title: "IMG_9.jpg", created_at: "2026-01-03T00:00:00Z" },
    { id: "b", title: "img_1.jpg", created_at: "2026-01-02T00:00:00Z" },
  ];
  assert.deepEqual(names(sortShareRows(rows, null)), ["IMG_9.jpg", "img_1.jpg", "IMG_10.jpg"]);
  assert.deepEqual(DEFAULT_SHARE_SORT, { key: "createdAt", dir: "desc" });
});

test("name sorts are number-aware (camera order); input is not mutated", () => {
  const rows = [{ id: "c", title: "IMG_10.jpg" }, { id: "a", title: "IMG_9.jpg" }, { id: "b", title: "img_1.jpg" }, { id: "d", title: "IMG_100.jpg" }];
  const copy = rows.slice();
  assert.deepEqual(names(sortShareRows(rows, { key: "name", dir: "asc" })), ["img_1.jpg", "IMG_9.jpg", "IMG_10.jpg", "IMG_100.jpg"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "name", dir: "desc" })), ["IMG_100.jpg", "IMG_10.jpg", "IMG_9.jpg", "img_1.jpg"]);
  assert.deepEqual(rows, copy);
});

test("other keys mirror the project page: primary key by direction, ties by name A to Z", () => {
  const rows = [
    { id: "1", title: "b.png", created_at: "2026-01-02T00:00:00Z", updated_at: "2026-03-01T00:00:00Z", mime_type: "image/png", size_bytes: 10, status: "approved" },
    { id: "2", title: "a.mp4", created_at: "2026-01-02T00:00:00Z", updated_at: null, mime_type: "video/mp4", size_bytes: null, status: null },
    { id: "3", title: "c.pdf", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-02-01T00:00:00Z", mime_type: "application/pdf", size_bytes: 99, status: "needs_review" },
  ];
  assert.deepEqual(names(sortShareRows(rows, { key: "createdAt", dir: "desc" })), ["a.mp4", "b.png", "c.pdf"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "createdAt", dir: "asc" })), ["c.pdf", "a.mp4", "b.png"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "updatedAt", dir: "desc" })), ["b.png", "c.pdf", "a.mp4"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "sizeBytes", dir: "desc" })), ["c.pdf", "b.png", "a.mp4"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "fileType", dir: "asc" })), ["b.png", "a.mp4", "c.pdf"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "fileExtension", dir: "asc" })), ["a.mp4", "c.pdf", "b.png"]);
  assert.deepEqual(names(sortShareRows(rows, { key: "status", dir: "asc" })), ["a.mp4", "c.pdf", "b.png"]);
});

test("equal rows keep a stable order (by id)", () => {
  const rows = [{ id: "z", title: "same.jpg" }, { id: "a", title: "same.jpg" }];
  const byName = { key: "name", dir: "asc" } as const;
  assert.deepEqual(sortShareRows(rows, byName).map((r) => r.id), ["a", "z"]);
  assert.deepEqual(sortShareRows(rows.slice().reverse(), byName).map((r) => r.id), ["a", "z"]);
});

test("normalizeShareSort accepts only known keys/directions", () => {
  assert.deepEqual(normalizeShareSort("name", "desc"), { key: "name", dir: "desc" });
  assert.equal(normalizeShareSort("none", "desc"), null);
  assert.equal(normalizeShareSort("name", "sideways"), null);
  assert.equal(normalizeShareSort(null, null), null);
  assert.equal(normalizeShareSort("title; drop table", "asc"), null);
});

test("projectSortToSave: the page's sort as stored on the project; its default ('none') clears it", () => {
  assert.deepEqual(projectSortToSave("name", "desc"), { asset_sort_key: "name", asset_sort_dir: "desc" });
  assert.deepEqual(projectSortToSave("sizeBytes", "asc"), { asset_sort_key: "sizeBytes", asset_sort_dir: "asc" });
  assert.deepEqual(projectSortToSave("none", "desc"), { asset_sort_key: null, asset_sort_dir: null });
  assert.deepEqual(projectSortToSave("bogus", "x"), { asset_sort_key: null, asset_sort_dir: null });
});
