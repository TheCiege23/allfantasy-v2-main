import type { SeasonRecap } from './computeSeasonRecap'

export const SEASON_RECAP_CHAT_ID_PREFIX = 'season-recap:'

export function seasonRecapChatMessageId(leagueId: string, season: number | string): string {
  return SEASON_RECAP_CHAT_ID_PREFIX + leagueId + ':' + season
}

export function seasonRecapHref(leagueId: string, season: number): string {
  return `/league/${encodeURIComponent(leagueId)}?view=history&recap=${season}`
}

export function seasonRecapChatHref(metadata: Record<string, unknown> | null | undefined): string | null {
  if (metadata?.chimmy !== true || (metadata.chimmyMoment as { kind?: string } | null)?.kind !== 'season_recap') return null
  const card = metadata.seasonRecap as { leagueId?: unknown; season?: unknown } | null
  if (typeof card?.leagueId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(card.leagueId)
    || typeof card.season !== 'number' || !Number.isInteger(card.season) || card.season < 1900 || card.season > 2200) return null
  return seasonRecapHref(card.leagueId, card.season)
}

const points = (value: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value)
const oneLine = (name: string) => name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 120)

export function seasonRecapChatText(recap: SeasonRecap): string {
  const lines = [`🏆 **${recap.season} season recap**`]
  const award = (label: string, name: string, detail?: string) => {
    lines.push(`- **${label}** · ${oneLine(name)}${detail ? ` (${detail})` : ''}`)
  }
  if (recap.champion) award('Champion', recap.champion.name)
  if (recap.runnerUp) award('Runner-up', recap.runnerUp.name)
  if (recap.mostPointsFor) award('Highest-scoring team', recap.mostPointsFor.name, points(recap.mostPointsFor.points) + ' pts')
  if (recap.highestScoringPlayer) award('Highest-scoring player', recap.highestScoringPlayer.playerName, points(recap.highestScoringPlayer.points) + ' starter pts')
  if (recap.playerOfTheYear) award('Player of the Year', recap.playerOfTheYear.playerName, `led ${recap.playerOfTheYear.weeksLed} scoring periods`)
  if (recap.managerOfTheYear) award('Manager of the Year', recap.managerOfTheYear.managerName, recap.managerOfTheYear.basis === 'points' ? 'most regular-season points' : 'best regular-season record')
  if (recap.worstToFirst) award('Worst to first', recap.worstToFirst.name, recap.worstToFirst.basis === 'regular' ? 'last in the previous regular season to champion' : 'last place last season to champion')
  else if (recap.mostImproved) award('Most improved', recap.mostImproved.name)
  if (recap.bestPickup) award('Top waiver pickup', recap.bestPickup.playerName)
  if (lines.length === 1) lines.push('Final standings are ready in League History.')
  return lines.join('\n')
}
