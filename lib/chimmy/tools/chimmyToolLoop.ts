import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { CHIMMY_TOOL_SPECS, executeChimmyTool, type ChimmyToolContext } from './chimmyTools'
import { CHIMMY_DEPTH, chimmyDepthPromptLine, toolSpecsForDepth, type ChimmyDepth } from '@/lib/chimmy/chimmyDepth'
import { costLane } from '@/lib/ai/chimmyCostPolicy'
import { isAiSpendEnabled } from '@/lib/ai/aiSpendGuard'
import { reportProviderFailure } from '@/lib/ai-orchestration/providerOutageAlert'
import { currentRequestFocus } from '@/lib/chimmy/currentRequestFocus'
import { anthropicTokenUsage, recordLlmCall } from '@/lib/telemetry/llm-usage'
import { getDeepSeekConfigFromEnv, getOpenAIConfigFromEnv } from '@/lib/provider-config'
import { resolveDeepSeekModel, resolveOpenAIModel } from '@/lib/ai/providerProfiles'
import {
  CHIMMY_CLAUDE_EFFORT,
  CHIMMY_CLAUDE_FALLBACK_BETA,
  CHIMMY_CLAUDE_MAX_TOKENS,
  hasAnthropicKey,
  resolveChimmyClaudeModel,
} from '@/lib/ai/chimmyClaudeConfig'

/**
 * CLAUDE IS THE MAIN MODEL (2026-09-23, user's decision). When `ANTHROPIC_API_KEY` is set the
 * loop runs on Claude through the Anthropic SDK; Grok below is now only the fallback for a
 * deployment with no Anthropic key, or one that pins `CHIMMY_TOOL_LOOP_PROVIDER=grok`. This loop
 * answers first in the /core drawer, so it is where "which model is Chimmy" is decided.
 *
 * The notes below describe the original Grok-only loop and still hold for the Grok path.
 *
 * A BOUNDED TOOL LOOP FOR CHIMMY, GROK ONLY, OFF BY DEFAULT.
 *
 * The rest of this assistant assembles context up front and refuses when it is
 * missing. This lets the model ask for context instead. It exists behind
 * `CHIMMY_TOOL_LOOP_ENABLED` and returns null whenever it cannot run, so the
 * caller falls back to the push path rather than failing.
 *
 * ⚠ GROK, THROUGH THE OPENAI SDK AGAINST api.x.ai — NOT `lib/xai-client`. That
 * client's `tools` parameter is xAI's SERVER-SIDE search (`x_search`,
 * `web_search`), which is a different feature from function calling and cannot
 * express our tools. `/api/waiver-ai/grok` already proves this path works.
 *
 * ⚠ DEEPSEEK THROUGH THE SAME OPENAI-SHAPED PATH AS GROK — NOT THROUGH ITS SHARED ADAPTER.
 * That adapter flattens the whole message array into a single prompt string
 * (`toDeepSeekUserPrompt`), so it cannot carry `tool_calls` or a `role: 'tool'`
 * reply. DeepSeek's API itself is OpenAI-compatible and does function calling, so
 * the loop talks to it directly with the OpenAI SDK, exactly as it does to xAI.
 *
 * ⚠ AND IT IS A FALLBACK CHAIN, NOT A CHOICE (2026-10-31). The loop used to pick Claude
 * whenever an Anthropic key was PRESENT, and return null if Claude then failed — so a
 * revoked key (`401 invalid x-api-key`, measured that day, with Grok `permission-denied`
 * too) silently took every tool away from every answer while DeepSeek, the one provider
 * still working, sat unused. Now each configured provider is tried in order, and the
 * next one only when the previous could not START: see `isProviderUnavailable`.
 *
 * ⚠ NO CACHE, ON PURPOSE. `cachedFetch` keys on (messages, model, temperature)
 * for 30 minutes and has NO single-flight — concurrent misses all call the
 * provider. Worse for a loop: the final answer depends on tool results that are
 * not in the key, so a cached hit would serve an answer built from stale tool
 * output. This calls the SDK directly.
 *
 * ⚠ IT COSTS SEVERAL PROVIDER CALLS FOR ONE CHARGED MESSAGE. The spend rule
 * charges `ai_chimmy_chat_message` once. `MAX_TOOL_TURNS` is the ceiling on
 * that exposure and is deliberately small.
 */

