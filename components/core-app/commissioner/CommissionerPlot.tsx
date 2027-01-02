'use client'

import { useState, type Ref } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { commissionerSnapshotMessages } from '@/lib/core-app/messages/commissionerSnapshot'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'

export type PlotPoint = { label: string; value: number; axisLabel?: string; at?: number }
type PlotKind = 'line' | 'columns' | 'bars' | 'ranks' | 'doughnut'

const SERIES = [
  'var(--af-ch-plot-blue, #2563b8)',
  'var(--af-ch-plot-teal, #087f73)',
  'var(--af-ch-plot-gold, #aa581e)',
]
const INK = 'var(--af-ch-plot-ink, #172b46)'
const MUTED = 'var(--af-ch-plot-muted, #4b5f78)'
const GRID = 'var(--af-ch-plot-grid, #dce4ef)'
const WIDTH = 400
const DOT_SIZE = 3.4
const DISPLAY_NUMBER = { maximumFractionDigits: 2 }
const count = (value: number) => value.toLocaleString(getAppIntlLocale(), DISPLAY_NUMBER)
const short = (label: string, max: number) => label.length > max ? label.slice(0, max - 1) + '…' : label

function niceStep(range: number, whole: boolean) {
  const target = range / 4
  const magnitude = 10 ** Math.floor(Math.log10(target))
  const factor = target / magnitude
  const step = magnitude * (factor <= 1 ? 1 : factor <= 2 ? 2 : factor <= 2.5 ? 2.5 : factor <= 5 ? 5 : 10)
  return whole ? Math.max(1, Math.ceil(step)) : step
}

