/**
 * Anonymous smoke check for a running AllFantasy instance. Does not submit a
 * message, read a user's data or consume tokens. Use --strict-freshness to fail
 * on the legacy cache flag (which covers more than the selected live rows).
 */
const url = new URL(process.argv[2] || 'http://localhost:3000')
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
  throw new Error('Supply an application origin without credentials')
}
const strict = process.argv.includes('--strict-freshness')
const sports = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER']
const results = []

async function check(path, inspect) {
  try {
    const response = await fetch(new URL(path, url.origin), { signal: AbortSignal.timeout(15000) })
    const data = await response.json().catch(() => null)
    const { ok, ...summary } = inspect(response.status, data)
    results.push({ path, status: response.status, ok, ...summary })
    if (!ok) process.exitCode = 1
  } catch (error) {
    results.push({ path, ok: false, reason: error.name })
    process.exitCode = 1
  }
}

await check('/api/health', (status, data) => ({
  ok:
    status === 200 &&
    data?.ok === true &&
    data.database?.connected === true &&
    data.env?.features?.aiProviders === true,
}))
await check('/api/chat/chimmy', (status) => ({ ok: status === 401 }))
for (const sport of sports) {
  await check('/api/sports/live-scores?sport=' + sport.toLowerCase(), (status, data) => ({
    ok:
      status === 200 &&
      data?.sport === sport &&
      Array.isArray(data.scores) &&
      data.scores.length === data.count &&
      (!strict || data.isStale === false),
    rows: data?.count,
    cacheStale: data?.isStale,
    lastSync: data?.lastSyncedAt,
    live: data?.hasLiveGames,
  }))
}
console.table(results)
console.log('Counts cover the cache window. An empty response does not certify a day without games.')
