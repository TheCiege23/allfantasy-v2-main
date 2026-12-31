import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { resolveDemoAdminActor } from '@/lib/demo-league/adminActor'
import { prisma } from '@/lib/prisma'
import { getLeagueRole, isCommissionerRole } from '@/lib/league/permissions'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { clearDemoSourceConfig, getDemoSourceConfig, setDemoSourceConfig } from '@/lib/demo-league/config'
import { describeDemoReplay, dropDemoReplay, prepareDemoReplay, refreshDemoReplay, resetDemoCache } from '@/lib/demo-league/service'
import { clearFrozenDemo, freezeDemoAtWeek, getFrozenDemo, listFreezableWeeks } from '@/lib/demo-league/frozenStore'
import { recordingOverview, startRecording, stopRecording } from '@/lib/demo-league/weekTimelineStore'

export const dynamic = 'force-dynamic'

/**
 * Admin-only: which of the admin's own leagues feeds the public demo.
 *
 * Three gates, all required to WRITE:
 *   1. `requireAdmin()` — the platform admin check (mutations never take the bearer variant).
 *   2. A real signed-in admin USER (an id), not only the shared admin password cookie —
 *      the next gate needs to know whose league it is. When the admin session names no
 *      account, the admin account signed in to the same browser supplies it
 *      (lib/demo-league/adminActor.ts).
 *   3. That user commissions the league. You can only publish a league you run.
 * Optionally narrowed further by DEMO_LEAGUE_ADMIN_EMAILS (comma-separated): when set,
 * only those admin emails may write, even among admins.
 */
function allowedEmail(email: string | undefined): boolean {
  const raw = (process.env.DEMO_LEAGUE_ADMIN_EMAILS ?? '').trim()
  if (!raw) return true
  const list = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return Boolean(email && list.includes(email.trim().toLowerCase()))
}

/**
 * Accept either id an operator is likely to have in hand: our `League.id` (a uuid), or the
 * PROVIDER's league id (`League.platformLeagueId` — the long number in a Sleeper URL, an ESPN
 * league id, …). The provider id is what a commissioner sees every day, and it is what was
 * pasted the first time this page was used.
 *
 * A provider id can match several rows: Sleeper gives each season its own league id, but other
 * providers keep one id across seasons, and two users can each import the same league. So: keep
 * only rows this user commissions, then take the newest season — that is the league that is
 * still syncing, which is the whole point of a live demo.
 */
async function resolveCommissionedLeague(
  input: string,
  userId: string,
): Promise<{ kind: 'ok'; id: string } | { kind: 'not_found' } | { kind: 'not_commissioner' }> {
  const byId = await prisma.league.findUnique({ where: { id: input }, select: { id: true } })
  const candidates = byId
    ? [{ id: byId.id, season: 0 }]
    : await prisma.league.findMany({
        where: { platformLeagueId: input },
        select: { id: true, season: true },
        orderBy: { season: 'desc' },
        take: 20,
      })
  if (candidates.length === 0) return { kind: 'not_found' }
  for (const c of candidates) {
    if (isCommissionerRole(await getLeagueRole(c.id, userId))) return { kind: 'ok', id: c.id }
  }
  return { kind: 'not_commissioner' }
}

async function describe() {
  const cfg = await getDemoSourceConfig()
  if (!cfg) return { configured: false as const }
  const league = await prisma.league.findUnique({ where: { id: cfg.leagueId }, select: { id: true, name: true, platform: true, sport: true, season: true } })
  // Only what the admin screen shows: never the snapshot itself.
  const frozenRow = await getFrozenDemo().catch(() => null)
  const frozen = frozenRow && frozenRow.leagueId === cfg.leagueId
    ? { week: frozenRow.week, season: frozenRow.season, capturedAt: frozenRow.capturedAt }
    : null
  return {
    configured: true as const,
    source: cfg,
    league,
    frozen,
    // The replay visitors can watch on the frozen week, when that week was recorded: its length only.
    replay: frozen ? await replayFor(frozen.week) : null,
    finishedWeeks: await listFreezableWeeks(cfg.leagueId),
    // The recording switch and what has been recorded: weeks, counts and times. Never a recorded row.
    // A failed read shows the panel as "cannot record" rather than taking the whole screen down.
    recording: await recordingOverview(cfg.leagueId).catch(() => null),
  }
}

/** The stored replay, only when it is for the week the demo is frozen on. Never its content. */
async function replayFor(week: number): Promise<{ week: number; steps: number } | null> {
  const replay = await describeDemoReplay().catch(() => null)
  return replay && replay.week === week ? { week: replay.week, steps: replay.steps } : null
}

