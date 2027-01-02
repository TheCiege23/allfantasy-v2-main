import { applyEditorial, candidates, digest, identify, publicationKey } from './editorial'
import { audience, narrate } from './delivery'
import 'server-only'

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { FeatureGateService } from '@/lib/subscription/FeatureGateService'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { broadcastRefusal } from '@/lib/commissioner/broadcastAccess'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { createPredictionPoll, defaultAfterPost } from '@/lib/league-chat/predictionPolls'
import { buildWeeklyHooks, type WeeklyHooks } from './hookEngine'
import { loadStoryData, type LoadedLeague } from './loadStoryData'
import {
  autoPostMessageId,
  isAutoPostDue,
  readStorylineSettings,
  storylineWeekKey,
  withStorylineSettings,
  type SettingsPatch,
  type StorylineSettings,
} from './storylineSettings'
import type { HookLanguage, StoryData, StoryHook, StoryWindow } from './types'

/**
 * Storyline Studio — reads, posts, and the weekly auto-post sweep. The rules live in ./hookEngine.ts
 * and ./storylineSettings.ts.
 *
 * ⚠ AF COMMISSIONER IS THE GATE: `commissioner_automation`, the feature every commissioner automation
 * here uses (deadline autopilot, the AI commissioner, keeper and guillotine rules). The Studio reads
 * the VIEWER's plan; the auto-post reads the plan of whoever switched it on, at SEND time — so a
 * lapsed plan stops the posts on the next sweep, and the switch and the post history stay.
 *
 * An imported storyline stays in the league's AllFantasy chat. It does not use announcement
 * privileges, cross-platform relay, or external notifications. Prediction polls still use native
 * matchups.
 */

export const STUDIO_FEATURE = 'commissioner_automation' as const
export const STORYLINE_SUBTYPE = 'storyline'
/** `STORYLINE_AUTOPOST=off` stops the sweep without a code deploy — the NATIVE_RESULT_PUSH convention. */
export function isAutoPostSweepDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.STORYLINE_AUTOPOST ?? '').trim().toLowerCase() === 'off'
}

export async function storylineEntitled(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  try {
    return (await new FeatureGateService().evaluateUserFeatureAccess(userId, STUDIO_FEATURE)).allowed
  } catch (e) {
    console.warn('[storyline-studio] plan check failed; treating as no plan', e instanceof Error ? e.message : e)
    return false
  }
}

export async function storylineUpgradePath(userId: string): Promise<string | null> {
  try {
    return (await new FeatureGateService().evaluateUserFeatureAccess(userId, STUDIO_FEATURE)).upgradePath ?? null
  } catch {
    return null
  }
}

async function mutateSettings(
  leagueId: string,
  fn: (current: StorylineSettings) => StorylineSettings | null,
): Promise<StorylineSettings | null> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!row) return null
    const next = fn(readStorylineSettings(row.settings))
    if (!next) return null
    await tx.league.update({ where: { id: leagueId }, data: { settings: withStorylineSettings(row.settings, next) as Prisma.InputJsonValue } })
    return next
  })
}

export type StudioView = {
  native: boolean
  platform: string
  season: number
  week: number | null
  phase: StoryWindow['phase']
  teams: Record<string, string>
  hooks: WeeklyHooks
  preview: StoryHook | null
  autoPostPaused: boolean
  settings: Omit<StorylineSettings, 'enabledByUserId'> & { enabledByYou: boolean }
}

export async function readStudioView(leagueId: string, viewerUserId: string, lang: HookLanguage): Promise<StudioView | null> {
  const loaded = await loadStoryData(prisma, leagueId)
  if (!loaded) return null
  const { league, data } = loaded
  const settings = readStorylineSettings(league.settings)
  const { enabledByUserId, ...rest } = settings
  const phase = data.window?.phase ?? (data.week == null ? 'offseason' : 'weekly')
  const hooks = identify(buildWeeklyHooks(data, lang), settings)
  const preview = candidates(hooks, settings, phase === 'offseason', new Date())[0] ?? null
  return {
    native: isNativePlatform(league.platform),
    platform: String(league.platform ?? ''),
    season: data.season,
    week: data.week,
    phase,
    teams: Object.fromEntries([...data.teams].map(([k, t]) => [k, t.name])),
    hooks,
    preview,
    autoPostPaused: isAutoPostSweepDisabled(),
    settings: { ...rest, enabledByYou: enabledByUserId === viewerUserId },
  }
}

