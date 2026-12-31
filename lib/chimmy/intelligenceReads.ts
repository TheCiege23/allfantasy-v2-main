import 'server-only'
import { fromZonedTime } from 'date-fns-tz'
import { prisma } from '@/lib/prisma'
import { getFantasyDayWindowUTC } from '@/lib/time-engine/windows'
import { resolveUserTimezone } from '@/lib/time-engine/resolveTimezone'
import { dedupeFixtures } from '@/lib/sports/dedupeFixtures'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import type { ChimmyLeagueSnapshot } from './chimmy-league-snapshot'
import type { ChimmyPlanAllowanceState } from './planAllowance'
import { SPORTS, sportsIn } from './intelligence'

const HELP = {
  briefing:
    'Your Chimmy briefing covers unread alerts from the last 24 hours. Check the current lineup and injury report before acting.',
  settings: 'Open Settings and choose the section you want to change.',
  profile: 'Open Profile to edit your public details.',
  account: 'Open Account to review account options. Contact Support if your requested change is unavailable.',
  support: 'Describe the problem, platform and approximate time. Leave passwords and payment details out.',
  security: 'Use Security to review sign-in options. Never share passwords or verification codes in chat.',
  connected:
    'Open Connected Accounts to review or reconnect a provider. Check Sync before relying on an imported roster.',
  legacy: 'Open Legacy import, choose the provider and check which seasons were imported in Career.',
  billing: 'Review your subscription in Billing. Manage store purchases through the original store.',
  notifications:
    'Review notification settings and device permissions. Individual alert mutes and league rules can also suppress delivery.',
  tokens:
    'Included Chimmy answers reset separately from your token balance. Paid answers require a confirmed quote.',
}

export async function accountHelp(
  topic: keyof typeof HELP,
  q: string,
  userId: string,
  email: string | null,
  league: ChimmyLeagueSnapshot | null,
  allowance: () => Promise<ChimmyPlanAllowanceState | null>,
) {
  const lines = [HELP[topic]]
  try {
    if (topic === 'tokens' || topic === 'billing') {
      const state = await allowance()
      if (state)
        lines.push(
          state.planName +
            ' • ' +
            state.remaining +
            ' of ' +
            state.limit +
            ' included answers left. Reset ' +
            state.resetsAt.slice(0, 10) +
            ' at 00:00 UTC.',
        )
      if (topic === 'tokens') {
        const { TokenBalanceResolver } = await import('@/lib/tokens/TokenBalanceResolver')
        const wallet = await new TokenBalanceResolver().resolveForUser(userId, email)
        lines.push('Balance ' + Number(wallet.balance) + ' tokens.')
        if (/history|spent|go\b|usage|charge/i.test(q)) {
          const { TokenSpendService } = await import('@/lib/tokens/TokenSpendService')
          const rows = await new TokenSpendService().listUsageHistory(userId, { limit: 5 })
          lines.push(rows.length ? 'Latest token entries (UTC)' : 'No recent entries found.')
          for (const row of rows)
            lines.push(
              row.createdAt.slice(0, 10) +
                ' • ' +
                (row.spendFeatureLabel || row.entryType) +
                ' ' +
                row.tokenDelta,
            )
        }
      }
    }
    if (topic === 'connected') {
      const { getSettingsSnapshot } = await import('@/lib/user-settings/SettingsQueryService')
      const settings = (await getSettingsSnapshot(userId))?.settings
      if (settings) {
        const connected = settings.importConnections.filter((x) => x.linked).map((x) => x.id)
        lines.push('Linked import providers • ' + (connected.join(', ') || 'none recorded'))
      }
      if (league)
        lines.push(
          'Selected league • ' +
            league.platform +
            ' • last recorded sync ' +
            (league.lastSyncedAt?.toISOString() || 'unknown'),
        )
    }
    if (topic === 'briefing') {
      const recent = await prisma.platformNotification.findMany({
        where: {
          userId,
          type: 'chimmy_alert',
          readAt: null,
          createdAt: { gte: new Date(Date.now() - 86400000) },
        },
        select: { createdAt: true, meta: true },
        orderBy: { createdAt: 'desc' },
        take: 101,
      })
      const groups = new Map<string, number>()
      const seen = new Set<string>()
      for (const row of recent.slice(0, 100)) {
        const meta = (row.meta ?? {}) as Record<string, unknown>
        if (meta.lifecycleState === 'dismissed') continue
        if (typeof meta.dedupeKey === 'string') {
          if (seen.has(meta.dedupeKey)) continue
          seen.add(meta.dedupeKey)
        }
        const label =
          typeof meta.alertType === 'string' && /^[a-z_]{1,60}$/i.test(meta.alertType)
            ? meta.alertType.replace(/_/g, ' ')
            : 'other'
        groups.set(label, (groups.get(label) ?? 0) + 1)
      }
      for (const [key, count] of groups) lines.push(key + ' • ' + count)
      if (!groups.size) lines.push('No unread Chimmy alerts found in this window.')
      if (recent.length > 100) lines.push('Only the 100 most recent notifications were checked.')
    }
    if (topic === 'notifications' || topic === 'briefing') {
      const { loadChimmyAlertPreferences } = await import('@/lib/chimmy-alerts/ChimmyAlertPreferencesService')
      const p = await loadChimmyAlertPreferences(userId)
      lines.push(
        'Chimmy frequency ' +
          (p.frequency ?? 'default') +
          ' • ' +
          (p.mutedClasses?.length ?? 0) +
          ' muted categories • ' +
          (p.mutedTypes?.length ?? 0) +
          ' muted alert types.',
      )
    }
  } catch {
    lines.push('I could not verify the latest account data. Check the linked screen before making changes.')
  }
  return lines.join('\n')
}

