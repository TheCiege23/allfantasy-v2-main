const row = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const teamId = (value: unknown) => /^\d+$/.test(String(value ?? '')) ? String(value) : null

/** Keep only the host's season-scoped bracket evidence. Qualification and consolation are resolved by the reader. */
export function readEspnCategoryPlayoff(source: unknown) {
  const league = row(source)
  const status = row(league.status)
  const settings = row(league.settings)
  const scoring = row(settings.scoringSettings)
  const schedule = row(settings.scheduleSettings)
  const season = Number(league.seasonId)
  const firstWeek = Number(schedule.matchupPeriodCount) + 1
  const currentWeek = Number(status.currentMatchupPeriod)
  const fieldSize = Number(schedule.playoffTeamCount)
  const scoringType = String(scoring.scoringType ?? '')
  const points = /^(H2H_)?POINTS$/i.test(scoringType)
  if ((!points && !/CATEGOR/i.test(scoringType)) || !Number.isInteger(season) ||
    !Number.isInteger(firstWeek) || firstWeek < 2 || !Number.isInteger(currentWeek) || currentWeek < firstWeek ||
    !Number.isInteger(fieldSize) || fieldSize < 2 || fieldSize > 32) return null

  const seeds = rows(league.teams).flatMap((team) => {
    const record = row(team)
    const id = teamId(record.id)
    const seed = Number(record.playoffSeed)
    return id && Number.isInteger(seed) && seed >= 1 && seed <= fieldSize ? [{ id, seed }] : []
  })
  if (seeds.length !== fieldSize || new Set(seeds.map(({ id }) => id)).size !== fieldSize ||
    new Set(seeds.map(({ seed }) => seed)).size !== fieldSize) return null

  const games = rows(league.schedule).flatMap((raw) => {
    const game = row(raw)
    const week = Number(game.matchupPeriodId)
    const id = teamId(game.id)
    const home = teamId(row(game.home).teamId)
    const away = teamId(row(game.away).teamId)
    const tier = typeof game.playoffTierType === 'string' ? game.playoffTierType : null
    const winner = typeof game.winner === 'string' ? game.winner : null
    if (!id || !Number.isInteger(week) || week < firstWeek || week > firstWeek + 7 ||
      (tier && tier !== 'WINNERS_BRACKET')) return []
    const underway = week === currentWeek && [game.home, game.away].some((side) => {
      const data = row(side)
      if (points) return [data.totalPoints, ...Object.values(row(data.pointsByScoringPeriod))]
        .some((score) => typeof score === 'number' && Number.isFinite(score) && score !== 0)
      return Number(data.gamesPlayed) > 0 || Object.values(row(row(data.cumulativeScore).scoreByStat))
        .some((stat) => typeof row(stat).score === 'number' && row(stat).score !== 0)
    })
    return [{ id, week, home, away, winner, next: teamId(game.nextMatchupId), tier, underway }]
  })
  return { season, firstWeek, currentWeek, fieldSize, seeds, games, edited: status.isPlayoffMatchupEdited === true }
}
