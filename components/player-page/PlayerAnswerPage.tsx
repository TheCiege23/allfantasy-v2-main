import Link from 'next/link'
import type { ReactNode } from 'react'

import { LandingViewBeacon } from '@/components/landing/LandingViewBeacon'
import { BrandShield } from '@/components/brand/BrandShield'
import { ModeToggle } from '@/components/theme/ModeToggle'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { messagesFor } from '@/lib/i18n/messages'
import { playerPageMessages, type PlayerPageMessages } from '@/lib/i18n/player-page-copy'
import { playerQuestion, standingLabel } from '@/lib/player-page/answer'
import type { PlayerPageData, PlayerPageTeammate } from '@/lib/player-page/loadPlayerPage'
import { positionWords } from '@/lib/player-page/positions'
import { shortReason } from '@/lib/player-page/reason'
import { seasonInProgress, seasonName } from '@/lib/player-page/seasonLine'
import { clubNickname } from '@/lib/player-page/teams'

import { PlayerAnswerCard } from './PlayerAnswerCard'
import { PlayerFindBox } from './PlayerFindBox'
import { PlayerPhoto } from './PlayerPhoto'

import '@/components/core-app/af-core.css'
import './af-player-page.css'

/**
 * `/players/<name>`: one question, one answer, then what a visitor does next.
 *
 * Approved mockup, 2026-12-29. The heading is the question people type into a search engine, and the first
 * thing under it answers it. What to do about him comes next: a free account for a visitor, and his place in
 * their own leagues for someone signed in (`leagues`).
 */
export function PlayerAnswerPage({
  page,
  lang,
  signedIn,
  path,
  nowIso,
  leagues,
}: {
  page: PlayerPageData
  lang: 'en' | 'es'
  signedIn: boolean
  /** This page's own address, for the visit record. */
  path: string
  nowIso: string
  leagues: ReactNode
}) {
  const m = messagesFor(playerPageMessages, lang)
  const { facts, season, teammates, detail } = page
  const words = positionWords(facts.sport, facts.position, lang)
  const photo = detail.player.imageUrl
  const inLang = (href: string) => (lang === 'es' ? `${href}?lang=es` : href)
  const nickname = facts.team ? clubNickname(facts.team) : null
  const matesTitle =
    !nickname || teammates.rows.length === 0
      ? null
      : teammates.kind === 'injured'
        ? m.injuredTeammates(nickname)
        : words
          ? m.otherAtPosition(nickname, words.many)
          : null

  return (
    <div className="af-core af-pp" lang={lang}>
      {signedIn ? null : <LandingViewBeacon landingPath={path} event={ACQUISITION.PLAYER_PAGE_VIEWED} entry />}
      <nav className="af-pp-nav" aria-label="AllFantasy">
        <Link href={signedIn ? '/core' : inLang('/')} className="af-pp-brand" aria-label={m.home}>
          <BrandShield height={36} />
          <span>AllFantasy</span>
        </Link>
        <div className="af-pp-tools">
          {/* The floating copy is off on this page (GlobalModeToggle): it covered the answer on a phone. */}
          <span className="af-pp-mode-slot" data-hide-in-ios-app="">
            <ModeToggle className="af-pp-mode" icon />
          </span>
          {signedIn ? null : (
            <Link href="/login" className="af-pp-signin">
              {m.signIn}
            </Link>
          )}
        </div>
      </nav>

      <main>
        <div className="af-pp-wrap">
          <div className="af-pp-main">
            <header>
              {!facts.isTeam && (photo || words || facts.team) ? (
                <div className="af-pp-who">
                  {photo ? <PlayerPhoto src={photo} /> : null}
                  <p>
                    {words ? <span>{words.one.charAt(0).toUpperCase() + words.one.slice(1)}</span> : null}
                    {facts.team ? <span>{facts.team}</span> : null}
                  </p>
                </div>
              ) : null}
              <h1 className="af-pp-h1">{playerQuestion(facts, lang)}</h1>
            </header>

            <PlayerAnswerCard facts={facts} lang={lang} nowIso={nowIso} />

            {signedIn ? (
              leagues
            ) : (
              <div className="af-pp-next">
                <Link href={signupUrlWithIntent('/import')} className="af-btn af-pp-cta" data-testid="player-page-cta">
                  {m.cta}
                </Link>
                <p>{m.ctaNote}</p>
              </div>
            )}
          </div>

          <div className="af-pp-side">
            {matesTitle ? (
              <section className="af-pp-card">
                <h2>{matesTitle}</h2>
                <ul className="af-pp-rows">
                  {teammates.rows.map((mate) => (
                    <TeammateRow key={mate.href} mate={mate} sport={facts.sport} lang={lang} m={m} href={inLang(mate.href)} />
                  ))}
                </ul>
              </section>
            ) : null}

            {season ? (
              <section className="af-pp-card">
                <h2>{season.current && seasonInProgress(facts.sport, new Date(nowIso)) ? m.thisSeason : m.seasonNamed(seasonName(facts.sport, season.season))}</h2>
                <dl className="af-pp-stats">
                  {season.lines.map((line) => (
                    <div key={line.label}>
                      <dt>{m[line.label] as string}</dt>
                      <dd>{line.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null}

            <PlayerFindBox lang={lang} />
          </div>
        </div>
      </main>
    </div>
  )
}

const BAD = new Set(['out', 'ir', 'suspended'])
const WARN = new Set(['questionable', 'doubtful'])

function TeammateRow({ mate, sport, lang, m, href }: { mate: PlayerPageTeammate; sport: string; lang: 'en' | 'es'; m: PlayerPageMessages; href: string }) {
  const { standing } = mate
  const listed = BAD.has(standing.kind) || WARN.has(standing.kind)
  const why = listed ? shortReason(standing.reason)[lang] : null
  return (
    <li>
      <Link href={href} className="af-pp-row" prefetch={false}>
        <span className="af-pp-row-name">{mate.name}</span>
        <span className="af-pp-row-status" data-tone={BAD.has(standing.kind) ? 'bad' : WARN.has(standing.kind) ? 'warn' : undefined}>
          {[standingLabel(standing, sport, m), why].filter(Boolean).join(', ')}
        </span>
      </Link>
    </li>
  )
}
