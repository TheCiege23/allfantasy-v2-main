import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import { z } from 'zod'
import type { TradeGradeView } from './tradeGrade'
import { tradeOptionsSchema } from './tradeAlternatives'
import { signedGapPct, projectedLetterFor } from '@/lib/trade-intel/gradeScale'

const seasonSchema = z.object({
  label: z.string(),
  detail: z.string(),
  eliminated: z.boolean(),
  currentPlayoffPct: z.number().finite().nullable(),
  offerPlayoffPct: z.number().finite().nullable().optional(),
  currentTitlePct: z.number().finite().nullable().optional(),
  offerTitlePct: z.number().finite().nullable().optional(),
  forecastBasis: z.string().optional(),
  chopMargin: z.object({ before: z.number().finite().nullable(), after: z.number().finite().nullable(), week: z.number().int(),
    beforeChopPct: z.number().nullable().optional(), afterChopPct: z.number().nullable().optional(), protected: z.boolean().optional() }).optional(),
})
const lineupSchema = z.object({
  before: z.number().finite(),
  after: z.number().finite(),
  delta: z.number().finite(),
  unit: z.string(),
  period: z.string(),
  starts: z.array(z.string()),
  leaves: z.array(z.string()),
  slotChanges: z.array(z.object({
    slot: z.string(), before: z.array(z.string()), after: z.array(z.string()),
    vacanciesBefore: z.number().int().nonnegative(), vacanciesAfter: z.number().int().nonnegative(),
  })).optional(),
  missingProjectionCount: z.number().int().nonnegative().optional(),
  categories: z.array(z.object({ label: z.string(), delta: z.number().finite() })).optional(),
  schedule: z.object({ start: z.string(), end: z.string(), threshold: z.string().nullable(), basis: z.string(), pointsRulesApplied: z.boolean().optional(),
    metrics: z.array(z.object({ label: z.string(), before: z.number().finite(), after: z.number().finite() })),
    reportedStarts: z.array(z.object({ name: z.string(), day: z.string(), team: z.string(),
      status: z.enum(['confirmed', 'projected', 'probable']), source: z.enum(['MLB', 'NHL', 'SportsDataIO']) })).optional(),
  }).optional(),
})
const rotoSchema = z.object({ basis: z.string().optional(), tradeWeek: z.number().int(), throughWeek: z.number().int(), beforePoints: z.number().finite(), afterPoints: z.number().finite(),
  delta: z.number().finite(), beforeRank: z.number().int(), afterRank: z.number().int(),
  categories: z.array(z.object({ label: z.string(), before: z.number().finite(), after: z.number().finite() })),
})

const teamSchema = z.object({
  name: z.string(),
  lineup: lineupSchema.nullable(),
  season: seasonSchema.nullable(),
  roto: rotoSchema.optional(),
  divisionForecasts: z.array(z.object({ division: z.enum(['Campus', 'Canton']), standingsModel: z.enum(['unified', 'separate', 'hybrid']),
    pointsSoFar: z.number(), beforePoints: z.number(), afterPoints: z.number().nullable(), beforeRank: z.number(),
    currentPlayoffPct: z.number().finite().min(0).max(100).optional(), offerPlayoffPct: z.number().finite().min(0).max(100).nullable().optional(),
    afterRank: z.number().nullable(), throughWeek: z.number().int(), tradeWeek: z.number().int().nullable() })).optional(),
  futureAssets: z.number().int(),
  earlyCareerPlayers: z.number().int().optional(),
  faabChange: z.number().finite().optional(),
  rosterGap: z.string().nullable(),
})

const zombieWeekState = z.object({ points: z.number(), infected: z.boolean(), revived: z.boolean(),
  inventoryAfter: z.number(), weeklyWinnings: z.number(), eligiblePartners: z.number() })
