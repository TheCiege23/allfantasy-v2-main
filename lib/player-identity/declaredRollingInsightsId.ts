/**
 * A roster id that SAYS it is a Rolling Insights id: `rolling_insights:<id>`. The basketball, baseball and
 * hockey counterpart of `lib/core-app/declaredSleeperId.ts`; read that header first.
 *
 * WHY NOT `sleeper:`. Outside the NFL our player registry (`PlayerIdentityMap`) carries no Sleeper id: 0 of
 * 7,320 MLB rows and 0 of 4,393 NHL rows, while every one of them has a Rolling Insights id, unique within
 * the sport (production, 2026-12-23). Game logs, projections and headshots all hang off that row.
 *
 * WHY THE PREFIX. A bare Rolling Insights number is indistinguishable from Yahoo's, ESPN's or Sleeper's for
 * a different man. Only the connected Yahoo import writes this spelling into a roster
 * (`lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver.ts`), so a reader can honour it without
 * trusting the platform.
 *
 * ⚠ THE SPORT COMES FROM THE LEAGUE. Rolling Insights numbers each sport separately, so `rolling_insights:12`
 * in an NBA league and in an NHL league are two people. Every lookup must be scoped to the league's sport.
 *
 * Pure (no prisma), so the readers and the importer share one definition.
 */
const DECLARED_ROLLING_INSIGHTS_PREFIX = 'rolling_insights:'

/** `rolling_insights:1234` → `1234`; anything else → null. */
export function declaredRollingInsightsId(rosterId: unknown): string | null {
  if (typeof rosterId !== 'string' || !rosterId.startsWith(DECLARED_ROLLING_INSIGHTS_PREFIX)) return null
  const id = rosterId.slice(DECLARED_ROLLING_INSIGHTS_PREFIX.length).trim()
  return id ? id : null
}

/** The stored form of a resolved Rolling Insights id. */
export function toDeclaredRollingInsightsId(rollingInsightsId: string): string {
  return `${DECLARED_ROLLING_INSIGHTS_PREFIX}${rollingInsightsId.trim()}`
}

/** Rolling Insights id → the roster id that declared it, for the declared ids in a list. */
export function declaredRollingInsightsIds(rosterIds: Iterable<unknown>): Map<string, string> {
  const out = new Map<string, string>()
  for (const rosterId of rosterIds) {
    const id = declaredRollingInsightsId(rosterId)
    if (id) out.set(id, rosterId as string)
  }
  return out
}
