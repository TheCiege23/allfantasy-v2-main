import type { ReactNode } from 'react'

import { messagesFor } from '@/lib/i18n/messages'
import { sharedCounts, sharedReportMessages } from '@/lib/i18n/shared-report-copy'
import { sharedReportPath } from '@/lib/league-report/sharedLink'
import type { LeagueReportResult } from '@/lib/league-report/report'
import { ClaimTeam } from './ClaimTeam'

type Lang = 'en' | 'es'

/** `/league-health/<league id>`: what the league sees. Counts of who did, never of who did not. */
export function SharedReport({
  leagueId,
  result,
  lang,
  signedIn,
}: {
  leagueId: string
  result: LeagueReportResult
  lang: Lang
  signedIn: boolean
}) {
  const m = messagesFor(sharedReportMessages, lang)
  if (result.status === 'not_found') return <Stopped title={m.goneTitle} body={m.gone} lang={lang} />
  if (result.status === 'busy' || result.status === 'unavailable') {
    return (
      <Stopped title={m.waitTitle} body={m.wait} lang={lang}>
        <a className="af-btn af-lr-primary" href={sharedReportPath(leagueId, lang)}>
          {m.retry}
        </a>
      </Stopped>
    )
  }

  const report = result.status === 'ok' ? result.report : null
  const counts = report ? sharedCounts(report, lang) : []
  return (
    <article className="af-lr-report" data-testid="shared-report">
      <div className="af-lr-report-main">
        <p className="af-lr-kicker">{m.kicker}</p>
        <h1 className="af-lr-title af-lr-title--step">
          {report ? m.shareTitle(report.leagueName, report.season) : 'leagueName' in result ? result.leagueName : null}
        </h1>
        {counts.length > 0 ? (
          <>
            <p className="af-lr-lead">{m.lead}</p>
            <ul className="af-lr-findings">
              {counts.map((count) => (
                <li key={count.key} className="af-lr-finding af-lr-count" data-testid={`shared-report-${count.key}`}>
                  <h2 className="af-lr-finding-title">{count.title}</h2>
                  {count.bar === null ? null : (
                    <span className="af-lr-bar" aria-hidden>
                      <span style={{ width: `${Math.round(count.bar * 100)}%` }} />
                    </span>
                  )}
                  {count.detail ? <p className="af-lr-finding-detail">{count.detail}</p> : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="af-lr-lead">{m.nothing}</p>
        )}
        {report ? <p className="af-lr-note">{m.asOf(readOn(report.asOf, lang))}</p> : null}
      </div>
      <div>
        <ClaimTeam leagueId={leagueId} lang={lang} signedIn={signedIn} />
        <OwnLeague lang={lang} />
      </div>
    </article>
  )
}

function Stopped({ title, body, lang, children }: { title: string; body: string; lang: Lang; children?: ReactNode }) {
  return (
    <section data-testid="shared-report-stopped">
      <h1 className="af-lr-title af-lr-title--step">{title}</h1>
      <div className="af-lr-problem" role="alert">
        <p>{body}</p>
      </div>
      {children}
      <OwnLeague lang={lang} />
    </section>
  )
}

function OwnLeague({ lang }: { lang: Lang }) {
  return (
    <p className="af-lr-own">
      <a className="af-lr-inline" href={lang === 'es' ? '/league-health?lang=es' : '/league-health'}>
        {messagesFor(sharedReportMessages, lang).ownLeague}
      </a>
    </p>
  )
}

export function SharedReportLoading({ lang }: { lang: Lang }) {
  const m = messagesFor(sharedReportMessages, lang)
  return (
    <section aria-busy="true">
      <p className="af-lr-kicker">{m.kicker}</p>
      <h1 className="af-lr-title af-lr-title--step">{m.loading}</h1>
      <p className="af-lr-lead" role="status">
        {m.loadingNote}
      </p>
      <ul className="af-lr-findings" aria-hidden>
        {[0, 1, 2].map((i) => (
          <li key={i} className="af-lr-finding af-lr-skeleton" />
        ))}
      </ul>
    </section>
  )
}

/** The day, in New York: the server's own day is UTC, which is tomorrow for a Sunday night game. */
function readOn(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  })
}
