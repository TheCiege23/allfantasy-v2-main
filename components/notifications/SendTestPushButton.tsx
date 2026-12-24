'use client'

/**
 * "Send a test" — asks /api/push/test to send one sample trade alert to this account's devices
 * and says plainly what happened. Shown only once alerts are on (the cards decide that).
 *
 * The failure line carries the server's hint, because "it didn't arrive" has several causes that
 * look identical from the phone, and only Apple's answer tells them apart.
 */

import { useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import type { Catalog } from '@/lib/i18n/messages'
import { pushTestMessages } from './pushTestMessages'

type Device = { kind: 'iphone' | 'browser'; ok: boolean; code?: string; hint?: string }
type Result = { tone: 'ok' | 'error'; text: string; code?: string }
type Copy = typeof pushTestMessages extends Catalog<infer M> ? M : never

/**
 * The sentence for one reply from /api/push/test, in the reader's language. The route's refusals are
 * matched by their `error` code; a device's own `hint` (Apple's reason, in the server's words) is
 * passed through as it is — it is diagnostic text, and the code beside it is what support reads.
 */
export function describePushTest(
  m: Copy,
  data: { sent?: number; devices?: Device[]; error?: string },
  status: number,
): Result {
  if (status === 401) return { tone: 'error', text: m.signIn }
  if (status === 429) return { tone: 'error', text: m.rateLimited }
  if (status === 409) return { tone: 'error', text: data.error === 'DEVICE_SWITCHED_OFF' ? m.deviceOff : m.noDevices }
  const devices = data.devices ?? []
  const sent = data.sent ?? 0
  if (sent > 0) {
    const failed = devices.find((d) => !d.ok)
    if (!failed) return { tone: 'ok', text: sent === 1 ? m.sentOne : m.sentMany(sent) }
    const hint = failed.hint ?? m.deliveryFailed
    return { tone: 'ok', text: sent === 1 ? m.sentOneButFailed(hint) : m.sentManyButFailed(sent, hint) }
  }
  const first = devices.find((d) => !d.ok)
  return { tone: 'error', text: first?.hint ?? m.failed, code: first?.code }
}

export function SendTestPushButton() {
  const m = useMessages(pushTestMessages)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  async function send() {
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch('/api/push/test', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      setResult(describePushTest(m, data, res.status))
    } catch {
      setResult({ tone: 'error', text: m.offline })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3" data-testid="send-test-push">
      <button
        type="button"
        disabled={busy}
        onClick={() => void send()}
        className="min-h-[44px] rounded-lg border border-white/15 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
      >
        {busy ? m.sending : m.send}
      </button>
      {result ? (
        <p
          role="status"
          className={`mt-2 text-xs ${result.tone === 'ok' ? 'text-emerald-400' : 'text-red-400'}`}
        >
          {result.text}
          {result.code ? <span className="ml-1 opacity-70">({result.code})</span> : null}
        </p>
      ) : null}
    </div>
  )
}