/**
 * Hard ceiling on provider calls per message. Raising this raises unit cost.
 *
 * ⚠ 4, AND THE LAST ONE MAY NOT CALL A TOOL (2026-09-24). At 3 with no forced answer, a question
 * that needed "select the league → run the analysis → answer" plus one follow-up lookup ended its
 * third turn still asking for data, returned null, and fell through to the PUSH path — which then
 * paid for a second full model journey. So the ceiling bought an answer from the WORSE path at the
 * HIGHER cost. The analyst tools (lineup optimizer, playoff simulator, trade evaluator) routinely
 * need the league lookup first, so the fourth turn exists, and on it `tool_choice` is `none`: the
 * model must answer from what it has already fetched. Worst case is now four calls and an answer,
 * where it used to be three calls, no answer, and a push-path journey on top.
 */
const MAX_TOOL_TURNS = 4

/** Below the 25s provider default, since several of these run in series. */
const TURN_TIMEOUT_MS = 20_000

const XAI_BASE_URL = 'https://api.x.ai/v1'
const DEFAULT_MODEL = 'grok-4-0709'

/*
 * Model, effort, token room and the refusal-fallback beta are shared with the push path's Claude
 * provider through `lib/ai/chimmyClaudeConfig.ts`, so both halves of Chimmy run the same Claude.
 */
const CLAUDE_EFFORT = CHIMMY_CLAUDE_EFFORT
const CLAUDE_MAX_TOKENS = CHIMMY_CLAUDE_MAX_TOKENS
const CLAUDE_FALLBACK_BETA = CHIMMY_CLAUDE_FALLBACK_BETA

/** Per round trip; thinking makes a Claude turn slower than a Grok one. */
const CLAUDE_TURN_TIMEOUT_MS = 40_000

/** Whole-loop ceiling, so three slow turns cannot hold a request for two minutes. */
const CLAUDE_LOOP_BUDGET_MS = 75_000

export type ChimmyToolLoopProvider = 'claude' | 'grok' | 'deepseek' | 'openai'

export type ChimmyToolLoopResult = {
  text: string
  /** Tool names actually invoked, in order — surfaced so the UI can show sourcing. */
  toolsUsed: string[]
  /** Provider round trips spent. 1 means the model answered without a tool. */
  turns: number
  /** Which provider answered. */
  provider?: ChimmyToolLoopProvider | 'huggingface'
  /** Providers tried first that could not start (dead key, no credit, outage), in order. */
  failedOver?: ChimmyToolLoopProvider[]
  /** The model id the answering provider ran. */
  model?: string
  /**
   * The tool results the answer was written from, in order. Read only by the route's observe-only
   * hallucination check (`toolLoopGuardObservation.ts`); never sent to the client or stored.
   */
  evidence?: string
}

function hasXaiKey(): boolean {
  return Boolean((process.env.XAI_API_KEY || process.env.GROK_API_KEY)?.trim())
}

function hasDeepSeekKey(): boolean {
  return getDeepSeekConfigFromEnv() !== null
}

/**
 * Providers retain their established order: Claude, Grok, DeepSeek, then OpenAI.
 * Each needs a configured key. `CHIMMY_TOOL_LOOP_PROVIDER=grok|deepseek|openai` pins one — useful while
 * the providers ahead of it have dead keys, so no request spends time on their failed calls first.
 * Read at call time, never at import, so a key rotated into the environment takes effect without
 * a rebuild.
 */
