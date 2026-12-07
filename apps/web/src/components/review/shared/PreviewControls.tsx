import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronsLeft, ChevronsRight, EyeOff, GripVertical, PanelBottom, PictureInPicture2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { clampFloatingOffset, type PreviewControlsPrefs } from "./previewControlsPrefs";

// Wrapper for the HTML preview's size/zoom controls (REQ-80). Docked by
// default as its own strip below the preview so it never covers the design;
// can float (draggable, pinned to the pane so it doesn't scroll away),
// collapse to a small summary, or be hidden for the session.

type Props = {
  prefs: PreviewControlsPrefs;
  onPrefsChange: (prefs: PreviewControlsPrefs) => void;
  onHide: () => void;
  // The (non-scrolling) pane the floating bar is positioned and clamped in.
  paneRef: RefObject<HTMLElement | null>;
  // Shown instead of the full controls while collapsed (e.g. the zoom %).
  summary: ReactNode;
  children: ReactNode;
};

const iconButton =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white/70 transition hover:bg-white/10 hover:text-white";

export function PreviewControls({ prefs, onPrefsChange, onHide, paneRef, summary, children }: Props) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ pointerX: number; pointerY: number; x: number; y: number } | null>(null);
  const [liveOffset, setLiveOffset] = useState<{ x: number; y: number } | null>(null);
  const floating = prefs.placement === "floating";
  const offset = liveOffset ?? prefs.offset;

  const clampToPane = (next: { x: number; y: number }) => {
    const pane = paneRef.current?.getBoundingClientRect();
    const bar = barRef.current?.getBoundingClientRect();
    return pane && bar ? clampFloatingOffset(next, bar, pane) : next;
  };

  // Keep the floating bar inside the pane when the pane (or the bar, e.g.
  // after expanding) changes size.
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  useEffect(() => {
    if (!floating) return;
    const pane = paneRef.current;
    if (!pane) return;
    const reclamp = () => {
      if (drag.current) return;
      const current = prefsRef.current;
      const next = clampToPane(current.offset);
      if (next.x !== current.offset.x || next.y !== current.offset.y) onPrefsChange({ ...current, offset: next });
    };
    const observer = new ResizeObserver(reclamp);
    observer.observe(pane);
    if (barRef.current) observer.observe(barRef.current);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floating, prefs.collapsed]);

  const tools = (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        className={iconButton}
        onClick={() => onPrefsChange({ ...prefs, placement: floating ? "docked" : "floating" })}
        title={floating ? "Dock below preview" : "Float over preview"}
        aria-label={floating ? "Dock below preview" : "Float over preview"}
      >
        {floating ? <PanelBottom className="h-3.5 w-3.5" /> : <PictureInPicture2 className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        className={iconButton}
        onClick={() => onPrefsChange({ ...prefs, collapsed: !prefs.collapsed })}
        title={prefs.collapsed ? "Expand controls" : "Collapse controls"}
        aria-label={prefs.collapsed ? "Expand controls" : "Collapse controls"}
        aria-expanded={!prefs.collapsed}
      >
        {prefs.collapsed ? <ChevronsRight className="h-3.5 w-3.5" /> : <ChevronsLeft className="h-3.5 w-3.5" />}
      </button>
      {/* Restoring lives in the top mode bar, which is desktop-only. */}
      <button
        type="button"
        className={cn(iconButton, "hidden md:inline-flex")}
        onClick={onHide}
        title="Hide controls"
        aria-label="Hide controls"
      >
        <EyeOff className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  const content = prefs.collapsed ? (
    <div className="flex items-center px-1.5 text-xs font-medium tabular-nums text-white/80">{summary}</div>
  ) : (
    children
  );

  if (!floating) {
    return (
      <div
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-t [&>*]:shrink-0 border-white/10 bg-black px-2 py-1"
        data-review-ui="true"
      >
        {content}
        <div className="ml-auto" />
        {tools}
      </div>
    );
  }

  return (
    <div
      ref={barRef}
      className="absolute z-40 flex max-w-[calc(100%-16px)] items-center [&>*]:shrink-0 gap-1 overflow-x-auto rounded-lg bg-black/70 py-1 pl-0.5 pr-1 shadow-lg backdrop-blur-sm"
      style={{ left: offset.x, bottom: offset.y }}
      data-review-ui="true"
    >
      <button
        type="button"
        className={cn(iconButton, "w-5 cursor-grab touch-none active:cursor-grabbing")}
        title="Drag to move"
        aria-label="Drag to move"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerX: event.clientX, pointerY: event.clientY, x: offset.x, y: offset.y };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) return;
          // Offset is measured from the bottom-left, so moving down shrinks y.
          setLiveOffset(
            clampToPane({ x: start.x + (event.clientX - start.pointerX), y: start.y - (event.clientY - start.pointerY) }),
          );
        }}
        onPointerUp={(event) => {
          if (!drag.current) return;
          drag.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
          if (liveOffset) onPrefsChange({ ...prefs, offset: liveOffset });
          setLiveOffset(null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setLiveOffset(null);
        }}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      {content}
      <div className="h-4 w-px shrink-0 bg-white/20" />
      {tools}
    </div>
  );
}