export async function GET() {
  const a = await requireAdmin()
  if (!a.ok) return a.res
  return NextResponse.json(await describe())
}

export async function PUT(req: Request) {
  const a = await requireAdmin()
  if (!a.ok) return a.res
  const actor = await resolveDemoAdminActor(a.user)
  if (!actor.ok) return NextResponse.json({ error: actor.say }, { status: 403 })
  const userId = actor.id
  if (!allowedEmail(actor.email)) return NextResponse.json({ error: 'This admin account may not change the demo league.' }, { status: 403 })

  let leagueId = ''
  try {
    const body = (await req.json()) as { leagueId?: unknown }
    leagueId = typeof body.leagueId === 'string' ? body.leagueId.trim() : ''
  } catch {
    return NextResponse.json({ error: 'Send JSON: { "leagueId": "..." }' }, { status: 400 })
  }
  if (!leagueId) return NextResponse.json({ error: 'leagueId is required' }, { status: 400 })

  const resolved = await resolveCommissionedLeague(leagueId, userId)
  if (resolved.kind === 'not_found') {
    return NextResponse.json(
      { error: 'No league with that ID. Use the AllFantasy league ID, or the ID from Sleeper, ESPN, Fantrax or another provider.' },
      { status: 404 },
    )
  }
  if (resolved.kind === 'not_commissioner') {
    return NextResponse.json({ error: 'You can only use a league you commission as the demo source.' }, { status: 403 })
  }

  // A frozen week belongs to the league it was taken from; a new source starts live. So does a
  // recording: it stops, and what it already recorded stays under the league it was recorded from.
  // The replay goes with the frozen week it was prepared for.
  await clearFrozenDemo()
  await dropDemoReplay()
  await stopRecording()
  await setDemoSourceConfig(resolved.id, userId)
  resetDemoCache()
  console.info('[admin/demo-league] demo source changed', { by: userId })
  return NextResponse.json(await describe())
}

/**
 * Two switches and one button, one set of gates (the same three as PUT):
 *
 *   `{ "week": 12 }` / `{ "week": null }`                       freeze the demo on a finished week, or go back to live
 *   `{ "record": { "fromWeek": 16, "toWeek": 17 } }` / `{ "record": null }`   record those weeks as they are played, or stop
 *   `{ "replay": "refresh" }`                                    build the frozen week's replay again, and change nothing else
 *
 * Freezing changes what `/demo` shows. Recording changes nothing a visitor sees: it only keeps a
 * timeline of the source league for a later replay, and it switches itself off after `toWeek`.
 */
export async function POST(req: Request) {
  const a = await requireAdmin()
  if (!a.ok) return a.res

  let body: { week?: unknown; record?: unknown; replay?: unknown } = {}
  let readable = true
  try {
    const parsed: unknown = await req.json()
    if (parsed && typeof parsed === 'object') body = parsed as { week?: unknown; record?: unknown; replay?: unknown }
    else readable = false
  } catch {
    readable = false
  }
  const recording = 'record' in body

  const actor = await resolveDemoAdminActor(a.user)
  if (!actor.ok) return NextResponse.json({ error: actor.say }, { status: 403 })
  const userId = actor.id
  if (!allowedEmail(actor.email)) return NextResponse.json({ error: 'This admin account may not change the demo league.' }, { status: 403 })
  if (!readable) {
    return NextResponse.json({ error: 'Send JSON: { "week": 12 } to freeze, or { "week": null } to go back to live.' }, { status: 400 })
  }
  const week = body.week

  const cfg = await getDemoSourceConfig()
  if (!cfg) return NextResponse.json({ error: 'Set a demo source league first.' }, { status: 409 })
  // The source was set by someone who commissioned it then; ask the one rule again now, for whoever is
  // acting. 'view' = any commissioner of the league: neither switch changes anything in the league.
  if (!(await canCommissionerAct(cfg.leagueId, userId, 'view'))) {
    return NextResponse.json({ error: recording ? 'You can only record a league you commission.' : 'You can only freeze a league you commission.' }, { status: 403 })
  }

  if (recording) return recordWeeks(cfg.leagueId, userId, body.record)
  if ('replay' in body) return refreshReplay(userId, body.replay)

  if (week === null) {
    await clearFrozenDemo()
    await dropDemoReplay()
    resetDemoCache()
    console.info('[admin/demo-league] demo unfrozen', { by: userId })
    return NextResponse.json(await describe())
  }
  if (typeof week !== 'number' || !Number.isInteger(week) || week < 1 || week > 30) {
    return NextResponse.json({ error: 'week must be a whole number, or null to go back to live.' }, { status: 400 })
  }

  const result = await freezeDemoAtWeek(cfg.leagueId, week, userId)
  if (!result.ok) {
    const weeks = result.finishedWeeks.length ? ` Finished weeks: ${result.finishedWeeks.join(', ')}.` : ''
    const error =
      result.reason === 'source_missing' ? 'The demo source league could not be read.'
      : result.reason === 'no_such_week' ? `The league has no week ${week}.${weeks}`
      : `Week ${week} is not finished yet, so it cannot be frozen.${weeks}`
    return NextResponse.json({ error }, { status: result.reason === 'source_missing' ? 404 : 409 })
  }
  // Freezing on a week that was recorded is what turns its replay on. A week that was not recorded,
  // or cannot be replayed, simply has none: the freeze stands either way, so this never fails it.
  const season = result.frozen.season
  const replay = season == null ? null : await prepareDemoReplay(season, week).catch(() => null)
  resetDemoCache()
  console.info('[admin/demo-league] demo frozen', { by: userId, week, replay: replay?.ok ? replay.steps : replay?.reason ?? 'none' })
  return NextResponse.json(await describe())
}