export function chimmyToolLoopProviders(): ChimmyToolLoopProvider[] {
  const pinned = process.env.CHIMMY_TOOL_LOOP_PROVIDER?.trim().toLowerCase()
  if (pinned === 'grok') return hasXaiKey() ? ['grok'] : []
  if (pinned === 'deepseek') return hasDeepSeekKey() ? ['deepseek'] : []
  if (pinned === 'openai') return getOpenAIConfigFromEnv() ? ['openai'] : []
  const chain: ChimmyToolLoopProvider[] = []
  if (hasAnthropicKey()) chain.push('claude')
  if (hasXaiKey()) chain.push('grok')
  if (hasDeepSeekKey()) chain.push('deepseek')
  if (getOpenAIConfigFromEnv()) chain.push('openai')
  return chain
}

/** The provider tried first; null when none can run. */
export function resolveChimmyToolLoopProvider(): ChimmyToolLoopProvider | null {
  return chimmyToolLoopProviders()[0] ?? null
}

/** Returned by a provider's loop when it could not START, so the next provider may be tried. */
const PROVIDER_UNAVAILABLE = Symbol('chimmy-tool-loop-provider-unavailable')
type ProviderLoopOutcome = ChimmyToolLoopResult | null | typeof PROVIDER_UNAVAILABLE

/**
 * Whether a failure means "this provider cannot serve anyone right now" — a dead or revoked key
 * (401/403), no credit (402), a rate limit (429) or an outage (5xx) — and it happened before any
 * tool ran. Only then is the next provider tried.
 *
 * ⚠ NOT A TIMEOUT, AND NOT AFTER A TOOL. A timeout has no status and may be one slow answer, and
 * trying the next provider after it would stack a second model journey onto a request already
 * 20–40s old. After a tool has run, `propose_*` tools have already built confirm cards in the
 * shared context; a second provider would build them again. Both fall back to the push path,
 * exactly as before.
 */
export function isProviderUnavailable(status: number | undefined, toolsRun: number): boolean {
  if (toolsRun > 0 || typeof status !== 'number') return false
  return status === 401 || status === 402 || status === 403 || status === 429 || status >= 500
}

/**
 * The same tools, in Anthropic's shape. `CHIMMY_TOOL_SPECS` stays in the OpenAI function format
 * the Grok path sends; this is a mechanical rename (`parameters` → `input_schema`), not a second
 * list to keep in sync.
 */
export function chimmyToolsForClaude(depth?: ChimmyDepth): Anthropic.Tool[] {
  const specs = depth ? toolSpecsForDepth(CHIMMY_TOOL_SPECS, depth) : CHIMMY_TOOL_SPECS
  return specs.map((spec) => ({
    name: spec.function.name,
    description: spec.function.description,
    // The specs are `as const` (readonly arrays); the SDK type wants mutable ones. Same JSON.
    input_schema: spec.function.parameters as unknown as Anthropic.Tool.InputSchema,
  }))
}

function deepseekClient(): OpenAI | null {
  // The same defence in depth as grokClient.
  if (!isAiSpendEnabled()) return null
  const cfg = getDeepSeekConfigFromEnv()
  if (!cfg) return null
  return new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseUrl })
}

function openaiClient(): OpenAI | null {
  if (!isAiSpendEnabled()) return null
  const cfg = getOpenAIConfigFromEnv()
  return cfg ? new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseUrl }) : null
}

function grokClient(): OpenAI | null {
  // Defence in depth. canRunChimmyToolLoop below is the real gate, but this is
  // a provider boundary in its own right and should not depend on a caller
  // having asked the right question first.
  if (!isAiSpendEnabled()) return null
  const apiKey = process.env.XAI_API_KEY || process.env.GROK_API_KEY
  if (!apiKey?.trim()) return null
  return new OpenAI({ apiKey, baseURL: XAI_BASE_URL })
}

