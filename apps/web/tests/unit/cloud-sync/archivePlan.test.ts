import { test } from "vitest";
import assert from "node:assert/strict";

import { planFolderArchive, planProjectArchive, planSelectionArchive } from "@/lib/archivePlan";

// Same helpers the app passes in (CampaignDetailsSearch).
const sanitize = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " - ").replace(/\s+/g, " ").trim();
function appendSuffix(path: string, occurrence: number) {
  if (occurrence <= 0) return path;
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const file = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = file.lastIndexOf(".");
  return `${dir}${dot > 0 ? file.slice(0, dot) : file} (${occurrence + 1})${dot > 0 ? file.slice(dot) : ""}`;
}
const helpers = { sanitize, appendSuffix };

// ZIP QA
// ├─ Parent/Child/{a.jpg, b.jpg}
// ├─ Parent2/{p.jpg, Sub/{s.jpg, Deeper/d.pdf}}
// ├─ Versions/hero.jpg (v1, v2 -> v2 is current)
// └─ root.jpg
const folders = [
  { id: "parent", name: "Parent", parent_folder_id: null },
  { id: "child", name: "Child", parent_folder_id: "parent" },
  { id: "parent2", name: "Parent2", parent_folder_id: null },
  { id: "sub", name: "Sub", parent_folder_id: "parent2" },
  { id: "deeper", name: "Deeper", parent_folder_id: "sub" },
  { id: "versions", name: "Versions", parent_folder_id: null },
  { id: "final1", name: "Final", parent_folder_id: "parent" },
  { id: "final2", name: "Final", parent_folder_id: "parent2" },
];
const assets = [
  { id: "a", folder_id: "child", name: "a.jpg" },
  { id: "b", folder_id: "child", name: "b.jpg" },
  { id: "p", folder_id: "parent2", name: "p.jpg" },
  { id: "s", folder_id: "sub", name: "s.jpg" },
  { id: "d", folder_id: "deeper", name: "d.pdf" },
  { id: "hero1", folder_id: "versions", name: "hero.jpg", version_no: 1, created_at: "2026-11-01T00:00:00Z" },
  { id: "hero2", folder_id: "versions", name: "hero.jpg", parent_asset_id: "hero1", version_no: 2, created_at: "2026-11-02T00:00:00Z" },
  { id: "root", folder_id: null, name: "root.jpg" },
  { id: "f1", folder_id: "final1", name: "x.jpg" },
  { id: "f2", folder_id: "final2", name: "x.jpg" },
];
const paths = (plan: { entries: Array<{ path: string }> }) => plan.entries.map((e) => e.path).sort();

test("folder download: named after the folder, extracts to that folder, current versions only", () => {
  const plan = planFolderArchive({ folderId: "parent", assets, folders, ...helpers });
  assert.equal(plan.archiveName, "Parent.zip", "no project prefix (it made unzip tools nest Project - Parent/Parent)");
  assert.deepEqual(paths(plan), ["Parent/Child/a.jpg", "Parent/Child/b.jpg", "Parent/Final/x.jpg"]);
});

test("folder download of a nested folder starts at that folder", () => {
  const plan = planFolderArchive({ folderId: "sub", assets, folders, ...helpers });
  assert.equal(plan.archiveName, "Sub.zip");
  assert.deepEqual(paths(plan), ["Sub/Deeper/d.pdf", "Sub/s.jpg"]);
});

test("version stacks: only the current version is downloaded, under its own name", () => {
  const plan = planFolderArchive({ folderId: "versions", assets, folders, ...helpers });
  assert.deepEqual(plan.entries.map((e) => [e.path, e.asset.id]), [["Versions/hero.jpg", "hero2"]]);
});

test("project download: one top folder named after the project, full paths inside", () => {
  const plan = planProjectArchive({ projectName: "ZIP QA", assets, folders, ...helpers });
  assert.equal(plan.archiveName, "ZIP QA.zip");
  assert.deepEqual(paths(plan), [
    "ZIP QA/Parent/Child/a.jpg", "ZIP QA/Parent/Child/b.jpg", "ZIP QA/Parent/Final/x.jpg",
    "ZIP QA/Parent2/Final/x.jpg", "ZIP QA/Parent2/Sub/Deeper/d.pdf", "ZIP QA/Parent2/Sub/s.jpg", "ZIP QA/Parent2/p.jpg",
    "ZIP QA/Versions/hero.jpg", "ZIP QA/root.jpg",
  ]);
});

