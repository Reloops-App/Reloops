import * as React from "react";
import { toast } from "sonner";
import { invokeEdgeFunction } from "@/api/edge";
import { favoriteKey, folderAncestorNames, type FavoriteFolderRow, type FavoriteItem, type FavoriteTarget } from "@/lib/favorites";
import { createFavoritesStore, type FavoriteMeta, type FavoritesApi } from "@/lib/favoritesStore";

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await invokeEdgeFunction<{ data?: T; error?: string }>("favorites", { body });
  if (error) throw new Error(error.message || "Favorites request failed");
  return data?.data as T;
}

const targetBody = (target: FavoriteTarget) =>
  target.kind === "project" ? { project_id: target.id } : { folder_id: target.id };

const api: FavoritesApi = {
  list: async (workspaceId) => {
    const items = await call<FavoriteItem[]>({ action: "list", workspace_id: workspaceId });
    return Array.isArray(items) ? items : [];
  },
  add: (target) => call<FavoriteItem>({ action: "add", ...targetBody(target) }),
  remove: async (target) => {
    await call({ action: "remove", ...targetBody(target) });
  },
  reorder: async (ids) => {
    await call({ action: "reorder", ids });
  },
};

export const favoritesStore = createFavoritesStore(api);

type FolderLike = { id: string | number; name: string; parent_folder_id?: string | null };

/** Optimistic display info for a project folder (name, owning project, breadcrumb). */
export function folderFavoriteMeta(
  folder: FolderLike,
  project: { id?: string; name?: string } | null | undefined,
  folders: Map<string, FolderLike> | FolderLike[] | null | undefined,
  archived = false,
): FavoriteMeta & { name: string } {
  const byId = folders instanceof Map
    ? folders
    : new Map((Array.isArray(folders) ? folders : []).map((f) => [String(f.id), f]));
  return {
    name: folder.name,
    project_id: project?.id,
    project_name: project?.name,
    folder_path: folderAncestorNames(String(folder.id), byId as Map<string, FavoriteFolderRow>),
    archived,
  };
}

const FOCUS_REFRESH_MIN_MS = 30_000;

/** All favorites for a workspace. Loads once, shares state app-wide, refreshes on window focus. */
export function useFavorites(workspaceId: string | null | undefined) {
  const ws = workspaceId ?? "";
  const snapshot = React.useSyncExternalStore(
    favoritesStore.subscribe,
    () => favoritesStore.getSnapshot(ws),
    () => favoritesStore.getSnapshot(ws),
  );

  React.useEffect(() => {
    if (!ws) return;
    favoritesStore.load(ws).catch((error) => console.warn("Failed to load favorites", error));

    // Keeps other tabs / devices in sync without realtime plumbing.
    let lastFocusRefresh = Date.now();
    const onFocus = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastFocusRefresh < FOCUS_REFRESH_MIN_MS) return;
      lastFocusRefresh = Date.now();
      favoritesStore.load(ws, { force: true }).catch(() => undefined);
    };
    // Folder/project changes made anywhere in the app (rename, move, drag-move,
    // move to another project, delete, archive/restore) must show up in the
    // favorites list immediately, not after the next focus.
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const onExternalChange = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId?: string }>).detail;
      if (detail?.workspaceId && String(detail.workspaceId) !== ws) return;
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        favoritesStore.load(ws, { force: true }).catch(() => undefined);
      }, 250);
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("asset-folders:changed", onExternalChange);
    window.addEventListener("projects:changed", onExternalChange);
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("asset-folders:changed", onExternalChange);
      window.removeEventListener("projects:changed", onExternalChange);
    };
  }, [ws]);

  const keys = React.useMemo(
    () => new Set(snapshot.items.map((i) => favoriteKey(i.kind, i.target_id))),
    [snapshot.items],
  );

  const isFavorite = React.useCallback(
    (target: FavoriteTarget) => keys.has(favoriteKey(target.kind, target.id)),
    [keys],
  );

  const setFavorite = React.useCallback(
    async (target: FavoriteTarget, on: boolean, meta?: FavoriteMeta) => {
      if (!ws) return;
      try {
        await favoritesStore.setFavorite(ws, target, on, meta);
      } catch (error) {
        toast.error(error instanceof Error && error.message ? error.message : "Couldn't update favorites");
        return;
      }
    },
    [ws],
  );

  /** Toggle with feedback: removing offers Undo so a mis-click is never costly. */
  const toggleFavorite = React.useCallback(
    (target: FavoriteTarget, meta?: FavoriteMeta) => {
      if (!ws) return;
      const next = !favoritesStore.isFavorite(ws, target);
      void setFavorite(target, next, meta);
      if (!next) {
        const label = meta?.name ? `Removed "${meta.name}" from favorites` : "Removed from favorites";
        toast(label, {
          action: { label: "Undo", onClick: () => void setFavorite(target, true, meta) },
        });
      }
    },
    [setFavorite, ws],
  );

  const reorderFavorites = React.useCallback(
    (orderedIds: string[]) => {
      if (!ws) return;
      favoritesStore.reorder(ws, orderedIds).catch(() => {
        toast.error("Couldn't save the new order");
      });
    },
    [ws],
  );

  return {
    items: snapshot.items,
    loaded: snapshot.loaded,
    loading: snapshot.loading,
    isFavorite,
    setFavorite,
    toggleFavorite,
    reorderFavorites,
  };
}
