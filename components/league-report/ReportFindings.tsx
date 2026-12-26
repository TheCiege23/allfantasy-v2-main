import { findingCopy, levelLabel, type LeagueReportMessages } from '@/lib/i18n/league-report-copy'
import type { Finding, ReportLevel } from '@/lib/league-report/analyze'

import './af-league-report.css'

/** Shape as well as color: a tick, a dash or an exclamation mark, so nothing is said by color alone. */
export function LevelMark({ level }: { level: ReportLevel }) {
  return (
    <svg className="af-lr-mark" data-level={level} width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
      <circle cx="10" cy="10" r="9" />
      <path d={level === 'good' ? 'M6 10.4l2.7 2.7L14 7.6' : level === 'bad' ? 'M10 5.4v5.4M10 14.1v.1' : 'M6.4 10h7.2'} />
    </svg>
  )
}

/**
 * The findings themselves, shared by the real report and the homepage's labelled example, so the example
 * can never promise something the report does not show.
 */
export function ReportFindings({
  findings,
  m,
  lang,
  headingLevel: Heading = 'h3',
  compact = false,
}: {
  findings: readonly Finding[]
  m: LeagueReportMessages
  lang: 'en' | 'es'
  headingLevel?: 'h3' | 'p'
  /** The homepage example: titles only. */
  compact?: boolean
}) {
  return (
    <ul className="af-lr-findings" data-compact={compact ? 'true' : undefined}>
      {findings.map((finding) => {
        const copy = findingCopy(finding, lang)
        return (
          <li key={finding.key} className="af-lr-finding" data-level={finding.level} data-testid={`league-report-finding-${finding.key}`}>
            <LevelMark level={finding.level} />
            <div>
              <span className="af-lr-level" data-level={finding.level}>
                {levelLabel(m, finding.level)}
              </span>
              <Heading className="af-lr-finding-title">{copy.title}</Heading>
              {compact ? null : <p className="af-lr-finding-detail">{copy.detail}</p>}
              {copy.next && !compact ? <p className="af-lr-finding-next">{copy.next}</p> : null}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
