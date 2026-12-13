/**
 * Per-user (and IP) rate limiting for AI endpoints.
 * Uses existing consumeRateLimit with scope "ai" and configurable action.
 */

import { consumeRateLimit, getClientIp, type RateLimitResult } from '@/lib/rate-limit'
import { consumeSharedRateLimit } from '@/lib/security/sharedRateLimit'
import { captureException } from '@/lib/error-tracking/capture'
import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import type { AiProtectionAction } from './config'
import { getAiActionConfig } from './config'

export type AiRateLimitResult = RateLimitResult & { allowed: boolean }

/**
 * Run rate limit for an AI action. Prefer userId (or sleeperUsername) so limits are per user;
 * fall back to IP when unauthenticated.
 */
export function checkAiRateLimit(
  req: NextRequest,
  action: AiProtectionAction,
  options: {
    userId?: string | null
    sleeperUsername?: string | null
    /** Override config; optional. */
    maxRequests?: number
    windowMs?: number
    includeIpInKey?: boolean
  } = {}
): AiRateLimitResult {
  const config = getAiActionConfig(action)
  const ip = getClientIp(req)
  const userPart = options.userId?.trim() || options.sleeperUsername?.trim()?.toLowerCase() || null
  const rl = consumeRateLimit({
    scope: 'ai',
    action,
    sleeperUsername: userPart ?? undefined,
    ip,
    maxRequests: options.maxRequests ?? config.maxRequests,
    windowMs: options.windowMs ?? config.windowMs,
    includeIpInKey: options.includeIpInKey ?? true,
  })
  return { ...rl, allowed: rl.success }
}

// ── Shared limits (work order 2026-12-12 §7.2) ──────────────────────────────────────────────────

/**
 * The same per-user (and IP) limit as `checkAiRateLimit`, counted in the shared store
 * (lib/security/sharedRateLimit.ts: Upstash or the BullMQ Redis, with an in-process floor), so it
 * holds across replicas and survives deploys. Fixed window of `windowMs`.
 */
export async function checkAiRateLimitShared(
  req: NextRequest,
  action: AiProtectionAction,
  options: {
    userId?: string | null
    sleeperUsername?: string | null
    maxRequests?: number
    windowMs?: number
    includeIpInKey?: boolean
  } = {}
): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number; resetTimeMs: number }> {
  const config = getAiActionConfig(action)
  const max = Math.max(1, Math.floor(options.maxRequests ?? config.maxRequests))
  const windowMs = Math.max(1000, Math.floor(options.windowMs ?? config.windowMs))
  const windowSec = Math.ceil(windowMs / 1000)
  const userPart = options.userId?.trim() || options.sleeperUsername?.trim()?.toLowerCase() || 'anonymous'
  const ip = getClientIp(req) || 'unknown'
  const includeIp = options.includeIpInKey ?? true
  const key = includeIp ? `ai:${action}:user:${userPart}:ip:${ip}` : `ai:${action}:user:${userPart}`
  const now = Date.now()
  const resetTimeMs = (Math.floor(now / windowMs) + 1) * windowMs
  const r = await consumeSharedRateLimit(key, max, windowSec)
  return {
    allowed: r.success,
    remaining: Math.max(0, max - r.count),
    retryAfterSec: r.success ? 0 : Math.max(1, Math.ceil((resetTimeMs - now) / 1000)),
    resetTimeMs,
  }
}

/** Default ceiling: about 150x the AI volume measured on 2026-12-12 (474 calls in 14 days). */
export const AI_PLATFORM_DAILY_CEILING_DEFAULT = 5000

function platformCeiling(): number {
  const raw = Number(process.env.AI_PLATFORM_DAILY_CALL_CEILING)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : AI_PLATFORM_DAILY_CEILING_DEFAULT
}

let alertedDay: string | null = null

/**
 * One platform-wide budget of AI requests per UTC day, shared by every user and replica. It is a
 * spend ceiling expressed in calls: AF stores no token-level billing (lib/ai/aiUsageMonitor.ts), so
 * a dollar figure here would be an estimate pretending to be a meter. Crossing it raises ONE alert
 * per process per day through the error tracker. `AI_PLATFORM_DAILY_CALL_CEILING` overrides it.
 */
export async function checkAiPlatformCeiling(
  action: AiProtectionAction,
  now = new Date(),
): Promise<{ allowed: boolean; count: number; limit: number; retryAfterSec: number }> {
  const day = now.toISOString().slice(0, 10)
  const limit = platformCeiling()
  const r = await consumeSharedRateLimit(`ai-platform:${day}`, limit, 26 * 3600)
  const nextDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  const retryAfterSec = Math.max(60, Math.ceil((nextDay - now.getTime()) / 1000))
  if (!r.success && alertedDay !== day) {
    alertedDay = day
    captureException(new Error(`AI platform daily ceiling reached: ${r.count} of ${limit} requests on ${day}`), {
      context: 'ai_platform_ceiling',
      path: `ai:${action}`,
    })
  }
  return { allowed: r.success, count: r.count, limit, retryAfterSec }
}

/** Every AI refusal, one structured line. The user id is hashed; no message text is logged. */
export function logAiRefusal(args: {
  action: AiProtectionAction
  reason: 'per_user_rate_limit' | 'platform_daily_ceiling' | 'insufficient_tokens'
  userId?: string | null
  count?: number
  limit?: number
}): void {
  const user = args.userId ? createHash('sha256').update(args.userId).digest('hex').slice(0, 12) : 'anonymous'
  console.warn('[ai-refusal]', JSON.stringify({ action: args.action, reason: args.reason, user, count: args.count, limit: args.limit }))
}

export function __resetAiCeilingAlertForTests(): void {
  alertedDay = null
}
