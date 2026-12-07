const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** ESPN exposes the innings threshold but does not enumerate which scored stats it disqualifies. */
export function readEspnCategoryPitchingQualification(input: unknown) {
  const data = record(input)
  const scoring = record(record(data.settings).scoringSettings)
  const minimum = record(scoring.statQualificationMinimum)
  const outs = minimum.limitValue
  const currentWeek = record(data.status).currentMatchupPeriod
  if (minimum.statId !== 34 || typeof outs !== 'number' || !Number.isSafeInteger(outs) || outs <= 0 ||
    typeof currentWeek !== 'number' || !Array.isArray(data.schedule) || !Array.isArray(scoring.scoringItems) ||
    !/CATEGOR/i.test(String(scoring.scoringType ?? ''))) return null
  const ids = [...new Set(scoring.scoringItems.map((item) => String(record(item).statId)))]
  if (!ids.length || ids.length > 100 || ids.some((id) => !/^\d{1,4}$/.test(id))) return null
  const settled = data.schedule.flatMap((value) => {
    const row = record(value)
    return typeof row.matchupPeriodId === 'number' && row.matchupPeriodId < currentWeek
      ? [record(record(record(row.home).cumulativeScore).scoreByStat), record(record(record(row.away).cumulativeScore).scoreByStat)] : []
  })
  const below: Record<string, unknown>[] = []
  const above: Record<string, unknown>[] = []
  for (const row of settled) {
    const value = record(row['34']).score
    if (typeof value !== 'number' || value < 0 || !Number.isFinite(value)) continue
    const qualificationGroup = value < outs ? below : above
    qualificationGroup.push(row)
  }
  if (below.length < 2 || above.length < 2) return null
  const affected: string[] = []
  for (const id of ids) {
    const qualified = above.map((row) => record(row[id]).ineligible)
    const unqualified = below.map((row) => record(row[id]).ineligible)
    if (qualified.some((flag) => flag !== false) || unqualified.some((flag) => typeof flag !== 'boolean')) return null
    if (unqualified.every((flag) => flag === true)) affected.push(id)
    else if (unqualified.some(Boolean)) return null
  }
  return affected.length ? { outs, categories: affected } : null
}
