import { leagueCall, canSwapNow } from '@/lib/core-app/leagueCall'
import { cardForSlot, type LeagueCardState } from '@/lib/core-app/leagueActions'
import { finderPlayerHref } from '@/lib/core-app/finderGuide'
import { platformLabel } from '@/lib/core-app/platformLinks'
import type { LeagueImpact, LeagueSlot, PlayerDetail } from '@/lib/core-app/playerFinder'
import { withoutHisPoints } from '@/lib/core-app/notPlaying'
import { composePlayerMoves } from '@/lib/core-app/playerMoves'
import { playerLock } from '@/lib/core-app/swapLegality'
import { rosterBadgeStatus } from '@/lib/injuries/injuryStatusDisplay'

import type { PlayerPageFacts } from './answer'
import { seasonLines, seasonName, seasonState, type SeasonLine } from './seasonLine'
import type { StandingKind } from './standing'

/**
 * "What do I do about him in my leagues?" for a signed-in visitor of `/players/<name>`. Pure.
 *
 * The answer above it already says whether he plays, against whom and when, so nothing here repeats that. Each
 * league gets one line of advice and at most one button, the leagues that need something done first.
 *
 * ⚠ THE CALL IS `leagueCall`'S; ONLY THE WORDS ARE THIS PAGE'S. The Player Finder and this page must not disagree
 * about who to start. Two things differ on purpose: his status comes from the answer on this same page, so the
 * two halves cannot contradict each other, and a man on a bye is not advised to stay in a lineup.
 *
 * 🛑 WHAT AF PRO BUYS IS LEFT OUT HERE, NOT HIDDEN LATER. A locked viewer gets what the free league table has always
 * told them (where he sits, his points, that he should be in or out), never who to start instead. `locked` is true
 * only when the plan would add something to this list, so the page never sells an empty box.
 */
export type LeagueAdvice =
  | { kind: 'takeOut'; start: string | null }
  | { kind: 'takeOutNobody' }
  | { kind: 'pickUp'; name: string }
  | { kind: 'startOther'; start: string; gain: string }
  /**
   * `over` and `gain` are null for a viewer without AF Pro: he should start, not for whom. `ifPlays`: the answer
   * above says he might not, so this cannot say "start him" flat out.
   */
  | { kind: 'startHim'; over: string | null; gain: string | null; ifPlays: boolean }
  | { kind: 'offIr' }
  | { kind: 'keepReady'; start: string }
  | { kind: 'keepAlone' }
  | { kind: 'keep' }
  | { kind: 'stayBench' }
  | { kind: 'stayIr' }
  | { kind: 'started' }
  /** An AllFantasy lineup he cannot be moved in: until next week, or the whole league is locked. */
  | { kind: 'locked'; until: 'week' | 'league' }
  | { kind: 'partnerStarted'; name: string }
  | { kind: 'bestBall' }
  | { kind: 'taxi' }
  | { kind: 'noCompare' }

export type LeaguePlace = Exclude<LeagueCardState, 'other' | 'free'>

export type YourLeagueRow = {
  leagueId: string
  leagueName: string
  /** "Sleeper", "ESPN", "AllFantasy". */
  platform: string
  place: LeaguePlace
  /** Points under this league's own scoring. Null when he is not playing: a number beside "No" reads as though he might. */
  points: string | null
  /** His club has no game today (daily lineups) or this week, which is said where his points would be. */
  idle: 'day' | 'week' | null
  advice: LeagueAdvice | null
  /** The man the advice says to start, by name, when he is himself not certain to play. Never sent without AF Pro. */
  doubt: string | null
  /** Something should be changed here now. */
  act: boolean
  link: { href: string; external: boolean; opens: 'lineup' | 'league' | 'add'; platform: string } | null
  /** Set where AllFantasy sets the lineup: the change can be made on this page. */
  swap: { rosterId: string; startId: string; benchId: string } | null
}

export type YourLeagues =
  /** `unread`: a read failed. `none`: no league of this sport. `noMatch`: we cannot find this man on any roster. */
  | { state: 'unread' | 'none' | 'noMatch'; finderHref: string | null }
  | {
      state: 'ready'
      /** Leagues of his sport the visitor plays in. */
      of: number
      rows: YourLeagueRow[]
      others: Array<{ leagueId: string; leagueName: string; owner: string | null; href: string }>
      /** Leagues whose teams we cannot read, by name. Never counted as "he is not there". */
      unread: string[]
      /** On nobody's team we could see, in at least one league. The Player Finder lists where he can be claimed. */
      maybeFree: boolean
      /** No games to set a lineup for: between seasons, or football's preseason and playoffs. */
      quiet: boolean
      locked: boolean
      finderHref: string
    }

