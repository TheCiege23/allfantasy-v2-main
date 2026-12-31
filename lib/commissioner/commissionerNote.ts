/**
 * The "Commissioner Update" note a settings save posts to league chat, in English and Spanish.
 *
 * The note is stored once, in English, for the whole league, and its changes are stored beside it. A
 * Spanish reader gets it built again from those changes, so notes already in the chat are covered too.
 * Pure and safe for the browser.
 *
 * Adding a setting to a note? Add its name, and any words it can hold, to the Spanish lists below:
 * `__tests__/commissioner/commissionerNote.test.ts` fails until you do.
 */
export type CommissionerChange = { field: string; oldValue: string; newValue: string }

export function commissionerNote(category: string, changes: readonly CommissionerChange[]): string {
  return [
    `⚙️ **Commissioner Update — ${category}**`,
    ...changes.map((change) => `• ${change.field}: ${change.oldValue} → ${change.newValue}`),
  ].join('\n')
}

const CATEGORY_ES: Record<string, string> = {
  'C2C Settings': 'Ajustes de C2C',
  'Devy Settings': 'Ajustes de devy',
  'Division Settings': 'Ajustes de divisiones',
  'League Dues Tracker': 'Seguimiento de cuotas de la liga',
  'League Renewal': 'Renovación de la liga',
  'Rookie Draft Settings': 'Ajustes del draft de novatos',
  'Roster Settings': 'Ajustes de plantilla',
  'Tribe Settings': 'Ajustes de tribus',
}

const FIELD_ES: Record<string, string> = {
  // Rookie draft
  'Rookie Draft Order Mode': 'Orden del draft de novatos',
  'Rookie Draft Auto-Order': 'Orden automático',
  'Rookie Lottery Format': 'Formato del sorteo',
  'Rookie Lottery Ranking': 'Orden de los equipos del sorteo',
  'Automatic rookie draft order': 'Orden automático del draft de novatos',
  'Rookie order: nonPlayoff': 'Orden de novatos, equipos sin playoffs',
  'Rookie order: playoff': 'Orden de novatos, equipos de playoffs',
  'Rookie order: withinRound': 'Orden de novatos, eliminados en la misma ronda',
  'Rookie order: notify after each playoff round': 'Orden de novatos, avisar después de cada ronda de playoffs',
  'Rookie order: post updates in league chat': 'Orden de novatos, publicar en el chat de la liga',
  // Divisions and tribes
  'Number of Divisions': 'Número de divisiones',
  'Number of Tribes': 'Número de tribus',
  'Division Names': 'Nombres de las divisiones',
  'Tribe Names': 'Nombres de las tribus',
  'Division playoff rule': 'Campeones de división en los playoffs',
  'Division schedule': 'Calendario de las divisiones',
  // Dues
  'Dues Tracking': 'Seguimiento de cuotas',
  'Dues Amount': 'Monto de la cuota',
  'Dues Due Date': 'Fecha límite de la cuota',
  'Dues Paid': 'Cuotas pagadas',
  // Renewal
  'League Dues': 'Cuota de la liga',
  'League Finder': 'Buscador de ligas',
  'League Type': 'Tipo de liga',
  'Members Removed': 'Miembros retirados',
  Playoffs: 'Playoffs',
  Season: 'Temporada',
  // Roster. Position codes (QB, WR, LF) are the same in both languages.
  'Roster Template': 'Modelo de plantilla',
  ACADEMY: 'Cantera',
  BENCH: 'Banca',
  BN: 'Banca (BN)',
  CAMPUS: 'Universitarios',
  DEVELOPMENT: 'Desarrollo',
  IL: 'Lesionados (IL)',
  'IL PLUS': 'Lesionados (IL+)',
  IR: 'Lesionados (IR)',
  'IR PLUS': 'Lesionados (IR+)',
  MINORS: 'Ligas menores',
  NA: 'No activos (NA)',
  PROSPECT: 'Prospectos',
  RESERVE: 'Reserva',
  RIGHTS: 'Derechos',
  YOUTH: 'Juveniles',
  // Devy and C2C
  'Startup draft format': 'Draft inicial',
  'Future draft format': 'Drafts futuros',
  'Active roster size': 'Tamaño de la plantilla activa',
  'Bench slots': 'Puestos de banca',
  'IR slots': 'Puestos de IR',
  'Taxi slots': 'Puestos de taxi',
  'Devy slots': 'Puestos devy',
  'Max devy per team': 'Máximo de devy por equipo',
  'Rookie-only taxi': 'Taxi solo para novatos',
  'Taxi allows non-rookies': 'Taxi para jugadores que no son novatos',
  'Taxi max experience (years)': 'Experiencia máxima en el taxi (años)',
  'Taxi lock deadline': 'Fecha límite del taxi',
  'Taxi return after promotion': 'Volver al taxi tras ascender',
  'Devy-to-rookie taxi eligible': 'Taxi para los devy que pasan a novatos',
  'Taxi points shown': 'Mostrar los puntos del taxi',
  'Taxi poaching': 'Robo de jugadores del taxi',
  'Freshmen eligible': 'Jugadores de primer año elegibles',
  'Auto-promote devy to rookie': 'Ascender devy a novato automáticamente',
  'Declaration year shown': 'Mostrar el año de declaración',
  'Rookie pick trading': 'Intercambio de selecciones de novatos',
  'Devy pick trading': 'Intercambio de selecciones devy',
  'When a devy player enters the NFL': 'Cuando un jugador devy llega a la NFL',
  'Scoring mode': 'Modo de puntuación',
  'Campus score weight': 'Peso del campus',
  'Canton score weight': 'Peso del canton',
  'Campus starters': 'Titulares del campus',
  'Canton starters': 'Titulares del canton',
  'Devy scoring': 'Puntuación devy',
  'Basketball lineup changes': 'Cambios de alineación en básquetbol',
  'Taxi lock': 'Bloqueo del taxi',
}

