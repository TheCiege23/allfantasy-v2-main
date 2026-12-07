'use client'

import Link from 'next/link'
import { LeagueInviteDraftDetails } from '@/components/invite/LeagueInviteCard'
import type { InviteLeagueCard } from '@/lib/league-join/inviteLeagueCard'
import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { signIn } from 'next-auth/react'
import { isSocialProviderEnabled, type SocialProvider } from '@/lib/auth/SocialProviderResolver'

/**
 * What a signed-out leaguemate sees on a league invite (`/join/[token]`): who invited them, the
 * league, how many teams are open, and one tap to join (docs/simplify/PLAN.md, Phase 1).
 *
 * It used to be two equal buttons — "Sign In to Join" and "Create Account & Join" — that both sent
 * the visitor to the generic auth page, where the league they were invited to was no longer named.
 *
 * ⚠ GOOGLE / APPLE BEHAVE EXACTLY AS ON /signup (AuthV4's lead grid): the same next-auth `signIn`,
 * the same 18+ / not-in-WA line beside them, and HIDDEN INSIDE THE iOS APP (data-hide-in-ios-app —
 * App Store 4.8, and Google refuses OAuth in an embedded WebView). In the app the email link is the
 * way in, and /signup there shows the native buttons.
 *
 * ⚠ A LEAGUEMATE'S `?ref=` CODE IS RECORDED ON ARRIVAL — the same POST AuthV4 makes — because that
 * cookie is what credits a Google or Apple sign-up to the friend who sent the link
 * (lib/referral/proWeek.ts). The email link carries it too.
 */
const JOIN_PROVIDERS: { id: SocialProvider; label: string }[] = [
  { id: 'google', label: 'Google' },
  { id: 'apple', label: 'Apple' },
]

/**
 * The legal links under the join buttons sit in a 12px sentence, so they are 16px tall: too small
 * for a finger (measured on every touch screen, 2026-12-04). A coarse pointer makes each one a
 * 44px box with the text centred; a mouse sees the sentence exactly as before.
 */
const LEGAL_LINK = 'underline [@media(pointer:coarse)]:inline-flex [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:items-center'

function refFromUrl(): string | null {
  if (typeof window === 'undefined') return null
  const ref = new URLSearchParams(window.location.search).get('ref')?.trim() ?? ''
  return /^[A-Za-z0-9]{4,16}$/.test(ref) ? ref : null
}

