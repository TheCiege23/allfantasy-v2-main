import { NextResponse } from 'next/server'
import { commissionerAccessResponse, canCommissionerAct } from '@/lib/league/commissionerAccess'
import { requireEntitlement } from '@/lib/subscription/requireEntitlement'
import { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'
import { completeConnectedTask, parseWorkbookLayout, readConnectedWorkspace, saveWorkbook } from '@/lib/core-app/commissioner/connectedWorkspace'
import { decideParity, finishClosedParity, readParityPositionReplay, readParityWorkflow, recoverParityDecision } from '@/lib/core-app/commissioner/parityWorkflowService'
import { hasPatternProvider, recordTransactionScan, scanTransactionPatterns, TRANSACTION_SCAN_ACTION } from '@/lib/integrity/scanTransactionPatterns'
import { parseManagerFollowUpPolicy } from '@/lib/commissioner-hub/followUpPolicy'
import { recordManagerContact, saveFollowUpPolicy } from '@/lib/core-app/commissioner/managerFollowUp'
import { reviewConnectedProspect, settleConnectedExile } from '@/lib/core-app/commissioner/connectedSpecialty'
import { readRoadToGloryWorkbook } from '@/lib/core-app/commissioner/roadToGloryWorkbook'
import { prisma } from '@/lib/prisma'
import { buildIntegrityCoverage } from '@/lib/integrity/coverage'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ leagueId: string }> }

async function gate(ctx: Ctx, integrity = false) {
  const userId = await requireEntitlement(integrity ? 'commissioner_integrity_monitoring' : 'commissioner_automation')
  if (userId instanceof NextResponse) return userId
  const { leagueId } = await ctx.params
  const error = await commissionerAccessResponse(leagueId, userId, 'view')
  return error ?? { userId, leagueId }
}

export async function GET(req: Request, ctx: Ctx) {
  const panel = new URL(req.url).searchParams.get('panel')
  const access = await gate(ctx, panel === 'integrity')
  if (access instanceof NextResponse) return access
  const { leagueId, userId } = access
  if (panel === 'activity') {
    const [data, canEditPolicy, canRecordContact] = await Promise.all([readActivityCalendar(leagueId),
      canCommissionerAct(leagueId, userId, 'head'), canCommissionerAct(leagueId, userId, 'chat')])
    return data ? NextResponse.json({ ...data, canEditPolicy, canRecordContact }) : NextResponse.json(null, { status: 404 })
  }
  if (panel === 'rotoGrid') {
    const { readCommissionerRotoGrid } = await import('@/lib/core-app/commissioner/rotoGrid')
    return NextResponse.json(await readCommissionerRotoGrid(leagueId))
  }
  if (panel === 'automationStatus') {
    const { readCommissionerAutomationStatus } = await import('@/lib/core-app/commissioner/automationStatus')
    return NextResponse.json(await readCommissionerAutomationStatus(leagueId))
  }
  if (panel === 'connected') return NextResponse.json(await readConnectedWorkspace(leagueId, userId))
  if (panel === 'workbookPublication') {
    const { collegeProSheetStatus } = await import('@/lib/core-app/commissioner/collegeProSheetPublication')
    return NextResponse.json(await collegeProSheetStatus(leagueId, userId))
  }
  if (panel === 'workbook') {
    const result = await readRoadToGloryWorkbook(leagueId, userId)
    return NextResponse.json(result, { status: result.ok ? 200 : result.status })
  }
  if (panel === 'positionReplay') {
    const raw = new URL(req.url).searchParams.get('adjustment')
    const adjustment = raw === null ? 10 : /^-?\d{1,2}$/.test(raw) ? Number(raw) : NaN
    if (!Number.isInteger(adjustment) || adjustment < -25 || adjustment > 25 || adjustment === 0) {
      return NextResponse.json({ error: 'Use a whole percentage between -25 and 25, excluding zero.' }, { status: 400 })
    }
    return NextResponse.json(await readParityPositionReplay(leagueId, adjustment))
  }
  if (panel === 'parity') {
    const id = new URL(req.url).searchParams.get('replayId')
    if (id && !/^[0-9a-f]{24}$/.test(id)) return NextResponse.json({ error: 'Unknown scoring replay.' }, { status: 400 })
    return NextResponse.json(await readParityWorkflow(leagueId, userId, id ?? undefined))
  }
  if (panel === 'integrity') {
    const [league, last, settings, season] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, sport: true, settings: true } }),
      prisma.leagueAuditLog.findFirst({ where: { leagueId, actionType: TRANSACTION_SCAN_ACTION },
        orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      prisma.leagueIntegritySettings.findUnique({ where: { leagueId }, select: { tankingMonitorEnabled: true, collusionMonitoringEnabled: true,
        lastCollusionScanAt: true, lastTankingScanAt: true } }),
      prisma.redraftSeason.findFirst({ where: { leagueId }, select: { id: true } }),
    ])
    return NextResponse.json({ supported: league != null && hasPatternProvider(league.platform), lastScanAt: last?.createdAt.toISOString() ?? null,
      yahooArchive: league?.platform?.toLowerCase() === 'yahoo' && settings?.collusionMonitoringEnabled === true && await canCommissionerAct(leagueId, userId, 'trades'),
      coverage: league ? buildIntegrityCoverage({ platform: league.platform, settings: league.settings, sport: league.sport, hasNativeRedraftSeason: Boolean(season),
        yahooValuationEnabled: settings?.collusionMonitoringEnabled, tankingEnabled: settings?.tankingMonitorEnabled ?? true,
        lastCollusionScanAt: settings?.lastCollusionScanAt ?? null, lastTankingScanAt: settings?.lastTankingScanAt ?? null }) : null })
  }
  return NextResponse.json({ error: 'Unknown commissioner panel.' }, { status: 400 })
}

