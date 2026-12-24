import 'server-only'

import { prisma } from '@/lib/prisma'
import { readLeagueCustomSkin, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { getViewerPersonalSkin } from '@/lib/league/personalSkinStore'

/**
 * The skin for the two league types that have their own pages outside /league/[id]: the Tournament hub
 * (/tournament/[id]) and the Survivor island (/survivor/[id]). Same two layers and the same order as a league
 * page (personalSkin.ts): the commissioner's pick, then the viewer's own.
 *
 * Neither read throws: a skin that cannot be read is no skin, never a broken page.
 */
export type HubSkinChoice = { leagueSkin: LeagueCustomSkin | null; personalSkin: LeagueCustomSkin | null }

const viewerSkin = (userId: string | null) => (userId ? getViewerPersonalSkin(userId) : Promise.resolve(null))

/** A tournament is not a League row: its pick lives on `LegacyTournament.hubSettings`, under the same key. */
export async function loadTournamentHubSkin(tournamentId: string, userId: string | null): Promise<HubSkinChoice> {
  const [row, personalSkin] = await Promise.all([
    prisma.legacyTournament.findUnique({ where: { id: tournamentId }, select: { hubSettings: true } }).catch(() => null),
    viewerSkin(userId),
  ])
  return { leagueSkin: readLeagueCustomSkin(row?.hubSettings), personalSkin }
}

/** A Survivor league IS a League row, so this is the pick made on its own League settings page. */
export async function loadSurvivorHubSkin(leagueId: string, userId: string | null): Promise<HubSkinChoice> {
  const [row, personalSkin] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }).catch(() => null),
    viewerSkin(userId),
  ])
  return { leagueSkin: readLeagueCustomSkin(row?.settings), personalSkin }
}
