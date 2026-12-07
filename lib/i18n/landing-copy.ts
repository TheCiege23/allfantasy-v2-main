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
 * that sport today (Fantrax for NBA/NHL, Sleeper and ESPN for the NFL).
 */
function joinList(items: string[], lang: LandingLang): string {
  return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items)
}

const LIVE_PLATFORMS = getLandingLivePlatformNames()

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
  placeholder: string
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
    /** Sport chips, in order. Filtered by injury coverage in LandingV4 — see the header note. */
    sports: { code: string; label: string }[]
    h1: string
    sub: string
    check: LandingPlayerCheckCopy
    ctaPrimary: string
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
      title: 'Fantasy Sports Lineup Alerts & League Tools | AllFantasy',
      description: 'Check player injury status, get lineup alerts across your fantasy leagues, and run your leagues with AllFantasy commissioner tools and Chimmy Intelligence.',
      ogTitle: 'One lineup alert across your fantasy leagues | AllFantasy',
      ogDescription: 'See who’s out, which leagues need a lineup change, and who to start. Explore commissioner tools and Chimmy Intelligence.',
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
        { code: 'NBA', label: 'NBA' },
        { code: 'NHL', label: 'NHL' },
        { code: 'MLB', label: 'MLB' },
        { code: 'NCAAB', label: 'College hoops' },
        { code: 'NFL', label: 'NFL' },
      ],
      h1: 'Who’s playing tonight?',
      sub: 'Check a player’s latest injury status by sport. Get fantasy lineup alerts and see who to start when a player is ruled out.',
      check: {
        placeholder: 'Search any player',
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
        gateCta: 'Get alerts for my leagues',
        gateCtaSignedIn: 'See him in my leagues',
        tooMany: 'Too many checks. Try again in a minute.',
        error: 'Could not check right now. Try again.',
      },
      ctaPrimary: 'Get alerts for my leagues',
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
            { name: 'Hoops Dynasty', meta: 'Fantrax · Starting', action: 'Start Reyes', note: 'Set it on Fantrax' },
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
            { name: 'Ice Kings', meta: 'Fantrax · Starting', action: 'Start Lind', note: 'Set it on Fantrax' },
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
      label: 'Built by a long-time commissioner, for commissioners.',
      h2: 'Run a league? It runs itself.',
      body: 'The weekly chores happen on their own. You hear about the few things that need you.',
      quote: '“I run 28 leagues. I built AllFantasy because running them was taking over my week.”',
      quoteBy: 'Founder of AllFantasy, commissioner of 28 leagues',
      items: [
        {
          title: 'Specialty leagues on autopilot',
          body: 'Guillotine chops, Survivor votes and the other weekly steps run by themselves.',
        },
        {
          title: 'Draft prep done for you',
          body: 'Keepers land in the right round on the board. Dynasty rookie draft order sets itself.',
        },
        {
          title: "Know who's checked out",
          body: "See who has gone quiet, what to send them, and whether you'll need a replacement.",
        },
      ],
      preview: {
        title: 'Commissioner Command Center',
        health: 'League health',
        leagues: '6 leagues in this example',
        actions: 'Commissioner tools',
        message: "One manager has gone quiet. Here's a reminder you can review and send.",
        demo: 'Explore the live demo',
      },
      ctaPrimary: 'See commissioner tools',
    },
    faq: {
      h2: 'Questions',
      items: [
        {
          q: 'Which apps does it work with?',
          a: `Bring in leagues from ${platforms}, read-only: we never change anything there. Or start a league on AllFantasy. Every league is free.`,
        },
        {
          q: 'Which sports get alerts?',
          a: 'NFL, NBA, NHL and MLB. Daily sports alert you on game day only. College sports and soccer do not publish injury reports, so we cannot alert on them, but you can still run those leagues here.',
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
        { name: 'StoryVault', body: 'Record and keep the family stories before they are gone.' },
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
        'Not available in WA. Paid leagues restricted in HI, ID, MT, NV. 100% fantasy sports — no gambling, no DFS.',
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
      description: 'Consulta lesiones, recibe alertas de alineación en tus ligas de fantasy y gestiona tus ligas con herramientas para comisionados y Chimmy Intelligence.',
      ogTitle: 'Una alerta de alineación para tus ligas de fantasy | AllFantasy',
      ogDescription: 'Descubre quién no juega, en qué ligas debes cambiar tu alineación y a quién poner. Conoce Chimmy Intelligence.',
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
        { code: 'NBA', label: 'NBA' },
        { code: 'NHL', label: 'NHL' },
        { code: 'MLB', label: 'MLB' },
        { code: 'NCAAB', label: 'Básquet universitario' },
        { code: 'NFL', label: 'NFL' },
      ],
      h1: '¿Quién juega esta noche?',
      sub: 'Consulta el último reporte de lesiones por deporte. Recibe alertas para tus ligas de fantasy y descubre a quién poner si descartan a un jugador.',
      check: {
        placeholder: 'Busca a cualquier jugador',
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
        gateCta: 'Recibe avisos para mis ligas',
        gateCtaSignedIn: 'Verlo en mis ligas',
        tooMany: 'Demasiadas búsquedas. Intenta en un minuto.',
        error: 'No pudimos revisarlo ahora. Intenta otra vez.',
      },
      ctaPrimary: 'Recibe avisos para mis ligas',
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
            { name: 'Hoops Dynasty', meta: 'Fantrax · Titular', action: 'Poner a Reyes', note: 'Cámbialo en Fantrax' },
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
            { name: 'Ice Kings', meta: 'Fantrax · Titular', action: 'Poner a Lind', note: 'Cámbialo en Fantrax' },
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
      label: 'Hecho por un comisionado de muchos años, para comisionados.',
      h2: '¿Diriges una liga? Se maneja sola.',
      body: 'Las tareas de cada semana se hacen solas. Solo te avisamos de lo poco que te necesita.',
      quote: '“Dirijo 28 ligas. Creé AllFantasy porque dirigirlas me estaba quitando la semana.”',
      quoteBy: 'Fundador de AllFantasy, comisionado de 28 ligas',
      items: [
        {
          title: 'Ligas especiales en piloto automático',
          body: 'Las eliminaciones de Guillotine, las votaciones de Survivor y los demás pasos de cada semana se hacen solos.',
        },
        {
          title: 'El draft, preparado por ti',
          body: 'Los keepers quedan en la ronda correcta del tablero. El orden del draft de novatos en dynasty se arma solo.',
        },
        {
          title: 'Sabe quién se desconectó',
          body: 'Mira quién lleva tiempo sin aparecer, qué mandarle y si vas a necesitar un reemplazo.',
        },
      ],
      preview: {
        title: 'Centro de control del comisionado',
        health: 'Estado de las ligas',
        leagues: '6 ligas en este ejemplo',
        actions: 'Herramientas para comisionados',
        message: 'Un mánager lleva tiempo sin aparecer. Puedes revisar y enviar este recordatorio.',
        demo: 'Explora la demo en vivo',
      },
      ctaPrimary: 'Ver herramientas para comisionados',
    },
    faq: {
      h2: 'Preguntas',
      items: [
        {
          q: '¿Con qué apps funciona?',
          a: `Trae tus ligas de ${platforms}, en modo solo lectura: nunca cambiamos nada allí. O crea una liga en AllFantasy. Todas las ligas son gratis.`,
        },
        {
          q: '¿Qué deportes tienen avisos?',
          a: 'NFL, NBA, NHL y MLB. En los deportes diarios te avisamos solo el día del partido. Los deportes universitarios y el fútbol no publican reportes de lesiones, así que no podemos avisarte, pero igual puedes dirigir esas ligas aquí.',
        },
        {
          q: '¿Esto es apuestas?',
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
        { name: 'StoryVault', body: 'Graba y guarda las historias de tu familia antes de que se pierdan.' },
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
        'No disponible en WA. Ligas de pago restringidas en HI, ID, MT y NV. 100% fantasy de temporada — sin apuestas, sin DFS.',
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