export function InviteJoinWelcome({
  leagueName,
  sportLabel,
  teamCount,
  openTeams,
  inviterName,
  callbackUrl,
  showTitle = true,
  draft,
}: {
  leagueName: string
  sportLabel: string
  teamCount: number
  openTeams: number
  inviterName: string | null
  callbackUrl: string
  /** False where the page already names the league in its own hero (a Zombie league). */
  showTitle?: boolean
  draft?: InviteLeagueCard['draft'] | null
}) {
  const es = useOptionalLanguage().language === 'es'
  const [pending, setPending] = useState<SocialProvider | null>(null)
  const [ref, setRef] = useState<string | null>(null)

  useEffect(() => {
    const code = refFromUrl()
    setRef(code)
    if (!code) return
    void fetch('/api/referral/track-click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: code }),
      credentials: 'same-origin',
    }).catch(() => undefined)
  }, [])

  const qs = new URLSearchParams({ callbackUrl })
  if (ref) qs.set('ref', ref)
  const signupHref = `/signup?${qs.toString()}`
  const loginHref = `/login?${qs.toString()}`
  const providers = JOIN_PROVIDERS.filter((p) => isSocialProviderEnabled(p.id))
  /*
   * With no Google or Apple button on screen, email IS the way in — so it is the filled button, not a
   * text link saying "instead" of buttons nobody can see. That is every visit when no provider is
   * switched on, and every visit inside the iOS app, where the provider rows are hidden. The app case is
   * CSS (`data-only-in-ios-app` / `data-hide-in-ios-app`, globals.css): the flag is on <html> before
   * first paint, so neither version flashes.
   */
  const noProviders = providers.length === 0

  return (
    <div className="mx-auto max-w-md text-left" data-testid="invite-join-welcome">
      <p className="flex items-center gap-3 text-sm text-slate-300">
        <span
          aria-hidden
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-cyan-400/15 text-sm font-black text-cyan-100"
        >
          {(inviterName ?? leagueName).trim().charAt(0).toUpperCase() || 'A'}
        </span>
        <span data-testid="invite-inviter">
          {inviterName ? (
            <>
              <strong className="text-white">{inviterName}</strong>{es ? ' te invitó a unirte' : ' invited you to join'}
            </>
          ) : (
            es ? 'Te invitaron a unirte' : 'You’re invited to join'
          )}
        </span>
      </p>

      {showTitle ? <h1 className="mt-4 text-3xl font-black text-white sm:text-4xl">{leagueName}</h1> : null}

      <ul className="mt-3 flex flex-wrap gap-2 text-xs font-bold text-slate-300">
        <li className="rounded-full border border-white/15 px-3 py-1">{sportLabel}</li>
        <li className="rounded-full border border-white/15 px-3 py-1">{teamCount} {es ? 'equipos' : 'teams'}</li>
      </ul>

      {draft ? (
        <div className="mt-4 rounded-2xl border border-white/10 px-4 py-3 text-sm">
          <LeagueInviteDraftDetails draft={draft} />
        </div>
      ) : null}

      {openTeams > 0 ? (
        <p
          className="mt-5 rounded-2xl border border-dashed border-cyan-400/50 bg-cyan-400/10 px-4 py-3 text-sm text-slate-200"
          data-testid="invite-open-teams"
        >
          <strong className="text-white">
            {es ? (openTeams === 1 ? 'Hay un equipo disponible.' : `Hay ${openTeams} equipos disponibles.`)
              : (openTeams === 1 ? '1 team is open.' : `${openTeams} teams are open.`)}
          </strong>{' '}{es ? 'Únete y elige el tuyo.' : 'Join to claim yours.'}
        </p>
      ) : null}

      <div className="mt-6 flex flex-col gap-3" data-hide-in-ios-app>
        {providers.map((p, i) => (
          <button
            key={p.id}
            type="button"
            data-provider={p.id}
            disabled={pending !== null}
            onClick={async () => {
              setPending(p.id)
              try {
                await signIn(p.id, { callbackUrl })
              } finally {
                setPending(null)
              }
            }}
            className={
              i === 0
                ? 'inline-flex min-h-[48px] items-center justify-center rounded-2xl bg-cyan-300 px-5 text-sm font-bold text-slate-950 transition hover:bg-cyan-200 active:bg-cyan-400 disabled:opacity-60'
                : 'inline-flex min-h-[48px] items-center justify-center rounded-2xl border border-white/15 bg-white/5 px-5 text-sm font-bold text-white transition hover:border-white/30 active:bg-white/10 disabled:opacity-60'
            }
          >
            {pending === p.id ? (es ? 'Abriendo…' : 'Opening…') : (es ? `Únete con ${p.label}` : `Join with ${p.label}`)}
          </button>
        ))}
        {providers.length > 0 ? (
          <p className="text-xs leading-5 text-slate-400">
            {es ? 'Fantasy de temporada para mayores de 18 años. Sin apuestas ni fantasy diario. No disponible en WA.'
              : 'Season-long fantasy for adults 18+ — no gambling or daily fantasy. Not available in WA.'}{' '}
            <Link href="/disclaimer?from=signup" className={LEGAL_LINK}>
              {es ? 'Aviso estatal' : 'State notice'}
            </Link>{' '}
            ·{' '}
            <Link href="/terms" className={LEGAL_LINK}>
              {es ? 'Términos' : 'Terms'}
            </Link>{' '}
            ·{' '}
            <Link href="/privacy" className={LEGAL_LINK}>
              {es ? 'Privacidad' : 'Privacy'}
            </Link>
          </p>
        ) : null}
      </div>

      <Link
        href={signupHref}
        data-testid="invite-email-primary"
        data-only-in-ios-app={noProviders ? undefined : ''}
        className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-cyan-300 px-5 text-sm font-bold text-slate-950 transition hover:bg-cyan-200 active:bg-cyan-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-100 focus-visible:ring-offset-2 focus-visible:ring-offset-[#07101f]"
      >
        {es ? 'Crea una cuenta y únete' : 'Create account & join'}
      </Link>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        {noProviders ? null : (
          <Link
            href={signupHref}
            className="inline-flex min-h-[44px] items-center font-bold text-cyan-200 hover:underline"
            data-testid="invite-use-email"
            data-hide-in-ios-app=""
          >
            {es ? 'Únete con correo' : 'Use email instead'}
          </Link>
        )}
        <Link href={loginHref} className="inline-flex min-h-[44px] items-center text-slate-300 hover:underline" data-testid="invite-sign-in">
          {es ? '¿Ya tienes cuenta? Inicia sesión' : 'Have an account? Sign in'}
        </Link>
      </div>

    </div>
  )
}