export type SaveSettingsError = 'not_found' | 'imported' | 'not_entitled' | 'forbidden'

/** Save the switches. Turning auto-post on requires a paid commissioner with league-chat access. */
export async function saveStudioSettings(
  leagueId: string,
  userId: string,
  patch: SettingsPatch,
): Promise<{ ok: true; settings: StorylineSettings } | { ok: false; error: SaveSettingsError }> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } })
  if (!league) return { ok: false, error: 'not_found' }
  if (patch.autoPost === true || patch.offseasonAutoPost === true) {
    if (!(await canCommissionerAct(leagueId, userId, 'chat'))) return { ok: false, error: 'forbidden' }
    if (!(await storylineEntitled(userId))) return { ok: false, error: 'not_entitled' }
  }
  if (patch.includePoll === true && !isNativePlatform(league.platform)) return { ok: false, error: 'imported' }
  const { offseasonAutoPost } = patch
  const saved = await mutateSettings(leagueId, (cur) => ({
    ...applyEditorial(cur, patch),
    offseasonAutoPostAt: offseasonAutoPost === undefined ? cur.offseasonAutoPostAt
      : offseasonAutoPost ? cur.offseasonAutoPostAt ?? new Date().toISOString() : null,
    enabledByUserId: patch.autoPost === true || offseasonAutoPost === true ? userId : cur.enabledByUserId,
  }))
  return saved ? { ok: true, settings: saved } : { ok: false, error: 'not_found' }
}

export type PostError = 'imported' | 'forbidden' | 'empty' | 'too_long' | 'not_found' | 'failed'

export const STORYLINE_MAX_LENGTH = 1000

/**
 * Post one storyline into the league chat, as the commissioner, optionally with the matchup's
 * prediction poll. `messageId` makes the post idempotent (the auto-post's per-week id).
 */
