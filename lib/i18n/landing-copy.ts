/**
 * Landing-page copy, in English and Spanish.
 *
 * ⚠ DELIBERATELY SEPARATE FROM `lib/i18n/translations`. That map is consumed by
 * `LanguageProviderClient`, which resolves the active language from localStorage
 * inside an effect — a client-only mechanism. The landing page is the one surface
 * whose text has to exist in the server response: it carries the SEO and every
 * link preview. Copy that only appears after hydration is copy a crawler never
 * sees, so the landing reads its strings from this module at render time and the
 * language arrives as a prop from the route's `searchParams`.
 *
 * The language therefore lives in the URL (`/?lang=es`), which also makes it a
 * real, shareable, indexable address rather than a per-browser preference.
 *
 * 2027-01-02: the hero's main button is "Import my league free" (people arrived and left without signing up),
 * with the player check under it.
 *
 * 2026-12-31: the hero asks every sport's question, "Is your guy playing tonight?". "Will your league survive
 * the offseason?" and the League Health form (`/league-health`), the hero from 2026-12-25, are the section right
 * below it, with a link to them from the hero.
 *
 * 2026-12-03 SIMPLIFICATION (docs/simplify/PLAN.md, Phase 1 — approved mockup
 * artifacts/simplify-phase1). Seven sections became three: the hero sells ONE thing,
 * "Who’s playing tonight?", with a player check a guest can use; then "Run a league? It
 * runs itself."; then four collapsed questions. "What you get", game day, the demo tabs,
 * the connects strip and the pricing band are gone; the demo and pricing are nav links.
 *
 * ⚠ THE SPORTS IN THE HERO ARE THE ONES AN INJURY FEED COVERS. College sports and soccer
 * have none (`injuryCoverageFor` in lib/injuries/injuryReadPort.ts), so "Is he playing?"
 * cannot be promised for them. LandingV4 filters `hero.sports` through that function rather
 * than trusting this list, so the day a feed lands the chip appears with it.
 */

import { getImportPlatforms } from '@/lib/league-import/provider-ui-config'
import type { MonthlyPriceRange } from '@/lib/monetization/planPresentation'
import { getLandingLivePlatformNames } from '@/components/core-app/screens/landingConnectPlatforms'

export const LANDING_LANGS = ['en', 'es'] as const
export type LandingLang = (typeof LANDING_LANGS)[number]

export const DEFAULT_LANDING_LANG: LandingLang = 'en'

/** Narrows an untrusted `?lang=` value; anything unrecognised falls back to English. */
export function resolveLandingLang(raw: string | string[] | undefined): LandingLang {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (!value) return DEFAULT_LANDING_LANG
  // Accept regional tags (es-MX, es-419, en-US) rather than only the bare code —
  // a link shared with a full locale should not silently render the wrong language.
  const base = value.toLowerCase().split('-')[0]
  return (LANDING_LANGS as readonly string[]).includes(base)
    ? (base as LandingLang)
    : DEFAULT_LANDING_LANG
}

/*
 * 🛑 NO PLATFORM IS NAMED IN A SENTENCE BY HAND. Every sentence that lists platforms reads the
 * live list (landingConnectPlatforms.ts), so the day a platform flips on or off, every sentence
 * follows. The example alert cards name platforms only as EXAMPLES, and only platforms that import
 * that sport today (NBA_HOST below, Sleeper and ESPN for the NFL).
 */
export function joinList(items: string[], lang: LandingLang): string {
  return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items)
}

const LIVE_PLATFORMS = getLandingLivePlatformNames()

/**
 * The example basketball league's platform: one whose NBA leagues can come in today, or ours if none can.
 * Never Fantrax, which has refused our reads since 2026-12-15. That leaves hockey with leagues hosted here.
 */
const NBA_HOST =
  getImportPlatforms().find((p) => p.status === 'live' && p.provider !== 'fantrax' && p.supportedSports.some((s) => s === 'NBA'))?.name ?? 'AllFantasy'

type Item = { title: string; body: string }
/**
 * `aboutPrice`: the answer quotes plan prices, so LandingV4 keeps it out of the iOS app, which
 * sells nothing (App Store 3.1.1). The FAQPage structured data still carries it — crawlers are
 * not the app.
 */
type Faq = { q: string; a: string; aboutPrice?: true }
type NetworkCard = { name: string; body: string }

/** One league row on an example alert card. */
export type ExampleAlertLeague = {
  name: string
  meta: string
  /** What to do there. `button` renders it as the in-app button (AllFantasy leagues only). */
  action: string
  /** Small line under a non-button action, e.g. where to make the change. */
  note?: string
  button?: true
  /** The player is on the bench here: nothing to do. */
  ok?: true
}

