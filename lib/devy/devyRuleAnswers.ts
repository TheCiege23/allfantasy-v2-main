import 'server-only'

/**
 * What `@chimmy devy rules`, `taxi rules`, `draft format` and `rookie transition` answer in league chat.
 *
 * They used to read the old `DevyLeague` record, which today's leagues do not have, so every one of them said the league
 * was not set up (owner, 2026-12-26). The numbers here are the ones the app runs on: taxi, the draft and the rookie draft
 * come from the league rules popup's own reader (lib/league-rules-explainer), so chat and popup cannot disagree, and
 * promotions from `getPromotionRules`, which every promotion checks.
 */
import { prisma } from '@/lib/prisma'
import { leagueRulesCopyEn } from '@/lib/i18n/league-rules-copy'
import { readStartupCollegeDraft, supportsSeparateStartupDrafts } from '@/lib/draft-defaults/startupCollegeDraft'
import { explainLeagueRules } from '@/lib/league-rules-explainer/explain'
import { loadRuleSnapshot } from '@/lib/league-rules-explainer/load'
import { renderRuleText } from '@/lib/league-rules-explainer/render'
import { isImportedRulesLeague, RULES_LEAGUE_SELECT, type RulesLeagueRow } from '@/lib/league-rules-explainer/snapshot'
import { viewingRosterWhere } from '@/lib/league/viewerTeams'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
import { getDevyConfig } from './DevyLeagueConfig'
import { validatePickTradeRules } from './draft/DevyPickOwnership'
import { buildDevyStash, devyYearTag } from './devyHomeView'
import { getPromotionRules } from './promotion/promotionRules'
import { devyProLeague, type PromotionTiming } from './types'

export type DevyRuleTopic = 'devy' | 'taxi' | 'draft'

const TITLE: Record<DevyRuleTopic, string> = { devy: '📘 Devy rules', taxi: '🚕 Taxi rules', draft: '📋 Draft format' }

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

const PROMOTION: Record<PromotionTiming, (pro: string) => string> = {
  immediate_after_pro_draft: (pro) => `After the ${pro} draft, a prospect who turned pro joins your pro roster automatically if you have an open spot.`,
  rollover: () => 'When the new season starts, a prospect who turned pro joins your pro roster automatically if you have an open spot.',
  manager_choice_before_rookie_draft: (pro) => `After the ${pro} draft, you choose whether to promote a prospect who turned pro. Decide before the rookie draft.`,
}

async function devyLines(leagueId: string): Promise<string[]> {
  const [config, promotion] = await Promise.all([getDevyConfig(leagueId), getPromotionRules(leagueId)])
  if (!config || !promotion) return []
  const { devySlotCount, devyPickTradeRules } = config
  const pickTrades = !validatePickTradeRules('devy', config).valid
    ? "Devy picks can't be traded."
    : devyPickTradeRules === 'commissioner_only'
      ? 'Devy pick trades go through the commissioner.'
      : devyPickTradeRules === 'locked_until_draft'
        ? "Devy picks can't be traded until the draft."
        : 'Devy picks can be traded.'
  return [
    devySlotCount > 0
      ? `Each team has ${counted(devySlotCount, 'devy spot')} for college players. They don't count against the pro roster.`
      : 'This league has no devy spots.',
    (PROMOTION[promotion.timing] ?? PROMOTION.manager_choice_before_rookie_draft)(devyProLeague(config.sport)),
    ...(promotion.maxPerYear != null ? [`Each team can promote ${counted(promotion.maxPerYear, 'player')} a year.`] : []),
    ...(config.rightsExpirationEnabled ? ['You can lose the rights to a prospect you leave unpromoted for more than a season after turning pro.'] : []),
    pickTrades,
  ]
}

type PopupLine = { section: string; id: string; text: string }

