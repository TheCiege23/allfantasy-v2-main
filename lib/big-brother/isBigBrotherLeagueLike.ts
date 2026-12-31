/** A Big Brother league by either of the two columns that can say so. Pure, for callers that already hold the league row. */
export function isBigBrotherLeagueLike(league: { leagueType?: string | null; leagueVariant?: string | null } | null | undefined): boolean {
  return [league?.leagueType, league?.leagueVariant].some((v) => String(v ?? '').trim().toLowerCase() === 'big_brother')
}
