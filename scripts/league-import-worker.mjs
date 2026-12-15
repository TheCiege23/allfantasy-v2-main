// Dedicated, supervised Node process. Do not pass browser cookies or user identifiers.
import { setTimeout as sleep } from 'node:timers/promises'

const origin = new URL(process.env.AF_IMPORT_ORIGIN)
const secret = process.env.IMPORT_WORKER_SECRET?.trim()
if (!secret || (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))) {
  throw new Error('Set IMPORT_WORKER_SECRET and a trusted HTTPS AF_IMPORT_ORIGIN')
}
let stop = false
process.once('SIGTERM', () => { stop = true })
process.once('SIGINT', () => { stop = true })
while (!stop) {
  let delay = 5000
  try {
    const res = await fetch(new URL('/api/leagues/import/commit', origin), {
      method: 'PATCH', redirect: 'error', headers: { authorization: 'Bearer ' + secret },
      signal: AbortSignal.timeout(540000),
    })
    if (!res.ok) throw new Error()
    delay = (await res.json()).worked ? 400 : 3000
  } catch {
    console.error('League import worker could not complete a tick')
  }
  if (!stop) await sleep(delay)
}
