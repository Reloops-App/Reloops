import { corsHeaders, json } from "../_shared/cors.ts";
import { admin, requireUser, readBody, isWorkspaceMember } from "../_shared/admin.ts";
import { normalizeShareSort } from "../../shared/shareLinkSort.ts";

// The web client calls PATCH (rename, sort) and DELETE without an "action"; map the method so
// those never fall through to "create".
function defaultAction(method: string) {
  if (method === "GET") return "list";
  if (method === "PATCH" || method === "PUT") return "update";
  if (method === "DELETE") return "delete";
  return "create";
}

async function requireProjectMember(projectId: string, userId: string) {
  const { data: project, error } = await admin
    .from("projects")
    .select("id, workspace_id")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw error;
  if (!project) return { response: json({ error: "Project not found" }, { status: 404 }) };
  if (!await isWorkspaceMember(project.workspace_id, userId)) {
    return { response: json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { project };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const queryId = new URL(req.url).searchParams.get("id");
    if (queryId && !body.id) body.id = queryId;
    const action = body.action ?? defaultAction(req.method);
    const workspaceId = body.workspace_id ?? body.workspaceId;
    if (workspaceId && !await isWorkspaceMember(String(workspaceId), user.id)) return json({ error: "Forbidden" }, { status: 403 });

    if (action === "list") {
      if (!workspaceId) return json({ error: "workspace_id required" }, { status: 400 });
      const { data, error } = await admin.from("projects").select("*").eq("workspace_id", workspaceId).order("created_at");
      if (error) throw error;
      return json({ data });
    }
    if (action === "create") {
      if (!workspaceId) return json({ error: "workspace_id required" }, { status: 400 });
      const { data, error } = await admin.from("projects").insert({
        workspace_id: workspaceId,
        name: String(body.name ?? "Untitled Project"),
        description: body.description ?? null,
        created_by: user.id,
      }).select("*").single();
      if (error) throw error;
      return json({ data });
    }
    if (action === "update") {
      const id = String(body.id ?? body.project_id ?? "");
      if (!id) return json({ error: "project_id required" }, { status: 400 });
      const access = await requireProjectMember(id, user.id);
      if (access.response) return access.response;
      const updates: Record<string, unknown> = {};
      if (typeof body.name === "string") {
        if (!body.name.trim()) return json({ error: "name cannot be empty" }, { status: 400 });
        updates.name = body.name.trim();
      }
      if ("description" in body) updates.description = body.description ?? null;
      if ("status" in body) {
        if (!["active", "archived"].includes(body.status)) return json({ error: "Unknown project status" }, { status: 400 });
        updates.status = body.status;
      }
      // The project page's file sort; share links show files in this order. null clears it.
      if ("asset_sort_key" in body) {
        const sort = normalizeShareSort(body.asset_sort_key, body.asset_sort_dir);
        if (!sort && body.asset_sort_key !== null) return json({ error: "Unknown sort order" }, { status: 400 });
        updates.asset_sort_key = sort?.key ?? null;
        updates.asset_sort_dir = sort?.dir ?? null;
      }
      if (Object.keys(updates).length === 0) return json({ error: "No project updates provided" }, { status: 400 });
      updates.updated_at = new Date().toISOString();
      const { data, error } = await admin.from("projects").update(updates).eq("id", id).select("*").single();
      if (error) throw error;
      return json({ data });
    }
    if (action === "delete") {
      const id = String(body.id ?? body.project_id ?? "");
      if (!id) return json({ error: "project_id required" }, { status: 400 });
      const access = await requireProjectMember(id, user.id);
      if (access.response) return access.response;
      const { error } = await admin.from("projects").delete().eq("id", id);
      if (error) throw error;
      return json({ data: true });
    }
    return json({ error: `Unsupported project action: ${action}` }, { status: 400 });
  } catch (e) {
    if (e instanceof Response) return e;
    return json({ error: e?.message ?? "Project failed" }, { status: 500 });
  }
});