const zombieSeasonState = z.object({ ledgerBalance: z.number(), eligibleWeeks: z.number(), eligiblePartners: z.number(), cashPayoutCents: z.number().nullable() })
const zombieTeamOutcome = z.object({ before: zombieWeekState, after: zombieWeekState, throughWeek: z.number(),
  season: z.object({ before: zombieSeasonState, after: zombieSeasonState }) })

const letterSchema = z.enum(['A', 'B', 'C', 'D', 'F'])
/** Enough to put the asset back on the builder: a player by roster id, a pick by its season, round and first owner. */
const counterAssetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('player'), id: z.string(), name: z.string() }),
  z.object({ kind: z.literal('pick'), id: z.string().nullable(), name: z.string(), season: z.number().int(), round: z.number().int(),
    originalRosterId: z.string().nullable() }),
  z.object({ kind: z.literal('faab'), name: z.string(), amount: z.number() }),
])
/** What to send back instead (`buildCounterPlan.ts`). Both letters are each team's own, from the one league grader. */
const counterPlanSchema = z.object({
  partner: z.string(),
  partnerRosterId: z.string(),
  /** Set only on a deal the reader is still building: which team the changes help. Absent on an offer they received. */
  helps: z.enum(['you', 'them']).optional(),
  note: z.union([z.object({ kind: z.enum(['works', 'ahead', 'nothing', 'none', 'rules', 'fewer', 'fair']) }), z.object({ kind: z.literal('ungraded'), reason: z.string() })]).nullable(),
  /** A cap league with no saved contracts: the ideas are shown, and the reader is told the cap was not checked. */
  capUnchecked: z.literal(true).optional(),
  counters: z.array(z.object({
    move: z.enum(['ask_player', 'ask_pick', 'ask_faab', 'keep', 'send_instead', 'ask_instead', 'add_player', 'add_pick', 'add_faab', 'let_keep']),
    added: z.string().nullable(), removed: z.string().nullable(),
    letter: letterSchema, partnerLetter: letterSchema, leagueValuePct: z.number().finite(),
    /** Players the team it helps would have to drop to fit it. */
    drops: z.number().int().positive().optional(),
    give: z.array(counterAssetSchema), get: z.array(counterAssetSchema),
  })).max(3),
})

export const tradeAdviceSchema = z.object({
  action: z.enum(['accept', 'counter', 'decline', 'review']),
  headline: z.string(),
  reasons: z.array(z.string()),
  leagueValuePct: z.number().finite().nullable(),
  valuationBasis: z.string().optional(),
  you: teamSchema.nullable(),
  partner: teamSchema.nullable(),
  options: tradeOptionsSchema.optional(),
  forecastGaps: z.array(z.string()).optional(),
  decisionChanges: z.array(z.string()).optional(),
  pickScenarios: z.object({ name: z.string(), scenarios: z.array(z.object({
    tier: z.enum(['early', 'mid', 'late']), letter: z.string(), leagueValuePct: z.number().finite(),
  })) }).optional(),
  eligibility: z.object({ status: z.enum(['blocked', 'partial', 'checked']), notes: z.array(z.string()) }).optional(),
  counterPlan: counterPlanSchema.optional(),
  collegeHoldings: z.array(z.object({ team: z.string(), before: z.number(), after: z.number(), limit: z.number() })).optional(),
  rotoGap: z.string().optional(),
  divisionImpacts: z.array(z.object({ division: z.enum(['Campus', 'Canton']), giveValue: z.number(), getValue: z.number() })).optional(),
  horizon: z.object({ unit: z.string(), giveNow: z.number(), getNow: z.number(), giveFuture: z.number(), getFuture: z.number() }).optional(),
  evidence: z.array(z.object({ name: z.string(), side: z.enum(['give', 'get']), source: z.string(), asOf: z.string().nullable() })).optional(),
  rankEvidence: z.array(z.object({ name: z.string(), rank: z.number().positive(), source: z.string(), asOf: z.string().nullable() })).optional(),
  fantasyProsStatus: z.enum(['available', 'unsupported', 'not_configured', 'unavailable']).optional(),
  zombieOutcome: z.object({ week: z.number(), you: zombieTeamOutcome, other: zombieTeamOutcome }).optional(),
  contracts: z.object({ legal: z.boolean(),
    players: z.array(z.object({ name: z.string(), side: z.enum(['give', 'get']), salary: z.number(), expires: z.number(),
      marketSalary: z.number().optional(), marketYear: z.number().optional(), annualBidGap: z.number().nullable().optional() })),
    years: z.array(z.object({ year: z.number(), yourBefore: z.number(), yourAfter: z.number(), yourLimit: z.number(), yourLegal: z.boolean(),
      theirBefore: z.number(), theirAfter: z.number(), theirLimit: z.number(), theirLegal: z.boolean() })),
  }).optional(),
})

