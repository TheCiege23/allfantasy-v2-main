import 'server-only'

import { isRosterAbsence, isRuledOut } from '@/lib/core-app/injuryStatus'
import { resolveCurrentInjuryDesignations } from '@/lib/injuries/currentInjuryDesignations'
import { scheduleUsesFaab } from '@/lib/waivers/dailyWaiverSchedule'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { buildCounterPlan, type CounterGrade, type CounterPlanResult, type UnpricedCounterAsset } from './buildCounterPlan'
import { fromOtherChair, toYourChair, wrongToAccept, type CounterAsset } from './counterPlan'
import { createLeagueTradeGrader, gradeDeal } from './leagueTradeGrader'
import type { TradeCounterAsset, TradeCounterPlan } from './tradeAdvice'
import { gradePlayerFromRoster } from './tradeGradeInputs'
import { playerIdSpaceFor } from './tradePlayers'
import type { TradablePick } from './tradablePicks'

type MovablePlayer = { id: string; name: string; position: string | null; projectedPoints?: number | null }

const playerKey = (id: string) => `player:${id}`
const playerIdOf = (asset: Pick<CounterAsset, 'key'>) => asset.key.slice('player:'.length)
const pickName = (season: number, round: number, from?: string | null) => `${season} round ${round} pick${from ? ` (from ${from})` : ''}`

/** Imported platforms where one manager can send another FAAB. A native league's own setting is checked by its rules. */
const FAAB_TRADING_PLATFORMS = new Set(['sleeper', 'manual', 'allfantasy', 'af', 'native'])

/**
 * The counters for one received offer in one league: what could move, priced and graded by the league's own grader.
 * `loadTradeAdvice` supplies the rosters it has already verified; the picks, injuries and prices are read here.
 */
