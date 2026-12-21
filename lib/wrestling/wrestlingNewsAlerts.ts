import 'server-only'

/**
 * Opt-in WWE/AEW news alerts (owner, 2026-12-21).
 *
 * Who: only people who switched on "Wrestling news & results" — an opt-in category, off for everyone
 * by default (lib/notification-settings/types.ts). The dispatcher re-checks the switch per person, so
 * the audience query below only narrows the list; it is not what keeps anyone else out.
 *
 * Where: the bell, plus a phone push for news that gives nothing away. A headline that reads like a
 * result (lib/wrestling/wrestlingNewsRules.ts `isResultSpoiler`) goes to the bell only. Email and
 * text are never used: news an hour old in an inbox is noise.
 *
 * How often: the hourly NewsAPI pass of /api/cron/import-news hands its articles here. Each headline
 * is claimed once in `SportsDataCache` before sending, so a re-post or a retry never repeats it.
 *
 * Not here yet: results after WWE/AEW premium live events. Those need TheSportsDB's wrestling events,
 * whose response shape has not been captured into contracts/thesportsdb/fixtures yet.
 */

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { RunBudget } from '@/lib/cron/runBudget'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import {
  selectWrestlingStories,
  type WrestlingArticleInput,
  type WrestlingStory,
} from '@/lib/wrestling/wrestlingNewsRules'

/** Stories sent per run (the bell included). The rest wait for the next hour or age out. */
export const MAX_WRESTLING_STORIES_PER_RUN = 5
/** Phone pushes per UTC day across all wrestling stories; after that a story still reaches the bell. */
export const MAX_WRESTLING_PUSHES_PER_DAY = 4
const LEDGER_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_AUDIENCE = 20_000

/** People who switched wrestling alerts on. */
export async function listWrestlingAudience(): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ userId: string }>>`
    SELECT "userId" FROM user_profiles
    WHERE ("notificationPreferences"->'categories'->'wrestling'->>'enabled') = 'true'
    LIMIT ${MAX_AUDIENCE}
  `
  return rows.map((r) => r.userId)
}

/** How many wrestling stories already went to phones today (UTC). */
async function pushesSentToday(now: Date): Promise<number> {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  return prisma.sportsDataCache.count({
    where: {
      cacheKey: { startsWith: 'wrestling:news:' },
      createdAt: { gte: dayStart },
      data: { path: ['pushed'], equals: true },
    },
  })
}

/** Claim one story so no other run sends it. false = already sent. */
async function claimStory(story: WrestlingStory, pushed: boolean, now: Date): Promise<boolean> {
  try {
    await prisma.sportsDataCache.create({
      data: {
        cacheKey: story.storyKey,
        expiresAt: new Date(now.getTime() + LEDGER_TTL_MS),
        data: { sentAt: now.toISOString(), title: story.title, pushed } as Prisma.InputJsonValue,
      },
    })
    return true
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false
    throw err
  }
}

/** The push decision for one story: never for a spoiler, and only while today's push cap has room. */
export function shouldPushWrestlingStory(story: Pick<WrestlingStory, 'spoiler'>, pushedToday: number): boolean {
  return !story.spoiler && pushedToday < MAX_WRESTLING_PUSHES_PER_DAY
}

export type WrestlingDispatchResult = {
  articles: number
  candidates: number
  audience: number
  sent: number
  pushed: number
  bellOnly: number
  alreadySent: number
  stories: Array<{ promotion: string; title: string; push: boolean }>
}

export async function dispatchWrestlingNewsAlerts(input: {
  articles: WrestlingArticleInput[]
  now?: Date
  budget?: RunBudget
}): Promise<WrestlingDispatchResult> {
  const now = input.now ?? new Date()
  const out: WrestlingDispatchResult = {
    articles: input.articles.length,
    candidates: 0,
    audience: 0,
    sent: 0,
    pushed: 0,
    bellOnly: 0,
    alreadySent: 0,
    stories: [],
  }
  const stories = selectWrestlingStories(input.articles, now)
  out.candidates = stories.length
  if (stories.length === 0) return out

  const audience = await listWrestlingAudience()
  out.audience = audience.length
  // Nobody has it on: claim nothing, so a story is still fresh for the first person who does.
  if (audience.length === 0) return out

  let pushedToday = await pushesSentToday(now)
  for (const story of stories) {
    if (out.sent >= MAX_WRESTLING_STORIES_PER_RUN) break
    if (input.budget?.exhausted()) break
    const push = shouldPushWrestlingStory(story, pushedToday)
    if (!(await claimStory(story, push, now).catch(() => false))) {
      out.alreadySent++
      continue
    }
    const result = await dispatchNotification({
      userIds: audience,
      category: 'wrestling',
      type: 'wrestling_news',
      title: `${story.promotion} news`,
      body: `${story.title} — via ${story.sourceName}`,
      actionHref: story.url,
      actionLabel: `Read on ${story.sourceName}`,
      leagueId: null,
      severity: 'low',
      dedupePrefix: story.storyKey,
      skipChannels: { email: true, sms: true, ...(push ? {} : { push: true }) },
      meta: {
        promotion: story.promotion,
        source: story.sourceName,
        sourceUrl: story.url,
        spoiler: story.spoiler,
        occurredAt: story.publishedAt.toISOString(),
        detectedAt: now.toISOString(),
      },
    }).catch(async (err) => {
      await prisma.sportsDataCache.delete({ where: { cacheKey: story.storyKey } }).catch(() => undefined)
      throw err
    })
    if (result.failed > 0) {
      // Release the claim so the next hour retries; the dispatcher's own dedupe keeps the people it reached from a repeat.
      await prisma.sportsDataCache.delete({ where: { cacheKey: story.storyKey } }).catch(() => undefined)
      continue
    }
    out.sent++
    if (push) {
      out.pushed++
      pushedToday++
    } else out.bellOnly++
    out.stories.push({ promotion: story.promotion, title: story.title, push })
  }
  return out
}
