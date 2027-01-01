/**
 * English and Spanish for everything around the review panel on the import review step: the league-type,
 * other-half and rookie-draft questions, the team choice, what comes across, ESPN's checks and the buttons.
 * The panel itself and the server's sentences are in ./import-review-copy.ts.
 */

import type { ImportCoverageKey } from '@/lib/league-import/types'
import { defineMessages } from './messages'

export type CoverageState = 'full' | 'partial' | 'missing' | 'pending'

/** What each part of a league is called, and the ending Spanish adjectives take after it. */
const COVERAGE_ES: Record<ImportCoverageKey, { name: string; ending: string }> = {
  leagueSettings: { name: 'ajustes de la liga', ending: 'os' },
  currentRosters: { name: 'plantillas', ending: 'as' },
  historicalRosterSnapshots: { name: 'plantillas anteriores', ending: 'as' },
  scoringSettings: { name: 'reglas de puntuación', ending: 'as' },
  playoffSettings: { name: 'ajustes de playoffs', ending: 'os' },
  currentStandings: { name: 'clasificación', ending: 'a' },
  currentSchedule: { name: 'calendario', ending: 'o' },
  draftHistory: { name: 'resultados del draft', ending: 'os' },
  tradeHistory: { name: 'historial de intercambios', ending: 'o' },
  previousSeasons: { name: 'temporadas anteriores', ending: 'as' },
  playerIdentityMap: { name: 'identificación de jugadores', ending: 'a' },
}

/** "a, b y c", with "e" before an i sound: "calendario e historial de intercambios". */
function listEs(keys: readonly ImportCoverageKey[]): string {
  const names = keys.map((k) => COVERAGE_ES[k].name)
  const last = names.at(-1) ?? ''
  return names.length < 2 ? last : `${names.slice(0, -1).join(', ')} ${/^h?i/i.test(last) ? 'e' : 'y'} ${last}`
}

const COVERAGE_STATE_EN: Record<CoverageState, string> = {
  pending: 'Loads after import',
  full: 'Included',
  partial: 'Partial',
  missing: 'Not included',
}

