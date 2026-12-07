// Personal favorites (starred projects and project folders).
//
// Actions (all POST, JSON body with `action`):
//   list    { workspace_id }                 -> { data: FavoriteItem[] }
//   add     { project_id } | { folder_id }   -> { data: FavoriteItem }   (idempotent)
//   remove  { project_id } | { folder_id }   -> { data: { removed: boolean } } (idempotent)
//   reorder { ids: string[] }                -> { data: { ok: true } }
//
// Access mirrors the rest of the app: projects need canAccessProject (org
// members + project guests); folders need org membership, like the folder API
// in functions/asset. The workspace is always derived server-side from the
// target, never trusted from the client.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { admin } from "../../shared/supabaseAdmin.ts";
import { supabaseClient } from "../../shared/supabaseClient.ts";
import { canAccessProject, isMemberOfWorkspace, isOrgMemberOfWorkspace } from "../../shared/utils.ts";
import {
  FAVORITES_PER_WORKSPACE_LIMIT,
  parseFavoriteTarget,
  resolveFavoriteItems,
  type FavoriteFolderRow,
  type FavoriteProjectRow,
  type FavoriteRow,
} from "../../shared/favorites.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type JsonRecord = Record<string, unknown>;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

const bad = (msg: string, code = 400) => json({ error: msg }, code);
const unauth = (msg = "Unauthorized") => json({ error: msg }, 401);
const forbid = (msg = "Forbidden") => json({ error: msg }, 403);
const notfound = (msg = "Not found") => json({ error: msg }, 404);

const FAVORITE_COLUMNS = "id, project_id, folder_id, sort_order, created_at";
const PROJECT_COLUMNS = "id, name, workspace_id, status";
const FOLDER_COLUMNS = "id, name, workspace_id, project_id, parent_folder_id, deleted_at";
// Hard ceiling on rows read per request (a user's favorites across all workspaces).
const MAX_ROWS_READ = 2000;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const unique = (values: Array<string | null | undefined>) =>
  [...new Set(values.filter((v): v is string => Boolean(v)).map(String))];

