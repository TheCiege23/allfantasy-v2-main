/**
 * Server-side: the league facts `executeAIAction` needs to describe a staged action honestly —
 * the league's platform (for Write Authority) and, for an imported league, the host-platform
 * link where the change actually has to be made.
 *
 * One narrow League read. Never calls a provider and never throws: an unreadable league returns
 * null, and the staged message then makes no claim about where a submit would land.
 *
 * Kept out of the `@/lib/chimmy-actions` barrel on purpose — client components import that.
 */
import 'server-only'
import { prisma } from '@/lib/prisma'
import { resolveSourceLink } from '@/lib/league-links/sourceLinkResolver'
import { fantraxSourceLeagueIds, linkableSourceLeagueId } from '@/lib/league-links/resolveSourceLinkForLeague'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import {
  sourceLinkActionForScope,
  type ActionLeagueWrite,
  type AIActionWriteScope,
} from './AIActionWriteScope'

export async function resolveActionLeagueWrite(
  leagueId: string | null | undefined,
  scope: AIActionWriteScope,
): Promise<ActionLeagueWrite | null> {
  const id = (leagueId ?? '').trim()
  if (!id || scope === null) return null
  try {
    const league = await prisma.league.findUnique({
      where: { id },
      select: { platform: true, settings: true, platformLeagueId: true, name: true, season: true, sport: true },
    })
    if (!league) return null
    const sourceLink =
      resolveWriteAuthority(league) === 'SHADOW'
        ? resolveSourceLink({
            platform: league.platform,
            sourceLeagueId: linkableSourceLeagueId(league, await fantraxSourceLeagueIds([league])),
            leagueName: league.name,
            season: league.season,
            sport: league.sport,
            action: sourceLinkActionForScope(scope),
          })
        : null
    return { platform: league.platform ?? null, settings: league.settings ?? null, sourceLink }
  } catch {
    return null
  }
}