export const importReviewStep = defineMessages({
  en: {
    previewOnly: 'Preview only',
    ready: 'Ready to import',
    back: 'Back',

    // What comes across
    /** The server writes this sentence in English; other languages write their own from the same facts. */
    coverageSentence: (
      english: string | null,
      _missing: readonly ImportCoverageKey[],
      _partial: readonly ImportCoverageKey[],
      _platform: string,
    ): string => english ?? '',
    coverageName: (_key: ImportCoverageKey, english: string): string => english,
    coverageNames: (_keys: readonly ImportCoverageKey[], english: string): string => english,
    notAvailable: 'Not available:',
    partial: 'Partial:',
    tallyIncluded: (n: number): string => `${n} included`,
    tallyPending: (n: number): string => `${n} after import`,
    tallyPartial: (n: number): string => `${n} partial`,
    tallyMissing: (n: number): string => `${n} not available`,
    coverageList: 'What this import brings across',
    coverageState: (state: CoverageState, _key: ImportCoverageKey): string => COVERAGE_STATE_EN[state],
    thisSeason: (n: number): string => `${n} this season`,
    priorSeasons: (n: number): string => `${n} prior seasons`,

    // ESPN: who runs this league?
    whoRunsIt: 'Who’s the commissioner of this league on ESPN?',
    runByEspn: 'ESPN runs it',
    runByEspnHelp: 'A public league you joined on ESPN. Pick your team — no ESPN sign-in needed.',
    runByMember: 'Someone else in the league',
    runByMemberHelp: 'Pick your team — no ESPN sign-in needed. Your commissioner can connect later.',
    runByMe: "I'm the commissioner",
    runByMeHelp: 'Connect ESPN once so we can confirm it. That unlocks invites and assigning teams.',
    connectEspnAbove:
      'Connect ESPN above so we can confirm you run this league — it takes about two minutes on a computer. Then press Import: you’ll get invites, team assignments and the commissioner tools.',
    alreadySetUp: 'Your commissioner already set this league up on AllFantasy.',
    confirmToJoin: 'Confirm which team is yours and you’ll join their league on your own team.',

    // Which team is yours?
    whichTeam: 'Which team is yours?',
    pickEspnTeam:
      'Pick yours and it shows up as yours on AllFantasy. If someone already claimed it, connecting ESPN proves it’s yours and moves it to you.',
    pickTeam: (platform: string): string =>
      `${platform} doesn’t tell us which team you manage. Pick yours so this league shows up as yours on AllFantasy.`,
    searchTeams: 'Search teams',
    searchTeamsHint: 'Search by team or manager name',
    noTeamMatches: (term: string): string => `No team matches “${term}”. Try the manager’s name, or clear the search.`,
    commissionerTeam: 'Commissioner — connect ESPN',
    commissionerTeamHelp: 'Commissioner team: connect ESPN to claim it',
    yourTeam: 'Your team',
    thisIsMyTeam: 'This is my team',

    imTheCommissioner: (platform: string): string =>
      `I’m the commissioner of this league on ${platform}. You’ll get the commissioner tools here.`,

    // The import button, which names what is still missing
    answerFirst: 'Answer the question first',
    connectEspnFirst: 'Connect ESPN first',
    pickTeamFirst: 'Pick your team first',
    confirmTeamFirst: 'Confirm your team first',

    // What we read / what we never do
    whatWeRead: 'What we read',
    whatWeReadLabel: 'What we read from your league',
    whatWeReadHelp:
      'Everything AllFantasy shows you is built from these. We re-read them on a schedule so your numbers stay current — and we read nothing else.',
    whatWeReadList: 'Teams · rosters · matchups · scoring settings · past seasons',
    whatWeNeverDo: 'What we never do',
    whatWeNeverDoList: 'Set lineups · make trades · post in chat · ask for your platform password',

    // League type
    leagueType: 'League type',
    detected: (type: string): string => `Detected: ${type}`,
    typeChosen: 'We’ll set the league up as this type.',
    typeHelp:
      'Read from the platform and the league’s name. Wrong? Pick the right one — Sleeper can’t mark a league as devy or Campus to Canton.',
    teamCount: (n: number): string => `${n} teams`,
    playoffTeamCount: (n: string): string => `${n} playoff teams`,

    // The other half of a C2C or devy league
    whereIsHalf: (half: 'pro' | 'college'): string => `Where’s the ${half} half?`,
    halfHelp: 'Link the two leagues and every manager sees one league, with both rosters and both scores.',
    halfLoading: 'Looking for your leagues…',
    halfFailed: 'We couldn’t load your leagues. You can still link them later from Connect leagues.',
    halfLabel: (half: 'pro' | 'college'): string => `The ${half} half`,
    halfEmpty: (half: 'pro' | 'college'): string => `None of your ${half} leagues on AllFantasy are free to link.`,
    halfLater: 'It’s not on AllFantasy yet',
    halfLaterHelp: 'Import it next, from any platform. We’ll link the two.',
    halfNone: 'There’s no other half',

    // The rookie draft
    rookieDone: (platform: string, season: number | null): string =>
      `${platform} says your ${season ? `${season} ` : ''}rookie draft is done.`,
    rookieNotDone: (platform: string, season: number | null): string =>
      `${platform} says your ${season ? `${season} ` : ''}rookie draft hasn’t happened yet, so this year’s picks stay on the board.`,
    rookieQuestion: (season: number | null): string => `Have you had your ${season ? `${season} ` : ''}rookie draft?`,
    rookieYes: 'Yes, it’s done',
    rookieNo: 'Not yet',
    rookieYesHelp: 'This year’s picks are marked used. Your picks start with next year’s draft.',
    rookieNoHelp: 'This year’s picks stay on the board until the draft.',
    rookieAskHelp: (platform: string): string =>
      `${platform} doesn’t say. Your answer decides whether this year’s picks are still on the board.`,
  },
  es: {
    previewOnly: 'Solo vista previa',
    ready: 'Lista para importar',
    back: 'Atrás',

    coverageSentence: (
      english: string | null,
      missing: readonly ImportCoverageKey[],
      partial: readonly ImportCoverageKey[],
      platform: string,
    ): string => {
      const incomplete = partial.length > 0 ? `Llegó incompleto: ${listEs(partial)}.` : ''
      if (missing.length > 0) return `Todavía no pudimos traer de ${platform}: ${listEs(missing)}. ${incomplete}`.trim()
      return incomplete ? `Importada desde ${platform}. ${incomplete}` : english ?? ''
    },
    coverageName: (key: ImportCoverageKey, _english: string): string =>
      COVERAGE_ES[key].name.charAt(0).toUpperCase() + COVERAGE_ES[key].name.slice(1),
    coverageNames: (keys: readonly ImportCoverageKey[], _english: string): string =>
      keys.map((k) => COVERAGE_ES[k].name).join(', '),
    notAvailable: 'No disponible:',
    partial: 'Incompleto:',
    tallyIncluded: (n: number): string => `${n} ${n === 1 ? 'incluido' : 'incluidos'}`,
    tallyPending: (n: number): string => `${n} después de importar`,
    tallyPartial: (n: number): string => `${n} ${n === 1 ? 'incompleto' : 'incompletos'}`,
    tallyMissing: (n: number): string => `${n} no ${n === 1 ? 'disponible' : 'disponibles'}`,
    coverageList: 'Qué incluye esta importación',
    coverageState: (state: CoverageState, key: ImportCoverageKey): string => {
      const { ending } = COVERAGE_ES[key]
      if (state === 'pending') return 'Después de importar'
      if (state === 'full') return `Incluid${ending}`
      return state === 'partial' ? `Incomplet${ending}` : `No incluid${ending}`
    },
    thisSeason: (n: number): string => `${n} esta temporada`,
    priorSeasons: (n: number): string => `${n} ${n === 1 ? 'temporada anterior' : 'temporadas anteriores'}`,

    whoRunsIt: '¿Quién es el comisionado de esta liga en ESPN?',
    runByEspn: 'La dirige ESPN',
    runByEspnHelp: 'Una liga pública a la que te uniste en ESPN. Elige tu equipo; no hace falta iniciar sesión en ESPN.',
    runByMember: 'Otra persona de la liga',
    runByMemberHelp: 'Elige tu equipo; no hace falta iniciar sesión en ESPN. Tu comisionado puede conectarse más tarde.',
    runByMe: 'Soy el comisionado',
    runByMeHelp: 'Conecta ESPN una vez para que podamos confirmarlo. Así podrás invitar y asignar equipos.',
    connectEspnAbove:
      'Conecta ESPN arriba para que podamos confirmar que diriges esta liga; toma unos dos minutos en una computadora. Después pulsa Importar: tendrás invitaciones, asignación de equipos y las herramientas de comisionado.',
    alreadySetUp: 'Tu comisionado ya configuró esta liga en AllFantasy.',
    confirmToJoin: 'Confirma cuál es tu equipo y te unirás a su liga con él.',

    whichTeam: '¿Cuál es tu equipo?',
    pickEspnTeam:
      'Elige el tuyo y aparecerá como tuyo en AllFantasy. Si alguien ya lo reclamó, al conectar ESPN demuestras que es tuyo y pasa a ti.',
    pickTeam: (platform: string): string =>
      `${platform} no nos dice qué equipo diriges. Elige el tuyo para que esta liga aparezca como tuya en AllFantasy.`,
    searchTeams: 'Buscar equipos',
    searchTeamsHint: 'Busca por equipo o mánager',
    noTeamMatches: (term: string): string =>
      `Ningún equipo coincide con «${term}». Prueba con el nombre del mánager o borra la búsqueda.`,
    commissionerTeam: 'Comisionado: conecta ESPN',
    commissionerTeamHelp: 'Equipo del comisionado: conecta ESPN para reclamarlo',
    yourTeam: 'Tu equipo',
    thisIsMyTeam: 'Este es mi equipo',

    imTheCommissioner: (platform: string): string =>
      `Soy el comisionado de esta liga en ${platform}. Aquí tendrás las herramientas de comisionado.`,

    answerFirst: 'Responde primero la pregunta',
    connectEspnFirst: 'Conecta primero ESPN',
    pickTeamFirst: 'Elige primero tu equipo',
    confirmTeamFirst: 'Confirma primero tu equipo',

    whatWeRead: 'Qué leemos',
    whatWeReadLabel: 'Qué leemos de tu liga',
    whatWeReadHelp:
      'Todo lo que te muestra AllFantasy sale de estos datos. Los volvemos a leer cada cierto tiempo para que tus números estén al día, y no leemos nada más.',
    whatWeReadList: 'Equipos · plantillas · partidos · ajustes de puntuación · temporadas anteriores',
    whatWeNeverDo: 'Lo que nunca hacemos',
    whatWeNeverDoList: 'Cambiar alineaciones · hacer intercambios · escribir en el chat · pedir la contraseña de tu plataforma',

    leagueType: 'Tipo de liga',
    detected: (type: string): string => `Detectado: ${type}`,
    typeChosen: 'Configuraremos la liga con este tipo.',
    typeHelp:
      'Lo leímos de la plataforma y del nombre de la liga. ¿No es correcto? Elige el que corresponda: Sleeper no puede marcar una liga como devy o Campus to Canton.',
    teamCount: (n: number): string => `${n} ${n === 1 ? 'equipo' : 'equipos'}`,
    playoffTeamCount: (n: string): string => `${n} en playoffs`,

    whereIsHalf: (half: 'pro' | 'college'): string =>
      `¿Dónde está la mitad ${half === 'pro' ? 'profesional' : 'universitaria'}?`,
    halfHelp: 'Vincula las dos ligas y cada mánager verá una sola liga, con las dos plantillas y los dos marcadores.',
    halfLoading: 'Buscando tus ligas…',
    halfFailed: 'No pudimos cargar tus ligas. Puedes vincularlas más tarde desde Conectar ligas.',
    halfLabel: (half: 'pro' | 'college'): string => `La mitad ${half === 'pro' ? 'profesional' : 'universitaria'}`,
    halfEmpty: (half: 'pro' | 'college'): string =>
      `Ninguna de tus ligas ${half === 'pro' ? 'profesionales' : 'universitarias'} en AllFantasy está libre para vincularse.`,
    halfLater: 'Todavía no está en AllFantasy',
    halfLaterHelp: 'Impórtala después, desde cualquier plataforma. Vincularemos las dos.',
    halfNone: 'No hay otra mitad',

    rookieDone: (platform: string, season: number | null): string =>
      `${platform} indica que tu draft de novatos${season ? ` de ${season}` : ''} ya terminó.`,
    rookieNotDone: (platform: string, season: number | null): string =>
      `${platform} indica que tu draft de novatos${season ? ` de ${season}` : ''} aún no se ha hecho, así que las selecciones de este año siguen disponibles.`,
    rookieQuestion: (season: number | null): string => `¿Ya hiciste tu draft de novatos${season ? ` de ${season}` : ''}?`,
    rookieYes: 'Sí, ya se hizo',
    rookieNo: 'Todavía no',
    rookieYesHelp: 'Las selecciones de este año quedan como usadas. Las tuyas empiezan con el draft del próximo año.',
    rookieNoHelp: 'Las selecciones de este año siguen disponibles hasta el draft.',
    rookieAskHelp: (platform: string): string =>
      `${platform} no lo indica. Tu respuesta decide si las selecciones de este año siguen disponibles.`,
  },
})

