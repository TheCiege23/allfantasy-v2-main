import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { cache, Suspense } from 'react'

import { ReportShell } from '@/components/league-report/ReportShell'
import { SharedReport, SharedReportLoading } from '@/components/league-report/SharedReport'
import { SharedReportBeacon } from '@/components/league-report/SharedReportBeacon'
import { leagueReportMessages } from '@/lib/i18n/league-report-copy'
import { clientIpFromHeaders } from '@/lib/http/clientIp'
import { messagesFor } from '@/lib/i18n/messages'
import { sharedCounts, sharedReportMessages } from '@/lib/i18n/shared-report-copy'
import { getHomeInitialSession } from '@/lib/landing/get-home-initial-session'
import { reportLanguage } from '@/lib/league-report/language'
import { normalizeSleeperLeagueId } from '@/lib/league-report/leagueId'
import { loadSharedReport, type LeagueReportResult } from '@/lib/league-report/report'
import { sharedReportImagePath, sharedReportPath } from '@/lib/league-report/sharedLink'
import { classifyDevice } from '@/lib/observability/requestContext'
import { consumeRateLimit } from '@/lib/rate-limit'

/**
 * `/league-health/<Sleeper league id>`: the League Health report as a commissioner sends it to their league.
 *
 * No account, and never indexed: it is for whoever was sent the link. It carries counts only (see
 * `shared-report-copy.ts`), and the address carries nothing but the league.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ leagueId: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

/** One read for the page and its metadata. */
const load = cache(async (raw: string): Promise<{ leagueId: string; result: LeagueReportResult }> => {
  const leagueId = normalizeSleeperLeagueId(raw)
  if (!leagueId) return { leagueId: raw, result: { status: 'not_found' } }
  const h = await headers()
  const mayBuild =
    classifyDevice(h.get('user-agent')) !== 'bot' &&
    consumeRateLimit({
      scope: 'league_report',
      action: 'shared_ip',
      sleeperUsername: null,
      ip: clientIpFromHeaders(h) ?? 'unknown',
      includeIpInKey: true,
      maxRequests: 40,
      windowMs: 10 * 60_000,
    }).success
  return { leagueId, result: await loadSharedReport(leagueId, mayBuild) }
})

export async function generateMetadata(props: Props): Promise<Metadata> {
  const [{ leagueId: raw }, query] = await Promise.all([props.params, props.searchParams])
  const lang = await reportLanguage(query?.lang)
  const m = messagesFor(sharedReportMessages, lang)
  const { leagueId, result } = await load(raw)
  const report = result.status === 'ok' ? result.report : null
  const title = report ? m.shareTitle(report.leagueName, report.season) : m.kicker
  const description = report
    ? sharedCounts(report, lang).slice(0, 3).map((c) => `${c.title}.`).join(' ') || m.fallbackDescription
    : m.fallbackDescription
  const image = {
    url: result.status === 'not_found' ? '/og-image.jpg' : sharedReportImagePath(leagueId, lang, report?.asOf ?? null),
    width: 1200,
    height: 630,
    alt: title,
  }
  return {
    title: report ? m.metaTitle(report.leagueName) : m.fallbackTitle,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, url: sharedReportPath(leagueId, lang), siteName: 'AllFantasy', type: 'website', images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  }
}

export default async function SharedReportPage(props: Props) {
  const [{ leagueId }, query] = await Promise.all([props.params, props.searchParams])
  const [lang, session] = await Promise.all([reportLanguage(query?.lang), getHomeInitialSession().catch(() => null)])
  const signedIn = Boolean((session?.user as { id?: string } | undefined)?.id?.trim())
  return (
    <ReportShell lang={lang} signedIn={signedIn} m={messagesFor(leagueReportMessages, lang)}>
      <Suspense fallback={<SharedReportLoading lang={lang} />}>
        <Loaded raw={leagueId} lang={lang} signedIn={signedIn} />
      </Suspense>
    </ReportShell>
  )
}

async function Loaded({ raw, lang, signedIn }: { raw: string; lang: 'en' | 'es'; signedIn: boolean }) {
  const { leagueId, result } = await load(raw)
  return (
    <>
      {result.status === 'not_found' ? null : <SharedReportBeacon leagueId={leagueId} signedIn={signedIn} />}
      <SharedReport leagueId={leagueId} result={result} lang={lang} signedIn={signedIn} />
    </>
  )
}
