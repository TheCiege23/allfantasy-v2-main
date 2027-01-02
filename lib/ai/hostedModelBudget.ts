import 'server-only'
import { isAiSpendEnabled } from '@/lib/ai/aiSpendGuard'
import { consumeDailyLimit } from '@/lib/rate-limit-daily'

// Single production-wide daily counter per workload. Fail closed on storage errors.
export async function reserveHostedCall(kind: 'text' | 'image') {
  const key = process.env.HF_TOKEN?.trim()
  if (!key || !isAiSpendEnabled() || process.env.CHIMMY_ECONOMY === 'off') return null
  const configured = kind === 'image' ? process.env.CHIMMY_HF_IMAGES_PER_DAY : process.env.CHIMMY_HF_TEXT_PER_DAY
  const cap = Number(configured ?? (kind === 'image' ? 25 : 1500))
  if (!Number.isSafeInteger(cap) || cap < 1) return null
  const reserved = await consumeDailyLimit({ provider: 'huggingface', endpoint: kind, callsLimit: cap }).catch(() => null)
  return reserved?.success ? key : null
}