/** An example alert, cycled in the hero. Every player is made up and the card says "example". */
export type ExampleAlert = {
  sport: string
  initials: string
  name: string
  position: string
  when: string
  lockValue: string
  lockLabel: string
  leagues: ExampleAlertLeague[]
}

/** Strings the client-side player check needs. Plain strings only: they cross to a client component. */
export type LandingPlayerCheckCopy = {
  /** The box's visible label. */
  placeholder: string
  /** After the label, for a visitor: a member has an account. */
  noAccount: string
  filterLabel: string
  allSports: string
  button: string
  searching: string
  noMatch: string
  out: string
  ir: string
  questionable: string
  /** Covered sport, no current designation. */
  none: string
  noneBody: string
  /** A sport no injury feed covers. `{sport}` is replaced. */
  unknown: string
  /** Injury news names more than one player called this, and we cannot tell which is him. `{name}` is replaced. */
  unclear: string
  /** `{time}` is replaced with the report time. */
  reported: string
  gate: string
  gateCta: string
  /** Signed-in version of the gate button. */
  gateCtaSignedIn: string
  tooMany: string
  error: string
}

type LandingCopy = {
  /** Value for the document's `lang` attribute and the OpenGraph locale. */
  htmlLang: string
  ogLocale: string
  meta: { title: string; description: string; ogTitle: string; ogDescription: string }
  nav: {
    demo: string
    pricing: string
    forCommissioners: string
    /** The community board, /clubhouse. A name, so it stays "Clubhouse" in every language. */
    clubhouse: string
    signIn: string
    /** Primary CTA when the reader is already signed in. */
    goToDashboard: string
    partners: string
    /** The signed-out primary CTA. Says "sign up" so it reads as a pair with "Sign in". */
    getStarted: string
    /**
     * The phone bar's labels. Measured 2026-11-13: «Iniciar sesión» + «Regístrate gratis» pushed
     * the menu button off a 390px screen, so the bar carries short forms in both languages.
     */
    signInShort: string
    getStartedShort: string
    langLabel: string
    menuLabel: string
  }
  hero: {
    /**
     * Sport chips. LandingV4 shows the ones an injury feed covers, the sports being played now first. `game` is the
     * sport in a sentence ("fantasy basketball").
     */
    sports: { code: string; label: string; game: string }[]
    /** The line above the headline: what the site is for. `{games}` is every sport, the ones being played now first. */
    kicker: string
    sub: string
    /** The page's main button (2027-01-02): also in the bar that stays in view. */
    importCta: string
    /** Under it: a few of the live platforms, and what it costs. */
    importNote: string
    /** The bar's own few words, on screens wide enough for them. */
    importBarLine: string
    check: LandingPlayerCheckCopy
    /** The way down to the League Health form, for the reader who runs a league. */
    commishLink: string
    ctaPrimary: string
    /** The alerts link for a member. The card beside it is a made-up player, so it cannot say "see him". */
    ctaMember: string
    freeNote: string
    /** The App Store / Google Play badges under the hero. Store names stay in English. */
    stores: { label: string; appStoreAlt: string; playAlt: string }
    exampleLabel: string
    exampleJustNow: string
    statusOut: string
    statusQuestionable: string
    examples: ExampleAlert[]
  }
  /**
   * The commissioner band. Every tool named here is LIVE (checked 2026-12-03): Guillotine and
   * Survivor automation, keepers placed on the live draft board (DraftSessionService →
   * buildKeeperLocks), rookie draft order from standings, and the inactive-manager ladder with its
   * copy-ready message (lib/core-app/commissioner/inactiveLadder.ts).
   */
  commish: {
    label: string
    /** The bold headline. The section carries data-testid="landing-commish-line". */
    h2: string
    body: string
    quote: string
    quoteBy: string
    items: Item[]
    preview: { title: string; health: string; leagues: string; actions: string; message: string; demo: string }
    ctaPrimary: string
  }
  faq: { h2: string; items: Faq[] }
  /** A single footer line — a full section of links to other products sat before the last CTA. */
  network: { label: string; cards: NetworkCard[] }
  footer: {
    playerFinder: string
    /** Link to /blog — the guides had no link from the homepage. */
    blog: string
    dashboard: string
    leagueTypesFaq: string
    privacy: string
    terms: string
    dataDeletion: string
    /** "Do Not Sell or Share" — Privacy Policy 5.3; the page is /privacy/choices. */
    privacyChoices: string
    builtByLabel: string
    compliance: string
    /** Credit lines Apple and Google require wherever their store badges appear (once per site). */
    storeTrademarks: string
  }
}

