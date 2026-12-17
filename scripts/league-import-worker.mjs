// Dedicated, supervised Node process. Do not pass browser cookies or user identifiers.
import { setTimeout as sleep } from 'node:timers/promises'

const origin = new URL(process.env.AF_IMPORT_ORIGIN)
const secret = process.env.IMPORT_WORKER_SECRET?.trim()
if (!secret || (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))) {
  throw new Error('Set IMPORT_WORKER_SECRET and a trusted HTTPS AF_IMPORT_ORIGIN')
}
const mode = process.env.AF_IMPORT_WORKER_MODE ?? 'process'
if (!['verify', 'process'].includes(mode)) throw new Error('Invalid AF_IMPORT_WORKER_MODE')
const verify = mode === 'verify'
const endpoint = new URL(verify ? '/api/leagues/import/batches' : '/api/leagues/import/commit', origin)
let stop = false
process.once('SIGTERM', () => { stop = true })
process.once('SIGINT', () => { stop = true })
while (!stop) {
  let delay = verify ? 60000 : 5000
  try {
    const res = await fetch(endpoint, {
      method: 'PATCH', redirect: 'error', headers: { authorization: 'Bearer ' + secret },
      signal: AbortSignal.timeout(verify ? 15000 : 540000),
    })
    if (!res.ok) {
      console.error('League import worker HTTP status', res.status)
      throw new Error()
    }
    const result = await res.json()
    if (verify) {
      const time = Date.parse(result.checkedAt)
      if (result.mode !== 'verify' || !Number.isFinite(time) || Math.abs(Date.now() - time) > 30000 ||
          typeof result.enrollmentEnabled !== 'boolean') throw new Error()
      console.log('Import verification heartbeat', new Date(time).toISOString(), 'enrollment:', result.enrollmentEnabled)
    } else {
      delay = result.worked ? 400 : 3000
    }
  } catch {
    console.error(verify ? 'Import verification failed' : 'League import worker could not complete a tick')
  }
  if (!stop) await sleep(delay)
}
