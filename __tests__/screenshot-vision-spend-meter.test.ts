// @vitest-environment node
/**
 * Every image read is recorded as AI spend, under the feature that asked for it.
 *
 * `readImageWithVision` is the one vision call three features share: an image attached to a Chimmy
 * message, a trade-offer screenshot in the Trade Center, and a screenshot of a Yahoo league page in
 * copy-paste import. Until 2026-12-23 it recorded nothing for any of them, so the spend rollups
 * (`ApiUsageEvent`, `meta.kind = 'llm_call'`) could not show what images cost or who sent them.
 *
 * These run the REAL reader against fake provider SDKs and a fake meter. What they pin: every
 * attempt is recorded (a truncated or refused read was still sent, and a fallback is a second bill),
 * each feature records under its own name with the account that asked, and the image itself never
 * reaches the record.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  claude: vi.fn(),
  openai: vi.fn(),
  meter: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: h.claude } } }))
vi.mock('openai', () => ({ default: class { chat = { completions: { create: h.openai } } } }))
vi.mock('@/lib/telemetry/llm-usage', async (original) => ({
  ...(await original<typeof import('@/lib/telemetry/llm-usage')>()),
  recordLlmCall: h.meter,
}))

import { CHIMMY_SCREENSHOT_FEATURE, parseScreenshotWithVision, readImageWithVision } from '@/lib/chimmy/screenshotVision'
import { OFFER_SCREENSHOT_FEATURE, readOfferScreenshot } from '@/lib/trade-screenshot/readOfferScreenshot'

const ASKED_MODEL = 'claude-asked-model'
const IMAGE_BYTES = 'PIXELS-OF-A-PRIVATE-SCREENSHOT'
const image = { type: 'image/png', arrayBuffer: async () => new TextEncoder().encode(IMAGE_BYTES).buffer } as File

const claudeReply = (over: Record<string, unknown> = {}) => ({
  model: 'claude-served-model',
  content: [{ type: 'text', text: 'Trade team: TheCiege24' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 1500, output_tokens: 40, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 },
  ...over,
})
const openaiReply = (over: Record<string, unknown> = {}) => ({
  model: 'gpt-4o-served',
  choices: [{ message: { content: 'Trade team: TheCiege24' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 900, completion_tokens: 25, total_tokens: 925 },
  ...over,
})

const read = (meter: { feature: string; userId?: string | null; leagueId?: string | null }, maxTokens = 1400) =>
  readImageWithVision({ file: image, system: 'SYSTEM PROMPT TEXT', question: 'QUESTION TEXT', maxTokens, meter })

const records = () => h.meter.mock.calls.map(([record]) => record as Record<string, unknown>)

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.stubEnv('AI_FEATURES_ENABLED', 'true')
  vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-test')
  vi.stubEnv('CHIMMY_CLAUDE_MODEL', ASKED_MODEL)
  vi.stubEnv('AI_INTEGRATIONS_OPENAI_API_KEY', '')
  vi.stubEnv('OPENAI_API_KEY', 'openai-test')
  vi.stubEnv('OPENAI_BASE_URL', 'https://openai.example/v1')
  h.claude.mockResolvedValue(claudeReply())
  h.openai.mockResolvedValue(openaiReply())
})

describe('an image read is recorded as spend', () => {
  it('records a Claude read with the tokens the provider reported, the model that served it, and who asked', async () => {
    const result = await read({ feature: 'some_feature', userId: 'user-1', leagueId: 'league-1' }, 1400)

    expect(result).toEqual({ status: 'ok', text: 'Trade team: TheCiege24' })
    expect(h.meter).toHaveBeenCalledTimes(1)
    expect(records()[0]).toEqual({
      feature: 'some_feature',
      provider: 'anthropic',
      model: 'claude-served-model',
      userId: 'user-1',
      leagueId: 'league-1',
      maxTokens: 1400,
      usage: { inputTokens: 1500, outputTokens: 40, cacheReadTokens: 7, cacheWriteTokens: 3 },
      ok: true,
      durationMs: expect.any(Number),
    })
    expect(h.openai).not.toHaveBeenCalled()
  })

  it('falls back to the asked model name when the provider names none', async () => {
    h.claude.mockResolvedValue(claudeReply({ model: '' }))
    await read({ feature: 'some_feature' })
    expect(records()[0]).toMatchObject({ provider: 'anthropic', model: ASKED_MODEL, ok: true })
  })

  it('a read with no account is still counted', async () => {
    await read({ feature: 'some_feature' })
    expect(h.meter).toHaveBeenCalledTimes(1)
    expect(records()[0]).toMatchObject({ feature: 'some_feature', userId: null, leagueId: null, ok: true })
  })

  it('a truncated Claude read is recorded, and so is the OpenAI read that replaces it', async () => {
    h.claude.mockResolvedValue(claudeReply({ stop_reason: 'max_tokens', usage: { input_tokens: 1500, output_tokens: 1400 } }))

    const result = await read({ feature: 'some_feature', userId: 'user-1' })

    expect(result).toEqual({ status: 'ok', text: 'Trade team: TheCiege24' })
    expect(records()).toEqual([
      expect.objectContaining({ provider: 'anthropic', model: 'claude-served-model', ok: true, usage: expect.objectContaining({ inputTokens: 1500, outputTokens: 1400 }) }),
      expect.objectContaining({ provider: 'openai', model: 'gpt-4o-served', ok: true, usage: { inputTokens: 900, outputTokens: 25 }, userId: 'user-1', feature: 'some_feature', maxTokens: 1400 }),
    ])
  })

  it('an empty Claude reply is recorded too: it was sent and it is billed', async () => {
    h.claude.mockResolvedValue(claudeReply({ content: [] }))
    await read({ feature: 'some_feature' })
    expect(records().map((r) => [r.provider, r.ok])).toEqual([['anthropic', true], ['openai', true]])
  })

  it('a refused Claude call is recorded as failed, under the model that was asked for', async () => {
    h.claude.mockRejectedValue({ status: 401 })

    await read({ feature: 'some_feature', userId: 'user-1', leagueId: 'league-1' })

    expect(records()[0]).toEqual({
      feature: 'some_feature',
      provider: 'anthropic',
      model: ASKED_MODEL,
      userId: 'user-1',
      leagueId: 'league-1',
      maxTokens: 1400,
      ok: false,
      durationMs: expect.any(Number),
    })
    expect(records()[1]).toMatchObject({ provider: 'openai', ok: true })
  })

  it('records each OpenAI attempt: the credential that was refused and the one that answered', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    vi.stubEnv('AI_INTEGRATIONS_OPENAI_API_KEY', 'integration-test')
    vi.stubEnv('AI_INTEGRATIONS_OPENAI_BASE_URL', 'https://integration.example/v1')
    h.openai.mockRejectedValueOnce({ status: 401 }).mockResolvedValueOnce(openaiReply())

    const result = await read({ feature: 'some_feature', userId: 'user-1' })

    expect(result.status).toBe('ok')
    expect(h.claude).not.toHaveBeenCalled()
    expect(records()).toEqual([
      { feature: 'some_feature', provider: 'openai', model: 'gpt-4o', userId: 'user-1', leagueId: null, maxTokens: 1400, ok: false, durationMs: expect.any(Number) },
      { feature: 'some_feature', provider: 'openai', model: 'gpt-4o-served', userId: 'user-1', leagueId: null, maxTokens: 1400, ok: true, durationMs: expect.any(Number), usage: { inputTokens: 900, outputTokens: 25 } },
    ])
  })

  it('an OpenAI read with no usage block is recorded with unknown tokens, not skipped', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    h.openai.mockResolvedValue(openaiReply({ usage: undefined, model: '' }))
    await read({ feature: 'some_feature' })
    expect(records()).toEqual([expect.objectContaining({ provider: 'openai', model: 'gpt-4o', ok: true, usage: null })])
  })

  it('a truncated OpenAI read is recorded, and the read is still reported unavailable', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    h.openai.mockResolvedValue(openaiReply({ choices: [{ message: { content: 'Trade te' }, finish_reason: 'length' }] }))
    expect(await read({ feature: 'some_feature' })).toEqual({ status: 'unavailable' })
    expect(records()).toEqual([expect.objectContaining({ provider: 'openai', ok: true })])
  })

  it('records nothing when no provider was called: spend switched off, or no key at all', async () => {
    vi.stubEnv('AI_FEATURES_ENABLED', 'false')
    expect(await read({ feature: 'some_feature' })).toEqual({ status: 'disabled' })
    expect(h.meter).not.toHaveBeenCalled()

    vi.stubEnv('AI_FEATURES_ENABLED', 'true')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    vi.stubEnv('OPENAI_API_KEY', '')
    expect(await read({ feature: 'some_feature' })).toEqual({ status: 'unavailable' })
    expect(h.meter).not.toHaveBeenCalled()
    expect(h.claude).not.toHaveBeenCalled()
    expect(h.openai).not.toHaveBeenCalled()
  })

  it('never puts the image, the prompt or the reply into the record', async () => {
    h.claude.mockResolvedValue(claudeReply({ stop_reason: 'max_tokens' }))
    await read({ feature: 'some_feature', userId: 'user-1' })

    const written = JSON.stringify(records())
    expect(records()).toHaveLength(2)
    expect(written).not.toContain(IMAGE_BYTES)
    expect(written).not.toContain(Buffer.from(IMAGE_BYTES).toString('base64'))
    expect(written).not.toContain('SYSTEM PROMPT TEXT')
    expect(written).not.toContain('QUESTION TEXT')
    expect(written).not.toContain('TheCiege24')
    for (const record of records()) {
      expect(Object.keys(record).sort()).toEqual(
        ['durationMs', 'feature', 'leagueId', 'maxTokens', 'model', 'ok', 'provider', 'usage', 'userId'].sort(),
      )
    }
  })

  it('a meter that throws cannot fail a read that worked', async () => {
    // recordLlmCall itself never throws; this pins that the reader does not depend on what it returns.
    h.meter.mockReturnValue(Promise.reject(new Error('telemetry down')).catch(() => undefined))
    expect(await read({ feature: 'some_feature' })).toEqual({ status: 'ok', text: 'Trade team: TheCiege24' })
  })
})

describe('each feature records under its own name', () => {
  it("Chimmy's screenshot reader records as a chat image, with the account and league it was asked for", async () => {
    await parseScreenshotWithVision(image, 'Should I accept?', { userId: 'user-9', leagueId: 'league-9' })

    expect(CHIMMY_SCREENSHOT_FEATURE).toBe('chimmy_screenshot')
    expect(records()).toEqual([
      expect.objectContaining({ feature: 'chimmy_screenshot', userId: 'user-9', leagueId: 'league-9', maxTokens: 1400, provider: 'anthropic', ok: true }),
    ])
  })

  it("Chimmy's screenshot reader still counts a read when it is given no account", async () => {
    await parseScreenshotWithVision(image, '')
    expect(records()).toEqual([expect.objectContaining({ feature: 'chimmy_screenshot', userId: null, leagueId: null })])
  })

  it('the trade-offer reader records as an offer read, with the account and league it was asked for', async () => {
    const result = await readOfferScreenshot(image, { userId: 'user-7', leagueId: 'league-7' })

    expect(result.status).toBe('read')
    expect(OFFER_SCREENSHOT_FEATURE).toBe('trade_screenshot_read')
    expect(records()).toEqual([
      expect.objectContaining({ feature: 'trade_screenshot_read', userId: 'user-7', leagueId: 'league-7', maxTokens: 1500, provider: 'anthropic', ok: true }),
    ])
  })

  it('a caller cannot rename the feature by what it passes as the account', async () => {
    // The feature is fixed by the reader, not by the caller's `who`.
    await readOfferScreenshot(image, { userId: 'user-7', leagueId: 'league-7', feature: 'something_else' } as never)
    await parseScreenshotWithVision(image, '', { userId: 'user-9', feature: 'something_else' } as never)
    expect(records().map((r) => r.feature)).toEqual(['trade_screenshot_read', 'chimmy_screenshot'])
  })
})
