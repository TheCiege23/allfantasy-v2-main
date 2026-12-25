/**
 * King of the Hill: the crown in words, for the screens that show it.
 *
 * League home (components/league/native/KingOfTheHillHomeCard.tsx) and the League Settings card
 * (components/league-settings/hub/KingOfTheHillCard.tsx) both read from here, so a manager is told the
 * same thing in both places.
 *
 * Pure.
 */
import { messagesFor } from '@/lib/i18n/messages'
import { kothHomeMessages, kothRoundName } from './homeMessages'
import { say, type Translate } from './rules'
import type { KothHomeView, KothStatusView } from './service'

type HistoryEntry = Pick<KothStatusView['history'][number], 'week' | 'phase' | 'outcome' | 'kingName' | 'previousKingName'> & {
  drops: ReadonlyArray<{ playerName: string; position: string; status: string }>
}

/** The reader's language, as `useOptionalLanguage()` gives it. */
type Reader = string | null | undefined

/** Who wears the crown, in one sentence, as the League Settings card opens. The reader's language with `t`. */
export function kothCrownSentence(status: Pick<KothStatusView, 'season'> & {
  king: { teamName: string; sinceWeek: number | null } | null
  champion: { teamName: string } | null
}, t?: Translate): string {
  if (status.champion) return say({ key: 'status.champion', en: '{{team}} is the {{season}} King of the Hill champion.', vars: { season: status.season, team: status.champion.teamName } }, t)
  if (!status.king) return say({ key: 'status.none', en: 'No King yet. The highest-scoring team of the league’s first week takes the first crown.' }, t)
  const { teamName: team, sinceWeek: week } = status.king
  return week
    ? say({ key: 'status.king.since', en: '{{team}} wears the crown, since week {{week}}.', vars: { week, team } }, t)
    : say({ key: 'status.king', en: '{{team}} wears the crown.', vars: { team } }, t)
}

/** One line of the season's crown history. English, or the reader's language with `t`. */
export function kothHistoryLine(entry: HistoryEntry, t?: Translate): string {
  const vars = { week: entry.week }
  const when = entry.phase === 'playoffs'
    ? say({ key: 'history.playoffs', en: 'Playoffs, week {{week}}', vars }, t)
    : say({ key: 'history.week', en: 'Week {{week}}', vars }, t)
  const king = entry.kingName
  const lost = entry.drops.filter((drop) => drop.status !== 'skipped')
  const drops = lost.length
    ? ` ${say({ key: 'history.lost', en: '{{old}} lost {{players}}.', vars: {
        old: entry.previousKingName ?? say({ key: 'history.oldKing', en: 'The old King' }, t),
        players: lost.map((d) => `${d.playerName} (${d.position})`).join(', '),
      } }, t)}`
    : ''
  switch (entry.outcome) {
    case 'first_crown':
      return `${when}: ${say({ key: 'history.first', en: '{{king}} took the first crown.', vars: { king } }, t)}`
    case 'defended':
      return `${when}: ${say({ key: 'history.kept', en: '{{king}} kept the crown.', vars: { king } }, t)}`
    case 'dethroned':
      return `${when}: ${entry.previousKingName
        ? say({ key: 'history.took', en: '{{king}} took the crown from {{old}}.', vars: { old: entry.previousKingName, king } }, t)
        : say({ key: 'history.tookFromKing', en: '{{king}} took the crown from the King.', vars: { king } }, t)}${drops}`
    case 'vacated':
      return `${when}: ${say({ key: 'history.open', en: 'the crown was open. {{king}} took it.', vars: { king } }, t)}${drops}`
    default:
      return `${when}: ${say({ key: 'history.noScores', en: 'no scores yet, so the crown did not move.' }, t)}`
  }
}

export type KothHomeText = {
  title: string
  detail: string | null
  /** What it means for the person looking at the page. */
  you: { text: string; tone: 'good' | 'neutral' } | null
  lines: Array<{ label: string; value: string }>
}

