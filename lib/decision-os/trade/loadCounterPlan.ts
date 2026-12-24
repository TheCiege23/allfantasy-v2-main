import 'server-only'

import { isRosterAbsence, isRuledOut } from '@/lib/core-app/injuryStatus'
import { resolveCurrentInjuryDesignations } from '@/lib/injuries/currentInjuryDesignations'
import { scheduleUsesFaab } from '@/lib/waivers/dailyWaiverSchedule'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { buildCounterPlan, type UnpricedCounterAsset } from './buildCounterPlan'
import type { CounterAsset } from './counterPlan'
import { createLeagueTradeGrader, gradeDeal } from './leagueTradeGrader'
import type { TradeCounterAsset, TradeCounterPlan } from './tradeAdvice'
import { gradePlayerFromRoster } from './tradeGradeInputs'
import { playerIdSpaceFor } from './tradePlayers'
import { loadTradablePicks } from './tradablePicks'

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
  /** Every id the saved pick inventory may know the other team by. */
  partnerAliases: string[]
  /** The offer as received, from the reader's side, with the roster ids its players matched, in order. */
  give: TradeAssetInput[]
  get: TradeAssetInput[]
  giveIds: string[]
  getIds: string[]
  /** Players each team could still move: active, named, not college rights. */
  mine: MovablePlayer[]
  theirs: MovablePlayer[]
  /** Team names by any id a pick's first owner may be stored under. */
  teamNames: ReadonlyMap<string, string>
  theirFaab: number | null
  allowed: (deal: { give: TradeAssetInput[]; get: TradeAssetInput[]; sends: string[]; receives: string[] }) => Promise<{ drops: number } | false>
}): Promise<TradeCounterPlan> {
  const { league } = args
  const head = { partner: args.partner, partnerRosterId: args.partnerRosterId }
  const grader = await createLeagueTradeGrader({ leagueId: league.id, userId: args.userId }).catch(() => null)
  if (!grader) return { ...head, note: { kind: 'ungraded', reason: 'This league’s values could not be loaded just now.' }, counters: [] }

  const inOffer = new Set([...args.giveIds, ...args.getIds])
  const everyone = [...args.mine, ...args.theirs]
  const [picks, injuries] = await Promise.all([
    loadTradablePicks({ leagueId: league.id, season: league.season, status: league.status, ownerIds: args.partnerAliases, take: 24 }),
    resolveCurrentInjuryDesignations({ sport: league.sport, players: everyone.map((p) => ({ key: p.id, name: p.name, position: p.position })) })
      .catch(() => new Map<string, { status: string }>()),
  ])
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
      return { key: `pick:${asset.year}:${asset.round}:${asset.originalRosterId ?? '?'}`, kind: 'pick', position: null,
        name: asset.label?.trim() || pickName(asset.year, asset.round), input: asset }
    })
  }
  const give = offered(args.give, args.giveIds)
  const get = offered(args.get, args.getIds)

  // A pick in the offer whose first owner is not recorded could be any of that round's: ask for none of them.
  const vague = new Set([...args.give, ...args.get].flatMap((asset) => asset.kind === 'pick' && !asset.originalRosterId ? [`${asset.year}:${asset.round}`] : []))
  const inventory = new Map<string, string>()
  const theirPicks = picks.filter((pick) => !vague.has(`${pick.season}:${pick.round}`)).map((pick): UnpricedCounterAsset => {
    const key = `pick:${pick.season}:${pick.round}:${pick.originalRosterId}`
    inventory.set(key, pick.id)
    const from = args.partnerAliases.includes(pick.originalRosterId) ? null : args.teamNames.get(pick.originalRosterId) ?? 'another team'
    return { key, kind: 'pick', position: null, name: pickName(pick.season, pick.round, from),
      input: { kind: 'pick', year: pick.season, round: pick.round, originalRosterId: pick.originalRosterId } }
  })

  /*
   * 🛑 A SAVED FAAB BALANCE IS NOT PROOF OF A FAAB LEAGUE. Every league row carries a $100 budget whatever its waivers
   * are (measured 2026-12-23), so the league's own waiver type decides.
   */
  const faabLeague = scheduleUsesFaab(null, league.waiverType) && FAAB_TRADING_PLATFORMS.has(league.platform)

  const plan = await buildCounterPlan({
    give, get, mine: movable(args.mine), theirs: movable(args.theirs), theirPicks,
    theirFaab: faabLeague ? args.theirFaab : null,
    grade: (giveAssets, getAssets, forBoth) => gradeDeal(grader, {
      give: { assets: giveAssets, unpriceable: [] }, get: { assets: getAssets, unpriceable: [] },
      viewerSide: forBoth, ...(forBoth ? { partner: args.partnerRosterId } : {}),
    }),
    allowed: (giveAssets, getAssets) => {
      const ids = (assets: CounterAsset[]) => assets.flatMap((asset) => asset.kind === 'player' ? [playerIdOf(asset)] : [])
      return args.allowed({ give: giveAssets.map((asset) => asset.input), get: getAssets.map((asset) => asset.input),
        sends: ids(giveAssets), receives: ids(getAssets) })
    },
  })

  const shown = (asset: CounterAsset): TradeCounterAsset => asset.input.kind === 'player'
    ? { kind: 'player', id: playerIdOf(asset), name: asset.name }
    : asset.input.kind === 'faab' ? { kind: 'faab', name: asset.name, amount: asset.input.amount }
      : { kind: 'pick', id: inventory.get(asset.key) ?? null, name: asset.name, season: asset.input.year, round: asset.input.round,
        originalRosterId: asset.input.originalRosterId ?? null }
  return { ...head, note: plan.note, counters: plan.counters.map((counter) => ({
    move: counter.move, added: counter.added?.name ?? null, removed: counter.removed?.name ?? null,
    letter: counter.letter, partnerLetter: counter.partnerLetter, leagueValuePct: counter.leagueValuePct,
    ...(counter.drops ? { drops: counter.drops } : {}),
    give: counter.give.map(shown), get: counter.get.map(shown),
  })) }
}
