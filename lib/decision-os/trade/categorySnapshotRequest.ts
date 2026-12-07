import { getServerSession } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { assertLeagueMember } from '@/lib/league/league-access'
import { prisma } from '@/lib/prisma'
import { rateLimit } from '@/lib/rate-limit'
import { isNonStarterSlot, normalizeToken } from '@/lib/redraft/lineupValidation'
import { categoryUploadTemplate, validateCategoryUpload } from '@/lib/decision-os/trade/importedCategoryUpload'
import { readCategoryUpload, saveCategoryUpload, removeCategoryUpload } from '@/lib/decision-os/trade/importedCategoryUploadStore'
import { expandImportedTradeSlots } from '@/lib/decision-os/trade/importedPlayoffRules'

const MAX_BYTES = 128_000
const reply = (error: string, status: number) => NextResponse.json({ error }, { status })

async function context(req: NextRequest) {
  const leagueId = req.nextUrl.searchParams.get('leagueId')
  if (!leagueId || !/^[\w-]{1,64}$/.test(leagueId)) return { error: reply('Select a league first.', 400) }
  const userId = (await getServerSession(authOptions))?.user?.id
  if (!userId) return { error: reply('Sign in to review league data.', 401) }
  if (!rateLimit('trade-category-upload:' + userId, 30, 60_000).success) return { error: reply('Try again in a minute.', 429) }
  const access = await assertLeagueMember(leagueId, userId)
  if (!access.ok) return { error: reply('League membership is required.', access.status) }
  const { league } = access
  if (!['MLB', 'NHL', 'NBA'].includes(league.sport) || !['yahoo', 'espn', 'fantrax'].includes(league.platform) ||
    league.season == null) return { error: reply('This league has no imported category review.', 422) }
  const teams = await prisma.leagueTeam.findMany({ where: { leagueId, lifecycleState: { not: 'ARCHIVED' } },
    select: { externalId: true, teamName: true }, orderBy: { teamName: 'asc' }, take: 33 })
  if (teams.length < 2 || teams.length > 32 || teams.length !== league.leagueSize) {
    return { error: reply('Refresh the league to load the complete team list.', 422) }
  }
  const slots = expandImportedTradeSlots(league.settings, league.starters).map(normalizeToken).filter((slot) => !isNonStarterSlot(slot))
  return { league: { ...league, season: league.season }, teams, slots, userId }
}

export async function getTradeCategorySnapshot(req: NextRequest) {
  const access = await context(req)
  if (access.error) return access.error
  const now = new Date()
  const template = categoryUploadTemplate(access.league, access.teams, access.slots, now)
  if (!template) return reply('Refresh the league to import its scoring categories first.', 422)
  const snapshot = await readCategoryUpload(access.userId, access.league, now)
  return NextResponse.json({ template, snapshot }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function saveTradeCategorySnapshot(req: NextRequest) {
  const access = await context(req)
  if (access.error) return access.error
  if (Number(req.headers.get('content-length')) > MAX_BYTES) return reply('This snapshot exceeds 128 KB.', 413)
  const bytes = await req.text()
  if (Buffer.byteLength(bytes, 'utf8') > MAX_BYTES) return reply('This snapshot exceeds 128 KB.', 413)
  let input: unknown
  try { input = JSON.parse(bytes) } catch { return reply('Paste a valid league snapshot in JSON format.', 400) }
  const result = validateCategoryUpload(input, access.league, access.teams, access.slots, new Date())
  if (!result.data) return reply(result.error, 422)
  await saveCategoryUpload(access.userId, access.league.platformLeagueId, result.data)
  return NextResponse.json({ ok: true, asOf: result.data.asOf })
}

export async function deleteTradeCategorySnapshot(req: NextRequest) {
  const access = await context(req)
  if (access.error) return access.error
  await removeCategoryUpload(access.userId, access.league.id)
  return NextResponse.json({ ok: true })
}