function youLine(status: KothHomeView, language: Reader): KothHomeText['you'] {
  const { viewer, next, champion } = status
  if (!viewer) return null
  const m = messagesFor(kothHomeMessages, language)
  if (champion) return viewer.isChampion ? { text: m.youChampion, tone: 'good' } : null
  const outscore = status.rules.crownMode === 'top_score'
  const playoffs = next?.phase === 'playoffs'

  if (viewer.isKing) {
    if (!next) return { text: m.you, tone: 'good' }
    if (next.situation === 'unset') return { text: m.youIntoPlayoffs, tone: 'good' }
    if (next.situation === 'out') return { text: m.youOut, tone: 'neutral' }
    // A bye is safe under the matchup rule, and in a playoff round nobody can take the crown from a resting King.
    if (next.situation === 'bye' && (!outscore || playoffs)) return { text: m.youBye(playoffs), tone: 'good' }
    if (!outscore) return { text: m.youBeat(next.opponent?.teamName ?? null, playoffs), tone: 'good' }
    return { text: playoffs ? m.youTopRound : m.youTopWeek, tone: 'good' }
  }
  return viewer.playsKing ? { text: m.playsKing(playoffs), tone: 'neutral' } : null
}

function nextLine(status: KothHomeView, language: Reader): KothHomeText['lines'] {
  const { next } = status
  if (!next) return []
  const m = messagesFor(kothHomeMessages, language)
  const label = next.phase !== 'playoffs' ? m.week(next.week ?? 0) : next.roundName ? kothRoundName(next.roundName, language) : m.playoffs
  const bonus = next.bonus > 0 ? m.points(next.bonus) : null
  if (next.situation === 'unset') return [{ label, value: m.unset }]
  if (next.situation === 'out') return [{ label, value: m.out }]
  if (next.situation === 'bye') return [{ label, value: m.bye(bonus) }]
  return [{ label, value: m.game(next.opponent?.teamName ?? null, bonus) }]
}

function ruleLines(status: KothHomeView, language: Reader): KothHomeText['lines'] {
  const { rules, next } = status
  const m = messagesFor(kothHomeMessages, language)
  const playoffs = next?.phase === 'playoffs'
  const lines: KothHomeText['lines'] = []
  // With a King and no game left, or a King out of the bracket, there is nothing left to defend.
  if ((status.king && !next) || next?.situation === 'out') return lines
  // Once the King's next game is known its line carries the bonus; until then the rule does.
  if ((!next || (next.situation === 'unset' && rules.playoffBonus)) && rules.crownBonus > 0) {
    lines.push({ label: m.bonusLabel, value: m.bonus(m.points(rules.crownBonus)) })
  }
  lines.push({
    label: m.keepsLabel,
    value: rules.crownMode === 'top_score'
      ? playoffs ? m.keepsTopRound : m.keepsTopWeek
      : playoffs ? m.keepsPlayoffs : m.keepsMatchup,
  })
  lines.push({ label: m.fallsLabel, value: m.falls(playoffs && !rules.playoffDrops ? 0 : rules.dropCount) })
  return lines
}

/** Everything league home says about the crown, in the reader's language. */
export function kothHomeText(status: KothHomeView, language?: Reader): KothHomeText {
  const m = messagesFor(kothHomeMessages, language)
  const past = status.pastKings[status.pastKings.length - 1]
  if (status.champion) {
    return { title: m.champion(status.champion.teamName, status.season), detail: m.championDetail, you: youLine(status, language), lines: [] }
  }
  if (status.king) {
    return {
      title: m.king(status.king.teamName),
      detail: status.king.sinceWeek ? m.kingSince(status.king.sinceWeek) : null,
      you: youLine(status, language),
      lines: [...nextLine(status, language), ...ruleLines(status, language)],
    }
  }
  return {
    title: m.open,
    detail: m.firstCrown,
    you: null,
    lines: [...(past ? [{ label: m.pastKing(past.season), value: past.teamName }] : []), ...ruleLines(status, language)],
  }
}
