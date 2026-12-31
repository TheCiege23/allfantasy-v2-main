import 'server-only'

import { resolvePublicPlayer } from '@/lib/core-app/playerFinder'
import { prisma } from '@/lib/prisma'
import { buildPlayerAnswer } from '@/lib/player-page/answer'
import { loadPlayerPage } from '@/lib/player-page/loadPlayerPage'
import { PLAYER_PAGE_GAME_SPORTS } from '@/lib/player-page/sports'
import { EASTERN } from '@/lib/player-page/when'

import type { GuestAnswer } from './guestPlayerStatus'

/**
 * "Is your guy playing tonight?" answered for a guest on the front page.
 *
 * ⚠ IT IS THE PLAYER PAGE'S ANSWER, NOT A SECOND ONE. The injury report alone cannot answer that question: a
 * healthy man whose club is off tonight came back as "no injury report", which reads as a yes. `/players/<name>`
 * already weighs the report, the schedule and the box score, so both places say the same thing.
 */
export type GuestRow = { name: string; sport: string; team: string | null; source: string; externalId: string; sleeperId: string | null }

const HOLDS_THE_GAMES = 'rolling_insights'

/**
 * The search lists a row per provider, and for these sports only one provider's row leads to his games. Same name and
 * same club, and exactly one such man, or we stay with the row he was found by.
 */
async function rowWithGames(row: GuestRow): Promise<GuestRow> {
  if (row.sport === 'NFL' || row.source === HOLDS_THE_GAMES || !row.team) return row
  const same = await prisma.sportsPlayer.findMany({
    where: { sport: row.sport, source: HOLDS_THE_GAMES, name: row.name, team: row.team },
    take: 2,
    select: { source: true, externalId: true },
  })
  return same.length === 1 ? { ...row, ...same[0]! } : row
}

/** The zone the browser sent, if it is a real one. Without it the times are Eastern, and the answer says so. */
function realZone(zone: string | undefined): string | null {
  if (!zone) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return null
  }
}

export async function guestPlayerAnswer(row: GuestRow, asked: { lang: 'en' | 'es'; timeZone?: string }): Promise<GuestAnswer | null> {
  if (!PLAYER_PAGE_GAME_SPORTS.includes(row.sport)) return null
  const best = await rowWithGames(row)
  const id = best.sport === 'NFL' ? best.sleeperId : best.externalId
  const identity = id ? await resolvePublicPlayer(best.sport, id, best.source) : null
  const page = identity && (await loadPlayerPage(identity))
  if (!page) return null
  const zone = realZone(asked.timeZone)
  const { tone, verdict, lines, checked } = buildPlayerAnswer(page.facts, { lang: asked.lang, timeZone: zone ?? EASTERN, now: new Date(), zoneIsTheirs: zone !== null })
  return { tone, verdict, lines: zone ? lines : [...lines, checked] }
}
