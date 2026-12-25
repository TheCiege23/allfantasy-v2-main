'use client'

import { useEffect, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { bracketAlertMessages } from '@/lib/core-app/messages/chimmySideCards'
import { trackChimmyAIEvent } from '@/lib/chimmy-chat/analytics-events-client'

export function BracketChangeAlertToggle({ format, entryId }: {
  format: 'tournament' | 'world_cup' | 'playoff'; entryId: string
}) {
  const m = useMessages(bracketAlertMessages)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'unavailable' | 'notSaved' | null>(null)

  useEffect(() => {
    let active = true
    setEnabled(null)
    setError(null)
    const query = new URLSearchParams({ format, entryId })
    fetch(`/api/chimmy/bracket-alerts?${query}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load alert setting')
        return response.json() as Promise<{ enabled: boolean }>
      })
      .then((value) => { if (active) setEnabled(value.enabled === true) })
      .catch(() => { if (active) setError('unavailable') })
    return () => { active = false }
  }, [format, entryId])

  async function toggle() {
    if (enabled == null || busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/chimmy/bracket-alerts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format, entryId, enabled: !enabled }),
      })
      if (!response.ok) throw new Error('Could not save alert setting')
      const result = await response.json() as { enabled: boolean }
      setEnabled(result.enabled === true)
      void trackChimmyAIEvent({ event_name: 'bracket_alert_opt_in', surface: 'chimmy_chat',
        action: result.enabled === true ? 'enabled' : 'disabled', timestamp: new Date().toISOString(),
        metadata: { format } })
    } catch {
      setError('notSaved')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 text-xs" data-testid="bracket-change-alert-setting">
      <button type="button" role="switch" aria-checked={enabled === true} disabled={enabled == null || busy}
        onClick={toggle} className="rounded-lg border border-current/30 px-2.5 py-1.5 font-semibold disabled:opacity-50">
        {enabled == null ? m.loading : enabled ? m.on : m.get}
      </button>
      <span className="ml-2 opacity-70">{m.about}</span>
      {error ? <span role="alert" className="ml-2 text-red-400">{m[error]}</span> : null}
    </div>
  )
}
