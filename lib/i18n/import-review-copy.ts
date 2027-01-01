/**
 * English and Spanish for the import review step (the last screen before a league is created).
 *
 * Three groups, by who writes the sentence:
 *  - `reviewWords*`: what the SERVER writes into the review (warnings, settings, changes). It sends the
 *    English in the fields every reader already uses and the Spanish beside it as `es`, so the reader can
 *    change language without asking the platform again. `reviewText` picks the side.
 *  - `importReviewPanel`: the review panel's own labels.
 *  - `importReviewStep` (./import-review-step-copy.ts): everything around the panel on that step.
 *
 * ⚠ A SENTENCE THAT TELLS SOMEONE TO PRESS THE REFRESH BUTTON TAKES ITS NAME FROM `importCopy`. These
 * sentences once said "re-run the import" while the button beside them said "Refresh preview".
 *
 * ⚠ SPANISH SAYS «reclamos», NEVER «waivers», the same rule as lib/i18n/league-rules-copy.ts.
 */

import { enEsLanguage } from './bilingual'
import { importCopy } from './importMessages'
import { defineMessages } from './messages'

const REFRESH_EN = `“${importCopy(false).refreshPreview}”`
const REFRESH_ES = `«${importCopy(true).refreshPreview}»`

/** League types and roster spots, which the review names by their English label. */
const TERMS_ES: Record<string, string> = {
  Dynasty: 'Dinastía',
  Guillotine: 'Guilly',
  'Salary Cap': 'Tope salarial',
  'Salary cap': 'Tope salarial',
  Tournament: 'Torneo',
  'Pirate League': 'Liga Pirata',
  Pirate: 'Pirata',
  Bench: 'Banca',
  'Injured reserve': 'Lesionados (IR)',
  'IDP flex': 'Flex IDP',
}

export function importReviewTerm(english: string, language: string | null | undefined): string {
  return enEsLanguage(language) === 'es' ? TERMS_ES[english] ?? english : english
}

// ── What the server writes ───────────────────────────────────────────────────────────────────

export type ReviewScoringKind = 'full' | 'half' | 'standard' | 'points' | 'categories' | 'ppr' | 'unknown'

