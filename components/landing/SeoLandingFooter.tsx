'use client'

import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'
import LanguageToggle from '@/components/i18n/LanguageToggle'
import { loginUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { messagesFor } from '@/lib/i18n/messages'
import { landingFooterMessages } from '@/lib/seo-landing/landingFooterCopy'

/** Headings and labels are keys of `landingFooterMessages`. */
type FooterText = keyof typeof landingFooterMessages.en

const FOOTER_SECTIONS: Array<{ heading: FooterText; links: Array<{ href: string; label: FooterText }> }> = [
  {
    heading: 'product',
    links: [
      { href: '/commissioners', label: 'commissioners' },
      { href: '/dashboard', label: 'dashboard' },
      { href: '/discover/leagues', label: 'leagues' },
      { href: '/war-room', label: 'legacy' },
      { href: '/ai/tools', label: 'chimmyHub' },
      { href: '/core/rankings', label: 'rankings' },
      { href: '/find-league', label: 'findLeague' },
    ],
  },
  {
    heading: 'sports',
    links: [
      // /sports/* is the one sport lander; the bare /fantasy-* paths 308 to it
      // (next.config.js), so linking there would make every footer link a redirect.
      { href: '/sports/fantasy-football', label: 'football' },
      // /fantasy-football/dynasty was never a route — this 404'd on five
      // indexable landers. The live dynasty lander is the legacy-dynasty tool.
      { href: '/tools/legacy-dynasty', label: 'dynastyFootball' },
      { href: '/sports/fantasy-basketball', label: 'basketball' },
      { href: '/sports/fantasy-baseball', label: 'baseball' },
      { href: '/sports/fantasy-hockey', label: 'hockey' },
      { href: '/brackets', label: 'worldCup' },
    ],
  },
  {
    // Internal links to the format landers (lib/seo-landing/league-type-pages.ts). This footer
    // sits on every SEO lander, so it is how a crawler finds them besides the sitemap.
    heading: 'leagueTypes',
    links: [
      { href: '/league-types/best-ball', label: 'bestBall' },
      { href: '/league-types/guillotine', label: 'guillotine' },
      { href: '/league-types/survivor', label: 'survivor' },
      { href: '/league-types/dynasty', label: 'dynasty' },
      { href: '/league-types/devy', label: 'devy' },
      { href: '/league-types', label: 'allLeagueTypes' },
      { href: '/league-types/faq', label: 'leagueTypesFaq' },
    ],
  },
  {
    heading: 'company',
    links: [
      { href: '/mission', label: 'mission' },
      // The blog's only internal links used to be /blog itself and the sitemap.
      { href: '/blog', label: 'blog' },
      { href: '/no-gambling-policy', label: 'noGambling' },
      { href: '/ai-transparency', label: 'aiTransparency' },
      { href: '/privacy', label: 'privacy' },
      { href: '/contact', label: 'contact' },
    ],
  },
]

export default function SeoLandingFooter() {
  const { t, language } = useLanguage()
  const m = messagesFor(landingFooterMessages, language)
  // "Sign in" is for signed-out readers only; a signed-in one has Dashboard under Product.
  // Same test as app/page.tsx's `signedIn` (a real user id), and read defensively as
  // PostHogUserIdentifier does — a footer must never crash a page over the session.
  const userId = (useSession()?.data?.user as { id?: string } | undefined)?.id
  const signedIn = typeof userId === 'string' && userId.trim() !== ''

  return (
    <footer
      className="border-t"
      style={{ borderColor: 'var(--border)', color: 'var(--muted2)' }}
    >
      {/* 4-column link grid (2 x 2 on a phone) */}
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-4">
          {FOOTER_SECTIONS.map((section) => (
            <div key={section.heading}>
              <h3
                className="mb-3 text-[11px] font-bold uppercase tracking-widest"
                style={{ color: 'var(--muted)' }}
              >
                {m[section.heading]}
              </h3>
              <ul className="space-y-2">
                {section.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm transition-colors hover:opacity-100"
                      style={{ color: 'var(--muted2)', opacity: 0.85 }}
                    >
                      {m[link.label]}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {/* Trust line + mission */}
      <div
        className="border-t px-4 py-6 sm:px-6 lg:px-8"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="mx-auto max-w-6xl space-y-3">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--muted2)', opacity: 0.75 }}>
            {m.trust}
          </p>
          <p className="text-xs leading-relaxed italic" style={{ color: 'var(--muted2)', opacity: 0.6 }}>
            {m.pledge}
          </p>
        </div>
      </div>

      {/* Bottom bar */}
      <div
        className="border-t px-4 py-4 sm:px-6 lg:px-8"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/"
            className="flex items-center gap-3 opacity-80 transition-opacity hover:opacity-100"
            aria-label={m.homeAria}
          >
            <img
              src="/brand/allfantasy-wordmark-transparent.png"
              alt={m.logoAlt}
              className="nav-wordmark footer-logo h-[24px] w-auto object-contain"
            />
            <span className="text-xs">© {new Date().getFullYear()} AllFantasy.ai. {m.rights}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Link href="/privacy" className="text-xs transition-colors hover:opacity-100" style={{ color: 'var(--muted)' }}>
              {t('landing.footer.privacy')}
            </Link>
            <Link href="/terms" className="text-xs transition-colors hover:opacity-100" style={{ color: 'var(--muted)' }}>
              {t('landing.footer.terms')}
            </Link>
            <Link href="/data-deletion" className="text-xs transition-colors hover:opacity-100" style={{ color: 'var(--muted)' }}>
              {t('landing.footer.dataDeletion')}
            </Link>
            <Link href="/privacy/choices" className="text-xs transition-colors hover:opacity-100" style={{ color: 'var(--muted)' }}>
              {t('landing.footer.privacyChoices')}
            </Link>
            {signedIn ? null : (
              <Link href={loginUrlWithIntent('/dashboard')} className="text-xs transition-colors hover:opacity-100" style={{ color: 'var(--muted)' }}>
                {t('common.signIn')}
              </Link>
            )}
            <LanguageToggle />
          </div>
        </div>
      </div>
    </footer>
  )
}
