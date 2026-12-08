import 'server-only'
import { prisma } from '@/lib/prisma'
import { getSeasonRecap, postSeasonRecapToChat } from './seasonRecapService'
import { SEASON_RECAP_CHAT_ID_PREFIX } from './seasonRecapPresentation'

/** Publish recently closed seasons after import or archive. Each chat post has a league/season key. */
export async function publishRecentSeasonRecaps(now: Date, timeBudgetMs: number) {
  const started = Date.now()
  const since = new Date(now.getTime() - 14 * 86_400_000)
  const candidates = await prisma.$queryRaw<{ leagueId: string; season: number }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (s."leagueId") s."leagueId", s.season
      FROM league_seasons s
      JOIN leagues l ON l.id = s."leagueId"
      WHERE s.status IN ('complete', 'completed')
        AND s."updatedAt" >= ${since}
        AND s.season BETWEEN l.season - 1 AND l.season
        AND (l.settings->>'chimmySpeaksUp') IS DISTINCT FROM 'false'
      ORDER BY s."leagueId", s.season DESC
    )
    SELECT latest."leagueId", latest.season FROM latest
    WHERE NOT EXISTS (
      SELECT 1 FROM league_chat_messages m
      WHERE m.id = ${SEASON_RECAP_CHAT_ID_PREFIX} || latest."leagueId" || ':' || latest.season::text
    )
    ORDER BY md5(latest."leagueId" || date_trunc('hour', now())::text)
    LIMIT 8`
  let posted = 0
  for (const row of candidates) {
    if (Date.now() - started >= timeBudgetMs) break
    try {
      const result = await getSeasonRecap(row.leagueId, row.season)
      if (result && (await postSeasonRecapToChat(result.recap)).posted) posted++
    } catch {
      // A failed read or chat write is eligible again on the next sweep.
    }
  }
  return posted
}
