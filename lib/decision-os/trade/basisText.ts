/**
 * A grade's basis is one paragraph: the chart it was read on, then a sentence for each fact that moved it. The chart part
 * ends without a full stop ("Dynasty · 1QB · 12 teams · PPR"), so a sentence added with a space ran straight into it.
 */
export function withBasisNote(basis: string, note: string): string {
  const head = basis.trimEnd()
  const tail = note.trim()
  if (!head || !tail) return head || tail
  return /[.!?]$/.test(head) ? `${head} ${tail}` : `${head}. ${tail}`
}
