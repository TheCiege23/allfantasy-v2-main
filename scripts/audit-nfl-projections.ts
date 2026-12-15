/**
 * Internal diagnostic. Run with a read-only database connection.
 * node --conditions=react-server --import tsx scripts/audit-nfl-projections.ts <league-id> [--corroborate]
 * No provider calls, simulation writes, team identifiers or roster changes.
 */

async function main() {
  const id = process.argv[2]?.trim()
  if (id === '--help') {
    console.log('node --conditions=react-server --import tsx scripts/audit-nfl-projections.ts <league-id> [--corroborate]')
    return
  }
  if (!id || id.startsWith('-')) throw new Error('Missing league')
  const { readPlayerStudy } = await import('../lib/core/forecast/readPlayerStudy')
  const study = await readPlayerStudy(id, process.argv.includes('--corroborate'))
  if (!study) {
    console.log(JSON.stringify({ status: 'unavailable' }))
    return
  }
  const { season, week, counts, conflicts, missing, teams } = study
  const unfilled: Record<string, number> = {}
  for (const slot of missing) unfilled[slot] = (unfilled[slot] ?? 0) + 1
  console.log(JSON.stringify({ season, week, counts, conflicts, unfilled, complete: !!teams,
    ...(study.recovery && { recovery: study.recovery }) }))
}

main().catch(() => {
  console.error('Could not validate projections. Check the league ID and read-only connection.')
  process.exitCode = 1
})
