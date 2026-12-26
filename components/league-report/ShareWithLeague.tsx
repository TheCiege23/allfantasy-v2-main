'use client'

import { useState } from 'react'

import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { messagesFor } from '@/lib/i18n/messages'
import { sharedReportMessages } from '@/lib/i18n/shared-report-copy'
import { smsInviteHref, whatsAppInviteHref } from '@/lib/league/league-invite-link'
import { rememberShare, sharedReportPath } from '@/lib/league-report/sharedLink'

type How = 'share_sheet' | 'copy' | 'text' | 'whatsapp'

/** Counts one share. Which league it was is not sent, as with a report seen. */
function countShare(how: How) {
  void fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: ACQUISITION.REPORT_SHARED, meta: { surface: 'league_health', how } }),
    keepalive: true,
  }).catch(() => {})
}

/**
 * "Share with your league", under the findings.
 *
 * A phone opens its own share sheet. Everywhere else (and in an app that blocks the sheet) the link opens
 * underneath with copy, text and WhatsApp. Nothing is ever sent for them.
 */
export function ShareWithLeague({ leagueId, leagueName, lang }: { leagueId: string; leagueName: string; lang: 'en' | 'es' }) {
  const m = messagesFor(sharedReportMessages, lang)
  const [url, setUrl] = useState<string | null>(null)
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle')
  const fieldId = useHydrationSafeId()
  const path = sharedReportPath(leagueId, lang)
  const text = m.shareText(leagueName)

  const sent = (how: How) => {
    rememberShare(leagueId)
    countShare(how)
  }

  const share = async () => {
    const link = new URL(path, window.location.origin).toString()
    const phone = window.matchMedia?.('(pointer: coarse)').matches === true
    if (phone && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: leagueName, text, url: link })
        sent('share_sheet')
        return
      } catch (error) {
        // Closing the sheet is an answer. Anything else shows the link instead.
        if ((error as { name?: string } | null)?.name === 'AbortError') return
      }
    }
    setUrl(link)
  }

  const copyLink = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopy('done')
      sent('copy')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <section className="af-lr-share" data-testid="league-report-share">
      <button type="button" className="af-btn af-btn--ghost af-lr-secondary" aria-expanded={url ? true : undefined} onClick={() => void share()}>
        {m.shareCta}
      </button>
      {url ? (
        <div className="af-lr-share-link">
          <label className="af-lr-form-label" htmlFor={fieldId}>
            {m.shareLinkLabel}
          </label>
          <input id={fieldId} className="af-lr-input" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
          <div className="af-lr-share-ways">
            <button type="button" className="af-btn af-btn--ghost af-lr-secondary" onClick={() => void copyLink()}>
              {copy === 'done' ? m.copied : m.copy}
            </button>
            <a className="af-btn af-btn--ghost af-lr-secondary" href={smsInviteHref(text, url)} onClick={() => sent('text')}>
              {m.textIt}
            </a>
            <a className="af-btn af-btn--ghost af-lr-secondary" href={whatsAppInviteHref(text, url)} target="_blank" rel="noopener noreferrer" onClick={() => sent('whatsapp')}>
              WhatsApp
            </a>
          </div>
          <p className="af-lr-note" role="status">
            {copy === 'done' ? m.copied : copy === 'failed' ? m.copyFailed : null}
          </p>
        </div>
      ) : null}
      <p className="af-lr-note">
        {m.shareNote}{' '}
        {/* A plain link: a prefetch would read the league before anybody asked. */}
        <a className="af-lr-inline" href={path} onClick={() => rememberShare(leagueId)} data-testid="league-report-share-preview">
          {m.preview}
        </a>
      </p>
    </section>
  )
}
