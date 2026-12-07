import 'server-only'

import { prisma } from '@/lib/prisma'
import type { FantraxLeagueInfo } from './fantraxApi'

const plain = (value: string) => value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
const ruleTable = (html: string, label: string) => {
  const section = new RegExp('<th[^>]*>\\s*' + label + '\\s*</th>([\\s\\S]*?)(?=<th\\b|</table>)', 'i').exec(html)?.[1]
  return section ? [...section.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(([, value]) => plain(value!).replace(/^\d+\.\s*/, '')) : null
}
const field = (html: string, label: string) => {
  const value = new RegExp('<span[^>]*>\\s*' + label + ':\\s*</span>([\\s\\S]*?)</li>', 'i').exec(html)?.[1]
  return value ? plain(value) : ''
}

export function parseFantraxCategoryRulesSummary(html: string, info: Pick<FantraxLeagueInfo, 'playoffs' | 'scoringPeriods'>) {
  const leaguePlayoffs = info.playoffs
  const standingsRules = ruleTable(html, 'Standings Tie Breakers')
  const mapped = standingsRules?.map((rule) => {
    switch (rule) {
      case 'Head-to-head record vs. all teams tied with': return 'head_to_head'
      case 'Most wins in entire season': return 'more_wins'
      case 'Most fantasy points for entire season': return 'points_for'
      case 'Least fantasy points against for entire season': return 'points_against'
      case 'Most fantasy points against for entire season': return 'higher_points_against'
      case 'Randomly selected': return 'coin_flip'
      default: return null
    }
  })
  const standings = mapped?.length && mapped.every((rule): rule is NonNullable<typeof rule> => rule != null) ? mapped : null
  const matchupRules = ruleTable(html, 'Matchup Tie Breakers')
  const matchupCategories = matchupRules?.filter((rule) => rule !== 'None')
    .map((rule) => /^Ahead in specific scoring category - (.{1,80})$/.exec(rule)?.[1] ?? null)
  const playoffRule = ruleTable(html, 'Playoff Tie Breakers')
  const playoffStart = /^(\d+)\s.*\band last for (\d+) periods? \(rounds?\)\.?$/i.exec(field(html, 'Playoffs will begin in this Scoring Period'))
  const fieldSize = Number(field(html, 'Number of teams qualifying for playoffs'))
  const reseed = field(html, 'Reseed each playoff round')
  const expected = Math.ceil(Math.log2(fieldSize))
  const bracket = leaguePlayoffs?.used === true && leaguePlayoffs.mergePlayoffPeriods === false && fieldSize >= 2 && fieldSize <= 32 &&
    fieldSize === leaguePlayoffs.numPlayoffTeams && Number(playoffStart?.[1]) === leaguePlayoffs.firstPlayoffPeriod &&
    Number(playoffStart?.[2]) === expected && ['Yes', 'No'].includes(reseed) &&
    Array.from({ length: expected }, (_, i) => Number(playoffStart?.[1]) + i)
      .every((period) => info.scoringPeriods?.some(({ number }) => number === period))
    ? { reseed: reseed === 'Yes', roundLengths: Array<number>(expected).fill(1) } : null
  const mode = field(html, 'Lineup changes are executed')
  const scoring = /<h[356]\b[^>]*>\s*(?:<b>\s*)?Scoring\s*(?:<\/b>)?\s*<\/h[356]>([\s\S]*?)<h[56]\b[^>]*>\s*Other Scoring Preferences\s*<\/h[56]>/i.exec(html)?.[1]
  const text = plain(scoring ?? '')
  const countScope = /Team Minimum and Maximum Requirements per Scoring Period/i.test(text) ? 'matchup'
    : /Team Minimum and Maximum Requirements\s+\(Season\)/i.test(text) ? 'season' : null
  const seasonRequirements = scoring && countScope
    ? [...scoring.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, value]) => plain(value!)) : []
  const rosterGameLimits = /<th[^>]*>\s*(?:Min|Max) GP\s*<\/th>/i.test(html)
  const goalieMinimum = seasonRequirements.find((row) => /^Games Played - Goalies \d+ None$/i.test(row))
  const constrained = seasonRequirements.filter((row) => /\s(?:\d+|None)\s+(?:\d+|None)$/i.test(row))
  const verifiedPenalty = countScope === 'season'
    ? /All averaged skater stats.{0,180}goalie stats.{0,180}are lost for the entire season/i.test(text)
    : countScope === 'matchup' && /get a loss for each averaged skater stat.{0,180}goalie stat.{0,180}whose minimum has not been met, for the scoring period/i.test(text)
  const minimum = goalieMinimum && constrained.length === 1 && verifiedPenalty
    ? { stat: 'g_start' as const, count: Number(/\d+/.exec(goalieMinimum)?.[0]), categories: ['nhl_gaa', 'nhl_sv_pct'],
      ...(countScope === 'matchup' ? { scope: 'matchup' as const } : {}) } : null
  const hasTeamLimits = scoring && /Team Minimum and Maximum Requirements/i.test(plain(scoring))
  const lineupLimitsKnown = Boolean(scoring && /Scoring Category/i.test(plain(scoring)) && !rosterGameLimits &&
    (!hasTeamLimits || (minimum && !/Prorate Min\/Max according to period length:\s*Yes/i.test(plain(scoring)))))
  return {
    standings,
    matchupCategories: matchupCategories?.every((name): name is string => name != null) ? matchupCategories : null,
    // Regular-season head-to-head can also tie. Only an explicit seed tiebreak supports that fallback.
    higherSeedWins: playoffRule?.length === 1 && /^(higher|highest) (playoff )?seed( wins)?$/i.test(playoffRule[0]!) ||
      playoffRule?.length === 2 && playoffRule[0] === 'Head-to-head record vs. all teams tied with' && /^(higher|highest) (playoff )?seed( wins)?$/i.test(playoffRule[1]!),
    playoffHeadToHead: playoffRule?.[0] === 'Head-to-head record vs. all teams tied with',
    bracket,
    lineupMode: mode === 'Daily' ? 'daily' as const : /^Weekly(?: every (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))?$/.test(mode) ? 'weekly' as const : null,
    lineupLimitsKnown, minimum: lineupLimitsKnown ? minimum : null,
  }
}


export function fantraxTradeRulesCacheKey(sourceLeagueId: string, season: number) {
  return 'fantrax:trade-rules:v1:' + season + ':' + sourceLeagueId
}

export async function readFantraxCategoryRulesSummary(sourceLeagueId: string, season: number) {
  const cacheKey = fantraxTradeRulesCacheKey(sourceLeagueId, season)
  try {
    const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true, expiresAt: true } })
    if (!row || row.expiresAt <= new Date()) return null
    return row.data as ReturnType<typeof parseFantraxCategoryRulesSummary> | null
  } catch {
    return null
  }
}
