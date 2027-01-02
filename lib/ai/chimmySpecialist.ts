import 'server-only'
import { isAiSpendEnabled } from './aiSpendGuard'

/** CPU-only worker. Never forward cookies, uploaded files or credentials. */
export async function specialist(op: 'rank' | 'extract' | 'write', payload: { text: string; rules?: string[] }, signal?: AbortSignal) {
  if (!isAiSpendEnabled() || process.env.CHIMMY_ECONOMY === 'off') return null
  const deadline = AbortSignal.timeout(op === 'rank' ? 12000 : 60000)
  try {
    const response = await fetch('http://chimmy-specialists.railway.internal:8080/' + op, {
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Chimmy-Internal': '1' },
      body: JSON.stringify(payload),
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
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
