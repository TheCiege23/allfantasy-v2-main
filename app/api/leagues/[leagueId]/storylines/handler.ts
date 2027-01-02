import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getLeagueRole } from '@/lib/league/permissions'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { prisma } from '@/lib/prisma'
import { publicationKey, digest } from '@/lib/storyline-studio/editorial'
import { parseSettingsPatch } from '@/lib/storyline-studio/storylineSettings'
import {
  postStoryline,
  readStudioView,
  saveStudioSettings,
  storylineEntitled,
  storylineUpgradePath,
} from '@/lib/storyline-studio/storylineService'
import type { HookLanguage, StoryHook } from '@/lib/storyline-studio/types'

export const dynamic = 'force-dynamic'

/**
 * /api/leagues/[leagueId]/storylines — the Commissioner Hub's Storyline Studio.
 *
 *   GET            this week's hooks per matchup, and the auto-post switches
 *   PUT            { autoPost?, includePoll?, weekday?, hour?, timeZone? }
 *   POST           { action: 'post', hookId?, text, includePoll? } — post to the league chat
 *
 * Commissioner and co-commissioner only, AF Commissioner plan only (`commissioner_automation`);
 * without the plan GET answers `entitled: false` with the upgrade path and no hooks, and the writes
 * answer 402. Storyline posts in imported leagues go to the league's AllFantasy chat.
 *
 * ⚠ THE HOOK IS RE-BUILT HERE, NEVER TAKEN FROM THE CLIENT. A post names a hook by id; the facts it
 * carries and the matchup its poll belongs to come from the server's own read, so a client cannot
 * attach facts or a matchup the data does not have. The TEXT is the commissioner's — they may edit
 * it before posting, and it is posted as theirs.
 */

type Ctx = { params: Promise<{ leagueId: string }> }

async function gate(ctx: Ctx) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  const { leagueId } = await ctx.params
  if (!leagueId) return { error: NextResponse.json({ error: 'Missing leagueId' }, { status: 400 }) } as const
  const role = await getLeagueRole(leagueId, userId)
  if (role === null) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) } as const
  if (!(await canCommissionerAct(leagueId, userId, 'chat'))) {
    return { error: NextResponse.json({ error: 'Commissioner only' }, { status: 403 }) } as const
  }
  return { leagueId, userId } as const
}

function langOf(raw: unknown): HookLanguage {
  return raw === 'es' ? 'es' : 'en'
}

async function upsell(leagueId: string, userId: string) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } })
  return {
    entitled: false as const,
    native: isNativePlatform(league?.platform),
    platform: String(league?.platform ?? ''),
    upgradePath: await storylineUpgradePath(userId),
  }
}

export async function GET(req: Request, ctx: Ctx) {
  const g = await gate(ctx)
  if ('error' in g) return g.error
  if (!(await storylineEntitled(g.userId))) return NextResponse.json(await upsell(g.leagueId, g.userId))
  const lang = langOf(new URL(req.url).searchParams.get('lang'))
  const view = await readStudioView(g.leagueId, g.userId, lang)
  if (!view) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ entitled: true, ...view })
}

const SAVE_STATUS = { not_found: 404, imported: 409, not_entitled: 402, forbidden: 403 } as const

export async function PUT(req: Request, ctx: Ctx) {
  const g = await gate(ctx)
  if ('error' in g) return g.error
  const parsed = parseSettingsPatch(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  // Switching OFF is always allowed — a lapsed plan must still be able to stop its own posts.
  const turningOff = Object.keys(parsed.patch).length === 1 && (parsed.patch.autoPost === false || parsed.patch.offseasonAutoPost === false)
  if (!turningOff && !(await storylineEntitled(g.userId))) {
    return NextResponse.json({ error: 'not_entitled' }, { status: 402 })
  }
  if (parsed.patch.review) {
    const view = await readStudioView(g.leagueId, g.userId, parsed.patch.language ?? 'en')
    if (!view) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    const ids = new Set([...view.hooks.byMatchup.flatMap(m => m.hooks), ...view.hooks.league].map(h => h.reviewId))
    if (parsed.patch.review.ids.some(id => !ids.has(id))) return NextResponse.json({ error: 'story_changed' }, { status: 409 })
  }
  const result = await saveStudioSettings(g.leagueId, g.userId, parsed.patch)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: SAVE_STATUS[result.error] })
  const { enabledByUserId, ...rest } = result.settings
  return NextResponse.json({ settings: { ...rest, enabledByYou: enabledByUserId === g.userId } })
}

const POST_STATUS = { imported: 409, forbidden: 403, empty: 400, too_long: 400, not_found: 404, failed: 500 } as const

export async function POST(req: Request, ctx: Ctx) {
  const g = await gate(ctx)
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (body.action !== 'post') return NextResponse.json({ error: 'invalid_action' }, { status: 400 })
  if (!(await storylineEntitled(g.userId))) return NextResponse.json({ error: 'not_entitled' }, { status: 402 })

  let tag = false
  let everyone = false
  let hook: StoryHook | null = null
  if (typeof body.hookId === 'string' && body.hookId) {
    const view = await readStudioView(g.leagueId, g.userId, langOf(body.lang))
    if (!view) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    hook = [...view.hooks.byMatchup.flatMap((m) => m.hooks), ...view.hooks.league].find((h) => h.id === body.hookId) ?? null
    tag = !!view.settings?.mentionManagers
    everyone = !!view.settings?.everyoneTrades && view.phase === 'offseason' && (hook?.kind === 'completed_trade' || hook?.kind === 'draft_pick_trade')
    if (!hook) return NextResponse.json({ error: 'hook_not_found' }, { status: 404 })
  }

  const result = await postStoryline({
    leagueId: g.leagueId,
    userId: g.userId,
    text: typeof body.text === 'string' ? body.text : hook?.text ?? '',
    hook,
    ...(hook?.reviewId ? {
      historyKey: publicationKey(hook),
      messageId: (hook.week == null ? 'storyline_offseason_' : 'storyline_' + g.leagueId + '_') + digest(g.leagueId + ':' + publicationKey(hook)),
      teams: hook.matchup ? [hook.matchup.a, hook.matchup.b] : hook.teams, tag, everyone,
    } : {}),
    matchupId: hook?.matchup?.matchupId ?? null,
    includePoll: body.includePoll === true,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: POST_STATUS[result.error] })
  return NextResponse.json(result)
}
