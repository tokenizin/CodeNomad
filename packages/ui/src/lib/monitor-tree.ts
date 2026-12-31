/** A row and how far it sits below a top-level row. */
export interface TreeRow<T> {
  row: T
  depth: number
}

/** Puts every row under the one it works for, keeping the given order otherwise. A row whose parent is not listed stays at the top. */
export function nestRows<T extends { id: string; parentId?: string }>(rows: readonly T[]): TreeRow<T>[] {
  const ids = new Set(rows.map((row) => row.id))
  const children = new Map<string | undefined, T[]>()
  for (const row of rows) {
    const parent = row.parentId && ids.has(row.parentId) ? row.parentId : undefined
    children.set(parent, [...(children.get(parent) ?? []), row])
  }
  const under = (parent: string | undefined, depth: number): TreeRow<T>[] =>
    (children.get(parent) ?? []).flatMap((row) => [{ row, depth }, ...under(row.id, depth + 1)])
  return under(undefined, 0)
}
