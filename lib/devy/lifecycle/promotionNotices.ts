import 'server-only'

/**
 * Tells a manager that a college player he holds has reached the pros. Until 2026-12-24 nobody did: the player became
 * ready to promote, and his manager found out only by opening the Devy screen. Devy and Campus to Canton both; a C2C
 * manager promotes on My Team, where his two lineups are.
 *
 *   ready     he can be promoted now; the link opens his Promote button
 *   full      the roster has no open spot; the link opens the roster
 *   limit     the team has used the promotions the league allows it this year
 *   new_year  the league promotes at its new year, and that has not come yet
 *   joined    the league promotes automatically, and he is on the roster
 *
 * At most two notices for one player's rights: one of the first four, and `joined`. A trade starts the first one over,
 * for his new manager (../tradedRights.ts). Each is claimed before it is
 * sent (a `sportsDataCache` row, the pattern lib/league/collegePro/draftNotices.ts uses), so a second run, a retry or
 * two runs at once cannot send it again. The first four are read from the league's stored rights, so the next run makes
 * up for one that stopped before sending. `joined` goes only with the run that promoted him.
 *
 * League and personal notification settings apply as for any league announcement: the dispatcher holds them.
 */
import { prisma } from '@/lib/prisma'
import { rosterManagerKey } from '@/lib/league/rosterManager'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { coOwnerTableMissing, isAcceptedCoOwnerForRoster } from '@/lib/team-coowners/access'
import { checkPromotionEligibility } from '../promotion/DevyPromotionService'
import { getPromotionRules } from '../promotion/promotionRules'
import { DEVY_LIFECYCLE_STATE } from '../types'
import { joinedNoticeKey, waitingNoticeKey } from './promotionNoticeKeys'

type Lang = 'en' | 'es'
export type PromotionNoticeKind = 'ready' | 'full' | 'limit' | 'new_year' | 'joined'

const CLAIM_MS = 2 * 365 * 24 * 60 * 60 * 1000

export function promotionNoticeCopy(
  kind: PromotionNoticeKind,
  p: { player: string; pro: 'NBA' | 'NFL'; league: string; automatic: boolean; c2c?: boolean },
): { title: Record<Lang, string>; body: Record<Lang, string>; action: Record<Lang, string> } {
  const { player, pro, league, c2c } = p
  const roster = { en: 'Open my roster', es: 'Abrir mi plantilla' }
  const devy = c2c
    ? { en: 'See my college players', es: 'Ver mis jugadores universitarios' }
    : { en: 'See my devy players', es: 'Ver mis jugadores devy' }
  switch (kind) {
    case 'ready':
      return {
        title: { en: `${player} is ready to promote`, es: `${player} está listo para subir` },
        body: { en: `${player} is in the ${pro}. Promote him to your roster in ${league}.`, es: `${player} está en la ${pro}. Súbelo a tu plantilla en ${league}.` },
        action: { en: 'Promote', es: 'Subir' },
      }
    case 'full':
      return {
        title: { en: `${player} needs a roster spot`, es: `${player} necesita un lugar en tu plantilla` },
        body: {
          en: `${player} is in the ${pro}, but your roster in ${league} is full. Open a spot${p.automatic ? ' and he joins on his own.' : ', then promote him.'}`,
          es: `${player} está en la ${pro}, pero tu plantilla en ${league} está llena. Abre un lugar${p.automatic ? ' y subirá solo.' : ' y luego súbelo.'}`,
        },
        action: roster,
      }
    case 'limit':
      return {
        title: { en: `${player} is in the ${pro}`, es: `${player} está en la ${pro}` },
        body: {
          en: `Your team in ${league} has used its promotions for this year, so he stays ${c2c ? 'on your college roster' : 'on your devy list'} for now.`,
          es: `Tu equipo en ${league} ya usó sus ascensos de este año, así que por ahora sigue en tu ${c2c ? 'plantilla universitaria' : 'lista devy'}.`,
        },
        action: devy,
      }
    case 'new_year':
      return {
        title: { en: `${player} is in the ${pro}`, es: `${player} está en la ${pro}` },
        body: { en: `He joins your roster when ${league} starts its new season.`, es: `Se unirá a tu plantilla cuando ${league} empiece su nueva temporada.` },
        action: devy,
      }
    case 'joined':
      return {
        title: { en: `${player} joined your roster`, es: `${player} ya está en tu plantilla` },
        body: {
          en: `${player} is in the ${pro}, so he moved from your ${c2c ? 'college roster to your pro roster' : 'devy spots to your roster'} in ${league}.`,
          es: `${player} está en la ${pro}, así que pasó de ${c2c ? 'tu plantilla universitaria a tu plantilla profesional' : 'tus lugares devy a tu plantilla'} en ${league}.`,
        },
        action: roster,
      }
  }
}

/** Claimed already, or the claim failed: either way, do not send. */
async function claim(key: string): Promise<boolean> {
  try {
    await prisma.sportsDataCache.create({ data: { cacheKey: key, data: { claimedAt: new Date().toISOString() }, expiresAt: new Date(Date.now() + CLAIM_MS) } })
    return true
  } catch {
    return false
  }
}

