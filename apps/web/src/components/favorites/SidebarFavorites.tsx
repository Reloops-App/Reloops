import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Archive, Folder, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFavorites } from "@/hooks/useFavorites";
import { favoriteHref, type FavoriteItem } from "@/lib/favorites";

type SidebarFavoritesProps = {
  workspaceId: string;
  /** Section header, rendered by the sidebar so it matches the other sections. */
  header: React.ReactNode;
  /** "View starred projects" link at the bottom of the collapsed-mode menu. */
  starredHref?: string;
};

function favoriteTitle(item: FavoriteItem) {
  if (item.kind === "project") return item.name;
  return [item.project_name, ...item.folder_path, item.name].join(" / ");
}

/** Projects get a letter tile, folders a folder glyph, so the two read apart at a glance. */
function FavoriteRowIcon({ item }: { item: FavoriteItem }) {
  if (item.kind === "folder") {
    return <Folder className="h-4 w-4 shrink-0 text-sidebar-foreground/50" aria-hidden="true" />;
  }
  const initial = (item.name.trim()[0] ?? "?").toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="grid h-4 w-4 shrink-0 place-items-center rounded-[4px] bg-sidebar-foreground/12 text-[9.5px] font-semibold leading-none text-sidebar-foreground/75"
    >
      {initial}
    </span>
  );
}

function SortableFavoriteRow({
  item,
  workspaceId,
  active,
  onOpen,
  onUnstar,
}: {
  item: FavoriteItem;
  workspaceId: string;
  active: boolean;
  onOpen: (href: string) => void;
  onUnstar: (item: FavoriteItem) => void;
}) {
  const pending = item.id.startsWith("tmp:");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: pending,
  });
  const title = favoriteTitle(item);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group/favorite relative flex h-8 min-w-0 items-center rounded-md text-[13px] transition-colors",
        active
          ? "bg-sidebar-accent/62 font-semibold text-sidebar-foreground/96 before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-1 before:rounded-r-full before:bg-sidebar-primary"
          : "font-medium text-sidebar-foreground/68 hover:bg-sidebar-accent/35 hover:text-sidebar-foreground/86",
        isDragging && "z-10 bg-sidebar-accent/70 shadow-md",
        pending && "opacity-70",
      )}
      role="listitem"
      data-favorite-row={item.kind}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        title={title}
        aria-label={`${title}${item.archived ? " (archived)" : ""}`}
        aria-current={active ? "page" : undefined}
        aria-roledescription="Favorite. Press space to reorder"
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-3 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        onClick={() => onOpen(favoriteHref(workspaceId, item))}
      >
        <FavoriteRowIcon item={item} />
        <span className="min-w-0 shrink-0 truncate [max-width:75%]">{item.name}</span>
        {item.kind === "folder" ? (
          <span className="min-w-0 flex-1 truncate text-[11.5px] font-normal text-sidebar-foreground/38">
            {item.project_name}
          </span>
        ) : null}
        {item.archived ? (
          <Archive className="h-3 w-3 shrink-0 text-sidebar-foreground/38" aria-hidden="true" />
        ) : null}
      </button>
      <button
        type="button"
        aria-label={`Remove ${item.name} from favorites`}
        title="Remove from favorites"
        className={cn(
          "mr-1 grid h-6 w-6 shrink-0 place-items-center rounded-md text-amber-400 transition-opacity",
          "hover:bg-sidebar-accent/60 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          "opacity-0 group-hover/favorite:opacity-100 [@media(hover:none)]:opacity-100",
        )}
        onClick={() => onUnstar(item)}
      >
        <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Collapsed (icon-only) sidebar: the star opens a menu listing every favorite,
 * folders included, so nothing starred is out of reach.
 */
function CollapsedFavoritesMenu({
  items,
  workspaceId,
  starredHref,
}: {
  items: FavoriteItem[];
  workspaceId: string;
  starredHref?: string;
}) {
  const { isMobile } = useSidebar();
  const navigate = useNavigate();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              title="Favorites"
              aria-label="Favorites"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden="true" />
              <span>Favorites</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={isMobile ? "bottom" : "right"}
            align="start"
            sideOffset={8}
            className="max-h-[70vh] w-72 overflow-y-auto"
          >
            <DropdownMenuLabel className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" />
              Favorites
            </DropdownMenuLabel>
            {items.map((item) => (
              <DropdownMenuItem
                key={item.id}
                title={favoriteTitle(item)}
                onClick={() => navigate(favoriteHref(workspaceId, item))}
                className="gap-2"
              >
                <FavoriteRowIcon item={item} />
                <span className="min-w-0 shrink-0 truncate [max-width:70%]">{item.name}</span>
                {item.kind === "folder" ? (
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{item.project_name}</span>
                ) : null}
                {item.archived ? <Archive className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
              </DropdownMenuItem>
            ))}
            {starredHref ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate(starredHref)} className="text-muted-foreground">
                  View starred projects
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function SidebarFavorites({ workspaceId, header, starredHref }: SidebarFavoritesProps) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { items, toggleFavorite, reorderFavorites } = useFavorites(workspaceId);

  const sensors = useSensors(
    // A small distance keeps plain clicks as clicks.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const currentFolderId = React.useMemo(() => new URLSearchParams(search).get("folder"), [search]);
  const isActive = React.useCallback(
    (item: FavoriteItem) => {
      if (pathname !== `/workspace/${workspaceId}/projects/${item.project_id}`) return false;
      return item.kind === "folder" ? currentFolderId === item.target_id : !currentFolderId;
    },
    [currentFolderId, pathname, workspaceId],
  );

  const handleDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const ids = items.map((i) => i.id);
      const from = ids.indexOf(String(active.id));
      const to = ids.indexOf(String(over.id));
      if (from === -1 || to === -1) return;
      reorderFavorites(arrayMove(ids, from, to));
    },
    [items, reorderFavorites],
  );

  if (items.length === 0) return null;

  return (
    <SidebarGroup className="pt-0" data-sidebar-section="favorites">
      {header}
      <SidebarGroupContent>
      <div className="hidden group-data-[collapsible=icon]:block">
        <CollapsedFavoritesMenu items={items} workspaceId={workspaceId} starredHref={starredHref} />
      </div>
      <div className="mt-1 space-y-0.5 group-data-[collapsible=icon]:hidden" role="list" aria-label="Favorites">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            {items.map((item) => (
                <SortableFavoriteRow
                  key={item.id}
                  item={item}
                  workspaceId={workspaceId}
                  active={isActive(item)}
                  onOpen={(href) => navigate(href)}
                  onUnstar={(target) =>
                    toggleFavorite({ kind: target.kind, id: target.target_id }, {
                      name: target.name,
                      project_id: target.project_id,
                      project_name: target.project_name,
                      folder_path: target.folder_path,
                      archived: target.archived,
                    })
                  }
                />
            ))}
          </SortableContext>
        </DndContext>
      </div>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
