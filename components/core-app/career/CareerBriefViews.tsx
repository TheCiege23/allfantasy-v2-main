import Link from 'next/link'
import type { ReactNode } from 'react'
import { careerHref, type BestSeason, type CareerData, type CareerSeasonRow } from '@/lib/core-app/careerModel'
import { awardInitials, tierLabel, type CareerAward } from '@/lib/core-app/careerAwards'
import { finalsNoteText } from '@/lib/core-app/careerFinals'
import { careerBriefMessages } from '@/lib/core-app/messages/careerBriefs'
import { TIMELINE_KINDS, timelineKindLabel, type CareerTimeline } from '@/lib/core-app/careerTimeline'
import { recordSections, type CareerRecord } from '@/lib/core-app/careerRecordBook'
import type { CareerPeers } from '@/lib/core-app/careerPeers'
import type { CareerCoverageExtras, CareerRecordBook } from '@/lib/core-app/careerScreen'
import { platformLabel } from '@/lib/core-app/rankingsEngine'
import { scoringFormatText } from '@/lib/core-app/scoringFormatText'
import { CareerProgressChart } from './CareerProgressChart'
import { TopicTip } from '@/components/core-app/TopicTip'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { getIntlLocale } from '@/lib/i18n/constants'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'

/**
 * The career brief's views. Every one renders absence as absence: an empty
 * section names what is missing and why, and nothing here prints a zero for a
 * number the data never held.
 */

const nf = (n: number) => n.toLocaleString(getAppIntlLocale())
const pct = (n: number | null) => (n == null ? '—' : `${(Math.round(n * 1000) / 10).toFixed(1)}%`)

/* ── 1. accomplishments first ───────────────────────────────────────────── */

export function AccomplishmentStrip({ data }: { data: CareerData }) {
  const m = useMessages(careerBriefMessages)
  const a = data.accomplishments
  const tiles: Array<{ k: string; label: string; value: string; tone?: string; note?: string; muted?: boolean; tip?: ReactNode }> = [
    { k: 'titles', label: m.championships, value: nf(a.championships), tone: 'warn' },
    {
      k: 'finals',
      label: m.finals,
      value: a.finals == null ? m.notRecorded : nf(a.finals),
      muted: a.finals == null,
      note: a.finals == null ? m.noBracket : m.finalsWonLost(nf(a.championships), nf(a.finalsLost)),
      tip: <TopicTip topic="careerFinals" />,
    },
    {
      k: 'playoffs',
      label: m.playoffBerths,
      value: nf(a.playoffAppearances),
      tone: 'good',
      note: a.playoffRate != null ? m.berthRate(pct(a.playoffRate), nf(a.playoffKnown)) : m.noCut,
    },
    { k: 'win', label: m.winPct, value: pct(a.winRate), tone: 'good', note: a.record ? m.regularSeason(a.record) : m.noGames },
    {
      k: 'year',
      label: m.bestYear,
      value: a.bestYear ? String(a.bestYear.season) : '—',
      note: a.bestYear
        ? `${pct(a.bestYear.winRate)} · ${a.bestYear.record}${a.bestYear.championships ? ` · ${m.titles(a.bestYear.championships)}` : ''}`
        : m.needsGames,
      muted: !a.bestYear,
    },
  ]
  return (
    <section className="af-crx-acc" aria-label={m.accomplishments}>
      {tiles.map((t) => (
        <div key={t.k} className="af-crx-acc-tile" data-muted={t.muted ? '' : undefined}>
          <span className="af-crx-acc-l">
            {t.label}
            {t.tip ? <> {t.tip}</> : null}
          </span>
          <b className={`af-crx-acc-v${t.tone ? ` ${t.tone}` : ''}`}>{t.value}</b>
          {t.note ? <span className="af-crx-acc-n">{t.note}</span> : null}
        </div>
      ))}
    </section>
  )
}

