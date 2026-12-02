/**
 * The chop announcement's words. Pure, so the commissioner's chop preview shows exactly what
 * ./guillotineChat.ts will post.
 */

/**
 * How close the chop was (chop night, 2026-12-02): the chopped team nearest the line against the lowest
 * team that survived. `margin` is the survivor's score minus that chopped team's, so 0 is a tie the
 * tiebreak settled.
 */
export type ChopLineMargin = { margin: number; survivorName: string }

const points = (n: number) => {
  const r = Math.round(n * 10) / 10
  return `${r} ${r === 1 ? 'point' : 'points'}`
}

/** "3.5 points behind Charlie", or the tie, for the announcement and the chop alerts. Null without a margin. */
export function chopMarginPhrase(line: ChopLineMargin | null | undefined): string | null {
  if (!line || !Number.isFinite(line.margin) || !line.survivorName) return null
  const m = Math.round(line.margin * 10) / 10
  if (m <= 0) return `tied with ${line.survivorName} and out on the tiebreak`
  return `${points(m)} behind ${line.survivorName}`
}

export function chopAnnouncementText(weekOrPeriod: number, names: readonly string[], line?: ChopLineMargin | null): string {
  const list = names.join(', ')
  const by = chopMarginPhrase(line)
  return names.length > 1
    ? `Week ${weekOrPeriod} — Chopped: ${list}${by ? ` (the closest ${by})` : ''}. Their rosters have been released to waivers.`
    : `Week ${weekOrPeriod} — ${list} has been chopped${by ? `, ${by}` : ''}. Their roster has been released to waivers.`
}