const EN = (prices: MonthlyPriceRange | null): LandingCopy => {
  const platforms = joinList(LIVE_PLATFORMS, 'en')
  return {
    htmlLang: 'en',
    ogLocale: 'en_US',
    meta: {
      title: 'Fantasy Sports, Lineup Alerts & Commissioner Tools | AllFantasy',
      description: `Import leagues from ${platforms}. Get fantasy lineup alerts, compare trades and explore Commissioner Hub.`,
      ogTitle: 'Is your guy playing tonight? | AllFantasy',
      ogDescription: 'Fantasy basketball, hockey, football and baseball. Type a player and get the answer before your lineup locks. Free, no account needed.',
    },
    nav: {
      demo: 'Demo',
      pricing: 'Pricing',
      forCommissioners: 'For commissioners',
      clubhouse: 'Clubhouse',
      signIn: 'Sign in',
      goToDashboard: 'Go to dashboard',
      partners: 'Partners',
      getStarted: 'Sign up free',
      signInShort: 'Sign in',
      getStartedShort: 'Sign up',
      langLabel: 'Language',
      menuLabel: 'Open navigation menu',
    },
    hero: {
      sports: [
        { code: 'NBA', label: 'NBA', game: 'basketball' },
        { code: 'NHL', label: 'NHL', game: 'hockey' },
        { code: 'MLB', label: 'MLB', game: 'baseball' },
        { code: 'NCAAB', label: 'College hoops', game: 'college hoops' },
        { code: 'NFL', label: 'NFL', game: 'football' },
      ],
      kicker: 'Fantasy {games}',
      sub: 'Bring in your fantasy league and see who’s playing before your lineup locks.',
      importCta: 'Import my league free',
      importNote: `${joinList([...LIVE_PLATFORMS.slice(0, 3), 'more'], 'en')}. No credit card.`,
      importBarLine: 'See who’s playing in your league.',
      check: {
        placeholder: 'Or check one player now.',
        noAccount: 'No account needed.',
        filterLabel: 'Filter players by sport',
        allSports: 'All sports',
        button: 'Check',
        searching: 'Checking…',
        noMatch: 'No player by that name. Try a last name.',
        out: 'OUT',
        ir: 'INJURED LIST',
        questionable: 'QUESTIONABLE',
        none: 'NO INJURY REPORT',
        noneBody: 'Nothing on the injury report for him right now.',
        unknown: '{sport} teams don’t publish injury reports, so we can’t say either way.',
        unclear: 'There’s injury news for more than one {name}, and we can’t tell which one is him.',
        reported: 'Reported {time}',
        gate: "See which of your leagues he's in, and who to start instead.",
        gateCta: 'Get lineup alerts',
        gateCtaSignedIn: 'See him in my leagues',
        tooMany: 'Too many checks. Try again in a minute.',
        error: 'Could not check right now. Try again.',
      },
      commishLink: 'Run a league? Check its health',
      ctaPrimary: 'Get lineup alerts',
      ctaMember: 'Check my own players',
      freeNote: 'Free. No credit card.',
      stores: { label: 'Get the app', appStoreAlt: 'Download on the App Store', playAlt: 'Get it on Google Play' },
      exampleLabel: 'example',
      exampleJustNow: 'Just now',
      statusOut: 'OUT',
      statusQuestionable: 'QUESTIONABLE',
      examples: [
        {
          sport: 'NBA',
          initials: 'MV',
          name: 'Marcus Vale',
          position: 'Guard',
          when: 'Ruled out 6:41 PM',
          lockValue: '49 min',
          lockLabel: 'to tip-off',
          leagues: [
            { name: 'Hoops Dynasty', meta: `${NBA_HOST} · Starting`, action: 'Start Reyes', note: `Set it on ${NBA_HOST}` },
            { name: 'Thursday Night Hoops', meta: 'AllFantasy · Starting', action: 'Swap in Ortiz', button: true },
          ],
        },
        {
          sport: 'NHL',
          initials: 'IV',
          name: 'Ilya Varga',
          position: 'Center',
          when: 'Scratched 6:12 PM',
          lockValue: '48 min',
          lockLabel: 'to puck drop',
          leagues: [
            { name: 'Ice Kings', meta: 'AllFantasy · Starting', action: 'Swap in Lind', button: true },
            { name: 'Office Pool', meta: 'AllFantasy · Bench', action: 'On your bench', ok: true },
          ],
        },
        {
          sport: 'NFL',
          initials: 'TB',
          name: 'Theo Banks',
          position: 'Running back',
          when: 'Inactive 11:40 AM',
          lockValue: '1 hr 20 min',
          lockLabel: 'to kickoff',
          leagues: [
            { name: 'Dynasty Dragons', meta: 'Sleeper · RB2', action: 'Start Cole', note: 'Opens Sleeper lineup' },
            { name: 'Gridiron Gang', meta: 'ESPN · FLEX', action: 'Start Ruiz', note: 'Opens ESPN lineup' },
          ],
        },
      ],
    },
    commish: {
      label: 'Built for commissioners by one who’s been there for 20+ years.',
      h2: 'Get your Sundays back.',
      body: 'You’ve got a lineup to set, too. Let AllFantasy handle the weekly reminders and draft prep. You decide when to step in.',
      quote: '“I run 28 leagues. I built AllFantasy because running them was taking over my week.”',
      quoteBy: 'Founder of AllFantasy, commissioner of 28 leagues',
      items: [
        {
          title: 'Let the weekly rounds run',
          body: 'AllFantasy handles Guillotine eliminations and Survivor votes each week.',
        },
        {
          title: 'Skip the draft-day spreadsheet',
          body: 'Your keepers go into the right rounds, and your dynasty rookie draft order is ready when you are.',
        },
        {
          title: "Know when to check in",
          body: "See who’s missed lineup updates and review a reminder before you send it.",
        },
      ],
      preview: {
        title: 'Commissioner Command Center',
        health: 'League health',
        leagues: '6 leagues in this example',
        actions: 'Commissioner tools',
        message: "One manager still has an empty lineup spot. Want to review a quick reminder?",
        demo: 'Explore the live demo',
      },
      ctaPrimary: 'See commissioner tools',
    },
    faq: {
      h2: 'Before you join',
      items: [
        {
          q: 'Which apps does it work with?',
          a: `Bring in leagues from ${platforms}, read-only: we never change anything there. Or start a league on AllFantasy. Every league is free.`,
        },
        {
          q: 'Which sports get alerts?',
          a: 'Injury alerts cover the NFL, NBA, NHL and MLB. For sports with daily lineups, alerts arrive on game days. You can also run college and soccer leagues here, though injury alerts aren’t available for them yet.',
        },
        {
          q: 'Is this gambling?',
          a: 'No. AllFantasy is season-long fantasy sports only. No betting, no daily fantasy, and we never hold league money.',
        },
        {
          q: 'What does it cost?',
          a: prices
            ? `Every league is free. Paid plans run ${prices.min}–${prices.max}/mo and can be cancelled anytime.`
            : 'Every league is free. Every paid plan can be cancelled anytime.',
          aboutPrice: true,
        },
      ],
    },
    network: {
      label: 'More from Brown Pig LLC',
      cards: [
        { name: 'Gooby', body: 'Social discovery for people and their dogs.' },
        { name: 'Cafe Con Chimmy', body: 'Culture, coffee and conversation from the Chimmy world.' },
        { name: 'Parent Playbook', body: 'Practical plays for parents, one situation at a time.' },
        { name: 'PetPass', body: 'Every pet record, vet visit and reminder in one pass.' },
        { name: 'SideQuest', body: 'Turn the side hustle into a tracked, finishable quest.' },
      ],
    },
    footer: {
      playerFinder: 'Player finder',
      blog: 'Blog',
      dashboard: 'Dashboard',
      leagueTypesFaq: 'League Types FAQ',
      privacy: 'Privacy',
      terms: 'Terms',
      dataDeletion: 'Data deletion',
      privacyChoices: 'Do Not Sell or Share My Personal Information',
      builtByLabel: 'Built by',
      compliance:
        'Paid leagues restricted in HI, ID, MT, NV. 100% fantasy sports — no gambling, no DFS.',
      storeTrademarks:
        'Apple and the Apple logo are trademarks of Apple Inc., registered in the U.S. and other countries. App Store is a service mark of Apple Inc. Google Play and the Google Play logo are trademarks of Google LLC.',
    },
  }
}

