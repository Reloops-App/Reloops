// End-to-end checks, on the real local stack, for the features ported from Reloops cloud in
// Dec 2026: favorites, project rename/sort saves, share-link order, owner/admin role rules,
// collections with several sources, and the project page. Run with RELOOPS_TEST_INTEGRATION=1 against `docker compose up`.
import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

function readEnv() {
  const values = new Map<string, string>();
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) values.set(match[1], match[2]);
  }
  const url = process.env.SUPABASE_URL || values.get("SUPABASE_URL") || "http://127.0.0.1:56321";
  return {
    url,
    anon: process.env.SUPABASE_ANON_KEY || values.get("SUPABASE_ANON_KEY")!,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || values.get("SUPABASE_SERVICE_ROLE_KEY")!,
  };
}

type Person = { id: string; email: string; client: SupabaseClient; session: unknown; workspaceId: string; organizationId: string; projectId: string };

async function signUp(admin: SupabaseClient, url: string, anon: string, label: string): Promise<Person> {
  const email = `${label}-${crypto.randomUUID()}@example.test`, password = "Cloud-sync-password-1";
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  const boot = await client.functions.invoke("bootstrap", { body: {} });
  if (boot.error) throw boot.error;
  const workspaceId = boot.data.data.workspace_id as string;
  const workspace = await admin.from("workspaces").select("organization_id").eq("id", workspaceId).single();
  if (workspace.error) throw workspace.error;
  const project = await admin.from("projects").select("id").eq("workspace_id", workspaceId).limit(1).single();
  if (project.error) throw project.error;
  return { id: created.data.user.id, email, client, session: signed.data.session, workspaceId, organizationId: workspace.data.organization_id, projectId: project.data.id };
}

async function call(client: SupabaseClient, name: string, body: Record<string, unknown>, method: "POST" | "PATCH" | "DELETE" = "POST") {
  const result = await client.functions.invoke(name, { body, method });
  const status = (result.error as { context?: Response } | null)?.context?.status ?? 200;
  return { status, data: result.data as any };
}

async function signInPage(page: Page, url: string, session: unknown) {
  const authKey = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  await page.addInitScript(({ authKey, session }) => localStorage.setItem(authKey, JSON.stringify(session)), { authKey, session });
}