export async function POST(req: Request, ctx: Ctx) {
  const body = await req.json().catch(() => null)
  const action = body?.action
  const access = await gate(ctx, action === 'scan' || action === 'yahooArchive')
  if (access instanceof NextResponse) return access
  const { leagueId, userId } = access
  if (action === 'activityPolicy') {
    const refused = await commissionerAccessResponse(leagueId, userId, 'head')
    if (refused) return refused
    const policy = parseManagerFollowUpPolicy(body)
    if (!policy) return NextResponse.json({ error: 'Enter valid inactivity days.' }, { status: 400 })
    return NextResponse.json({ ok: await saveFollowUpPolicy(leagueId, userId, policy) })
  }
  if (action === 'managerContact' && typeof body.id === 'string' && body.id.length <= 128) {
    const refused = await commissionerAccessResponse(leagueId, userId, 'chat')
    if (refused) return refused
    return await recordManagerContact(leagueId, userId, body.id) ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'This team no longer needs follow-up.' }, { status: 409 })
  }
  if (action === 'connectedTask' && typeof body.id === 'string' && body.id.length <= 128) {
    return await completeConnectedTask(leagueId, userId, body.id) ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'This connected task is no longer available.' }, { status: 409 })
  }
  if ((action === 'exileReturn' || action === 'prospectApprove' || action === 'prospectReject') && typeof body.targetLeague === 'string' && body.targetLeague.length <= 128) {
    const workspace = await readConnectedWorkspace(leagueId, userId)
    const exile = workspace?.specialty?.exile
    if (action === 'exileReturn' && exile?.ready && exile.leagueId === body.targetLeague) {
      return await settleConnectedExile(body.targetLeague, userId) ? NextResponse.json({ ok: true })
        : NextResponse.json({ error: 'The scheduled return is no longer ready.' }, { status: 409 })
    }
    const prospect = workspace?.specialty?.prospects.find((item) => item.id === body.id && item.leagueId === body.targetLeague && item.writable)
    if (action !== 'exileReturn' && prospect) {
      const result = await reviewConnectedProspect(prospect.leagueId, userId, prospect.id, prospect.kind, action === 'prospectApprove')
      return NextResponse.json(result, { status: result.ok ? 200 : 409 })
    }
    return NextResponse.json({ error: 'This league action is no longer available.' }, { status: 409 })
  }
  if (action === 'yahooArchive') {
    const refused = await commissionerAccessResponse(leagueId, userId, 'trades')
    if (refused) return refused
    const day = (value: unknown) => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
      const time = new Date(value + 'T00:00:00.000Z')
      return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === value ? time : null
    }
    const start = day(body.from)
    const last = day(body.through)
    const end = last ? new Date(Math.min(Date.now(), last.getTime() + 86_400_000 - 1)) : null
    if (!start || !end || start > end || end.getTime() - start.getTime() > 366 * 86_400_000) {
      return NextResponse.json({ error: 'Choose a valid archive date range of up to one year.' }, { status: 400 })
    }
    const cursor = body.cursorAt || body.cursorId ? { at: body.cursorAt, id: body.cursorId } : null
    if (cursor && (typeof cursor.id !== 'string' || cursor.id.length < 1 || cursor.id.length > 128 ||
      typeof cursor.at !== 'string' || !Number.isFinite(Date.parse(cursor.at)) ||
      Date.parse(cursor.at) < start.getTime() || Date.parse(cursor.at) > end.getTime())) {
      return NextResponse.json({ error: 'The archive has changed. Start from the selected dates again.' }, { status: 400 })
    }
    const [league, settings] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } }),
      prisma.leagueIntegritySettings.findUnique({ where: { leagueId }, select: { collusionMonitoringEnabled: true } }),
    ])
    if (league?.platform?.toLowerCase() !== 'yahoo' || !settings?.collusionMonitoringEnabled) {
      return NextResponse.json({ error: 'Turn on Yahoo trade monitoring before reviewing imported history.' }, { status: 409 })
    }
    const { reviewYahooTradeArchive } = await import('@/lib/integrity/scanImportedTrades')
    return NextResponse.json(await reviewYahooTradeArchive(leagueId, start, end, cursor))
  }
  if (action === 'scan') {
    const refused = await commissionerAccessResponse(leagueId, userId, 'trades')
    if (refused) return refused
    const now = new Date()
    const result = await scanTransactionPatterns(leagueId, now)
    await recordTransactionScan(leagueId, result, now, userId)
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } })
    if (league?.platform.toLowerCase() !== 'yahoo') return NextResponse.json(result)
    const settings = await prisma.leagueIntegritySettings.findUnique({ where: { leagueId }, select: { collusionMonitoringEnabled: true } })
    if (!settings?.collusionMonitoringEnabled) return NextResponse.json(result)
    try {
      const { scanYahooTradeHistory } = await import('@/lib/integrity/scanImportedTrades')
      const valued = await scanYahooTradeHistory(leagueId, now, Date.now() + 6500)
      return NextResponse.json({ ...result, valued })
    } catch {
      return NextResponse.json({ ...result, valuationUnavailable: true })
    }
  }
  if (action === 'workbookPublication') {
    const refused = await commissionerAccessResponse(leagueId, userId, 'head')
    if (refused) return refused
    const publication = await import('@/lib/core-app/commissioner/collegeProSheetPublication')
    if (typeof body.enabled === 'boolean') {
      const ok = await publication.setCollegeProSheetPublication(leagueId, userId, body.enabled)
      return ok ? NextResponse.json({ ok: true }) : NextResponse.json({
        error: 'Save the shared workbook on both leagues and authorize the destination for publishing.',
      }, { status: 409 })
    }
    try {
      const result = await publication.publishCollegeProSheetNow(leagueId, userId)
      return result ? NextResponse.json(result) : NextResponse.json({ error: 'Turn on standings publication first.' }, { status: 409 })
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not publish standings.' }, { status: 502 })
    }
  }
  if (action === 'workbook' && typeof body.sheet === 'string' && body.sheet.length <= 300) {
    const refused = await commissionerAccessResponse(leagueId, userId, 'head')
    if (refused) return refused
    const layout = body.tab === undefined ? undefined : parseWorkbookLayout(body)
    if (layout === null) return NextResponse.json({ error: 'Enter a tab, first data row, and three or four distinct column letters.' }, { status: 400 })
    const result = await saveWorkbook(leagueId, userId, body.sheet, layout)
    return NextResponse.json(result, { status: result.ok ? 200 : 400 })
  }
  if (action === 'finishParity' && typeof body.id === 'string' && body.id.length <= 64) {
    return await finishClosedParity(leagueId, userId, body.id) ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'This vote is still open or already processed.' }, { status: 409 })
  }
  if (action === 'recoverParity' && typeof body.id === 'string' && body.id.length <= 64) {
    return await recoverParityDecision(leagueId, userId, body.id) ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'This proposal is no longer eligible for recovery.' }, { status: 409 })
  }
  if ((action === 'accept' || action === 'decline' || action === 'poll') && typeof body.id === 'string') {
    const result = await decideParity(leagueId, userId, body.id, action)
    return NextResponse.json(result, { status: result.ok ? 200 : result.status })
  }
  return NextResponse.json({ error: 'Unknown commissioner action.' }, { status: 400 })
}
