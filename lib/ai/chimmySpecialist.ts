import 'server-only'
import { isAiSpendEnabled } from './aiSpendGuard'
import { setTimeout as pause } from 'node:timers/promises'

const origin = 'http://chimmy-specialists.railway.internal:8080'

/**
 * A sleeping worker can take longer to start than the HTTP client's connect timeout.
 * Retry only a bodyless health check. Never replay a job or send notes to wake a worker.
 */
async function ready(signal: AbortSignal) {
  const budget = AbortSignal.any([signal, AbortSignal.timeout(26000)])
  for (const delay of [0, 450, 1300, 2500, 4000, 6000]) {
    if (budget.aborted) return false
    if (delay) await pause(delay, undefined, { signal: budget })
    try {
      const status = await fetch(origin + '/health', {
        method: 'GET', cache: 'no-store', redirect: 'error', signal: budget,
      })
      await status.body?.cancel()
      return status.status === 200
    } catch {
      if (budget.aborted) return false
    }
  }
  return false
}

/** CPU-only worker. Never forward cookies, uploaded files or credentials. */
export async function specialist(op: 'rank' | 'extract' | 'write', payload: { text: string; rules?: string[] }, signal?: AbortSignal) {
  if (!isAiSpendEnabled() || process.env.CHIMMY_ECONOMY === 'off') return null
  // Keep the existing short ranking budget so MiniLM can take over on a cold start.
  const deadline = AbortSignal.timeout(op === 'rank' ? 12000 : 82000)
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline
  try {
    if (!await ready(abort) || abort.aborted || !isAiSpendEnabled()) return null
    const response = await fetch(origin + '/' + op, {
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Chimmy-Internal': '1' },
      body: JSON.stringify(payload),
      signal: abort,
    })
    if (!response.ok) return null
    return await response.json() as {
      indices?: number[]
      text?: string
      entities?: Array<{ text: string; label: string }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
  } catch { return null }
}

export function rankedRules(rules: string[], indices?: number[]) {
  if (!Array.isArray(indices) || !indices.length || indices.length > 3 || new Set(indices).size !== indices.length ||
      indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= rules.length)) return null
  return indices.map(index => rules[index]).join('\n\n')
}
