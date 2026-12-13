/**
 * The share of invitees who import at least one league of their own within 7 days of joining
 * (work order 2026-12-12 §4.5) — the number the "Play in other leagues?" card exists to move.
 *
 * An invitee is a user whose FIRST membership in someone else's league (a `MEMBER` row in
 * `redraft_league_members`, written by /api/leagues/join, in a league whose owner is someone else)
 * falls in the window, and who had imported nothing before that join: an existing importer is not
 * who the card is for. Only joins at least 7 days old count, so every invitee has had the full week.
 *
 * Card events (shown / dismissed / submitted / other_platforms, by placement) are recorded through
 * /api/analytics/track with toolKey `import_nudge`; they say how the card is doing, this says
 * whether it matters.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export const IMPORT_WITHIN_DAYS = 7

export type InviteeImportRate = { windowDays: number; invitees: number; importedWithin7Days: number; share: number | null }

export async function loadInviteeImportRate(windowDays = 60): Promise<InviteeImportRate> {
  const rows = await prisma.$queryRaw<Array<{ invitees: bigint; imported: bigint }>>(Prisma.sql`
    with firsts as (
      select m."userId", min(m."joinedAt") as first_join
      from redraft_league_members m
      join leagues l on l.id = m."leagueId"
      where m.role <> 'COMMISSIONER' and l."userId" <> m."userId"
      group by m."userId"
    ),
    cohort as (
      select f.* from firsts f
      where f.first_join > now() - make_interval(days => ${windowDays}::int)
        and f.first_join <= now() - make_interval(days => ${IMPORT_WITHIN_DAYS}::int)
        and not exists (
          select 1 from leagues x
          where x."userId" = f."userId" and x."importedAt" is not null and x."importedAt" < f.first_join
        )
    )
    select count(*) as invitees,
           count(*) filter (where exists (
             select 1 from leagues x
             where x."userId" = c."userId" and x."importedAt" >= c.first_join
               and x."importedAt" < c.first_join + make_interval(days => ${IMPORT_WITHIN_DAYS}::int)
           )) as imported
    from cohort c
  `)
  const invitees = Number(rows[0]?.invitees ?? 0)
  const imported = Number(rows[0]?.imported ?? 0)
  return { windowDays, invitees, importedWithin7Days: imported, share: invitees ? imported / invitees : null }
}