export function CommissionerPlot({ title, kind, points, unit, maximum, whole = false, plotRef }: {
  title: string
  kind: PlotKind
  points: readonly PlotPoint[]
  unit?: string
  maximum?: number
  whole?: boolean
  plotRef: Ref<SVGSVGElement>
}) {
  const m = useMessages(commissionerSnapshotMessages)
  const [selected, setSelected] = useState<number | null>(null)
  const shown = points.filter(({ value }) => Number.isFinite(value))
  const active = selected == null ? null : shown[selected]
  if (!shown.length) return null

  const horizontal = kind === 'bars' || kind === 'ranks'
  const rank = kind === 'ranks'
  const ring = kind === 'doughnut'
  const line = kind === 'line'
  const total = ring ? shown.reduce((sum, row) => sum + row.value, 0) : 0
  const height = horizontal ? 54 + shown.length * 24 : ring ? 168 : 202
  const left = horizontal ? 137 : 41
  const right = WIDTH - 16
  const top = 23
  const bottom = height - 34
  const span = right - left
  const minValue = rank ? 1 : Math.min(0, ...shown.map(({ value }) => value))
  const maxValue = Math.max(minValue + 1, ...shown.map(({ value }) => value))
  const step = niceStep((maximum ?? maxValue) - minValue, whole)
  const low = rank ? 1 : Math.floor(minValue / step) * step
  const high = maximum ?? (rank ? maxValue : Math.ceil(maxValue / step) * step)
  const ticks = rank
    ? [...new Set([low, ...Array.from({ length: 3 }, (_, i) => Math.round(low + (high - low) * (i + 1) / 4)), high])]
    : Array.from({ length: Math.floor((high - low) / step + 0.0001) + 1 }, (_, i) => low + i * step)
  const unitPosition = (value: number) => (value - low) / (high - low)
  const axisX = (value: number) => left + unitPosition(value) * span
  const y = (value: number) => bottom - unitPosition(value) * (bottom - top)
  const firstAt = shown[0].at
  const lastAt = shown.at(-1)?.at
  const x = (index: number) => {
    if (!line) return left + (index + 0.5) * span / shown.length
    const at = shown[index].at
    if (at != null && firstAt != null && lastAt != null && lastAt > firstAt) {
      return left + (at - firstAt) / (lastAt - firstAt) * span
    }
    return left + (shown.length === 1 ? 0.5 : index / (shown.length - 1)) * span
  }
  // On a date axis, keep endpoints and give crowded recorded dates room to breathe.
  const timeLabels = new Set<number>([0])
  if (line) {
    let prior = x(0)
    for (let i = 1; i < shown.length - 1; i++) {
      if (x(i) - prior >= 62 && x(shown.length - 1) - x(i) >= 62) {
        timeLabels.add(i)
        prior = x(i)
      }
    }
    if (x(shown.length - 1) - x(0) >= 40) timeLabels.add(shown.length - 1)
  }
  const rowY = (index: number) => top + (index + 0.5) * 24
  const barWidth = Math.min(74, span / shown.length * 0.63)
  const readout = (point: PlotPoint) => point.label + ' · ' + (rank ? m.plotRank(count(point.value)) : count(point.value))
    + (ring && total > 0 ? ' (' + count(Math.round(point.value * 100 / total)) + '%)' : '')
  let offset = 0
  const circumference = 2 * Math.PI * 47

  return <figure className="af-ch-office-plot" aria-label={title}>
    <svg ref={plotRef} viewBox={'0 0 ' + WIDTH + ' ' + height} width={WIDTH} height={height} fontFamily="system-ui, sans-serif"
      fontSize="13" aria-label={title + (unit ? ' · ' + unit : '')}>
      <title>{title}</title>
      {unit && !ring ? <text x={left} y="14" fill={MUTED} fontSize="11">{unit}</text> : null}
      {ring ? <>
        <circle cx="88" cy="83" r="47" fill="none" stroke={GRID} strokeWidth="17" />
        <text x="88" y="82" textAnchor="middle" fill={INK} fontSize="23" fontWeight="700">{count(total)}</text>
        <text x="88" y="101" textAnchor="middle" fill={MUTED} fontSize="12">{m.plotManagers}</text>
      </> : ticks.map((tick) => <g key={tick} aria-hidden="true">
        {horizontal ? <>
          <line x1={axisX(tick)} y1={top} x2={axisX(tick)} y2={bottom} stroke={GRID} />
          <text x={axisX(tick)} y={bottom + 20} textAnchor="middle" fill={MUTED}>{count(tick)}</text>
        </> : <>
          <line x1={left} y1={y(tick)} x2={right} y2={y(tick)} stroke={GRID} />
          <text x={left - 8} y={y(tick) + 4} textAnchor="end" fill={MUTED}>{count(tick)}</text>
        </>}
      </g>)}
      {line && shown.length > 1 && <polyline points={shown.map(({ value }, i) => x(i) + ',' + y(value)).join(' ')}
        stroke={SERIES[0]} fill="none" strokeWidth="2.5" strokeLinejoin="round" />}
      {shown.map((point, index) => {
        const color = SERIES[(ring || kind === 'columns' && shown.length === 2 ? index : 0) % SERIES.length]
        const length = ring && total > 0 ? (point.value / total) * circumference : 0
        const start = offset
        offset += length
        return <g key={index} className="af-ch-office-point" role="button" tabIndex={0} aria-label={readout(point)}
          onFocus={() => setSelected(index)} onPointerEnter={() => setSelected(index)} onClick={() => setSelected(index)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(index) } }}>
          <title>{readout(point)}</title>
          {ring ? <>
            {length > 0 && <circle cx="88" cy="83" r="47" fill="none" stroke={color} strokeWidth="17"
              strokeDasharray={length + ' ' + circumference} strokeDashoffset={-start} transform="rotate(-90 88 83)" />}
            <rect x="162" y={43 + index * 31} width="215" height="26" fill="transparent" />
            <rect x="167" y={49 + index * 31} width="12" height="12" rx="2" fill={color} />
            <text x="186" y={60 + index * 31} fill={INK}>{short(point.label, 23)}</text>
            <text x="375" y={60 + index * 31} textAnchor="end" fill={INK} fontWeight="700">{count(point.value)}</text>
          </> : horizontal ? <>
            <rect x="0" y={rowY(index) - 11} width={WIDTH} height="22" fill="transparent" />
            <text x={left - 10} y={rowY(index) + 4} textAnchor="end" fill={INK}>{short(point.axisLabel ?? point.label, 19)}</text>
            {rank ? <circle cx={axisX(point.value)} cy={rowY(index)} r="5" fill={color} /> :
              <rect x={axisX(Math.min(0, point.value))} y={rowY(index) - 6} height="12"
                width={Math.max(1, Math.abs(axisX(point.value) - axisX(0)))} rx="2" fill={color} />}
          </> : <>
            {line ? <circle cx={x(index)} cy={y(point.value)} r="9" fill="transparent" /> :
              <rect x={x(index) - span / shown.length / 2} y={top - 8} width={span / shown.length} height={bottom - top + 30} fill="transparent" />}
            {line ? <circle cx={x(index)} cy={y(point.value)} r={selected === index ? 5.5 : DOT_SIZE} fill={color} /> :
              <rect x={x(index) - barWidth / 2} y={Math.min(y(0), y(point.value))} width={barWidth}
                height={Math.max(1, Math.abs(y(point.value) - y(0)))} rx="2" fill={color} />}
            {(!line || timeLabels.has(index)) && <text x={x(index)} y={bottom + 20} fill={MUTED} fontSize="12"
              textAnchor={line && shown.length > 1 && index === 0 ? 'start' : line && shown.length > 1 && index === shown.length - 1 ? 'end' : 'middle'}>
              {short(point.axisLabel ?? point.label, kind === 'columns' && shown.length === 2 ? 23 : 7)}
            </text>}
          </>}
        </g>
      })}
    </svg>
    <figcaption role="status">{active ? readout(active) : null}</figcaption>
  </figure>
}