const reviewWordsEn = {
  noTeams: (platform: string) => ({
    title: 'No teams came across',
    detail: `${platform} did not return any teams for this league. Press ${REFRESH_EN}. If it still shows no teams, check that the league has been set up on ${platform}.`,
  }),
  fewerTeams: (imported: number, declared: number, platform: string) => ({
    title: `${imported} ${imported === 1 ? 'team' : 'teams'} imported, but ${platform} says the league has ${declared}`,
    detail: `${declared - imported} ${declared - imported === 1 ? 'team is' : 'teams are'} missing — usually seats nobody has joined yet. AF will create the league with ${imported} ${imported === 1 ? 'team' : 'teams'}; you can invite more managers afterwards.`,
  }),
  noOwner: (team: string) => ({
    title: `${team || 'A team'} has no owner`,
    detail: 'Nobody is managing this team on the source platform. AF will import it as an open team you can invite someone to claim. Add an owner name now if you know who it is.',
  }),
  noTeamName: () => ({
    title: 'A team has no name',
    detail: 'AF will show the owner’s name instead. Type a team name if you want one.',
  }),
  rosterNotRead: (team: string, platform: string) => ({
    title: `We could not read ${team || 'one team'}’s roster`,
    detail: `${platform} did not answer for this roster. Press ${REFRESH_EN} to try again. If AF already has this league, the roster it has now is kept rather than emptied.`,
  }),
  rosterOver: (team: string, active: number, allowed: number) => ({
    title: `${team || 'A team'} has ${active} active players; the league allows ${allowed}`,
    detail: 'IR and taxi players are excluded from this limit. All players are included in the copy. Check the roster settings before making moves.',
  }),
  /** `names`: the first few teams, '' for one with no name. `more`: how many are not listed. */
  rosterOpen: (count: number, names: string[], more: number, allowed: number) => ({
    title: `${count} ${count === 1 ? 'team has' : 'teams have'} open roster spots`,
    detail: `${names.map((n) => n || 'An unnamed team').join(', ')}${more > 0 ? ` and ${more} more` : ''} ${count === 1 ? 'has' : 'have'} fewer than ${allowed} active players, excluding IR and taxi slots. That is normal after drops; it only matters if a roster should be full.`,
  }),
  matchingUnchecked: () => ({
    title: 'Player matching was not checked',
    detail: `AF could not confirm every player against its database this time. The import still works; press ${REFRESH_EN} to check again.`,
  }),
  playersUnmatched: (count: number) => ({
    title: `${count} ${count === 1 ? 'player' : 'players'} could not be matched to AF’s player database`,
    detail: 'They will still appear on rosters, but without projections, values or news until they are matched. Search for the right player below, or leave them for now.',
  }),
  unsupportedSlots: (slots: string[], leagueType: string) => ({
    title: `AF does not support ${slots.length === 1 ? 'this lineup spot' : 'these lineup spots'} yet: ${slots.join(', ')}`,
    detail: `AF will use its standard ${leagueType} lineup for ${slots.length === 1 ? 'that spot' : 'those spots'}. You can adjust lineup spots in League Settings after the import.`,
  }),
  unsupportedConcept: (concept: string) => ({
    title: `AF does not run “${concept || 'this format'}” leagues yet`,
    detail: 'AF will run it as a standard redraft league. Your teams, rosters and scoring still come across; change the league type in League Settings if a closer one exists.',
  }),
  specialtyPartial: (leagueType: string, platform: string) => ({
    title: `${leagueType} rules may not all come across`,
    detail: `${platform} does not share every ${leagueType} rule. Teams and rosters import normally; check the format rules in League Settings after the import.`,
  }),
  scoringAssumed: () => ({
    title: 'AF could not read the scoring type',
    detail: 'AF will use Half PPR (0.5 points per catch) until you change it in League Settings. Check it before your first matchup.',
  }),
  scoringCollision: (rules: string[]) => ({
    title: 'Some scoring rules had two different values',
    detail: `AF kept the last value${rules.length ? ` for ${rules.slice(0, 5).join(', ')}` : ''}. Confirm ${rules.length === 1 ? 'it' : 'them'} in League Settings.`,
  }),
  unknownPlayer: (id: string): string => `Unknown player (${id})`,

  // Settings rows
  format: 'Format',
  pointsPerCatch: 'Points per catch',
  superflex: 'Superflex',
  tePremium: 'TE premium',
  scoringRules: 'Scoring rules imported',
  regularSeason: 'Regular season',
  matchupWeeks: 'Matchup weeks imported',
  playoffTeams: 'Playoff teams',
  playoffsStart: 'Playoffs start',
  tradeDeadline: 'Trade deadline',
  draftPicks: 'Draft picks imported',
  tradedPicks: 'Traded future picks',
  keepersPerTeam: 'Keepers per team',
  waivers: 'Waivers',
  taxiSpots: 'Taxi spots',
  scoring: {
    full: 'Full PPR (1 point per catch)',
    half: 'Half PPR (0.5 points per catch)',
    standard: 'Standard (no points per catch)',
    points: 'Points',
    categories: 'Categories',
    ppr: 'PPR',
    unknown: 'Not reported by the platform',
  } as Record<ReviewScoringKind, string>,
  yesNo: (v: boolean | undefined): string => (v === undefined ? 'Unknown' : v ? 'Yes' : 'No'),
  weeks: (n: number): string => `${n} ${n === 1 ? 'week' : 'weeks'}`,
  week: (n: number): string => `Week ${n}`,
  noScoringRules: 'None — AF defaults will be used',
  noneYet: 'None yet',
  none: 'None',
  playoffTeamsUnknown: 'Not reported — AF default will be used',
  keepersUnknown: 'Not reported — set it in League Settings',
  faab: (budget: number | null | undefined): string => `FAAB${budget ? ` ($${budget} budget)` : ''}`,
  waiverType: (type: string): string => type.replace(/_/g, ' '),

  // Changes since the last import
  leagueSize: 'League size',
  scoringType: 'Scoring type',
  regularSeasonWeeks: 'Regular season weeks',
  dynasty: 'Dynasty',
  lineupSpots: 'Lineup spots',
  settingValue: (v: unknown): string =>
    v === null || v === undefined || v === '' ? 'not set' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v),
  spots: (before: number, after: number): string => `${before} → ${after} spots`,
  newTeam: 'New team',
  renamedFrom: (name: string): string => `Renamed from “${name}”`,
  ownerChanged: (before: string, after: string): string => `Owner changed from ${before} to ${after}`,
  teamGone: 'No longer in the source league — AF will archive it, not delete it',
  addedTo: (team: string): string => `Added to ${team}`,
  droppedFrom: (team: string): string => `Dropped from ${team}`,
  player: (id: string): string => `Player ${id}`,
}