/**
 * Why a provider loop returned null.
 *
 * ⚠ EVERY null SENDS THE TURN TO THE PUSH PATH, WHICH HAS NO TOOLS AND ITS OWN PROMPT — and nothing
 * recorded which way it went. On 2026-10-31 "Explain PPR scoring in two short sentences" and "Find me
 * an open NBA league" were both answered by the push path (no league finder, the old five-heading
 * shape), while the same NBA question a minute later went through the loop and searched. Whether the
 * first two hit the deadline, a refusal or a provider error was unknowable. Provider errors already
 * reached `reportProviderFailure`; the quiet give-ups reached nothing.
 */
export type ToolLoopGiveUp =
  | 'deadline'
  | 'refusal'
  | 'max_tokens'
  | 'empty_text'
  | 'turn_ceiling'
  | 'no_message'
  | 'provider_error'
  | 'providers_unavailable'

/**
 * One log line per give-up: a reason code and counters. Never the question, a key or a URL — the
 * reason is what the owner needs, and the question is the user's.
 */
function logGiveUp(
  provider: ChimmyToolLoopProvider | 'all',
  reason: ToolLoopGiveUp,
  detail: { turn?: number; toolsUsed?: string[]; status?: number; startedAt?: number } = {},
): null {
  console.warn('[chimmy-tool-loop] gave up', {
    provider,
    reason,
    turn: detail.turn ?? null,
    tools: detail.toolsUsed?.length ? detail.toolsUsed.join(',') : null,
    status: detail.status ?? null,
    elapsedMs: detail.startedAt ? Date.now() - detail.startedAt : null,
  })
  return null
}

/**
 * Whether the loop can run at all — feature flag on, spend allowed, key present.
 *
 * ⚠ THIS BOUNDARY WAS TRACKED NOWHERE. It appeared in neither the GUARDED list
 * nor the unguarded ratchet in __tests__/ai/ai-spend-guard.test.ts, because that
 * ratchet enumerates known lib/ paths rather than scanning for provider access.
 * Its caller, app/api/chat/chimmy/route.ts, WAS guarded — but on
 * getVisionClient(), a different client entirely. So the route read as protected
 * while a chimmy turn that ran the tool loop still reached xAI unmetered.
 *
 * Spend is checked here rather than only in grokClient because this is the
 * predicate callers consult, and returning false means the push path is used
 * instead — the same graceful degradation a missing key already produces.
 */
export function canRunChimmyToolLoop(enabled: boolean): boolean {
  return enabled && isAiSpendEnabled() && resolveChimmyToolLoopProvider() !== null
}

/**
 * Let the model fetch its own grounding, within a fixed number of turns.
 *
 * Returns null — never throws, never a half answer — when the flag is off, spend is
 * disabled, no key is configured, the provider fails, or the loop runs out of turns without
 * producing text. Every one of those means "use the push path instead".
 */
type ChimmyToolLoopArgs = {
  question: string
  /** The stable instructions. Kept byte-identical across turns so Claude can cache it. */
  systemPrompt: string
  /**
   * The user's clock ("today is …"). Separate from `systemPrompt` because it changes every
   * minute: sent AFTER the cached block on Claude so it does not invalidate the cache.
   */
  clockLine?: string | null
  /**
   * How THIS user likes answers (their saved Chimmy preferences). Per-user, so like the clock it is
   * sent after the cached block rather than inside it — one user's style must not bust the cache for
   * everyone, and must never be cached into anyone else's prompt.
   */
  styleLine?: string | null
  /** Membership-checked Decision OS evidence already assembled by the route. */
  groundingLine?: string | null
  conversation?: Array<{ role: 'user' | 'assistant'; content: string }>
  context: ChimmyToolContext
  enabled: boolean
  /**
   * The user's plan depth (`lib/chimmy/chimmyDepth.ts`): research turns, answer length, which tools
   * the model is offered. Absent = free — never Pro on a guess.
   */
  depth?: ChimmyDepth
  costAware?: boolean
  quickWriting?: boolean
  economicalClaude?: boolean
  model?: string
  /**
   * Wall-clock budget for the whole loop (Claude). Absent: the panel's 75s. A chat reply holds the
   * sender's message until it arrives, so `@chimmy` in a chat thread passes less.
   */
  budgetMs?: number
}

