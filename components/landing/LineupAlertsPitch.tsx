import Link from 'next/link'

import { LandingAlertCard } from '@/components/core-app/screens/LandingAlertCard'
import { ReportShell } from '@/components/league-report/ReportShell'
import { getLandingCopy } from '@/lib/i18n/landing-copy'
import { leagueReportMessages } from '@/lib/i18n/league-report-copy'
import { lineupAlertsMessages } from '@/lib/i18n/lineup-alerts-copy'
import { messagesFor } from '@/lib/i18n/messages'
import { injuryCoverageFor } from '@/lib/injuries/injuryReadPort'
import { sportsNowFirst } from '@/lib/landing/sportsNow'
import { getImportPlatforms } from '@/lib/league-import/provider-ui-config'

import '@/components/core-app/af-landing.css'
import '@/components/core-app/screens/landing-simplify.css'
import './lineup-alerts.css'

/**
 * One promise, one button, and the alert itself as the picture.
 *
 * ⚠ THE LIST UNDER IT IS WHAT WORKS TODAY, READ FROM THE IMPORT SETTINGS. A sport is listed only if an injury
 * feed covers it, and a platform only if that sport's leagues can be brought in from it. Fantrax is left out
 * while it refuses us, or an ad would send hockey players to an import that cannot work.
 */
export function LineupAlertsPitch({
  lang,
  signedIn,
  fantraxRefusing,
  now = new Date(),
}: {
  lang: 'en' | 'es'
  signedIn: boolean
  fantraxRefusing: boolean
  /** Only decides which sports come first. */
  now?: Date
}) {
  const m = messagesFor(lineupAlertsMessages, lang)
  const { hero } = getLandingCopy(lang, null)
  const platforms = getImportPlatforms().filter((p) => p.status === 'live' && !(fantraxRefusing && p.provider === 'fantrax'))
  const sports = sportsNowFirst(hero.sports, now).filter((s) => injuryCoverageFor(s.code).covered)

  return (
    <ReportShell lang={lang} signedIn={signedIn} m={messagesFor(leagueReportMessages, lang)}>
      <div className="af-la">
        <section className="af-la-words">
          <p className="af-lr-kicker">{sports.map((s) => s.label).join(' · ')}</p>
          <h1 className="af-lr-title" data-testid="lineup-alerts-headline">{m.title}</h1>
          <p className="af-lr-lead">{m.lead}</p>
          {/* No `callbackUrl`: a new account goes to the import, because alerts need a league to watch. */}
          <Link
            href={signedIn ? '/core/players' : '/signup?from=alerts'}
            className="af-btn af-lr-primary af-la-cta"
            data-testid="lineup-alerts-primary"
          >
            {signedIn ? hero.ctaMember : m.cta}
          </Link>
          {signedIn ? null : <p className="af-lr-note">{m.next}</p>}
        </section>

        <LandingAlertCard
          examples={hero.examples}
          exampleLabel={hero.exampleLabel}
          justNow={hero.exampleJustNow}
          statusOut={hero.statusOut}
          statusQuestionable={hero.statusQuestionable}
        />

        <section className="af-la-where" aria-labelledby="lineup-alerts-where">
          <h2 className="af-lr-group" id="lineup-alerts-where">{m.worksWith}</h2>
          <dl>
            {sports.map((s) => (
              <div key={s.code} data-sport={s.code}>
                <dt>{s.label}</dt>
                <dd>
                  {[...platforms.filter((p) => (p.supportedSports as readonly string[]).includes(s.code)).map((p) => p.name), 'AllFantasy'].join(', ')}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </ReportShell>
  )
}
