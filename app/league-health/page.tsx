import type { Metadata } from 'next'
import { Suspense } from 'react'

import { LandingViewBeacon } from '@/components/landing/LandingViewBeacon'
import { LeagueHealthReport } from '@/components/league-report/LeagueHealthReport'
import { leagueReportMessages } from '@/lib/i18n/league-report-copy'
import { messagesFor } from '@/lib/i18n/messages'
import { getHomeInitialSession } from '@/lib/landing/get-home-initial-session'
import { reportLanguage } from '@/lib/league-report/language'

/**
 * `/league-health`: type a Sleeper username, pick a league, read its League Health report. No account.
 *
 * As on `/check`, the server renders only the form. The lookups run in the browser, so nobody's leagues
 * are ever part of an indexable page, and an address that carries a username is not indexed at all.
 */

type Query = Record<string, string | string[] | undefined>
type Props = { searchParams?: Promise<Query> }

export async function generateMetadata(props: Props): Promise<Metadata> {
  const query = (await props.searchParams) ?? {}
  const lang = await reportLanguage(query.lang)
  const m = messagesFor(leagueReportMessages, lang)
  return {
    title: m.metaTitle,
    description: m.metaDescription,
    alternates: { canonical: lang === 'es' ? '/league-health?lang=es' : '/league-health' },
    openGraph: { title: m.title, description: m.metaDescription, url: '/league-health', images: ['/og-image.jpg'] },
    ...(query.u ? { robots: { index: false, follow: true } } : {}),
  }
}

export default async function LeagueHealthPage(props: Props) {
  const query = (await props.searchParams) ?? {}
  const [lang, session] = await Promise.all([reportLanguage(query.lang), getHomeInitialSession().catch(() => null)])
  const signedIn = Boolean((session?.user as { id?: string } | undefined)?.id?.trim())
  return (
    <>
      {signedIn ? null : <LandingViewBeacon landingPath="/league-health" />}
      <Suspense fallback={null}>
        <LeagueHealthReport lang={lang} signedIn={signedIn} />
      </Suspense>
    </>
  )
}