/** Not going to play, or not expected to: the words the answer above uses for each. */
const SIDELINED: ReadonlySet<StandingKind> = new Set(['out', 'ir', 'suspended', 'doubtful', 'inactive'])
const CAN_PLAY: ReadonlySet<StandingKind> = new Set(['clear', 'probable', 'questionable'])

const ACTIONS: ReadonlySet<LeagueAdvice['kind']> = new Set(['takeOut', 'takeOutNobody', 'pickUp', 'startOther', 'startHim', 'offIr'])

const RANK: Record<LeagueAdvice['kind'], number> = {
  takeOut: 0,
  takeOutNobody: 0,
  pickUp: 0,
  startOther: 1,
  startHim: 1,
  offIr: 2,
  keepReady: 3,
  keepAlone: 3,
  noCompare: 4,
  keep: 4,
  stayBench: 5,
  stayIr: 5,
  partnerStarted: 6,
  started: 6,
  locked: 6,
  bestBall: 7,
  taxi: 7,
}

type Situation = {
  detail: PlayerDetail
  standing: StandingKind
  sidelined: boolean
  started: boolean
  nowIso: string
}

function placeOf(slot: LeagueSlot, impact: LeagueImpact | undefined): LeaguePlace {
  if (impact?.isStarting) return 'start'
  const place = cardForSlot(slot).state as LeaguePlace
  return impact && place === 'start' ? 'bench' : place
}

type Advised = { advice: LeagueAdvice | null; swap: YourLeagueRow['swap']; pickUp: YourLeagueRow['link']; doubt: string | null }
const say = (advice: LeagueAdvice | null, more: Partial<Advised> = {}): Advised => ({ advice, swap: null, pickUp: null, doubt: null, ...more })

/** One league. `pro` false gives exactly what the free league table says. */
function advise(slot: LeagueSlot, impact: LeagueImpact | undefined, place: LeaguePlace, s: Situation, pro: boolean): Advised {
  if (slot.bestBall) return say({ kind: 'bestBall' })
  if (place === 'taxi') return say({ kind: 'taxi' })
  if (s.started) return say({ kind: 'started' })
  if (impact?.locked) return say(impact.locked === 'day' ? { kind: 'started' } : { kind: 'locked', until: impact.locked })

  if (place === 'ir') {
    if (s.sidelined) return say({ kind: 'stayIr' })
    return say(CAN_PLAY.has(s.standing) ? { kind: 'offIr' } : null)
  }

  const { player, kickoffs } = s.detail
  const call = impact
    ? leagueCall({
        impact,
        player: { sleeperId: player.sleeperId ?? player.externalId, name: player.name, team: player.team },
        readinessTone: s.sidelined ? 'bad' : s.standing === 'questionable' ? 'warn' : CAN_PLAY.has(s.standing) ? 'good' : null,
        kickoffs: kickoffs ?? {},
        nowIso: s.nowIso,
      })
    : null
  const swap = pro && call && canSwapNow(call) ? { rosterId: call.swapRosterId!, startId: call.swap!.startId, benchId: call.swap!.benchId } : null

  if (place === 'start') {
    const bench = impact?.replacements.available ? impact.replacements.data : null
    // `leagueCall` never offers a man who is out, but it does offer one who is questionable. Say so beside his name.
    const next = call?.swap ? bench?.find((o) => o.playerId === call.swap!.startId) : undefined
    const doubt = next && rosterBadgeStatus(next.injuryStatus) === 'q' ? next.name : null
    if (s.sidelined) {
      if (!pro || !call || !bench) return say({ kind: 'takeOut', start: null })
      if (call.swap) return say({ kind: 'takeOut', start: call.swap.startName }, { swap, doubt })
      const add = pickUpFor(slot.leagueId, s)
      return add ? say({ kind: 'pickUp', name: add.name }, { pickUp: add.link }) : say({ kind: 'takeOutNobody' })
    }
    if (!pro || !call) return say(null)
    // Without a number for him, "nobody projects higher" is not something we know.
    if (!bench || !impact?.afPoints.available) return say({ kind: 'noCompare' })
    if (call.kind === 'sit' && call.swap) {
      return say({ kind: 'startOther', start: call.swap.startName, gain: (next?.delta ?? 0).toFixed(1) }, { swap, doubt })
    }
    if (call.tone === 'warn') return call.swap ? say({ kind: 'keepReady', start: call.swap.startName }, { doubt }) : say({ kind: 'keepAlone' })
    return say({ kind: 'keep' })
  }

  if (s.sidelined) return say({ kind: 'stayBench' })
  const over = impact?.startOver
  if (!impact || !over) return say(pro && impact && !impact.afPoints.available ? { kind: 'noCompare' } : null)
  if (over.delta <= 0) return say({ kind: 'stayBench' })
  if (call?.kind === 'locked') return say(pro ? { kind: 'partnerStarted', name: over.name } : null)
  return say({ kind: 'startHim', over: pro ? over.name : null, gain: pro ? over.delta.toFixed(1) : null, ifPlays: s.standing === 'questionable' }, { swap })
}

