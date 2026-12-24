import { countEliminations, planEliminationCalendar, readEliminationOverrides } from '../season-week/eliminationCalendar'
import type { SGConfig, SGMode, SGPeriod, SGSport } from './types'
import { validateSGExtensions } from './seasonRules'
import { isSurvivorPlanSport } from '../survivor/survivorPlanCalendar'
import { MAX_FAAB_BUDGET, faabBudgetRefusal } from '../waiver-wire/faabBudgetLimit'

/** What each team starts with when the commissioner chooses no budget. */
export const SG_DEFAULT_FAAB_BUDGET = 1000

export function sgMaximumTribes(sport: SGSport, planned: boolean): number {
  return planned && (sport === 'NBA' || sport === 'NHL' || sport === 'MLB') ? 6 : 4
}

export const SG_MODE_LABELS: Record<SGMode, string> = {
  match_play: 'Match Play', tribe_champion: 'Tribe Champion', gauntlet: 'Gauntlet',
  tribe_score: 'Tribe Scores', merged: 'Individual Guilly', final_three: 'Final Three', off: 'No elimination',
}

/** Reject unknown/malformed live inputs rather than storing unchecked client JSON as league rules. */
export function parseSGLiveConfig(value: unknown): SGConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('A rules object is required.')
  const input = value as Record<string, unknown>
  const sport = input.sport
  if (!isSGSport(sport)) throw new Error('Choose a Survivor Guilly sport.')
  const base = defaultSGConfig(sport)
  for (const key of Object.keys(base)) if (!(key in input)) throw new Error(`Missing rule: ${key}.`)
  const optional = ['rosterExpansion', 'rewardChallenges', 'gauntletIdolMode', 'championRotation', 'waiverDelayHours', 'eliminationPlan', 'tribeNames', 'edition']
  for (const key of Object.keys(input)) if (!(key in base) && !optional.includes(key)) throw new Error(`Unknown rule: ${key}.`)
  const integers = ['teamCount', 'tribeCount', 'championshipPeriod', 'gauntletPeriods', 'mergedChopPeriods', 'matchupBatchSize', 'faabBudget', 'nbaGameCap']
  for (const key of integers) if (!Number.isInteger(input[key]) || Number(input[key]) < 0) throw new Error(`Invalid ${key}.`)
  const booleans = ['gauntletTribeImmunity', 'gauntletIdolAuction', 'tradesEnabled', 'ceremonyPresentation']
  for (const key of booleans) if (typeof input[key] !== 'boolean') throw new Error(`Invalid ${key}.`)
  const choices: Record<string, string[]> = {
    tribeFormation: ['random', 'commissioner', 'captain_draft', 'manager_choice'],
    submissionMode: ['first_valid', 'tribe_vote', 'captain', 'commissioner'],
    matchupOrder: ['alternating', 'random', 'commissioner'], matchupBatchSize: ['2', '3'],
    gauntletDraft: ['snake', 'alternating', 'commissioner'], gauntletCaptains: ['previous_period_top_two', 'commissioner'],
    gauntletElimination: ['per_tribe', 'league_lowest_two'], nbaScoring: ['total_points', 'capped_games'],
    ceremonyMode: ['automatic', 'hosted'], immunityDeadline: ['scheduled_ceremony', 'custom'],
    playerPowerDeadline: ['next_game_lock', 'custom'], missingSubmission: ['commissioner', 'random'],
  }
  for (const [key, options] of Object.entries(choices)) if (!options.includes(String(input[key]))) throw new Error(`Invalid ${key}.`)
  if (!input.periodOverrides || typeof input.periodOverrides !== 'object' || Array.isArray(input.periodOverrides)) throw new Error('Invalid period overrides.')
  if (!Array.isArray(input.shufflePeriods) || input.shufflePeriods.some(x => !Number.isInteger(x))) throw new Error('Invalid shuffle periods.')
  if (!Array.isArray(input.enabledPowers) || input.enabledPowers.some(x => !['personal_immunity', 'ally_immunity', 'steal_player', 'tribe_swap', 'faab_bonus'].includes(x))) throw new Error('Invalid power pool.')
  for (const key of ['customImmunityDeadline', 'customPlayerPowerDeadline']) if (input[key] !== null && typeof input[key] !== 'string') throw new Error(`Invalid ${key}.`)
  if (input.edition !== undefined && (input.edition !== 'all_stars' || sport !== 'NFL')) throw new Error('Invalid league edition.')
  const parsed = input as unknown as SGConfig
  if (input.tribeNames !== undefined) parsed.tribeNames = parseSGTribeNames(input.tribeNames)
  const result = buildSGSchedule(parsed)
  if (result.errors.length) throw new Error(result.errors.join(' '))
  return parsed
}