export async function postStoryline(args: {
  leagueId: string
  userId: string
  text: string
  hook: Pick<StoryHook, 'id' | 'kind' | 'season' | 'week' | 'facts' | 'event'> | null
  matchupId?: string | null
  includePoll?: boolean
  messageId?: string
  auto?: boolean
  historyKey?: string
  teams?: string[]
  everyone?: boolean
  tag?: boolean
}): Promise<{ ok: true; messageId: string; created: boolean; pollMessageId: string | null } | { ok: false; error: PostError }> {
  if (!args.text.trim()) return { ok: false, error: 'empty' }
  let text = [args.text.trim(), args.hook?.event?.sourceUrl].filter(Boolean).join('\n')
  if (text.length > STORYLINE_MAX_LENGTH) return { ok: false, error: 'too_long' }
  const refusal = await broadcastRefusal(args.leagueId, args.userId).catch((): 'forbidden' => 'forbidden')
  const imported = refusal === 'imported'
  if (refusal === 'forbidden' || (imported && !(await canCommissionerAct(args.leagueId, args.userId, 'chat')))) {
    return { ok: false, error: 'forbidden' }
  }
  if (imported && args.includePoll) return { ok: false, error: 'imported' }

  if (args.messageId) {
    const existing = await prisma.leagueChatMessage.findUnique({ where: { id: args.messageId }, select: { id: true } })
    if (existing) return { ok: true, messageId: existing.id, created: false, pollMessageId: null }
  }

  const recipients = (args.everyone || args.tag) && args.hook
    ? await audience(args.leagueId, args.userId, args.teams ?? [], Boolean(args.everyone))
    : { prefix: '', ids: [] }
  if (recipients.prefix.length + text.length > STORYLINE_MAX_LENGTH) return { ok: false, error: 'too_long' }
  text = recipients.prefix + text
  const metadata = {
    storyline: {
      teams: args.teams ?? [],
      hookId: args.hook?.id ?? null,
      kind: args.hook?.kind ?? null,
      season: args.hook?.season ?? null,
      week: args.hook?.week ?? null,
      auto: args.auto === true,
      // The facts the text was written from, so a reader can always ask "says who?".
      facts: (args.hook?.facts ?? []).map((f) => ({ key: f.key, value: f.value, source: f.source })),
    },
  }
  const created = await createLeagueChatMessage(args.leagueId, args.userId, text, {
    ...(args.messageId ? { idempotencyKey: args.messageId } : {}),
    type: 'text',
    metadata,
    messageSubtype: STORYLINE_SUBTYPE,
    ...(recipients.ids.length ? { mentionedUserIds: recipients.ids } : {}),
  })
  if (!created) {
    // The id refused a duplicate: a concurrent sweep already posted this week's storyline.
    return args.messageId ? { ok: true, messageId: args.messageId, created: false, pollMessageId: null } : { ok: false, error: 'failed' }
  }
  try {
    if (!imported) await defaultAfterPost(args.leagueId, args.userId)({
      messageId: created.id,
      body: text,
      metadata,
      authorName: created.senderName ?? 'Commissioner',
      authorAvatarUrl: created.senderAvatarUrl ?? null,
    })
  } catch (e) {
    console.warn('[storyline-studio] post side effects failed', e instanceof Error ? e.message : e)
  }

  let pollMessageId: string | null = null
  if (args.includePoll && args.matchupId) {
    const poll = await createPredictionPoll({ prisma, leagueId: args.leagueId, matchupId: args.matchupId, authorUserId: args.userId }).catch(() => null)
    if (poll?.ok) pollMessageId = poll.messageId
  }

  // A manual send suppresses another send of this same story.
  const key = args.historyKey ?? (args.hook?.season != null && args.hook.week != null ? storylineWeekKey(args.hook.season, args.hook.week) : null)
  if ((args.auto || args.historyKey) && key && args.hook) {
    const at = new Date().toISOString()
    await mutateSettings(args.leagueId, (cur) => ({
      ...cur,
      posted: { ...cur.posted, [key]: { at, messageId: created.id, hookId: args.hook!.id, auto: !!args.auto } },
    })).catch(() => null)
  }
  return { ok: true, messageId: created.id, created: true, pollMessageId }
}

/* ─── The weekly sweep ──────────────────────────────────────────────────────────────────────── */

export type AutoPostRun = {
  ran: true
  leagues: number
  posted: number
  notDue: number
  notEntitled: number
  refused: number
  nothingToSay: number
  alreadyPosted: number
  budgetStopped: boolean
  errors: Array<{ leagueId: string; error: string }>
}

type SweepDeps = {
  now?: Date
  dryRun?: boolean
  budgetMs?: number
  processedTradeId?: string
  entitled?: (userId: string) => Promise<boolean>
  load?: (leagueId: string) => Promise<{ league: LoadedLeague; data: StoryData } | null>
  post?: typeof postStoryline
  listLeagues?: () => Promise<Array<{ id: string; platform: string | null; settings: unknown }>>
}

/**
 * Every league with auto-post on: if it is that league's posting day and hour, post the week's top
 * hook (and its poll, when asked) — once per fantasy week, by row id.
 */
