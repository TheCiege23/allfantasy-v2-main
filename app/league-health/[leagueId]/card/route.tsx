import { ImageResponse } from 'next/og'

import { shareFontOptions } from '@/lib/fonts/shareFontOptions'
import { enEsLanguage } from '@/lib/i18n/bilingual'
import { messagesFor } from '@/lib/i18n/messages'
import { sharedCounts, sharedReportMessages } from '@/lib/i18n/shared-report-copy'
import { normalizeSleeperLeagueId } from '@/lib/league-report/leagueId'
import { loadSharedReport } from '@/lib/league-report/report'
import { consumeRateLimit, getClientIp } from '@/lib/rate-limit'

/**
 * The picture a chat app shows for a shared League Health report: the same counts as the page.
 *
 * Under the page's address, not `/api`, because middleware lets link-preview robots reach pages only. It
 * reads the report on file and never starts one; with none on file it shows the plain AllFantasy picture.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const plainPicture = () =>
  new Response(null, { status: 302, headers: { Location: '/og-image.jpg', 'Cache-Control': 'public, max-age=60' } })

/** The image renderer fetches a drawing for each emoji from another site. Names read fine without them. */
const withoutEmoji = (name: string) =>
  name.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f]/gu, '').replace(/\s+/g, ' ').trim()

export async function GET(request: Request, props: { params: Promise<{ leagueId: string }> }) {
  const leagueId = normalizeSleeperLeagueId((await props.params).leagueId)
  if (!leagueId) return plainPicture()
  const allowed = consumeRateLimit({
    scope: 'league_report',
    action: 'card_ip',
    sleeperUsername: null,
    ip: getClientIp(request),
    includeIpInKey: true,
    maxRequests: 60,
    windowMs: 60_000,
  }).success
  const result = allowed ? await loadSharedReport(leagueId, false) : null
  if (result?.status !== 'ok') return plainPicture()

  const lang = enEsLanguage(new URL(request.url).searchParams.get('lang'))
  const m = messagesFor(sharedReportMessages, lang)
  const { report } = result
  const name = withoutEmoji(report.leagueName)
  const title = name ? m.shareTitle(name.length > 44 ? `${name.slice(0, 43).trim()}…` : name, report.season) : m.kicker
  const counts = sharedCounts(report, lang).slice(0, 3)
  const fonts = await shareFontOptions()

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          padding: '56px 64px',
          color: '#f4f9fc',
          fontFamily: 'Archivo',
          backgroundColor: '#06111e',
          backgroundImage: 'linear-gradient(135deg, #2c1766 0%, #0a1d30 48%, #06111e 100%)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 28, fontWeight: 700 }}>
          <span>AllFantasy</span>
          <span style={{ color: '#cdb8ff' }}>{m.kicker}</span>
        </div>
        <div style={{ display: 'flex', fontSize: title.length > 38 ? 54 : 66, fontWeight: 900, lineHeight: 1.1, letterSpacing: -1 }}>{title}</div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {counts.map((count, i) => (
            <div key={count.key} style={{ display: 'flex', flexDirection: 'column', marginTop: i === 0 ? 0 : 22 }}>
              <span style={{ fontSize: 34, fontWeight: 700 }}>{count.title}</span>
              {count.bar === null ? null : (
                <div style={{ display: 'flex', marginTop: 10, width: '100%', height: 12, borderRadius: 12, backgroundColor: '#28445c' }}>
                  <div style={{ display: 'flex', width: `${Math.round(count.bar * 100)}%`, height: 12, borderRadius: 12, backgroundColor: '#a78bfa' }} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...fonts, headers: { 'Cache-Control': 'public, max-age=3600' } },
  )
}
