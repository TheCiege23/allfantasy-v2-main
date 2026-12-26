import { EXAMPLE_REPORT, leagueReportMessages, levelLabel, verdictLine } from '@/lib/i18n/league-report-copy'
import { messagesFor } from '@/lib/i18n/messages'
import { LevelMark, ReportFindings } from './ReportFindings'

/**
 * The homepage's one action: a Sleeper username that opens `/league-health`.
 *
 * A plain GET form, so it works before the page's scripts arrive and without them. `from=home` is what
 * lets the report page count it as a typed username instead of an opened link.
 */
export function LandingReportForm({ lang }: { lang: 'en' | 'es' }) {
  const m = messagesFor(leagueReportMessages, lang)
  return (
    <>
      <form className="af-lr-form" action="/league-health" method="get" data-testid="landing-report-form">
        <input type="hidden" name="from" value="home" />
        {lang === 'es' ? <input type="hidden" name="lang" value="es" /> : null}
        <label className="af-lr-form-label" htmlFor="landing-report-username">
          {m.usernameLabel}
        </label>
        <input
          id="landing-report-username"
          name="u"
          className="af-lr-input"
          placeholder={m.usernamePlaceholder}
          required
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={41}
          enterKeyHint="go"
          data-testid="landing-report-username"
        />
        <button type="submit" className="af-btn af-lr-primary" data-testid="landing-hero-primary">
          {m.submit}
        </button>
      </form>
      <p className="af-lr-note">
        {m.kicker} {m.scope}
      </p>
    </>
  )
}

/** What the answer looks like: made-up numbers, under an "Example" tag, in the real report's own parts. */
export function LandingReportExample({ lang }: { lang: 'en' | 'es' }) {
  const m = messagesFor(leagueReportMessages, lang)
  return (
    <aside className="af-lr-example" aria-label={`${m.exampleTag}: ${m.reportFor}`} data-testid="landing-report-example">
      <p className="af-lr-example-head">
        <span>{m.reportFor}</span>
        <span className="af-lr-example-tag">{m.exampleTag}</span>
      </p>
      <div className="af-lr-verdict" data-level={EXAMPLE_REPORT.level}>
        <LevelMark level={EXAMPLE_REPORT.level} />
        <p>
          <strong>{levelLabel(m, EXAMPLE_REPORT.level)}</strong>
          <span>{verdictLine(m, EXAMPLE_REPORT.level)}</span>
        </p>
      </div>
      <ReportFindings findings={EXAMPLE_REPORT.findings} m={m} lang={lang} headingLevel="p" compact />
    </aside>
  )
}
