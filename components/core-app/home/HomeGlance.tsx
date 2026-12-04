'use client'

import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { formatLabelText } from '@/lib/core-app/dashboard3aCopy'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { LeagueMark } from '@/components/core-app/LeagueMark'
import { CommissionerBadge } from '@/components/core-app/CommissionerBadge'
import type { GlanceGroup, GlanceReason, GlanceRow, HomeGlance as HomeGlanceData } from '@/lib/core-app/homeGlance'
import '@/components/core-app/home/af-home-glance.css'

/**
 * The top of the /core home (owner, 2026-12-03, the approved v1 mockup): how many leagues need you,
 * one button for the first of them, then every league — "Needs you" first, "All set" after. Built by
 * `buildHomeGlance` (lib/core-app/homeGlance.ts) from the summary the home already reads.
 *
 * ⚠ NO WEEK LABEL, on purpose — the summary's `weekLabel` names the next game in ANY sport, so a mostly
 * NFL portfolio read "NHL WK 7" (measured 2026-11-12; see HeadlineCard's note). The top bar carries it.
 */
export function HomeGlance({
  glance,
  leagueCount,
  streakDays,
}: {
  glance: HomeGlanceData
  /** Leagues in scope — zero says "bring in your first league" instead of "every league is set". */
  leagueCount: number
  /** The daily check-in streak, when its section is on and the read succeeded. */
  streakDays: number | null
}) {
  const m = useMessages(homeGlanceMessages)
  const { needs, set, needCount, primary } = glance
  const title = needCount > 0 ? m.needYou(needCount) : leagueCount === 0 ? m.noLeaguesTitle : m.allSetTitle
  const sub = needCount > 0 ? (set.length > 0 ? m.restSet : null) : leagueCount === 0 ? m.noLeaguesSub : m.allSetSub
  return (
    <section className="af-hgl" aria-labelledby="af-hgl-title" data-testid="home-glance">
      <header className="af-hgl-head">
        {streakDays != null && streakDays > 0 ? (
          <span className="af-hgl-streak">
            <span aria-hidden="true">●</span> {m.streak(streakDays)}
          </span>
        ) : null}
        <h1 id="af-hgl-title" className="af-hgl-title">{title}</h1>
        {sub ? <p className="af-hgl-sub">{sub}</p> : null}
        {primary ? (
          <Link href={primary.href} className="af-hgl-primary" data-testid="home-glance-primary">
            {/* At most two lines, however long the league's name — the button never takes over a small screen. */}
            <span>
              {primary.kind === 'lineup'
                ? m.fixLineupIn(primary.leagueName)
                : primary.kind === 'check'
                  ? m.checkLineupIn(primary.leagueName)
                  : m.goToDraftIn(primary.leagueName)}
            </span>
          </Link>
        ) : leagueCount === 0 ? (
          <Link href="/import" className="af-hgl-primary" data-testid="home-glance-primary">
            {m.createOrImport}
          </Link>
        ) : null}
      </header>

      {needs.length > 0 ? (
        <GlanceList title={m.needsYouList} count={needCount} groups={needs} testId="home-glance-needs" />
      ) : null}
      {set.length > 0 ? (
        <GlanceList
          title={m.allSetList}
          count={set.reduce((n, g) => n + 1 + g.islands.length, 0)}
          groups={set}
          testId="home-glance-set"
          link={{ href: '/import', label: m.createOrImport }}
        />
      ) : null}
    </section>
  )
}

function GlanceList({
  title,
  count,
  groups,
  testId,
  link,
}: {
  title: string
  count: number
  groups: GlanceGroup[]
  testId: string
  link?: { href: string; label: string }
}) {
  return (
    <div className="af-hgl-block" data-testid={testId}>
      <div className="af-hgl-block-head">
        <h2>
          {title} <span>{count}</span>
        </h2>
        {link ? <Link href={link.href} className="af-hgl-block-link">{link.label}</Link> : null}
      </div>
      <ul className="af-hgl-list">
        {groups.map(({ league, islands }) => (
          <Fragment key={league.id}>
            <li><GlanceRowView row={league} /></li>
            {islands.map((island) => (
              <li key={island.id} data-exile="true"><GlanceRowView row={island} /></li>
            ))}
          </Fragment>
        ))}
      </ul>
    </div>
  )
}