/** The free agent to add when nobody on the bench can come in: the same pickup the Player Finder recommends. */
function pickUpFor(leagueId: string, s: Situation): { name: string; link: NonNullable<YourLeagueRow['link']> } | null {
  const { recommendedMoves, player, kickoffs } = s.detail
  const rows = recommendedMoves.available ? recommendedMoves.data.filter((r) => r.leagueId === leagueId) : []
  const move = composePlayerMoves({ playerName: player.name, injuryStatus: null, impact: [], freeAgents: rows, kickoffs: kickoffs ?? {}, nowIso: s.nowIso, playerTeam: player.team }).find(
    (m) => !m.locked && m.link && m.parts?.kind === 'claim',
  )
  if (!move?.link || move.parts?.kind !== 'claim') return null
  // An address we have not checked lands on the league's page, and the button has to say so.
  const opens = /^(players|waivers)$/i.test(move.link.screen) ? 'add' : 'league'
  return { name: move.parts.name, link: { href: move.link.href, external: move.link.external, opens, platform: move.link.platformLabel } }
}

/** The screen where this league's lineup is changed; its page when that is all we can open. */
function lineupOf(slot: LeagueSlot): YourLeagueRow['link'] {
  const { primary } = cardForSlot(slot)
  if (!primary) return null
  return { href: primary.href, external: primary.external, opens: primary.kind === 'open_league' ? 'league' : 'lineup', platform: primary.platformLabel }
}

