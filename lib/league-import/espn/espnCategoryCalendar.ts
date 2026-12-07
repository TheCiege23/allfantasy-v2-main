const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : Object.values(object(value))
const dayMs = 86_400_000
const easternDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })

/** ESPN MLB matchup Period IDs and daily pro-game scoring IDs are separate namespaces. */
export function parseEspnCategoryCalendar(proResponse: unknown, league: unknown) {
  const data = object(proResponse)
  const metadata = object(league)
  const status = object(metadata.status)
  const scores = new Map<number, Set<number>>()
  for (const proTeam of list(data.proTeams ?? data.proTeamSchedules)) {
    for (const [id, games] of Object.entries(object(object(proTeam).proGamesByScoringPeriod))) {
      const period = Number(id)
      if (!Number.isInteger(period) || period < 1) continue
      for (const game of list(games)) {
        const date = object(game).date
        if (typeof date !== 'number' || date < 946684800000 || date > 4102444800000) continue
        const day = Date.parse(easternDate.format(date))
        if (!Number.isFinite(day)) continue
        const unique = scores.get(period) ?? new Set<number>()
        unique.add(day)
        scores.set(period, unique)
      }
    }
  }
  const offsets = new Set([...scores].flatMap(([id, days]) => [...days].map((day) => day - id * dayMs)))
  if (offsets.size !== 1 || scores.size < 2) return []
  const offset = [...offsets][0]!
  const day = (period: number) => new Date(offset + period * dayMs).toISOString().slice(0, 10)
  const first = Number(status.firstScoringPeriod)
  const last = Number(status.finalScoringPeriod)
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last - first > 365) return []

  const settings = object(metadata.settings)
  const scoringType = object(settings.scoringSettings).scoringType
  if (scoringType === 'ROTO' && ['INDIVIDUAL_GAME', 'FIRSTGAME_DAY'].includes(String(object(settings.rosterSettings).lineupLocktimeType))) {
    return Array.from({ length: Math.ceil((last - first + 1) / 7) }, (_, index) => ({
      week: index + 1, startDay: day(first + index * 7), endDay: day(Math.min(last, first + index * 7 + 6)),
    }))
  }

  const byWeek = new Map<number, Set<number>>()
  for (const entry of list(metadata.schedule)) {
    const matchup = object(entry)
    const week = Number(matchup.matchupPeriodId)
    if (!Number.isInteger(week) || week < 1 || week > 100) continue
    const days = byWeek.get(week) ?? new Set<number>()
    for (const side of [object(matchup.home), object(matchup.away)]) {
      for (const key of Object.keys(object(side.pointsByScoringPeriod))) {
        const period = Number(key)
        if (Number.isInteger(period) && period >= first && period <= last) days.add(period)
      }
    }
    if (days.size) byWeek.set(week, days)
  }
  const periods = [...byWeek].sort(([a], [b]) => a - b).map(([week, ids]) => ({ week, ids: [...ids].sort((a, b) => a - b) }))
  return periods.flatMap(({ week, ids }, index) => {
    const start = ids[0]!
    const end = ids.at(-1)!
    // Require complete boundaries. A live or future matchup often carries only some days.
    const previous = periods[index - 1]
    const next = periods[index + 1]
    if (ids.length !== end - start + 1 || (previous ? previous.week !== week - 1 || previous.ids.at(-1) !== start - 1 : start !== first) ||
      (next ? next.week !== week + 1 || next.ids[0] !== end + 1 : end !== last)) return []
    return [{ week, startDay: day(start), endDay: day(end) }]
  })
}
