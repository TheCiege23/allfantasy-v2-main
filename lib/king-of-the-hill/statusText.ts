/**
 * King of the Hill: the crown in words, for the screens that show it.
 *
 * League home (components/league/native/KingOfTheHillHomeCard.tsx) and the League Settings card
 * (components/league-settings/hub/KingOfTheHillCard.tsx) both read from here, so a manager is told the
 * same thing in both places.
 *
 * Pure.
 */
import type { KothHomeView, KothStatusView } from './service'

type HistoryEntry = Pick<KothStatusView['history'][number], 'week' | 'phase' | 'outcome' | 'kingName' | 'previousKingName'> & {
  drops: ReadonlyArray<{ playerName: string; position: string; status: string }>
}

export const KOTH_FIRST_CROWN_LINE = 'The highest-scoring team of the league’s first week takes the first crown.'

const points = (n: number) => `+${n} ${n === 1 ? 'point' : 'points'}`

/** One line of the season's crown history. */
export function kothHistoryLine(entry: HistoryEntry): string {
  const when = entry.phase === 'playoffs' ? `Playoffs, week ${entry.week}` : `Week ${entry.week}`
  const lost = entry.drops.filter((drop) => drop.status !== 'skipped')
  const drops = lost.length ? ` ${entry.previousKingName ?? 'The old King'} lost ${lost.map((d) => `${d.playerName} (${d.position})`).join(', ')}.` : ''
  switch (entry.outcome) {
    case 'first_crown':
      return `${when}: ${entry.kingName} took the first crown.`
    case 'defended':
      return `${when}: ${entry.kingName} kept the crown.`
    case 'dethroned':
      return `${when}: ${entry.kingName} took the crown from ${entry.previousKingName ?? 'the King'}.${drops}`
    case 'vacated':
      return `${when}: the crown was open. ${entry.kingName} took it.${drops}`
    default:
      return `${when}: no scores yet, so the crown did not move.`
  }
}

export type KothHomeText = {
  title: string
  detail: string | null
  /** What it means for the person looking at the page. */
  you: { text: string; tone: 'good' | 'neutral' } | null
  lines: Array<{ label: string; value: string }>
}

function youLine(status: KothHomeView): KothHomeText['you'] {
  const { viewer, next, champion } = status
  if (!viewer) return null
  if (champion) return viewer.isChampion ? { text: 'That’s you. Long live the King.', tone: 'good' } : null
  const outscore = status.rules.crownMode === 'top_score'
  const span = next?.phase === 'playoffs' ? 'this round' : 'this week'

  if (viewer.isKing) {
    if (!next) return { text: 'You wear the crown.', tone: 'good' }
    if (next.situation === 'unset') return { text: 'You wear the crown into the playoffs.', tone: 'good' }
    if (next.situation === 'out') return { text: 'You wear the crown, but you’re not in the title bracket, so it goes to one of this round’s winners.', tone: 'neutral' }
    // A bye is safe under the matchup rule, and in a playoff round nobody can take the crown from a resting King.
    if (next.situation === 'bye' && (!outscore || next.phase === 'playoffs')) return { text: `You wear the crown, and you have no opponent ${span}, so it stays with you.`, tone: 'good' }
    if (!outscore) return { text: `You wear the crown. Beat ${next.opponent?.teamName ?? 'your opponent'} ${span} to keep it.`, tone: 'good' }
    return next.phase === 'playoffs'
      ? { text: `You wear the crown. Win your game and post the round’s top score to keep it.`, tone: 'good' }
      : { text: 'You wear the crown. Post the week’s top score to keep it.', tone: 'good' }
  }
  if (viewer.playsKing) {
    return { text: `You’re playing the King ${span}. Win, and the crown goes to ${next?.phase === 'playoffs' ? 'the round’s top-scoring winner' : 'the week’s top scorer'}.`, tone: 'neutral' }
  }
  return null
}

function nextLine(status: KothHomeView): KothHomeText['lines'] {
  const { next } = status
  if (!next) return []
  const label = next.phase === 'playoffs' ? next.roundName ?? 'Playoffs' : `Week ${next.week}`
  const bonus = next.bonus > 0 ? points(next.bonus) : null
  if (next.situation === 'unset') return [{ label, value: 'The next games are not set yet' }]
  if (next.situation === 'out') return [{ label, value: 'The King is out, so the crown is open' }]
  if (next.situation === 'bye') return [{ label, value: `The King has no opponent${bonus ? `, but still scores ${bonus}` : ''}` }]
  return [{ label, value: `King vs ${next.opponent?.teamName ?? 'an opponent'}${bonus ? ` with ${bonus}` : ''}` }]
}

function ruleLines(status: KothHomeView): KothHomeText['lines'] {
  const { rules, next } = status
  const playoffs = next?.phase === 'playoffs'
  const lines: KothHomeText['lines'] = []
  // With a King and no game left, or a King out of the bracket, there is nothing left to defend.
  if ((status.king && !next) || next?.situation === 'out') return lines
  // Once the King's next game is known its line carries the bonus; until then the rule does.
  if ((!next || (next.situation === 'unset' && rules.playoffBonus)) && rules.crownBonus > 0) {
    lines.push({ label: 'King’s bonus', value: `${points(rules.crownBonus)} a week` })
  }
  lines.push({
    label: 'Keeps the crown by',
    value: rules.crownMode === 'top_score'
      ? playoffs ? 'Winning with the round’s top score' : 'Outscoring the whole league'
      : playoffs ? 'Winning the playoff game' : 'Winning the weekly matchup',
  })
  const drops = playoffs && !rules.playoffDrops ? 0 : rules.dropCount
  lines.push({
    label: 'If the King falls',
    value: drops === 0 ? 'No players lost' : drops === 1 ? 'Their top scorer goes to waivers' : `Their top ${drops} scorers go to waivers, one per position`,
  })
  return lines
}

/** Everything league home says about the crown. */
export function kothHomeText(status: KothHomeView): KothHomeText {
  const past = status.pastKings[status.pastKings.length - 1]
  if (status.champion) {
    return { title: `${status.champion.teamName} is the ${status.season} King of the Hill`, detail: 'Champion of the league, and King for the season.', you: youLine(status), lines: [] }
  }
  if (status.king) {
    return {
      title: `${status.king.teamName} wears the crown`,
      detail: status.king.sinceWeek ? `King since week ${status.king.sinceWeek}` : null,
      you: youLine(status),
      lines: [...nextLine(status), ...ruleLines(status)],
    }
  }
  return {
    title: 'The crown is up for grabs',
    detail: KOTH_FIRST_CROWN_LINE,
    you: null,
    lines: [...(past ? [{ label: `${past.season} King`, value: past.teamName }] : []), ...ruleLines(status)],
  }
}