/** The popup's own lines, in English like the rest of Chimmy's chat replies. */
async function popupLines(leagueId: string, row: RulesLeagueRow): Promise<PopupLine[]> {
  // A Devy league with best ball lineups is still a dynasty league. Read as best ball, the popup leaves its taxi out.
  const sections = explainLeagueRules(await loadRuleSnapshot(leagueId, { ...row, bestBallMode: false }))
  const t = (key: string) => leagueRulesCopyEn[key] ?? key
  return sections.flatMap((section) => section.lines.map((line) => ({ section: section.id, id: line.id, text: renderRuleText(line.text, t) })))
}

const DRAFT_LINES = new Set(['draft-status', 'draft-type', 'draft-3rr', 'draft-college-rounds', 'draft-auction'])

function draftLines(lines: PopupLine[], settings: unknown): string[] {
  const startup = readStartupCollegeDraft(settings)
  const collegeRounds = startup?.mode === 'separate' && startup.status === 'pending' ? startup.collegeRounds : 0
  return [
    ...lines.filter((l) => l.section === 'draft' && DRAFT_LINES.has(l.id)).map((l) => l.text),
    ...(collegeRounds > 0 ? [`College players have their own draft after it, with ${counted(collegeRounds, 'round')}.`] : []),
    ...lines.filter((l) => l.section === 'dynasty' && /^dynasty-(rookie|lottery)-/.test(l.id)).map((l) => l.text),
  ]
}

/** The devy draft each rookie draft opens (lib/draft-defaults/yearlyCollegeDraft.ts): none in a college-sport league. */
async function yearlyDevyDraftLines(leagueId: string, sport: string): Promise<string[]> {
  if (!supportsSeparateStartupDrafts('devy', sport)) return []
  const rounds = (await getDevyConfig(leagueId))?.devyDraftRounds ?? 0
  return rounds > 0 ? [`Every year after the first, the rookie draft is followed by a devy draft with ${counted(rounds, 'round')} of college players.`] : []
}

/** The reply, or null when the league's settings could not be read. */
export async function devyRuleAnswer(leagueId: string, topic: DevyRuleTopic): Promise<string | null> {
  const row = await prisma.league.findUnique({ where: { id: leagueId }, select: RULES_LEAGUE_SELECT })
  if (!row) return null
  // What we store for an imported league are our defaults, not its rules.
  if (isImportedRulesLeague(row)) return `${TITLE[topic]}\nThis league's rules are set on the platform it came from.`
  const lines =
    topic === 'devy'
      ? await devyLines(leagueId)
      : topic === 'taxi'
        ? (await popupLines(leagueId, row)).filter((l) => l.section === 'dynasty' && l.id.startsWith('dynasty-taxi')).map((l) => l.text)
        : [...draftLines(await popupLines(leagueId, row), row.settings), ...(await yearlyDevyDraftLines(leagueId, String(row.sport)))]
  return lines.length ? [TITLE[topic], ...lines.map((line) => `• ${line}`)].join('\n') : null
}

/** The asker's prospects who are leaving school: declared, drafted, or ready to promote. Null when they have no team. */
export async function rookieTransitionAnswer(leagueId: string, userId: string): Promise<string | null> {
  const where = await viewingRosterWhere(leagueId, userId, await acceptedCoOwnerRosterId(leagueId, userId))
  const roster = await prisma.roster.findFirst({ where, select: { id: true } })
  if (!roster) return null
  const rights = await prisma.devyRights.findMany({
    where: { leagueId, rosterId: roster.id },
    select: { id: true, devyPlayerId: true, state: true, promotedProPlayerId: true },
  })
  const players = rights.length
    ? await prisma.devyPlayer.findMany({
        where: { id: { in: rights.map((r) => r.devyPlayerId) } },
        select: { id: true, name: true, position: true, school: true, draftEligibleYear: true, draftStatus: true },
      })
    : []
  const leaving = buildDevyStash(rights, players).filter((p) => p.declared)
  if (!leaving.length) return '🔁 None of your prospects are turning pro right now.'
  return ['🔁 Your prospects turning pro', ...leaving.slice(0, 25).map((p) => `• ${p.name} (${p.position}, ${p.school}): ${devyYearTag(p)}`)].join('\n')
}