export async function runChimmyToolLoop(args: ChimmyToolLoopArgs): Promise<ChimmyToolLoopResult | null> {
  if (!canRunChimmyToolLoop(args.enabled)) return null
  /*
   * One depth for the whole answer, and the executor sees the same one: the tool list the model is
   * offered and the gate in executeChimmyTool can never disagree. The context object is the caller's
   * own (it reads back what the tools collected), so it is tagged, not copied.
   */
  const depth = args.depth ?? CHIMMY_DEPTH.free
  args.context.depth = depth.tier
  args = { ...args, depth }
  // Preserve manual provider/model pins. The compact writer never receives tools, league
  // context or chat history. Any other question retains plan depth and all tool guards.
  if (args.costAware && args.context.userId && !args.model && !process.env.CHIMMY_TOOL_LOOP_PROVIDER?.trim()
      && !process.env.CHIMMY_CLAUDE_MODEL?.trim() && process.env.CHIMMY_ECONOMY !== 'off') {
    const lane = costLane(args.question)
    if (lane === 'writer' && args.quickWriting) {
      const { economyWrite } = await import('@/lib/ai/economyWriter')
      const draft = await economyWrite({
        feature: 'chimmy_quick_writer', userId: args.context.userId, leagueId: args.context.leagueId,
        messages: [
          { role: 'system', content: 'You are Chimmy. Answer this general fantasy sports question or write a short sample message. No live data, invented dates, player claims, links, or claims of taking an action. Mention when a setting varies by league. Under 100 words.' },
          { role: 'user', content: args.question },
        ],
        maxTokens: 240,
      }, true).catch(() => null)
      if (draft) return { ...draft, turns: 1, toolsUsed: [] }
    }
    if (lane !== 'premium') args = { ...args, economicalClaude: true }
  }
  const failedOver: ChimmyToolLoopProvider[] = []
  for (const provider of chimmyToolLoopProviders()) {
    const outcome = provider === 'claude' ? await runClaudeToolLoop(args) : await runOpenAiShapedToolLoop(args, provider)
    if (outcome === PROVIDER_UNAVAILABLE) {
      failedOver.push(provider)
      continue
    }
    return outcome && failedOver.length > 0 ? { ...outcome, failedOver } : outcome
  }
  return logGiveUp('all', 'providers_unavailable')
}

/**
 * History as Claude requires it: must open on a user turn, and same-role neighbours are merged
 * by the API anyway, so an opening assistant turn (a greeting carried over) is dropped.
 */
function claudeHistory(conversation: ChimmyToolLoopArgs['conversation']): Anthropic.MessageParam[] {
  const turns = (conversation ?? []).filter((t) => t.content?.trim())
  while (turns.length > 0 && turns[0].role !== 'user') turns.shift()
  return turns.map((t) => ({ role: t.role, content: t.content }))
}