/*
 * ⚠ THE SPANISH IS WRITTEN, NOT TRANSLATED WORD-FOR-WORD. Fantasy vocabulary in
 * US Spanish keeps the English terms in daily use — "draft", "roster", "lineup" —
 * and calquing them ("alineación") reads as machine output to exactly the audience
 * this page is for. The one exception is the waiver vocabulary, by the owner's
 * ruling (2026-10-06): a claim is «reclamo», a run «procesamiento de reclamos» and
 * the wire / the players «agentes libres», as everywhere else in the app.
 * Product nouns (AllFantasy, Decision OS, Chimmy, Sleeper/ESPN/Yahoo) are names
 * and stay.
 *
 * ⚠ THE COMPLIANCE LINE IS A LEGAL STATEMENT, NOT MARKETING. It carries the same
 * restriction in both languages — the state list and the "no gambling, no DFS"
 * claim — because softening either one would make the page promise Spanish
 * readers something different from what it promises English ones.
 */
const ES = (prices: MonthlyPriceRange | null): LandingCopy => {
  const platforms = joinList(LIVE_PLATFORMS, 'es')
  return {
    htmlLang: 'es',
    ogLocale: 'es_US',
    meta: {
      title: 'Alertas de alineación y herramientas de fantasy | AllFantasy',
      description: `Importa ligas de ${platforms}. Recibe alertas de fantasy, evalúa intercambios y usa el panel del comisionado.`,
      ogTitle: '¿Tu jugador juega esta noche? | AllFantasy',
      ogDescription: 'Fantasy de básquet, hockey, fútbol americano y béisbol. Escribe un jugador y entérate antes de que cierre tu alineación. Gratis, sin crear cuenta.',
    },
    nav: {
      demo: 'Demo',
      pricing: 'Precios',
      forCommissioners: 'Para comisionados',
      clubhouse: 'Clubhouse',
      signIn: 'Iniciar sesión',
      goToDashboard: 'Ir al panel',
      partners: 'Socios',
      getStarted: 'Regístrate gratis',
      signInShort: 'Entrar',
      getStartedShort: 'Regístrate',
      langLabel: 'Idioma',
      menuLabel: 'Abrir el menú',
    },
    hero: {
      sports: [
        { code: 'NBA', label: 'NBA', game: 'básquet' },
        { code: 'NHL', label: 'NHL', game: 'hockey' },
        { code: 'MLB', label: 'MLB', game: 'béisbol' },
        { code: 'NCAAB', label: 'Básquet universitario', game: 'básquet universitario' },
        { code: 'NFL', label: 'NFL', game: 'fútbol americano' },
      ],
      kicker: 'Fantasy de {games}',
      sub: 'Trae tu liga de fantasy y mira quién juega antes de que cierre tu alineación.',
      importCta: 'Importar mi liga gratis',
      importNote: `${joinList([...LIVE_PLATFORMS.slice(0, 3), 'más'], 'es')}. Sin tarjeta de crédito.`,
      importBarLine: 'Mira quién juega en tu liga.',
      check: {
        placeholder: 'O revisa a un jugador ahora.',
        noAccount: 'Sin crear cuenta.',
        filterLabel: 'Filtra jugadores por deporte',
        allSports: 'Todos',
        button: 'Revisar',
        searching: 'Revisando…',
        noMatch: 'No hay ningún jugador con ese nombre. Prueba con el apellido.',
        out: 'NO JUEGA',
        ir: 'LISTA DE LESIONADOS',
        questionable: 'EN DUDA',
        none: 'SIN REPORTE DE LESIÓN',
        noneBody: 'Ahora mismo no aparece en el reporte de lesiones.',
        unknown: 'Los equipos de {sport} no publican reportes de lesiones, así que no podemos saberlo.',
        unclear: 'Hay noticias de lesiones de más de un {name} y no podemos saber cuál es él.',
        reported: 'Reportado {time}',
        gate: 'Mira en cuáles de tus ligas lo tienes y a quién poner en su lugar.',
        gateCta: 'Recibir alertas de alineación',
        gateCtaSignedIn: 'Verlo en mis ligas',
        tooMany: 'Demasiadas búsquedas. Intenta en un minuto.',
        error: 'No pudimos revisarlo ahora. Intenta otra vez.',
      },
      commishLink: '¿Diriges una liga? Revisa su salud',
      ctaPrimary: 'Recibir alertas de alineación',
      ctaMember: 'Revisar a mis jugadores',
      freeNote: 'Gratis. Sin tarjeta de crédito.',
      stores: { label: 'Descarga la app', appStoreAlt: 'Descárgalo en el App Store', playAlt: 'Descargar en Google Play' },
      exampleLabel: 'ejemplo',
      exampleJustNow: 'Ahora mismo',
      statusOut: 'NO JUEGA',
      statusQuestionable: 'EN DUDA',
      examples: [
        {
          sport: 'NBA',
          initials: 'MV',
          name: 'Marcus Vale',
          position: 'Base',
          when: 'Descartado 6:41 PM',
          lockValue: '49 min',
          lockLabel: 'para el inicio',
          leagues: [
            { name: 'Hoops Dynasty', meta: `${NBA_HOST} · Titular`, action: 'Poner a Reyes', note: `Cámbialo en ${NBA_HOST}` },
            { name: 'Thursday Night Hoops', meta: 'AllFantasy · Titular', action: 'Poner a Ortiz', button: true },
          ],
        },
        {
          sport: 'NHL',
          initials: 'IV',
          name: 'Ilya Varga',
          position: 'Centro',
          when: 'Fuera del lineup 6:12 PM',
          lockValue: '48 min',
          lockLabel: 'para el inicio',
          leagues: [
            { name: 'Ice Kings', meta: 'AllFantasy · Titular', action: 'Poner a Lind', button: true },
            { name: 'Office Pool', meta: 'AllFantasy · Banca', action: 'Está en tu banca', ok: true },
          ],
        },
        {
          sport: 'NFL',
          initials: 'TB',
          name: 'Theo Banks',
          position: 'Running back',
          when: 'Inactivo 11:40 AM',
          lockValue: '1 h 20 min',
          lockLabel: 'para el partido',
          leagues: [
            { name: 'Dynasty Dragons', meta: 'Sleeper · RB2', action: 'Poner a Cole', note: 'Abre tu lineup en Sleeper' },
            { name: 'Gridiron Gang', meta: 'ESPN · FLEX', action: 'Poner a Ruiz', note: 'Abre tu lineup en ESPN' },
          ],
        },
      ],
    },
    commish: {
      label: 'Para comisionados, por alguien que lleva más de 20 años dirigiendo ligas.',
      h2: 'Recupera tus domingos.',
      body: 'Tú también tienes que armar tu equipo. AllFantasy se ocupa de los recordatorios y prepara el draft. Tú decides cuándo intervenir.',
      quote: '“Dirijo 28 ligas. Creé AllFantasy porque dirigirlas me estaba quitando la semana.”',
      quoteBy: 'Fundador de AllFantasy, comisionado de 28 ligas',
      items: [
        {
          title: 'Ligas especiales en piloto automático',
          body: 'Las eliminaciones de Guillotine, las votaciones de Survivor y los demás pasos de cada semana se hacen solos.',
        },
        {
          title: 'Tu tablero listo para el draft',
          body: 'Los keepers quedan en la ronda correcta del tablero. El orden del draft de novatos en dynasty se arma solo.',
        },
        {
          title: '¿A quién le vendría bien un aviso?',
          body: 'Revisa quién dejó su alineación incompleta y decide si quieres enviarle un aviso.',
        },
      ],
      preview: {
        title: 'Centro de control del comisionado',
        health: 'Estado de las ligas',
        leagues: '6 ligas en este ejemplo',
        actions: 'Herramientas para comisionados',
        message: 'A un mánager le falta un titular. ¿Quieres revisar el aviso antes de enviarlo?',
        demo: 'Explora la demo en vivo',
      },
      ctaPrimary: 'Ver herramientas para comisionados',
    },
    faq: {
      h2: 'Antes de empezar',
      items: [
        {
          q: '¿Con qué apps funciona?',
          a: `Trae tus ligas de ${platforms}, en modo solo lectura: nunca cambiamos nada allí. O crea una liga en AllFantasy. Todas las ligas son gratis.`,
        },
        {
          q: '¿Qué deportes tienen avisos?',
          a: 'Hay alertas de lesiones para NFL, NBA, NHL y MLB. Si la alineación cambia a diario, solo te avisamos los días de partido. También puedes gestionar ligas universitarias y de fútbol, aunque aún no tienen alertas de lesiones.',
        },
        {
          q: '¿Hay apuestas?',
          a: 'No. AllFantasy es solo fantasy de temporada completa. Sin apuestas, sin fantasy diario, y nunca guardamos el dinero de la liga.',
        },
        {
          q: '¿Cuánto cuesta?',
          a: prices
            ? `Todas las ligas son gratis. Los planes de pago van de ${prices.min} a ${prices.max} al mes y se cancelan cuando quieras.`
            : 'Todas las ligas son gratis. Cualquier plan de pago se cancela cuando quieras.',
          aboutPrice: true,
        },
      ],
    },
    network: {
      label: 'Más de Brown Pig LLC',
      cards: [
        { name: 'Gooby', body: 'Descubrimiento social para la gente y sus perros.' },
        { name: 'Cafe Con Chimmy', body: 'Cultura, café y conversación del mundo de Chimmy.' },
        { name: 'Parent Playbook', body: 'Jugadas prácticas para mamás y papás, una situación a la vez.' },
        {
          name: 'PetPass',
          body: 'Cada registro, visita al veterinario y recordatorio de tu mascota en un solo lugar.',
        },
        { name: 'SideQuest', body: 'Convierte ese proyecto extra en una misión medible y terminable.' },
      ],
    },
    footer: {
      playerFinder: 'Buscador de jugadores',
      blog: 'Blog',
      dashboard: 'Panel',
      leagueTypesFaq: 'Tipos de liga y reglas',
      privacy: 'Privacidad',
      terms: 'Términos',
      dataDeletion: 'Eliminación de datos',
      privacyChoices: 'No vender ni compartir mi información personal',
      builtByLabel: 'Hecho por',
      compliance:
        'Ligas de pago restringidas en HI, ID, MT y NV. 100% fantasy de temporada — sin apuestas, sin DFS.',
      storeTrademarks:
        'Apple y el logotipo de Apple son marcas comerciales de Apple Inc., registradas en EE. UU. y otros países. App Store es una marca de servicio de Apple Inc. Google Play y el logotipo de Google Play son marcas comerciales de Google LLC.',
    },
  }
}