export function BestSeasons({ seasons, filterHref }: { seasons: BestSeason[]; filterHref: (key: string) => string }) {
  const m = useMessages(careerBriefMessages)
  if (seasons.length === 0) return null
  return (
    <section className="af-crx-best" aria-label={m.bestSeasons}>
      <p className="af-c13-head">{m.bestSeasons}</p>
      <ol className="af-crx-best-list">
        {seasons.map((b, i) => (
          <li key={`${b.season}-${b.leagueKey}`} className="af-crx-best-card" data-champion={b.champion ? '' : undefined}>
            <span className="af-crx-best-rank">{i + 1}</span>
            <div className="af-crx-best-body">
              <span className="af-crx-best-year">
                {b.season}
                {b.champion ? ` · ${m.championTag}` : b.madePlayoffs ? ` · ${m.playoffsTag}` : ''}
              </span>
              <Link className="af-crx-best-name" href={filterHref(b.leagueKey)}>
                {b.leagueName}
              </Link>
              <span className="af-crx-best-meta">
                {b.record} · {pct(b.winRate)}
                {b.pointsPerGame != null ? ` · ${m.ppg(b.pointsPerGame.toFixed(1))}` : ''}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/* ── 8. awards ──────────────────────────────────────────────────────────── */

export function AwardBadge({ award, compact }: { award: CareerAward; compact?: boolean }) {
  const m = useMessages(careerBriefMessages)
  const { language } = useOptionalLanguage()
  return (
    <div className="af-crx-award" data-tier={award.tier} data-compact={compact ? '' : undefined}>
      <span className="af-crx-award-medal" aria-hidden="true">
        {awardInitials(award.name)}
      </span>
      <div className="af-crx-award-body">
        <span className="af-crx-award-tier">
          {tierLabel(award.tier, language)} · {award.earnedSeason}
        </span>
        <b className="af-crx-award-name">{award.name}</b>
        <span className="af-crx-award-ev">{award.evidence}</span>
        {!compact && award.next ? (
          <span className="af-crx-award-next">
            {m.moreFor(
              award.next.remaining,
              nf(award.next.remaining),
              award.unitOne,
              award.unit,
              tierLabel(award.next.tier, language),
            )}
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function AwardsPreview({ awards, href }: { awards: CareerAward[]; href: string }) {
  const m = useMessages(careerBriefMessages)
  return (
    <section className="af-c13-card">
      <p className="af-c13-head">
        {m.awards}
        <span className="sp">
          <Link className="af-cr-xplink" href={href}>
            {m.allAwards(awards.length)}
          </Link>
        </span>
      </p>
      {awards.length === 0 ? (
        <p className="af-c13-none">
          {m.noAwardYet}
        </p>
      ) : (
        <div className="af-crx-award-stack">
          {awards.slice(0, 4).map((a) => (
            <AwardBadge key={a.key} award={a} compact />
          ))}
        </div>
      )}
    </section>
  )
}

export function AwardsView({ awards, isEmpty }: { awards: CareerAward[]; isEmpty: boolean }) {
  const m = useMessages(careerBriefMessages)
  if (awards.length === 0) {
    return (
      <div className="af-cr-empty">
        <p className="af-cr-empty-t">{m.noAwards}</p>
        <p className="af-cr-empty-b">
          {isEmpty
            ? m.noAwardsNoSeasons
            : m.noAwardsYetWhy}
        </p>
      </div>
    )
  }
  return (
    <div className="af-crx-stack">
      <p className="af-crx-lede">
        {m.awardsLede(awards.length)}
        <a href="/api/share/career-card?design=awards" target="_blank" rel="noreferrer">
          {m.wholeCabinet}
        </a>
        .
      </p>
      <ul className="af-crx-award-grid">
        {awards.map((a) => (
          <li key={a.key} className="af-crx-award-cell">
            <AwardBadge award={a} />
            <p className="af-crx-award-blurb">{a.blurb}</p>
            <a
              className="af-cr-btn af-cr-btn--ghost"
              href={`/api/share/career-card?design=award&award=${encodeURIComponent(a.key)}`}
              target="_blank"
              rel="noreferrer"
            >
              {m.shareImage}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ── 2. timeline ────────────────────────────────────────────────────────── */

/**
 * Live-career plan, phase 5: the newest years stay open, older ones fold to one line each.
 * Measured on a ten-season sample career the unfolded timeline ran 3,600px on a phone; the
 * question someone brings to it is usually about the last few seasons. A kind filter opens
 * every year, because a filtered list is already short and folding it would hide the answer.
 */
const TIMELINE_OPEN_YEARS = 3

function TimelineFold({ fold, count, children }: { fold: boolean; count: number; children: ReactNode }) {
  const m = useMessages(careerBriefMessages)
  if (!fold) return <>{children}</>
  return (
    <details className="af-crx-tl-fold">
      <summary>
        {m.showEvents(count)}
      </summary>
      {children}
    </details>
  )
}

export function TimelineView({ timeline, data }: { timeline: CareerTimeline | null; data: CareerData }) {
  const m = useMessages(careerBriefMessages)
  const { language } = useOptionalLanguage()
  if (!timeline) {
    return (
      <div className="af-cr-empty">
        <p className="af-cr-empty-t">{m.timelineFailed}</p>
        <p className="af-cr-empty-b">{m.timelineFailedWhy}</p>
      </div>
    )
  }
  const kindHref = (k: string | null) => careerHref(data.filter, { view: 'timeline', kind: k })
  return (
    <div className="af-crx-stack">
      <div className="af-cr-filter" role="group" aria-label={m.eventType}>
        <Link className="af-cr-filter-opt" aria-current={timeline.kind == null ? 'true' : undefined} href={kindHref(null)}>
          {m.everything}
        </Link>
        {TIMELINE_KINDS.map((k) => (
          <Link key={k} className="af-cr-filter-opt" aria-current={timeline.kind === k ? 'true' : undefined} href={kindHref(k)}>
            {timelineKindLabel(k, language)} · {nf(timeline.counts[k])}
          </Link>
        ))}
      </div>
      {timeline.seasons.length === 0 ? (
        <p className="af-c13-none">
          {timeline.kind
            ? m.noneOfKind(timelineKindLabel(timeline.kind, language))
            : m.nothingYet}
        </p>
      ) : (
        <ol className="af-crx-tl">
          {timeline.seasons.map((s, i) => (
            <li key={s.season} className="af-crx-tl-season">
              <div className="af-crx-tl-year">
                <b>{s.season}</b>
                {s.record ? <span>{s.record}</span> : null}
                {s.titles ? <span className="warn">{m.titles(s.titles)}</span> : null}
              </div>
              <TimelineFold fold={!timeline.kind && i >= TIMELINE_OPEN_YEARS} count={s.events.length}>
              <ul className="af-crx-tl-events">
                {s.events.map((e) => (
                  <li key={e.key} className="af-crx-tl-event" data-kind={e.kind} data-tone={e.tone}>
                    <span className="af-crx-tl-kind">{timelineKindLabel(e.kind, language)}</span>
                    <div className="af-crx-tl-body">
                      <p className="af-crx-tl-title">
                        {e.key.startsWith('trade:more:') ? (
                          <Link
                            href={careerHref(
                              { ...data.filter, fromSeason: e.season, toSeason: e.season },
                              { view: 'timeline', kind: 'trade' },
                            )}
                          >
                            {e.title}
                          </Link>
                        ) : (
                          e.title
                        )}
                        {e.date ? (
                          <time dateTime={e.date} className="af-crx-tl-date">
                            {new Date(e.date).toLocaleDateString(getIntlLocale(language), { month: 'short', day: 'numeric', timeZone: 'UTC' })}
                          </time>
                        ) : null}
                      </p>
                      {e.detail ? <p className="af-crx-tl-detail">{e.detail}</p> : null}
                      {e.items && e.items.length > 0 ? (
                        <details className="af-crx-tl-more">
                          <summary>
                            {m.entries(e.items.length + (e.more ?? 0))}
                          </summary>
                          <ul>
                            {e.items.map((it) => (
                              <li key={it}>{it}</li>
                            ))}
                            {e.more ? <li className="af-crx-muted">{m.andMore(e.more)}</li> : null}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
              </TimelineFold>
            </li>
          ))}
        </ol>
      )}
      {timeline.notes.map((n) => (
        <p key={n} className="af-c13-note">
          {n}
        </p>
      ))}
    </div>
  )
}

/* ── 6. progress ────────────────────────────────────────────────────────── */

export function ProgressView({ data, peers }: { data: CareerData; peers: CareerPeers | null }) {
  const m = useMessages(careerBriefMessages)
  if (data.seasons.length === 0) {
    return <p className="af-c13-none">{m.noProgress}</p>
  }
  return (
    <div className="af-crx-stack">
      <section className="af-c13-card">
        <p className="af-c13-head">{m.progression} · {data.firstSeason}–{data.lastSeason}</p>
        <CareerProgressChart seasons={data.seasons} rank={peers ? peers.rankBySeason : []} />
      </section>
      <SeasonTable seasons={data.seasons} />
    </div>
  )
}

export function SeasonTable({ seasons }: { seasons: CareerSeasonRow[] }) {
  const m = useMessages(careerBriefMessages)
  const rows = [...seasons].sort((a, b) => b.season - a.season)
  return (
    <div className="af-crx-tablewrap">
      <table className="af-crx-table">
        <caption>{m.seasonTable}</caption>
        <thead>
          <tr>
            <th scope="col">{m.colSeason}</th>
            <th scope="col">{m.colLeagues}</th>
            <th scope="col">{m.colRecord}</th>
            <th scope="col">{m.colWinPct}</th>
            <th scope="col">{m.colPointsGame}</th>
            <th scope="col">{m.colPlayoffs}</th>
            <th scope="col">{m.colTitles}</th>
            <th scope="col">{m.colBestLeague}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.season}>
              <th scope="row">{s.season}</th>
              <td>{s.leagueCount}</td>
              <td>
                {s.wins}-{s.losses}
                {s.ties ? `-${s.ties}` : ''}
              </td>
              <td>{pct(s.winRate)}</td>
              <td>{s.pointsPerGame == null ? '—' : s.pointsPerGame.toFixed(1)}</td>
              <td>{s.playoffKnownCount ? `${s.playoffAppearances} / ${s.playoffKnownCount}` : '—'}</td>
              <td className={s.championships ? 'warn' : undefined}>{s.championships || '—'}</td>
              <td className="af-crx-table-name">
                {s.best ? `${s.best.leagueName} (${s.best.record}${s.best.champion ? `, ${m.championWord}` : ''})` : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ── 10. mobile story ───────────────────────────────────────────────────── */

export function SeasonStoryRail({ data }: { data: CareerData }) {
  const m = useMessages(careerBriefMessages)
  const seasons = [...data.seasons].sort((a, b) => b.season - a.season)
  if (seasons.length === 0) return null
  return (
    <section className="af-crx-story" aria-label={m.storyLabel}>
      <div className="af-crx-story-head">
        <h2 className="af-crm-cardtitle">{m.storyTitle}</h2>
        <span className="af-crx-muted">{m.swipe}</span>
      </div>
      <ol className="af-crx-story-rail">
        {seasons.map((s) => (
          <li key={s.season} className="af-crx-story-card" data-title={s.championships ? '' : undefined}>
            <span className="af-crx-story-year">{s.season}</span>
            <b className="af-crx-story-record">
              {s.wins}-{s.losses}
              {s.ties ? `-${s.ties}` : ''}
            </b>
            <span className="af-crx-story-rate">{m.winRateOf(pct(s.winRate))}</span>
            <ul className="af-crx-story-facts">
              <li>
                {m.leaguesFinished(s.leagueCount)}
              </li>
              {s.championships ? <li className="warn">{m.championshipCount(s.championships)}</li> : null}
              {s.playoffKnownCount ? (
                <li>
                  {m.madePlayoffs(s.playoffAppearances, s.playoffKnownCount)}
                </li>
              ) : null}
              {s.pointsPerGame != null ? <li>{m.pointsAGame(s.pointsPerGame.toFixed(1))}</li> : null}
            </ul>
            {s.best ? (
              <p className="af-crx-story-best">
                {m.bestOf(s.best.leagueName, s.best.record)}
              </p>
            ) : null}
            <Link className="af-crx-story-link" href={careerHref({ ...data.filter, fromSeason: s.season, toSeason: s.season })}>
              {m.openSeason(s.season)}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** "Dynasty PPR leagues" is built by careerPeers.ts from the rankings' own type and format names. */
function cohortLabel(c: CareerPeers['cohorts'][number], m: typeof careerBriefMessages.en, language: string): string {
  return m.cohortLeagues(scoringFormatText(c.label.replace(/ leagues$/, ''), language))
}

/* ── 7. peers ───────────────────────────────────────────────────────────── */

export function PeersView({ peers }: { peers: CareerPeers | null }) {
  const m = useMessages(careerBriefMessages)
  const { language } = useOptionalLanguage()
  if (!peers) {
    return (
      <div className="af-cr-empty">
        <p className="af-cr-empty-t">{m.peersFailed}</p>
        <p className="af-cr-empty-b">{m.readFailure}</p>
      </div>
    )
  }
  const v = peers.vsLeagues
  const pts = v.points
  const yourPpg = pts.yourGames > 0 ? pts.yourPoints / pts.yourGames : null
  const leaguePpg = pts.leagueTeamGames > 0 ? pts.leaguePoints / pts.leagueTeamGames : null
  const rows: Array<{ label: string; you: string; them: string; ahead: boolean | null; note: string }> = [
    {
      label: m.winRate,
      you: pct(v.winRate),
      them: '50.0%',
      ahead: v.winRate == null ? null : v.winRate >= 0.5,
      note: m.winRateBasis(nf(peers.you.sample.games)),
    },
    {
      label: m.championships,
      you: nf(v.titles.won),
      them: v.titles.completed ? v.titles.expected.toFixed(1) : '—',
      ahead: v.titles.completed ? v.titles.won >= v.titles.expected : null,
      note: v.titles.completed
        ? m.titlesBasis(nf(v.titles.completed))
        : m.noFinishedSeason,
    },
    {
      label: m.playoffBerths,
      you: nf(v.playoffs.made),
      them: v.playoffs.judged ? v.playoffs.expected.toFixed(1) : '—',
      ahead: v.playoffs.judged ? v.playoffs.made >= v.playoffs.expected : null,
      note: v.playoffs.judged
        ? m.playoffsBasis(nf(v.playoffs.judged))
        : m.noCutLower,
    },
    {
      label: m.pointsPerGame,
      you: yourPpg == null ? '—' : yourPpg.toFixed(1),
      them: leaguePpg == null ? '—' : leaguePpg.toFixed(1),
      ahead: yourPpg == null || leaguePpg == null ? null : yourPpg >= leaguePpg,
      note:
        leaguePpg == null
          ? m.noWeeklyScores
          : m.pointsBasis(nf(pts.leagueSeasons), nf(pts.yourGames)),
    },
    {
      label: m.scoringIndex,
      you: v.scoringIndex == null ? '—' : v.scoringIndex.toFixed(1),
      them: '100.0',
      ahead: v.scoringIndex == null ? null : v.scoringIndex >= 100,
      note:
        v.scoringIndex == null
          ? m.noFormatGroup
          : m.scoringBasis(nf(v.pricedGames)),
    },
  ]
  return (
    <div className="af-crx-stack">
      <section className="af-c13-card">
        <p className="af-c13-head">
          {m.vsLeagues} <TopicTip topic="careerPeersIndex" />
        </p>
        <div className="af-crx-tablewrap">
          <table className="af-crx-table">
            <thead>
              <tr>
                <th scope="col">{m.colMeasure}</th>
                <th scope="col">{m.colYou}</th>
                <th scope="col">{m.colExpectation}</th>
                <th scope="col">{m.colBasis}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  <td className={r.ahead == null ? undefined : r.ahead ? 'good' : 'bad'}>{r.you}</td>
                  <td>{r.them}</td>
                  <td className="af-crx-table-name">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="af-c13-card">
        <p className="af-c13-head">
          {m.vsManagers}
          <span className="sp">{m.rankedManagers(peers.population, nf(peers.population))}</span>
        </p>
        {!peers.ranked ? (
          <p className="af-c13-note">
            {m.notRanked}
          </p>
        ) : null}
        {peers.cohorts.length === 0 ? (
          <p className="af-c13-none">
            {m.noCohort(peers.population, nf(peers.population))}
          </p>
        ) : (
          peers.cohorts.map((c) => (
            <div key={c.key} className="af-crx-cohort">
              <p className="af-crx-cohort-h">
                <b>{cohortLabel(c, m, language)}</b>
                <span>
                  {c.rank != null ? m.cohortRank(c.rank, c.of) : m.notPlaced} · {m.cohortOthers(c.peers, nf(c.peers))} ·{' '}
                  {m.cohortSample(nf(c.yourSample))}
                </span>
              </p>
              <div className="af-crx-tablewrap">
                <table className="af-crx-table">
                  <thead>
                    <tr>
                      <th scope="col">{m.colMeasure}</th>
                      <th scope="col">{m.colYou}</th>
                      <th scope="col">{m.colPeerMedian}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.metrics.map((x) => (
                      <tr key={x.key}>
                        <th scope="row">{m[`metric_${x.key}`]}</th>
                        <td className={x.ahead == null ? undefined : x.ahead ? 'good' : 'bad'}>{x.youLabel}</td>
                        <td>{x.medianLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
        <p className="af-c13-note">
          {m.peersNoteBefore}
          <Link href="/core/rankings">{m.rankings}</Link>
          {m.peersNoteAfter}
        </p>
      </section>
    </div>
  )
}

/* ── 5. record book ─────────────────────────────────────────────────────── */

export function RecordBookView({ book }: { book: CareerRecordBook | null }) {
  const m = useMessages(careerBriefMessages)
  const { language } = useOptionalLanguage()
  if (!book) {
    return (
      <div className="af-cr-empty">
        <p className="af-cr-empty-t">{m.recordsFailed}</p>
        <p className="af-cr-empty-b">{m.recordsFailedWhy}</p>
      </div>
    )
  }
  const all: CareerRecord[] = [...(book.weekly?.records ?? []), ...book.seasons, ...book.trades, ...book.drafts]
  const weekly = book.weekly
  return (
    <div className="af-crx-stack">
      {weekly && weekly.weeksCounted > 0 ? (
        <p className="af-crx-lede">
          {m.recordsLede(
            nf(weekly.weeksCounted),
            weekly.leaguesCounted,
            nf(weekly.leaguesCounted),
            weekly.weeklySeasons.length
              ? `${weekly.weeklySeasons[weekly.weeklySeasons.length - 1].season}–${weekly.weeklySeasons[0].season}`
              : null,
          )}
        </p>
      ) : (
        <p className="af-crx-lede">
          {m.recordsNoWeekly}
        </p>
      )}
      {recordSections(language).map((sec) => {
        const list = all.filter((r) => r.section === sec.key)
        const missing = book.missing.filter((x) => x.section === sec.key)
        if (list.length === 0 && missing.length === 0) {
          return (
            <section key={sec.key} className="af-crx-rsec" aria-labelledby={`af-rsec-${sec.key}`}>
              <h3 id={`af-rsec-${sec.key}`} className="af-crx-rsec-h">
                {sec.label}
              </h3>
              <p className="af-c13-none">{m[`empty_${sec.key}`]}</p>
            </section>
          )
        }
        return (
          <section key={sec.key} className="af-crx-rsec" aria-labelledby={`af-rsec-${sec.key}`}>
            <h3 id={`af-rsec-${sec.key}`} className="af-crx-rsec-h">
              {sec.label}
            </h3>
            {list.length > 0 ? (
              <ul className="af-bd-grid">
                {list.map((r) => (
                  <li key={r.key} className="af-bd-statcard">
                    <span className="af-bd-statcard-k">{r.label}</span>
                    <span className="af-bd-statcard-v" data-sev={r.tone}>
                      {r.value}
                    </span>
                    <span className="af-bd-statcard-c">{r.context}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {missing.map((x) => (
              <p key={x.label} className="af-c13-note">
                <b>{x.label}</b>
                {m.notHere(x.reason)}
              </p>
            ))}
            {sec.key === 'trades' && book.ungradedLeagues > 0 ? (
              <p className="af-c13-note">
                {m.ungradedTrades(book.ungradedLeagues, nf(book.ungradedLeagues))}
              </p>
            ) : null}
          </section>
        )
      })}
      {weekly && weekly.rivals.length > 0 ? (
        <section className="af-crx-rsec" aria-labelledby="af-rsec-rivals">
          <h3 id="af-rsec-rivals" className="af-crx-rsec-h">
            {m.rivalryLedger}
          </h3>
          <div className="af-crx-tablewrap">
            <table className="af-crx-table">
              <thead>
                <tr>
                  <th scope="col">{m.colOpponent}</th>
                  <th scope="col">{m.colMeetings}</th>
                  <th scope="col">{m.colRecord}</th>
                  <th scope="col">{m.colPoints}</th>
                  <th scope="col">{m.colWhere}</th>
                </tr>
              </thead>
              <tbody>
                {weekly.rivals.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">{r.name}</th>
                    <td>{r.meetings}</td>
                    <td className={r.wins > r.losses ? 'good' : r.wins < r.losses ? 'bad' : undefined}>
                      {r.wins}-{r.losses}
                      {r.ties ? `-${r.ties}` : ''}
                    </td>
                    <td>
                      {nf(Math.round(r.pointsFor))}–{nf(Math.round(r.pointsAgainst))}
                    </td>
                    <td className="af-crx-table-name">
                      {r.leagues.slice(0, 2).join(', ')}
                      {r.leagues.length > 2 ? ` +${r.leagues.length - 2}` : ''} · {r.seasons[0]}
                      {r.seasons.length > 1 ? `–${r.seasons[r.seasons.length - 1]}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  )
}

/* ── 4. completeness ────────────────────────────────────────────────────── */

export function CoverageView({ data, extras }: { data: CareerData; extras: CareerCoverageExtras | null }) {
  const m = useMessages(careerBriefMessages)
  const { language } = useOptionalLanguage()
  const c = data.coverage
  const weekly = new Map((extras?.weeklySeasons ?? []).map((w) => [w.season, w]))
  const drafts = new Set(extras?.draftSeasons ?? [])
  const trades = new Set(extras?.tradeSeasons ?? [])
  const seasons = [...new Set([...c.seasons.map((s) => s.season), ...weekly.keys(), ...drafts, ...trades])].sort((a, b) => b - a)
  const bySeason = new Map(c.seasons.map((s) => [s.season, s]))
  const mark = (ok: boolean, partial?: boolean) => (ok ? (partial ? 'partial' : 'yes') : 'no')

  return (
    <div className="af-crx-stack">
      <section className="af-c13-card">
        <p className="af-c13-head">{m.onFile}</p>
        {c.platforms.length === 0 ? (
          <p className="af-c13-none">{m.nothingImported}</p>
        ) : (
          <ul className="af-crx-cov-plats">
            {c.platforms.map((p) => (
              <li key={p.platform}>
                <b>{platformLabel(p.platform)}</b> · {m.leagueSeasons(p.leagueSeasons, nf(p.leagueSeasons))} ·{' '}
                {p.firstSeason === p.lastSeason ? p.firstSeason : `${p.firstSeason}–${p.lastSeason}`}
              </li>
            ))}
          </ul>
        )}
        <ul className="af-crx-cov-notes">
          {c.rosterless > 0 ? (
            <li>
              {m.rosterless(c.rosterless, nf(c.rosterless))}
            </li>
          ) : null}
          {c.missingPoints > 0 ? (
            <li>{m.missingPoints(c.missingPoints, nf(c.missingPoints))}</li>
          ) : null}
          {c.missingPlayoffs > 0 ? (
            <li>
              {m.missingPlayoffs(c.missingPlayoffs, nf(c.missingPlayoffs))}
            </li>
          ) : null}
          {data.activeLeagues.length > 0 ? (
            <li>
              {m.stillPlaying(data.activeLeagues.length, nf(data.activeLeagues.length))}
            </li>
          ) : null}
          {extras && extras.ungradedLeagues > 0 ? (
            <li>{m.ungradedLeagues(extras.ungradedLeagues, nf(extras.ungradedLeagues))}</li>
          ) : null}
          <li>{finalsNoteText(data.accomplishments.finalsNote, language)}</li>
          {data.accomplishments.finalsUncountedTitles > 0 ? (
            <li>
              {m.uncountedTitles(
                data.accomplishments.finalsUncountedTitles,
                nf(data.accomplishments.finalsUncountedTitles),
              )}
            </li>
          ) : null}
        </ul>
      </section>

      {seasons.length > 0 ? (
        <div className="af-crx-tablewrap">
          <table className="af-crx-table af-crx-cov">
            <caption>{m.coverageTable}</caption>
            <thead>
              <tr>
                <th scope="col">{m.colSeason}</th>
                <th scope="col">{m.colLeagueSeasons}</th>
                <th scope="col">{m.colFinished}</th>
                <th scope="col">{m.colRecords}</th>
                <th scope="col">{m.colPoints}</th>
                <th scope="col">{m.colPlayoffCut}</th>
                <th scope="col">{m.colWeeklyScores}</th>
                <th scope="col">{m.colDrafts}</th>
                <th scope="col">{m.colTrades}</th>
              </tr>
            </thead>
            <tbody>
              {seasons.map((season) => {
                const s = bySeason.get(season)
                const w = weekly.get(season)
                return (
                  <tr key={season}>
                    <th scope="row">{season}</th>
                    <td>{s ? `${nf(s.onFile)} · ${s.platforms.map(platformLabel).join(', ')}` : '—'}</td>
                    <td>{s ? `${nf(s.counted)}${s.inProgress ? m.liveMore(s.inProgress) : ''}` : '—'}</td>
                    <td data-cov={s ? mark(s.withRecord > 0, s.withRecord < s.onFile) : 'no'}>
                      {s ? `${nf(s.withRecord)} / ${nf(s.onFile)}` : '—'}
                    </td>
                    <td data-cov={s ? mark(s.withPoints > 0, s.withPoints < s.withRecord) : 'no'}>
                      {s ? nf(s.withPoints) : '—'}
                    </td>
                    <td data-cov={s ? mark(s.withPlayoffCut > 0, s.withPlayoffCut < s.onFile) : 'no'}>
                      {s ? nf(s.withPlayoffCut) : '—'}
                    </td>
                    <td data-cov={mark(!!w)}>{extras ? (w ? m.weeklyCell(nf(w.weeks), w.leagues) : m.none) : '—'}</td>
                    <td data-cov={mark(drafts.has(season))}>{extras ? (drafts.has(season) ? m.yes : m.none) : '—'}</td>
                    <td data-cov={mark(trades.has(season))}>{extras ? (trades.has(season) ? m.yes : m.none) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="af-c13-note">
        {m.coverageNote}
        <Link href="/import?returnTo=%2Fcore%2Fcareer%3Fview%3Dcoverage">{m.importMore}</Link>.
      </p>
    </div>
  )
}

export function CoverageSummaryCard({ data, href }: { data: CareerData; href: string }) {
  const m = useMessages(careerBriefMessages)
  const c = data.coverage
  const seasons = c.seasons.filter((s) => s.counted > 0)
  const withPoints = seasons.filter((s) => s.withPoints > 0).length
  return (
    <section className="af-c13-card">
      <p className="af-c13-head">
        {m.completeness}
        <span className="sp">
          <Link className="af-cr-xplink" href={href}>
            {m.details}
          </Link>
        </span>
      </p>
      <p className="af-crx-cov-line">
        {m.imported(
          seasons.length,
          seasons.length ? `${seasons[seasons.length - 1].season}–${seasons[0].season}` : null,
          c.platforms.map((p) => platformLabel(p.platform)).join(', ') || null,
        )}
      </p>
      <p className="af-c13-note">
        {m.pointsFor(withPoints, seasons.length)}
        {c.rosterless ? m.leftOut(c.rosterless) : ''}
        {data.activeLeagues.length ? m.waiting(data.activeLeagues.length) : ''}
      </p>
    </section>
  )
}