async function runClaudeToolLoop(args: ChimmyToolLoopArgs): Promise<ProviderLoopOutcome> {
  // Defence in depth, as for grokClient: this is a provider boundary in its own right.
  if (!isAiSpendEnabled()) return null
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) return null

  const client = new Anthropic({ apiKey, maxRetries: 1 })
  const model = args.economicalClaude ? 'claude-sonnet-5' : resolveChimmyClaudeModel(args.model)
  const depth = args.depth ?? CHIMMY_DEPTH.free
  const maxTurns = depth.maxToolTurns
  const tools = chimmyToolsForClaude(depth)
  const system: Anthropic.TextBlockParam[] = [
    // Tools render before system, so this one breakpoint caches tools + instructions together.
    { type: 'text', text: args.systemPrompt, cache_control: { type: 'ephemeral' } },
  ]
  if (args.clockLine?.trim()) system.push({ type: 'text', text: args.clockLine.trim() })
  if (args.styleLine?.trim()) system.push({ type: 'text', text: args.styleLine.trim() })
  // Per-user, so after the cached block like the style line.
  system.push({ type: 'text', text: chimmyDepthPromptLine(depth) })
  if (args.groundingLine?.trim()) system.push({ type: 'text', text: args.groundingLine.trim() })
  system.push({ type: 'text', text: currentRequestFocus(args.context.leagueId) })

  const messages: Anthropic.MessageParam[] = [
    ...claudeHistory(args.conversation),
    { role: 'user', content: 'CURRENT USER REQUEST:\n' + args.question },
  ]
  const toolsUsed: string[] = []
  const evidence: string[] = []
  const startedAt = Date.now()
  const deadline = startedAt + Math.min(CLAUDE_LOOP_BUDGET_MS, Math.max(5_000, args.budgetMs ?? CLAUDE_LOOP_BUDGET_MS))
  let useFallbacks = true

  const call = async (final: boolean): Promise<Anthropic.Message> => {
    const timeout = Math.max(5_000, Math.min(CLAUDE_TURN_TIMEOUT_MS, deadline - Date.now()))
    const params = {
      model,
      max_tokens: CLAUDE_MAX_TOKENS,
      system,
      // Still sent on the final turn: the history carries tool_use blocks, which require them.
      tools,
      /*
       * The model decides — forcing a call would fetch on questions that need nothing — except on
       * the LAST turn, where `none` makes it answer from the results it already has. `none` is
       * compatible with adaptive thinking; `any`/`tool` are not, and are not used.
       */
      tool_choice: final ? { type: 'none' as const } : { type: 'auto' as const },
      thinking: { type: 'adaptive' as const },
      output_config: { effort: CLAUDE_EFFORT },
      messages,
      /*
       * Not in this SDK version's types, so it is spread in; the SDK sends the body as given.
       * See CLAUDE_FALLBACK_BETA.
       */
      ...(useFallbacks ? { fallbacks: 'default' } : {}),
    } as Anthropic.MessageCreateParamsNonStreaming
    /*
     * Metered per REQUEST, inside this helper, so every turn, the no-fallbacks retry and a failed
     * call are all counted. This loop is Chimmy's Opus spend: up to MAX_TOOL_TURNS billed calls per
     * question, and every one of them is billed even when the loop then returns null and the push
     * path makes ANOTHER call. It recorded nothing until 2026-09-28.
     */
    const meter = {
      feature: 'chimmy_tool_loop',
      provider: 'anthropic',
      userId: args.context.userId,
      leagueId: args.context.leagueId,
      maxTokens: CLAUDE_MAX_TOKENS,
    }
    const startedAt = Date.now()
    try {
      const response = await client.messages.create(params, {
        timeout,
        headers: useFallbacks ? { 'anthropic-beta': CLAUDE_FALLBACK_BETA } : undefined,
      })
      recordLlmCall({ ...meter, model: response.model || model, usage: anthropicTokenUsage(response.usage), ok: true, durationMs: Date.now() - startedAt })
      return response
    } catch (err) {
      recordLlmCall({ ...meter, model, ok: false, durationMs: Date.now() - startedAt })
      throw err
    }
  }

  try {
    for (let turn = 1; turn <= maxTurns; turn += 1) {
      if (Date.now() >= deadline) return logGiveUp('claude', 'deadline', { turn, toolsUsed, startedAt })
      const final = turn === maxTurns

      let response: Anthropic.Message
      try {
        response = await call(final)
      } catch (err) {
        /*
         * The refusal-fallback beta is an ADD-ON. If this account or model rejects it, a 400
         * would take the whole Claude path down with it — so retry once without it, and keep it
         * off for the rest of this loop.
         */
        if (useFallbacks && err instanceof Anthropic.BadRequestError) {
          useFallbacks = false
          response = await call(final)
        } else {
          throw err
        }
      }

      // A refusal or a truncated answer is not an answer: fall back to the push path.
      if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') {
        return logGiveUp('claude', response.stop_reason, { turn, toolsUsed, startedAt })
      }

      // Keep the FULL content, thinking blocks included — they must go back unchanged.
      messages.push({ role: 'assistant', content: response.content })

      const toolUses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
      if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
        const text = response.content
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('')
          .trim()
        return text ? { text, toolsUsed, turns: turn, provider: 'claude', model: response.model || model, evidence: evidence.join('\n\n') } : logGiveUp('claude', 'empty_text', { turn, toolsUsed, startedAt })
      }

      // See the Grok loop: the last turn must not end on a tool call.
      if (turn === maxTurns) return logGiveUp('claude', 'turn_ceiling', { turn, toolsUsed, startedAt })

      /*
       * Sequential on purpose: `find_league_by_name` rebinds `context.leagueId`, and the league
       * tools called after it in the same turn must read the rebound league. Every result goes
       * back in ONE user message — splitting them teaches the model to stop calling in parallel.
       */
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const use of toolUses) {
        const result = await executeChimmyTool(use.name, use.input ?? {}, args.context)
        toolsUsed.push(use.name)
        evidence.push(result)
        results.push({ type: 'tool_result', tool_use_id: use.id, content: result })
      }
      messages.push({ role: 'user', content: results })
    }
    return null
  } catch (err) {
    // As for Grok: the user falls back quietly; the owner hears about billing/credential failures.
    const e = err as { status?: number; message?: string } | null
    reportProviderFailure({ provider: 'anthropic', status: e?.status, detail: e?.message, surface: 'chimmy_tool_loop' })
    logGiveUp('claude', 'provider_error', { toolsUsed, status: e?.status, startedAt })
    return isProviderUnavailable(e?.status, toolsUsed.length) ? PROVIDER_UNAVAILABLE : null
  }
}