async function getUser(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return null;
  const token = authHeader.replace(/^Bearer\s+/i, "");
  const { data, error } = await supabaseClient.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

async function loadProject(projectId: string): Promise<FavoriteProjectRow | null> {
  const { data, error } = await admin.from("projects").select(PROJECT_COLUMNS).eq("id", projectId).maybeSingle();
  if (error) throw error;
  return (data as FavoriteProjectRow | null) ?? null;
}

async function loadFolder(folderId: string): Promise<FavoriteFolderRow | null> {
  const { data, error } = await admin.from("folders").select(FOLDER_COLUMNS).eq("id", folderId).maybeSingle();
  if (error) throw error;
  return (data as FavoriteFolderRow | null) ?? null;
}

async function loadProjectsByIds(ids: string[]): Promise<FavoriteProjectRow[]> {
  if (ids.length === 0) return [];
  const { data, error } = await admin.from("projects").select(PROJECT_COLUMNS).in("id", ids);
  if (error) throw error;
  return (data ?? []) as FavoriteProjectRow[];
}

/** Favorite folders plus every live folder in their projects (for breadcrumb paths). */
async function loadFoldersForFavorites(workspaceId: string, folderIds: string[]): Promise<FavoriteFolderRow[]> {
  if (folderIds.length === 0) return [];
  const { data: targets, error } = await admin.from("folders").select(FOLDER_COLUMNS).in("id", folderIds);
  if (error) throw error;
  const targetRows = (targets ?? []) as FavoriteFolderRow[];
  const projectIds = unique(
    targetRows.filter((f) => String(f.workspace_id) === workspaceId && !f.deleted_at).map((f) => f.project_id),
  );
  if (projectIds.length === 0) return targetRows;

  const { data: siblings, error: siblingsError } = await admin
    .from("folders")
    .select(FOLDER_COLUMNS)
    .eq("workspace_id", workspaceId)
    .in("project_id", projectIds)
    .is("deleted_at", null)
    .limit(10000);
  if (siblingsError) throw siblingsError;

  const byId = new Map<string, FavoriteFolderRow>();
  for (const row of [...((siblings ?? []) as FavoriteFolderRow[]), ...targetRows]) byId.set(String(row.id), row);
  return [...byId.values()];
}

async function guestProjectIds(userId: string): Promise<Set<string>> {
  // OSS has no per-project guest memberships (project_memberships); treat a missing table as "none".
  const { data, error } = await admin.from("project_memberships").select("project_id").eq("user_id", userId);
  if (error) return new Set();
  return new Set((data ?? []).map((row: { project_id: string }) => String(row.project_id)));
}

/** Resolve rows to items the user may still see in this workspace. */
async function resolveForUser(rows: FavoriteRow[], workspaceId: string, userId: string, orgMember: boolean) {
  // Guests (project members, not org members) can't browse folders.
  const visibleRows = orgMember ? rows : rows.filter((r) => r.project_id);
  const folders = await loadFoldersForFavorites(workspaceId, unique(visibleRows.map((r) => r.folder_id)));
  let projects = await loadProjectsByIds(unique([
    ...visibleRows.map((r) => r.project_id),
    ...folders.map((f) => f.project_id),
  ]));
  if (!orgMember) {
    const allowed = await guestProjectIds(userId);
    projects = projects.filter((p) => allowed.has(String(p.id)));
  }
  return resolveFavoriteItems(visibleRows, projects, folders, workspaceId);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const user = await getUser(req);
    if (!user) return unauth();
    if (req.method !== "POST") return bad("Method not allowed", 405);

    let body: JsonRecord = {};
    try {
      const parsed = await req.json();
      body = isRecord(parsed) ? parsed : {};
    } catch {
      body = {};
    }
    const action = String(body.action ?? "");

    if (action === "list") {
      const workspaceId = cleanId(body.workspace_id ?? body.workspaceId);
      if (!workspaceId) return bad("workspace_id required");
      const orgMember = await isOrgMemberOfWorkspace(workspaceId, user.id);
      if (!orgMember && !(await isMemberOfWorkspace(workspaceId, user.id))) {
        return forbid("Not a member of this workspace");
      }

      // Read every row of the user (not only rows tagged with this workspace) so
      // a folder/project that moved between workspaces still shows where it
      // lives now. The resolver scopes the result to this workspace.
      const { data, error } = await admin
        .from("user_favorites")
        .select(FAVORITE_COLUMNS)
        .eq("user_id", user.id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true })
        .limit(MAX_ROWS_READ);
      if (error) throw error;

      const items = await resolveForUser((data ?? []) as FavoriteRow[], workspaceId, user.id, orgMember);
      return json({ data: items });
    }

    if (action === "add") {
      const target = parseFavoriteTarget(body);
      if (!target) return bad("Exactly one of project_id or folder_id is required");

      let targetWorkspaceId: string;
      let orgMember = false;
      if (target.kind === "project") {
        const project = await loadProject(target.id);
        if (!project || project.status === "deleted") return notfound("Project not found");
        if (!(await canAccessProject(project.id, user.id))) return forbid("Not authorized for this project");
        targetWorkspaceId = String(project.workspace_id);
        orgMember = await isOrgMemberOfWorkspace(targetWorkspaceId, user.id);
      } else {
        const folder = await loadFolder(target.id);
        if (!folder || folder.deleted_at) return notfound("Folder not found");
        if (!folder.project_id) return bad("Only project folders can be added to favorites");
        if (!(await isOrgMemberOfWorkspace(String(folder.workspace_id), user.id))) {
          return forbid("Only workspace team members can favorite folders");
        }
        const project = await loadProject(String(folder.project_id));
        if (!project || project.status === "deleted") return notfound("Project not found");
        targetWorkspaceId = String(folder.workspace_id);
        orgMember = true;
      }

      const targetColumn = target.kind === "project" ? "project_id" : "folder_id";
      const { data: existing, error: existingError } = await admin
        .from("user_favorites")
        .select(FAVORITE_COLUMNS)
        .eq("user_id", user.id)
        .eq(targetColumn, target.id)
        .maybeSingle();
      if (existingError) throw existingError;

      let row = existing as FavoriteRow | null;
      if (!row) {
        const { data: workspaceRows, error: countError } = await admin
          .from("user_favorites")
          .select("sort_order")
          .eq("user_id", user.id)
          .eq("workspace_id", targetWorkspaceId)
          .order("sort_order", { ascending: false })
          .limit(FAVORITES_PER_WORKSPACE_LIMIT);
        if (countError) throw countError;
        if ((workspaceRows ?? []).length >= FAVORITES_PER_WORKSPACE_LIMIT) {
          return bad(`You can have up to ${FAVORITES_PER_WORKSPACE_LIMIT} favorites per workspace`, 409);
        }
        const nextSortOrder = workspaceRows && workspaceRows.length > 0
          ? Number(workspaceRows[0].sort_order ?? 0) + 1
          : 0;

        const { error: upsertError } = await admin
          .from("user_favorites")
          .upsert(
            {
              user_id: user.id,
              workspace_id: targetWorkspaceId,
              [targetColumn]: target.id,
              sort_order: nextSortOrder,
            },
            { onConflict: `user_id,${targetColumn}`, ignoreDuplicates: true },
          );
        if (upsertError) throw upsertError;

        const { data: inserted, error: insertedError } = await admin
          .from("user_favorites")
          .select(FAVORITE_COLUMNS)
          .eq("user_id", user.id)
          .eq(targetColumn, target.id)
          .maybeSingle();
        if (insertedError) throw insertedError;
        row = inserted as FavoriteRow | null;
      }
      if (!row) throw new Error("Failed to save favorite");

      const [item] = await resolveForUser([row], targetWorkspaceId, user.id, orgMember);
      if (!item) return notfound("Favorite target is not available");
      return json({ data: item });
    }

    if (action === "remove") {
      const target = parseFavoriteTarget(body);
      if (!target) return bad("Exactly one of project_id or folder_id is required");
      const targetColumn = target.kind === "project" ? "project_id" : "folder_id";
      const { data, error } = await admin
        .from("user_favorites")
        .delete()
        .eq("user_id", user.id)
        .eq(targetColumn, target.id)
        .select("id");
      if (error) throw error;
      return json({ data: { removed: (data ?? []).length > 0 } });
    }

    if (action === "reorder") {
      const rawIds = Array.isArray(body.ids) ? body.ids : null;
      if (!rawIds) return bad("ids must be an array");
      const ids = unique(rawIds.map(cleanId));
      if (ids.length > FAVORITES_PER_WORKSPACE_LIMIT) return bad("Too many ids");

      const results = await Promise.all(ids.map((id, index) =>
        admin
          .from("user_favorites")
          .update({ sort_order: index })
          .eq("id", id)
          .eq("user_id", user.id)
      ));
      const failed = results.find((result) => result.error);
      if (failed?.error) throw failed.error;
      return json({ data: { ok: true } });
    }

    return bad("Unknown action");
  } catch (error) {
    console.error("Favorites function error:", error);
    return bad(error instanceof Error ? error.message : "Favorites request failed", 500);
  }
});