/** ESPN's team-code check, for a commissioner on a phone. ESPN's own menu names stay as ESPN writes them. */
export const espnTeamCode = defineMessages({
  en: {
    unreachable: 'Could not reach AllFantasy. Check your connection and try again.',
    notThere: (code: string): string =>
      `We don't see ${code} on any team in this league yet. ESPN can take a minute to update. Make sure you saved it, then check again.`,
    onYourPhone: 'On your phone?',
    lead: 'Confirm your team with a code instead. No cookies needed.',
    stepOpen: 'In the ESPN Fantasy app or on espn.com, open your team and edit its team info.',
    stepChange: 'Change your team’s abbreviation to',
    stepSave: 'and save.',
    stepReturn: 'Come back here and tap Check. After your league is imported, you can change it back.',
    checking: 'Checking…',
    found: 'Found it',
    check: 'I set it — check',
    leaguePrivate: 'Your league is private,',
    leaguePrivateHelp: 'so ESPN won’t show it to us from a phone. Make it public, then check again:',
    publicOpen: 'On espn.com, open your league and go to LM Tools → League Settings → Basic Settings.',
    publicSet: 'Set “Make League Viewable to Public” to Yes and save.',
    publicCheck: 'Tap Check again.',
    keepPublic:
      'Keep it public. If it goes back to private, scores and rosters stop updating here until someone connects ESPN from a computer. Rather keep it private? Connect ESPN from a computer instead.',
    confirmed: (team: string | null): string => `Confirmed${team ? `: ${team}` : ''}. Loading your league…`,
  },
  es: {
    unreachable: 'No pudimos conectar con AllFantasy. Revisa tu conexión e inténtalo de nuevo.',
    notThere: (code: string): string =>
      `Todavía no vemos ${code} en ningún equipo de esta liga. ESPN puede tardar un minuto en actualizarse. Asegúrate de haberlo guardado y vuelve a comprobar.`,
    onYourPhone: '¿Estás en el celular?',
    lead: 'Confirma tu equipo con un código. No necesitas cookies.',
    stepOpen: 'En la app ESPN Fantasy o en espn.com, abre tu equipo y edita sus datos.',
    stepChange: 'Cambia la abreviatura de tu equipo a',
    stepSave: 'y guarda.',
    stepReturn: 'Vuelve aquí y pulsa Comprobar. Cuando tu liga esté importada, puedes volver a cambiarla.',
    checking: 'Comprobando…',
    found: 'Encontrado',
    check: 'Ya lo puse: comprobar',
    leaguePrivate: 'Tu liga es privada,',
    leaguePrivateHelp: 'así que ESPN no nos la muestra desde un celular. Hazla pública y vuelve a comprobar:',
    publicOpen: 'En espn.com, abre tu liga y ve a LM Tools → League Settings → Basic Settings.',
    publicSet: 'Pon «Make League Viewable to Public» en Yes y guarda.',
    publicCheck: 'Pulsa Comprobar otra vez.',
    keepPublic:
      'Déjala pública. Si vuelve a ser privada, los marcadores y las plantillas dejarán de actualizarse aquí hasta que alguien conecte ESPN desde una computadora. ¿Prefieres que siga privada? Conecta ESPN desde una computadora.',
    confirmed: (team: string | null): string => `Confirmado${team ? `: ${team}` : ''}. Cargando tu liga…`,
  },
})

