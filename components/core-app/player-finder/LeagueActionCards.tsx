'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import type { LeagueAction, LeagueActionCard } from '@/lib/core-app/leagueActions'
import { leagueActionsCopy } from '@/lib/core-app/leagueActionsCopy'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { adviceText } from '@/components/player-page/YourLeagues'
import { useMessages } from '@/components/i18n/useMessages'
import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages } from '@/lib/i18n/player-page-copy'

/**
 * The phone's league list (Guap, 2026-10-08): one card per league you can swipe through, each with
 * the move to make there as ONE tap — Start / Bench / Trade / Add, straight to the platform screen
 * (lib/core-app/leagueActions.ts) — and "⋯" for the rest in a bottom sheet. On a phone it replaces
 * the "Every platform, every league" table, whose six columns squeezed into two.
 *
 * The cards show the same leagues as the table (the screen passes the folded rows), so folding the
 * other managers' leagues behind one toggle holds on both.
 *
 * IN YOUR OWN LEAGUES A FILLED BUTTON IS ADVICE (2026-12-30). It is drawn only for a change we recommend, with the
 * reason in one line above it. When the lineup is already right the line says so and the button is an outline.
 *
 * ⚠ The sheet is a plain `role="dialog"` with its own Escape and backdrop handling, not `<dialog>`:
 * it has to behave the same in every in-app webview, and a CLOSED one leaves nothing in the DOM.
 */

const lastName = (name: string) => name.trim().split(/\s+/).slice(-1)[0] || name

export function ActionButton({ a, last, className }: { a: LeagueAction; last: string; className: string }) {
  const { language } = useOptionalLanguage()
  const label = leagueActionsCopy(language).actionLabel(a, a.who ? lastName(a.who) : last)
  return a.external ? (
    <a href={a.href} className={className} target="_blank" rel="noopener noreferrer" data-kind={a.kind}>
      {label}
    </a>
  ) : (
    <Link href={a.href} className={className} data-kind={a.kind}>
      {label}
    </Link>
  )
}

/** What to do in this league, in the words `/players/<name>` uses. Null when there is nothing to add. */
export function sayText(card: LeagueActionCard, isTeam: boolean, language: string): string | null {
  // Best ball prints its own line where the button would be.
  if (!card.say || card.bestBall) return null
  const m = messagesFor(playerPageMessages, language)
  const text = card.say.kind === 'ruledOut' || card.say.kind === 'doubtful' ? leagueActionsCopy(language)[card.say.kind] : adviceText(card.say, isTeam, m)
  return card.doubt ? `${text} ${m.adviceDoubt(card.doubt)}` : text
}

/** The advice as a line of its own. The laptop table prints it under the league's name. */
export function Say({ card, isTeam, className = 'af-pf-lcard-say' }: { card: LeagueActionCard; isTeam: boolean; className?: string }) {
  const { language } = useOptionalLanguage()
  const text = sayText(card, isTeam, language)
  return text ? <p className={className}>{text}</p> : null
}

function ActionSheet({ card, last, isTeam, onClose }: { card: LeagueActionCard; last: string; isTeam: boolean; onClose: () => void }) {
  const { language } = useOptionalLanguage()
  const t = leagueActionsCopy(language)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const titleId = `af-pf-sheet-${card.leagueId}`
  const actions = [...(card.primary ? [card.primary] : []), ...card.more]
  return (
    <div className="af-pf-sheet-wrap">
      <button type="button" className="af-pf-sheet-backdrop" aria-label={t.close} tabIndex={-1} onClick={onClose} />
      <div className="af-pf-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <span className="af-pf-sheet-grip" aria-hidden />
        <header className="af-pf-sheet-head">
          <h3 className="af-pf-sheet-title" id={titleId}>
            {t.sheetTitle(last, card.leagueName)}
          </h3>
          <button ref={closeRef} type="button" className="af-pf-sheet-close" onClick={onClose}>
            {t.close}
          </button>
        </header>
        <p className="af-pf-sheet-state">
          {t.state(card.state, card.owner)}
          {card.bestBall ? ` · ${t.bestBall}` : ''}
        </p>
        <Say card={card} isTeam={isTeam} />
        <ul className="af-pf-sheet-list">
          {actions.map((a, i) => (
            <li key={`${a.kind}-${i}`}>
              <ActionButton a={a} last={last} className={`af-pf-sheet-action${i === 0 && card.primary && card.filled ? ' af-pf-sheet-action--primary' : ''}`} />
            </li>
          ))}
        </ul>
        <p className="af-pf-sheet-note">{t.readOnly}</p>
      </div>
    </div>
  )
}

export function LeagueActionCards({
  cards,
  playerName,
  isTeam = false,
  proj,
  value,
  footer,
}: {
  cards: LeagueActionCard[]
  playerName: string
  /** A football team's defense: "them", not "him". */
  isTeam?: boolean
  /** This league's projection for him, preformatted ("14.2"), when the screen has one. */
  proj?: Record<string, string | null>
  /** What he is worth in this league, for the card's line. */
  value?: (leagueId: string) => ReactNode
  /** Under the cards: the "show the other managers' leagues" toggle and the not-checked note. */
  footer?: ReactNode
}) {
  const { language } = useOptionalLanguage()
  const page = useMessages(playerPageMessages)
  const [openId, setOpenId] = useState<string | null>(null)
  if (cards.length === 0) return null
  const t = leagueActionsCopy(language)
  const last = lastName(playerName)
  const open = openId ? (cards.find((c) => c.leagueId === openId) ?? null) : null

  return (
    <section className="af-pf-cards af-pf-m-only" aria-label={t.cardsLabel}>
      <header className="af-pf-cards-head">
        <h3 className="af-label">{t.cardsLabel}</h3>
        {cards.length > 1 ? <span className="af-pf-cards-hint">{t.cardsHint}</span> : null}
      </header>
      <ul className="af-pf-cards-list">
        {cards.map((c) => (
          <li key={c.leagueId} className="af-pf-lcard" data-state={c.state}>
            <div className="af-pf-lcard-top">
              <span className="af-pf-lcard-name">{c.leagueName}</span>
              <button type="button" className="af-pf-lcard-more" aria-label={t.moreFor(c.leagueName)} aria-haspopup="dialog" onClick={() => setOpenId(c.leagueId)}>
                ⋯
              </button>
            </div>
            <span className="af-pf-lcard-meta af-num">
              <span className="af-chip af-pf-lcard-state" data-state={c.state}>
                {t.state(c.state, c.owner)}
              </span>
              {/* One item, so a long owner's name moves the whole line down and never starts it with the dot. */}
              <span>
                {platformLabel(c.platform)}
                {c.idle ? ` · ${page.noGameHere(c.idle)}` : proj?.[c.leagueId] ? ` · ${proj[c.leagueId]} pts` : ''}
                {value?.(c.leagueId)}
              </span>
            </span>
            <Say card={c} isTeam={isTeam} />
            {c.primary ? (
              <ActionButton a={c.primary} last={last} className={`af-btn af-pf-lcard-go${c.filled ? '' : ' af-btn--ghost'}`} />
            ) : c.say && !c.bestBall ? null : (
              <span className="af-pf-lcard-none">{c.bestBall ? t.bestBall : t.nothingHere}</span>
            )}
          </li>
        ))}
      </ul>
      {footer}
      {open ? <ActionSheet card={open} last={last} isTeam={isTeam} onClose={() => setOpenId(null)} /> : null}
    </section>
  )
}