export function parseSGTribeNames(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Enter tribe names.')
  const entries = Object.entries(value)
  if (entries.length > 18 || entries.some(([id, name]) =>
    !/^[\p{L}\p{N}_ -]{1,48}$/u.test(id) || ['constructor', '__proto__', 'prototype'].includes(id) ||
    typeof name !== 'string' || name.trim().length > 32 || /[\p{C}]/u.test(name))) {
    throw new Error('Use tribe names with up to 32 characters.')
  }
  return Object.fromEntries(entries.flatMap(([id, name]) => (name as string).trim() ? [[id, (name as string).trim()]] : []))
}

export const SG_SPORTS: readonly SGSport[] = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER', 'NCAAF']

/**
 * The championship period a new season starts from. Seventeen weekly periods fit inside every long season; college
 * football has about fourteen regular weeks, so its season is shorter and leans on the Gauntlet (measured 2026-12-02:
 * a 22-team NCAAF league fits as 4 tribal, 6 Gauntlet and 3 merged periods; owner: "add it with the shorter season").
 */
export const SG_DEFAULT_CHAMPIONSHIP_PERIOD: Record<SGSport, number> = { NFL: 17, NBA: 17, MLB: 17, NHL: 17, NCAAB: 17, SOCCER: 17, NCAAF: 14 }

export function isSGSport(sport: unknown): sport is SGSport {
  return (SG_SPORTS as readonly unknown[]).includes(sport)
}

/** NBA, MLB and NHL championship periods must be selected from the league's actual scoring calendar. */
export function defaultSGConfig(sport: SGSport = 'NFL', championshipPeriod = SG_DEFAULT_CHAMPIONSHIP_PERIOD[sport] ?? 17): SGConfig {
  // Twenty-two teams finish with three in 17 periods on a 3-period Gauntlet; in 14 they need a 6-period one.
  const gauntletPeriods = championshipPeriod === 14 ? 6 : 3
  return {
    sport, teamCount: 22, tribeCount: 2, championshipPeriod,
    gauntletPeriods, mergedChopPeriods: 3, periodOverrides: {},
    tribeFormation: 'commissioner', submissionMode: 'first_valid',
    matchupOrder: 'alternating', matchupBatchSize: 3,
    gauntletDraft: 'snake', gauntletCaptains: 'previous_period_top_two',
    gauntletElimination: 'per_tribe', gauntletTribeImmunity: false,
    gauntletIdolAuction: false, shufflePeriods: [], faabBudget: SG_DEFAULT_FAAB_BUDGET,
    tradesEnabled: false, nbaScoring: 'total_points', nbaGameCap: 40,
    ceremonyMode: 'automatic', ceremonyPresentation: true,
    immunityDeadline: 'scheduled_ceremony', customImmunityDeadline: null,
    playerPowerDeadline: 'next_game_lock', customPlayerPowerDeadline: null,
    missingSubmission: 'commissioner',
    enabledPowers: ['personal_immunity', 'ally_immunity', 'steal_player', 'tribe_swap', 'faab_bonus'],
  }
}

/** An explicit preset: existing saved seasons retain their original rules until reviewed. */
export function allStarsSGConfig(): SGConfig {
  return { ...defaultSGConfig(), edition: 'all_stars', gauntletDraft: 'alternating', shufflePeriods: [7], gauntletIdolMode: 'retired_player',
    tribeNames: { 'tribe-0': 'New Era', 'tribe-1': 'Old School' },
    championRotation: true, waiverDelayHours: 24,
    rosterExpansion: { enabled: true, openingBenchSlots: null, benchPerExpansion: 1,
      steps: [{ period: 7, slot: 'FLEX', count: 1 }, { period: 9, slot: 'SUPERFLEX', count: 1 },
        { period: 11, slot: 'FLEX', count: 1 }, { period: 14, slot: 'FLEX', count: 1 }] },
    rewardChallenges: [{ period: 4, kind: 'highest_score_swap', amount: 0 },
      { period: 5, kind: 'tribe_blowout_faab', amount: 25 },
      { period: 6, kind: 'highest_score_idol', amount: 0 }, { period: 8, kind: 'highest_score_swap', amount: 0 },
      { period: 9, kind: 'tribe_blowout_faab', amount: 25 },
      // The All-Stars Gauntlet's reward challenge: each tribe's top scorer wins $20 FAAB.
      { period: 12, kind: 'tribe_top_scorer_faab', amount: 20 }] }
}