type ReviewWords = typeof reviewWordsEn

const WAIVER_TYPES_ES: Record<string, string> = {
  rolling: 'Orden rotativo',
  reverse_standings: 'Clasificación inversa',
  priority: 'Por prioridad',
}

/** A changed scoring type arrives as the platform's own code. */
const SETTING_VALUES_ES: Record<string, string> = {
  half: 'Medio PPR',
  half_ppr: 'Medio PPR',
  ppr: 'PPR',
  standard: 'Estándar',
  points: 'Puntos',
  categories: 'Categorías',
}

const reviewWordsEs: ReviewWords = {
  noTeams: (platform) => ({
    title: 'No llegó ningún equipo',
    detail: `${platform} no envió ningún equipo de esta liga. Pulsa ${REFRESH_ES}. Si sigue sin aparecer ninguno, comprueba que la liga esté configurada en ${platform}.`,
  }),
  fewerTeams: (imported, declared, platform) => ({
    title: `${imported} ${imported === 1 ? 'equipo importado' : 'equipos importados'}, pero ${platform} indica que la liga tiene ${declared}`,
    detail: `${declared - imported === 1 ? 'Falta 1 equipo' : `Faltan ${declared - imported} equipos`}: suelen ser puestos que nadie ha ocupado todavía. AllFantasy creará la liga con ${imported} ${imported === 1 ? 'equipo' : 'equipos'}; después podrás invitar a más mánagers.`,
  }),
  noOwner: (team) => ({
    title: `${team || 'Un equipo'} no tiene mánager`,
    detail: 'Nadie dirige este equipo en la plataforma de origen. AllFantasy lo importará como equipo libre y podrás invitar a alguien a ocuparlo. Si sabes quién es, escribe su nombre ahora.',
  }),
  noTeamName: () => ({
    title: 'Un equipo no tiene nombre',
    detail: 'AllFantasy mostrará el nombre del mánager. Escribe un nombre de equipo si quieres uno.',
  }),
  rosterNotRead: (team, platform) => ({
    title: `No pudimos leer la plantilla de ${team || 'un equipo'}`,
    detail: `${platform} no respondió para esta plantilla. Pulsa ${REFRESH_ES} para intentarlo de nuevo. Si AllFantasy ya tiene esta liga, se conserva la plantilla actual y no se vacía.`,
  }),
  rosterOver: (team, active, allowed) => ({
    title: `${team || 'Un equipo'} tiene ${active} jugadores activos; la liga permite ${allowed}`,
    detail: 'Este límite no cuenta a los jugadores en IR (lista de lesionados) ni en taxi. La copia incluye a todos los jugadores. Revisa los ajustes de la plantilla antes de hacer movimientos.',
  }),
  rosterOpen: (count, names, more, allowed) => ({
    title: `${count} ${count === 1 ? 'equipo tiene' : 'equipos tienen'} puestos libres en la plantilla`,
    detail: `${names.map((n) => n || 'Un equipo sin nombre').join(', ')}${more > 0 ? ` y ${more} más` : ''} ${count === 1 ? 'tiene' : 'tienen'} menos de ${allowed} jugadores activos, sin contar los puestos de IR y taxi. Es normal después de soltar jugadores; solo importa si una plantilla debería estar completa.`,
  }),
  matchingUnchecked: () => ({
    title: 'No se comprobaron los jugadores',
    detail: `Esta vez AllFantasy no pudo confirmar a todos los jugadores en su base de datos. La importación funciona igual; pulsa ${REFRESH_ES} para comprobarlos de nuevo.`,
  }),
  playersUnmatched: (count) => ({
    title: `${count} ${count === 1 ? 'jugador no se encontró' : 'jugadores no se encontraron'} en la base de datos de AllFantasy`,
    detail: 'Seguirán en las plantillas, pero sin proyecciones, valores ni noticias hasta que se identifiquen. Busca abajo al jugador correcto o déjalo así por ahora.',
  }),
  unsupportedSlots: (slots, leagueType) => ({
    title: `AllFantasy aún no admite ${slots.length === 1 ? 'este puesto' : 'estos puestos'} de la alineación: ${slots.join(', ')}`,
    detail: `AllFantasy usará su alineación estándar de ${leagueType} para ${slots.length === 1 ? 'ese puesto' : 'esos puestos'}. Podrás cambiar los puestos en Ajustes de la liga después de importar.`,
  }),
  unsupportedConcept: (concept) => ({
    title: concept ? `AllFantasy aún no tiene ligas de tipo «${concept}»` : 'AllFantasy aún no tiene este tipo de liga',
    detail: 'AllFantasy la tratará como una liga redraft estándar. Tus equipos, plantillas y puntuación se importan igual; cambia el tipo de liga en Ajustes de la liga si hay uno más parecido.',
  }),
  specialtyPartial: (leagueType, platform) => ({
    title: `Quizá no lleguen todas las reglas de ${leagueType}`,
    detail: `${platform} no comparte todas las reglas de ${leagueType}. Los equipos y las plantillas se importan con normalidad; revisa las reglas en Ajustes de la liga después de importar.`,
  }),
  scoringAssumed: () => ({
    title: 'No pudimos leer el tipo de puntuación',
    detail: 'AllFantasy usará Medio PPR (0.5 puntos por recepción) hasta que lo cambies en Ajustes de la liga. Compruébalo antes de tu primer partido.',
  }),
  scoringCollision: (rules) => ({
    title: 'Algunas reglas de puntuación tenían dos valores distintos',
    detail: `AllFantasy conservó el último valor${rules.length ? ` de ${rules.slice(0, 5).join(', ')}` : ''}. Confírmalo en Ajustes de la liga.`,
  }),
  unknownPlayer: (id) => `Jugador desconocido (${id})`,

  format: 'Formato',
  pointsPerCatch: 'Puntos por recepción',
  superflex: 'Superflex',
  tePremium: 'TE premium',
  scoringRules: 'Reglas de puntuación importadas',
  regularSeason: 'Temporada regular',
  matchupWeeks: 'Semanas de partidos importadas',
  playoffTeams: 'Equipos en playoffs',
  playoffsStart: 'Inicio de los playoffs',
  tradeDeadline: 'Límite de intercambios',
  draftPicks: 'Selecciones del draft importadas',
  tradedPicks: 'Selecciones futuras intercambiadas',
  keepersPerTeam: 'Retenidos por equipo',
  waivers: 'Reclamos',
  taxiSpots: 'Puestos de taxi',
  scoring: {
    full: 'PPR completo (1 punto por recepción)',
    half: 'Medio PPR (0.5 puntos por recepción)',
    standard: 'Estándar (sin puntos por recepción)',
    points: 'Puntos',
    categories: 'Categorías',
    ppr: 'PPR',
    unknown: 'La plataforma no lo indica',
  },
  yesNo: (v) => (v === undefined ? 'Sin datos' : v ? 'Sí' : 'No'),
  weeks: (n) => `${n} ${n === 1 ? 'semana' : 'semanas'}`,
  week: (n) => `Semana ${n}`,
  noScoringRules: 'Ninguna: se usarán las de AllFantasy',
  noneYet: 'Ninguna todavía',
  none: 'Ninguna',
  playoffTeamsUnknown: 'Sin datos: se usará el valor de AllFantasy',
  keepersUnknown: 'Sin datos: indícalo en Ajustes de la liga',
  faab: (budget) => `FAAB${budget ? ` (presupuesto de $${budget})` : ''}`,
  waiverType: (type) => WAIVER_TYPES_ES[type.toLowerCase()] ?? type.replace(/_/g, ' '),

  leagueSize: 'Número de equipos',
  scoringType: 'Tipo de puntuación',
  regularSeasonWeeks: 'Semanas de temporada regular',
  dynasty: 'Dinastía',
  lineupSpots: 'Puestos de la plantilla',
  settingValue: (v) =>
    v === null || v === undefined || v === '' ? 'sin definir' : typeof v === 'boolean' ? (v ? 'sí' : 'no') : SETTING_VALUES_ES[String(v).toLowerCase()] ?? String(v),
  spots: (before, after) => `${before} → ${after} puestos`,
  newTeam: 'Equipo nuevo',
  renamedFrom: (name) => `Antes se llamaba «${name}»`,
  ownerChanged: (before, after) => `Cambió de mánager: antes ${before}, ahora ${after}`,
  teamGone: 'Ya no está en la liga de origen: AllFantasy lo archivará, no lo eliminará',
  addedTo: (team) => `Se unió a ${team}`,
  droppedFrom: (team) => `Salió de ${team}`,
  player: (id) => `Jugador ${id}`,
}

