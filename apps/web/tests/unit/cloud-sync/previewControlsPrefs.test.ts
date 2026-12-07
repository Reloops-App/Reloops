import { test } from "vitest";
import assert from "node:assert/strict";

import {
  DEFAULT_PREVIEW_CONTROLS_PREFS,
  PREVIEW_CONTROLS_STORAGE_KEY,
  clampFloatingOffset,
  loadPreviewControlsPrefs,
  parsePreviewControlsPrefs,
  savePreviewControlsPrefs,
} from "@/components/review/shared/previewControlsPrefs";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

const throwingStorage = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); },
};

test("defaults dock the controls below the preview, expanded", () => {
  assert.deepEqual(DEFAULT_PREVIEW_CONTROLS_PREFS, {
    placement: "docked",
    collapsed: false,
    offset: { x: 12, y: 12 },
  });
});

test("parse falls back to defaults for missing, malformed or wrong-shaped data", () => {
  assert.deepEqual(parsePreviewControlsPrefs(null), DEFAULT_PREVIEW_CONTROLS_PREFS);
  assert.deepEqual(parsePreviewControlsPrefs("{not json"), DEFAULT_PREVIEW_CONTROLS_PREFS);
  assert.deepEqual(parsePreviewControlsPrefs("42"), DEFAULT_PREVIEW_CONTROLS_PREFS);
  assert.deepEqual(
    parsePreviewControlsPrefs(JSON.stringify({ placement: "sideways", collapsed: "yes", offset: { x: "a", y: Infinity } })),
    DEFAULT_PREVIEW_CONTROLS_PREFS,
  );
});

test("parse keeps each valid field independently", () => {
  assert.deepEqual(
    parsePreviewControlsPrefs(JSON.stringify({ placement: "floating", collapsed: true, offset: { x: 40, y: 90 } })),
    { placement: "floating", collapsed: true, offset: { x: 40, y: 90 } },
  );
  assert.deepEqual(
    parsePreviewControlsPrefs(JSON.stringify({ collapsed: true })),
    { ...DEFAULT_PREVIEW_CONTROLS_PREFS, collapsed: true },
  );
});

test("save then load round-trips, and hidden is never persisted", () => {
  const storage = memoryStorage();
  savePreviewControlsPrefs(storage, { placement: "floating", collapsed: true, offset: { x: 5, y: 6 }, hidden: true } as never);
  const raw = storage.data.get(PREVIEW_CONTROLS_STORAGE_KEY)!;
  assert.doesNotMatch(raw, /hidden/);
  assert.deepEqual(loadPreviewControlsPrefs(storage), { placement: "floating", collapsed: true, offset: { x: 5, y: 6 } });
});

test("blocked or missing storage never throws and yields defaults", () => {
  assert.deepEqual(loadPreviewControlsPrefs(throwingStorage), DEFAULT_PREVIEW_CONTROLS_PREFS);
  assert.doesNotThrow(() => savePreviewControlsPrefs(throwingStorage, DEFAULT_PREVIEW_CONTROLS_PREFS));
  assert.deepEqual(loadPreviewControlsPrefs(null), DEFAULT_PREVIEW_CONTROLS_PREFS);
  assert.doesNotThrow(() => savePreviewControlsPrefs(null, DEFAULT_PREVIEW_CONTROLS_PREFS));
});

test("floating offset (from the pane's bottom-left) is clamped so the bar stays fully inside the pane", () => {
  const pane = { width: 1000, height: 600 };
  const bar = { width: 400, height: 40 };
  assert.deepEqual(clampFloatingOffset({ x: 100, y: 100 }, bar, pane), { x: 100, y: 100 });
  assert.deepEqual(clampFloatingOffset({ x: -50, y: -50 }, bar, pane), { x: 8, y: 8 });
  assert.deepEqual(clampFloatingOffset({ x: 5000, y: 5000 }, bar, pane), { x: 592, y: 552 });
});

test("a pane smaller than the bar pins it to the minimum margin instead of going negative", () => {
  assert.deepEqual(clampFloatingOffset({ x: 300, y: 300 }, { width: 400, height: 40 }, { width: 200, height: 30 }), { x: 8, y: 8 });
});
