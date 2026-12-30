'use client'

import type { ReactNode } from 'react'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { ScopeResetLink } from '@/components/core-app/ScopeSwitcher'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { homePanelsMessages } from '@/lib/core-app/messages/homePanels'
import { scopeLabelText } from '@/lib/core-app/shellCopy'
import './af-home-today.css'

/**
 * HomeCards' own words, in the reader's language (2026-10-04): the filtered home's note, the panel for
 * a filter that matches nothing, and the "could not read your leagues" panel. HomeCards is a SERVER
 * component and the language is client state, so it decides which panel to show and these say it. The
 * scope label ("NFL leagues") goes through shellCopy's `scopeLabelText`, as it does in the switcher.
 */

/** The home while today's lineups are read: how many leagues, and the shape of what is coming. */
export function HomeLoading({ count, scoped, stale, paused }: {
  count: number
  scoped: boolean
  stale: boolean
  paused: boolean
}) {
  const m = useMessages(homePanelsMessages)
  return (
    <div className="af-td af-home-loading" role="status" aria-atomic="true">
      {!scoped && count > 0 && <p className="af-td-kicker">{m.homeCount(count)}</p>}
      <p className="af-td-big">{count > 0 ? m.checking : m.loading}</p>
      {count > 0 && (stale || paused) && (
        <p className="af-td-note">{stale && m.delayed}{stale && paused && ' '}{paused && m.paused}</p>
      )}
      <div className="af-td-wait" aria-hidden="true"><i /><i /><i /></div>
    </div>
  )
}

/** A filtered home says so above everything, with the way back to every league. */
export function HomeScopeNote({ label, count, total }: { label: string; count: number; total: number }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(homePanelsMessages)
  /* scopeLabelText returns the label unchanged outside Spanish, so this is the English as it was. */
  return (
    <p className="af-home-scope" role="status">
      <span>
        {m.showing}
        <b>{scopeLabelText(label, language)}</b>
        {m.scopeCount(count, total)}
      </span>
      <ScopeResetLink>{m.showAllLeagues}</ScopeResetLink>
    </p>
  )
}

/**
 * A scope that matches nothing — a sport or platform you no longer play, favorites on a new device.
 * Said plainly, rather than rendering a home of cards that each claim "nothing here" about leagues
 * that were simply filtered out.
 */
export function HomeScopeEmpty({ label, scopeKey }: { label: string; scopeKey: string }) {
  const { language } = useOptionalLanguage()
  const m = useMessages(homePanelsMessages)
  return (
    <div className="af-frame af-home-scope-empty">
      <h2>{m.noLeaguesInView}</h2>
      <p>
        {m.noneMatch(scopeLabelText(label, language))}
        {scopeKey === 'fav' ? m.favHint : ''}.{' '}
        <ScopeResetLink>{m.showAllLeagues}</ScopeResetLink>
      </p>
    </div>
  )
}

/**
 * The panel that used to replace the whole home when the summary read failed — see HomeCards' header.
 * It says the read failed, never that there are no leagues.
 */
export function HomeReadFailure() {
  const m = useMessages(homePanelsMessages)
  return (
    <div className="af-td">
      <header className="af-td-top"><h1>{m.yourLeagues}</h1><p className="af-td-sub">{m.readFailure}</p></header>
      <button type="button" className="af-td-go af-td-retry" onClick={() => window.location.reload()}>{m.tryAgain}</button>
    </div>
  )
}

/*
 * The home's one "More detail" fold (2026-11-20). HomeCards is a server component and the language is
 * client state, so the fold's `note` is said here, from the same catalog as the panels above.
 */
export function HomeMoreDetail({ children }: { children: ReactNode }) {
  const m = useMessages(homePanelsMessages)
  return (
    <MoreDetail note={m.moreNote} testId="home-more">
      {children}
    </MoreDetail>
  )
}

/**
 * The foot of the home: the way to switch sections off (Settings → Home page, 2026-10-24). When some
 * are already off it says how many, so a missing card reads as the reader's own choice rather than
 * as something broken — and the same link brings it back.
 */
export function HomeCustomizeLink({ hiddenCount }: { hiddenCount: number }) {
  const m = useMessages(homePanelsMessages)
  const text = hiddenCount > 0 ? m.sectionsHidden(hiddenCount) : m.tooMuch
  return (
    <p className="af-home-customize">
      <a href="/settings?tab=home" data-testid="home-customize-link">
        {text}
      </a>
    </p>
  )
}
