import { corsHeaders, json } from "../_shared/cors.ts";
import { admin, requireUser, readBody, isWorkspaceMember } from "../_shared/admin.ts";

// Roles a member can be given (the workspace_role enum, minus "billing", which the app never assigns).
const ASSIGNABLE_ROLES = ["owner", "admin", "member", "reviewer"];

async function roleIn(organizationId: string, userId: string): Promise<string | null> {
  const { data } = await admin
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();
  return data?.role ?? null;
}

async function ownerCount(organizationId: string): Promise<number> {
  const { count } = await admin
    .from("organization_members")
    .select("user_id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("role", "owner");
  return count ?? 0;
}

// Owners are protected: only an owner can change, remove or create an owner, and the last
// owner can never be demoted or removed. Returns an error response, or null when allowed.
async function ownerGuard(organizationId: string, callerRole: string, targetRole: string, newRole: string | null) {
  const touchesOwner = targetRole === "owner" || newRole === "owner";
  if (touchesOwner && callerRole !== "owner") return json({ error: "Only an owner can change or remove an owner" }, { status: 403 });
  if (targetRole === "owner" && newRole !== "owner" && (await ownerCount(organizationId)) <= 1) {
    return json({ error: "An organization needs at least one owner. Make someone else an owner first." }, { status: 409 });
  }
  return null;
}

async function organizationWorkspaceIds(organizationId: string): Promise<string[]> {
  const { data, error } = await admin.from("workspaces").select("id").eq("organization_id", organizationId);
  if (error) throw error;
  return (data ?? []).map((row: { id: string }) => String(row.id));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    let organizationId = String(body.organization_id ?? "");
    const workspaceId = String(body.workspace_id ?? body.workspaceId ?? "");
    if (!organizationId && workspaceId) {
      if (!await isWorkspaceMember(workspaceId, user.id)) return json({ error: "Forbidden" }, { status: 403 });
      const { data: workspace, error: wsErr } = await admin.from("workspaces").select("organization_id").eq("id", workspaceId).single();
      if (wsErr) throw wsErr;
      organizationId = workspace.organization_id;
    }
    if (!organizationId) return json({ error: "Missing organization_id" }, { status: 400 });
    const { data: currentMember } = await admin
      .from("organization_members")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!currentMember) return json({ error: "Forbidden" }, { status: 403 });

    if (body.action === "add-member") {
      if (currentMember.role !== "owner") return json({ error: "Only owners can add members" }, { status: 403 });
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!email) return json({ error: "Missing email" }, { status: 400 });
      const { data: profile, error: profileErr } = await admin
        .from("profiles")
        .select("id,email,display_name,avatar_url")
        .eq("email", email)
        .maybeSingle();
      if (profileErr) throw profileErr;
      if (!profile) return json({ error: "That user has not signed up yet" }, { status: 404 });
      const role = body.role === "reviewer" ? "reviewer" : "member";
      const { data, error } = await admin
        .from("organization_members")
        .upsert({ organization_id: organizationId, user_id: profile.id, role })
        .select("organization_id,user_id,role")
        .single();
      if (error) throw error;

      const { data: workspaces } = await admin
        .from("workspaces")
        .select("id")
        .eq("organization_id", organizationId)
        .neq("status", "deleted");
      for (const workspace of workspaces ?? []) {
        await admin.from("workspace_members").upsert({ workspace_id: workspace.id, user_id: profile.id, role });
      }

      return json({ data: { ...data, profile, profiles: profile } });
    }

    if (body.action === "update-role") {
      // Only owners and admins manage roles (this used to be open to every member).
      if (currentMember.role !== "owner" && currentMember.role !== "admin") return json({ error: "Only owners and admins can change roles" }, { status: 403 });
      const targetUserId = String(body.user_id ?? body.userId ?? "");
      const role = String(body.role ?? "");
      if (!targetUserId) return json({ error: "Missing user_id" }, { status: 400 });
      if (!ASSIGNABLE_ROLES.includes(role)) return json({ error: "Unknown role" }, { status: 400 });
      const targetRole = await roleIn(organizationId, targetUserId);
      if (!targetRole) return json({ error: "Not a member" }, { status: 404 });
      const blocked = await ownerGuard(organizationId, currentMember.role, targetRole, role);
      if (blocked) return blocked;
      const { data, error } = await admin
        .from("organization_members")
        .update({ role })
        .eq("organization_id", organizationId)
        .eq("user_id", targetUserId)
        .select("*")
        .single();
      if (error) throw error;
      // Keep the per-workspace rows in step (add-member writes them with the same role).
      const workspaceIds = await organizationWorkspaceIds(organizationId);
      if (workspaceIds.length > 0) {
        const { error: wsError } = await admin.from("workspace_members").update({ role }).eq("user_id", targetUserId).in("workspace_id", workspaceIds);
        if (wsError) throw wsError;
      }
      return json({ data });
    }

    if (body.action === "remove-member") {
      // Only owners and admins remove members (this used to be open to every member).
      if (currentMember.role !== "owner" && currentMember.role !== "admin") return json({ error: "Only owners and admins can remove members" }, { status: 403 });
      const targetUserId = String(body.user_id ?? body.userId ?? "");
      if (!targetUserId) return json({ error: "Missing user_id" }, { status: 400 });
      const targetRole = await roleIn(organizationId, targetUserId);
      if (!targetRole) return json({ error: "Not a member" }, { status: 404 });
      const blocked = await ownerGuard(organizationId, currentMember.role, targetRole, null);
      if (blocked) return blocked;
      const { error } = await admin
        .from("organization_members")
        .delete()
        .eq("organization_id", organizationId)
        .eq("user_id", targetUserId);
      if (error) throw error;
      // Without this, the per-workspace rows kept the removed person's access.
      const workspaceIds = await organizationWorkspaceIds(organizationId);
      if (workspaceIds.length > 0) {
        const { error: wsError } = await admin.from("workspace_members").delete().eq("user_id", targetUserId).in("workspace_id", workspaceIds);
        if (wsError) throw wsError;
      }
      return json({ data: true });
    }

    const { data, error } = await admin
      .from("organization_members")
      .select("organization_id,user_id,role")
      .eq("organization_id", organizationId);
    if (error) throw error;
    const profiles = await admin
      .from("profiles")
      .select("id,email,display_name,avatar_url")
      .in("id", (data ?? []).map((row: any) => row.user_id));
    const profileById = new Map((profiles.data ?? []).map((profile: any) => [profile.id, profile]));
    return json({ data: (data ?? []).map((row: any) => ({ ...row, profile: profileById.get(row.user_id) ?? null, profiles: profileById.get(row.user_id) ?? null })) });
  } catch (e: any) {
    if (e instanceof Response) return e;
    return json({ error: e?.message ?? "Members failed" }, { status: 500 });
  }
});
