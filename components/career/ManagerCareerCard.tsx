import type { getCareerCard } from '@/lib/dashboard-intel/careerCardService'
import { managerCareerCardMessages } from '@/lib/core-app/messages/managerCareerCard'
import { getIntlLocale } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'

export const MANAGER_CARD_SIZE = { width: 1200, height: 630 } as const

type Card = NonNullable<Awaited<ReturnType<typeof getCareerCard>>>

function gradeLine(grades: Record<string, number>): string {
  return (['A', 'B', 'C', 'D', 'F'] as const)
    .filter((g) => grades[g] > 0)
    .map((g) => `${grades[g]}×${g}`)
    .join('  ')
}

/**
 * The original career image, drawn by `/api/share/career-card` when no `design` is asked for.
 *
 * ⚠ Rendered by Satori, not a browser: inline styles only, and every element with more than one child
 * needs `display: flex`.
 */
export function ManagerCareerCard({ card, language = 'en' }: { card: Card; language?: string }) {
  const m = messagesFor(managerCareerCardMessages, language)
  // The service writes 'Manager' when Sleeper sent no name at all.
  const name = card.managerName === managerCareerCardMessages.en.unnamed ? m.unnamed : card.managerName
  const avatarUrl = card.avatar ? `https://sleepercdn.com/avatars/${card.avatar}` : null

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: '#06111e',
        fontFamily: 'Archivo',
      }}
    >
      <div style={{ display: 'flex', height: 8, width: '100%', background: 'linear-gradient(90deg,#65e4fa,#0c3953)' }} />
      <div style={{ display: 'flex', flexDirection: 'column', padding: '34px 48px', flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" width={92} height={92} style={{ borderRadius: 92, objectFit: 'cover' }} />
          ) : (
            <div style={{ display: 'flex', width: 92, height: 92, borderRadius: 92, background: '#0c3953', color: '#d5daff', alignItems: 'center', justifyContent: 'center', fontSize: 34, fontWeight: 700 }}>
              {name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 23, fontFamily: 'Sedgwick Ave Display', fontWeight: 400, color: '#65e4fa', letterSpacing: 2 }}>
              {m.title}
            </div>
            <div style={{ display: 'flex', fontSize: 44, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc' }}>
              {name}
            </div>
            <div style={{ display: 'flex', fontSize: 17, color: '#adc2d8' }}>
              {m.synced(card.leaguesIncluded, card.allTime.seasons)}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 18, marginTop: 34 }}>
          {[
            { l: m.record, v: `${card.allTime.wins}-${card.allTime.losses}${card.allTime.ties > 0 ? `-${card.allTime.ties}` : ''}` },
            { l: m.titles, v: `${card.allTime.titles}` },
            { l: m.pointsFor, v: card.allTime.pointsFor.toLocaleString(getIntlLocale(language)) },
            { l: m.recordsHeld, v: `${card.recordsHeld.length}` },
          ].map((k) => (
            <div key={k.l} style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#0a1d30', border: '1px solid #0c3953', borderRadius: 16, padding: '18px 22px' }}>
              <div style={{ display: 'flex', fontSize: 40, fontFamily: 'Anton', fontWeight: 400, color: '#f4f9fc' }}>{k.v}</div>
              <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: '#98b0ca', letterSpacing: 1, marginTop: 6 }}>{k.l}</div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 18, marginTop: 18 }}>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#0a1d30', border: '1px solid #0c3953', borderRadius: 16, padding: '16px 22px' }}>
            {/*
              * The count excludes trades where nothing has been credited yet, so a manager whose
              * deals are all preseason reads "0 graded" — true, and otherwise inexplicable. Say
              * how many are waiting rather than leaving an empty résumé to look like no trades.
              */}
            <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: '#98b0ca', letterSpacing: 1 }}>
              {m.trades(card.trades.graded, card.trades.notYetGraded)}
            </div>
            <div style={{ display: 'flex', fontSize: 24, fontWeight: 800, color: '#adc2d8', marginTop: 6 }}>
              {gradeLine(card.trades.grades) || '—'}
            </div>
            <div style={{ display: 'flex', fontSize: 15, color: card.trades.totalNet >= 0 ? '#3ddc97' : '#ff6b8b', marginTop: 4 }}>
              {m.tradeNet(`${card.trades.totalNet > 0 ? '+' : ''}${card.trades.totalNet.toFixed(0)}`)}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#0a1d30', border: '1px solid #0c3953', borderRadius: 16, padding: '16px 22px' }}>
            <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: '#98b0ca', letterSpacing: 1 }}>{m.drafts(card.drafts.graded)}</div>
            <div style={{ display: 'flex', fontSize: 24, fontWeight: 800, color: '#adc2d8', marginTop: 6 }}>
              {gradeLine(card.drafts.grades) || '—'}
            </div>
            <div style={{ display: 'flex', fontSize: 15, color: card.drafts.totalValueOver >= 0 ? '#3ddc97' : '#ff6b8b', marginTop: 4 }}>
              {m.draftValue(`${card.drafts.totalValueOver > 0 ? '+' : ''}${card.drafts.totalValueOver}`)}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
          <div style={{ display: 'flex', fontSize: 14, color: '#98b0ca' }}>
            {m.source}
          </div>
          <div style={{ display: 'flex', fontSize: 18, fontWeight: 800, color: '#adc2d8' }}>
            {m.maker}
          </div>
        </div>
      </div>
    </div>
  )
}
