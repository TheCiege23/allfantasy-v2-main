import { defineMessages } from '@/lib/i18n/messages'

/**
 * "Build Your Legacy Profile" — the import form on Rankings and the dashboard
 * (components/rankings/LegacyRankingsImportPanel.tsx) and the help beside each platform
 * (lib/legacy-import-settings/LegacyProviderImportHelp.tsx).
 *
 * In the help text `**…**` is the name of the thing to look for, `~…~` a lighter highlight and `` `…` ``
 * an example to copy. Menu names inside other companies' apps stay as those apps write them.
 */
export const legacyImportPanelMessages = defineMessages({
  en: {
    title: 'Build Your Legacy Profile',
    body: 'Import your fantasy history to calculate your AllFantasy rank, XP progress, and Chimmy grade.',
    fullPage: 'Full rankings page →',
    loading: 'Loading import status…',
    howTo: (name: string) => `How to import from ${name}`,
    status: (label: string) => `Status: ${label}`,
    status_completed: 'Completed',
    status_running: 'Importing…',
    status_queued: 'Queued',
    status_failed: 'Failed',
    status_none: 'Not started',
    imported: 'Imported',
    username: 'Sleeper username',
    importing: 'Importing…',
    importFrom: (name: string) => `Import from ${name}`,
    others: (names: string) => `${names} use the same secure import flow as the main Import page (league id / key and account access).`,
    openTool: 'Open import tool →',
    foot: 'Career rank cache, Chimmy report, and overview cards all refresh from this import.',
    error_username: 'Sleeper username required',
    error_notFound: 'Sleeper username not found',
    error_failed: 'Import failed',
    error_noLeagues: 'No Sleeper leagues found for this account',
    error_other: 'Use the Import page for this provider — link below.',

    help_common:
      'For ESPN, Yahoo, MFL, and Fantrax, use the dedicated **Import your league** flow — same account session, progress, and rankings updates as here.',
    help_sleeper: 'Enter your **Sleeper username** (handle), not your display name. In the Sleeper app: ~Profile → username~ under your avatar.',
    help_sleeper2:
      "We call Sleeper's public API to resolve your user id, then import league history tied to your AllFantasy account for rank and legacy stats.",
    help_espn:
      '**ESPN league id** — open your league in a desktop browser. The URL looks like `fantasy.espn.com/football/league/123456` — the numeric segment is the league id.',
    help_espn2: 'You must be able to access that league with the account you use on AllFantasy when the import tool requests it.',
    help_yahoo: '**Yahoo league key** — from the league URL or Fantasy API tools page, e.g. `414.l.123456` (game · l · league id).',
    help_yahoo2: 'Use the key for the season you want to anchor; the import tool validates access.',
    help_mfl:
      '**MyFantasyLeague** — you need your ~league id~ and often an authenticated session (site cookie or API key) depending on the flow.',
    help_mfl2: 'Find the league id in your MFL URL or league settings. The full import page connects through the supported MFL path.',
    help_fantrax: '**Fantrax** — use your ~username~ or the identifier the import tool asks for (league slug / id varies by sport).',
    help_fantrax2: 'The unified Import page validates your input and queues the same rank pipeline.',
    help_fleaflicker: '**Fleaflicker** — your ~league id~ appears in the league URL on fleaflicker.com.',
    help_fleaflicker2:
      'Automated import for Fleaflicker is still rolling out platform-wide; use Settings → Import past seasons for status, or the Import page when your account shows as eligible.',
    help_none: 'Import instructions for this provider are not available.',
  },
  es: {
    title: 'Crea tu perfil de legado',
    body: 'Importa tu historial de fantasy para calcular tu nivel en AllFantasy, tu avance de XP y la calificación de Chimmy.',
    fullPage: 'Ver la clasificación completa →',
    loading: 'Cargando el estado de la importación…',
    howTo: (name) => `Cómo importar desde ${name}`,
    status: (label) => `Estado: ${label}`,
    status_completed: 'Completada',
    status_running: 'Importando…',
    status_queued: 'En cola',
    status_failed: 'Falló',
    status_none: 'Sin iniciar',
    imported: 'Importado',
    username: 'Usuario de Sleeper',
    importing: 'Importando…',
    importFrom: (name) => `Importar desde ${name}`,
    others: (names) => `${names} usan el mismo proceso seguro que la página principal de importación (id o clave de la liga y acceso a tu cuenta).`,
    openTool: 'Abrir la importación →',
    foot: 'Tu nivel, el informe de Chimmy y las tarjetas de resumen se actualizan con esta importación.',
    error_username: 'Escribe tu usuario de Sleeper',
    error_notFound: 'No encontramos ese usuario de Sleeper',
    error_failed: 'La importación falló',
    error_noLeagues: 'No encontramos ligas de Sleeper en esta cuenta',
    error_other: 'Para esta plataforma usa la página de importación, en el enlace de abajo.',

    help_common:
      'Para ESPN, Yahoo, MFL y Fantrax usa la página **Importa tu liga**: la misma sesión, el mismo avance y las mismas actualizaciones de tu clasificación que aquí.',
    help_sleeper: 'Escribe tu **usuario de Sleeper**, no tu nombre visible. En la app de Sleeper: ~Profile → username~, debajo de tu avatar.',
    help_sleeper2:
      'Buscamos tu cuenta en la API pública de Sleeper e importamos el historial de tus ligas a tu cuenta de AllFantasy para calcular tu nivel y tus estadísticas.',
    help_espn:
      '**Id de la liga en ESPN**: abre tu liga en un navegador de computadora. La dirección se parece a `fantasy.espn.com/football/league/123456`; el número es el id de la liga.',
    help_espn2: 'Debes poder entrar en esa liga con la cuenta que usas en AllFantasy cuando la importación te lo pida.',
    help_yahoo:
      '**Clave de la liga en Yahoo**: está en la dirección de la liga o en la página de herramientas de la API de Fantasy, por ejemplo `414.l.123456` (juego · l · id de la liga).',
    help_yahoo2: 'Usa la clave de la temporada que quieras tomar como base; la importación comprueba que tengas acceso.',
    help_mfl:
      '**MyFantasyLeague**: necesitas el ~id de tu liga~ y muchas veces una sesión iniciada (cookie del sitio o clave de API), según el proceso.',
    help_mfl2: 'El id de la liga está en la dirección de MFL o en los ajustes de la liga. La página de importación se conecta por la vía que admite MFL.',
    help_fantrax: '**Fantrax**: usa tu ~nombre de usuario~ o el identificador que te pida la importación (cambia según el deporte).',
    help_fantrax2: 'La página de importación comprueba lo que escribes y calcula tu nivel de la misma forma.',
    help_fleaflicker: '**Fleaflicker**: el ~id de tu liga~ aparece en la dirección de la liga en fleaflicker.com.',
    help_fleaflicker2:
      'La importación automática de Fleaflicker todavía se está activando; mira el estado en Ajustes → Importar temporadas pasadas, o usa la página de importación cuando tu cuenta ya pueda.',
    help_none: 'No hay instrucciones de importación para esta plataforma.',
  },
})