test("selection: selected folders become top-level folders, selected files sit at the top", () => {
  // inside Parent2: select Sub and p.jpg
  const plan = planSelectionArchive({ contextName: "Parent2", folderIds: ["sub"], rootIds: ["p"], assets, folders, ...helpers });
  assert.equal(plan.archiveName, "Parent2 (2 items).zip");
  assert.deepEqual(paths(plan), ["Sub/Deeper/d.pdf", "Sub/s.jpg", "p.jpg"], "no Parent2/ prefix: you only picked Sub and p.jpg");
});

test("selection: a file inside a selected folder is not added twice", () => {
  const plan = planSelectionArchive({ contextName: "ZIP QA", folderIds: ["parent2"], rootIds: ["s", "root"], assets, folders, ...helpers });
  assert.deepEqual(paths(plan), ["Parent2/Final/x.jpg", "Parent2/Sub/Deeper/d.pdf", "Parent2/Sub/s.jpg", "Parent2/p.jpg", "root.jpg"]);
});

test("selection: a folder inside another selected folder is not added twice", () => {
  const plan = planSelectionArchive({ contextName: "ZIP QA", folderIds: ["parent2", "sub"], rootIds: [], assets, folders, ...helpers });
  assert.deepEqual(paths(plan), ["Parent2/Final/x.jpg", "Parent2/Sub/Deeper/d.pdf", "Parent2/Sub/s.jpg", "Parent2/p.jpg"]);
});

test("selection: two selected folders with the same name don't merge", () => {
  // e.g. picked from search results: Parent/Final and Parent2/Final
  const plan = planSelectionArchive({ contextName: "ZIP QA", folderIds: ["final1", "final2"], rootIds: [], assets, folders, ...helpers });
  assert.deepEqual(paths(plan), ["Final (2)/x.jpg", "Final/x.jpg"]);
});

test("selection: same-named files at the top get a suffix instead of overwriting", () => {
  const plan = planSelectionArchive({ contextName: "ZIP QA", folderIds: [], rootIds: ["f1", "f2"], assets, folders, ...helpers });
  assert.deepEqual(paths(plan), ["x (2).jpg", "x.jpg"]);
});

test("selection: a selected version stack downloads its current version only", () => {
  const plan = planSelectionArchive({ contextName: "Versions", folderIds: [], rootIds: ["hero1"], assets, folders, ...helpers });
  assert.deepEqual(plan.entries.map((e) => [e.path, e.asset.id]), [["hero.jpg", "hero2"]]);
});

test("selection of exactly one folder behaves like downloading that folder", () => {
  const plan = planSelectionArchive({ contextName: "ZIP QA", folderIds: ["parent"], rootIds: [], assets, folders, ...helpers });
  assert.equal(plan.archiveName, "Parent.zip");
  assert.deepEqual(paths(plan), ["Parent/Child/a.jpg", "Parent/Child/b.jpg", "Parent/Final/x.jpg"]);
});

test("selection of exactly one file is a direct download, not a zip", () => {
  const plan = planSelectionArchive({ contextName: "ZIP QA", folderIds: [], rootIds: ["root"], assets, folders, ...helpers });
  assert.equal(plan.singleFile?.id, "root");
});

test("unsafe characters are cleaned in every path segment and '/' never adds a level", () => {
  const weird = [{ id: "w", name: 'Q1/Q2: "Final"?', parent_folder_id: null }];
  const plan = planFolderArchive({ folderId: "w", assets: [{ id: "x", folder_id: "w", name: "a/b.jpg" }], folders: weird, ...helpers });
  assert.equal(plan.archiveName, "Q1 - Q2 - - Final -.zip");
  assert.deepEqual(paths(plan), ["Q1 - Q2 - - Final -/a - b.jpg"]);
});

test("empty scopes produce no entries (the app shows a message instead of an empty zip)", () => {
  assert.equal(planFolderArchive({ folderId: "parent2", assets: [], folders, ...helpers }).entries.length, 0);
  assert.equal(planSelectionArchive({ contextName: "X", folderIds: [], rootIds: [], assets, folders, ...helpers }).entries.length, 0);
});
