import type { RankCardData } from '@/lib/core-app/rankings'
import { rankShareCardMessages } from '@/lib/core-app/messages/rankShareCard'
import { getIntlLocale } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * The rank share card — 1200×630, rendered by `next/og` (satori).
 *
 * ⚠ SATORI RULES: every element with more than one child is `display: flex`, no
 * CSS variables, the same local fonts as the browser preview.
 *
 * ⚠ CONTEXT TRAVELS WITH THE NUMBER. A bare "#2" invites the reader to assume a
 * global ladder, so the card always carries the board, the filters, the
 * population, the sample, the calculation time and the method in one line.
 */

export const RANK_CARD_SIZE = { width: 1200, height: 630 } as const

const C = {
  bg: '#06111e',
  panel: '#0a1d30',
  line: '#0c3953',
  text: '#f4f9fc',
  sub: '#adc2d8',
  faint: '#98b0ca',
  accent: '#65e4fa',
  warm: '#65e4fa',
  good: '#3ddc97',
}

function fmt(iso: string | null, language: string): string {
  if (!iso) return messagesFor(rankShareCardMessages, language).unknownDate
  return new Date(iso).toLocaleDateString(getIntlLocale(language), { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' })
}

/** `data` already arrives in `language` (getRankCardData); this is the frame around it. */
export function RankShareCard({ data, language = 'en' }: { data: RankCardData; language?: string }) {
  const m = messagesFor(rankShareCardMessages, language)
  const shown = data.components.filter((c) => c.available)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: C.bg, fontFamily: 'Archivo, sans-serif' }}>
      <div style={{ display: 'flex', height: 8, width: '100%', background: `linear-gradient(90deg, ${C.accent}, ${C.warm})` }} />
      <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 24, fontFamily: 'Sedgwick Ave Display', fontWeight: 400, color: C.warm }}>
              {m.eyebrow(data.scopeLabel)}
            </div>
            <div style={{ display: 'flex', fontSize: 46, fontFamily: 'Anton', fontWeight: 400, color: C.text, marginTop: 4 }}>{`@${data.handle}`}</div>
            <div style={{ display: 'flex', fontSize: 18, color: C.sub, marginTop: 2 }}>
              {m.level(data.level, data.levelName, data.tier)}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
            <div style={{ display: 'flex', fontSize: 96, fontFamily: 'Anton', fontWeight: 400, color: C.text, lineHeight: 1 }}>
              {data.rank ? `#${data.rank.rank}` : data.metric}
            </div>
            <div style={{ display: 'flex', fontSize: 18, color: C.sub }}>
              {data.rank ? m.rankOf(data.rank.of, data.boardLabel) : data.metricLabel}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 18, marginTop: 30, flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', width: 280, background: C.panel, border: `1px solid ${C.line}`, borderRadius: 18, padding: '22px 26px' }}>
            <div style={{ display: 'flex', fontSize: 14, fontWeight: 700, color: C.faint, letterSpacing: 1 }}>{(data.rank ? data.boardLabel : m.managerScore).toUpperCase()}</div>
            <div style={{ display: 'flex', fontSize: 64, fontFamily: 'JetBrains Mono', fontWeight: 700, color: C.accent, marginTop: 10 }}>{data.metric}</div>
            <div style={{ display: 'flex', fontSize: 16, color: C.sub, marginTop: 6 }}>{data.score == null ? m.notMeasured : m.scoreLine(data.score.toFixed(1))}</div>
            <div style={{ display: 'flex', fontSize: 15, color: C.faint, marginTop: 'auto' }}>{data.sample}</div>
            <div style={{ display: 'flex', fontSize: 15, color: C.faint, marginTop: 4 }}>{m.confidence(data.confidence, data.filtersLabel)}</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: C.panel, border: `1px solid ${C.line}`, borderRadius: 18, padding: '20px 26px' }}>
            <div style={{ display: 'flex', fontSize: 14, fontWeight: 700, color: C.faint, letterSpacing: 1 }}>{m.source}</div>
            {shown.map((c) => (
              <div key={c.label} style={{ display: 'flex', flexDirection: 'column', marginTop: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <div style={{ display: 'flex', fontSize: 22, fontWeight: 700, color: C.text }}>{c.label}</div>
                  <div style={{ display: 'flex', fontSize: 18, color: C.sub }}>{`${c.value} · +${c.points.toFixed(1)}`}</div>
                </div>
                <div style={{ display: 'flex', height: 8, marginTop: 8, borderRadius: 8, background: C.line }}>
                  <div style={{ display: 'flex', height: 8, borderRadius: 8, width: `${Math.round((c.credit ?? 0) * 100)}%`, background: C.accent }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 18 }}>
          <div style={{ display: 'flex', fontSize: 15, color: C.sub }}>
            {m.dates(fmt(data.newestImport, language), fmt(data.computedAt, language))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <div style={{ display: 'flex', fontSize: 14, color: C.faint }}>
              {m.method}
            </div>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: C.good }}>{m.maker}</div>
          </div>
        </div>
      </div>
    </div>
  )
}