/** The replay button of POST. The caller has already passed every gate. */
async function refreshReplay(userId: string, replay: unknown) {
  if (replay !== 'refresh') return NextResponse.json({ error: 'Send { "replay": "refresh" } to build the replay again.' }, { status: 400 })
  const built = await refreshDemoReplay().catch(() => ({ ok: false as const, reason: 'error' as const }))
  console.info('[admin/demo-league] demo replay refreshed', { by: userId, replay: built?.ok ? built.steps : built?.reason ?? 'not_frozen' })
  if (built?.ok) return NextResponse.json(await describe())
  const error =
    built == null ? 'The demo is not frozen on a week, so it has no replay to refresh.'
    : built.reason === 'not_recorded' ? 'That week was not recorded, so it has no replay.'
    : built.reason === 'too_short' ? 'Too little of that week was recorded to replay it.'
    : 'The replay could not be built again. Visitors still have the one they had.'
  return NextResponse.json({ error }, { status: 409 })
}

/** The recording half of POST. The caller has already passed every gate. */
async function recordWeeks(leagueId: string, userId: string, record: unknown) {
  if (record === null) {
    await stopRecording()
    console.info('[admin/demo-league] week recording stopped', { by: userId })
    return NextResponse.json(await describe())
  }
  const r = (record && typeof record === 'object' ? record : {}) as { fromWeek?: unknown; toWeek?: unknown }
  const { fromWeek, toWeek } = r
  if (typeof fromWeek !== 'number' || typeof toWeek !== 'number' || !Number.isInteger(fromWeek) || !Number.isInteger(toWeek) || fromWeek > toWeek) {
    return NextResponse.json({ error: 'Choose a first and a last week to record, or send { "record": null } to stop.' }, { status: 400 })
  }

  const result = await startRecording(leagueId, fromWeek, toWeek, userId)
  if (!result.ok) {
    const open = result.recordableWeeks.length ? ` Weeks that can still be recorded: ${result.recordableWeeks.join(', ')}.` : ''
    const error =
      result.reason === 'source_missing' ? 'The demo source league could not be read.'
      : result.reason === 'unsupported_league' ? 'Only a Sleeper NFL league can be recorded: it is the only kind whose player points update during games.'
      : `Those weeks cannot be recorded: a week must be part of this league’s season and have games left to play.${open}`
    return NextResponse.json({ error }, { status: result.reason === 'source_missing' ? 404 : 409 })
  }
  console.info('[admin/demo-league] week recording started', { by: userId, fromWeek, toWeek })
  return NextResponse.json(await describe())
}

export async function DELETE() {
  const a = await requireAdmin()
  if (!a.ok) return a.res
  const actor = await resolveDemoAdminActor(a.user)
  if (!actor.ok) return NextResponse.json({ error: actor.say }, { status: 403 })
  if (!allowedEmail(actor.email)) return NextResponse.json({ error: 'This admin account may not change the demo league.' }, { status: 403 })
  await clearFrozenDemo()
  await dropDemoReplay()
  await stopRecording()
  await clearDemoSourceConfig()
  resetDemoCache()
  return NextResponse.json({ configured: false })
}
