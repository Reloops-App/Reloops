import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  collectionSelectionProjectIds,
  collectionSelectionsUseLibrary,
  filterAssetsForSelections,
  normalizeCollectionSourceSelections,
} from "../shared/collectionSelections.ts";

const dir = path.dirname(fileURLToPath(import.meta.url));

// The shared server copy and the web copy must stay identical below their
// header comments (two runtimes, one algorithm).
test("supabase/shared/collectionSelections.ts matches apps/web/src/lib/collectionSelections.ts (bodies)", () => {
  const stripHeader = (src: string) => src.slice(src.indexOf("export type CollectionSourceSelection"));
  const server = fs.readFileSync(path.join(dir, "../shared/collectionSelections.ts"), "utf8");
  const web = fs.readFileSync(path.join(dir, "../../apps/web/src/lib/collectionSelections.ts"), "utf8");
  assert.equal(stripHeader(server), stripHeader(web));
});

test("legacy scalar source => 1-element selection list; empty => []", () => {
  assert.deepEqual(
    normalizeCollectionSourceSelections({ type: "project_folder", project_id: "pA", folder_id: "fA1" }),
    [{ type: "project_folder", project_id: "pA", folder_id: "fA1" }],
  );
  assert.deepEqual(normalizeCollectionSourceSelections({}), []);
});

test("dedupe + subsumption + cap", () => {
  assert.deepEqual(
    normalizeCollectionSourceSelections({
      selections: [
        { type: "project_folder", project_id: "pA", folder_id: "fA1" },
        { type: "project_folder", project_id: "pA", folder_id: "fA1" },
        { type: "project_root", project_id: "pA", folder_id: null },
      ],
    }),
    [{ type: "project_root", project_id: "pA", folder_id: null }],
  );
  assert.equal(
    normalizeCollectionSourceSelections({
      selections: Array.from({ length: 25 }, (_, i) => ({ type: "project_root", project_id: `p${i}`, folder_id: null })),
    }).length,
    10,
  );
});

test("project id / library helpers", () => {
  const sel = [
    { type: "project_folder", project_id: "pA", folder_id: "fA1" },
    { type: "project_root", project_id: "pB", folder_id: null },
    { type: "workspace_root", project_id: null, folder_id: null },
  ];
  assert.deepEqual(collectionSelectionProjectIds(sel).sort(), ["pA", "pB"]);
  assert.equal(collectionSelectionsUseLibrary(sel), true);
});

test("filterAssetsForSelections unions project-folder selections with subtree scoping", () => {
  const folders = [
    { id: "fA1", parent_folder_id: null },
    { id: "fA1a", parent_folder_id: "fA1" },
    { id: "fB1", parent_folder_id: null },
  ];
  const assets = [
    { id: "a1", collection_source_project_id: "pA", folder_id: "fA1" },
    { id: "a2", collection_source_project_id: "pA", folder_id: "fA1a" },
    { id: "a3", collection_source_project_id: "pA", folder_id: null },
    { id: "a4", collection_source_project_id: "pB", folder_id: "fB1" },
  ];
  const kept = filterAssetsForSelections(
    assets,
    [
      { type: "project_folder", project_id: "pA", folder_id: "fA1" },
      { type: "project_root", project_id: "pB", folder_id: null },
    ],
    folders,
  ).map((a) => a.id);
  assert.deepEqual(kept.sort(), ["a1", "a2", "a4"]);
});
