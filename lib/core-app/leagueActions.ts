import type { LeagueSlot } from './playerFinder'
import type { FreeAgentBidRow } from './freeAgentBids'
import { handoffFor, lineupFixLink, tradeLink, verifiedHandoff, type LinkLeague, type PlatformLink } from './platformLinks'
import type { LeagueAdvice, YourLeagueRow } from '@/lib/player-page/yourLeagues'

/**
 * One-tap actions per league (Guap, 2026-10-08): for the open player, in every league where he is
 * yours, someone else's, or free — the move to make there and the button that goes straight to the
 * platform screen that makes it. Start / Bench / Trade / Add.
 *
 * Every destination comes from platformLinks.ts, which is the ONE place provider URLs are built:
 *   - a lineup move uses `lineupFixLink` (the platform's VERIFIED lineup screen, or a native league's
 *     in-app team tab). Where the format is not verified the action falls back to that league's
 *     verified page, and SAYS "Open league" — never "Start him" over a page that cannot start anyone.
 *   - a trade starts on AllFantasy's own trade screen for that league (it grades the offer); the
 *     platform's trade screen, when verified, is the second button.
 *   - an add is the free-agent row's own claim link (freeAgentBids.ts → `waiverClaimLink`).
 *
 * 🛑 THE SLOT SAYS WHERE THE BUTTON GOES, NEVER WHAT IT SAYS. Until 2026-12-30 the word came from the slot alone,
 * so every bench player got a filled "Start him" (one on injured reserve too) and every healthy starter got "Bench
 * him". `cardForSlot` now offers only "Set lineup"; Start, Bench and "off IR" come from the league's advice
 * (leagueCardAdvice.ts), which is the same advice `/players/<name>` and "Your call, league by league" give.
 *
 * ⚠ AllFantasy is read-only. None of these change anything here; they open where the change is made.
 *
 * Pure, client-safe. The words are built at render (leagueActionsCopy.ts) from `kind` + `platform`.
 */

type LeagueActionKind = 'start' | 'bench' | 'activate' | 'lineup' | 'open_league' | 'trade_away' | 'trade_for' | 'propose' | 'add' | 'league_home'

export type LeagueAction = {
  kind: LeagueActionKind
  href: string
  external: boolean
  /** "Sleeper", "ESPN", "AllFantasy" — the screen the tap lands in. */
  platformLabel: string
  /** The man the button is about, when that is not the open player: the pickup who takes his place. */
  who?: string
}

export type LeagueCardState = 'start' | 'bench' | 'ir' | 'taxi' | 'other' | 'free'

export type LeagueActionCard = {
  leagueId: string
  leagueName: string
  platform: string | null
  state: LeagueCardState
  /** The other manager, on an `other` card. */
  owner: string | null
  bestBall: boolean
  /** The tap the card leads with; null when there is nothing to do there (best ball, no link). */
  primary: LeagueAction | null
  /** Everything else, for the sheet. */
  more: LeagueAction[]
  /** One line under his slot: what to do here, or that nothing needs doing. Null when we cannot say. */
  say?: LeagueAdvice | { kind: 'ruledOut' } | { kind: 'doubtful' } | null
  /** No game today, or this week, in this league's lineup period: said where his points would be. */
  idle?: 'day' | 'week' | null
  /** The man the advice says to start, when he may not play either. */
  doubt?: string | null
  /** Draw the button filled. In your own leagues that is a promise: only a change we recommend gets it. */
  filled?: boolean
}

/** What a league's card takes from the shared advice (leagueCardAdvice.ts). */
export type LeagueCardAdvice = Pick<YourLeagueRow, 'place' | 'advice' | 'act' | 'doubt' | 'link' | 'idle'>

/** The open player is not expected to play, and the word for it. */
export type NotExpected = 'ruledOut' | 'doubtful' | null

function action(kind: LeagueActionKind, link: PlatformLink): LeagueAction {
  return { kind, href: link.href, external: link.external, platformLabel: link.platformLabel }
}

function linkLeague(slot: LeagueSlot, partner?: string | null): LinkLeague {
  return {
    id: slot.leagueId,
    platform: slot.platform,
    sport: slot.sport,
    platformLeagueId: slot.platformLeagueId,
    season: slot.season,
    name: slot.leagueName,
    teamId: slot.teamExternalId,
    partnerTeamId: partner ?? null,
  }
}

function stateOf(slot: LeagueSlot): LeagueCardState {
  if (!slot.isYours) return 'other'
  if (slot.slot === 'STARTER') return 'start'
  if (slot.slot === 'IR SLOT') return 'ir'
  if (slot.slot === 'TAXI') return 'taxi'
  return 'bench'
}

/** In-app league home — always there, the last button in every sheet. */
function leagueHome(leagueId: string): LeagueAction {
  return { kind: 'league_home', href: `/core?league=${encodeURIComponent(leagueId)}`, external: false, platformLabel: 'AllFantasy' }
}

