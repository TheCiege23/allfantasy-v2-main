import 'server-only'
import { createHash } from 'node:crypto'
import { isAiSpendEnabled } from './aiSpendGuard'
import { reserveHostedCall } from './hostedModelBudget'
import { canUseCompactWriter } from './chimmyCostPolicy'
import { recordLlmCall } from '@/lib/telemetry/llm-usage'
import { providerTokens } from '@/lib/telemetry/providerTokens'
import { AI_CACHE_TTL, getCachedAiAnswer, setCachedAiAnswer } from './aiCache'

export type WriteTask = {
  messages: Array<{ role: 'user' | 'system' | 'assistant'; content: string }>
  maxTokens: number
  userId: string
  leagueId?: string | null
  feature: string
  json?: boolean
}
type SmallAnswer = { text: string; model: string; provider: 'huggingface' | 'openai' }
const model = 'Qwen/Qwen3.5-9B:deepinfra'
const inFlight = new Map<string, Promise<SmallAnswer | null>>()
let retryAfter = 0

/** A single attempt. The caller owns its existing fallback and entitlement checks. */
async function qwen(task: WriteTask): Promise<SmallAnswer | null> {
  if (Date.now() < retryAfter) return null
  const key = await reserveHostedCall('text')
  if (!key) return null
  const { maxTokens, feature, userId, leagueId } = task
  const start = Date.now()
  let usage: ReturnType<typeof providerTokens>
  let ok = false
  try {
    const response = await fetch('https://router.huggingface.co/v1/chat/completions', {
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6500),
      body: JSON.stringify({
        model, messages: task.messages, max_tokens: maxTokens, stream: false,
        temperature: 0.35, reasoning: { enabled: false },
        ...(task.json ? { response_format: { type: 'json_object' } } : {}),
      }),
    })
    if (!response.ok) {
      retryAfter = Date.now() + ([401, 402, 403, 429].includes(response.status) ? 300000 : 30000)
      return null
    }
    const data = await response.json()
    usage = providerTokens(data.usage)
    const choice = data.choices?.[0]
    const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : ''
    if (choice?.finish_reason !== 'stop' || !valid(text, task)) return null
    ok = true
    return { text, model, provider: 'huggingface' }
  } catch {
    retryAfter = Date.now() + 30000
    return null
  } finally {
    recordLlmCall({ feature, provider: 'huggingface', model, userId, leagueId, usage, maxTokens, ok, durationMs: Date.now() - start })
  }
}

function valid(text: string, task: WriteTask) {
  if (!text || text.length > 2800 || /<think|https?:\/\/|@(?:everyone|global|here)\b/i.test(text)) return false
  if (task.json) {
    try { return !!JSON.parse(text)?.text?.trim() } catch { return false }
  }
  return true
}

async function compact(task: WriteTask): Promise<SmallAnswer | null> {
  const hosted = await qwen(task)
  if (hosted || task.feature !== 'chimmy_quick_writer') return hosted
  // For generic requests only. No private league data or history is sent.
  const { openaiChatText } = await import('@/lib/openai-client')
  const { resolveOpenAIModel } = await import('./providerProfiles')
  const { feature, messages, maxTokens, userId, leagueId } = task
  const model = resolveOpenAIModel('cheap')
  const start = Date.now()
  const result = await openaiChatText({ messages, maxTokens, model, temperature: 0.35, signal: AbortSignal.timeout(6000) })
  const ok = result.ok && result.finishReason === 'stop' && valid(result.text, task)
  if (!result.ok || !result.cacheHit) recordLlmCall({ feature, provider: 'openai', model, userId, leagueId, maxTokens,
    ok, usage: result.ok ? result.usage : null, durationMs: Date.now() - start })
  return result.ok && ok ? { text: result.text.trim(), provider: 'openai', model } : null
}

/** Only stable, self-contained prompts are eligible. Never cache live tools or decisions. */
export async function economyWrite(task: WriteTask, reuse = false): Promise<SmallAnswer | null> {
  if (!isAiSpendEnabled() || process.env.CHIMMY_ECONOMY === 'off' || !task.userId ||
      !canUseCompactWriter(task.messages.map(m => m.content).join('\n'))) return null
  const key = 'chimmy-write:' + createHash('sha256').update(JSON.stringify([2, model, task])).digest('hex')
  const existing = inFlight.get(key)
  if (existing) return existing
  if (inFlight.size >= 100) return null
  const job = (async () => {
    if (reuse && AI_CACHE_TTL.chimmy > 0) {
      const saved = await getCachedAiAnswer(key)
      if (saved) {
        try {
          const parsed = JSON.parse(saved)
          if (typeof parsed.text === 'string' && valid(parsed.text, task) && ['huggingface', 'openai'].includes(parsed.provider)) return parsed as SmallAnswer
        } catch { /* ignore malformed entries */ }
      }
    }
    const answer = await compact(task)
    if (reuse && answer && AI_CACHE_TTL.chimmy > 0) await setCachedAiAnswer(key, JSON.stringify(answer), AI_CACHE_TTL.chimmy)
    return answer
  })().catch(() => null).finally(() => { inFlight.delete(key) })
  inFlight.set(key, job)
  return job
}
