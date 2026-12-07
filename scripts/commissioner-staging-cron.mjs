const stagingOrigin = 'https://allfantasy-ux-preview-staging.up.railway.app'
const secret = process.env.COMMISSIONER_STAGING_CRON_SECRET
if (process.env.RAILWAY_ENVIRONMENT_NAME !== 'staging' || !secret || secret.length < 32) {
  console.error('Commissioner staging cron requires its staging environment and credential.')
  process.exit(1)
}
try {
  const response = await fetch(stagingOrigin + '/api/cron/commissioner-staging', {
    method: 'POST', headers: { Authorization: 'Bearer ' + secret },
    signal: AbortSignal.timeout(40000), redirect: 'error',
  })
  const report = await response.json()
  console.log(JSON.stringify({ cron: 'commissioner-staging', status: response.status,
    leagues: report.leagues, parity: report.parity, storiesPosted: report.story?.posted,
    storiesPreviouslyPosted: report.story?.alreadyPosted, error: response.ok ? undefined : report.error || 'job failed' }))
  if (!response.ok) process.exitCode = 1
} catch {
  console.error('Commissioner staging cron could not reach its staging endpoint.')
  process.exitCode = 1
}
