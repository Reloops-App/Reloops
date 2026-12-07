import { useEffect, useRef } from "react";

import { updateProject } from "@/api/project";
import { createProjectSortSaver } from "@/lib/projectSortSaver";
import { projectSortToSave } from "@/lib/shareLinkSort";

/** Saves the project page's sort on the project when someone changes it; see projectSortSaver. */
export function useSaveProjectSort(projectId: string, sortKey: string, sortDir: string) {
  const saverRef = useRef<ReturnType<typeof createProjectSortSaver> | null>(null);
  saverRef.current ??= createProjectSortSaver(async (id, key, dir) => {
    // fetch resolves on 4xx/5xx too: treat those as a failed save so it can be sent again later.
    const response = await updateProject({ id, ...projectSortToSave(key, dir) });
    if (!response.ok) throw new Error(`Saving the sort failed (${response.status})`);
  });
  useEffect(() => {
    saverRef.current?.observe(projectId, sortKey, sortDir);
  }, [projectId, sortKey, sortDir]);
}
