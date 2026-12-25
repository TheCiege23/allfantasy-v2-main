'use client'

import React, { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, AlertTriangle, CheckCircle2, ListMinus, ListPlus, Loader2, Settings2, X } from 'lucide-react'
import {
  confirmChimmyActionCard,
  type ChimmyActionCard as Card,
  type ChimmyActionConfirmResult,
} from '@/lib/chimmy-chat/actionCards'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { actionCardInLanguage, actionResultText } from '@/lib/chimmy/actions/cardText'
import { chimmyActionMessages } from '@/lib/core-app/messages/chimmyInlineCards'
import { emitDraftQueueChanged } from '@/lib/draft-room/draftQueueChangedEvent'

/**
 * A move Chimmy PREPARED — shown with exactly what will change, where, and every warning — that
 * happens only if the user taps Confirm.
 *
 * 🛑 THE CONFIRM TAP IS THE ONLY WRITE, AND IT SENDS ONLY THE TOKEN. Nothing rendered here is sent
 * back; the server re-derives the move from the signed token. So the button is the consent, and the
 * card is its description.
 *
 * ⚠ A LOST RESPONSE LEAVES THE BUTTON LIVE. When the request itself fails we cannot know whether the
 * move happened; the action id is claimed once server-side, so tapping again is safe and reports the
 * recorded outcome. A definitive answer (done, refused, expired) disables it for good.
 */

type Phase =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'done'; result: ChimmyActionConfirmResult }
  | { kind: 'failed'; result: ChimmyActionConfirmResult; final: boolean }

function who(p: { name: string; position: string | null; team: string | null }): string {
  const bits = [p.position, p.team].filter(Boolean).join(' · ')
  return bits ? `${p.name} (${bits})` : p.name
}

interface ChimmyActionCardProps {
  card: Card
  onDismiss?: (actionId: string) => void
  /** Injected in tests; the real one posts to /api/chimmy/actions/confirm. */
  confirm?: (card: Card) => Promise<ChimmyActionConfirmResult>
  /** Injected in tests. */
  now?: () => number
}

