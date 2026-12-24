/**
 * The league half of the chat bubble's count, as a pure tally so it can be tested without a
 * database. `chatBadge.ts` reads the rows and the read marks; this decides what counts.
 *
 * `byLeague` (2026-10-18, native league handoff §2): the league rail and the phone switcher draw an
 * unread badge on each league's crest. It is the SAME number the bubble already sums — split per
 * league instead of being thrown away — so the rail and the bubble can never disagree.
 */

export type LeagueUnreadRow = { id: string; leagueId: string; createdAt: Date; mentionedUserIds: string[] }

export type LeagueUnreadTally = {
  count: number
  mentions: number
  byLeague: Record<string, number>
  mentionsByLeague: Record<string, number>
  /** Each league's newest unread message, for the bubble's list of places (unreadPlaces.ts). */
  latestByLeague: Record<string, { id: string; createdAt: Date }>
}

/** The rows sent after you last opened that league's chat. */
export function unreadSinceMarks<T extends Pick<LeagueUnreadRow, 'leagueId' | 'createdAt'>>(
  rows: readonly T[],
  marks: ReadonlyMap<string, Date>,
): T[] {
  return rows.filter((r) => {
    const readAt = marks.get(r.leagueId)
    return !readAt || r.createdAt.getTime() > readAt.getTime()
  })
}

export function tallyLeagueUnread(unread: readonly LeagueUnreadRow[], userId: string): LeagueUnreadTally {
  const out: LeagueUnreadTally = { count: 0, mentions: 0, byLeague: {}, mentionsByLeague: {}, latestByLeague: {} }
  for (const r of unread) {
    out.count += 1
    out.byLeague[r.leagueId] = (out.byLeague[r.leagueId] ?? 0) + 1
    if (r.mentionedUserIds.includes(userId)) {
      out.mentions += 1
      out.mentionsByLeague[r.leagueId] = (out.mentionsByLeague[r.leagueId] ?? 0) + 1
    }
    const latest = out.latestByLeague[r.leagueId]
    if (!latest || r.createdAt.getTime() > latest.createdAt.getTime()) {
      out.latestByLeague[r.leagueId] = { id: r.id, createdAt: r.createdAt }
    }
  }
  return out
}
