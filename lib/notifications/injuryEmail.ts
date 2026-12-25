import 'server-only'

import { injuryAlertMessages } from '@/lib/chimmy-alerts/injuryAlertMessages'
import { messagesFor } from '@/lib/i18n/messages'
import { renderNotificationEmail } from '@/lib/notifications/designedNotificationEmail'

/**
 * The injury email. There was not one.
 *
 * Every other channel for an injured starter existed — an in-app row, and a
 * push once the category allowlist was fixed — but nothing ever rendered an
 * email, so the notification most likely to actually be seen on a Sunday
 * morning was the one channel with no template at all.
 *
 * ⚠ IT LISTS EVERY FLAGGED STARTER, NOT JUST THE MOST URGENT ONE. The sweep
 * picks a single `top` alert to title the push, because a phone banner has
 * room for one sentence. An email does not have that constraint, and a manager
 * with three starters ruled out across sixty-one leagues is badly served by an
 * email about one of them: the other two are exactly the ones he will miss.
 *
 * ⚠ NOTHING IS INVENTED HERE. Every line is a sentence the alert engine
 * already produced. There is no projected points delta and no "expected to
 * miss N weeks" — no injury table in this database holds a return date. The
 * one replacement named is a BENCH player (the injury fan-out,
 * chimmy-alerts/injuryFanOut.ts, using the Player Finder's league-scored
 * picker) — never a free agent, which needs that league's whole pool.
 */

type InjuryEmailAlert = {
  title: string
  message: string
  imageUrl?: string | null
  leagueName?: string | null
  leagueId?: string | null
  /**
   * The injury fan-out's per-league fix links (chimmy-alerts/injuryFanOut.ts): one "Fix your lineup"
   * link per league that has a verified destination. A league without one is named in the message
   * and gets no link — never a homepage dressed up as the lineup screen.
   */
  fixLinks?: Array<{ leagueName: string; href: string; /** The link's own words; default "Fix your lineup in <league>". */ label?: string }>
}

/** A relative in-app link made absolute for an email client; platform links pass through. */
function absolute(href: string, baseUrl: string | null | undefined): string {
  return href.startsWith('/') ? `${baseUrl ?? ''}${href}` : href
}

export function renderInjuryEmail(params: {
  alerts: InjuryEmailAlert[]
  baseUrl?: string | null
  /** The manager's language, for the email's own words; the alerts arrive already worded. */
  language?: string | null
}): { subject: string; html: string } | null {
  const m = messagesFor(injuryAlertMessages, params.language)
  const alerts = params.alerts.filter((a) => a.title?.trim())
  if (alerts.length === 0) return null

  const subject =
    alerts.length === 1
      ? alerts[0].title
      : m.emailSubjectMany(alerts.length)

  const sections = alerts.map((alert) => ({
    title: alert.leagueName ?? undefined,
    items: [{ title: alert.title, detail: alert.message, imageUrls: [alert.imageUrl] }],
    actions: alert.fixLinks?.map((link) => ({
      label: link.label ?? m.fixLineup(link.leagueName),
      href: absolute(link.href, params.baseUrl),
    })),
  }))
  if (sections.every((section) => !section.actions?.length)) {
    sections[0]!.actions = [{ label: m.openLineups, href: `${params.baseUrl ?? ''}/core` }]
  }

  const html = renderNotificationEmail({
    category: m.emailCategory,
    title: m.emailTitle(alerts.length),
    summary: m.emailSummary,
    sections,
    baseUrl: params.baseUrl,
    language: params.language ?? undefined,
  })

  return { subject, html }
}
