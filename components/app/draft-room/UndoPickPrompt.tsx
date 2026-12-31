'use client'

import { useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { draftRoomHeaderMessages } from '@/lib/core-app/messages/draftRoomHeader'

/**
 * "Undo last pick" asks for a reason first: the controls route refuses an undo without one and stores it in the
 * commissioner-only audit log. Every Undo control opens this prompt, so none of them can leave the reason out.
 */
export function UndoPickPrompt({
  onUndo,
  onClose,
}: {
  /** Sends the undo. A result with `ok: false` keeps the prompt open and shows its error. */
  onUndo: (reason: string) => unknown
  onClose: () => void
}) {
  const m = useMessages(draftRoomHeaderMessages)
  const [undoReason, setUndoReason] = useState('')
  const [undoSubmitting, setUndoSubmitting] = useState(false)
  const [undoError, setUndoError] = useState<string | null>(null)

  const submit = async () => {
    const trimmed = undoReason.trim()
    if (!trimmed || undoSubmitting) return
    setUndoSubmitting(true)
    setUndoError(null)
    try {
      const result = (await onUndo(trimmed)) as { ok?: boolean; error?: string } | undefined
      if (result?.ok === false) {
        setUndoError(result.error || m.undoFailed)
        return
      }
      onClose()
    } catch (err) {
      setUndoError(err instanceof Error ? err.message : m.undoFailed)
    } finally {
      setUndoSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={m.undoTitle}
      data-testid="draft-commissioner-undo-prompt"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !undoSubmitting) onClose()
      }}
    >
      <div className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-white/12 bg-[#070f21] p-5 shadow-2xl">
        <h3 className="mb-1 text-base font-semibold text-white">{m.undoTitle}</h3>
        <p className="mb-3 text-xs text-white/60">{m.undoWhat}</p>
        <label className="block text-xs font-medium text-white/70" htmlFor="draft-commissioner-undo-reason">
          {m.undoReason}
        </label>
        <textarea
          id="draft-commissioner-undo-reason"
          data-testid="draft-commissioner-undo-reason"
          autoFocus
          value={undoReason}
          onChange={(e) => setUndoReason(e.target.value.slice(0, 500))}
          maxLength={500}
          rows={3}
          placeholder={m.undoPlaceholder}
          className="mt-1 w-full rounded-md border border-white/15 bg-black/30 p-2 text-base text-white placeholder:text-white/45 sm:text-sm"
        />
        <div className="mt-1 flex items-center justify-between gap-3 text-[11px] text-white/60">
          <span>{undoReason.length}/500</span>
          {undoError ? <span className="text-rose-300" role="alert">{undoError}</span> : null}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={undoSubmitting}
            data-testid="draft-commissioner-undo-cancel"
            className="min-h-[44px] rounded-lg border border-white/15 px-4 text-sm text-white/80 hover:bg-white/10"
          >
            {m.undoCancel}
          </button>
          <button
            type="button"
            disabled={undoSubmitting || undoReason.trim().length === 0}
            data-testid="draft-commissioner-undo-confirm"
            onClick={() => void submit()}
            className="min-h-[44px] rounded-lg bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
          >
            {undoSubmitting ? m.undoWorking : m.undoConfirm}
          </button>
        </div>
      </div>
    </div>
  )
}
