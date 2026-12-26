'use client'

import { useState } from 'react'
import type { CareerSeasonRow } from '@/lib/core-app/careerModel'
import type { RankPoint } from '@/lib/core-app/careerPeers'
import { careerPartMessages } from '@/lib/core-app/messages/careerParts'
import { useMessages } from '@/components/i18n/useMessages'

/**
 * Career progression (brief item 6): record, points, rank, roster value and
 * titles over time, one metric at a time on one axis.
 *
 * ⚠ ONE METRIC PER CHART, NOT FIVE LINES ON TWO AXES. Win rate is a share,
 * points are a per-game total, rank runs the wrong way and titles are a count;
 * overlaying them would make the eye compare slopes that mean nothing against
 * each other. The switch keeps each on a scale that fits it.
 *
 * ⚠ ROSTER VALUE IS A TAB THAT SAYS IT IS NOT STORED. Measured 2026-09-16:
 * `PlayerValueSnapshot` is per player from mid-2026, and the rankings snapshots
 * hold normalised scores from 2026-09-16. Nothing records a team's value at the
 * end of 2021. Drawing today's value back across nine seasons would be a line
 * nobody's roster ever had.
 *
 * ⚠ A SEASON WITH NO VALUE IS A GAP IN THE LINE, never a zero on it.
 */

type MetricKey = 'winRate' | 'ppg' | 'titles' | 'playoffs' | 'rank' | 'value'

type Point = { season: number; value: number | null; label: string; title: boolean }

