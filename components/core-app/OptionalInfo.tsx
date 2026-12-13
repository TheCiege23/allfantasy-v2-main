'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import './af-optional-info.css'

export function RememberDismissal({ checked, change }: { checked: boolean; change: (next: boolean) => void }) {
  const { language } = useOptionalLanguage()
  return (
    <label className="af-remember-dismiss">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {language === 'es' ? 'No volver a mostrar' : 'Don’t show again'}
    </label>
  )
}

/** Only for optional content. Never wrap account, access or data-quality warnings. */
export function OptionalInfo({ storageKey, children, fallback = null }: {
  storageKey: string
  children: ReactNode
  fallback?: ReactNode
}) {
  const { language } = useOptionalLanguage()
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
          {language === 'es' ? 'Cerrar' : 'Close'} <span aria-hidden>×</span>
        </button>
      </div>
    </div>
  )
}
