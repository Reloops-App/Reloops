import { corsHeaders, json } from "../_shared/cors.ts";
import { admin, requireUser, readBody, isWorkspaceMember } from "../_shared/admin.ts";
import {
  type CollectionSourceSelection,
  normalizeCollectionSourceSelections,
} from "../../shared/collectionSelections.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeCollectionDefinition(current: unknown, body: Record<string, unknown>) {
  const base = isRecord(current) ? current : {};
  const incoming = isRecord(body.definition) ? body.definition : {};
  const currentSource = isRecord(base.source) ? base.source : {};
  const incomingSource = isRecord(incoming.source) ? incoming.source : {};
  const currentAppearance = isRecord(base.appearance) ? base.appearance : {};
  const incomingAppearance = isRecord(incoming.appearance) ? incoming.appearance : {};
  const currentGrouping = isRecord(base.grouping) ? base.grouping : {};
  const incomingGrouping = isRecord(incoming.grouping) ? incoming.grouping : {};
  const currentFields = isRecord(base.fields) ? base.fields : {};
  const incomingFields = isRecord(incoming.fields) ? incoming.fields : {};
  const currentFilters = isRecord(base.filters) ? base.filters : {};
  const incomingFilters = isRecord(incoming.filters) ? incoming.filters : {};
  const currentSort = isRecord(base.sort) ? base.sort : {};
  const incomingSort = isRecord(incoming.sort) ? incoming.sort : {};
  const currentHeader = isRecord(base.header) ? base.header : {};
  const incomingHeader = isRecord(incoming.header) ? incoming.header : {};
  const currentHeaderBackground = isRecord(currentHeader.background) ? currentHeader.background : {};
  const incomingHeaderBackground = isRecord(incomingHeader.background) ? incomingHeader.background : {};
  const currentHeaderIcon = isRecord(currentHeader.icon) ? currentHeader.icon : {};
  const incomingHeaderIcon = isRecord(incomingHeader.icon) ? incomingHeader.icon : {};

  return {
    ...base,
    ...incoming,
    source: mergeSource(currentSource, incomingSource, body),
    appearance: {
      ...currentAppearance,
      ...incomingAppearance,
      ...("appearance" in body ? { mode: body.appearance } : {}),
    },
    grouping: {
      ...currentGrouping,
      ...incomingGrouping,
      ...("group_mode" in body ? { mode: body.group_mode } : {}),
    },
    fields: {
      ...currentFields,
      ...incomingFields,
      ...("visible_fields" in body ? { visible: body.visible_fields } : {}),
    },
    filters: {
      ...currentFilters,
      ...incomingFilters,
      ...("filters" in body ? { items: body.filters } : {}),
    },
    sort: {
      ...currentSort,
      ...incomingSort,
      ...("sort_key" in body ? { key: body.sort_key } : {}),
      ...("sort_dir" in body ? { dir: body.sort_dir } : {}),
    },
    header: {
      ...currentHeader,
      ...incomingHeader,
      background: {
        ...currentHeaderBackground,
        ...incomingHeaderBackground,
      },
      icon: {
        ...currentHeaderIcon,
        ...incomingHeaderIcon,
      },
    },
  };
}

// source.selections: the projects / folders a collection pulls from (unioned). The scalar
// type / project_id / folder_id mirror selections[0] for older readers.
function withSelections(source: Record<string, unknown>, selections: CollectionSourceSelection[]) {
  const { type: _t, project_id: _p, folder_id: _f, projectId: _pp, folderId: _ff, ...rest } = source;
  const first = selections[0];
  return first
    ? { ...rest, selections, type: first.type, project_id: first.project_id, folder_id: first.folder_id }
    : { ...rest, selections: [], type: null, project_id: null, folder_id: null };
}

function mergeSource(currentSource: Record<string, unknown>, incomingSource: Record<string, unknown>, body: Record<string, unknown>) {
  const listed = "source_selections" in body
    ? body.source_selections
    : "sourceSelections" in body
      ? body.sourceSelections
      : "selections" in incomingSource
        ? incomingSource.selections
        : undefined;
  const merged = { ...currentSource, ...incomingSource };
  // A new list replaces the source.
  if (listed !== undefined) return withSelections(merged, normalizeCollectionSourceSelections({ selections: Array.isArray(listed) ? listed : [] }));
  // An older client that sets the single source fields: that one source replaces the list.
  const scalarGiven = "source_type" in body || "type" in incomingSource;
  if (scalarGiven) {
    const scalar = {
      type: "source_type" in body ? body.source_type : incomingSource.type,
      project_id: "source_project_id" in body ? body.source_project_id : merged.project_id,
      folder_id: "source_folder_id" in body ? body.source_folder_id : merged.folder_id,
    };
    return withSelections(merged, normalizeCollectionSourceSelections(scalar));
  }
  return merged;
}