type MetricDef = {
  key: MetricKey
  label: string
  /** Lower is better — rank. Flips the axis so "up" always means better. */
  invert?: boolean
  points: Point[]
  caption: string
  unavailable?: string
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`

function buildProgressMetrics(
  seasons: CareerSeasonRow[],
  rank: RankPoint[] | null,
  m: typeof careerPartMessages.en,
): MetricDef[] {
  const rankBy = new Map((rank ?? []).map((r) => [r.season, r]))
  const title = (s: CareerSeasonRow) => s.championships > 0
  return [
    {
      key: 'winRate',
      label: m.metricWin,
      points: seasons.map((s) => ({
        season: s.season,
        value: s.winRate,
        label: s.winRate == null ? m.noGames : `${pct(s.winRate)} · ${s.wins}-${s.losses}${s.ties ? `-${s.ties}` : ''}`,
        title: title(s),
      })),
      caption: m.metricWinNote,
    },
    {
      key: 'ppg',
      label: m.metricPoints,
      points: seasons.map((s) => ({
        season: s.season,
        value: s.pointsPerGame,
        label: s.pointsPerGame == null ? m.noPoints : m.pointsPerGame(s.pointsPerGame.toFixed(1), s.pointsGames),
        title: title(s),
      })),
      caption: m.metricPointsNote,
    },
    {
      key: 'titles',
      label: m.metricTitles,
      points: seasons.map((s) => ({
        season: s.season,
        value: s.titlesToDate,
        label: `${m.titlesBy(s.titlesToDate, s.season)}${s.championships ? ` (+${s.championships})` : ''}`,
        title: title(s),
      })),
      caption: m.metricTitlesNote,
    },
    {
      key: 'playoffs',
      label: m.metricPlayoffs,
      points: seasons.map((s) => {
        const v = s.playoffKnownCount > 0 ? s.playoffAppearances / s.playoffKnownCount : null
        return {
          season: s.season,
          value: v,
          label: v == null ? m.noCut : m.ofKnown(pct(v), s.playoffAppearances, s.playoffKnownCount),
          title: title(s),
        }
      }),
      caption: m.metricPlayoffsNote,
    },
    {
      key: 'rank',
      label: m.metricRank,
      invert: true,
      points: seasons.map((s) => {
        const r = rankBy.get(s.season)
        return {
          season: s.season,
          value: r?.rank ?? null,
          label: r?.rank != null ? m.rankOf(r.rank, r.of) : m.notRankedYet,
          title: title(s),
        }
      }),
      caption: m.metricRankNote,
      unavailable:
        rank == null
          ? m.rankOnProgress
          : rank.length === 0
            ? m.rankNone
            : undefined,
    },
    {
      key: 'value',
      label: m.metricValue,
      points: [],
      caption: '',
      unavailable: m.metricValueWhy,
    },
  ]
}

export function CareerProgressChart({
  seasons,
  rank,
  initial = 'winRate',
}: {
  seasons: CareerSeasonRow[]
  rank: RankPoint[] | null
  initial?: MetricKey
}) {
  const [active, setActive] = useState<MetricKey>(initial)
  const m = useMessages(careerPartMessages)
  const metrics = buildProgressMetrics(seasons, rank, m)
  const metric = metrics.find((x) => x.key === active) ?? metrics[0]
  const plotted = metric.points.filter((p) => p.value != null)

  return (
    <div className="af-crx-chart">
      <div className="af-crx-seg" role="tablist" aria-label={m.metricsLabel}>
        {metrics.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={x.key === metric.key}
            className="af-crx-seg-btn"
            onClick={() => setActive(x.key)}
          >
            {x.label}
          </button>
        ))}
      </div>
      {metric.unavailable ? (
        <p className="af-c13-none">{metric.unavailable}</p>
      ) : plotted.length < 2 ? (
        <p className="af-cr-caption">
          {plotted.length === 0
            ? m.nothingToDraw
            : m.oneSeason}
        </p>
      ) : (
        <LineChart metric={metric} />
      )}
      {!metric.unavailable && metric.caption ? <p className="af-cr-caption">{metric.caption}</p> : null}
      {!metric.unavailable && plotted.length >= 2 ? (
        <table className="af-crx-sr">
          <caption>{m.bySeason(metric.label)}</caption>
          <tbody>
            {metric.points.map((p) => (
              <tr key={p.season}>
                <th scope="row">{p.season}</th>
                <td>{p.label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  )
}

function LineChart({ metric }: { metric: MetricDef }) {
  const m = useMessages(careerPartMessages)
  const X0 = 44
  const X1 = 684
  const TOP = 16
  const BASE = 168
  const pts = metric.points
  const values = pts.map((p) => p.value).filter((v): v is number => v != null)
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (metric.key === 'winRate' || metric.key === 'playoffs') {
    lo = Math.min(lo, 0.4)
    hi = Math.max(hi, 0.6)
  }
  if (metric.key === 'titles') lo = 0
  if (metric.key === 'rank') {
    lo = 1
    hi = Math.max(hi, 2)
  }
  if (hi - lo < 1e-9) hi = lo + 1
  const pad = (hi - lo) * 0.08
  const min = metric.key === 'titles' || metric.key === 'rank' ? lo : lo - pad
  const max = hi + pad
  const step = pts.length > 1 ? (X1 - X0) / (pts.length - 1) : 0
  const y = (v: number) => {
    const t = (v - min) / (max - min)
    return metric.invert ? TOP + t * (BASE - TOP) : BASE - t * (BASE - TOP)
  }
  const fmt = (v: number) =>
    metric.key === 'winRate' || metric.key === 'playoffs'
      ? `${Math.round(v * 100)}%`
      : metric.key === 'rank'
        ? `#${Math.round(v)}`
        : metric.key === 'titles'
          ? String(Math.round(v))
          : v.toFixed(0)

  // Segments break at a gap rather than bridging it.
  const segments: string[] = []
  let current = ''
  pts.forEach((p, i) => {
    if (p.value == null) {
      if (current) segments.push(current)
      current = ''
      return
    }
    const x = X0 + i * step
    current += `${current ? 'L' : 'M'}${x.toFixed(1)},${y(p.value).toFixed(1)} `
  })
  if (current) segments.push(current)

  const ticks = [min, (min + max) / 2, max]

  return (
    <svg className="af-cr-arc" viewBox="0 0 700 196" preserveAspectRatio="none" role="img" aria-label={m.bySeason(metric.label)}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={X0} x2={X1} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
          <text x={X0 - 8} y={y(t) + 3} textAnchor="end" fill="var(--faint)" style={{ font: "500 9px var(--font-jetbrains-mono, 'JetBrains Mono'), monospace" }}>
            {fmt(t)}
          </text>
        </g>
      ))}
      {segments.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {pts.map((p, i) =>
        p.value == null ? null : (
          <g key={p.season}>
            <circle
              cx={X0 + i * step}
              cy={y(p.value)}
              r={p.title ? 6.5 : 4}
              fill={p.title ? 'var(--warn)' : 'var(--bg)'}
              stroke={p.title ? 'var(--warn)' : 'var(--accent)'}
              strokeWidth={p.title ? 0 : 2.5}
            />
            <circle cx={X0 + i * step} cy={y(p.value)} r={12} fill="transparent">
              <title>{`${p.season}: ${p.label}${p.title ? ` · ${m.titleSeason}` : ''}`}</title>
            </circle>
          </g>
        ),
      )}
      {pts.map((p, i) => (
        <text
          key={`x${p.season}`}
          x={X0 + i * step}
          y={188}
          textAnchor="middle"
          fill={p.title ? 'var(--warn)' : 'var(--faint)'}
          style={{ font: `${p.title ? 700 : 500} 10px var(--font-jetbrains-mono, 'JetBrains Mono'), monospace` }}
        >
          {String(p.season).slice(2)}
        </text>
      ))}
    </svg>
  )
}