/**
 * Why a league can be seen but not imported yet. The server's gate writes these in English
 * (lib/league-import/commissionerGate.ts, checkEspn); `translateKnown` finds the sentence here.
 */
export const importBlockedReasons = defineMessages({
  en: {
    wrongAccount:
      'Your connected ESPN account has no team in this league. Reconnect ESPN with the account that has a team here — that step needs a desktop browser.',
    teamNotProven:
      'We could read this league, but not prove you have a team in it — that needs your ESPN account connected. Connect ESPN in Settings → Connected Accounts. That step needs a desktop browser once (it reads a cookie, and mobile browsers cannot); after that this league imports from any device.',
    connectFirst: 'Connect this account before importing this league.',
  },
  es: {
    wrongAccount:
      'Tu cuenta de ESPN conectada no tiene ningún equipo en esta liga. Vuelve a conectar ESPN con la cuenta que sí lo tiene; ese paso necesita un navegador de computadora.',
    teamNotProven:
      'Pudimos leer esta liga, pero no comprobar que tienes un equipo en ella: para eso necesitas conectar tu cuenta de ESPN. Conéctala en Ajustes → Cuentas conectadas. Ese paso necesita un navegador de computadora una sola vez (lee una cookie, y los navegadores de celular no pueden); después esta liga se importa desde cualquier dispositivo.',
    connectFirst: 'Conecta esta cuenta antes de importar esta liga.',
  },
})
