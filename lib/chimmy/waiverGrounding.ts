import 'server-only'

import { prisma } from '@/lib/prisma'
import { importedWaiverSettings } from '@/lib/core-app/waiverRowMeta'

/**
 * Only the manager's live waiver decision can verify pending claims.
 * The settings block alone has no claim history or outcomes.
 */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

type WaiverSettings = {
  waiverType: string
  processingDayOfWeek: number | null
  processingTimeUtc: string | null
  claimLimitPerPeriod: number | null
  claimLimitPerWeek: number | null
  faabBudget: number | null
  tiebreakRule: string | null
  lockType: string | null
  instantFaAfterClear: boolean
  waiverOrderResetPolicy: string | null
  postGameWaiverBehavior: string | null
}

/**
 * Waiver rules for the league in scope, plus this user's FAAB and priority when
 * on file. Returns null when the league has no waiver settings, so the prompt
 * gains no empty section.
 */
export async function buildWaiverContext(leagueId: string, userId: string): Promise<string | null> {
  if (!leagueId || !userId) return null

  let settings: WaiverSettings | null
  try {
    settings = (await prisma.leagueWaiverSettings.findUnique({
      where: { leagueId },
      select: {
        waiverType: true,
        processingDayOfWeek: true,
        processingTimeUtc: true,
        claimLimitPerPeriod: true,
        claimLimitPerWeek: true,
        faabBudget: true,
        tiebreakRule: true,
        lockType: true,
        instantFaAfterClear: true,
        waiverOrderResetPolicy: true,
        postGameWaiverBehavior: true,
      },
    })) as unknown as WaiverSettings | null
  } catch {
    return null
  }
  if (!settings) return null

  /*
   * ⚠ A FANTRAX ROW IS ALLFANTASY'S SPORT DEFAULTS, NOT THE LEAGUE'S RULES. The Fantrax import carries
   * no waiver settings (waiverRowMeta.ts `importedWaiverSettings`), so "FAAB budget: 100" here would be
   * an invented rule stated as fact. An unreadable platform keeps the old behaviour.
   */
  const platform = await prisma.league
    .findUnique({ where: { id: leagueId }, select: { platform: true } })
    .then((l) => l?.platform ?? null)
    .catch(() => null)
  if (!importedWaiverSettings(settings, platform)) {
    return [
      'WAIVER RULES for this league: NOT IMPORTED — unknown. Fantrax does not send its waiver settings to AllFantasy.',
      '- Do NOT state a waiver type, FAAB budget, processing day or claim limit for this league; tell the user to check the league settings on Fantrax.',
      '- NO WAIVER ACTIVITY IS AVAILABLE: do NOT say who claimed, dropped or was outbid, and do NOT report what a player went for.',
    ].join('\n')
  }

  const lines: string[] = ['WAIVER RULES for this league (these are the settings, not activity):']
  lines.push(`- Type: ${settings.waiverType}.`)

  if (settings.processingDayOfWeek != null) {
    const day = DAYS[settings.processingDayOfWeek] ?? `day ${settings.processingDayOfWeek}`
    lines.push(
      `- Runs ${day}${settings.processingTimeUtc ? ` at ${settings.processingTimeUtc} UTC` : ''}.`,
    )
  } else {
    lines.push('- Processing schedule is not on file — do not state when waivers run.')
  }

  if (settings.faabBudget != null) lines.push(`- FAAB budget: ${settings.faabBudget} per team.`)
  const claimLimit = settings.claimLimitPerWeek ?? settings.claimLimitPerPeriod
  if (claimLimit != null) lines.push(`- Claim limit: ${claimLimit} per period.`)
  if (settings.tiebreakRule) lines.push(`- Ties broken by: ${settings.tiebreakRule}.`)
  if (settings.lockType) lines.push(`- Lock: ${settings.lockType}.`)
  if (settings.waiverOrderResetPolicy) lines.push(`- Order resets: ${settings.waiverOrderResetPolicy}.`)
  if (settings.postGameWaiverBehavior) lines.push(`- After games: ${settings.postGameWaiverBehavior}.`)
  lines.push(
    `- Free agents ${settings.instantFaAfterClear ? 'are' : 'are NOT'} instantly available once waivers clear.`,
  )

  // ── This user's own standing, where we hold it ─────────────────────────────
  try {
    const season = await prisma.redraftSeason.findFirst({
      where: { leagueId },
      orderBy: { season: 'desc' },
      select: { id: true },
    })
    if (season) {
      const roster = await prisma.redraftRoster.findFirst({
        where: { seasonId: season.id, ownerId: userId },
        select: { faabBalance: true, waiverPriority: true, teamName: true },
      })
      if (roster) {
        const bits: string[] = []
        if (roster.faabBalance != null) bits.push(`FAAB remaining ${roster.faabBalance}`)
        if (roster.waiverPriority != null) bits.push(`waiver priority ${roster.waiverPriority}`)
        if (bits.length > 0) {
          lines.push(`THIS USER (${roster.teamName ?? 'their team'}): ${bits.join(', ')}.`)
        }
      }
    }
  } catch {
    /* the rules above still stand */
  }

  /*
   * The part that keeps the rest honest. Without it, a model that knows the
   * rules will happily narrate claims it cannot see.
   */
  lines.push(
    'NO WAIVER ACTIVITY IS AVAILABLE from the rules alone. Prefer the current waiver decision for balance, priority, pending totals and the exact move. A pending claim is not a result. Do NOT say who claimed, dropped or was outbid on anyone, do NOT report what a player went for, and do NOT imply a claim succeeded or failed. Without a current decision, answer rules questions only. Never submit or imply submission.',
  )

  return lines.join('\n')
}
