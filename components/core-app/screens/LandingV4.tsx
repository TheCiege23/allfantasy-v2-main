import { HeroCrest } from './HeroCrest'
import { HomeTour, HomePlans, EndSession } from './HomeTour'
import { getLandingLivePlatformNames } from './landingConnectPlatforms'
import { signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import Link from 'next/link'
import {
  getLandingCopy, homeMessages, joinList,
  DEFAULT_LANDING_LANG,
  LANDING_LANGS,
  type LandingLang,
} from '@/lib/i18n/landing-copy'
import { getPlanPresentations, getMonthlyPriceRange } from '@/lib/monetization/planPresentation'
import { LandingStoreBadges } from '@/components/core-app/screens/LandingStoreBadges'
import { LandingAlertCard } from '@/components/core-app/screens/LandingAlertCard'
import { LandingPlayerCheck } from '@/components/core-app/screens/LandingPlayerCheck'
import { LandingImportBar } from '@/components/core-app/screens/LandingImportBar'
import { LandingReportExample, LandingReportForm } from '@/components/league-report/LandingReportHero'
import { LaunchBanner } from '@/components/launch/LaunchBanner'
import { HolidaySaleStrip } from '@/components/launch/HolidaySaleStrip'
import { injuryCoverageFor } from '@/lib/injuries/injuryReadPort'
import { sportsNowFirst } from '@/lib/landing/sportsNow'
import type { FoundingOfferView } from '@/lib/monetization/foundingMember'
import { BrandShield } from '@/components/brand/BrandShield'
// af-core.css carries the .af-core token layer (--surface, --line, --accent …).
// AfCoreShell imports it for every screen inside the shell — but this one renders
// standalone at `/`, so without this line every `var(--surface)` and `var(--line)`
// below resolves to nothing: cards paint transparent with a 0px border, and
// --accent falls through to the unrelated #2563eb in app/globals.css. Verified on
// the live page before this fix: --surface, --surface2 and --line all computed to
// the empty string. Must precede af-landing.css so tokens exist before use.
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-landing.css'
import '@/components/core-app/screens/landing-simplify.css'
import './home-tour.css'

/** Every sport `/api/players/search` can return; the guest check lists the ones with an injury source first. */
const GUEST_CHECK_SPORTS = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const

/**
 * Landing page — the "landing, auth & import" handoff.
 *
 * Token values in that handoff are byte-identical to the core-app one, so this
 * reuses the `.af-core` scope rather than duplicating a second copy that would
 * drift. See af-core.css for why the scope exists at all.
 *
 * MOUNTED AT `/` — app/page.tsx renders this component, so it carries the SEO
 * and every acquisition link.
 *
 * The root includes the league tour, commissioner dashboard and catalog in one page.
 *
 * The B2B band and its demo form live in Partners.tsx, served at /core/partners. This page is
 * B2C only.
 */

// Hrefs are language-independent; the descriptions come from the copy module.
const NETWORK_HREFS: Record<string, string> = {
  Gooby: 'https://www.gogooby.com',
  'Cafe Con Chimmy': 'https://www.cafeconchimmy.com',
  'Parent Playbook': 'https://playbookbp.com',
  PetPass: 'https://petpass.chimaura.com',
  SideQuest: 'https://sidequest.chimaura.com',
}

/**
 * Language switch — two plain links, not a client toggle.
 *
 * ⚠ IT HAS TO BE A REAL HREF. A button flipping React state would leave the URL
 * (and therefore the shareable address, the crawlable document and the metadata)
 * on English no matter what the reader picked. These render as `<a>` in the
 * server response, so both languages are reachable and indexable without
 * JavaScript, and `hreflang` on each one tells a crawler what it will get.
 *
 * Styled as a segmented control the same height and radius as the Sign in / Sign up buttons
 * beside it (2026-11-13: it was 11px mono text in a pill half their height, and read as a stray
 * label rather than a control).
 */
function LangSwitch({ lang, label, className }: { lang: LandingLang; label: string; className?: string }) {
  return (
    <div className={className ? `af-lp-lang ${className}` : 'af-lp-lang'} role="group" aria-label={label}>
      {LANDING_LANGS.map((code) => {
        const active = code === lang
        return (
          <Link
            key={code}
            // English is the canonical URL, so it drops the param rather than
            // creating a second address for the same document.
            href={code === DEFAULT_LANDING_LANG ? '/' : `/?lang=${code}`}
            hrefLang={code}
            className="af-lp-lang-opt af-num"
            data-active={active ? 'true' : undefined}
            aria-current={active ? 'true' : undefined}
          >
            {code === 'en' ? 'EN' : 'ES'}
          </Link>
        )
      })}
    </div>
  )
}

/** The brand shield (seasonal by date). Also imported by CommissionersV4. */
export function Shield() {
  return <BrandShield />
}

/**
 * Renders text with every hyphenated word kept on one line. "long-time" in a 34–68px headline
 * broke as "long-" / "time" on a 390px phone (measured on /commissioners, 2026-11-13). The text
 * itself is unchanged — only the wrap — so textContent, tests and crawlers see the same string.
 */
export function NoBreakHyphens({ text }: { text: string }) {
  const parts = text.split(/(\S+-\S+)/)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} className="af-lp-nowrap">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  )
}

