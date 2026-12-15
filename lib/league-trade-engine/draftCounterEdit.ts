/** Only a suggested difference, never a submission payload. */
export type DraftCounterEdit = {
  from: 0 | 1
  addId: string | null
  removeId: string | null
}

/** Apply by exact roster key. No guessing from a label or editing an incomplete or stale side. */
export function editDraftPlayers<T extends { id: string }>(
  edit: DraftCounterEdit,
  selected: readonly string[],
  roster: readonly T[],
  otherRoster: readonly { id: string }[],
) {
  const { addId, removeId } = edit
  const valid = (id: string | null) => id === null || (typeof id === 'string' && id.trim().length > 0)
  if ((edit.from !== 0 && edit.from !== 1) || !valid(addId) || !valid(removeId) || addId === removeId) return null
  const unique = (id: string) => roster.filter(p => p.id === id).length === 1 && !otherRoster.some(p => p.id === id)
  if (new Set(selected).size !== selected.length || !selected.every(unique)) return null
  if (removeId && !selected.includes(removeId)) return null
  if (addId && (!unique(addId) || selected.includes(addId))) return null
  const next = [...selected]
  const index = removeId ? next.indexOf(removeId) : next.length
  next.splice(index, removeId ? 1 : 0, ...(addId ? [addId] : []))
  return { ids: next, added: addId ? roster.find(p => p.id === addId)! : null }
}
