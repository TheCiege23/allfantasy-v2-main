'use client'

import { prepareCanvasFonts } from '@/lib/fonts/prepareCanvasFonts'
import { useState } from 'react'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { receiptsCardMessages } from '@/lib/core-app/messages/receiptsCard'
import { langFromFlag } from '@/lib/core-app/messages/coreLocale'
import { messagesFor } from '@/lib/i18n/messages'
import { useMyReferralLink } from '@/lib/referral/myReferralLink'
import { referralLinkLabel, withShareLink } from '@/lib/referral/referralShareLink'

/**
 * "AF saved me" — a share image for a triage tip that came good: AllFantasy said start A over B, you
 * did, and A outscored B. Offered only for that case; a tip you ignored or that lost is not a brag.
 *
 * ⚠ DRAWN IN THE BROWSER, NOT BY A ROUTE. The repo sits at Vercel's 2048-route ceiling, and every
 * fact on the card is already on the screen, so a canvas does the job with no server work and no
 * new endpoint. It shares through the phone's share sheet (Web Share with a file) and falls back to
 * a download where that is unavailable.
 */

type SavedTip = {
  recommended: { name: string; points: number }
  instead: { name: string; points: number }
  leagueName: string
  week: number
}

/** The card's words (lib/core-app/messages/receiptsCard.ts) — `es` is the prop the Receipts card passes. */
const savedCopy = (es: boolean) => messagesFor(receiptsCardMessages, langFromFlag(es))

export function savedMargin(t: SavedTip): number {
  return Math.round((t.recommended.points - t.instead.points) * 10) / 10
}

/** The words on the card, kept separate from the drawing so they can be tested. */
export function savedLines(t: SavedTip, es: boolean): { headline: string; detail: string; footer: string } {
  const margin = savedMargin(t).toFixed(1)
  const m = savedCopy(es)
  return {
    headline: m.savedHeadline(margin),
    detail: m.savedDetail(t.recommended.name, t.recommended.points.toFixed(1), t.instead.name, t.instead.points.toFixed(1)),
    footer: m.savedFooter(t.leagueName, t.week),
  }
}

function drawCard(t: SavedTip, es: boolean, link: string | null): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 630
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const g = ctx.createLinearGradient(0, 0, 1200, 630)
  g.addColorStop(0, '#06111e')
  g.addColorStop(1, '#0c3953')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 1200, 630)
  const { headline, detail, footer } = savedLines(t, es)
  ctx.fillStyle = '#65e4fa'
  ctx.font = '72px Anton, Impact, sans-serif'
  ctx.fillText(headline, 80, 240, 1040)
  ctx.fillStyle = '#ffffff'
  ctx.font = '600 44px Archivo, sans-serif'
  ctx.fillText(detail, 80, 330, 1040)
  ctx.fillStyle = '#a7b0c8'
  ctx.font = '32px Archivo, sans-serif'
  ctx.fillText(footer, 80, 540, 1040)
  /*
   * The sharer's referral link, printed on the image (2026-11-15): a screenshot or a downloaded card
   * travels without the share sheet's text, and this is the only way back to AllFantasy it carries.
   */
  const label = referralLinkLabel(link)
  if (label) {
    ctx.fillStyle = '#65e4fa'
    ctx.font = '600 30px Archivo, sans-serif'
    ctx.fillText(label, 80, 590, 1040)
  }
  return canvas
}

export function AfSavedShare({ tip, es }: { tip: SavedTip; es: boolean }) {
  const [busy, setBusy] = useState(false)
  // Fetched at render, not on the tap: awaiting a request before share() can cost the tap's activation.
  const referralLink = useMyReferralLink()

  const share = async () => {
    setBusy(true)
    try {
      await prepareCanvasFonts()
      const canvas = drawCard(tip, es, referralLink)
      if (!canvas) return
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) return
      const file = new File([blob], 'allfantasy-saved-me.png', { type: 'image/png' })
      const text = withShareLink(savedLines(tip, es).headline, referralLink)
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean }
      if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], text })
        sendProductAnalyticsBeacon('product.triage.saved_shared', { via: 'share_sheet', with_link: Boolean(referralLink) })
      } else {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = file.name
        a.click()
        URL.revokeObjectURL(url)
        sendProductAnalyticsBeacon('product.triage.saved_shared', { via: 'download', with_link: Boolean(referralLink) })
      }
    } catch {
      /* the share sheet was dismissed — nothing to do */
    } finally {
      setBusy(false)
    }
  }

  return (
    <button type="button" className="af3a-receipt-share" onClick={share} disabled={busy}>
      {savedCopy(es).savedShare}
    </button>
  )
}

