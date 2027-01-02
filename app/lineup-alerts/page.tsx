import type { Metadata } from 'next'

import { LandingScrollBeacon } from '@/components/landing/LandingScrollBeacon'
import { LandingViewBeacon } from '@/components/landing/LandingViewBeacon'
import { LineupAlertsPitch } from '@/components/landing/LineupAlertsPitch'
import { lineupAlertsMessages } from '@/lib/i18n/lineup-alerts-copy'
import { messagesFor } from '@/lib/i18n/messages'
import { getHomeInitialSession } from '@/lib/landing/get-home-initial-session'
import { isFantraxRefusingLeagues } from '@/lib/league-import/fantrax/accessHold'
import { reportLanguage } from '@/lib/league-report/language'

/**
 * `/lineup-alerts`: where an ad about lineup alerts lands (2027-01-02).
 *
 * Those ads used to open the home page, which asks a different question. This page says what the ad said,
 * shows the same alert, and has one button. Kept out of search: the home page is the one to find.
 */

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata(props: Props): Promise<Metadata> {
  const m = messagesFor(lineupAlertsMessages, await reportLanguage((await props.searchParams)?.lang))
  return {
    title: `${m.title} | AllFantasy`,
    description: m.lead,
    openGraph: { title: m.title, description: m.lead, url: '/lineup-alerts', images: ['/og-image.jpg'] },
    robots: { index: false, follow: true },
  }
}

export default async function LineupAlertsPage(props: Props) {
  const query = (await props.searchParams) ?? {}
  const [lang, session, fantraxRefusing] = await Promise.all([
    reportLanguage(query.lang),
    getHomeInitialSession().catch(() => null),
    isFantraxRefusingLeagues(),
  ])
  const signedIn = Boolean((session?.user as { id?: string } | undefined)?.id?.trim())
  return (
    <>
      {signedIn ? null : <LandingViewBeacon landingPath="/lineup-alerts" />}
      {signedIn ? null : <LandingScrollBeacon page="lineup-alerts" />}
      <LineupAlertsPitch lang={lang} signedIn={signedIn} fantraxRefusing={fantraxRefusing} />
    </>
  )
}
