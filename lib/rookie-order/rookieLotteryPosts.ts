import type { NonPlayoffOrderMethod } from './rookieOrderEngine'
import type { RookieLotteryDrawFormat, RookieLotteryRanking } from './specialRookieOrder'

/**
 * The rookie lottery's league chat posts, in English and Spanish.
 *
 * A league chat row is stored once and read by everyone, so it is always written in English and turned
 * into Spanish for each reader who uses Spanish (lib/league-chat/leaguePostText.ts). That also covers
 * posts already in the chat. Each post is built here and read back here, so the two cannot drift. Pure
 * and safe for the browser.
 */

export const LOTTERY_SETTINGS_CATEGORY = 'Rookie Draft Settings'
export const LOTTERY_FORMAT_LABELS: Record<RookieLotteryDrawFormat, string> = {
  nba_2027: 'New NBA format (2027)', weighted: 'Weighted lottery', classic: 'Classic NBA odds',
}
export const LOTTERY_RANKING_LABELS: Record<RookieLotteryRanking, string> = { record: 'Standings', max_pf: 'Max PF' }
/** The live rookie order, by how it ranks the teams that missed the playoffs. */
export const LIVE_ORDER_LABELS: Record<NonPlayoffOrderMethod, string> = {
  reverse_max_pf: 'Live Rookie Order (lowest max PF first, then playoff teams)',
  reverse_points_for: 'Live Rookie Order (lowest points for first, then playoff teams)',
  reverse_record: 'Live Rookie Order (worst record first, then playoff teams)',
}

export function lotteryResultsPost(season: number, picks: readonly { slot: string; team: string; balls: string }[], url: string): string {
  return [
    `The ${season} rookie draft lottery is final.`,
    ...picks.map((pick) => `${pick.slot} ${pick.team} (${pick.balls})`),
    `Full order and replay: ${url}`,
  ].join('\n')
}

export function lotterySchedulePost(season: number, scheduledAt: string | null, url: string): string {
  return scheduledAt
    ? `The ${season} rookie draft lottery is scheduled for ${scheduledAt.slice(0, 16).replace('T', ' ')} UTC. See your local time, ball count, and odds in the lottery room: ${url}`
    : `The ${season} rookie draft lottery is awaiting a new time. Lottery room: ${url}`
}

function resultsInSpanish(body: string): string | null {
  const [head, ...rest] = body.split('\n')
  const season = /^The (\d+) rookie draft lottery is final\.$/.exec(head)?.[1]
  const url = /^Full order and replay: (\S+)$/.exec(rest.at(-1) ?? '')?.[1]
  if (!season || !url) return null
  return [
    `El sorteo del draft de novatos ${season} ha terminado.`,
    // Only the ball at the end of the line: a team may have "(ball 3)" in its name.
    ...rest.slice(0, -1).map((line) => line.replace(/\(ball (\d+)\)$/, '(bola $1)')),
    `Orden completo y repetición: ${url}`,
  ].join('\n')
}

function scheduleInSpanish(body: string): string | null {
  const waiting = /^The (\d+) rookie draft lottery is awaiting a new time\. Lottery room: (\S+)$/.exec(body)
  if (waiting) return `El sorteo del draft de novatos ${waiting[1]} está pendiente de una nueva hora. Sala del sorteo: ${waiting[2]}`
  const set = /^The (\d+) rookie draft lottery is scheduled for (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC\. .*lottery room: (\S+)$/.exec(body)
  if (!set) return null
  const day = new Date(`${set[2]}T12:00:00Z`).toLocaleDateString('es-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return `El sorteo del draft de novatos ${set[1]} es el ${day} a las ${set[3]} UTC. Mira tu hora local, tus bolas y tus probabilidades en la sala del sorteo: ${set[4]}`
}

/** A results or draw time post in Spanish, or null when it no longer reads the way the app wrote it. */
export function rookieLotteryPostInSpanish(body: string): string | null {
  return resultsInSpanish(body) ?? scheduleInSpanish(body)
}
