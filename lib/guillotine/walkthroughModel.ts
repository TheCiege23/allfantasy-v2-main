/**
 * "How this league works" (2026-12-03): a short first-week walkthrough of a Guilly league for a new manager — five
 * to seven cards, one idea each. Pure and client-safe; the cards are drawn by
 * components/guillotine/GuillotineWalkthrough.tsx from the Chop page's summary.
 *
 * 🛑 EVERY CARD IS THIS LEAGUE'S RULES, NOT THE FORMAT'S. A walkthrough that says "the lowest score each week is
 * chopped" in a league that chops two a week from week 10, ends at a Final Four, or decides the chop by roto
 * categories teaches a new manager the wrong game. So each sentence comes from the league's stored settings, in the
 * words the rules page already uses for them: `describeSchedule` (./chopSchedule.ts, via the summary's
 * `scheduleLines`), `ENDGAME_OPTIONS` / `RELEASE_OPTIONS` / `tiebreakLabel` (./guillotineRules.ts),
 * `FAAB_ON_CHOP_OPTIONS` (./faabOnChop.ts), `describeRedemption` (./redemption.ts, the summary's `redemption.rule`).
 * Optional cards (bye day, roto, Redemption) appear only when the league has them on.
 */
import { ENDGAME_OPTIONS, RELEASE_OPTIONS, tiebreakLabel } from './guillotineRules'
import { FAAB_ON_CHOP_OPTIONS, type FaabOnChop } from './faabOnChop'

export type WalkthroughCard = {
  id: 'chop' | 'roto' | 'endgame' | 'players' | 'bye_day' | 'redemption' | 'ties' | 'where'
  title: string
  lines: string[]
}

/** The rules the walkthrough reads: the Chop page summary's `config`, plus its Redemption line. */
export type WalkthroughRules = {
  eliminationStartWeek: number
  eliminationEndWeek?: number | null
  teamsPerChop: number
  /** Weeks per chop period (./eliminationPeriods.ts); 2 in an MLB two-week league. */
  periodWeeks?: number | null
  /** `describeSchedule` output (the summary's `scheduleLines`). */
  scheduleLines?: readonly string[] | null
  /** 'last_team_standing' | 'final_four' | 'final_three' | 'final_two'. */
  endgame?: string | null
  /** 'roto': the chop ranks roto totals (./rotoChop.ts). */
  chopScoring?: string | null
  rotoCategories?: readonly string[] | null
  /** 'wipeout': the bottom teams lose their rosters and stay in (./wipeout.ts). */
  mode?: string | null
  rosterReleaseTiming?: string | null
  /** From this week chopped players skip waivers (./freeAgencyFromWeek.ts); null = never. */
  freeAgencyFromWeek?: number | null
  faabOnChop?: FaabOnChop | string | null
  faabOnChopPercent?: number | null
  /** The bye day is on (./byeDay.ts). */
  byeDay?: boolean | null
  tiebreakerOrder?: readonly string[] | null
  advanced?: { immunity?: string | null } | null
  /** The summary's `redemption.rule` (`describeRedemption`); null/absent when Redemption is off. */
  redemptionRule?: string | null
}

const teams = (n: number) => (n === 1 ? '1 team' : `${n} teams`)
const PERIOD_WORD: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four' }

/** The schedule lines about how many are chopped (not the FAAB, immunity or bonus lines). */
function chopLines(lines: readonly string[] | null | undefined): string[] {
  return (lines ?? []).filter((l) => /^(From week|Week \d|Once )/.test(l))
}