/** Every selection must point at a project / folder of this workspace. Returns an error message or null. */
async function validateSourceSelections(workspaceId: string, source: unknown): Promise<string | null> {
  const selections = normalizeCollectionSourceSelections(source);
  const projectIds = [...new Set(selections.map((entry) => entry.project_id).filter((id): id is string => Boolean(id)))];
  const folderIds = [...new Set(selections.map((entry) => entry.folder_id).filter((id): id is string => Boolean(id)))];
  if (projectIds.length > 0) {
    const { data, error } = await admin.from("projects").select("id").eq("workspace_id", workspaceId).in("id", projectIds);
    if (error) throw error;
    if ((data ?? []).length !== projectIds.length) return "A selected project is not in this workspace";
  }
  if (folderIds.length > 0) {
    const { data, error } = await admin.from("folders").select("id, project_id").eq("workspace_id", workspaceId).in("id", folderIds).is("deleted_at", null);
    if (error) throw error;
    const byId = new Map((data ?? []).map((row: { id: string; project_id: string | null }) => [String(row.id), row.project_id ? String(row.project_id) : null]));
    for (const entry of selections) {
      if (!entry.folder_id) continue;
      if (!byId.has(entry.folder_id)) return "A selected folder is not in this workspace";
      if ((byId.get(entry.folder_id) ?? null) !== (entry.project_id ?? null)) return "A selected folder is not in that project";
    }
  }
  return null;
}

async function loadCollectionForMember(id: unknown, userId: string) {
  const collectionId = typeof id === "string" ? id : "";
  if (!collectionId) return { response: json({ error: "collection_id required" }, { status: 400 }) };
  const { data, error } = await admin.from("collections").select("*").eq("id", collectionId).maybeSingle();
  if (error) throw error;
  if (!data) return { response: json({ error: "Collection not found" }, { status: 404 }) };
  // The collection's own workspace decides access, never a workspace id from the request.
  if (!await isWorkspaceMember(String(data.workspace_id), userId)) return { response: json({ error: "Forbidden" }, { status: 403 }) };
  return { collection: data };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const action = body.action ?? "list";
    const workspaceId = String(body.workspace_id ?? body.workspaceId ?? "");
    if (workspaceId && !await isWorkspaceMember(workspaceId, user.id)) return json({ error: "Forbidden" }, { status: 403 });

    if (action === "list") {
      const { data, error } = await admin.from("collections").select("*").eq("workspace_id", workspaceId).order("updated_at", { ascending: false });
      if (error) throw error;
      return json({ data });
    }
    if (action === "get") {
      const access = await loadCollectionForMember(body.id ?? body.collection_id, user.id);
      if (access.response) return access.response;
      return json({ data: access.collection });
    }
    if (action === "create") {
      if (!workspaceId) return json({ error: "workspace_id required" }, { status: 400 });
      const createSource = isRecord(body.definition) && isRecord(body.definition.source) ? body.definition.source : null;
      if (createSource) {
        const invalid = await validateSourceSelections(workspaceId, createSource);
        if (invalid) return json({ error: invalid }, { status: 400 });
      }
      const { data, error } = await admin.from("collections").insert({
        workspace_id: workspaceId,
        name: body.name ?? "Untitled Collection",
        description: body.description ?? null,
        definition: body.definition ?? { version: 1 },
        created_by: user.id,
      }).select("*").single();
      if (error) throw error;
      return json({ data });
    }
    if (action === "update") {
      const patch: Record<string, unknown> = {};
      for (const key of ["name", "description"]) {
        if (key in body) patch[key] = body[key];
      }
      const access = await loadCollectionForMember(body.id ?? body.collection_id, user.id);
      if (access.response) return access.response;
      const current = access.collection;
      patch.definition = mergeCollectionDefinition(current?.definition, body);
      // Check the sources only when this request changes them: a rename must still work after a
      // source project was deleted.
      const incomingDefinition = isRecord(body.definition) ? body.definition : {};
      const sourceChanged = ["source_selections", "sourceSelections", "source_type", "source_project_id", "source_folder_id"].some((key) => key in body)
        || isRecord(incomingDefinition.source);
      if (sourceChanged) {
        const invalid = await validateSourceSelections(String(current.workspace_id), (patch.definition as Record<string, unknown>).source);
        if (invalid) return json({ error: invalid }, { status: 400 });
      }
      const { data, error } = await admin.from("collections").update({
        ...patch,
      }).eq("id", body.id ?? body.collection_id).select("*").single();
      if (error) throw error;
      return json({ data });
    }
    if (action === "delete") {
      const id = body.id ?? body.collection_id;
      const access = await loadCollectionForMember(id, user.id);
      if (access.response) return access.response;
      const { error } = await admin.from("collections").delete().eq("id", id);
      if (error) throw error;
      return json({ data: { id } });
    }
    return json({ error: `Unsupported collections action: ${action}` }, { status: 400 });
  } catch (e) {
    if (e instanceof Response) return e;
    return json({ error: e?.message ?? "Collections failed" }, { status: 500 });
  }
});
