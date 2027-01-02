// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { costLane, canUseCompactWriter } from '@/lib/ai/chimmyCostPolicy'
import { directFact, opponentQuestion } from '@/lib/chimmy/directLeagueFacts'
import { describeLeague } from '@/lib/create-league-v2/describeLeague'
import { aggregateCosts } from '@/lib/telemetry/chimmyCosts'
import { measured, providerTokens } from '@/lib/telemetry/providerTokens'
import { rankedRules } from '@/lib/ai/chimmySpecialist'
import { economyWrite } from '@/lib/ai/economyWriter'
import { artPrompt } from '@/lib/ai/chimmyArt'
import { reserveHostedCall } from '@/lib/ai/hostedModelBudget'
import type { ChimmyLeagueSnapshot } from '@/lib/chimmy/chimmy-league-snapshot'

const { quota, meter, entries } = vi.hoisted(() => ({ quota: vi.fn(), meter: vi.fn(), entries: new Map<string,string>() }))
vi.mock('@/lib/rate-limit-daily', () => ({ consumeDailyLimit: quota }))
vi.mock('@/lib/telemetry/llm-usage', () => ({ recordLlmCall: meter }))
vi.mock('@/lib/ai/aiCache', () => ({
  AI_CACHE_TTL: { chimmy: 60 },
  getCachedAiAnswer: async (k: string) => entries.get(k) ?? null,
  setCachedAiAnswer: async (k: string, value: string) => { entries.set(k, value) },
}))
const http = vi.fn()
beforeEach(() => {
  vi.stubEnv('HF_TOKEN', 'test')
  vi.stubEnv('AI_FEATURES_ENABLED', 'true')
  vi.stubEnv('CHIMMY_ECONOMY', 'on')
  vi.stubGlobal('fetch', http)
  quota.mockResolvedValue({ success: true })
})
afterEach(() => {
  entries.clear()
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('bounded Chimmy work', () => {
  it('only bypasses tools for whole independent questions', () => {
    expect(costLane('What is FAAB?')).toBe('writer')
    expect(costLane('Write a friendly league welcome message')).toBe('writer')
    expect(costLane('Show my league standings')).toBe('standard')
    for (const q of ['Should I drop my QB?', 'Analyze this trade', 'What is FAAB and how much should I bid?',
        'What about his injury?', 'Compare these draft picks', 'Submit this lineup', 'Give me a detailed strategy for my league']) {
      expect(costLane(q)).toBe('premium')
    }
    expect(canUseCompactWriter('my email is me@example.com')).toBe(false)
  })
  it('does not infer private facts or answer a second clause', () => {
    const league = { leagueSize: 12, scoring: 'PPR', season: 2026 } as ChimmyLeagueSnapshot
    expect(directFact('How many teams in my league?', null, false)).toBeNull()
    expect(directFact('How many teams in my league?', league, false)).toContain('12')
    expect(directFact('How many teams in my league and who should I trade?', league, false)).toBeNull()
    expect(directFact('¿Qué formato de puntuación usamos?', league, true)).toContain('PPR')
    expect(opponentQuestion('Who do I play next?')).toBe(true)
    expect(opponentQuestion('Who do I play next week?')).toBe(true)
    expect(opponentQuestion('Who do I play next and how can I win?')).toBe(false)
  })
  it('keeps unknown billing data distinct from a free cache hit', () => {
    expect(providerTokens({})).toBeUndefined()
    expect(measured(undefined, true)).toEqual({ cacheHit: true, tokensUsed: 0 })
    expect(measured(providerTokens({ prompt_tokens: 120, completion_tokens: 45, prompt_tokens_details: { cached_tokens: 30 } })))
      .toMatchObject({ tokensUsed: 165, usage: { inputTokens: 120, outputTokens: 45, cacheReadTokens: 30 } })
  })
  it('prices cache reads once and flags incomplete, failed and unknown provider usage', () => {
    const sample = { kind: 'llm_call', provider: 'openai', model: 'gpt-4o-mini-2024-07-18',
      inputTokens: 1000, cacheReadTokens: 600, outputTokens: 10 }
    const row = { tool: 'test', ok: true, meta: sample }
    const [claude, gpt, worker] = aggregateCosts([
      row, { ...row, ok: false, meta: { ...sample, inputTokens: null } },
      { ...row, meta: { ...sample, provider: 'anthropic', model: 'claude-sonnet-5', cacheWriteTokens: 50 } },
      { ...row, meta: { ...sample, provider: 'railway', model: 'local' } },
      { ...row, meta: null },
    ])
    expect(claude.input).toBe(1650)
    expect(claude.cost).toBeCloseTo((2000 + 120 + 125 + 100) / 1e6, 9)
    expect(gpt).toMatchObject({ calls: 2, priced: 1, failed: 1, measured: 1, input: 1000, cached: 600 })
    expect(gpt.cost).toBeCloseTo((60 + 45 + 6) / 1e6, 9)
    expect(worker).toMatchObject({ measured: 1, priced: 0 })
    expect(aggregateCosts([{ ...row, tool: null, ok: null }])[0])
      .toMatchObject({ feature: 'Unattributed', calls: 1, failed: 0 })
  })
  it('only reorders supplied rules and only generates preset art prompts', () => {
    expect(rankedRules(['one', 'two'], [1, 0])).toBe('two\n\none')
    expect(rankedRules(['one'], [12])).toBeNull()
    expect(artPrompt(2, 1)).toContain('bear')
    expect(artPrompt(-1, 1)).toBeNull()
  })
  it('extracts league setup without submitting or guessing ambiguous selections', () => {
    expect(describeLeague('12-team NFL redraft, snake draft, PPR')).toEqual({
      sport: 'NFL', format: 'redraft', draft: 'snake', count: 12, scoring: 'ppr',
    })
    expect(describeLeague('NBA, 10 equipos, dynasty')).toMatchObject({ sport: 'NBA', count: 10 })
    expect(describeLeague('NFL or NBA dynasty 12 teams')).toBeNull()
    expect(describeLeague('12 teams')).toBeNull()
  })
  it('requires the global switch, key and durable headroom', async () => {
    vi.stubEnv('AI_FEATURES_ENABLED', 'false')
    expect(await reserveHostedCall('text')).toBeNull()
    vi.stubEnv('AI_FEATURES_ENABLED', 'true')
    vi.stubEnv('HF_TOKEN', '')
    expect(await reserveHostedCall('image')).toBeNull()
    expect(quota).not.toHaveBeenCalled()
    vi.stubEnv('HF_TOKEN', 'test')
    quota.mockResolvedValueOnce({ success: false }).mockRejectedValueOnce(Error('offline'))
    expect(await reserveHostedCall('image')).toBeNull()
    expect(await reserveHostedCall('text')).toBeNull()
    expect(http).not.toHaveBeenCalled()
  })
  it('shares a paid request only for identical authorized inputs and meters the actual call', async () => {
    http.mockImplementation(async () => Response.json({
      choices: [{ message: { content: 'A short headline' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 9 },
    }))
    const task = { feature: 'career_weekly_story_headline', messages: [{ role: 'user' as const, content: 'Week 1' }],
      userId: 'reader', leagueId: 'first', maxTokens: 80 }
    const [a, b] = await Promise.all([economyWrite(task, true), economyWrite(task, true)])
    expect(a?.text).toBe('A short headline')
    expect(a).toEqual(b)
    await economyWrite(task, true)
    expect(meter).toHaveBeenCalledOnce()
    expect(meter).toHaveBeenCalledWith(expect.objectContaining({ usage: expect.objectContaining({ inputTokens: 100, outputTokens: 9 }) }))
    expect(JSON.parse(http.mock.calls[0][1].body)).not.toHaveProperty('userId')
    await economyWrite({ ...task, userId: 'other' }, true)
    await economyWrite({ ...task, leagueId: 'second' }, true)
    expect(http).toHaveBeenCalledTimes(3)
  })
})