export async function runStorylineAutoPost(deps: SweepDeps = {}): Promise<AutoPostRun> {
  const started = Date.now()
  const now = deps.now ?? new Date()
  const run: AutoPostRun = {
    ran: true, leagues: 0, posted: 0, notDue: 0, notEntitled: 0, refused: 0, nothingToSay: 0, alreadyPosted: 0, budgetStopped: false, errors: [],
  }
  const leagues = deps.listLeagues
    ? await deps.listLeagues()
    : await prisma.league.findMany({
        where: { OR: [{ settings: { path: ['storyline_studio', 'autoPost'], equals: true } },
          { settings: { path: ['storyline_studio', 'offseasonAutoPostAt'], string_contains: 'T' } }] },
        select: { id: true, platform: true, settings: true },
      })
  const entitled = deps.entitled ?? storylineEntitled
  const load = deps.load ?? ((id: string) => loadStoryData(prisma, id, now))
  const post = deps.post ?? postStoryline

  for (const league of leagues) {
    if (deps.budgetMs != null && Date.now() - started > deps.budgetMs) {
      run.budgetStopped = true
      break
    }
    run.leagues += 1
    try {
      const s = readStorylineSettings(league.settings)

      const weeklyDue = isAutoPostDue(s, now)
      if (!weeklyDue && !s.offseasonAutoPostAt) {
        run.notDue += 1
        continue
      }
      if (!s.enabledByUserId || !(await entitled(s.enabledByUserId))) {
        run.notEntitled += 1
        continue
      }
      const loaded = await load(league.id)
      if (!loaded) {
        run.nothingToSay += 1
        continue
      }
      const { data } = loaded
      const hooks = identify(buildWeeklyHooks(data, s.language), s)
      const offseason = data.window?.phase === 'offseason'
      if (offseason ? !s.offseasonAutoPostAt : !weeklyDue || data.week == null) {
        run.notDue++
        continue
      }
      const weeklyKey = data.week == null ? '' : storylineWeekKey(data.season, data.week)
      const single = !offseason && s.mode === 'top'
      const today = now.toISOString().slice(0, 10)
      if ((single && s.posted[weeklyKey]) || (offseason && !s.allMoves && s.mode !== 'review' &&
          Object.entries(s.posted).some(([k, v]) => k.startsWith('offseason:') && v.at.startsWith(today)))) {
        run.alreadyPosted++
        continue
      }
      if (deps.processedTradeId && (!offseason || !s.allMoves || s.mode === 'review')) continue
      const selected = candidates(hooks, s, offseason, now).filter(h => !deps.processedTradeId ||
        h.event?.key === 'af_league_trades and af_league_trade_items:' + deps.processedTradeId ||
        h.event?.key === 'af_league_trade_items:' + deps.processedTradeId)
      if (!selected.length) run.nothingToSay++
      const polled = new Set<string>()
      for (const hook of selected) {
        if (deps.budgetMs != null && Date.now() - started >= deps.budgetMs) {
          run.budgetStopped = true
          break
        }
        const storyKey = publicationKey(hook)
        const key = single ? weeklyKey : storyKey
        if (s.posted[storyKey] || s.posted[weeklyKey]?.hookId === hook.id) {
          run.alreadyPosted++
          continue
        }
        if (deps.dryRun) { run.posted++; continue }
        const messageId = single ? autoPostMessageId(league.id, data.season, data.week!)
          : (offseason ? 'storyline_offseason_' : 'storyline_' + league.id + '_') + digest(league.id + ':' + key)
        const matchupId = offseason ? null : hook.matchup?.matchupId ?? null
        const trade = hook.kind === 'completed_trade' || hook.kind === 'draft_pick_trade'
        const result = await post({
          leagueId: league.id, userId: s.enabledByUserId, text: await narrate(league.id, hook, s), hook,
          teams: hook.matchup ? [hook.matchup.a, hook.matchup.b] : hook.teams,
          tag: s.mentionManagers, everyone: offseason && trade && s.everyoneTrades,
          matchupId, includePoll: !!matchupId && isNativePlatform(league.platform) && s.includePoll && !polled.has(matchupId),
          messageId, auto: true, historyKey: key,
        })
        if (!result.ok) {
          if (result.error === 'forbidden' || result.error === 'imported') { run.refused++; break }
          else run.errors.push({ leagueId: league.id, error: result.error })
        } else if (result.created) {
          if (matchupId) polled.add(matchupId)
          run.posted++
        } else run.alreadyPosted++
      }
    } catch (e) {
      run.errors.push({ leagueId: league.id, error: (e instanceof Error ? e.message : String(e)).slice(0, 160) })
    }
  }
  return run
}

// Called only after settlement. The regular sweep retries interrupted sends with the same row id.
export async function onStudioTradeProcessed(leagueId: string, tradeId: string) {
  if (isAutoPostSweepDisabled()) return
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { id:true, platform:true, settings:true } })
  if (!league) return
  const s = readStorylineSettings(league.settings)
  if (!s.allMoves || !s.offseasonAutoPostAt || s.mode === 'review') return
  const report = await runStorylineAutoPost({ listLeagues: async () => [league], processedTradeId: tradeId })
  if (report.errors.length) console.warn('[studio] trade publication deferred', leagueId, tradeId)
}
