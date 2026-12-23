'use client'

import { useDialogKeyboardViewport } from '@/components/shared/useDialogKeyboardViewport'
import { useOverlayContainment } from '@/components/core-app/useOverlayContainment'

import { useCallback, useEffect, useRef, useState } from 'react'
import { X, Loader2, CheckCircle2, TriangleAlert } from 'lucide-react'
import { SUPPORT_WIDGET_FEEDBACK_TYPE, SUPPORT_WIDGET_OPEN_EVENT, SUPPORT_WIDGET_TOOL } from '@/lib/support/support-widget'

/**
 * Global "contact support" entry point — the AF crest with an "S" glyph, mounted once in
 * GlobalAppShell so it is reachable from every product surface on BOTH desktop and mobile.
 * (The dashboard's FloatingCommunications bubble is `md:inline-flex` — desktop/tablet only — so
 * anchoring support to it would have left phone users, i.e. most live-event traffic, with no way
 * to reach it.)
 *
 * Deliberate choices:
 * - **Click to open, not hover.** Touch devices have no real hover, and a form with input fields
 *   that opens/closes on mouse position is fragile. Hover only reveals the text label/tooltip.
 * - **Posts to a real endpoint, never a `mailto:`.** A mailto would both leak the destination
 *   address into the page source and dump the user out to their own mail client. Nothing in this
 *   component — rendered text, markup, or payload — contains the support addresses; the server
 *   resolves recipients from SUPPORT_NOTIFICATION_EMAILS.
 * - Positioned beside the existing Chimmy FAB (whose offsets already clear MobileBottomTabs) so
 *   the floating cluster stays deconflicted at every breakpoint.
 */
