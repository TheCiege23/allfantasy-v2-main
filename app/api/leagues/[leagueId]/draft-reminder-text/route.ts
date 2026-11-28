import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { assertLeagueMember } from '@/lib/league/league-access'
import { hasSmsConsent } from '@/lib/sms/smsConsent'
import type { NotificationPreferences } from '@/lib/notification-settings/types'

/**
 * "Text me a reminder for the draft" (owner, 2026-11-28, Sleeper's Draft tab has it). Per league, per manager:
 * stored on the manager's own notification preferences as `leagues[leagueId].draftReminderText`, and read by the
 * notification dispatcher, which then also texts the existing day-before and hour-before draft reminder
 * (`draft_starting_soon`) for this league. A text still needs a verified phone with SMS consent and respects quiet
 * hours; `phoneReady` says whether that is in place, so the page can tell the manager to add a phone first.
 */
export const dynamic = 'force-dynamic'

async function viewer() {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  return session?.user?.id ?? null
}

async function readState(userId: string, leagueId: string) {
  const profile = await prisma.userProfile.findUnique({
    where: { userId },
    select: { notificationPreferences: true, phone: true, phoneVerifiedAt: true },
  })
  const prefs = (profile?.notificationPreferences as NotificationPreferences | null) ?? null
  return {
    enabled: prefs?.leagues?.[leagueId]?.draftReminderText === true,
    phoneReady: Boolean(profile?.phone && profile?.phoneVerifiedAt && hasSmsConsent(profile?.notificationPreferences, profile?.phone)),
    prefs,
  }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const userId = await viewer()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })
  const { enabled, phoneReady } = await readState(userId, leagueId)
  return NextResponse.json({ enabled, phoneReady })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const userId = await viewer()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
  if (typeof body?.enabled !== 'boolean') return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 })

  const { prefs, phoneReady } = await readState(userId, leagueId)
  const current = prefs ?? {}
  const leagues = { ...(current.leagues ?? {}) }
  leagues[leagueId] = { ...(leagues[leagueId] ?? {}), draftReminderText: body.enabled }
  await prisma.userProfile.update({
    where: { userId },
    data: { notificationPreferences: { ...current, leagues } as never },
  })
  return NextResponse.json({ enabled: body.enabled, phoneReady })
}
