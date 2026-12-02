'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { usePlayerCsvDownload } from '@/components/league-export/PlayerCsvDownload'
import { hubText } from '@/lib/league-settings-hub/hubI18n'

/**
 * Record Book › Export league: the player CSV download as a hub button (2026-12-01). The card around it
 * (title, one line) is the hub's; the download is the same one the old settings list offered.
 */
export function HubCsvDownload({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const { state, download } = usePlayerCsvDownload(leagueId)
  return (
    <>
      <button type="button" className="af-lsh-btn" data-variant="primary" onClick={() => void download()} disabled={state.k === 'busy'} data-testid="hub-export-csv">
        {t(state.k === 'busy' ? 'Building…' : 'Download player CSV')}
      </button>
      {state.k === 'error' ? (
        <p className="af-lsh-note" data-tone="error" role="alert">{t(state.message)}</p>
      ) : null}
    </>
  )
}