const VALUE_ES: Record<string, string> = {
  On: 'Activado',
  on: 'activado',
  Off: 'Desactivado',
  off: 'desactivado',
  None: 'Ninguna',
  none: 'sin fecha',
  '(none)': '(sin definir)',
  // Rookie draft
  'Worst to First': 'Peor récord primero',
  'Reverse Max PF': 'Máx PF más bajo primero',
  'Consolation Bracket Finish': 'Resultado del cuadro de consolación',
  'Draft Wheel': 'Orden rotativo',
  'NBA-style Ball Lottery': 'Sorteo con bolas al estilo NBA',
  'Live Rookie Order (lowest max PF first, then playoff teams)': 'Orden de novatos en vivo (máx PF más bajo primero, luego los equipos de playoffs)',
  'Live Rookie Order (lowest points for first, then playoff teams)': 'Orden de novatos en vivo (menos puntos a favor primero, luego los equipos de playoffs)',
  'Live Rookie Order (worst record first, then playoff teams)': 'Orden de novatos en vivo (peor récord primero, luego los equipos de playoffs)',
  'New NBA format (2027)': 'Nuevo formato de la NBA (2027)',
  'Weighted lottery': 'Sorteo ponderado',
  'Classic NBA odds': 'Probabilidades clásicas de la NBA',
  Standings: 'Clasificación',
  'Max PF': 'Máx PF',
  reverse_max_pf: 'máx PF más bajo primero',
  reverse_points_for: 'menos puntos a favor primero',
  reverse_record: 'peor récord primero',
  reverse_seed: 'por siembra inversa, subcampeón y campeón al final',
  finish_then_seed: 'por resultado en los playoffs, el campeón al final',
  worse_seed: 'peor siembra primero',
  // Divisions
  'Division winners take the top seeds': 'Los campeones de división ocupan los primeros puestos',
  'Division winners guaranteed a spot, seeded by record': 'Plaza garantizada para los campeones de división, sembrados por récord',
  'No playoff advantage': 'Sin ventaja en los playoffs',
  'Division rivals played twice': 'Dos partidos contra cada rival de división',
  'Division rivals played once': 'Un partido contra cada rival de división',
  // Renewal
  Paid: 'De pago',
  Free: 'Gratis',
  'Not Listed': 'Sin publicar',
  Listed: 'Publicada',
  'Playoff bracket': 'Cuadro de playoffs',
  'None: most points over the season wins': 'Ninguno: gana quien sume más puntos en la temporada',
  // League types and roster templates
  default: 'predeterminado',
  custom: 'personalizado',
  imported: 'importado',
  redraft: 'Redraft',
  dynasty: 'Dinastía',
  keeper: 'Keeper',
  best_ball: 'Best Ball',
  superflex: 'Superflex',
  idp: 'IDP',
  guillotine: 'Guilly',
  survivor: 'Survivor',
  zombie: 'Zombie',
  tournament: 'Torneo',
  big_brother: 'Big Brother',
  salary_cap: 'Tope salarial',
  devy: 'Devy',
  c2c: 'C2C',
  lock_in: 'Lock-In',
  points: 'Liga de puntos',
  category: 'Liga de categorías',
  prospect: 'Prospectos',
  development: 'Desarrollo',
  // Devy and C2C. `dual_track` is also a soccer roster template.
  combined: 'combinado',
  separate: 'drafts de novatos y devy por separado',
  split_vets_first: 'separado, veteranos primero',
  split_devy_first: 'separado, devy primero',
  split_campus_canton: 'separado, campus y canton',
  campus_first: 'campus primero',
  canton_first: 'canton primero',
  move_to_taxi: 'pasa al taxi',
  move_to_active: 'pasa a la banca',
  commissioner_review: 'lo revisa el comisionado',
  combined_total: 'total combinado',
  split_display_combined: 'vista separada, total combinado',
  dual_track: 'doble seguimiento',
  weighted_combined: 'ponderado',
  preseason: 'pretemporada',
  start_of_season: 'inicio de temporada',
  no_limit: 'sin límite',
  weekly: 'semanal',
  daily: 'diario',
}