export function buildGuillotineWalkthrough(r: WalkthroughRules): WalkthroughCard[] {
  const cards: WalkthroughCard[] = []
  const periodWeeks = Math.max(1, r.periodWeeks ?? 1)
  const each = periodWeeks > 1 ? `each ${PERIOD_WORD[periodWeeks] ?? periodWeeks}-week period` : 'each week'
  const roto = r.chopScoring === 'roto'
  const wipeout = r.mode === 'wipeout'
  const scoreWord = roto ? 'roto total' : 'score'

  // 1. The chop itself.
  const schedule = chopLines(r.scheduleLines)
  const chop: string[] = [
    wipeout
      ? // The count is the period's own number (./wipeout.ts), not the chop's teams per period.
        `${each[0]!.toUpperCase()}${each.slice(1)}, the lowest teams by ${scoreWord} lose every player but stay in the league and rebuild from waivers: one team the first time, two the next, and so on.`
      : `${each[0]!.toUpperCase()}${each.slice(1)}, the ${r.teamsPerChop === 1 ? `team with the lowest ${scoreWord} is` : `${r.teamsPerChop} teams with the lowest ${scoreWord}s are`} chopped — out of the league for good.`,
    `The first ${wipeout ? 'wipe' : 'chop'} is week ${r.eliminationStartWeek}.${r.eliminationEndWeek != null ? ` The last is week ${r.eliminationEndWeek}.` : ''}`,
  ]
  // A schedule with double-chop, no-chop or stepped weeks is read in full (more than the one base line).
  if (schedule.length > 1 && !wipeout) chop.push(...schedule)
  if (wipeout) {
    const safe = schedule.flatMap((l) => /^Week (\d+).*no chop/i.exec(l)?.[1] ?? [])
    if (safe.length) chop.push(`Nobody is wiped in week${safe.length > 1 ? 's' : ''} ${safe.join(', ')}.`)
  }
  cards.push({ id: 'chop', title: wipeout ? 'The bottom loses its roster' : 'The lowest score is chopped', lines: chop })

  // 2. Roto chops, when on.
  if (roto) {
    const cats = (r.rotoCategories ?? []).filter(Boolean)
    cards.push({
      id: 'roto',
      title: wipeout ? 'Wipes are decided by roto' : 'Chops are decided by roto',
      lines: [
        `Each period, every team still alive is ranked category by category${cats.length ? ` (${cats.join(' · ')})` : ''}: best gets the most points, worst gets 1.`,
        wipeout
          ? 'The teams with the lowest roto totals lose their players. Fantasy points still show, but they do not decide who is wiped.'
          : 'The team with the lowest roto total is chopped. Fantasy points still show, but they do not decide the chop.',
      ],
    })
  }

  // 3. How it ends.
  const endgame = ENDGAME_OPTIONS.find((o) => o.value === r.endgame) ?? ENDGAME_OPTIONS[0]!
  if (wipeout) cards.push({ id: 'endgame', title: 'How it ends: most points', lines: ['Every team plays the whole season. The most points over the season wins.'] })
  else cards.push({ id: 'endgame', title: `How it ends: ${endgame.label}`, lines: [endgame.help] })

  // 4. What happens to chopped players.
  const release = RELEASE_OPTIONS.find((o) => o.value === r.rosterReleaseTiming) ?? RELEASE_OPTIONS[0]!
  const faab = FAAB_ON_CHOP_OPTIONS.find((o) => o.value === r.faabOnChop) ?? FAAB_ON_CHOP_OPTIONS[0]!
  const percent = r.faabOnChop && r.faabOnChop !== 'keep' && r.faabOnChopPercent != null && r.faabOnChopPercent < 100 ? r.faabOnChopPercent : null
  const faabLines = (r.scheduleLines ?? []).filter((l) => /FAAB/.test(l))
  cards.push({
    id: 'players',
    title: wipeout ? 'Wiped players go back in the pool' : 'Chopped players go back in the pool',
    lines: [
      `${wipeout ? 'A wiped' : 'A chopped'} team's players can be picked up ${release.label.charAt(0).toLowerCase()}${release.label.slice(1)}. ${release.help}`,
      ...(r.freeAgencyFromWeek != null ? [`From week ${r.freeAgencyFromWeek}, chopped players skip waivers and go straight to free agency.`] : []),
      // A wiped team keeps its place and its money; the FAAB rules are about a team that leaves.
      ...(wipeout ? ['The team keeps its FAAB.'] : [`Their FAAB: ${faab.help}${percent != null ? ` (${percent}% of it is passed on.)` : ''}`, ...faabLines]),
    ],
  })

  // 5. The bye day, when on.
  if (r.byeDay) {
    cards.push({
      id: 'bye_day',
      title: 'The day after a chop is a bye day',
      lines: [
        'The first day of the week after a chop counts for no one: nobody scores that day.',
        "Spend it bidding on the chopped team's players. Claims settle the next morning, before the next game that counts.",
      ],
    })
  }

  // 6. Redemption, when on.
  if (r.redemptionRule && !wipeout) {
    cards.push({ id: 'redemption', title: 'Redemption: a way back', lines: [r.redemptionRule] })
  }

  // 7. Immunity and ties.
  const ties = (r.tiebreakerOrder ?? []).map((s) => tiebreakLabel(s, periodWeeks))
  cards.push({
    id: 'ties',
    title: r.advanced?.immunity === 'top_scorer' && !wipeout ? 'Immunity and ties' : 'Ties on the chop line',
    lines: [
      ...(r.advanced?.immunity === 'top_scorer' && !wipeout ? ['Each week’s top scorer cannot be chopped the next week.'] : []),
      ties.length ? `If teams tie on the chop line: ${ties.map((t, i) => `${i + 1}. ${t}`).join(' ')}` : 'Ties on the chop line are settled by the commissioner.',
    ],
  })

  // 8. Where to follow it.
  cards.push({
    id: 'where',
    title: 'Follow it on the Chop page',
    lines: [
      'The Chop page shows the live chop line all week, what you need to stay above it, and the graveyard of chopped teams.',
      'Reopen this guide any time from “How this league works” on the Chop page.',
    ],
  })

  // Seven cards at most: with roto, the bye day and Redemption all on, the bye day joins the chopped-players card —
  // it IS the day those players are bid on.
  if (cards.length > MAX_WALKTHROUGH_CARDS) {
    const bye = cards.findIndex((c) => c.id === 'bye_day')
    const players = cards.find((c) => c.id === 'players')
    if (bye >= 0 && players) {
      players.lines.push(...cards[bye]!.lines)
      cards.splice(bye, 1)
    }
  }
  return cards
}

export const MAX_WALKTHROUGH_CARDS = 7

/** localStorage key: once per manager (their roster), per league, per season. */
export function walkthroughSeenKey(leagueId: string, season: number | string | null | undefined, rosterId: string | null | undefined): string {
  return `af_guilly_walkthrough_seen:${leagueId}:${season ?? 'season'}:${rosterId ?? 'viewer'}`
}
