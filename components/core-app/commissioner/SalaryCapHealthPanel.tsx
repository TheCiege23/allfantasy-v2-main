'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { formatCapMoney } from '@/lib/salary-cap/capMoney'
import { getIntlLocale } from '@/lib/i18n/constants'
import type { SalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubHealth'

/**
 * The Salary Cap half of the Commissioner Hub's health section: every team's cap space (over the cap
 * first) and the offseason status — the franchise tag window, extensions and rollover. The two flags
 * (over the cap, contracts ending) are in the flag list above, so this draws only what a list cannot.
 *
 * Wears the hub's own tokens, so it sits in the plain hub and in the Dynasty Era dress alike.
 * Strings: lib/i18n (commishHub.capHealth.panel.*).
 */
const K = 'commishHub.capHealth.panel.'

export function SalaryCapHealthPanel({ cap }: { cap: SalaryCapHubHealth }) {
  const { t, tInterpolate, language } = useOptionalLanguage()
  const tx = (key: string, vars?: Record<string, string | number>) => (vars ? tInterpolate(K + key, vars) : t(K + key))
  const name = (n: string | null) => n?.trim() || tx('unnamed')
  const next = cap.capYear + 1
  // A fixed zone, named: the server renders this too, so the viewer's own zone would not match it
  // (a hydration mismatch). Eastern, as the tag-window reminder notification says it.
  const endsAt = cap.window.endsAt
    ? new Date(cap.window.endsAt).toLocaleString(getIntlLocale(language), {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
      })
    : null
  const tag = !cap.window.tagEnabled
    ? tx('tagOff')
    : cap.window.tagOpen
      ? endsAt ? tx('tagOpenUntil', { when: endsAt }) : tx('tagOpen')
      : tx('tagClosed', { year: cap.capYear })
  const carrying = cap.rollover.enabled ? cap.teams.filter((team) => (team.projectedRollover ?? 0) > 0) : []

  return (
    <div className="af-ch-cap-grid" data-testid="salary-cap-health">
      <section id="ch-cap-space" className="af-ch-cap-card" aria-labelledby="ch-cap-space-h" data-testid="salary-cap-space">
        <h3 id="ch-cap-space-h" className="af-ch-cap-eyebrow">{tx('spaceTitle', { year: cap.capYear })}</h3>
        {!!cap.missingTeams && <p className="af-ch-cap-caption" role="note">{tx('missingTeams', { count: cap.missingTeams })}</p>}
        {cap.teams.length > 0 && <p className="af-ch-cap-caption">{tx('spaceCaption', { cap: formatCapMoney(cap.baseCap) })}</p>}
        <ul className="af-ch-cap-rows">
          {cap.teams.map((team) => {
            const over = team.space < 0
            const used = team.committed + team.deadMoney
            const pct = team.cap > 0 ? Math.min(100, Math.round((used / team.cap) * 100)) : 100
            return (
              <li key={team.rosterId} className="af-ch-cap-row" data-over={over || undefined} data-testid="salary-cap-team">
                <span className="af-ch-cap-name">{name(team.teamName)}</span>
                <span
                  className="af-ch-cap-track"
                  role="img"
                  aria-label={tx('bar', { team: name(team.teamName), used: formatCapMoney(used), cap: formatCapMoney(team.cap) })}
                >
                  <span className="af-ch-cap-fill" style={{ width: `${Math.max(2, pct)}%` }} />
                </span>
                <span className="af-ch-cap-space af-num">{formatCapMoney(team.space)}</span>
                <span className="af-ch-cap-meta">
                  {[
                    over ? tx('over', { amount: formatCapMoney(-team.space) }) : null,
                    team.deadMoney > 0 ? tx('dead', { amount: formatCapMoney(team.deadMoney) }) : null,
                    team.expiring > 0 ? tx(team.expiring === 1 ? 'ending.one' : 'ending.other', { n: team.expiring, year: cap.capYear }) : null,
                  ].filter(Boolean).join(' · ') || tx('used', { used: formatCapMoney(used), cap: formatCapMoney(team.cap) })}
                </span>
              </li>
            )
          })}
        </ul>
        <a className="af-ch-cap-link" href={cap.capHref}>{tx('openCap')}</a>
      </section>

      <section className="af-ch-cap-card" aria-labelledby="ch-cap-offseason-h" data-testid="salary-cap-offseason">
        <h3 id="ch-cap-offseason-h" className="af-ch-cap-eyebrow">{tx('offseasonTitle')}</h3>
        <dl className="af-ch-cap-facts">
          <div data-testid="salary-cap-tag-window" data-open={cap.window.tagOpen || undefined}>
            <dt>{tx('tagLabel')}</dt>
            <dd>{tag}</dd>
          </div>
          <div data-testid="salary-cap-extensions">
            <dt>{tx('extLabel')}</dt>
            <dd>{cap.window.extensionsEnabled ? tx('extOn') : tx('extOff')}</dd>
          </div>
          <div data-testid="salary-cap-rollover">
            <dt>{tx('rolloverLabel')}</dt>
            <dd>
              {cap.rollover.enabled ? tx('rolloverOn', { max: formatCapMoney(cap.rollover.max), next }) : tx('rolloverOff')}
            </dd>
          </div>
        </dl>
        {cap.rollover.enabled && cap.teams.length > 0 ? (
          carrying.length > 0 ? (
            <>
              <p className="af-ch-cap-caption">{tx('carryCaption', { next })}</p>
              <ul className="af-ch-cap-carry" data-testid="salary-cap-carry">
                {carrying.map((team) => (
                  <li key={team.rosterId}>
                    <span>{name(team.teamName)}</span>
                    <span className="af-num">+{formatCapMoney(team.projectedRollover)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : !cap.missingTeams ? (
            <p className="af-ch-cap-caption">{tx('carryNone', { next })}</p>
          ) : null
        ) : null}
        <a className="af-ch-cap-link" href={cap.contractsHref}>{tx('openContracts')}</a>
      </section>
    </div>
  )
}