/** One colour per meaning, as on /leagues: red = act now, cyan = drafting, amber = check. */
function pillTone(r: GlanceReason): 'bad' | 'warn' | 'info' {
  return r.kind === 'drafting' ? 'info' : r.kind === 'questionable' ? 'warn' : 'bad'
}

function reasonTone(reasons: GlanceReason[]): 'bad' | 'warn' | 'info' | null {
  const tones = reasons.map(pillTone)
  return tones.includes('bad') ? 'bad' : tones.includes('info') ? 'info' : tones.includes('warn') ? 'warn' : null
}

function GlanceRowView({ row }: { row: GlanceRow }) {
  const m = useMessages(homeGlanceMessages)
  const { language } = useOptionalLanguage()
  const tone = reasonTone(row.reasons)
  const name = row.island ? m.exileIsland : row.name
  const meta = [
    row.sport,
    // "Sleeper", "ESPN", "AllFantasy" — never the raw key.
    platformLabel(row.platform),
    row.formatLabel ? formatLabelText(row.formatLabel, language) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const reasonText = (r: GlanceReason) =>
    r.kind === 'out'
      ? m.startersOut(r.count)
      : r.kind === 'empty'
        ? m.emptySlots(r.count)
        : r.kind === 'questionable'
          ? m.startersQuestionable(r.count)
          : m.drafting
  return (
    <Link href={row.href} className="af-hgl-row" data-tone={tone ?? undefined} data-league-id={row.id} aria-label={row.island ? `${m.exileIsland} · ${row.name}` : undefined}>
      <span className="af-hgl-mark" aria-hidden="true">
        <LeagueMark src={row.imageUrl} letter={Array.from(row.name.trim() || 'L')[0]!} className="af-hgl-mark-img" />
      </span>
      <span className="af-hgl-body">
        <b>
          {/* The name gives way, never the badge: a long name ends in "…" and the C stays on screen. */}
          <span className="af-hgl-name">{name}</span>
          {row.isCommissioner ? <CommissionerBadge /> : null}
        </b>
        {meta ? <em>{meta}</em> : null}
        {row.reasons.length > 0 ? (
          <span className="af-hgl-reasons">
            {row.reasons.map((r) => (
              <span key={r.kind} className="af-hgl-reason" data-tone={pillTone(r)}>
                {reasonText(r)}
              </span>
            ))}
          </span>
        ) : row.standing ? (
          <span className="af-hgl-reasons">
            <span className="af-hgl-reason" data-tone={row.standing === 'alive' ? 'good' : 'muted'}>
              {m[row.standing]}
            </span>
          </span>
        ) : null}
      </span>
      {row.score ? (
        <span className="af-hgl-score" data-winning={row.score.you >= row.score.opponent ? 'true' : 'false'}>
          <strong>
            {row.score.you.toFixed(1)}–{row.score.opponent.toFixed(1)}
          </strong>
          <small>{m.vs(row.score.opponentName)}</small>
        </span>
      ) : (
        <span className="af-hgl-arrow" aria-hidden="true">›</span>
      )}
    </Link>
  )
}

/**
 * "Around your leagues" (owner, 2026-12-03): every other home card, one tap away. A plain <details>,
 * so its cards still render and stream while it is closed, and the browser's find-in-page opens it.
 */
export function HomeAround({ children }: { children: ReactNode }) {
  const m = useMessages(homeGlanceMessages)
  return (
    <details className="af-hgl-around" data-testid="home-around">
      <summary>
        <b>{m.aroundTitle}</b>
        <span>{m.aroundSub}</span>
        <i aria-hidden="true">›</i>
      </summary>
      {children}
    </details>
  )
}