/** A league where he is on a roster — yours or someone else's. Your own leagues get "Set lineup" and no verdict. */
export function cardForSlot(slot: LeagueSlot): LeagueActionCard {
  const state = stateOf(slot)
  const bestBall = slot.bestBall === true
  const base = { leagueId: slot.leagueId, leagueName: slot.leagueName, platform: slot.platform, state, bestBall }

  if (state === 'other') {
    const trades = tradeLink(linkLeague(slot, slot.owner?.externalId ?? null))
    const more: LeagueAction[] = []
    // The platform's own trade screen, only when it lands there (verified) — else AllFantasy's is the one place.
    const there = verifiedHandoff(linkLeague(slot, slot.owner?.externalId ?? null), 'trade')
    if (there) more.push(action('propose', there))
    more.push(leagueHome(slot.leagueId))
    return { ...base, owner: slot.owner?.ownerName ? `@${slot.owner.ownerName}` : (slot.owner?.teamName ?? null), primary: action('trade_for', trades.here), more, filled: true }
  }

  const more: LeagueAction[] = [action('trade_away', tradeLink(linkLeague(slot)).here)]
  let primary: LeagueAction | null = null
  if (!bestBall) {
    const fix = lineupFixLink(linkLeague(slot))
    if (fix) {
      primary = action('lineup', fix)
    } else {
      // No verified lineup screen: the league's verified page, named as what it is.
      const page = handoffFor(linkLeague(slot), 'league')
      if (page) primary = action('open_league', page)
    }
  }
  more.push(leagueHome(slot.leagueId))
  return { ...base, owner: null, primary, more }
}

/** The word on the button for each piece of advice that asks for a change. Everything else keeps "Set lineup". */
const VERB: Partial<Record<LeagueAdvice['kind'], LeagueActionKind>> = {
  takeOut: 'bench',
  takeOutNobody: 'bench',
  pickUp: 'bench',
  startOther: 'bench',
  startHim: 'start',
  offIr: 'activate',
}

/** One of your leagues, once its advice is known. Without advice the card stays neutral. */
function withAdvice(card: LeagueActionCard, row: LeagueCardAdvice | undefined): LeagueActionCard {
  // Best ball has its own line and no lineup to set.
  if (card.state === 'other' || card.bestBall || !row) return card
  // The advice was worked out for `place`, so the card names the same one.
  const said = { ...card, state: row.place, say: row.advice, doubt: row.doubt, filled: row.act, idle: row.idle }
  // His game is on, or he is locked: no lineup button can work.
  if (row.advice?.kind === 'started' || row.advice?.kind === 'locked') return { ...said, primary: null, filled: false }
  // Nobody on the bench can come in: the button makes the pickup the line above it names.
  if (row.advice?.kind === 'pickUp' && row.link?.opens === 'add') {
    const add: LeagueAction = { kind: 'add', who: row.advice.name, href: row.link.href, external: row.link.external, platformLabel: row.link.platform }
    return { ...said, primary: add, more: card.primary ? [card.primary, ...card.more] : card.more }
  }
  const verb = row.act && row.advice ? VERB[row.advice.kind] : undefined
  // A league whose lineup screen we cannot open keeps "Open league": the page there cannot start anyone.
  if (!verb || card.primary?.kind !== 'lineup') return said
  // A bench button's sheet still offers the lineup under its plain name, for a slot change instead.
  return { ...said, primary: { ...card.primary, kind: verb }, more: verb === 'bench' ? [card.primary, ...card.more] : card.more }
}

/** One of your leagues with its advice: the phone's card, and the same league's row in the laptop table. */
export function cardForYours(slot: LeagueSlot, advice: LeagueCardAdvice | undefined): LeagueActionCard {
  return withAdvice(cardForSlot(slot), advice)
}

/** Advice that leaves the lineup as it is. */
const SETTLED: ReadonlySet<string> = new Set<LeagueAdvice['kind']>(['keep', 'stayBench', 'stayIr', 'started', 'locked', 'partnerStarted', 'taxi'])

/**
 * What a league of yours asks of you. `change`: do something now. `check`: he may not play, look again before his
 * game. `settled`: nothing to do. `unknown`: we have no answer, which is not the same as nothing to do.
 */
export function needOf(card: LeagueActionCard): 'change' | 'check' | 'settled' | 'unknown' {
  // Best ball has no lineup to set.
  if (card.bestBall) return 'settled'
  if (card.filled) return 'change'
  const kind = card.say?.kind
  if (kind === 'keepReady' || kind === 'keepAlone') return 'check'
  return kind && SETTLED.has(kind) ? 'settled' : 'unknown'
}

/** A league where nobody has him — the claim. Adding a man who is not expected to play is possible, not advised. */
export function cardForFree(row: FreeAgentBidRow, notExpected: NotExpected = null): LeagueActionCard {
  return {
    leagueId: row.leagueId,
    leagueName: row.leagueName,
    platform: row.platform,
    state: 'free',
    owner: null,
    bestBall: false,
    primary: row.claim ? action('add', row.claim) : null,
    more: [leagueHome(row.leagueId)],
    say: notExpected ? { kind: notExpected } : null,
    filled: !notExpected,
  }
}

const ORDER: Record<LeagueCardState, number> = { start: 0, bench: 1, ir: 2, taxi: 3, free: 4, other: 5 }
/** The cards are a row you swipe, so a league of yours that needs a change comes before every settled one. */
const rank = (c: LeagueActionCard): number => (c.filled && c.state !== 'free' && c.state !== 'other' ? -1 : ORDER[c.state])

/**
 * Every card for the open player: yours first (the ones that need a change leading), then where he is free,
 * then other managers'. `slots` come already filtered and folded by the screen (OTHERS_FOLD_AFTER), so the
 * cards and the table show the same leagues.
 */
export function buildLeagueCards(
  slots: readonly LeagueSlot[],
  free: readonly FreeAgentBidRow[],
  known: { advice: ReadonlyMap<string, LeagueCardAdvice>; notExpected: NotExpected },
): LeagueActionCard[] {
  const held = new Set(slots.map((s) => s.leagueId))
  return [
    ...slots.map((s) => cardForYours(s, known.advice.get(s.leagueId))),
    ...free.filter((f) => !held.has(f.leagueId)).map((f) => cardForFree(f, known.notExpected)),
  ].sort((a, b) => rank(a) - rank(b) || ORDER[a.state] - ORDER[b.state])
}

