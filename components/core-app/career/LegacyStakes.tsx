'use client'

import type { LegacyStakesData, Milestone } from '@/lib/core-app/careerMilestones'
import { careerPartMessages } from '@/lib/core-app/messages/careerParts'
import { useMessages } from '@/components/i18n/useMessages'
import { askChimmyAboutCareer } from './CareerAskChimmy'

/**
 * "In play this season" + "Within reach" — Career's forward-looking card.
 *
 * ⚠ EVERY STAKE IS A CONDITIONAL. The rows say what a title WOULD mean; nothing here is in
 * a total, and the footnote says so. See `lib/core-app/careerMilestones.ts`.
 */
export function LegacyStakes({
  data,
  leagueId,
  milestonesOnly = false,
}: {
  data: Pick<LegacyStakesData, 'stakes' | 'milestones' | 'season'>
  leagueId?: string
  /** One league's career has no "which league" question to answer — only its milestones. */
  milestonesOnly?: boolean
}) {
  const m = useMessages(careerPartMessages)
  const stakes = milestonesOnly ? [] : data.stakes
  if (stakes.length === 0 && data.milestones.length === 0) return null

  return (
    <section className="af-crl-card" aria-label={m.stakesLabel}>
      {stakes.length > 0 ? (
        <>
          <p className="af-crl-head">
            {m.inPlay}{data.season != null ? ` · ${data.season}` : ''}
            <span className="af-crl-sp" />
            <span className="af-crl-tag">{m.ifYouWin}</span>
          </p>
          <ul className="af-crl-list">
            {stakes.map((s) => (
              <li key={s.key} className="af-crl-row" data-tone={s.tone}>
                <span className="af-crl-glyph" aria-hidden>
                  {s.tone === 'streak' ? '◎' : '◉'}
                </span>
                <div className="af-crl-text">
                  <span className="af-crl-title">
                    {s.title}
                    <span className="af-crl-plat" data-platform={s.platform}>
                      {s.platform}
                    </span>
                  </span>
                  <span className="af-crl-detail">{s.detail}</span>
                </div>
                <AskButton ask={s.ask} label={s.title} leagueId={leagueId} />
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {data.milestones.length > 0 ? (
        <>
          <p className="af-crl-head">{m.withinReach}</p>
          <ul className="af-crl-list">
            {data.milestones.map((x) => (
              <MilestoneRow key={x.key} m={x} leagueId={leagueId} />
            ))}
          </ul>
        </>
      ) : null}

      <p className="af-crl-foot">
        {milestonesOnly
          ? m.stakesFootLeague
          : m.stakesFoot}
      </p>
    </section>
  )
}

function MilestoneRow({ m, leagueId }: { m: Milestone; leagueId?: string }) {
  return (
    <li className="af-crl-row">
      <div className="af-crl-text">
        <span className="af-crl-title">{m.title}</span>
        <span className="af-crl-track" aria-hidden>
          <i style={{ width: `${m.progressPct}%` }} />
        </span>
        <span className="af-crl-detail">{m.detail}</span>
      </div>
      <AskButton ask={m.ask} label={m.title} leagueId={leagueId} />
    </li>
  )
}

function AskButton({ ask, label, leagueId }: { ask: string; label: string; leagueId?: string }) {
  const m = useMessages(careerPartMessages)
  return (
    <button
      type="button"
      className="af-crl-askbtn"
      aria-label={m.askAbout(label)}
      title={m.askChimmy}
      onClick={() => askChimmyAboutCareer(ask, leagueId)}
    >
      ✦
    </button>
  )
}
