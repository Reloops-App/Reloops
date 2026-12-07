type SendSort = (projectId: string, sortKey: string, sortDir: string) => Promise<unknown>;

/**
 * Decides when the project page's sort is saved on the project (share links
 * show files in that order, see project-share "get").
 *
 * - The first sort seen for a project is the one this browser remembered, not
 *   a choice, so it is never saved.
 * - A choice is sent at once: closing the tab right after picking keeps it.
 * - At most one save is in flight. Choices made while it runs fold into one
 *   follow-up save of the latest choice, so saves can't land out of order and
 *   no request is sent for a choice that was already replaced.
 * - Best effort: a failed save (e.g. a reviewer without edit rights) is not
 *   retried on its own; share links keep the previous order. Picking that sort
 *   again later sends it again.
 */
export function createProjectSortSaver(send: SendSort) {
  let saved: string | null = null;
  let wanted: { value: string; id: string; key: string; dir: string } | null = null;
  let inFlight = false;

  const sendLatest = () => {
    const next = wanted;
    if (!next || next.value === saved) {
      inFlight = false;
      return;
    }
    inFlight = true;
    const previous = saved;
    saved = next.value;
    send(next.id, next.key, next.dir)
      .catch(() => {
        if (saved === next.value) saved = previous;
        if (wanted === next) wanted = null;
      })
      .finally(sendLatest);
  };

  return {
    observe(projectId: string, sortKey: string, sortDir: string) {
      const value = `${projectId}:${sortKey}:${sortDir}`;
      if (saved === null || !saved.startsWith(`${projectId}:`)) {
        saved = value;
        wanted = null;
        return;
      }
      wanted = { value, id: projectId, key: sortKey, dir: sortDir };
      if (!inFlight) sendLatest();
    },
  };
}