export function buildYourLeagues(args: {
  /** Null when the read failed, which is not the same as "he is on none of your teams". */
  detail: PlayerDetail | null
  facts: Pick<PlayerPageFacts, 'sport' | 'team' | 'standing' | 'schedule'>
  leagueCount: number
  /** The visitor's plan does not include player depth. */
  locked: boolean
  nowIso: string
}): YourLeagues {
  const { facts, leagueCount, nowIso } = args
  if (!args.detail) return { state: 'unread', finderHref: null }
  if (leagueCount === 0) return { state: 'none', finderHref: null }
  const { player } = args.detail
  const finderHref = finderPlayerHref({ sport: player.sport, externalId: player.externalId, source: player.source, sleeperId: player.sleeperId, name: player.name })
  if (!args.detail.leagues.available) return { state: 'noMatch', finderHref }

  const { schedule, sport } = facts
  const football = sport === 'NFL'
  // Football with no numbered week is preseason or the playoffs: the newest projections are for a week that is over.
  const quiet = seasonState(sport, new Date(nowIso)) === 'offseason' || (football && schedule.week === null && schedule.state !== 'unknown')
  // Football only: a basketball club with no game tonight still plays this week, and many leagues set lineups by the week.
  const idle = !facts.team || (football && (schedule.state === 'bye' || schedule.state === 'none'))
  const sidelined = SIDELINED.has(facts.standing.kind) || idle
  const detail = sidelined ? withoutHisPoints(args.detail) : args.detail
  const situation: Situation = {
    detail,
    standing: facts.standing.kind,
    sidelined,
    started: schedule.state === 'live' || (football && schedule.state === 'done') || playerLock(player.team, detail.kickoffs ?? {}, nowIso).locked,
    nowIso,
  }

  const impacts = new Map((detail.impact.available ? detail.impact.data : []).map((i) => [i.leagueId, i]))
  let locked = false
  const slots = args.detail.leagues.data
  const rows = slots
    .filter((slot) => slot.isYours)
    .map((slot): YourLeagueRow => {
      const impact = impacts.get(slot.leagueId)
      const place = placeOf(slot, impact)
      const full = quiet ? say(null) : advise(slot, impact, place, situation, true)
      const shown = args.locked && !quiet ? advise(slot, impact, place, situation, false) : full
      if (JSON.stringify(full.advice) !== JSON.stringify(shown.advice)) locked = true
      const { advice, swap, pickUp, doubt } = shown
      const act = advice !== null && ACTIONS.has(advice.kind)
      const waiting = advice?.kind === 'keepReady' || advice?.kind === 'keepAlone'
      const lineup = act || waiting ? lineupOf(slot) : null
      const noGame = !quiet && !situation.sidelined && !situation.started ? impact?.idle ?? null : null
      return {
        leagueId: slot.leagueId,
        leagueName: slot.leagueName,
        platform: platformLabel(slot.platform),
        place,
        points: !quiet && !situation.sidelined && !situation.started && !noGame && impact?.afPoints.available ? impact.afPoints.data.points.toFixed(1) : null,
        idle: noGame,
        advice,
        doubt,
        act,
        // Nothing to do yet: worth a button only if it opens the lineup itself.
        link: pickUp ?? (waiting && lineup?.opens !== 'lineup' ? null : lineup),
        swap,
      }
    })
    .sort((a, b) => (a.advice ? RANK[a.advice.kind] : 4) - (b.advice ? RANK[b.advice.kind] : 4) || a.leagueName.localeCompare(b.leagueName))

  const others = slots
    .filter((slot) => !slot.isYours)
    .map((slot) => {
      const card = cardForSlot(slot)
      return { leagueId: slot.leagueId, leagueName: slot.leagueName, owner: card.owner, href: card.primary?.href ?? `/core/trades?league=${encodeURIComponent(slot.leagueId)}` }
    })
    .sort((a, b) => a.leagueName.localeCompare(b.leagueName))

  const unread = detail.rosterCoverage.unmatched.map((u) => u.leagueName)
  return {
    state: 'ready',
    of: leagueCount,
    rows,
    others,
    unread,
    maybeFree: rows.length + others.length + unread.length < leagueCount,
    quiet,
    locked,
    finderHref,
  }
}

/** The numbers most visitors do not need, kept behind one fold. */
export type MoreNumbers = {
  rank: { rank: number; outOf: number } | null
  /** AllFantasy's own number (AF Pro). Withheld by the loader for everyone else. */
  projection: string | null
  /** Share of his team's plays he was on the field for. */
  plays: number | null
  age: number | null
  seasons: Array<{ name: string; lines: SeasonLine[] }>
}

const PAST_SEASONS = 3

export function buildMoreNumbers(detail: PlayerDetail, facts: Pick<PlayerPageFacts, 'sport' | 'position' | 'standing' | 'schedule'>, shownSeason: string | null): MoreNumbers | null {
  // This week's rank and projection are about a game he can still play in, as in the answer above.
  const stillToPlay = facts.schedule.state === 'upcoming' && !SIDELINED.has(facts.standing.kind)
  const more: MoreNumbers = {
    rank: stillToPlay && detail.positionRank.available ? { rank: detail.positionRank.data.rank, outOf: detail.positionRank.data.outOf } : null,
    projection: stillToPlay && detail.afProjection?.available ? detail.afProjection.data.points.toFixed(1) : null,
    plays: detail.snapShare.available ? Math.round(detail.snapShare.data.share * 100) : null,
    age: detail.bio.age,
    seasons: (detail.seasonStats.available ? detail.seasonStats.data : [])
      .filter((s) => s.season !== shownSeason)
      .sort((a, b) => Number(b.season) - Number(a.season))
      .map((s) => ({ name: seasonName(facts.sport, s.season), lines: seasonLines(facts.sport, facts.position, s.stats) }))
      .filter((s) => s.lines.length > 0)
      .slice(0, PAST_SEASONS),
  }
  const empty = !more.rank && !more.projection && more.plays === null && more.age === null && more.seasons.length === 0
  return empty ? null : more
}
