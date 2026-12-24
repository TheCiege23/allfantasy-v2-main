/**
 * King of the Hill: what league chat is told each week, and when the season's King is crowned.
 *
 * One post per decided week, written from the week's ledger entry, so a retry posts the same words (and
 * the chat's idempotency key means it posts them once).
 *
 * Pure.
 */
import type { KothLedgerEntry } from './state'
import type { KingOfTheHillRules } from './rules'

export type KothNames = (rosterId: string | null | undefined) => string

/**
 * How the league hands out a released player, which decides the words used for a dethroned King's
 * players: FAAB bids (the format's default), another kind of waiver claim, or no waiver period at all.
 */
export type KothReleaseKind = 'faab' | 'waivers' | 'free_agents'

const pts = (n: number | null | undefined) => (n == null ? '' : (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, ''))

function label(entry: Pick<KothLedgerEntry, 'phase' | 'week' | 'round' | 'weeks'>, roundName?: string | null): string {
  if (entry.phase === 'playoffs') return roundName?.trim() || (entry.round ? `Playoff round ${entry.round}` : `Week ${entry.week}`)
  return `Week ${entry.week}`
}

function bonusLine(entry: KothLedgerEntry, name: KothNames): string {
  const bonus = entry.bonus
  if (!bonus || bonus.points <= 0) return ''
  // The regular season's last King may not have made the playoffs, and the bracket is not drawn yet when
  // this is written. So the playoff line promises only what is true either way.
  if (bonus.round != null && entry.phase !== 'playoffs') {
    return ` ${name(bonus.rosterId)} takes the crown into the playoffs, with +${pts(bonus.points)} in the first round if it is in the title bracket.`
  }
  const when = bonus.round != null ? 'in the next playoff round' : bonus.weeks.length > 0 ? `in Week ${bonus.weeks[0]}` : ''
  return when ? ` ${name(bonus.rosterId)} scores +${pts(bonus.points)} ${when}.` : ''
}

function dropsLine(entry: KothLedgerEntry, name: KothNames, release: KothReleaseKind): string {
  const drops = entry.drops.filter((d) => d.status !== 'skipped')
  if (drops.length === 0) return ''
  const list = drops.map((d) => `${d.playerName} (${d.position})`).join(', ')
  const old = name(entry.kingBefore)
  if (release === 'free_agents') return ` ${old} loses ${list}. They are free agents now, and anyone can add them, ${old} included.`
  if (release === 'waivers') return ` ${old} loses ${list} to waivers. Anyone can put in a claim, ${old} included.`
  return ` ${old} loses ${list} to waivers. Anyone can bid on them with FAAB, ${old} included.`
}

/** The week's crown post. */
export function kothWeekAnnouncement(
  entry: KothLedgerEntry,
  name: KothNames,
  options: { roundName?: string | null; release?: KothReleaseKind } = {},
): string {
  const release = options.release ?? 'faab'
  const when = label(entry, options.roundName)
  const king = name(entry.kingAfter)
  const old = name(entry.kingBefore)
  switch (entry.outcome) {
    case 'first_crown':
      return `👑 ${when}: ${king} is the first King of the Hill, the week’s highest scorer with ${pts(entry.topScore)}.${entry.tiebreak ? ' A tie for the top score was settled by the season so far.' : ''}${bonusLine(entry, name)}`
    case 'defended': {
      const how =
        entry.reason === 'won_matchup' ? 'won the matchup' :
        entry.reason === 'tied_matchup' ? 'tied the matchup, and a tie keeps the crown' :
        entry.reason === 'top_score' ? `was the highest scorer again with ${pts(entry.kingScore)}` :
        entry.reason === 'tied_top_score' ? 'tied for the top score, and a tie keeps the crown' :
        'had no game to lose'
      return `👑 ${when}: ${king} is still King of the Hill. ${king} ${how}.${bonusLine(entry, name)}`
    }
    case 'dethroned': {
      const how = entry.reason === 'outscored'
        ? `${name(entry.beatenBy)} outscored the King`
        : `${old} lost to ${name(entry.beatenBy)}`
      return `👑 ${when}: the crown changes hands. ${how}, and ${king} is the new King of the Hill as the highest scorer with ${pts(entry.topScore)}.${entry.tiebreak ? ' A tie for the top score was settled by the season so far.' : ''}${dropsLine(entry, name, release)}${bonusLine(entry, name)}`
    }
    case 'vacated':
      return `👑 ${when}: ${old} is out of the title race, so the crown was up for grabs. ${king} is the new King of the Hill, the highest scorer still in it with ${pts(entry.topScore)}.${bonusLine(entry, name)}`
    default:
      return `👑 ${when}: no crown decision this week.`
  }
}

/** The season's last post: the champion is the King of the Hill. */
export function kothChampionAnnouncement(args: { season: number; championName: string; reigns: number; rules: Pick<KingOfTheHillRules, 'baseFormat'> }): string {
  const next = args.rules.baseFormat === 'keeper'
    ? 'Next season starts with keepers, and the crown is up for grabs again in Week 1.'
    : 'Next season starts with a new draft, and the crown is up for grabs again in Week 1.'
  const reigns = args.reigns > 0 ? ` ${args.championName} wore the crown for ${args.reigns} ${args.reigns === 1 ? 'week' : 'weeks'} along the way.` : ''
  return `👑🏆 ${args.championName} wins the ${args.season} championship and is crowned King of the Hill for the season.${reigns} ${next}`
}

export const kothWeekChatKey = (leagueId: string, season: number, week: number) => `koth-crown:${leagueId}:${season}:w${week}`
export const kothChampionChatKey = (leagueId: string, season: number) => `koth-champion:${leagueId}:${season}`
