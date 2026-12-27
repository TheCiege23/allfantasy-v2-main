"use client"

import { getIntlLocale } from "@/lib/i18n/constants"
import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"

import { useMessages } from "@/components/i18n/useMessages"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { addPasskey, canUsePasskeys, deviceUnlockName } from "@/lib/auth/passkey-client"
import { passkeyCopy, passkeyError } from "@/lib/auth/passkeyMessages"
import { UnlockIcon } from "@/components/auth/PasskeySignInButton"
import { passkeyMessages } from "./accountScreensMessages"
import { useConfirm } from "./ConfirmDialog"

type SavedPasskey = { id: string; label: string | null; createdAt: string; lastUsedAt: string | null }

function day(iso: string | null, language: string): string {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString(getIntlLocale(language), { month: "short", day: "numeric", year: "numeric" })
}

/**
 * Settings → Security: "Sign in with Face ID". Lists the devices set up for this account and adds
 * this one. Shown in the iOS app too, so a passkey made on the website can be removed there, but
 * the add button only appears on a device that can make one (lib/auth/passkey-client).
 */
export default function PasskeysCard() {
  const m = useMessages(passkeyMessages)
  const { language } = useLanguage()
  const [askConfirm, confirmDialog] = useConfirm()
  /** `null` while loading. A failed load is `loadFailed`, never an empty list: see `load`. */
  const [passkeys, setPasskeys] = useState<SavedPasskey[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [canAdd, setCanAdd] = useState(false)
  const [unlock, setUnlock] = useState("Face ID")
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  /*
   * A failure used to become `[]`, so a member with three passkeys was told to "turn this on". On a
   * security screen that reads as "somebody removed them".
   */
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/user/passkeys", { cache: "no-store" })
      const data = (await res.json().catch(() => ({}))) as { passkeys?: SavedPasskey[] }
      if (!res.ok || !Array.isArray(data.passkeys)) throw new Error("PASSKEYS_UNREADABLE")
      setPasskeys(data.passkeys)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
    setUnlock(deviceUnlockName())
    void canUsePasskeys().then(setCanAdd)
  }, [load])

  // The sign-in page's own name for this device's unlock ("your fingerprint", "tu huella digital")…
  const signInMethod = passkeyCopy(language, unlock).method
  // …and without its "your" / "tu" where this card is the one speaking.
  const method = signInMethod.replace(/^(your|tu) /, "")

  async function add() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    const result = await addPasskey()
    if (result.ok) {
      setMessage({ kind: "ok", text: m.done(signInMethod) })
      await load()
    } else if (!result.cancelled) {
      setMessage({ kind: "error", text: passkeyError(language, result.error, "setup") })
    }
    setBusy(false)
  }

  async function remove(passkey: SavedPasskey) {
    if (removing) return
    const name = passkey.label || m.fallbackName
    const ok = await askConfirm({
      title: m.removeTitle(name),
      body: m.removeBody(name),
      confirmLabel: m.remove,
      cancelLabel: m.cancel,
    })
    if (!ok) return
    setRemoving(passkey.id)
    setMessage(null)
    try {
      const res = await fetch(`/api/user/passkeys/${encodeURIComponent(passkey.id)}`, { method: "DELETE" })
      if (!res.ok && res.status !== 404) throw new Error()
      await load()
    } catch {
      setMessage({ kind: "error", text: m.removeFailed })
    } finally {
      setRemoving(null)
    }
  }

  const list = passkeys ?? []

  return (
    <section className="nsx-panel nsx-stack" data-testid="settings-passkeys">
      <div className="nsx-panel-head">
        <span className="nsx-row-icon" aria-hidden="true">
          <UnlockIcon name={unlock} size={18} />
        </span>
        <div className="nsx-panel-copy">
          <p className="nsx-row-title">
            {m.title(method)}
            {list.length > 0 ? <span className="nsx-pill" data-tone="ok">{m.on}</span> : null}
          </p>
          <p className="nsx-row-sub">{m.desc}</p>
        </div>
      </div>

      {loadFailed ? (
        <div role="alert" className="nsx-actions" data-testid="settings-passkeys-error">
          <p className="nsx-msg" data-tone="error">{m.loadFailed}</p>
          <button type="button" className="ns-btn-ghost nsx-btn-sm" onClick={() => void load()}>{m.retry}</button>
        </div>
      ) : passkeys === null ? (
        <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--ns-muted)" }} aria-hidden="true" />
      ) : list.length > 0 ? (
        <ul className="nsx-rows" data-testid="settings-passkeys-list">
          {list.map((p) => (
            <li key={p.id} className="nsx-row">
              <div className="nsx-row-copy">
                <p className="nsx-row-title">{p.label || m.fallbackName}</p>
                <p className="nsx-row-sub">
                  {p.lastUsedAt ? m.lastUsed(day(p.lastUsedAt, language)) : m.added(day(p.createdAt, language))}
                </p>
              </div>
              <div className="nsx-row-action">
                <button
                  type="button"
                  onClick={() => void remove(p)}
                  disabled={removing !== null}
                  className="ns-btn-ghost nsx-btn-sm"
                  data-testid="settings-passkey-remove"
                >
                  {removing === p.id ? m.removing : m.remove}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {canAdd ? (
        <div className="nsx-actions">
          <button
            type="button"
            onClick={() => void add()}
            disabled={busy}
            className="ns-btn-ghost"
            data-testid="settings-passkey-add"
          >
            {busy ? m.settingUp : list.length > 0 ? m.addThisDevice : m.turnOn(method)}
          </button>
        </div>
      ) : list.length === 0 && passkeys !== null && !loadFailed ? (
        <p className="nsx-hint">{m.notHere}</p>
      ) : null}

      {message ? (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className="nsx-msg"
          data-tone={message.kind === "error" ? "error" : "ok"}
        >
          {message.text}
        </p>
      ) : null}
      {confirmDialog}
    </section>
  )
}
