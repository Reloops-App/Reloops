// Shared-project grid helpers. Kept dependency-free (no "@/" imports) so it
// can be unit-tested with plain node.

type StackRow = {
  id: string;
  parent_asset_id?: string | null;
  version_no?: number | null;
  created_at?: string | null;
};

function rootIdOf(row: StackRow) {
  const parent = row.parent_asset_id;
  return parent !== null && parent !== undefined && String(parent) !== "" ? String(parent) : row.id;
}

// Same ordering as assetUtils.groupByRoot's stack[0]: highest version_no,
// then newest row.
function isNewer(candidate: StackRow, current: StackRow) {
  const vA = typeof candidate.version_no === "number" ? candidate.version_no : -1;
  const vB = typeof current.version_no === "number" ? current.version_no : -1;
  if (vA !== vB) return vA > vB;
  const tA = candidate.created_at ? new Date(candidate.created_at).getTime() : 0;
  const tB = current.created_at ? new Date(current.created_at).getTime() : 0;
  return tA > tB;
}

/**
 * One card per version stack (its current version), exactly like the project
 * view's grid. Each stack keeps the position of its first row.
 */
export function topOfEachStack<T extends StackRow>(rows: T[]): T[] {
  const topByRoot = new Map<string, T>();
  for (const row of rows) {
    const rootId = rootIdOf(row);
    const existing = topByRoot.get(rootId);
    if (!existing || isNewer(row, existing)) topByRoot.set(rootId, row);
  }
  return Array.from(topByRoot.values());
}