export async function loadCounterPlan(args: {
  league: { id: string; sport: string; platform: string; season: number; status: string | null; waiverType: string | null }
  userId: string
  partner: string
  partnerRosterId: string
  /** The offer as received, from the reader's side, with the roster ids its players matched, in order. */
  give: TradeAssetInput[]
  get: TradeAssetInput[]
  giveIds: string[]
  getIds: string[]
  /** Players each team could still move: active, named, not college rights. */
  mine: MovablePlayer[]
  theirs: MovablePlayer[]
  /** Picks the other team can still trade (`loadTradablePicks`). */
  theirPicks: TradablePick[]
  theirFaab: number | null
  /** League rules, roster room and cap for one deal, from the reader's side. `helped` may need to drop a player; the other team never. */
  allowed: (deal: { give: TradeAssetInput[]; get: TradeAssetInput[]; sends: string[]; receives: string[]; helped: 'you' | 'them' }) => Promise<{ drops: number } | false>
  /**
   * For a deal the reader is BUILDING, not one they received: when it suits them and the other team would be wrong to
   * accept it, plan what they could add so it is a yes. Needs what the reader can add besides players.
   */
  bothWays?: { yourPicks: TradablePick[]; yourFaab: number | null }
  /** Grade as this roster, not the user's own claimed team. No goal anyone saved is applied. */
  asTeam?: string
  /** Extra value this team wants (`draftCounters`). */
  margin?: number
}): Promise<TradeCounterPlan> {
  const { league } = args
  const head = { partner: args.partner, partnerRosterId: args.partnerRosterId, ...(args.bothWays ? { helps: 'you' as const } : {}) }
  const grader = await createLeagueTradeGrader({ leagueId: league.id, userId: args.asTeam ? null : args.userId }).catch(() => null)
  if (!grader) return { ...head, note: { kind: 'ungraded', reason: 'This league’s values could not be loaded just now.' }, counters: [] }

  const inOffer = new Set([...args.giveIds, ...args.getIds])
  const everyone = [...args.mine, ...args.theirs]
  const injuries = await resolveCurrentInjuryDesignations({ sport: league.sport, players: everyone.map((p) => ({ key: p.id, name: p.name, position: p.position })) })
    .catch(() => new Map<string, { status: string }>())
  const out = (id: string) => {
    const status = injuries.get(id)?.status
    return status != null && (isRosterAbsence(status) || isRuledOut(status) || /doubtful/i.test(status))
  }

  const space = playerIdSpaceFor({ platform: league.platform, sport: league.sport })
  const points = new Map(everyone.map((p) => [p.id, p.projectedPoints ?? null]))
  const movable = (players: MovablePlayer[]): UnpricedCounterAsset[] => players.filter((p) => !inOffer.has(p.id) && !out(p.id))
    .map((p) => ({ key: playerKey(p.id), kind: 'player', name: p.name, position: p.position, projectedPoints: p.projectedPoints ?? null,
      input: gradePlayerFromRoster({ id: p.id, name: p.name, position: p.position, space }) }))

  const offered = (assets: TradeAssetInput[], ids: string[]): UnpricedCounterAsset[] => {
    let next = 0
    return assets.map((asset): UnpricedCounterAsset => {
      if (asset.kind === 'player') {
        const id = ids[next++]!
        const known = everyone.find((p) => p.id === id)
        return { key: playerKey(id), kind: 'player', name: asset.name ?? known?.name ?? 'Player', position: known?.position ?? null,
          projectedPoints: points.get(id) ?? null, input: asset }
      }
      if (asset.kind === 'faab') return { key: 'faab', kind: 'faab', name: `$${asset.amount} FAAB`, position: null, input: asset }
      // This season's own draft pick carries an id and no year: two from one round are still two picks.
      return { key: asset.redraftPickId ? `pick:${asset.redraftPickId}` : `pick:${asset.year}:${asset.round}:${asset.originalRosterId ?? '?'}`,
        kind: 'pick', position: null, name: asset.label?.trim() || pickName(asset.year || league.season, asset.round), input: asset }
    })
  }
  const give = offered(args.give, args.giveIds)
  const get = offered(args.get, args.getIds)

  // A pick in the offer whose first owner is not recorded could be any of that round's: ask for none of them.
  const vague = new Set([...args.give, ...args.get].flatMap((asset) => asset.kind === 'pick' && !asset.originalRosterId ? [`${asset.year}:${asset.round}`] : []))
  const pickKey = (pick: TradablePick) => `pick:${pick.season}:${pick.round}:${pick.originalRosterId}`
  // Both teams' picks, so one already in the offer keeps its id too.
  const inventory = new Map([...args.theirPicks, ...(args.bothWays?.yourPicks ?? [])].map((pick) => [pickKey(pick), pick.id]))
  const movablePicks = (owned: TradablePick[]) => owned.filter((pick) => !vague.has(`${pick.season}:${pick.round}`)).map((pick): UnpricedCounterAsset => ({
    key: pickKey(pick), kind: 'pick', position: null, name: pickName(pick.season, pick.round, pick.fromTeam),
    input: { kind: 'pick', year: pick.season, round: pick.round, originalRosterId: pick.originalRosterId, ...(pick.native ? { draftSide: 'canton' as const } : {}) },
  }))

  /*
   * 🛑 A SAVED FAAB BALANCE IS NOT PROOF OF A FAAB LEAGUE. Every league row carries a $100 budget whatever its waivers
   * are (measured 2026-12-23), so the league's own waiver type decides.
   */
  const faabLeague = scheduleUsesFaab(null, league.waiverType) && FAAB_TRADING_PLATFORMS.has(league.platform)

  const grade: CounterGrade = (giveAssets, getAssets, forBoth) => gradeDeal(grader, {
    give: { assets: giveAssets, unpriceable: [] }, get: { assets: getAssets, unpriceable: [] },
    viewerSide: forBoth && !args.asTeam,
    ...(forBoth ? { partner: args.partnerRosterId, ...(args.asTeam ? { ownTeam: args.asTeam } : {}) } : {}),
  })
  const allowed = (giveAssets: CounterAsset[], getAssets: CounterAsset[], helped: 'you' | 'them') => {
    const ids = (assets: CounterAsset[]) => assets.flatMap((asset) => asset.kind === 'player' ? [playerIdOf(asset)] : [])
    return args.allowed({ give: giveAssets.map((asset) => asset.input), get: getAssets.map((asset) => asset.input),
      sends: ids(giveAssets), receives: ids(getAssets), helped })
  }

  const offer = args.bothWays ? await grade(args.give, args.get, true).catch(() => null) : null
  const theirsToFix = offer != null && wrongToAccept(fromOtherChair(offer))
  const helpThem = args.bothWays != null && offer != null && theirsToFix && !wrongToAccept(offer)

  let plan: CounterPlanResult
  if (helpThem) {
    // The same planner, run from the other team's chair: what they could ask for is what the reader could add.
    const found = await buildCounterPlan({
      offer: fromOtherChair(offer),
      give: get, get: give, mine: movable(args.theirs), theirs: movable(args.mine), theirPicks: movablePicks(args.bothWays!.yourPicks),
      theirFaab: faabLeague ? args.bothWays!.yourFaab : null,
      grade: async (theirGive, theirGet, forBoth) => fromOtherChair(await grade(theirGet, theirGive, forBoth)),
      allowed: (theirGive, theirGet) => allowed(theirGet, theirGive, 'them'),
    })
    plan = { ...found, counters: found.counters.map(toYourChair) }
  } else {
    plan = await buildCounterPlan({
      offer, give, get, mine: movable(args.mine), theirs: movable(args.theirs), theirPicks: movablePicks(args.theirPicks),
      theirFaab: faabLeague ? args.theirFaab : null, margin: args.margin,
      grade,
      allowed: (giveAssets, getAssets) => allowed(giveAssets, getAssets, 'you'),
    })
    // Nothing to ask for and nothing the other team would be wrong to accept: the deal stands as it is.
    if (offer?.graded && !theirsToFix && !wrongToAccept(offer) && !plan.counters.length) plan = { ...plan, note: { kind: 'fair' } }
  }

  const shown = (asset: CounterAsset): TradeCounterAsset => asset.input.kind === 'player'
    ? { kind: 'player', id: playerIdOf(asset), name: asset.name }
    : asset.input.kind === 'faab' ? { kind: 'faab', name: asset.name, amount: asset.input.amount }
      : { kind: 'pick', id: inventory.get(asset.key) ?? asset.input.redraftPickId ?? null, name: asset.name, season: asset.input.year || league.season, round: asset.input.round,
        originalRosterId: asset.input.originalRosterId ?? null }
  return { ...head, ...(helpThem ? { helps: 'them' as const } : {}), note: plan.note, counters: plan.counters.map((counter) => ({
    move: counter.move, added: counter.added?.name ?? null, removed: counter.removed?.name ?? null,
    letter: counter.letter, partnerLetter: counter.partnerLetter, leagueValuePct: counter.leagueValuePct,
    ...(counter.drops ? { drops: counter.drops } : {}),
    give: counter.give.map(shown), get: counter.get.map(shown),
  })) }
}
