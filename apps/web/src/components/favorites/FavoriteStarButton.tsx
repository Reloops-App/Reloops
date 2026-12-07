import * as React from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFavorites } from "@/hooks/useFavorites";
import type { FavoriteTarget } from "@/lib/favorites";
import type { FavoriteMeta } from "@/lib/favoritesStore";

type FavoriteStarButtonProps = {
  workspaceId: string | null | undefined;
  target: FavoriteTarget;
  /** Shown in the optimistic sidebar row and in the aria-label / Undo toast. */
  meta: FavoriteMeta & { name: string };
  /**
   * "reveal" hides the star until the parent `.group` is hovered/focused (cards),
   * except when starred or on touch devices. "always" keeps it visible (headers, rows).
   */
  visibility?: "reveal" | "always";
  /**
   * Overrides which hover/focus group reveals an unstarred star (e.g. a named
   * Tailwind group like `group-hover/tree-row:opacity-100`). When set, the star
   * is NOT force-shown on touch screens, for dense lists like the sidebar tree.
   */
  revealClassName?: string;
  /** Also hide a starred star until hover (dense lists where Favorites already shows state). */
  revealWhenStarred?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
};

/**
 * Star toggle for a project or folder. Lives on top of cards whose whole
 * surface is a link, so it stops the click from navigating.
 */
export function FavoriteStarButton({
  workspaceId,
  target,
  meta,
  visibility = "always",
  revealClassName,
  revealWhenStarred = false,
  size = "md",
  className,
}: FavoriteStarButtonProps) {
  const { isFavorite, toggleFavorite } = useFavorites(workspaceId);
  const active = isFavorite(target);
  const [pop, setPop] = React.useState(false);
  const hidden = visibility === "reveal" && (!active || revealWhenStarred);

  if (!workspaceId) return null;

  const noun = target.kind === "project" ? "project" : "folder";
  const label = active ? `Remove ${meta.name} from favorites` : `Add ${meta.name} to favorites`;

  return (
    <button
      type="button"
      data-favorite-star={target.kind}
      aria-pressed={active}
      aria-label={label}
      title={active ? `Remove ${noun} from favorites` : `Add ${noun} to favorites`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!active) setPop(true);
        toggleFavorite(target, meta);
      }}
      onAnimationEnd={() => setPop(false)}
      className={cn(
        "relative z-[2] inline-grid shrink-0 place-items-center rounded-full transition-[opacity,color,background-color] duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        size === "xs" ? "h-6 w-6" : size === "sm" ? "h-7 w-7" : "h-8 w-8",
        active
          ? "text-amber-400 hover:bg-amber-400/12"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
        hidden && "opacity-0 focus-visible:opacity-100",
        hidden && (revealClassName ?? "group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"),
        className,
      )}
    >
      <Star
        aria-hidden="true"
        className={cn(
          size === "md" ? "h-4 w-4" : "h-3.5 w-3.5",
          active && "fill-current",
          pop && "motion-safe:animate-[favorite-pop_260ms_ease-out]",
        )}
      />
    </button>
  );
}
