// Client-side favorites store: one shared, optimistic source of truth for the
// sidebar, project cards, list rows, folder cards and headers. Framework-free
// (React binds to it via useSyncExternalStore in hooks/useFavorites.ts) so it
// can be unit tested with node --test.
import {
  applyFavoriteRemove,
  applyFavoriteReorder,
  applyFavoriteUpsert,
  favoriteKey,
  type FavoriteItem,
  type FavoriteTarget,
} from "./favorites.ts";

export type FavoritesApi = {
  list: (workspaceId: string) => Promise<FavoriteItem[]>;
  add: (target: FavoriteTarget) => Promise<FavoriteItem>;
  remove: (target: FavoriteTarget) => Promise<void>;
  reorder: (ids: string[]) => Promise<void>;
};

export type FavoritesSnapshot = {
  items: FavoriteItem[];
  loaded: boolean;
  loading: boolean;
};

/** Display info used for the optimistic row until the server answers. */
export type FavoriteMeta = {
  name?: string;
  project_id?: string;
  project_name?: string;
  folder_path?: string[];
  archived?: boolean;
};

const EMPTY: FavoritesSnapshot = Object.freeze({ items: [], loaded: false, loading: false }) as FavoritesSnapshot;
const FRESH_MS = 30_000;

export function createFavoritesStore(api: FavoritesApi) {
  const snapshots = new Map<string, FavoritesSnapshot>();
  const loadedAt = new Map<string, number>();
  const inflightLoads = new Map<string, Promise<void>>();
  const chains = new Map<string, Promise<unknown>>();
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  const getSnapshot = (workspaceId: string): FavoritesSnapshot => snapshots.get(workspaceId) ?? EMPTY;

  const patch = (workspaceId: string, next: Partial<FavoritesSnapshot>) => {
    snapshots.set(workspaceId, { ...getSnapshot(workspaceId), ...next });
    notify();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const isFavorite = (workspaceId: string, target: FavoriteTarget) =>
    getSnapshot(workspaceId).items.some((i) => i.kind === target.kind && i.target_id === target.id);

  const load = (workspaceId: string, options: { force?: boolean } = {}): Promise<void> => {
    if (!workspaceId) return Promise.resolve();
    const inflight = inflightLoads.get(workspaceId);
    if (inflight) return inflight;
    const last = loadedAt.get(workspaceId) ?? 0;
    if (!options.force && getSnapshot(workspaceId).loaded && Date.now() - last < FRESH_MS) {
      return Promise.resolve();
    }

    patch(workspaceId, { loading: true });
    const run = api
      .list(workspaceId)
      .then((items) => {
        loadedAt.set(workspaceId, Date.now());
        patch(workspaceId, { items, loaded: true, loading: false });
      })
      .catch((error) => {
        patch(workspaceId, { loading: false });
        throw error;
      })
      .finally(() => {
        inflightLoads.delete(workspaceId);
      });
    inflightLoads.set(workspaceId, run);
    return run;
  };

  const setFavorite = (
    workspaceId: string,
    target: FavoriteTarget,
    on: boolean,
    meta: FavoriteMeta = {},
  ): Promise<boolean> => {
    const key = `${workspaceId}|${favoriteKey(target.kind, target.id)}`;
    if (isFavorite(workspaceId, target) === on && !chains.has(key)) return Promise.resolve(on);

    const version = (versions.get(key) ?? 0) + 1;
    versions.set(key, version);
    const isLatest = () => versions.get(key) === version;

    const current = getSnapshot(workspaceId).items;
    if (on) {
      const nextSort = current.reduce((max, i) => Math.max(max, i.sort_order), -1) + 1;
      patch(workspaceId, {
        items: applyFavoriteUpsert(current, {
          id: `tmp:${favoriteKey(target.kind, target.id)}`,
          kind: target.kind,
          target_id: target.id,
          name: meta.name ?? "",
          project_id: meta.project_id ?? (target.kind === "project" ? target.id : ""),
          project_name: meta.project_name ?? meta.name ?? "",
          folder_path: meta.folder_path ?? [],
          archived: Boolean(meta.archived),
          sort_order: nextSort,
          created_at: new Date().toISOString(),
        }),
      });
    } else {
      patch(workspaceId, { items: applyFavoriteRemove(current, target) });
    }

    // Requests for the same target run strictly in click order, so the server
    // always ends in the last requested state.
    const previous = chains.get(key) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(async () => {
        if (on) {
          const saved = await api.add(target);
          if (isLatest()) patch(workspaceId, { items: applyFavoriteUpsert(getSnapshot(workspaceId).items, saved) });
        } else {
          await api.remove(target);
        }
        return on;
      })
      .catch(async (error) => {
        // Roll back to whatever the server really has.
        await load(workspaceId, { force: true }).catch(() => undefined);
        throw error;
      })
      .finally(() => {
        if (chains.get(key) === run) chains.delete(key);
      });
    chains.set(key, run);
    return run;
  };

  const toggle = (workspaceId: string, target: FavoriteTarget, meta?: FavoriteMeta) =>
    setFavorite(workspaceId, target, !isFavorite(workspaceId, target), meta);

  const reorder = async (workspaceId: string, orderedIds: string[]) => {
    const next = applyFavoriteReorder(getSnapshot(workspaceId).items, orderedIds);
    patch(workspaceId, { items: next });
    try {
      await api.reorder(next.filter((i) => !i.id.startsWith("tmp:")).map((i) => i.id));
    } catch (error) {
      await load(workspaceId, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  return { subscribe, getSnapshot, load, isFavorite, setFavorite, toggle, reorder };
}

export type FavoritesStore = ReturnType<typeof createFavoritesStore>;