/** Counts scoring periods, not calendar weeks. All-Star breaks are explicit overrides. */
export function buildSGSchedule(config: SGConfig): { periods: SGPeriod[]; errors: string[] } {
  const errors: string[] = validateSGExtensions(config)
  if (!isSGSport(config.sport)) errors.push('Choose a Survivor Guilly sport.')
  if (config.nbaScoring === 'capped_games' && config.sport !== 'NBA') errors.push('Capped player-games scoring is for NBA leagues.')
  if (!Number.isInteger(config.teamCount) || config.teamCount < 4 || config.teamCount > 64) errors.push('Choose 4–64 starting teams.')
  if (!Number.isInteger(config.tribeCount) || config.tribeCount < 2 || config.tribeCount > sgMaximumTribes(config.sport, Boolean(config.eliminationPlan)) || config.tribeCount > config.teamCount) errors.push('Choose a supported starting tribe count.')
  if (!Number.isInteger(config.championshipPeriod) || config.championshipPeriod < 2 || config.championshipPeriod > 60) errors.push('Choose a championship scoring period between 2 and 60.')
  if (config.sport === 'NFL' && config.championshipPeriod > 18) errors.push('NFL scoring periods must finish within the 18-week regular season.')
  if (config.sport === 'NCAAF' && config.championshipPeriod > 15) errors.push('College football scoring periods must finish within the 15-week season.')
  if (!Number.isInteger(config.gauntletPeriods) || config.gauntletPeriods < 0 || config.gauntletPeriods > 20) errors.push('Gauntlet length must be 0–20 scoring periods.')
  if (config.gauntletIdolAuction && config.gauntletPeriods === 0) errors.push('Gauntlet idol bidding needs at least one Gauntlet period.')
  if (!Number.isInteger(config.mergedChopPeriods) || config.mergedChopPeriods < 1 || config.mergedChopPeriods > 20) errors.push('Choose 1–20 individual elimination periods.')
  if (!Number.isInteger(config.faabBudget) || config.faabBudget < 0 || config.faabBudget > MAX_FAAB_BUDGET) errors.push(faabBudgetRefusal())
  if (config.nbaScoring === 'capped_games' && (!Number.isInteger(config.nbaGameCap) || config.nbaGameCap < 1)) errors.push('Choose a positive player-game cap.')
  if (!config.enabledPowers.includes('personal_immunity')) errors.push('Personal immunity must remain in the power pool.')
  for (const key of Object.keys(config.periodOverrides)) {
    const period = Number(key)
    const mode = config.periodOverrides[period]
    if (!Number.isInteger(period) || period < 1 || period >= config.championshipPeriod || !Object.hasOwn(SG_MODE_LABELS, mode) || mode === 'tribe_score' || mode === 'final_three') errors.push(`Invalid schedule override at period ${key}.`)
  }
  for (const [kind, value] of [[config.immunityDeadline, config.customImmunityDeadline], [config.playerPowerDeadline, config.customPlayerPowerDeadline]]) {
    if (kind === 'custom' && (!value || !Number.isFinite(Date.parse(value)))) errors.push('Custom deadlines require a valid date and time.')
  }
  if (errors.length) return { periods: [], errors }

  if (config.eliminationPlan !== undefined) return buildPlannedSGSchedule(config)

  const active = Array.from({ length: config.championshipPeriod - 1 }, (_, i) => i + 1)
    .filter(period => config.periodOverrides[period] !== 'off')
  const mergeIndex = active.length - config.mergedChopPeriods
  const gauntletIndex = mergeIndex - config.gauntletPeriods
  if (gauntletIndex < 0) return { periods: [], errors: ['Season is too short for the selected Gauntlet and merge lengths.'] }
  let remaining = config.teamCount
  let tribalIndex = 0
  const periods: SGPeriod[] = []
  for (let period = 1; period <= config.championshipPeriod; period++) {
    const index = active.indexOf(period)
    const defaultMode: SGMode = period === config.championshipPeriod ? 'final_three'
      : index < 0 ? 'off'
      : index >= mergeIndex ? 'merged'
      : index >= gauntletIndex ? 'gauntlet'
      : tribalIndex % 2 === 0 ? 'match_play' : 'tribe_champion'
    const mode = config.periodOverrides[period] ?? defaultMode
    if (mode === 'match_play' || mode === 'tribe_champion') tribalIndex++
    const chops = mode === 'off' || mode === 'final_three' ? 0 : mode === 'gauntlet' ? 2 : 1
    if (mode === 'gauntlet' && remaining % 2 !== 0) errors.push(`Period ${period}: the Gauntlet requires two equal tribes; ${remaining} teams remain.`)
    if (chops > 0 && remaining - chops < 3) errors.push(`Period ${period}: elimination would leave fewer than three finalists.`)
    periods.push({ period, mode, teamsEntering: remaining, teamsLeaving: remaining - chops, chops,
      tribeImmunity: mode === 'match_play' || mode === 'tribe_champion' || (mode === 'gauntlet' && config.gauntletTribeImmunity) })
    remaining -= chops
  }
  if (remaining !== 3) errors.push(`Schedule leaves ${remaining} finalists; adjust starting teams or elimination periods to finish with three.`)
  let merged = false
  for (const period of periods) {
    if (period.mode === 'merged') merged = true
    if (merged && ['match_play', 'tribe_champion', 'gauntlet'].includes(period.mode)) errors.push(`Period ${period.period}: tribe competition cannot resume after the merge.`)
  }
  if (config.shufflePeriods.some(period => !Number.isInteger(period) || period < 1 || !periods.some(row => row.period === period && ['match_play', 'tribe_champion'].includes(row.mode)))) errors.push('Schedule shuffles during the tribal phase only.')
  for (const reward of config.rewardChallenges ?? []) {
    const row = periods.find(p => p.period === reward.period)
    if (reward.kind === 'tribe_blowout_faab' && row?.mode !== 'match_play') errors.push('A biggest-blowout reward requires a Match Play period.')
    if (reward.kind === 'tribe_top_scorer_faab' && !['match_play', 'tribe_champion', 'gauntlet'].includes(row?.mode ?? '')) errors.push('A tribe top-scorer reward requires a tribal or Gauntlet period.')
    const merge = periods.find(p => p.mode === 'merged')?.period ?? config.championshipPeriod
    const faabReward = reward.kind === 'tribe_blowout_faab' || reward.kind === 'tribe_top_scorer_faab'
    if (!faabReward && (row?.mode === 'off' || reward.period >= merge - 1)) errors.push('Power rewards must leave an active period before merge to use them.')
  }
  return { periods, errors: [...new Set(errors)] }
}