export function SupportCrestWidget({ defaultEmail = '' }: { defaultEmail?: string | null }) {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState(defaultEmail ?? '')
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)

  const close = useCallback(() => {
    setOpen(false)
    setError(null)
    // Reset back to a clean form after a successful send so a second message starts fresh.
    if (status === 'sent') {
      setStatus('idle')
      setMessage('')
    }
  }, [status])

  useDialogKeyboardViewport(viewportRef, open)
  useOverlayContainment({ active: open, containerRef: dialogRef, onClose: close })

  useEffect(() => {
    if (!open) return
    // Focus the first field so keyboard users land inside the dialog.
    const id = window.setTimeout(() => emailRef.current?.focus(), 40)
    return () => {
      window.clearTimeout(id)
    }
  }, [open, close])

  useEffect(() => {
    const openFromPage = () => setOpen(true)
    window.addEventListener(SUPPORT_WIDGET_OPEN_EVENT, openFromPage)
    return () => window.removeEventListener(SUPPORT_WIDGET_OPEN_EVENT, openFromPage)
  }, [])

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const canSubmit = emailValid && message.trim().length > 0 && status !== 'sending'

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setStatus('sending')
    setError(null)
    try {
      const res = await fetch('/api/legacy/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedbackType: SUPPORT_WIDGET_FEEDBACK_TYPE,
          tool: SUPPORT_WIDGET_TOOL,
          feedbackText: message.trim(),
          email: email.trim(),
          canContact: true,
          // Schema caps pageUrl at 500 chars.
          pageUrl: typeof window !== 'undefined' ? window.location.href.slice(0, 500) : null,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(
          typeof data.error === 'string' && data.error.trim()
            ? data.error
            : 'Could not send your message. Please try again.'
        )
        setStatus('error')
        return
      }
      setStatus('sent')
    } catch {
      setError('Could not send your message. Please try again.')
      setStatus('error')
    }
  }

  return (
    <>
      {/* Entry point — icon-only crest + "S". `group` drives the hover/focus label; hover never
          opens the form itself. Sits left of the Chimmy FAB at both breakpoints. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="open-support-widget"
        data-af-support-opener=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Contact AllFantasy Support"
        title="Contact AllFantasy Support"
        /* Offsets are deconflicted from the other fixed controls in this corner, measured in-browser:
           mobile/tablet sits immediately LEFT of the Chimmy FAB (same bottom offset, right-4), which
           itself clears MobileBottomTabs — home indicator included, hence the env() term both share;
           desktop sits further left, clear of that button's desktop position.
           🛑 THE THEME PILL IS KEPT CLEAR FROM ITS SIDE, NOT FROM HERE. These offsets once cleared the
           floating theme pill (GlobalModeToggle) by assuming it was 52px wide. On 2026-12-04 its
           label changed from the current mode ("Dark") to what a tap does ("Switch to AF Legacy")
           and it became 137px wide. Measured on the live site: at 390px the pill then covered all
           48px of this button's width and 34 of its 48px of height, centre included, so a tap meant
           for support changed the theme; at 1440px it covered 43px by 24px. The pill's width follows
           its label, the theme and the language; this button is always 48px. So this button keeps
           its place and publishes its right offset (`--af-support-fab-right`, globals.css), and the
           pill starts 8px to the left of it wherever this button is on the page.
           Both stay above the Chimmy FAB and the dashboard's communications pill.
           Hidden wherever the chat dock is mounted (CommsDock sets data-af-comms-dock on <html>): there
           the chat bubble already owns this corner and its drawer's footer link ("Need help? Message
           us") reaches support, so a second floating button only covered the page — on a tablet's
           league page, the team list. */
        className="group [html[data-af-comms-dock]_&]:hidden fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] z-40 inline-flex h-12 w-12 items-center justify-center rounded-full border border-cyan-400/30 bg-gradient-to-br from-cyan-500/25 to-violet-500/20 shadow-[0_8px_30px_-8px_rgba(34,211,238,0.6)] backdrop-blur-md transition hover:from-cyan-500/35 hover:to-violet-500/30 hover:shadow-[0_10px_36px_-8px_rgba(34,211,238,0.75)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 active:scale-95 lg:bottom-24"
        style={{ right: 'var(--af-support-fab-right, 4.75rem)' }}
      >
        <span className="relative inline-flex h-7 w-7 items-center justify-center">
          {/* Plain <img>: matches GlobalTopNav's crest usage. /af-crest.svg is the
              transparent vector crest — /af-crest.png is a JPEG with a black box baked in. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/af-crest.svg"
            alt=""
            aria-hidden
            className="mode-logo-safe h-7 w-7 rounded-md object-contain"
          />
          <span
            aria-hidden
            className="absolute -bottom-1 -right-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-violet-500 text-xs font-black leading-none text-white ring-2 ring-[#0a0a1f]"
          >
            S
          </span>
        </span>
        <span className="pointer-events-none absolute bottom-full right-full mr-2 hidden whitespace-nowrap rounded-lg border border-cyan-400/25 bg-slate-900/95 px-2.5 py-1.5 text-xs font-semibold text-white opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 lg:block">
          Contact AllFantasy Support
        </span>
      </button>

      {open ? (
        <div
          ref={viewportRef}
          style={{
            top: 'var(--af-dialog-top, 0px)',
            height: 'var(--af-dialog-height, 100dvh)',
            bottom: 'auto',
            // Safari's viewport includes the notch and home indicator. Subtract
            // any keyboard pan already accounted for by the viewport hook.
            paddingTop: 'max(8px, calc(env(safe-area-inset-top, 0px) - var(--af-dialog-top, 0px)))',
            paddingBottom: 'max(8px, env(safe-area-inset-bottom, 0px))',
            paddingLeft: 'env(safe-area-inset-left, 0px)',
            paddingRight: 'env(safe-area-inset-right, 0px)',
          }}
          className="fixed inset-0 z-50 box-border flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center"
          role="presentation"
          onClick={close}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-widget-title"
            style={{ maxHeight: '100%' }}
            onClick={(e) => e.stopPropagation()}
            className="min-h-0 w-full max-w-[420px] overflow-y-auto rounded-t-[20px] border border-white/10 bg-[#0a0a1f] pb-3 shadow-[0_-12px_48px_rgba(0,0,0,0.45)] sm:rounded-[20px] sm:pb-0"
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
              <p
                id="support-widget-title"
                className="text-[13px] font-bold tracking-tight text-white"
              >
                Contact AllFantasy Support
              </p>
              <button
                type="button"
                onClick={close}
                aria-label="Close support form"
                className="touch-manipulation inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.04] text-white transition hover:bg-white/[0.08]"
              >
                <X className="h-4.5 w-4.5" aria-hidden />
              </button>
            </div>

            {status === 'sent' ? (
              <div className="px-4 py-8 text-center" data-testid="support-widget-success">
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" aria-hidden />
                <p className="mt-3 text-[15px] font-bold text-white">
                  Thanks — we got it and will follow up soon.
                </p>
                <p className="mt-1.5 text-[12.5px] leading-5 text-white/55">
                  We sent a confirmation to your email.
                </p>
                <button
                  type="button"
                  onClick={close}
                  className="mt-5 inline-flex h-11 items-center justify-center rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/25 to-violet-500/20 px-5 text-[13px] font-bold text-white transition hover:from-cyan-500/35 hover:to-violet-500/30"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3 px-4 py-4">
                <p className="text-[12.5px] leading-5 text-white/55">
                  Issue or praise — it goes straight to the AllFantasy team.
                </p>

                {error ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.08] px-3 py-2.5 text-[12.5px] text-red-200"
                  >
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden />
                    <span>{error}</span>
                  </div>
                ) : null}

                <div>
                  <label
                    htmlFor="support-widget-email"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-[0.14em] text-white/50"
                  >
                    Your email
                  </label>
                  <input
                    id="support-widget-email"
                    ref={emailRef}
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-base text-white placeholder:text-white/25 focus:border-cyan-400/60 focus:outline-none focus:ring-2 focus:ring-cyan-400/25 sm:[@media(pointer:fine)]:text-[14px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="support-widget-message"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-[0.14em] text-white/50"
                  >
                    Your message
                  </label>
                  <textarea
                    id="support-widget-message"
                    required
                    rows={4}
                    maxLength={5000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Tell us what happened, or what you love."
                    className="w-full resize-y rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-base text-white placeholder:text-white/25 focus:border-cyan-400/60 focus:outline-none focus:ring-2 focus:ring-cyan-400/25 sm:[@media(pointer:fine)]:text-[14px]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={!canSubmit}
                  data-testid="support-widget-submit"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/25 to-violet-500/20 text-[14px] font-bold text-white transition hover:from-cyan-500/35 hover:to-violet-500/30 disabled:opacity-40"
                >
                  {status === 'sending' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Sending…
                    </>
                  ) : (
                    'Send message'
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </>
  )
}

