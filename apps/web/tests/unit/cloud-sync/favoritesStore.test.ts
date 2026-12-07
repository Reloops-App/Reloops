import { test } from "vitest";
import assert from "node:assert/strict";

import { createFavoritesStore, type FavoritesApi } from "@/lib/favoritesStore";
import type { FavoriteItem, FavoriteTarget } from "@/lib/favorites";

const WS = "ws-1";

function item(kind: "project" | "folder", target_id: string, id = `row-${target_id}`, sort_order = 0): FavoriteItem {
  return {
    id, kind, target_id, name: target_id, project_id: kind === "project" ? target_id : "p1", project_name: "P",
    folder_path: [], archived: false, sort_order, created_at: "2026-11-01T00:00:00Z",
  };
}

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fakeApi(initial: FavoriteItem[] = []) {
  const server = new Map(initial.map((i) => [`${i.kind}:${i.target_id}`, i]));
  const calls: string[] = [];
  let failNext = false;
  const api: FavoritesApi = {
    async list() {
      calls.push("list");
      return [...server.values()];
    },
    async add(target: FavoriteTarget) {
      calls.push(`add:${target.kind}:${target.id}`);
      if (failNext) { failNext = false; throw new Error("boom"); }
      const saved = item(target.kind, target.id, `srv-${target.id}`, server.size);
      server.set(`${target.kind}:${target.id}`, saved);
      return saved;
    },
    async remove(target: FavoriteTarget) {
      calls.push(`remove:${target.kind}:${target.id}`);
      if (failNext) { failNext = false; throw new Error("boom"); }
      server.delete(`${target.kind}:${target.id}`);
    },
    async reorder(ids: string[]) {
      calls.push(`reorder:${ids.join(",")}`);
    },
  };
  return { api, server, calls, failNextCall: () => { failNext = true; } };
}

test("load fills the snapshot and notifies subscribers; snapshot reference is stable between changes", async () => {
  const { api } = fakeApi([item("project", "p1")]);
  const store = createFavoritesStore(api);
  let notified = 0;
  store.subscribe(() => { notified += 1; });
  const before = store.getSnapshot(WS);
  assert.equal(before.loaded, false);
  assert.equal(store.getSnapshot(WS), before, "stable reference when nothing changed");
  await store.load(WS);
  const after = store.getSnapshot(WS);
  assert.equal(after.loaded, true);
  assert.deepEqual(after.items.map((i) => i.target_id), ["p1"]);
  assert.ok(notified > 0);
  assert.equal(store.isFavorite(WS, { kind: "project", id: "p1" }), true);
  assert.equal(store.isFavorite(WS, { kind: "folder", id: "p1" }), false);
});

test("load dedupes concurrent calls and skips when fresh unless forced", async () => {
  const { api, calls } = fakeApi();
  const store = createFavoritesStore(api);
  await Promise.all([store.load(WS), store.load(WS)]);
  assert.equal(calls.filter((c) => c === "list").length, 1);
  await store.load(WS);
  assert.equal(calls.filter((c) => c === "list").length, 1, "fresh cache, no refetch");
  await store.load(WS, { force: true });
  assert.equal(calls.filter((c) => c === "list").length, 2);
});

test("toggle on is optimistic, then replaced by the server row", async () => {
  const { api } = fakeApi();
  const store = createFavoritesStore(api);
  await store.load(WS);
  const pending = store.toggle(WS, { kind: "folder", id: "f1" }, { name: "Social", project_id: "p1", project_name: "Brand" });
  const optimistic = store.getSnapshot(WS).items;
  assert.equal(optimistic.length, 1);
  assert.equal(optimistic[0].name, "Social");
  assert.equal(optimistic[0].project_id, "p1");
  assert.equal(await pending, true);
  assert.equal(store.getSnapshot(WS).items[0].id, "srv-f1");
});

test("toggle off removes immediately and resolves false", async () => {
  const { api, server } = fakeApi([item("project", "p1")]);
  const store = createFavoritesStore(api);
  await store.load(WS);
  const pending = store.toggle(WS, { kind: "project", id: "p1" });
  assert.equal(store.getSnapshot(WS).items.length, 0);
  assert.equal(await pending, false);
  assert.equal(server.size, 0);
});

test("a failed toggle rolls back to the server truth and rethrows", async () => {
  const { api, failNextCall } = fakeApi([item("project", "p1")]);
  const store = createFavoritesStore(api);
  await store.load(WS);
  failNextCall();
  await assert.rejects(store.toggle(WS, { kind: "project", id: "p1" }), /boom/);
  assert.equal(store.isFavorite(WS, { kind: "project", id: "p1" }), true);
});

test("rapid double toggle ends in the last requested state and sends requests in order", async () => {
  const gate = deferred<void>();
  const { api, calls, server } = fakeApi();
  const slowAdd = api.add;
  api.add = async (target) => { await gate.promise; return slowAdd(target); };
  const store = createFavoritesStore(api);
  await store.load(WS);
  const first = store.toggle(WS, { kind: "project", id: "p1" }, { name: "P1" });
  const second = store.toggle(WS, { kind: "project", id: "p1" });
  assert.equal(store.isFavorite(WS, { kind: "project", id: "p1" }), false, "UI reflects the latest click");
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(calls.filter((c) => c !== "list"), ["add:project:p1", "remove:project:p1"]);
  assert.equal(server.size, 0);
  assert.equal(store.isFavorite(WS, { kind: "project", id: "p1" }), false, "stale add response doesn't resurrect it");
});

test("setFavorite(on) is idempotent and does not call the server when already in that state", async () => {
  const { api, calls } = fakeApi([item("project", "p1")]);
  const store = createFavoritesStore(api);
  await store.load(WS);
  assert.equal(await store.setFavorite(WS, { kind: "project", id: "p1" }, true), true);
  assert.deepEqual(calls, ["list"]);
});

test("reorder is optimistic and sends the full id order", async () => {
  const { api, calls } = fakeApi([item("project", "a", "ra", 0), item("project", "b", "rb", 1)]);
  const store = createFavoritesStore(api);
  await store.load(WS);
  await store.reorder(WS, ["rb", "ra"]);
  assert.deepEqual(store.getSnapshot(WS).items.map((i) => i.id), ["rb", "ra"]);
  assert.ok(calls.includes("reorder:rb,ra"));
});

test("workspaces are independent", async () => {
  const { api } = fakeApi([item("project", "p1")]);
  const store = createFavoritesStore(api);
  await store.load(WS);
  assert.equal(store.getSnapshot("ws-2").items.length, 0);
});