/** New schedule rules. Historical configurations keep their original Gauntlet and finale. */
function buildPlannedSGSchedule(config: SGConfig): { periods: SGPeriod[]; errors: string[] } {
  try {
    const first = config.eliminationPlan?.firstPeriod
    const last = config.championshipPeriod
    if (typeof first !== 'number' || !Number.isInteger(first) || first < 1 || first > last) {
      throw new Error('Choose a first scoring period on or before the championship period.')
    }
    if (config.teamCount % config.tribeCount !== 0 || config.teamCount / config.tribeCount < 3) throw new Error('Choose an equal split with at least three managers per tribe.')
    if (config.gauntletPeriods || config.gauntletIdolAuction || config.shufflePeriods.length || Object.keys(config.periodOverrides).length) {
      throw new Error('Use the elimination calendar controls for a last-manager-standing season.')
    }
    const overrides = readEliminationOverrides(config.eliminationPlan?.overrides, first, last)
    const playable = last - first + 1
    const required = config.teamCount - 1
    // Give the closing ceremony one exit, or two when both are needed to fit the cast.
    const preferred = Array.from({ length: required }, (_, i) => first - 1 + Math.ceil((i + 1) * playable / required))
    const winnersWeek = overrides[last]
    if (winnersWeek === 0) throw new Error('Schedule at least one elimination in the championship period.')
    const fit = (closingCount: 1 | 2) => planEliminationCalendar({
      first, last, startingManagers: config.teamCount, finalists: 1,
      overrides: { ...overrides, [last]: closingCount }, preferred,
    })
    const weeks = winnersWeek === undefined ? fit(1) ?? fit(2) : fit(winnersWeek)
    if (!weeks) throw new Error('The selected periods cannot reach one winner. Adjust the fixed chop counts or choose a longer calendar.')
    const counts = countEliminations(weeks)
    let remaining = config.teamCount
    let merged = false
    const mergeAt = Math.max(config.tribeCount * 2, config.mergedChopPeriods + 1)
    const periods: SGPeriod[] = []
    for (let period = first; period <= last; period++) {
      const chops = counts[period] ?? 0
      merged ||= remaining <= mergeAt || period === last
      const mode = chops === 0 ? 'off' : merged ? 'merged' : 'tribe_score'
      periods.push({ period, mode, chops, teamsEntering: remaining, teamsLeaving: remaining - chops, tribeImmunity: mode === 'tribe_score' })
      remaining -= chops
    }
    return { periods, errors: [] }
  } catch (error) {
    return { periods: [], errors: [error instanceof Error ? error.message : 'Invalid elimination calendar.'] }
  }
}