/**
 * One piece of review text in both languages: English in its usual fields, Spanish under `es`.
 * `term` puts a league type or roster spot named inside the sentence into the same language.
 */
export function inBothLanguages<T extends object>(
  write: (words: ReviewWords, term: (english: string) => string) => T,
): T & { es: T } {
  return {
    ...write(reviewWordsEn, (english) => english),
    es: write(reviewWordsEs, (english) => importReviewTerm(english, 'es')),
  }
}

/** A review item in the reader's language. One from an older server has only its English, and keeps it. */
export function reviewText<T extends { es?: object }>(item: T, language: string | null | undefined): T {
  return item.es && enEsLanguage(language) === 'es' ? { ...item, ...item.es } : item
}

// ── The review panel ─────────────────────────────────────────────────────────────────────────

export const importReviewPanel = defineMessages({
  en: {
    title: 'Review your import',
    platform: 'Platform',
    season: 'Season',
    leagueType: 'League type',
    teams: 'Teams',
    notReported: 'Not reported',
    outOf: (n: number, total: number): string => `${n} of ${total}`,
    needsLook: 'Needs a look',
    open: (n: number): string => `${n} open`,
    fixedCount: (n: number): string => `${n} fixed`,
    fixed: 'Fixed',
    blocking: 'Must fix',
    warning: 'Warning',
    info: 'FYI',
    ownerNameOptional: 'Owner name (optional)',
    ownerNameFor: (team: string): string => `Owner name for ${team || 'team'}`,
    teamName: 'Team name',
    teamNameFor: (team: string): string => `Team name for ${team || 'team'}`,
    team: 'Team',
    owner: 'Owner',
    ownerFor: (team: string): string => `Owner for ${team || 'team'}`,
    noOwner: 'No owner — open team',
    rosterNotRead: 'Roster not read',
    players: (n: number): string => `${n} players`,
    active: (n: number): string => `${n} active`,
    matchedTo: 'Matched to',
    undo: 'Undo',
    showFewer: 'Show fewer',
    showAll: (n: number): string => `Show all ${n}`,
    searchFor: (name: string): string => (name ? `Search for ${name}` : 'Search AF players'),
    searchLabel: (name: string): string => `Search AF players${name ? ` for ${name}` : ''}`,
    searching: 'Searching…',
    noPlayersFound: 'No players found.',
    searchTooFast: 'Searching too fast — wait a moment.',
    searchDown: 'Search is unavailable right now.',
    matchingPlayers: 'Matching players',
    player: 'Player',
    position: 'Pos',
    slot: 'Slot',
    matched: 'Matched',
    starter: 'Starter',
    bench: 'Bench',
    ir: 'IR',
    taxi: 'Taxi',
    unmatched: 'Unmatched',
    unmatchedHelp: 'Not matched to AF’s player database',
    emptyRoster: 'No players on this roster.',
    scoring: 'Scoring',
    rosterSlots: 'Roster slots',
    noRosterSlots: 'Not reported — AF’s standard lineup will be used.',
    schedule: 'Schedule & playoffs',
    draft: 'Draft, keepers & waivers',
    notImported: 'Did not come across',
    notImportedMissing: 'not available',
    notImportedPartial: 'partial',
    notImportedHelp: (platform: string): string =>
      `These are not shared by ${platform}, or only partly. Everything else above will be imported.`,
    acknowledge: (warnings: number): string =>
      `I’ve reviewed the ${warnings === 1 ? 'warning' : 'warnings'} above and want to import anyway. I can fix the rest in League Settings.`,
    importing: 'Importing…',
    confirm: 'Confirm and import',
    back: 'Back',
    fixFirst: `Fix the problem marked “must fix” above, or press ${REFRESH_EN} to check again.`,
    tickFirst: 'Tick the box above to confirm you’ve read the warnings.',
    changes: (when: string | null): string => `Changes since your last import${when ? ` (${when})` : ''}`,
    noChanges: 'Nothing has changed — confirming will refresh the same data.',
    playersAdded: (n: number): string => `${n} players added`,
    playersDropped: (n: number): string => `${n} dropped`,
    teamChanges: (n: number): string => `${n} team changes`,
    settingsChanged: (n: number): string => `${n} settings changed`,
    nothingOverwritten: 'Nothing is overwritten until you confirm.',
    showDetails: 'Show details',
    hideDetails: 'Hide details',
  },
  es: {
    title: 'Revisa la importación',
    platform: 'Plataforma',
    season: 'Temporada',
    leagueType: 'Tipo de liga',
    teams: 'Equipos',
    notReported: 'Sin datos',
    outOf: (n: number, total: number): string => `${n} de ${total}`,
    needsLook: 'Por revisar',
    open: (n: number): string => `${n} ${n === 1 ? 'pendiente' : 'pendientes'}`,
    fixedCount: (n: number): string => `${n} ${n === 1 ? 'corregido' : 'corregidos'}`,
    fixed: 'Corregido',
    blocking: 'Por corregir',
    warning: 'Aviso',
    info: 'Nota',
    ownerNameOptional: 'Mánager (opcional)',
    ownerNameFor: (team: string): string => `Nombre del mánager de ${team || 'este equipo'}`,
    teamName: 'Nombre del equipo',
    teamNameFor: (team: string): string => (team ? `Nombre del equipo ${team}` : 'Nombre del equipo'),
    team: 'Equipo',
    owner: 'Mánager',
    ownerFor: (team: string): string => `Mánager de ${team || 'este equipo'}`,
    noOwner: 'Libre, sin mánager',
    rosterNotRead: 'Plantilla no leída',
    players: (n: number): string => `${n} ${n === 1 ? 'jugador' : 'jugadores'}`,
    active: (n: number): string => `${n} ${n === 1 ? 'activo' : 'activos'}`,
    matchedTo: 'Identificado como',
    undo: 'Deshacer',
    showFewer: 'Ver menos',
    showAll: (n: number): string => `Ver los ${n}`,
    searchFor: (name: string): string => (name ? `Buscar a ${name}` : 'Buscar jugadores'),
    searchLabel: (name: string): string => `Buscar jugadores${name ? ` para ${name}` : ''}`,
    searching: 'Buscando…',
    noPlayersFound: 'No se encontraron jugadores.',
    searchTooFast: 'Demasiadas búsquedas seguidas. Espera un momento.',
    searchDown: 'La búsqueda no está disponible ahora.',
    matchingPlayers: 'Jugadores encontrados',
    player: 'Jugador',
    position: 'Pos.',
    slot: 'Puesto',
    matched: 'Identificado',
    starter: 'Titular',
    bench: 'Banca',
    ir: 'IR',
    taxi: 'Taxi',
    unmatched: 'Sin identificar',
    unmatchedHelp: 'No está en la base de datos de jugadores de AllFantasy',
    emptyRoster: 'No hay jugadores en esta plantilla.',
    scoring: 'Puntuación',
    rosterSlots: 'Puestos de la plantilla',
    noRosterSlots: 'Sin datos: se usará la alineación estándar de AllFantasy.',
    schedule: 'Calendario y playoffs',
    draft: 'Draft, retenidos y reclamos',
    notImported: 'No se importó',
    notImportedMissing: 'no disponible',
    notImportedPartial: 'incompleto',
    notImportedHelp: (platform: string): string =>
      `${platform} no comparte estos datos, o solo una parte. Todo lo demás se importará.`,
    acknowledge: (warnings: number): string =>
      `Revisé ${warnings === 1 ? 'el aviso' : 'los avisos'} de arriba y quiero importar de todos modos. Puedo corregir el resto en Ajustes de la liga.`,
    importing: 'Importando…',
    confirm: 'Confirmar e importar',
    back: 'Atrás',
    fixFirst: `Soluciona arriba el problema marcado «por corregir» o pulsa ${REFRESH_ES} para comprobarlo de nuevo.`,
    tickFirst: 'Marca la casilla de arriba para confirmar que leíste los avisos.',
    changes: (when: string | null): string => `Cambios desde tu última importación${when ? ` (${when})` : ''}`,
    noChanges: 'No ha cambiado nada: al confirmar se actualizarán los mismos datos.',
    playersAdded: (n: number): string => `${n} ${n === 1 ? 'jugador añadido' : 'jugadores añadidos'}`,
    playersDropped: (n: number): string => `${n} ${n === 1 ? 'baja' : 'bajas'}`,
    teamChanges: (n: number): string => `${n} ${n === 1 ? 'cambio' : 'cambios'} en equipos`,
    settingsChanged: (n: number): string => `${n} ${n === 1 ? 'ajuste cambiado' : 'ajustes cambiados'}`,
    nothingOverwritten: 'No se sobrescribe nada hasta que confirmes.',
    showDetails: 'Ver detalles',
    hideDetails: 'Ocultar detalles',
  },
})
