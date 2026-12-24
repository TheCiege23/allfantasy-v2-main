import 'server-only'

import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { validateTradeCap } from '@/lib/salary-cap/SalaryCapTradeValidator'
import type { TradeCapImpact } from '@/lib/salary-cap/types'
import { resolveViewerLeagueRoster, rosterInLeague } from '@/lib/trade-intel/viewerLeagueRoster'
import { findRosterForTeam } from '@/lib/leagues/rosterForTeam'
import type { TradeAssetInput } from './types'

export type ProposalCapResult =
  | { status: 'not_applicable' }
  /** `noContracts`: the league has cap rules but not one saved contract (Sleeper shares none), so nothing can be checked. */
  | { status: 'unavailable'; reason: string; noContracts?: true }
  | { status: 'evaluated'; legal: boolean; impact: TradeCapImpact;
      contracts: Array<{ side: 'give' | 'get'; name: string; salary: number; expires: number;
        marketSalary?: number; marketYear?: number }> }

type CapEvaluator = (give: TradeAssetInput[], get: TradeAssetInput[]) => Promise<ProposalCapResult>
const unavailable = (reason: string): ProposalCapResult => ({ status: 'unavailable', reason })

/** Called after league membership validation. Resolve team identities once for the proposal and counters.
 * Contract IDs/salaries come exclusively from stored, owned contracts, never from the browser. */