export default function ChimmyActionCard({ card: sent, onDismiss, confirm = (c) => confirmChimmyActionCard(c), now = Date.now }: ChimmyActionCardProps) {
  const m = useMessages(chimmyActionMessages)
  const { language } = useOptionalLanguage()
  /** The card in the reader's language. What Confirm sends is the token on it, which is never touched. */
  const card = actionCardInLanguage(sent, language)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const expiresAt = Date.parse(card.expiresAt)
  const [expired, setExpired] = useState(() => Number.isFinite(expiresAt) && expiresAt <= now())

  useEffect(() => {
    if (!Number.isFinite(expiresAt) || expired) return
    const ms = Math.max(0, expiresAt - now())
    const t = setTimeout(() => setExpired(true), Math.min(ms, 2_147_000_000))
    return () => clearTimeout(t)
  }, [expiresAt, expired, now])

  const settled = phase.kind === 'done' || (phase.kind === 'failed' && phase.final)
  const disabled = phase.kind === 'sending' || settled || expired
  /*
   * A mid-season settings card needs TWO taps (owner's rule, stage 5): the first only arms it and says
   * what a mid-season change means; the second sends. Nothing is sent on the first.
   */
  const needsSecondTap = card.kind === 'settings' && card.settings?.midSeason === true
  const [armed, setArmed] = useState(false)

  async function onConfirm() {
    if (disabled) return
    // A background tab may resume after expiry before its timer has fired.
    if (!Number.isFinite(expiresAt) || expiresAt <= now()) {
      setExpired(true)
      return
    }
    if (needsSecondTap && !armed) {
      setArmed(true)
      return
    }
    setPhase({ kind: 'sending' })
    const result = await confirm(card)
    if (result.ok) {
      setPhase({ kind: 'done', result })
      // An open draft room reloads its queue, or its next drag would save the old list over this one.
      if (card.kind === 'queue') emitDraftQueueChanged(card.league.id)
      return
    }
    /* A server verdict is final; a transport failure (no verdict arrived) is retryable. */
    setPhase({ kind: 'failed', result, final: result.retryable !== true })
  }

  const leagueLine = [card.league.name, card.league.sport, card.week ? m.week(card.week) : null].filter(Boolean).join(' · ')

  return (
    <div
      className="af-draft-dark af-action-card rounded-2xl border border-cyan-400/30 p-4 text-sm"
      data-testid="chimmy-action-card"
      data-action-kind={card.kind}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="af-script">{m.ready}</p>
          <h3 className="af-display-title">{card.title}</h3>
          {leagueLine ? <p className="text-xs text-white/60">{leagueLine}</p> : null}
        </div>
        {onDismiss && !settled ? (
          <button
            type="button"
            onClick={() => onDismiss(card.actionId)}
            className="rounded-full p-1 text-white/50 hover:bg-white/10 hover:text-white/80"
            aria-label={m.dismiss}
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {card.lineup ? (
        <div className="space-y-2" data-testid="chimmy-action-lineup">
          {card.lineup.moveIn.map((p) => (
            <div key={`in-${p.name}`} className="flex items-center gap-2">
              <ArrowUpFromLine className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden />
              <span>
                {m.start} <strong className="af-action-in">{who(p)}</strong>
                {p.slot ? <span className="text-white/60">{m.inSlot(p.slot)}</span> : null}
              </span>
            </div>
          ))}
          {card.lineup.moveOut.map((p) => (
            <div key={`out-${p.name}`} className="flex items-center gap-2">
              <ArrowDownToLine className="h-4 w-4 shrink-0 text-amber-300" aria-hidden />
              <span>
                {m.bench} <strong>{who(p)}</strong>
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {card.trade ? (
        <div className="grid gap-3 sm:grid-cols-2" data-testid="chimmy-action-trade">
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <p className="mb-1 text-xs uppercase tracking-wide text-white/50">{m.youSend}</p>
            {card.trade.youGive.map((p) => (
              <p key={`give-${p.name}`}>{who(p)}</p>
            ))}
          </div>
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <p className="mb-1 flex items-center gap-1 text-xs uppercase tracking-wide text-white/50">
              <ArrowLeftRight className="h-3 w-3" aria-hidden /> {m.youGetFrom(card.trade.partnerTeamName)}
            </p>
            {card.trade.youGet.map((p) => (
              <p key={`get-${p.name}`}>{who(p)}</p>
            ))}
          </div>
          {card.trade.reviewNote ? <p className="text-xs text-white/60 sm:col-span-2">{card.trade.reviewNote}</p> : null}
        </div>
      ) : null}

      {card.automation ? (
        <ul className="space-y-2" data-testid="chimmy-action-automation">
          {card.automation.changes.map((c) => (
            <li key={c} className="flex items-start gap-2">
              <Settings2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden />
              <span>{c}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {card.queue ? (
        <div className="space-y-2" data-testid="chimmy-action-queue">
          {card.queue.add.map((p) => (
            <div key={`add-${p.name}`} className="flex items-center gap-2">
              <ListPlus className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden />
              <span>
                {card.queue!.addAt === 'top' ? m.queueFirst : m.queueAdd} <strong>{who(p)}</strong>
              </span>
            </div>
          ))}
          {card.queue.remove.map((p) => (
            <div key={`rm-${p.name}`} className="flex items-center gap-2">
              <ListMinus className="h-4 w-4 shrink-0 text-amber-300" aria-hidden />
              <span>
                {m.takeOff} <strong>{who(p)}</strong>
              </span>
            </div>
          ))}
          {card.queue.resultingTop.length > 0 ? (
            <p className="text-xs text-white/60">
              {m.queueStart(card.queue.resultingTop.map((n, i) => `${i + 1}. ${n}`).join(' · '))}
            </p>
          ) : null}
        </div>
      ) : null}

      {card.settings ? (
        <ul className="space-y-2" data-testid="chimmy-action-settings">
          {card.settings.changes.map((c) => (
            <li key={c.label} className="flex items-start gap-2">
              <Settings2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden />
              <span>
                <strong>{c.label}</strong>: <span className="text-white/60">{c.from}</span> → <strong>{c.to}</strong>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {card.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1" data-testid="chimmy-action-warnings">
          {card.warnings.map((w) => (
            <li key={w} className="flex items-start gap-2 text-xs text-amber-100/90">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {phase.kind === 'done' ? (
          <p className="flex items-center gap-2 text-emerald-200" role="status">
            <CheckCircle2 className="h-4 w-4" aria-hidden /> {actionResultText(phase.result, language)}
          </p>
        ) : (
          <>
            <button
              type="button"
              onClick={onConfirm}
              disabled={disabled}
              data-testid="chimmy-action-confirm"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {phase.kind === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {needsSecondTap && armed ? m.midSeason : m[card.kind]}
            </button>
            {expired && !settled && phase.kind !== 'sending' ? (
              <span className="text-xs text-white/60">{m.expired}</span>
            ) : needsSecondTap && armed && phase.kind === 'idle' ? (
              <span className="text-xs text-amber-100/90" data-testid="chimmy-action-second-tap">
                {m.tapAgain}
              </span>
            ) : (
              <span className="text-xs text-white/50">{m.nothingYet}</span>
            )}
          </>
        )}
      </div>
      {phase.kind === 'failed' ? (
        <p className="mt-2 text-xs text-rose-200" role="alert">
          {actionResultText(phase.result, language)}
        </p>
      ) : null}
    </div>
  )
}