/** Everyone who runs the team: its manager and any co-owner who accepted. Nobody, for a team without a person. */
async function teamUserIds(leagueId: string, rosterId: string, roster: { platformUserId: string; managerUserId: string | null }): Promise<string[]> {
  const manager = rosterManagerKey(roster)
  const invited = await prisma.teamCoOwner
    .findMany({ where: { leagueId, rosterId, acceptedAt: { not: null } }, select: { userId: true } })
    .catch((error: unknown) => { if (coOwnerTableMissing(error)) return []; throw error })
  const coOwners: string[] = []
  for (const { userId } of invited) if (await isAcceptedCoOwnerForRoster(leagueId, rosterId, userId)) coOwners.push(userId)
  const candidates = [...new Set([...(manager && !isSeatPlaceholderUserId(manager) ? [manager] : []), ...coOwners])]
  if (!candidates.length) return []
  // A team's owner key is not always a person here (an open seat, an imported team id).
  const users = await prisma.appUser.findMany({ where: { id: { in: candidates } }, select: { id: true } })
  return users.map((u) => u.id)
}

async function languageOf(userId: string): Promise<Lang> {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { preferredLanguage: true } }).catch(() => null)
  return profile?.preferredLanguage?.toLowerCase().startsWith('es') ? 'es' : 'en'
}

/**
 * Sends whatever this league's promotions have earned and not yet said. `justPromoted` are the rights this run promoted
 * by itself: a player his manager promoted by hand is no news to him.
 */
export async function sendPromotionNotices(input: { leagueId: string; now: Date; justPromoted?: readonly string[] }): Promise<{ sent: number; errors: string[] }> {
  const { leagueId, now } = input
  const justPromoted = [...(input.justPromoted ?? [])]
  const result = { sent: 0, errors: [] as string[] }

  const rights = await prisma.devyRights.findMany({
    where: {
      leagueId,
      promotedProPlayerId: { not: null },
      OR: [
        { state: DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE },
        ...(justPromoted.length ? [{ state: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO, id: { in: justPromoted } }] : []),
      ],
    },
    select: { id: true, rosterId: true, devyPlayerId: true, state: true, seasonYear: true, roster: { select: { platformUserId: true, managerUserId: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (!rights.length) return result

  const joined = (r: { state: string }) => r.state === DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO
  const keyOf = (r: (typeof rights)[number]) => (joined(r) ? joinedNoticeKey(r.id) : waitingNoticeKey(r.id))
  const said = new Set(
    (await prisma.sportsDataCache.findMany({ where: { cacheKey: { in: rights.map(keyOf) } }, select: { cacheKey: true } })).map((row) => row.cacheKey),
  )
  const due = rights.filter((r) => !said.has(keyOf(r)))
  if (!due.length) return result

  const [league, rules, players] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, sport: true, season: true } }),
    getPromotionRules(leagueId),
    prisma.devyPlayer.findMany({ where: { id: { in: [...new Set(due.map((r) => r.devyPlayerId))] } }, select: { id: true, name: true } }),
  ])
  if (!league) return result
  const nameOf = new Map(players.map((p) => [p.id, p.name]))
  const timing = rules?.timing ?? 'manager_choice_before_rookie_draft'
  const c2c = rules?.format === 'c2c'
  const automatic = timing !== 'manager_choice_before_rookie_draft'

  for (const r of due) {
    try {
      const player = nameOf.get(r.devyPlayerId)
      if (!player) continue
      const userIds = await teamUserIds(leagueId, r.rosterId, r.roster)
      if (!userIds.length) continue

      let kind: PromotionNoticeKind = 'joined'
      if (!joined(r)) {
        if (timing === 'rollover' && (r.seasonYear ?? 0) > (league.season ?? 0)) kind = 'new_year'
        else {
          const check = await checkPromotionEligibility({ leagueId, rosterId: r.rosterId, rightsId: r.id, seasonYear: now.getFullYear() })
          kind = check.canPromote ? 'ready' : !check.rosterLegal ? 'full' : 'limit'
        }
      }
      if (!(await claim(keyOf(r)))) continue

      const copy = promotionNoticeCopy(kind, {
        player, pro: String(league.sport).toUpperCase() === 'NBA' ? 'NBA' : 'NFL', league: league.name?.trim() || 'your league', automatic, c2c,
      })
      const base = `/league/${encodeURIComponent(leagueId)}`
      const actionHref = c2c || kind === 'full' || kind === 'joined' ? `${base}?view=team` : kind === 'ready' ? `${base}?view=devy&promote=${encodeURIComponent(r.id)}` : `${base}?view=devy`
      let reached = 0
      for (const userId of userIds) {
        const lang = await languageOf(userId)
        const outcome = await dispatchNotification({
          userIds: [userId],
          category: 'league_announcements',
          type: `devy_promotion_${kind}`,
          title: copy.title[lang],
          body: copy.body[lang],
          actionHref,
          actionLabel: copy.action[lang],
          leagueId,
          severity: kind === 'joined' ? 'low' : 'medium',
          dedupePrefix: keyOf(r),
          meta: { rightsId: r.id, kind },
        }).catch(() => null)
        // Held back by the reader's own settings is an answer; only a failed send is worth another try.
        if (outcome && outcome.delivered + outcome.suppressed > 0) reached++
      }
      if (reached) result.sent++
      else {
        await prisma.sportsDataCache.deleteMany({ where: { cacheKey: keyOf(r) } })
        result.errors.push(`Rights ${r.id}: the notice was not sent`)
      }
    } catch (error) {
      result.errors.push(`Rights ${r.id}: ${error instanceof Error ? error.message.slice(0, 160) : 'notice failed'}`)
    }
  }
  return result
}