export async function localSlate(q: string, userId: string, now = new Date()) {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timezone: true } })
  const tz = resolveUserTimezone(profile?.timezone)
  const today = getFantasyDayWindowUTC(tz, now)
  const offset = /tomorrow/i.test(q) ? 1 : /yesterday|last night/i.test(q) ? -1 : 0
  const day = getFantasyDayWindowUTC(
    tz,
    new Date(today.windowStartUTC.getTime() + (12 + 24 * offset) * 3600000),
  )
  const evening = /tonight|last night/i.test(q)
  const start = evening ? fromZonedTime(day.calendarDateInUserTz + 'T17:00:00', tz) : day.windowStartUTC
  const asked = sportsIn(q)
  const sports = asked.length ? asked : [...SPORTS]
  const limit = 5000
  const rows = await prisma.sportsGame.findMany({
    where: { sport: { in: sports, mode: 'insensitive' }, startTime: { gte: start, lte: day.windowEndUTC } },
    select: { sport: true, startTime: true, homeTeam: true, awayTeam: true, fetchedAt: true, status: true },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  })
  const label =
    day.calendarDateInUserTz + ' • ' + tz + (evening ? ' • starts from 5 pm' : ' • full calendar day')
  if (rows.length > limit)
    return label + '\nToo many provider records to verify a total. Please choose one sport.'
  const unique = dedupeFixtures(rows.map((r) => ({ ...r, sport: String(r.sport).toUpperCase() })))
  const counts = new Map<string, number>()
  let excluded = 0
  for (const game of unique) {
    const status = normalizeGameStatus(game.status)
    if (status === 'cancelled' || status === 'postponed' || status === 'unknown') {
      excluded++
      continue
    }
    counts.set(game.sport, (counts.get(game.sport) || 0) + 1)
  }
  return [
    label,
    unique.length
      ? String(unique.length - excluded) + ' listed games across the requested schedule.'
      : 'No fixtures verified. Coverage may be incomplete.',
    ...sports.map((s) => s + ' • ' + (counts.get(s) ?? 'none verified')),
    'AllFantasy schedule • ' +
      excluded +
      ' cancelled, postponed or unclassified fixtures excluded. Counts depend on provider coverage.',
  ].join('\n')
}

export async function careerRecord(q: string, userId: string) {
  const { getCareerScreen } = await import('@/lib/core-app/careerScreen')
  const { NO_CAREER_FILTER } = await import('@/lib/core-app/careerModel')
  const requested = ['sleeper', 'espn', 'yahoo', 'fantrax', 'allfantasy'].filter((p) =>
    q
      .toLowerCase()
      .replace(/all fantasy/g, 'allfantasy')
      .includes(p),
  )
  const years = q.match(/\b(?:19|20)\d{2}\b/g)?.map(Number) ?? []
  const sport = sportsIn(q)
  if (sport.length > 1 || years.length > 2)
    return 'Choose one sport and a season or season range to compare records.'
  const lines = await Promise.all(
    (requested.length ? requested : [null]).map(async (platform) => {
      const { data } = await getCareerScreen(
        userId,
        {
          ...NO_CAREER_FILTER,
          platform,
          sport: sport[0] ?? null,
          fromSeason: years.length ? Math.min(...years) : null,
          toSeason: years.length ? Math.max(...years) : null,
        },
        'overview',
      )
      const scope = [platform || 'All linked platforms', sport[0], years.join('–')]
        .filter(Boolean)
        .join(' • ')
      return (
        scope +
        ' — ' +
        (data.leaguesPlayed
          ? [data.wins, data.losses, data.ties].join('-') +
            ' (W-L-T), ' +
            data.championships +
            ' titles across ' +
            data.leaguesPlayed +
            ' finished league-seasons.'
          : 'No finished seasons on file.')
      )
    }),
  )
  return lines.concat('Source • Career. Missing imports and active seasons are excluded.').join('\n')
}
