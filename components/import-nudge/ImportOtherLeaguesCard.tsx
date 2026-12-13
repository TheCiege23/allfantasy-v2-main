'use client'

import { useEffect, useRef, useState } from 'react'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import {
  IMPORT_NUDGE_OTHER_PLATFORMS_HREF,
  IMPORT_NUDGE_SLEEPER_ACTION,
  readCachedEligibility,
  readImportNudgeState,
  recordImportNudgeDismissal,
  shouldShowImportNudge,
  trackImportNudge,
  writeCachedEligibility,
  type ImportNudgePlacement,
} from '@/lib/import-nudge/importNudge'

import './import-nudge.css'

/**
 * "Play in other leagues? See them all in one place." A quiet, dismissible card with one field — a
 * Sleeper username — and "Other platforms" as a link (work order 2026-12-12 §4). The form is a plain
 * GET to /import?provider=sleeper&username=…, which fills the import screen in, so it works before
 * the page's script has even loaded. When it shows, and to whom: lib/import-nudge.
 *
 * Renders nothing until it knows it may show, so it never flashes in and out.
 */
export function ImportOtherLeaguesCard({ placement, leagueId = null }: { placement: ImportNudgePlacement; leagueId?: string | null }) {
  const { language } = useOptionalLanguage()
  const t = (en: string, es: string) => (language === 'es' ? es : en)
  const [visible, setVisible] = useState(false)
  const tracked = useRef(false)

  useEffect(() => {
    const state = readImportNudgeState()
    if (!state || !shouldShowImportNudge({ placement, dismissals: state.dismissals, eligible: true })) return
    let live = true
    const scope = leagueId ?? 'hub'
    const show = (eligible: boolean) => {
      if (!live || !shouldShowImportNudge({ placement, dismissals: state.dismissals, eligible })) return
      setVisible(true)
      // Counted here, as it is decided: an effect after render could lose the event to a fast dismissal.
      if (!tracked.current) {
        tracked.current = true
        trackImportNudge('shown', placement)
      }
    }
    const cached = readCachedEligibility(scope)
    if (cached !== null) {
      show(cached)
    } else {
      void (async () => {
        try {
          const qs = leagueId ? `?leagueId=${encodeURIComponent(leagueId)}` : ''
          const res = await fetch(`/api/import-nudge${qs}`, { credentials: 'same-origin', cache: 'no-store' })
          const body = res.ok ? ((await res.json()) as { eligible?: unknown }) : null
          const eligible = body?.eligible === true
          writeCachedEligibility(scope, eligible)
          show(eligible)
        } catch {
          /* stays hidden */
        }
      })()
    }
    return () => {
      live = false
    }
  }, [placement, leagueId])

  if (!visible) return null

  const dismiss = () => {
    recordImportNudgeDismissal()
    trackImportNudge('dismissed', placement)
    setVisible(false)
  }

  return (
    <section className="af-card af-imn" data-testid="import-nudge" data-placement={placement} aria-labelledby={`af-imn-title-${placement}`}>
      <div className="af-imn-head">
        <div className="af-imn-text">
          <strong id={`af-imn-title-${placement}`}>{t('Play in other leagues?', '¿Juegas en otras ligas?')}</strong>
          <span>{t('See them all in one place.', 'Velas todas en un solo lugar.')}</span>
        </div>
        <button type="button" className="af-imn-close" onClick={dismiss} aria-label={t('Not now', 'Ahora no')}>
          <span aria-hidden>×</span>
        </button>
      </div>
      <form
        className="af-imn-form"
        action={IMPORT_NUDGE_SLEEPER_ACTION}
        method="get"
        onSubmit={() => trackImportNudge('submitted', placement)}
      >
        <input type="hidden" name="provider" value="sleeper" />
        <label className="af-imn-label" htmlFor={`af-imn-user-${placement}`}>
          {t('Sleeper username', 'Usuario de Sleeper')}
        </label>
        <div className="af-imn-row">
          <input
            id={`af-imn-user-${placement}`}
            className="af-imn-input"
            name="username"
            type="text"
            required
            maxLength={64}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('Your Sleeper username', 'Tu usuario de Sleeper')}
          />
          <button type="submit" className="af-btn af-imn-go">
            {t('Find my leagues', 'Buscar mis ligas')}
          </button>
        </div>
      </form>
      <a className="af-imn-other" href={IMPORT_NUDGE_OTHER_PLATFORMS_HREF} onClick={() => trackImportNudge('other_platforms', placement)}>
        {t('Other platforms', 'Otras plataformas')}
      </a>
    </section>
  )
}
