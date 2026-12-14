'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { coreShellMessages } from '@/lib/core-app/messages/coreShell'
import './af-optional-info.css'

export function RememberDismissal({ checked, change }: { checked: boolean; change: (next: boolean) => void }) {
  const labels = useMessages(coreShellMessages)
  return (
    <label className="af-remember-dismiss">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {labels.rememberDismissal}
    </label>
  )
}

/** Only for optional content. Never wrap account, access or data-quality warnings. */
export function OptionalInfo({ storageKey, children, fallback = null }: {
  storageKey: string
  children: ReactNode
  fallback?: ReactNode
}) {
  const labels = useMessages(coreShellMessages)
  const [remember, setRemember] = useState(false)
  const [hiddenKey, setHiddenKey] = useState<string | null>(null)
  useEffect(() => {
    setRemember(false)
    try {
      setHiddenKey(localStorage.getItem(storageKey) === 'hidden' ? storageKey : null)
    } catch { setHiddenKey(null) }
  }, [storageKey])
  if (hiddenKey === storageKey) return <>{fallback}</>
  function close() {
    if (remember) {
      try { localStorage.setItem(storageKey, 'hidden') } catch { /* close for this view */ }
    }
    setHiddenKey(storageKey)
  }
  return (
    <div className="af-optional-info">
      {children}
      <div className="af-info-options">
        <RememberDismissal checked={remember} change={setRemember} />
        <button type="button" onClick={close}>
          {labels.closeInfo} <span aria-hidden>×</span>
        </button>
      </div>
    </div>
  )
}