export type TradeAdvice = z.infer<typeof tradeAdviceSchema>
export type TradeCounterPlan = z.infer<typeof counterPlanSchema>
export type TradeCounterIdea = TradeCounterPlan['counters'][number]
export type TradeCounterAsset = z.infer<typeof counterAssetSchema>
export type TradeAdviceTeam = z.infer<typeof teamSchema>
export type TradeAdviceLineup = z.infer<typeof lineupSchema>
export type TradeAdviceSeason = z.infer<typeof seasonSchema>

const resultLabels = {
  accept: 'Consider accepting',
  counter: 'Counter the offer',
  decline: 'Pass on this offer',
  review: 'Review before deciding',
}

function harmsPlayoffRun(you: TradeAdviceTeam | null, playoffChange: number | null, collegeChanges: number[]) {
  return !you?.season?.eliminated && ((playoffChange ?? 0) <= -2 || collegeChanges.some((change) => change <= -2))
}

export function tradeAdviceFor({
  grade, you, partner, canBuild, blockers = [], strategy, contracts, contractPlayersOnly = false, campusTrade = false, rotisserie = false, rotoPlayersOnly = false,
}: {
  grade: TradeGradeView
  you: TradeAdviceTeam | null
  partner: TradeAdviceTeam | null
  canBuild: boolean
  blockers?: string[]
  strategy?: 'win-now' | 'balanced' | 'rebuild'
  contracts?: TradeAdvice['contracts']
  contractPlayersOnly?: boolean
  campusTrade?: boolean
  rotisserie?: boolean
  rotoPlayersOnly?: boolean
}): TradeAdvice {
  const leagueValuePct = grade.graded ? grade.market?.percentDiff ?? (rotisserie && rotoPlayersOnly && !canBuild ? null : grade.percentDiff) : null
  const reasons = [...blockers]
  const formatAssumed = grade.leagueType?.source === 'assumed'
  if (formatAssumed) reasons.push('The league format is inferred. Confirm it before relying on the price.')
  if (!grade.graded && !(rotisserie && rotoPlayersOnly && you?.roto && !canBuild)) reasons.push(grade.reason)
  if (leagueValuePct != null) {
    reasons.push(leagueValuePct === 0 ? 'Both sides have equal value on the league’s scale.'
      : `The league-value gap is ${Math.abs(leagueValuePct).toFixed(1)}% ${leagueValuePct > 0 ? 'in your favor' : 'in the other team’s favor'}.`)
  }
  const lineup = you?.lineup
  if (lineup && !rotisserie) {
    const subject = lineup.missingProjectionCount ? 'Your best lineup among players with projections' : 'Your strongest eligible lineup'
    reasons.push(lineup.delta === 0 ? `${subject} has the same projected production.`
      : `${subject} projects ${Math.abs(lineup.delta).toFixed(2)} ${lineup.unit} ${lineup.delta > 0 ? 'higher' : 'lower'}.`)
    const gains = lineup.categories?.filter((category) => category.delta > 0).slice(0, 2).map((category) => category.label)
    const losses = lineup.categories?.filter((category) => category.delta < 0).slice(0, 2).map((category) => category.label)
    if (gains?.length) reasons.push(`The largest category gains are in ${gains.join(' and ')}.`)
    if (losses?.length) reasons.push(`The largest category losses are in ${losses.join(' and ')}.`)
  }
  const roto = you?.roto
  if (roto) {
    const points = Math.abs(roto.delta)
    const horizon = roto.basis ? ' over the projected schedule' : ` through Week ${roto.throughWeek}`
    reasons.push(points === 0 ? `The offer leaves your projected roto standings points unchanged${horizon}.`
      : `The offer ${roto.delta > 0 ? 'adds' : 'costs'} ${points} projected roto standings ${points === 1 ? 'point' : 'points'}${horizon}.`)
  }
  const rebuilding = canBuild && (Boolean(you?.season?.eliminated) || strategy === 'rebuild')
  const earlyCareerNet = you?.earlyCareerPlayers ?? 0
  const futureNet = (you?.futureAssets ?? 0) + earlyCareerNet
  if (you && rebuilding) {
    reasons.push(strategy === 'rebuild' ? 'Your saved trade strategy prioritizes future seasons.' : 'You are out of playoff contention.')
    if (you.futureAssets > 0) reasons.push('The offer adds future picks you can use to rebuild.')
    if (you.futureAssets < 0) reasons.push('Giving up future picks reduces your options for next season.')
    if (earlyCareerNet > 0) reasons.push('You would also add early-career players with time to develop.')
    if (earlyCareerNet < 0) reasons.push('You would give up some early-career depth.')
  }
  const playoffChange = you?.season?.offerPlayoffPct != null && you.season.currentPlayoffPct != null
    ? you.season.offerPlayoffPct - you.season.currentPlayoffPct : null
  if (playoffChange != null && playoffChange !== 0) {
    reasons.push(`The scenario moves your modeled playoff chance ${playoffChange > 0 ? 'up' : 'down'} ${Math.abs(playoffChange)} percentage ${Math.abs(playoffChange) === 1 ? 'point' : 'points'}.`)
  }

  const titleChange = you?.season?.offerTitlePct != null && you.season.currentTitlePct != null
    ? you.season.offerTitlePct - you.season.currentTitlePct : null
  if (titleChange) reasons.push(`The scenario moves your modeled title chance from ${you?.season?.currentTitlePct}% to ${you?.season?.offerTitlePct}%.`)
  const divisionDeltas = you?.divisionForecasts?.flatMap((row) => row.afterPoints == null ? []
    : [{ division: row.division, delta: Math.round((row.afterPoints - row.beforePoints) * 10) / 10 }]) ?? []
  for (const { division, delta } of divisionDeltas) if (delta) {
    reasons.push(`The offer ${delta > 0 ? 'adds' : 'costs'} ${Math.abs(delta)} projected ${division} points through its scoring window.`)
  }

  const campusPlayoffChanges = you?.divisionForecasts?.flatMap((row) => {
    if (row.currentPlayoffPct == null || row.offerPlayoffPct == null) return []
    const change = Math.round((row.offerPlayoffPct - row.currentPlayoffPct) * 10) / 10
    if (change) reasons.push(`The ${row.division} playoff chance moves from ${row.currentPlayoffPct}% to ${row.offerPlayoffPct}%.`)
    return [change]
  }) ?? []
  const chop = you?.season?.chopMargin
  const chopChange = chop?.beforeChopPct != null && chop.afterChopPct != null ? chop.afterChopPct - chop.beforeChopPct : null
  if (chop?.protected) reasons.push(`Your league’s immunity rule protects you in Week ${chop.week}.`)
  else if (chopChange) reasons.push(`This offer moves your modeled elimination risk from ${chop?.beforeChopPct}% to ${chop?.afterChopPct}%.`)
  else if (chop?.after != null && chop.before != null) reasons.push(chop.after <= 0
    ? 'This offer leaves your lineup on or below the projected elimination line.'
    : chop.after > chop.before ? 'The trade adds room above the projected elimination line.' : 'Your lineup projects above the elimination line.')
  const capYear = contracts?.years[0]
  const headroomChange = capYear ? capYear.yourBefore - capYear.yourAfter : 0
  if (headroomChange) reasons.push(`The trade ${headroomChange > 0 ? 'frees' : 'uses'} $${Math.abs(headroomChange)} of your ${capYear?.year} salary-cap room.`)
  const marketEdge = contracts?.players.length && contracts.players.every((line) => line.annualBidGap != null)
    ? contracts.players.reduce((sum, line) => sum + (line.side === 'get' ? line.annualBidGap! : -line.annualBidGap!), 0) : null
  if (marketEdge) reasons.push(`Against recent winning bids in this league, the trade ${marketEdge > 0 ? 'adds' : 'gives up'} $${Math.abs(marketEdge)} in annual contract surplus.`)
  const schedule = lineup?.schedule
  const scheduledPoints = !lineup?.missingProjectionCount && (schedule?.threshold == null || schedule.pointsRulesApplied)
    ? schedule?.metrics.find((metric) => metric.label === 'Projected fantasy points') : null
  const productionChange = rotisserie ? roto?.delta : scheduledPoints ? scheduledPoints.after - scheduledPoints.before : lineup?.delta
  if (!rotisserie && scheduledPoints && productionChange) reasons.push(`Across the scheduled games, your available lineup projects ${Math.abs(productionChange).toFixed(2)} fantasy points ${productionChange > 0 ? 'higher' : 'lower'}.`)
  if (you?.futureAssets && !rebuilding) {
    const count = Math.abs(you.futureAssets)
    reasons.push(`You would ${you.futureAssets > 0 ? 'gain' : 'give up'} ${count} future ${count === 1 ? 'pick' : 'picks'} on balance.`)
  }
  if (you?.faabChange) reasons.push(`Your waiver budget would ${you.faabChange > 0 ? 'increase' : 'decrease'} by ${formatFaab(Math.abs(you.faabChange))} FAAB.`)

  const completeContractGain = contractPlayersOnly && contracts?.legal && (marketEdge ?? 0) > 0 && headroomChange > 0 &&
    contracts.years.every((year) => year.yourAfter <= year.yourBefore) && lineup != null && !lineup.missingProjectionCount &&
    productionChange != null && productionChange >= 0 && !rebuilding && !you?.season?.eliminated &&
    (playoffChange == null || playoffChange >= -1) && (chopChange == null || chopChange <= 1)
  let action: TradeAdvice['action'] = 'review'
  if (!grade.graded && !blockers.length && !formatAssumed && completeContractGain) {
    action = 'accept'
    reasons.push('The priced contracts improve cap room and keep projected lineup production at least level.')
  }
  if (grade.graded && you && !blockers.length && !formatAssumed && leagueValuePct != null) {
    const divisionGain = divisionDeltas.some(({ delta }) => delta > 0)
    const divisionLoss = divisionDeltas.some(({ delta }) => delta < 0)
    const competitiveGain = rotisserie ? (roto?.delta ?? 0) > 0 : campusTrade ? divisionDeltas.length === 2 && divisionGain && !divisionLoss
      : (playoffChange ?? 0) >= 2 || (titleChange ?? 0) >= 2 || Boolean(lineup && !lineup.missingProjectionCount && (productionChange ?? 0) > 0)
    const competitiveLoss = rotisserie ? (roto?.delta ?? 0) < 0 : campusTrade ? divisionLoss && !divisionGain
      : Boolean(lineup && !lineup.missingProjectionCount && (productionChange ?? 0) < 0)
    const goodRebuild = rebuilding && futureNet > 0
    const costsFuture = rebuilding && futureNet < 0
    const eliminated = Boolean(you.season?.eliminated)
    const harmsRun = !rebuilding && !eliminated && (competitiveLoss || (playoffChange != null && playoffChange <= -2) || (titleChange != null && titleChange <= -2) ||
      campusPlayoffChanges.some((change) => change <= -2) || (chopChange != null && chopChange >= 2) || (chop?.after != null && chop.before != null && chop.after <= 0 && chop.after < chop.before))
    const salaryUpgrade = contracts?.legal && !competitiveLoss && headroomChange > 0 && leagueValuePct >= 0 &&
      (marketEdge ?? 0) >= 0 && Boolean(lineup && !lineup.missingProjectionCount)
    if (leagueValuePct <= -25 && (!competitiveGain || rebuilding || eliminated)) action = 'decline'
    else if (leagueValuePct < -10 || costsFuture || harmsRun) action = 'counter'
    else if (goodRebuild || ((!rotisserie || roto) && (salaryUpgrade ||
      (!rebuilding && !eliminated && competitiveGain && (roto || you.season || strategy === 'win-now'))))) action = 'accept'
  }
  if (rotisserie && rotoPlayersOnly && !canBuild && roto && !blockers.length && !formatAssumed &&
    leagueValuePct == null && (!contracts || contracts.legal)) {
    if (roto.delta < 0) action = 'counter'
    if (roto.delta > 0) action = 'accept'
  }
  if (action === 'review' && grade.graded && !blockers.length && !formatAssumed) {
    reasons.push('The available roster and season evidence is too thin for a firm recommendation.')
  }
  const evidence = grade.graded ? grade.lines?.flatMap((line) => line.valueSource ? [{ name: line.name, side: line.side,
    source: line.valueSource, asOf: line.valueAsOf ?? null }] : []) : undefined
  const decisionChanges: string[] = []
  if (grade.graded) {
    const market = grade.market ?? grade
    const pick = grade.lines?.find((line) => line.assetKind === 'pick' &&
      line.leagueValue != null && line.leagueValue > 0)
    if (pick?.leagueValue != null && market.giveValue > 0 && market.getValue > 0) {
      const diffAt = (change: number) => signedGapPct(
        market.giveValue + (pick.side === 'give' ? change : 0),
        market.getValue + (pick.side === 'get' ? change : 0),
        grade.gapScale,
      )
      const adjustment = pick.leagueValue * 0.2
      const grades = [-adjustment, adjustment].map((change) => projectedLetterFor({ percentDiff: diffAt(change), hasSignal: true }))
      if (grades[0] !== grades[1]) decisionChanges.push(
        `If ${pick.name} is valued 20% lower or higher, your league-value grade moves from ${grades[0]} to ${grades[1]}. The 20% change is a sensitivity check.`)
    }
    if (action === 'counter' && leagueValuePct != null && leagueValuePct < -10) {
      const add = Math.ceil(market.giveValue - market.getValue - 0.1 * Math.max(market.giveValue, grade.gapScale ?? 0))
      if (add > 0) decisionChanges.push(`About ${add.toLocaleString('en-US')} more league value would bring the offer within the even-value band. Roster impact would still need a fresh review.`)
    }
  }
  if (action === 'counter' && harmsPlayoffRun(you, playoffChange, campusPlayoffChanges)) {
    decisionChanges.push('A counter that preserves your playoff chance would address the contention concern. Compare both lineups before sending it.')
  }
  if (lineup?.missingProjectionCount) decisionChanges.push('A new projection for a missing player could change which starters enter or leave the lineup.')
  return { action, headline: resultLabels[action], reasons, leagueValuePct, you, partner,
    ...(decisionChanges.length ? { decisionChanges } : {}),
    ...(grade.basis ? { valuationBasis: grade.basis } : {}),
    ...(grade.divisionImpacts ? { divisionImpacts: [...grade.divisionImpacts] } : {}),
    ...(evidence?.length ? { evidence } : {}), ...(contracts ? { contracts } : {}) }
}