/** Names the commissioner typed. Only the app's own "(none)" is ever translated in them. */
const TYPED_FIELDS = new Set(['Division Names', 'Tribe Names'])

function dayInSpanish(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('es-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function valueInSpanish(field: string, value: string): string {
  if (TYPED_FIELDS.has(field)) return value === '(none)' ? VALUE_ES[value] : value
  if (Object.hasOwn(VALUE_ES, value)) return VALUE_ES[value]
  const members = /^(\d+) member\(s\)( marked as paid)?$/.exec(value)
  if (members) {
    const one = members[1] === '1'
    return `${members[1]} ${one ? 'miembro' : 'miembros'}${members[2] ? (one ? ' marcado como pagado' : ' marcados como pagados') : ''}`
  }
  const date = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d):\d\d(?:\.\d+)?Z)?$/.exec(value)
  if (date) return date[2] ? `${dayInSpanish(date[1])}, ${date[2]} UTC` : dayInSpanish(date[1])
  return value
}

/** Whether the lists above cover a word; the test asks this of everything a note can hold. */
export const hasSpanishField = (field: string) => Object.hasOwn(FIELD_ES, field)
export const hasSpanishValue = (value: string) => Object.hasOwn(VALUE_ES, value)
export const hasSpanishCategory = (category: string) => Object.hasOwn(CATEGORY_ES, category)

const isChange = (change: unknown): change is CommissionerChange =>
  Boolean(change) && (['field', 'oldValue', 'newValue'] as const).every((key) => typeof (change as Record<string, unknown>)[key] === 'string')

/**
 * The Spanish note, or null when this row is not one the app wrote and left alone: an edited note no
 * longer reads the way its saved changes do, and it is shown as edited.
 */
export function commissionerNoteInSpanish(body: string, metadata: Record<string, unknown>): string | null {
  const { category, changes } = metadata
  if (metadata.isSystemMessage !== true || typeof category !== 'string' || !Array.isArray(changes) || !changes.every(isChange)) return null
  if (body !== commissionerNote(category, changes)) return null
  return [
    `⚙️ **Aviso del comisionado — ${CATEGORY_ES[category] ?? category}**`,
    ...changes.map(({ field, oldValue, newValue }) => {
      const before = oldValue ? `${valueInSpanish(field, oldValue)} → ` : ''
      return `• ${FIELD_ES[field] ?? field}: ${before}${valueInSpanish(field, newValue)}`
    }),
  ].join('\n')
}