export function LandingV4({
  lang = DEFAULT_LANDING_LANG,
  signedIn = false,
  launch = null,
  now = new Date(),
}: {
  lang?: LandingLang
  signedIn?: boolean
  /** Only decides which sports come first. */
  now?: Date
  /**
   * The pre-launch banner's data — app/page.tsx passes it only while the paywall has not started.
   * Null (the default) renders no banner, so this component carries no clock of its own.
   */
  launch?: { startsAt: string; founding: FoundingOfferView | null } | null
} = {}) {
  /*
   * ⚠ THE PRICES ARE READ FROM THE CATALOG HERE, NOT TYPED INTO THE COPY. getLandingCopy
   * REQUIRES the range, so the strings cannot be rendered without the live catalog and the
   * next price change reaches them for free. A plain synchronous read of a committed constant.
   */
  const text = homeMessages[lang]
  const c = getLandingCopy(lang, getMonthlyPriceRange(getPlanPresentations()))

  /*
   * Every "sign up" affordance on this page has a second meaning once the reader
   * already has an account. `/` serves this page to signed-in visitors too, so
   * "Sign up free" pointing at /signup would be asking a customer to register twice.
   *
   * Defined once and used for every primary CTA — nav, hero and pricing band — so
   * they cannot drift into disagreeing about who the reader is.
   */
  const primaryCta = signedIn
    ? { href: '/core', label: c.nav.goToDashboard }
    : { href: '/signup', label: c.nav.getStarted }

  /*
   * The player check's "Get lineup alerts": a stranger signs up tagged `from=alerts` (the signup page
   * matches its headline to it) and lands on the player finder, where their leagues appear.
   */
  /*
   * `callbackUrl`, not `next`: AuthV4 reads only `callbackUrl`, so `next=` sent every new account to /core
   * instead of the player finder this link promises (UX audit, 2026-12-04).
   */
  const alertsSignupHref = '/signup?from=alerts&callbackUrl=%2Fcore%2Fplayers'
  const alertsCta = signedIn
    ? { href: '/core/players', label: c.hero.ctaMember }
    : { href: alertsSignupHref, label: c.hero.ctaPrimary }

  /*
   * Bringing in a league is what the page asks for (owner, 2027-01-02: people arrived and left without
   * signing up). `from` tells the sign-up screen which of the three buttons was pressed, and the screen
   * matches its headline to it.
   */
  const importHref = (from: 'import-hero' | 'import-bar' | 'import-section') =>
    signedIn ? '/import' : `${signupUrlWithIntent('/import')}&from=${from}`

  /*
   * 🛑 A SPORT CHIP IS A PROMISE THAT WE CAN SAY WHETHER HE PLAYS. Only sports an injury feed covers
   * get one (`injuryCoverageFor`): college sports and soccer have no source, so they never appear,
   * and the day a feed lands its chip appears with no copy change.
   */
  const sports = sportsNowFirst(c.hero.sports, now)
  const alertSports = sports.filter((s) => injuryCoverageFor(s.code).covered)

  return (
    /*
     * `lang` on the wrapper, not just on <html>: the root layout is shared with
     * every other route and cannot see this page's searchParams, so without this
     * a screen reader would announce the Spanish page in an English voice.
     *
     * <main>, not <div> (work order 2026-12-12 §3.11): the page had no main landmark. Making the ROOT the
     * landmark, rather than wrapping its children, keeps every `.af-lp > *` gutter rule in af-landing.css
     * matching exactly as before; browsers display <main> as a block, like the <div> it replaces.
     */
    <main className="af-core af-lp af-field" lang={c.htmlLang}>
      {/* ── Nav ─────────────────────────────────────────────────────── */}
      <nav className="af-lp-nav" aria-label={text.nav}>
        <Link href={text.home} className="af-lp-brand" data-testid="landing-brand">
          <Shield />
          <span className="af-lp-wordmark">AllFantasy</span>
        </Link>

        <div className="af-lp-nav-links">
          <a href="#commissioners">{c.nav.forCommissioners}</a>
          <a href="#demo">{c.nav.demo}</a>
          {/* Out of the iOS app: it leads to prices for a purchase the app does not sell (3.1.1). */}
          <a href="#pricing" data-hide-in-ios-app>
            {c.nav.pricing}
          </a>
          {/* Public: anyone can read the community board before signing up. */}
          <Link href="/clubhouse" className="af-lp-nav-clubhouse" data-testid="landing-nav-clubhouse">
            {c.nav.clubhouse}
          </Link>
        </div>

        {/*
          ⚠ SIGN IN AND SIGN UP ARE A PAIR, AND BOTH ARE BUTTONS. Before 2026-11-13 the bar said
          only "Create free account": on desktop "Sign in" was a plain grey text link, and below
          1100px it was folded into the menu, so a returning user on a phone saw no way in.
        */}
        <div className="af-lp-nav-right">
          <LangSwitch lang={lang} label={c.nav.langLabel} />
          {signedIn ? <EndSession text={text} /> : (
            <Link href="/login" className="af-btn af-btn--ghost af-lp-signin" data-testid="landing-nav-sign-in">
              {c.nav.signIn}
            </Link>
          )}
          {/* Outlined for a stranger: the one filled button on the first screen is the import below. */}
          <Link href={primaryCta.href} className={signedIn ? 'af-btn af-lp-cta' : 'af-btn af-btn--ghost af-lp-cta'} data-testid="landing-nav-primary">
            {primaryCta.label}
          </Link>
        </div>

        {/*
          Below 1100px: language, Sign in, Sign up and the menu in one row. `details` keeps the
          menu usable in the server-rendered document and without JavaScript.
        */}
        <div className="af-lp-mobile-actions">
          <LangSwitch lang={lang} label={c.nav.langLabel} className="af-lp-lang--bar" />
          {signedIn ? <EndSession text={text} /> : (
            <Link
              href="/login"
              className="af-btn af-btn--ghost af-lp-mobile-signin"
              data-testid="landing-mobile-sign-in"
            >
              {c.nav.signInShort}
            </Link>
          )}
          <Link
            href={primaryCta.href}
            className={signedIn ? 'af-btn af-lp-mobile-primary' : 'af-btn af-btn--ghost af-lp-mobile-primary'}
            data-testid="landing-mobile-primary"
          >
            {signedIn ? primaryCta.label : c.nav.getStartedShort}
          </Link>
          <details className="af-lp-mobile-menu">
            <summary aria-label={c.nav.menuLabel}>
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden focusable="false">
                <path d="M3 5h14M3 10h14M3 15h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </summary>
            <div className="af-lp-mobile-panel">
              <a href="#commissioners">{c.nav.forCommissioners}</a>
              <a href="#demo">{c.nav.demo}</a>
              <a href="#pricing" data-hide-in-ios-app>
                {c.nav.pricing}
              </a>
              <Link href="/clubhouse">{c.nav.clubhouse}</Link>
              <Link href="/core/partners" className="af-lp-partners">
                {c.nav.partners}
                <span className="af-lp-api-chip af-num">API</span>
              </Link>
              {/* Only shown on the narrowest phones, where the bar drops its own switch. */}
              <LangSwitch lang={lang} label={c.nav.langLabel} className="af-lp-lang--menu" />
            </div>
          </details>
        </div>
      </nav>

      {/*
        ── Hero: one question, one main button, and one player answered before signup ──
        The question is every sport's (2026-12-31). From 2026-12-25 it was "Will your league survive the
        offseason?", whose form reads football leagues only; it is now the section right under this one.
      */}
      <header className="af-lp-hero af-lp-hero--check" id="tonight">
        <HeroCrest text={text} />
        <div className="af-lp-hero-text">
          <span className="aft-kicker">{c.hero.kicker.replace('{games}', joinList(sports.map((s) => s.game), lang))}</span>
          {/*
            THE PERFORMANCE GATE LOOKS FOR THIS TEST ID. A test id rather than the class:
            `af-lp-h1` is a styling hook and renaming it during a redesign is legitimate.
          */}
          <h1 className="af-lp-h1" data-testid="landing-hero-headline">
            {text.headline} <em>{text.tonight}</em>
          </h1>
          <p className="af-lp-sub">{c.hero.sub}</p>
          <div className="af-lp-import">
            <Link
              href={importHref('import-hero')}
              className={signedIn ? 'af-btn af-btn--ghost af-lp-import-btn' : 'af-btn af-lp-import-btn'}
              data-import-cta
              data-testid="landing-hero-import"
            >
              {signedIn ? text.importLeague : c.hero.importCta}
            </Link>
            {signedIn ? null : <p className="af-lp-import-note">{c.hero.importNote}</p>}
          </div>
          <LandingPlayerCheck
            copy={c.hero.check}
            sports={alertSports}
            signupHref={alertsSignupHref}
            signedInHref="/core/players"
            signedIn={signedIn}
            lang={c.htmlLang}
            coveredSports={GUEST_CHECK_SPORTS.filter((s) => injuryCoverageFor(s).covered)}
          />
          <div className="af-lp-hero-cta-line">
            <a href="#league-health" className="af-lp-hero-link" data-testid="landing-hero-commish">
              {c.hero.commishLink} ↓
            </a>
          </div>
        </div>

        {/* What an account adds, shown rather than told: the alert, and the way to get it. */}
        <div className="af-lp-hero-side">
          <LandingAlertCard
            examples={c.hero.examples}
            exampleLabel={c.hero.exampleLabel}
            justNow={c.hero.exampleJustNow}
            statusOut={c.hero.statusOut}
            statusQuestionable={c.hero.statusQuestionable}
          />
          <div className="af-lp-hero-cta-line">
            <Link href={alertsCta.href} className="af-lp-hero-link" data-testid="landing-alerts-primary">
              {alertsCta.label} →
            </Link>
            {signedIn ? null : <span className="af-lp-hero-free">{c.hero.freeNote}</span>}
          </div>
          <LandingStoreBadges page="landing" copy={c.hero.stores} lang={lang} />
        </div>
      </header>

      {/*
        ── Launch banner ──────────────────────────────────────────────
        ⚠ BELOW THE HERO, NOT ABOVE IT — moved 2026-09-29. On a 390px phone it filled the top half
        of the first screen with a pricing note about a product nobody had described yet.
      */}
      {/* Holiday sales only (lib/monetization/holidaySale.ts); renders nothing otherwise. */}
      <div className="af-lp-sale-wrap">
        <HolidaySaleStrip surface="landing" />
      </div>

      {launch ? (
        <LaunchBanner startsAt={launch.startsAt} lang={lang} signedIn={signedIn} founding={launch.founding} />
      ) : null}

      {/* ── For the reader who runs a league: the League Health report, still answered before signup. ── */}
      <section className="af-lp-health" id="league-health" aria-labelledby="af-lp-health-h2">
        <div className="af-lp-hero-text">
          <span className="aft-kicker">{c.commish.label}</span>
          <h2 className="af-lp-commish-h2" id="af-lp-health-h2">
            {text.survive} <em>{text.offseason}</em>
          </h2>
          <p className="af-lp-sub">{text.reportLead}</p>
          <LandingReportForm lang={lang} />
        </div>
        <LandingReportExample lang={lang} />
      </section>

      <HomeTour key={lang} text={text} platforms={getLandingLivePlatformNames()} />
      {/* ── For commissioners ───────────────────────────────────────── */}
      {/*
        Every tool named here is live (see the `commish` note in landing-copy.ts). The founder line is
        the trust point the owner asked for, kept OUT of the hero, which sells one thing.
      */}
      <section
        className="af-lp-commish af-lp-commish--simple"
        id="commissioners"
        data-testid="landing-commish-line"
        aria-labelledby="af-lp-commish-h2"
      >
        <span className="af-lp-commish-label af-num">{text.commishLead}</span>
        <h2 className="af-lp-commish-h2" id="af-lp-commish-h2">
          {text.get} <em>{text.sundays}</em>{text.back}
        </h2>
        <p className="af-lp-commish-body">{c.commish.body}</p>
        <figure className="af-lp-founder">
          <span className="af-lp-founder-mark" aria-hidden>
            AF
          </span>
          <span>
            <blockquote>{c.commish.quote}</blockquote>
            <figcaption>{c.commish.quoteBy}</figcaption>
          </span>
        </figure>
        <div className="af-lp-commish-ctas">
          <Link href={importHref('import-section')} className="af-lp-commish-btn" data-import-cta data-testid="landing-commish-primary">
            {text.importLeague}
          </Link>
        </div>
        <div className="af-lp-command" role="group" aria-labelledby="af-lp-command-title">
          <div className="af-lp-command-bar">
            <h3 id="af-lp-command-title">{c.commish.preview.title}</h3>
            <span>{c.hero.exampleLabel}</span>
          </div>
          <div className="af-lp-command-panels">
            <div className="af-lp-command-panel af-lp-command-health">
              <h4>{c.commish.preview.health}</h4>
              <div className="af-lp-command-meter">
                <svg viewBox="0 0 160 92" aria-hidden="true" focusable="false">
                  <path d="M 16 80 A 64 64 0 0 1 144 80" pathLength={100} />
                  <path d="M 16 80 A 64 64 0 0 1 144 80" pathLength={100} strokeDasharray="94 100" />
                </svg>
                <strong>94%</strong>
              </div>
              <p>{c.commish.preview.leagues}</p>
            </div>
            <div className="af-lp-command-panel">
              <h4>{c.commish.preview.actions}</h4>
              <ul className="af-lp-command-actions">
                {c.commish.items.map((item) => (
                  <li key={item.title}>
                    <h5>{item.title}</h5>
                    <p>{item.body}</p>
                  </li>
                ))}
              </ul>
            </div>
            <div className="af-lp-command-panel af-lp-command-chimmy">
              <h4>Chimmy Intelligence</h4>
              <div className="af-lp-command-message">
                {/* eslint-disable-next-line @next/next/no-img-element -- local mascot art at a fixed size */}
                <img src="/images/chimmy-avatar-108.webp" alt="" width={36} height={36} loading="lazy" />
                <p>{c.commish.preview.message}</p>
              </div>
              <Link href="/demo" className="af-lp-command-demo">
                {c.commish.preview.demo} <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        </div>
        <div className="aft-tools">
          {text.tools.map(([title,body]) => <details key={title}><summary>{title}</summary><p>{body}</p></details>)}
        </div>
      </section>

      <HomePlans text={text} plans={getPlanPresentations().map(p => ({
        name: p.name, month: p.monthly?.amountUsd ?? null, year: p.yearly?.amountUsd ?? null
      }))} />
      {/* ── Questions ───────────────────────────────────────────────── */}
      <section className="af-lp-faq af-lp-faq--simple" id="faq">
        <h2 className="af-lp-h2">{c.faq.h2}</h2>
        {/*
          Collapsed, by the owner's approval of the Phase 1 mockup (one job per screen). The answers
          stay in the server HTML inside <details>, and app/page.tsx still emits every pair as
          FAQPage structured data off this exact array, so crawlers lose nothing.
        */}
        <div className="af-lp-faq-list">
          {c.faq.items.map((f) => (
            <details key={f.q} className="af-lp-faq-item" data-hide-in-ios-app={f.aboutPrice ? '' : undefined}>
              <summary className="af-lp-faq-q">{f.q}</summary>
              <p className="af-lp-faq-a">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ── Footer ──────────────────────────────────────────────────── */}
      <footer className="af-lp-footer">
        <div className="af-lp-footer-top">
          <span className="af-lp-brand">
            <Shield />
            <span className="af-lp-wordmark">AllFantasy</span>
          </span>
          <nav className="af-lp-footer-links" aria-label={text.footer}>
            <a href="#commissioners">{c.nav.forCommissioners}</a>
            <a href="#demo">{c.nav.demo}</a>
            <a href="#pricing" data-hide-in-ios-app>{c.nav.pricing}</a>
            <Link href="/clubhouse">{c.nav.clubhouse}</Link>
            <Link href={signedIn ? '/core/players' : '/login?callbackUrl=%2Fcore%2Fplayers'}>{c.footer.playerFinder}</Link>
            <Link href="/blog">{c.footer.blog}</Link>
            <Link href={signedIn ? '/core' : '/login?callbackUrl=%2Fcore'}>{c.footer.dashboard}</Link>
            <Link href="/league-types/faq">{c.footer.leagueTypesFaq}</Link>
            <Link href="/core/partners">{c.nav.partners}</Link>
            <Link href="/privacy">{c.footer.privacy}</Link>
            <Link href="/terms">{c.footer.terms}</Link>
            <Link href="/data-deletion">{c.footer.dataDeletion}</Link>
            <Link href="/privacy/choices">{c.footer.privacyChoices}</Link>
          </nav>
        </div>
        <div className="af-lp-footer-legal">
          <span>© 2026 AllFantasy.ai</span>
          <span className="af-lp-footer-builtby">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="af-lp-footer-mark"
              src="/brand/brown-pig-llc-102.webp"
              alt=""
              width={34}
              height={34}
              loading="lazy"
            />
            <span className="af-lp-footer-builtby-text">
              <span className="af-label">{c.footer.builtByLabel}</span>
              <strong className="af-lp-footer-builtby-name">Brown Pig LLC</strong>
            </span>
          </span>
        </div>
        <p className="af-lp-footer-network">
          <span className="af-label">{c.network.label}</span>
          {c.network.cards.map((n) => {
            const href = NETWORK_HREFS[n.name]
            if (!href) return null
            return (
              <a key={n.name} href={href} title={n.body} target="_blank" rel="noopener noreferrer">
                {n.name}
              </a>
            )
          })}
        </p>
        {/* Jurisdiction copy is a compliance statement, not decoration — it stays verbatim. */}
        <p className="af-lp-footer-compliance">{c.footer.compliance}</p>
        <p className="af-lp-footer-compliance" data-testid="landing-store-trademarks">{c.footer.storeTrademarks}</p>
      </footer>

      {signedIn ? null : (
        <LandingImportBar href={importHref('import-bar')} cta={c.hero.importCta} line={c.hero.importBarLine} />
      )}
    </main>
  )
}

export default LandingV4