const LANDING_COPY: Record<LandingLang, (prices: MonthlyPriceRange | null) => LandingCopy> = {
  en: EN,
  es: ES,
}

/**
 * ⚠ `prices` IS REQUIRED, AND THAT IS THE POINT. It used to be absent and the two
 * strings that quote money were typed out — "paid plans run $9.99–$29.99/mo", in
 * both languages, long after $29.99 stopped being any plan's price. Making the
 * range an argument means the copy cannot be rendered without someone handing it
 * the live catalog, so the next price change reaches this page for free.
 *
 * Pass `null` only where no plan is sold monthly; the copy then omits the figures
 * rather than printing a placeholder.
 */
export function getLandingCopy(
  lang: LandingLang,
  prices: MonthlyPriceRange | null
): LandingCopy {
  return (LANDING_COPY[lang] ?? EN)(prices)
}

// Copy for the interactive homepage. Both locales must supply the same fields.
const homeEn = {
  "nav": "Main",
  "home": "/",
  "survive": "Will your league survive",
  "offseason": "the offseason?",
  "reportLead": "Type your Sleeper username and pick a fantasy league. You’ll see quiet teams, missed lineups and trades, and what to fix before next season.",
  "commishLead": "From one commissioner to another",
  "importLeague": "Import a league",
  "footer": "Footer",
  "tools": [
    [
      "League health",
      "Spot declining participation while there’s still time to bring managers back next season."
    ],
    [
      "Lineup alerts",
      "Chimmy flags empty slots, byes and ruled-out starters for the manager. You hear about repeat issues."
    ],
    [
      "Trade reviews",
      "See how your scoring rules shape a trade grade and share the reasoning with your league."
    ],
    [
      "League integrity",
      "Review evidence of unusual trades or lineups before deciding whether to intervene."
    ],
    [
      "League Hub",
      "Import your leagues once and ask Chimmy about each one from the same dashboard."
    ],
    [
      "Dues tracker",
      "Track due dates and outstanding payments. AllFantasy never holds or transfers league funds."
    ]
  ],
  "headline": "Is your guy playing",
  "tonight": "tonight?",
  "get": "Get",
  "sundays": "your Sundays",
  "back": " back.",
  "sports": "Seven sports · One dashboard",
  "intro": "Keep playing where you do now. Import your leagues to check lineups, weigh trade offers and prep for the draft. Or start a new league here. Features vary by sport and platform.",
  "college": "NCAAB · Men",
  "soccer": "Soccer",
  "imports": "Imports",
  "sample": "Try the demo · Sample data",
  "skip": "Skip tour",
  "offer": "Would you take this trade?",
  "tradeBody": "You give up Rivers for Cole. Both fit your FLEX. Cole is projected for six catches. Turn on the tight end bonus and see who comes out ahead.",
  "points": "points this week",
  "gradeLimit": "This shows the change in projected FLEX points. A full grade also considers the rest of your roster.",
  "waiver": "What’s four extra points worth?",
  "waiverBody": "Your backup is projected for 8 points. There’s a free agent projected for 12. How much of your remaining 40 FAAB credits would you bid?",
  "bid": "Your bid",
  "balance": "FAAB credits left if you win",
  "schedule": "Was it your team or the schedule?",
  "scheduleBody": "You’re 5–5. What if you’d played the Foxes’ opponents each week? Swap schedules to find out.",
  "swap": "Swap schedules",
  "same": "Same ten scores. Only the opponents change.",
  "grade": "What goes into a trade grade?",
  "gradeBody": "A second quarterback might sit on your bench in one league and start every week in Superflex. Decision OS weighs your scoring rules, roster needs and draft picks. Ask Chimmy what tipped the grade, then revisit the deal in the offseason.",
  "fullDemo": "Open the full demo league",
  "steps": [
    "Trades",
    "Waivers",
    "Standings"
  ],
  "leagues": "All your leagues,",
  "place": "one place to check.",
  "create": "Start a league",
  "free": "for free.",
  "retry": "Retry sign out",
  "signOut": "Sign out",
  "teLabel": "Extra half point per tight end reception",
  "leagueValue": "Your league changes what a player is worth. ",
  "pricing": "Pricing · USD",
  "monthlySwitch": "Show monthly prices",
  "annualSwitch": "Show yearly prices",
  "annual": "per year",
  "monthly": "per month",
  "compare": "Compare plans and benefits",
  "retryTilt": "Tilt unavailable · Retry",
  "enableTilt": "Enable tilt",
  "disableTilt": "Turn tilt off"
}
export type HomeMessages = typeof homeEn
export const homeMessages: Record<LandingLang, HomeMessages> = {
  en: homeEn,
  es: {
    "nav": "Principal",
    "home": "/?lang=es",
    "survive": "¿Sobrevivirá tu liga",
    "offseason": "a la pretemporada?",
    "reportLead": "Escribe tu usuario de Sleeper y elige una liga de fantasy. Verás equipos inactivos, alineaciones incompletas e intercambios, y qué arreglar antes de la próxima temporada.",
    "commishLead": "Entre comisionados",
    "importLeague": "Importar una liga",
    "footer": "Pie de página",
    "tools": [
      [
        "Salud de la liga",
        "Detecta problemas de participación antes de perder equipos para la próxima temporada."
      ],
      [
        "Alertas de alineación",
        "Chimmy avisa al mánager si deja un puesto vacío o un titular descartado. Recibes un aviso si se repite."
      ],
      [
        "Evaluación de intercambios",
        "Revisa la oferta según las reglas de tu liga y comparte los motivos de la calificación."
      ],
      [
        "Integridad",
        "Revisa las señales de posibles acuerdos indebidos o derrotas intencionales antes de tomar una decisión."
      ],
      [
        "Panel de ligas",
        "Importa tus ligas y consulta a Chimmy sobre cada una desde el mismo panel."
      ],
      [
        "Cuotas",
        "Consulta fechas y pagos pendientes. AllFantasy no guarda ni transfiere dinero."
      ]
    ],
    "headline": "¿Tu jugador juega",
    "tonight": "esta noche?",
    "get": "Recupera",
    "sundays": "tus domingos.",
    "back": "",
    "sports": "Siete deportes · Un panel",
    "intro": "Sigue jugando donde siempre. Importa tus ligas para revisar alineaciones, evaluar ofertas y preparar el draft, o crea una liga aquí. Las funciones varían según el deporte y la plataforma.",
    "college": "NCAAB · Masculino",
    "soccer": "Fútbol",
    "imports": "Importaciones",
    "sample": "Prueba la demo · Datos de ejemplo",
    "skip": "Saltar recorrido",
    "offer": "¿Aceptarías este intercambio?",
    "tradeBody": "¿Intercambiar a Rivers por Cole? Ambos caben en FLEX. Se proyectan seis recepciones para Cole. Prueba medio punto extra por recepción para alas cerradas.",
    "points": "puntos esta semana",
    "gradeLimit": "Ejemplo de puntuación, sin calificar toda la oferta.",
    "waiver": "¿Cuánto pagarías por cuatro puntos?",
    "waiverBody": "Tu suplente proyecta 8 puntos y un agente libre, 12. Ajusta tu oferta con un presupuesto de 40 créditos FAAB.",
    "bid": "Tu oferta",
    "balance": "créditos FAAB si ganas la puja",
    "schedule": "¿Mal equipo o calendario difícil?",
    "scheduleBody": "Mantén tus puntos semanales y cambia de rivales con los Foxes.",
    "swap": "Cambiar calendario",
    "same": "Diez semanas con los mismos puntos anotados.",
    "grade": "¿Cómo se evalúa un intercambio?",
    "gradeBody": "Decision OS considera la puntuación, las necesidades del equipo y el valor de jugadores y selecciones. Superflex permite un segundo quarterback. Una selección futura puede valer más en reconstrucción. Consulta a Chimmy y revisa los cambios al acabar la temporada.",
    "fullDemo": "Abrir la liga de demostración",
    "steps": [
      "Intercambios",
      "Waivers",
      "Récord"
    ],
    "leagues": "Todas tus ligas,",
    "place": "en un solo lugar.",
    "create": "Crear una liga es",
    "free": "gratis.",
    "retry": "Reintentar",
    "signOut": "Salir",
    "teLabel": "Bonificación de medio punto por recepción para alas cerradas",
    "leagueValue": "Tu liga cambia el valor de cada jugador. ",
    "pricing": "Precios · USD",
    "monthlySwitch": "Ver precios mensuales",
    "annualSwitch": "Ver precios anuales",
    "annual": "al año",
    "monthly": "al mes",
    "compare": "Comparar planes y prestaciones",
    "retryTilt": "Sin sensor · Reintentar",
    "enableTilt": "Activar inclinación",
    "disableTilt": "Desactivar inclinación"
  }
}
