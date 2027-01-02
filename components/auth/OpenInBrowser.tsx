'use client'

import { useEffect, useRef, useState } from 'react'

import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { openInBrowserUrl, type InAppPlatform } from '@/lib/platform/inAppBrowser'

/**
 * "Open in my browser", for someone signing up inside another app, where Google's own sign-in is refused.
 *
 * ⚠ THE STEPS APPEAR ON THE FIRST TAP, NOT AFTER A WAIT. Some apps open the browser, some ask first and
 * some do nothing, and the page cannot tell which happened. If it worked, nobody is looking here any more.
 */
const messages = defineMessages({
  en: {
    title: 'Want to use Google?',
    body: 'Google sign-up only works in your regular browser, not inside this app.',
    open: 'Open in my browser',
    stuck: 'Nothing opened? Copy the link and paste it into your browser.',
    copy: 'Copy the link',
    copied: 'Link copied',
    byHand: 'Press and hold to copy this link:',
  },
  es: {
    title: '¿Prefieres usar Google?',
    body: 'El registro con Google solo funciona en tu navegador, no dentro de esta app.',
    open: 'Abrir en mi navegador',
    stuck: '¿No se abrió nada? Copia el enlace y pégalo en tu navegador.',
    copy: 'Copiar el enlace',
    copied: 'Enlace copiado',
    byHand: 'Mantén presionado para copiar este enlace:',
  },
})

/** This page's own address, plus the ad it came from: the other browser does not share this one's cookies. */
function addressToOpen(campaign: string): string {
  const url = new URL(window.location.href)
  url.hash = ''
  new URLSearchParams(campaign).forEach((value, key) => {
    if (!url.searchParams.has(key)) url.searchParams.set(key, value)
  })
  return url.toString()
}

export function OpenInBrowser({
  platform,
  campaign = '',
  lang,
  onOpen,
}: {
  platform: InAppPlatform
  /** The visit's campaign tags as a query string (`utm_source=…`), read from its cookies by the server. */
  campaign?: string
  lang: 'en' | 'es'
  onOpen?: () => void
}) {
  const m = messagesFor(messages, lang)
  const [tapped, setTapped] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'by-hand' | null>(null)
  const [address, setAddress] = useState('')
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (copied === 'by-hand') field.current?.select()
  }, [copied])

  return (
    <section className="af-au-browser" aria-labelledby="open-in-browser-title" data-testid="open-in-browser">
      <h2 id="open-in-browser-title" className="af-au-browser-title">{m.title}</h2>
      <p className="af-au-hint">{m.body}</p>
      <button
        type="button"
        className="af-au-oauth-btn af-au-oauth-btn--wide"
        data-testid="open-in-browser-go"
        onClick={() => {
          onOpen?.()
          setTapped(true)
          window.location.assign(openInBrowserUrl(addressToOpen(campaign), platform))
        }}
      >
        {m.open}
      </button>
      {tapped ? (
        <div className="af-au-browser-help" data-testid="open-in-browser-help">
          <p className="af-au-hint" role="status">{m.stuck}</p>
          <button
            type="button"
            className="af-au-link-btn"
            data-testid="open-in-browser-copy"
            onClick={async () => {
              const link = addressToOpen(campaign)
              setAddress(link)
              try {
                await navigator.clipboard.writeText(link)
                setCopied('yes')
              } catch {
                setCopied('by-hand')
              }
            }}
          >
            <span aria-live="polite">{copied === 'yes' ? m.copied : m.copy}</span>
          </button>
          {copied === 'by-hand' ? (
            <label className="af-au-field">
              <span className="af-au-hint">{m.byHand}</span>
              <input
                ref={field}
                type="text"
                readOnly
                value={address}
                onFocus={(e) => e.currentTarget.select()}
                data-testid="open-in-browser-link"
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