export async function prepareProposalCap(args: {
  leagueId: string; userId: string; opponentTeamExternalId?: string | null; requiresCap?: boolean;
  viewerRosterId?: string | null; opponentRosterId?: string | null; includeMarketSalary?: boolean
  /** The caller has already checked this user may act for `viewerRosterId`, so no claim is looked up. */
  rosterVerified?: boolean
}): Promise<CapEvaluator> {
  try {
    const config = await getSalaryCapConfig(args.leagueId)
    if (!config) return args.requiresCap
      ? async () => unavailable('This league is marked Salary Cap, but its contract rules have not been configured or imported.')
      : async () => ({ status: 'not_applicable' })
    const missing = (reason: string): CapEvaluator => async () => unavailable(reason)
    if (!config.configId) return missing('Persist salary-cap rules before checking this proposal.')
    if (!args.opponentTeamExternalId) return missing('Select the other team to check both teams’ cap commitments.')
    const viewer = args.rosterVerified && args.viewerRosterId ? await rosterInLeague(args.leagueId, args.viewerRosterId)
      : await resolveViewerLeagueRoster(args.leagueId, args.userId, args.viewerRosterId)
    if (args.viewerRosterId && (!viewer.ok || viewer.roster.id !== args.viewerRosterId)) return missing('Your selected roster could not be verified.')
    const [yourTeam, theirTeam, nativeRoster] = await Promise.all([
      prisma.leagueTeam.findFirst({ where: { leagueId: args.leagueId,
        ...(viewer.ok ? { platformUserId: viewer.team.platformUserId } : { claimedByUserId: args.userId }) },
        select: { id: true, externalId: true, platformUserId: true } }),
      prisma.leagueTeam.findFirst({ where: { leagueId: args.leagueId, externalId: args.opponentTeamExternalId },
        select: { id: true, externalId: true, platformUserId: true } }),
      prisma.roster.findFirst({ where: { leagueId: args.leagueId, platformUserId: args.userId },
        orderBy: { updatedAt: 'desc' }, select: { id: true, platformUserId: true } }),
    ])
    if (!theirTeam || (!yourTeam && !nativeRoster && !viewer.ok)) return missing('Both teams must be linked to this league before checking cap commitments.')
    const otherRoster = args.opponentRosterId ? await prisma.roster.findFirst({
      where: { leagueId: args.leagueId, id: args.opponentRosterId }, select: { id: true },
    }) : theirTeam.platformUserId ? await findRosterForTeam(args.leagueId, theirTeam.platformUserId) : null
    if (args.opponentRosterId && !otherRoster) return missing('The other roster could not be linked to its contract records.')
    const selectedNative = !viewer.ok || viewer.roster.id === nativeRoster?.id ? nativeRoster : null
    const aliases = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => !!v))]
    const yours = aliases([yourTeam?.id, yourTeam?.externalId, yourTeam?.platformUserId,
      selectedNative?.id, selectedNative?.platformUserId, viewer.ok ? viewer.roster.id : null])
    const theirs = aliases([theirTeam.id, theirTeam.externalId, theirTeam.platformUserId, otherRoster?.id])
    if (yours.some(id => theirs.includes(id))) return missing('The two team identities overlap; resolve the league’s roster links first.')
    const contracts = await prisma.playerContract.findMany({ where: { leagueId: args.leagueId,
      configId: config.configId, rosterId: { in: [...yours, ...theirs] } },
      select: { id: true, rosterId: true, playerId: true, playerName: true, salary: true,
        yearSigned: true, yearsTotal: true, status: true } })
    // Multiple contract namespaces for one team can indicate a duplicate import. Never sum or guess.
    const rosterKey = (ids: string[], fallback: string | undefined) => {
      const stored = [...new Set(contracts.filter(c => ids.includes(c.rosterId)).map(c => c.rosterId))]
      return stored.length === 1 ? stored[0] : stored.length === 0 ? fallback : undefined
    }
    const from = rosterKey(yours, selectedNative?.id ?? (viewer.ok ? viewer.roster.id : yourTeam?.id))
    const to = rosterKey(theirs, otherRoster?.id ?? theirTeam.id)
    if (!from || !to) return missing('Contracts use ambiguous roster identities; repair the league import before evaluating cap legality.')
    const year = config.season ?? new Date().getFullYear()
    const leagueHasNone = contracts.length === 0 &&
      await prisma.playerContract.count({ where: { leagueId: args.leagueId, configId: config.configId } }) === 0
    return async (give, get) => {
      try {
        const selected: Array<{ side: 'give' | 'get'; contract: typeof contracts[number] }> = []
        for (const [side, assets, rosterId] of [['give', give, from], ['get', get, to]] as const) {
          for (const asset of assets) {
            if (asset.kind === 'pick') continue // Unsigned rookie contracts are not current commitments.
            if (asset.kind === 'faab') return unavailable('FAAB does not represent salary-cap cash. Cash trades need explicit league rules before cap evaluation.')
            const owned = contracts.filter(c => c.rosterId === rosterId
              && ['active', 'tagged', 'option_exercised'].includes(c.status)
              && c.yearSigned <= year && c.yearSigned + c.yearsTotal > year)
            const ids = [asset.rosterPlayerId, asset.playerId].filter(Boolean)
            const byId = owned.filter(c => ids.includes(c.playerId))
            const byName = asset.name ? owned.filter(c => c.playerName?.trim().toLowerCase() === asset.name!.trim().toLowerCase()) : []
            const matches = byId.length ? byId : byName
            if (matches.length !== 1 || (byId.length && asset.name && matches[0].playerName
              && matches[0].playerName.trim().toLowerCase() !== asset.name.trim().toLowerCase())) {
              if (leagueHasNone) return { ...unavailable('This league’s player contracts are not saved here, so the salary cap could not be checked.'), noContracts: true }
              // "…for Deebo Samuel Sr." already ends with its full stop.
              return unavailable(`Cannot identify one owned, unexpired contract for ${asset.name ?? asset.playerId ?? 'this player'}.`.replace(/\.\.$/, '.'))
            }
            selected.push({ side, contract: matches[0] })
          }
        }
        if (new Set(selected.map(({ contract }) => contract.id)).size !== selected.length) {
          return unavailable('The same contract appears more than once in this package.')
        }
        const moving = (side: 'give' | 'get') => selected.filter(c => c.side === side).map(({ contract: c }) => ({ contractId: c.id, playerId: c.playerId, salary: c.salary }))
        const impact = await validateTradeCap(args.leagueId, { fromRosterId: from, toRosterId: to,
          movingToReceiver: moving('give'), movingToSender: moving('get') })
        if (!impact.years?.length) return unavailable(impact.errors.join(' ') || 'Cap commitments could not be verified.')
        // An earlier winning bid is observable market evidence. Renegotiations,
        // inherited contracts and the contract currently moving are excluded.
        const previous = args.includeMarketSalary && selected.length ? await prisma.playerContract.findMany({
          where: { leagueId: args.leagueId, configId: config.configId, playerId: { in: selected.map(({ contract }) => contract.playerId) },
            id: { notIn: selected.map(({ contract }) => contract.id) }, source: { in: ['startup_auction', 'waiver_bid'] },
            yearSigned: { gte: year - 1, lte: year } },
          orderBy: [{ yearSigned: 'desc' }, { createdAt: 'desc' }],
          select: { playerId: true, salary: true, yearSigned: true },
        }).catch(() => []) : []
        return { status: 'evaluated', legal: impact.fromFutureLegal && impact.toFutureLegal, impact,
          contracts: selected.map(({ side, contract: c }) => {
            const reference = previous.find((row) => row.playerId === c.playerId && row.salary > 0)
            return { side, name: c.playerName ?? c.playerId, salary: c.salary, expires: c.yearSigned + c.yearsTotal - 1,
              ...(reference ? { marketSalary: reference.salary, marketYear: reference.yearSigned } : {}) }
          }) }
      } catch { return unavailable('Cap data could not be loaded. Re-analyze before accepting a salary-cap trade.') }
    }
  } catch { return async () => unavailable('Cap rules could not be loaded; affordability has not been verified.') }
}

export function proposalCapNote(result: ProposalCapResult): string | null {
  if (result.status === 'not_applicable') return null
  if (result.status === 'unavailable') return `Salary-cap check unavailable: ${result.reason}`
  const failed = result.impact.years?.find(y => !y.fromLegal || !y.toLegal)
  return result.legal
    ? null
    : `This package fails configured cap or floor rules${failed ? ` in ${failed.capYear} for ${!failed.fromLegal && !failed.toLegal ? 'both teams' : !failed.fromLegal ? 'your team' : 'the other team'}` : ''}. Value balance does not establish affordability.`
}
