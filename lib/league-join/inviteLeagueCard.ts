/**
 * What an invite link shows about the league before anyone joins (GET /api/leagues/join/preview), owner's ask
 * 2026-11-30: "the invite link, visually upgraded, opening on the draft page pre-draft with the draft info".
 *
 * Only what a person holding the invite may see before joining — the same facts the league's own lobby shows
 * a stranger: its name, sport, format, size, commissioner's display name, logo and the draft. Never member
 * names, emails, rosters or settings beyond those.
 */
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { countSeatsHeldByPeople } from '@/lib/league/leagueSeats'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'

export type InviteDraftStatus = 'unscheduled' | 'scheduled' | 'live' | 'complete'

export type InviteLeagueCard = {
  format: string
  teamCount: number | null
  teamsFilled: number
  imported?: boolean
  commissioner: string | null
  logoUrl: string | null
  draft: { status: InviteDraftStatus; at: string | null; type: string | null; rounds: number | null }
}

const FORMAT_LABELS: Record<string, string> = {
  dynasty: 'Dynasty',
  devy: 'Devy dynasty',
  c2c: 'Campus to Canton',
  keeper: 'Keeper',
  redraft: 'Redraft',
  best_ball: 'Best Ball',
  salary_cap: 'Salary cap',
}

const DRAFT_TYPE_LABELS: Record<string, string> = {
  snake: 'Snake',
  linear: 'Linear',
  auction: 'Auction',
  third_round_reversal: 'Snake (3rd-round reversal)',
}

export function inviteFormatLabel(league: { leagueType?: string | null; isDynasty?: boolean | null }): string {
  const type = String(league.leagueType ?? '').toLowerCase()
  if (FORMAT_LABELS[type] && type !== 'redraft') return FORMAT_LABELS[type]
  return isDynastyFamilyLeague(league) ? 'Dynasty' : FORMAT_LABELS[type] ?? 'Redraft'
}

export function inviteDraftStatus(session: { status?: string | null } | null, at: Date | null | undefined): InviteDraftStatus {
  const s = String(session?.status ?? '').toLowerCase()
  if (s === 'completed' || s === 'complete') return 'complete'
  if (s === 'in_progress' || s === 'paused' || s === 'live') return 'live'
  return at ? 'scheduled' : 'unscheduled'
}

export async function loadInviteLeagueCard(leagueId: string, nativeMemberCount?: number): Promise<InviteLeagueCard | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { platform: true, userId: true, leagueType: true, isDynasty: true, leagueSize: true, logoUrl: true, avatarUrl: true },
  })
  if (!league) return null
  const imported = isImportedPlatform(league.platform)
  const [teamsFilled, size, host, settings, session] = await Promise.all([
    // Imported rosters retain the provider owner ID even before an AllFantasy claim.
    imported
      ? prisma.leagueTeam.count({ where: { leagueId, claimedByUserId: { not: null } } })
      : nativeMemberCount ?? countSeatsHeldByPeople(prisma, leagueId),
    league.leagueSize ?? prisma.roster.count({ where: { leagueId } }),
    prisma.userProfile.findFirst({ where: { userId: league.userId }, select: { displayName: true } }),
    prisma.leagueSettings.findUnique({ where: { leagueId }, select: { draftDateUtc: true, draftType: true } }),
    prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { status: true, draftType: true, rounds: true },
    }),
  ])
  const draftType = String(session?.draftType ?? settings?.draftType ?? '').toLowerCase() || null
  return {
    format: inviteFormatLabel(league),
    teamCount: size || null,
    teamsFilled,
    imported,
    commissioner: host?.displayName ?? null,
    logoUrl: league.logoUrl ?? league.avatarUrl ?? null,
    draft: {
      status: inviteDraftStatus(session, settings?.draftDateUtc),
      at: settings?.draftDateUtc?.toISOString() ?? null,
      type: draftType ? DRAFT_TYPE_LABELS[draftType] ?? draftType : null,
      rounds: session?.rounds ?? null,
    },
  }
}