/** Grok and DeepSeek: both speak the OpenAI chat-completions shape, function calling included. */
async function runOpenAiShapedToolLoop(args: ChimmyToolLoopArgs, provider: 'grok' | 'deepseek' | 'openai'): Promise<ProviderLoopOutcome> {
  const client = provider === 'grok' ? grokClient() : provider === 'deepseek' ? deepseekClient() : openaiClient()
  if (!client) return null
  // `args.model` names a Grok model; the other providers use their own configured profile.
  const model = provider === 'grok' ? args.model?.trim() || DEFAULT_MODEL
    : provider === 'deepseek' ? resolveDeepSeekModel('standard') : resolveOpenAIModel('standard')

  const depth = args.depth ?? CHIMMY_DEPTH.free
  const maxTurns = depth.maxToolTurns
  const tools = toolSpecsForDepth(CHIMMY_TOOL_SPECS, depth)
  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: 'system', content: [args.clockLine, args.systemPrompt, args.styleLine, chimmyDepthPromptLine(depth), args.groundingLine, currentRequestFocus(args.context.leagueId)].filter((s) => s?.trim()).join('\n\n') },
    ...(args.conversation ?? []).map((t) => ({ role: t.role, content: t.content }) as const),
    { role: 'user', content: 'CURRENT USER REQUEST:\n' + args.question },
  ]

  const toolsUsed: string[] = []
  const evidence: string[] = []
  const startedAt = Date.now()

  try {
    for (let turn = 1; turn <= maxTurns; turn += 1) {
      const response = await client.chat.completions.create(
        {
          model,
          messages,
          tools: tools as unknown as OpenAI.ChatCompletionTool[],
          /*
           * The model decides. Forcing a call would make it fetch on questions
           * that need nothing, and every forced call is a paid round trip. On the
           * LAST turn it must answer instead — see MAX_TOOL_TURNS.
           */
          tool_choice: turn === maxTurns ? 'none' : 'auto',
          temperature: 0.4,
          max_tokens: depth.maxAnswerTokens,
        },
        { signal: AbortSignal.timeout(TURN_TIMEOUT_MS) },
      )
      // Metered like the Claude loop. A thrown call is not metered here: the Grok client has no
      // per-request helper, and the catch below already reports a provider failure.
      recordLlmCall({
        feature: 'chimmy_tool_loop',
        provider: provider === 'grok' ? 'xai' : provider,
        model: response.model || model,
        userId: args.context.userId,
        leagueId: args.context.leagueId,
        usage: { inputTokens: response.usage?.prompt_tokens ?? null, outputTokens: response.usage?.completion_tokens ?? null },
        maxTokens: depth.maxAnswerTokens,
        ok: true,
      })

      const message = response.choices?.[0]?.message
      if (!message) return logGiveUp(provider, 'no_message', { turn, toolsUsed, startedAt })
      /*
       * ⚠ A CUT-OFF ANSWER WAS RETURNED AS A WHOLE ONE. The Claude loop has always given up on
       * `max_tokens`; this path never read `finish_reason`, so a Grok/DeepSeek/OpenAI reply that hit
       * its 1200-token cap reached the user ending mid-sentence. Same treatment as Claude now.
       */
      if (response.choices?.[0]?.finish_reason === 'length') return logGiveUp(provider, 'max_tokens', { turn, toolsUsed, startedAt })

      messages.push(message)

      const calls = message.tool_calls ?? []
      if (calls.length === 0) {
        const text = typeof message.content === 'string' ? message.content.trim() : ''
        return text ? { text, toolsUsed, turns: turn, provider, model, evidence: evidence.join('\n\n') } : logGiveUp(provider, 'empty_text', { turn, toolsUsed, startedAt })
      }

      /*
       * ⚠ THE LAST TURN MUST NOT END ON A TOOL CALL. If the model asks for more
       * on the final turn there is no turn left to read the answer, so the loop
       * would return nothing at all after paying for every call. Bail to the
       * push path instead of burning another request.
       */
      if (turn === maxTurns) return logGiveUp(provider, 'turn_ceiling', { turn, toolsUsed, startedAt })

      for (const call of calls) {
        const fn = (call as { function?: { name?: string; arguments?: string } }).function
        const name = fn?.name ?? 'unknown'

        let parsed: unknown = {}
        try {
          parsed = fn?.arguments ? JSON.parse(fn.arguments) : {}
        } catch {
          /* Malformed arguments are the model's error; the executor defaults. */
        }

        const result = await executeChimmyTool(name, parsed, args.context)
        toolsUsed.push(name)
        evidence.push(result)

        messages.push({
          role: 'tool',
          tool_call_id: (call as { id: string }).id,
          content: result,
        })
      }
    }

    return null
  } catch (err) {
    /*
     * Timeout, rate limit, refusal — all mean "fall back", never "fail loudly" to the USER.
     * But an exhausted xAI account also lands here, and this loop only runs on xAI, so
     * swallowing it silently is how the tool loop sat dead for days with nothing reported.
     * The owner hears about billing/credential failures; the user still just falls back.
     */
    const e = err as { status?: number; message?: string } | null
    reportProviderFailure({ provider, status: e?.status, detail: e?.message, surface: 'chimmy_tool_loop' })
    logGiveUp(provider, 'provider_error', { toolsUsed, status: e?.status, startedAt })
    return isProviderUnavailable(e?.status, toolsUsed.length) ? PROVIDER_UNAVAILABLE : null
  }
}
