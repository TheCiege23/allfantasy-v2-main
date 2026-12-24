import 'server-only'

import { prisma } from '@/lib/prisma'
import { collegePlayerIds } from '@/lib/c2c/campusLineup'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { resolveLeagueTradeSettings, type LeagueTradeRuleSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { deadlinePassed, readDeadlineAt } from '@/lib/trade-deadline/tradeDeadlineTime'
import { leagueWeekFromSettings, tradeDeadlineWeek } from '@/lib/core-app/seasonTimeline'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { TradablePick } from './tradablePicks'
import type { TradeAdvice } from './tradeAdvice'

type Pick = Extract<TradeAssetInput, { kind: 'pick' }>
type Side = { name: string; id: string; playerData: unknown; aliases: string[]; gives: TradeAssetInput[]; sends: (string | null)[]; receives: (string | null)[] }

export async function tradeOfferRules(input: {
  league: LeagueTradeRuleSettings & { id: string; status: string | null }
  sides: Side[]
  leagueType: string
  college: ReadonlySet<string>
  week: number | null
  /** Every team's picks for drafts still ahead, read only when a pick in the deal has no saved row of its own. */
  tradablePicks?: () => Promise<TradablePick[]>
}) {
  const { league, sides, leagueType, college } = input
  const blocked: string[] = []
  const missing: string[] = []
  const notes: string[] = []
  const collegeHoldings: NonNullable<TradeAdvice['collegeHoldings']> = []
  const current = leagueWeekFromSettings(league.settings) ?? input.week
  const native = !isImportedPlatform(league.platform)
  const rule = native ? resolveLeagueTradeSettings(league) : null
  const deadline = tradeDeadlineWeek(league.settings) ?? rule?.tradeDeadlineWeek
  const exactDeadline = readDeadlineAt(league.settings)
  if (league.lockAllMoves) blocked.push('League roster moves are locked.')
  else if (rule && !rule.tradesAllowed) blocked.push('Trades are disabled by this league’s rules.')
  const offseason = ['complete', 'completed', 'offseason', 'pre_draft', 'drafting', 'setup'].includes(league.status ?? '')
  const close = deadlinePassed({ inSeason: !offseason && (current != null || league.status === 'in_season'),
    currentWeek: current, deadlineWeek: deadline ?? null, deadlineAt: exactDeadline, now: new Date() })
  if (close.passed) blocked.push('The configured trade deadline has passed.')
  if (!offseason && deadline != null && current == null && !close.passed) missing.push('The current week is missing, so the trade deadline needs verification.')
  if (rule && !rule.faabTradingAllowed && sides.some((side) => side.gives.some((asset) => asset.kind === 'faab'))) {
    blocked.push('This league does not allow FAAB trades.')
  }
  const pickSides = sides.flatMap((side) => side.gives.flatMap((asset) => asset.kind === 'pick' ? [{ pick: asset, side }] : []))
  if (rule && !rule.draftPickTradingAllowed && pickSides.some(({ pick }) => pick.pool !== 'devy')) blocked.push('This league does not allow draft-pick trades.')
  const movesCollege = sides.some(({ sends, receives }) => [...sends, ...receives].some((id) => id && college.has(id)))
  const [devy, c2c] = await Promise.all([
    leagueType === 'devy' && (movesCollege || pickSides.length) ? prisma.devyLeagueConfig.findUnique({
      where: { leagueId: league.id }, select: { devySlotCount: true, taxiSize: true, promotionTiming: true, rightsExpirationEnabled: true,
        supportsFuturePicks: true, supportsTradeableDevyPicks: true, supportsTradeableRookiePicks: true,
        devyPickTradeRules: true, rookiePickTradeRules: true, maxYearlyDevyPromotions: true },
    }).catch(() => null) : null,
    leagueType === 'c2c' && (movesCollege || pickSides.length) ? prisma.c2CLeagueConfig.findUnique({
      where: { leagueId: league.id }, select: { collegeRosterSize: true, taxiSize: true, promotionTiming: true,
        supportsTradeableCollegeAssets: true, supportsFuturePicks: true, supportsTradeableCollegePicks: true,
        supportsTradeableRookiePicks: true, collegePickTradeRules: true, rookiePickTradeRules: true, maxPromotionsPerYear: true },
    }).catch(() => null) : null,
  ])
  if (movesCollege) {
    const limit = devy?.devySlotCount ?? c2c?.collegeRosterSize
    if (c2c && !c2c.supportsTradeableCollegeAssets) blocked.push('College player rights are locked in this Campus-to-Canton league.')
    if (limit == null || sides.length < 2) missing.push('Both teams’ college rosters and the configured college slot limit are needed to check this offer.')
    else for (const side of sides) {
      const before = collegePlayerIds(side.playerData).size
      const count = (ids: (string | null)[]) => ids.filter((id) => id && college.has(id)).length
      const after = before - count(side.sends) + count(side.receives)
      collegeHoldings.push({ team: side.name, before, after, limit })
      if (after > limit && after > before) blocked.push(`${side.name} needs ${after - limit} open college roster slots to complete this trade.`)
      else if (after === limit && after > before) notes.push(`${side.name} would use its last available college roster slot.`)
    }
    const policy = devy ?? c2c
    if (policy) {
      const timing = policy.promotionTiming
      const description = timing === 'rollover' ? 'at season rollover' : timing === 'immediate_after_pro_draft'
        ? 'after the pro draft' : timing === 'manager_choice_before_rookie_draft' ? 'by manager choice before the rookie draft' : null
      if (description) notes.push(`This league promotes college players ${description}. Its pro taxi limit is ${policy.taxiSize}.`)
      const max = devy?.maxYearlyDevyPromotions ?? c2c?.maxPromotionsPerYear
      if (max != null) notes.push(`The league allows up to ${max} college promotions per team per year.`)
      if (devy?.rightsExpirationEnabled) notes.push('Unpromoted Devy rights can expire under this league’s settings.')
    }
  }
  const pickYears = [...new Set(pickSides.map(({ pick }) => pick.year))]
  if (pickYears.length) {
    const [inventory, devyPicks, campusPicks] = await Promise.all([
      prisma.futureDraftPick.findMany({ where: { leagueId: league.id, pickSeason: { in: pickYears } },
        select: { pickSeason: true, round: true, originalRosterId: true, currentOwnerId: true, status: true } }).catch(() => []),
      devy ? prisma.devyDraftPick.findMany({ where: { leagueId: league.id, season: { in: pickYears } },
        select: { season: true, round: true, pickType: true, originalOwnerId: true, currentOwnerId: true, isUsed: true, isTradeable: true } }).catch(() => []) : [],
      c2c ? prisma.c2CDraftPick.findMany({ where: { leagueId: league.id, season: { in: pickYears } },
        select: { season: true, round: true, pickSide: true, originalOwnerId: true, currentOwnerId: true, isUsed: true, isTradeable: true } }).catch(() => []) : [],
    ])
    const check = async (pick: Pick, { id, aliases }: Side) => {
      const label = pick.label?.trim() || `${pick.year} round ${pick.round} pick`
      if (devy) {
        const lane = pick.pool === 'devy' ? 'devy' : 'rookie'
        const mode = lane === 'devy' ? devy.devyPickTradeRules : devy.rookiePickTradeRules
        const enabled = lane === 'devy' ? devy.supportsTradeableDevyPicks : devy.supportsTradeableRookiePicks
        if (!devy.supportsFuturePicks || !enabled || mode === 'no_trade') blocked.push(`${label} is locked under the league’s draft-pick rules.`)
        else if (mode !== 'allowed') missing.push(`${label} has a commissioner restriction that needs verification.`)
      }
      if (c2c) {
        const campus = pick.draftSide === 'campus' || pick.draftSide === 'combined'
        const canton = pick.draftSide === 'canton' || pick.draftSide === 'combined'
        if (!campus && !canton) missing.push(`${label} needs a Campus, Canton, or combined draft designation.`)
        if (!c2c.supportsFuturePicks || (campus && (!c2c.supportsTradeableCollegePicks || c2c.collegePickTradeRules === 'no_trade')) ||
          (canton && (!c2c.supportsTradeableRookiePicks || c2c.rookiePickTradeRules === 'no_trade'))) blocked.push(`${label} is locked under the league’s draft-pick rules.`)
      }
      if (leagueType === 'devy' && !devy || leagueType === 'c2c' && !c2c) missing.push('Specialty draft-pick trading rules are missing.')
      const origin = pick.originalRosterId
      const samePick = (row: { season: number; round: number; originalOwnerId: string }) =>
        origin && row.season === pick.year && row.round === pick.round && row.originalOwnerId === origin
      const specialty = devy ? devyPicks.filter((row) => row.pickType === (pick.pool === 'devy' ? 'devy' : 'rookie') && samePick(row))
        : c2c ? campusPicks.filter((row) => row.pickSide === pick.draftSide && samePick(row)) : []
      const ordinary = !pick.pool && !pick.draftSide && origin && !specialty.length ? inventory.filter((row) =>
        row.pickSeason === pick.year && row.round === pick.round && row.originalRosterId === origin) : []
      const exact = specialty.length === 1 ? { owner: specialty[0]!.currentOwnerId, active: !specialty[0]!.isUsed && specialty[0]!.isTradeable }
        : ordinary.length === 1 ? { owner: ordinary[0]!.currentOwnerId, active: ordinary[0]!.status === 'active' } : null
      // A pick that never changed hands has no saved row: its holder comes from the inventory the trade screens show.
      const held = !exact && origin && !pick.pool && (!pick.draftSide || pick.draftSide === 'canton') ? (await input.tradablePicks?.().catch(() => []) ?? [])
        .find((row) => row.season === pick.year && row.round === pick.round && row.originalRosterId === origin) : undefined
      if (held?.rosterId === id) return
      if (held) blocked.push(`The sending team no longer holds a tradeable ${label} in the saved draft inventory.`)
      else if (!exact) missing.push(`Ownership of the ${label} still needs to be verified against the league’s draft inventory.`)
      else if (!exact.active || !aliases.includes(exact.owner)) {
        blocked.push(`The sending team no longer holds a tradeable ${label} in the saved draft inventory.`)
      }
    }
    // This season's own draft pick (`redraftPickId`) is checked against its draft when the offer is sent and accepted.
    await Promise.all(pickSides.filter(({ pick }) => !pick.redraftPickId).map(({ pick, side }) => check(pick, side)))
  }
  return { blocked: [...new Set(blocked)], missing: [...new Set(missing)], notes: [...new Set(notes)], collegeHoldings }
}
