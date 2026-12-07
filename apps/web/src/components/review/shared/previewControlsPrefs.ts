// Where the HTML preview's size/zoom controls sit, remembered per browser.
// "docked" = a strip below the preview (never covers the design).
// "floating" = over the preview, pinned to the pane, dragged by the viewer.
// Hidden is deliberately NOT stored: it's session-only so nobody gets stuck
// without the controls after a reload.

export type PreviewControlsPlacement = "docked" | "floating";

export type PreviewControlsPrefs = {
  placement: PreviewControlsPlacement;
  collapsed: boolean;
  // Distance of the floating bar from the pane's bottom-left corner, in px.
  offset: { x: number; y: number };
};

type Size = { width: number; height: number };
type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const PREVIEW_CONTROLS_STORAGE_KEY = "reloops.previewControls.v1";
export const FLOATING_MARGIN = 8;

export const DEFAULT_PREVIEW_CONTROLS_PREFS: PreviewControlsPrefs = {
  placement: "docked",
  collapsed: false,
  offset: { x: 12, y: 12 },
};

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parsePreviewControlsPrefs(raw: string | null): PreviewControlsPrefs {
  const defaults = DEFAULT_PREVIEW_CONTROLS_PREFS;
  if (!raw) return defaults;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!data || typeof data !== "object") return defaults;
  const d = data as Record<string, unknown>;
  const offset = d.offset as Record<string, unknown> | undefined;
  return {
    placement: d.placement === "docked" || d.placement === "floating" ? d.placement : defaults.placement,
    collapsed: typeof d.collapsed === "boolean" ? d.collapsed : defaults.collapsed,
    offset:
      offset && isFiniteNumber(offset.x) && isFiniteNumber(offset.y)
        ? { x: offset.x, y: offset.y }
        : defaults.offset,
  };
}

export function loadPreviewControlsPrefs(storage: StorageLike | null | undefined): PreviewControlsPrefs {
  try {
    return parsePreviewControlsPrefs(storage?.getItem(PREVIEW_CONTROLS_STORAGE_KEY) ?? null);
  } catch {
    return DEFAULT_PREVIEW_CONTROLS_PREFS;
  }
}

export function savePreviewControlsPrefs(storage: StorageLike | null | undefined, prefs: PreviewControlsPrefs) {
  const { placement, collapsed, offset } = prefs;
  try {
    storage?.setItem(PREVIEW_CONTROLS_STORAGE_KEY, JSON.stringify({ placement, collapsed, offset }));
  } catch {
    // Private window / blocked storage: the preference just won't stick.
  }
}

export function clampFloatingOffset(offset: { x: number; y: number }, bar: Size, pane: Size) {
  const clamp = (v: number, max: number) => Math.max(FLOATING_MARGIN, Math.min(v, Math.max(FLOATING_MARGIN, max)));
  return {
    x: clamp(offset.x, pane.width - bar.width - FLOATING_MARGIN),
    y: clamp(offset.y, pane.height - bar.height - FLOATING_MARGIN),
  };
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