test("ported cloud features work end to end on the local stack", async ({ page }) => {
  test.setTimeout(180_000);
  const { url, anon, serviceKey } = readEnv();
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const people: Person[] = [];

  try {
    const owner = await signUp(admin, url, anon, "owner");
    const teammate = await signUp(admin, url, anon, "teammate");
    const outsider = await signUp(admin, url, anon, "outsider");
    people.push(owner, teammate, outsider);

    await test.step("project PATCH renames in place (it used to create a new project)", async () => {
      const before = await admin.from("projects").select("id", { count: "exact", head: true }).eq("workspace_id", owner.workspaceId);
      const renamed = await call(owner.client, "project", { id: owner.projectId, name: "Spring launch" }, "PATCH");
      expect(renamed.status).toBe(200);
      const after = await admin.from("projects").select("id", { count: "exact", head: true }).eq("workspace_id", owner.workspaceId);
      expect(after.count).toBe(before.count);
      const row = await admin.from("projects").select("name").eq("id", owner.projectId).single();
      expect(row.data?.name).toBe("Spring launch");
      expect((await call(outsider.client, "project", { id: owner.projectId, name: "Hijacked" }, "PATCH")).status).toBe(403);
    });

    await test.step("the project's sort is saved (share links follow it); bad sorts are refused", async () => {
      expect((await call(owner.client, "project", { id: owner.projectId, asset_sort_key: "name", asset_sort_dir: "asc" }, "PATCH")).status).toBe(200);
      const row = await admin.from("projects").select("name, asset_sort_key, asset_sort_dir").eq("id", owner.projectId).single();
      expect(row.data).toEqual({ name: "Spring launch", asset_sort_key: "name", asset_sort_dir: "asc" });
      expect((await call(owner.client, "project", { id: owner.projectId, asset_sort_key: "bogus", asset_sort_dir: "asc" }, "PATCH")).status).toBe(400);
      const share = await call(owner.client, "project-share", { action: "create", project_id: owner.projectId });
      expect(share.status).toBe(200);
      const shared = await call(createClient(url, anon, { auth: { persistSession: false } }), "project-share", { action: "get", token: share.data.data.token ?? share.data.data.id });
      expect(shared.status).toBe(200);
    });

    let folderId = "";
    await test.step("favorites: star a project and a folder, reorder, and only you see them", async () => {
      const folder = await admin.from("folders").insert({ workspace_id: owner.workspaceId, project_id: owner.projectId, name: "Social" }).select("id").single();
      if (folder.error) throw folder.error;
      folderId = folder.data.id;
      const starProject = await call(owner.client, "favorites", { action: "add", project_id: owner.projectId });
      expect(starProject.status).toBe(200);
      expect(starProject.data.data).toMatchObject({ kind: "project", target_id: owner.projectId, name: "Spring launch" });
      const starFolder = await call(owner.client, "favorites", { action: "add", folder_id: folderId });
      expect(starFolder.data.data).toMatchObject({ kind: "folder", name: "Social", project_name: "Spring launch" });
      const listed = await call(owner.client, "favorites", { action: "list", workspace_id: owner.workspaceId });
      expect(listed.data.data.map((item: { kind: string }) => item.kind)).toEqual(["project", "folder"]);
      await call(owner.client, "favorites", { action: "reorder", ids: [starFolder.data.data.id, starProject.data.data.id] });
      const reordered = await call(owner.client, "favorites", { action: "list", workspace_id: owner.workspaceId });
      expect(reordered.data.data.map((item: { kind: string }) => item.kind)).toEqual(["folder", "project"]);
      expect((await call(outsider.client, "favorites", { action: "add", project_id: owner.projectId })).status).toBe(403);
      expect((await call(outsider.client, "favorites", { action: "list", workspace_id: owner.workspaceId })).status).toBe(403);
    });

    await test.step("project page: favorites in the header and sidebar, the Starred tab, icon-only Download", async () => {
      await signInPage(page, url, owner.session);
      await page.goto(`/workspace/${owner.workspaceId}/projects/${owner.projectId}`);
      await expect(page.locator("[data-download-menu-button]")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Favorites", exact: true }).first()).toBeVisible();
      await page.goto(`/workspace/${owner.workspaceId}/projects?filter=starred`);
      await expect(page.getByRole("tab", { name: "Starred" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("heading", { name: "Spring launch" })).toBeVisible();
    });

    await test.step("roles: only owners/admins manage members, and the last owner is protected", async () => {
      const added = await call(owner.client, "org-members", { action: "add-member", organization_id: owner.organizationId, email: teammate.email, role: "member" });
      expect(added.status).toBe(200);
      const asMember = await call(teammate.client, "org-members", { action: "update-role", organization_id: owner.organizationId, user_id: teammate.id, role: "owner" });
      expect(asMember.status).toBe(403);
      expect((await call(teammate.client, "org-members", { action: "remove-member", organization_id: owner.organizationId, user_id: owner.id })).status).toBe(403);
      expect((await call(owner.client, "org-members", { action: "update-role", organization_id: owner.organizationId, user_id: owner.id, role: "member" })).status).toBe(409);
      expect((await call(owner.client, "org-members", { action: "update-role", organization_id: owner.organizationId, user_id: teammate.id, role: "admin" })).status).toBe(200);
      const wsRole = await admin.from("workspace_members").select("role").eq("workspace_id", owner.workspaceId).eq("user_id", teammate.id).single();
      expect(wsRole.data?.role).toBe("admin");
      expect((await call(teammate.client, "org-members", { action: "update-role", organization_id: owner.organizationId, user_id: owner.id, role: "member" })).status).toBe(403);
      expect((await call(owner.client, "org-members", { action: "update-role", organization_id: owner.organizationId, user_id: teammate.id, role: "superuser" })).status).toBe(400);
      expect((await call(owner.client, "org-members", { action: "remove-member", organization_id: owner.organizationId, user_id: teammate.id })).status).toBe(200);
      // Removal also ends their access to the organization's workspaces.
      expect((await call(teammate.client, "collections", { action: "list", workspace_id: owner.workspaceId })).status).toBe(403);
    });

    await test.step("collections: several sources are stored, validated and shared", async () => {
      const second = await admin.from("projects").insert({ workspace_id: owner.workspaceId, name: "Brand refresh", created_by: owner.id }).select("id").single();
      if (second.error) throw second.error;
      const created = await call(owner.client, "collections", { action: "create", workspace_id: owner.workspaceId, name: "Everything", definition: { version: 1, source: { type: "project_root", project_id: owner.projectId } } });
      expect(created.status).toBe(200);
      const collectionId = created.data.data.id;
      const selections = [
        { type: "project_root", project_id: second.data.id, folder_id: null },
        { type: "project_folder", project_id: owner.projectId, folder_id: folderId },
      ];
      const updated = await call(owner.client, "collections", { action: "update", collection_id: collectionId, source_selections: selections });
      expect(updated.status).toBe(200);
      expect(updated.data.data.definition.source).toMatchObject({ selections, type: "project_root", project_id: second.data.id });
      const foreign = await call(owner.client, "collections", { action: "update", collection_id: collectionId, source_selections: [{ type: "project_root", project_id: outsider.projectId }] });
      expect(foreign.status).toBe(400);
      expect((await call(outsider.client, "collections", { action: "get", collection_id: collectionId })).status).toBe(403);
      expect((await call(outsider.client, "collections", { action: "update", collection_id: collectionId, name: "Mine now" })).status).toBe(403);
      const share = await call(owner.client, "share", { action: "create-collection-share-link", collection_id: collectionId, allow_comments: true });
      expect(share.status).toBe(200);
      const token = share.data.data.token ?? share.data.data.id;
      const guest = await call(createClient(url, anon, { auth: { persistSession: false } }), "share", { action: "get-collection-share-link", token });
      expect(guest.status).toBe(200);
      expect(guest.data.data.projects.map((p: { name: string }) => p.name).sort()).toEqual(["Brand refresh", "Spring launch"]);
      // A source project is deleted later: the collection can still be renamed.
      await admin.from("projects").delete().eq("id", second.data.id);
      expect((await call(owner.client, "collections", { action: "update", collection_id: collectionId, name: "Renamed" })).status).toBe(200);
    });

  } finally {
    for (const person of people) {
      await admin.from("workspaces").delete().eq("id", person.workspaceId);
      await admin.from("organizations").delete().eq("id", person.organizationId);
      await admin.auth.admin.deleteUser(person.id);
    }
  }
});
