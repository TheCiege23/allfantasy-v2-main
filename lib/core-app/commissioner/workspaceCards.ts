/**
 * The stored findings of the daily scan (`commissioner_workspace_tasks`), as cards for the ONE to-do list
 * (`./tasks.ts`). Two things the raw rows cannot do on their own:
 *
 *   1. ONE CARD PER PROBLEM. The scan stores one row per team, so a league with an empty lineup on every
 *      team put "Starting slots need review" on the list once per team. Measured on the live database on
 *      2026-12-31: 1,124 open rows across 166 leagues, up to 36 in one league. Rows of one kind are folded
 *      into a card that counts them and names the teams.
 *   2. THE READER'S LANGUAGE. The rows are written in English by a job with no reader. The kinds listed in
 *      `KINDS` are worded here, in English and Spanish; any other row keeps the words it was stored with.
 *
 * Pure, and client-safe: no Prisma.
 */

export type WorkspaceRow = {
  id: string
  sourceKey: string
  title: string
  description: string
  priority: string
  dueAt: Date | null
  href: string | null
}

export type WorkspaceCard = {
  id: string
  kind: string
  title: string
  detail: string
  priority: string
  dueAt: Date | null
  href: string | null
  /** The one stored row behind the card, when a commissioner may settle it by hand. */
  settle: { id: string; as: 'done' | 'hide' } | null
}

type Copy = { title: (n: number) => string; detail: (n: number, names: string) => string }

const names = (list: readonly string[], more: (n: number) => string): string => {
  const shown = list.slice(0, 4)
  const rest = list.length - shown.length
  return `${shown.join(', ')}${rest > 0 ? ` ${more(rest)}` : ''}`
}

/**
 * The kinds stored once per team, trade or flag. `who` reads the team a row is about out of the sentence its
 * own detector wrote ("Team: 7 of 9 required starting slots are filled."); null when a kind names nobody.
 */
const KINDS: Array<{ prefix: string; who: ((row: WorkspaceRow) => string | null) | null; en: Copy; es: Copy }> = [
  {
    prefix: 'operational:lineup:',
    who: (row) => /^(.+): \d+ of \d+ required/.exec(row.description)?.[1]?.trim() ?? null,
    en: {
      title: (n) => (n === 1 ? '1 team has an empty starting spot' : `${n} teams have empty starting spots`),
      detail: (_n, who) => `${who ? `${who}. ` : ''}Ask them to set a lineup before it locks.`,
    },
    es: {
      title: (n) => (n === 1 ? '1 equipo tiene un puesto titular vacío' : `${n} equipos tienen puestos titulares vacíos`),
      detail: (_n, who) => `${who ? `${who}. ` : ''}Pídeles que pongan su alineación antes de que se bloquee.`,
    },
  },
  {
    prefix: 'operational:lineup-integrity:',
    who: null,
    en: {
      title: (n) => (n === 1 ? '1 lineup could not score' : `${n} lineups could not score`),
      detail: () => 'A starter who could not play was left in. Look at the week and decide if anything changes.',
    },
    es: {
      title: (n) => (n === 1 ? '1 alineación no pudo sumar puntos' : `${n} alineaciones no pudieron sumar puntos`),
      detail: () => 'Quedó de titular alguien que no podía jugar. Mira la semana y decide si algo cambia.',
    },
  },
  {
    prefix: 'operational:integrity:',
    who: null,
    en: {
      title: (n) => (n === 1 ? '1 fair play flag to review' : `${n} fair play flags to review`),
      detail: (n) => (n === 1 ? 'Look at what was flagged and decide what to do.' : 'Look at each one and decide what to do.'),
    },
    es: {
      title: (n) => (n === 1 ? '1 alerta de juego limpio por revisar' : `${n} alertas de juego limpio por revisar`),
      detail: (n) => (n === 1 ? 'Mira qué se marcó y decide qué hacer.' : 'Mira cada una y decide qué hacer.'),
    },
  },
  {
    prefix: 'operational:trade:',
    who: null,
    en: {
      title: (n) => (n === 1 ? '1 trade is waiting on your review' : `${n} trades are waiting on your review`),
      detail: () => 'Both managers accepted. Approve or veto so the rosters can move.',
    },
    es: {
      title: (n) => (n === 1 ? '1 intercambio espera tu revisión' : `${n} intercambios esperan tu revisión`),
      detail: () => 'Los dos mánagers aceptaron. Aprueba o veta para que se muevan las plantillas.',
    },
  },
]

/**
 * Spanish for the kinds that stay one card each, moved here from the old task tracker when it was folded into this
 * list (2026-12-31). A kind missing here keeps the English it was stored with.
 */
const SINGLES_ES: Record<string, { title: string; detail: string }> = {
  coverage: { title: 'Actualiza los datos de las plantillas', detail: 'Los datos importados son antiguos. Lo que ya estaba en la lista sigue abierto hasta que se lea una plantilla reciente.' },
  scoring: { title: 'Falló un recálculo de puntuación', detail: 'Revisa las reglas de puntuación y vuelve a procesar.' },
  deadline: { title: 'Se acerca un plazo de la liga', detail: 'Está publicado en la configuración de la liga. Revisa lo que falta antes de esa hora.' },
  keepers: { title: 'Faltan keepers por enviar', detail: 'Se bloquean en la fecha límite. Los equipos que no lleguen siguen la regla de la liga para plazos vencidos.' },
  'keeper-conflicts': { title: 'Conflictos de keepers por resolver', detail: 'Un equipo guardó dos jugadores que cuestan la misma ronda. Resuélvelo antes de que se bloqueen los keepers.' },
  'join-requests': { title: 'Hay solicitudes de ingreso', detail: 'Hay mánagers que quieren entrar a la liga. Aprueba o rechaza cada solicitud.' },
  adoption: { title: 'Alguien quiere un equipo sin dueño', detail: 'Aprueba o rechaza la solicitud.' },
  dues: { title: 'Cuotas de la liga sin pagar', detail: 'Hay equipos que no pagaron la cuota de esta temporada.' },
  'dues-claims': { title: 'Mánagers dicen haber pagado', detail: 'Confirma cada pago para quitarlo de la lista.' },
  payout: { title: 'Una solicitud de pago espera tu aprobación', detail: 'Apruébala o recházala.' },
  dispute: { title: 'Una disputa espera tu decisión', detail: 'Resuélvela desde la mesa de disputas.' },
  'amendment-pending': { title: 'Un cambio de reglas espera tu aprobación', detail: 'Un mánager lo propuso. Apruébalo o recházalo.' },
  'draft-time-poll': { title: 'Fija la hora del draft', detail: 'La encuesta para elegir la hora está lista o cierra pronto.' },
}

const singleCopy = (row: WorkspaceRow, es: boolean): { title: string; detail: string } => {
  const kind = row.sourceKey.startsWith('operational:') ? row.sourceKey.split(':')[1] : ''
  return (es && SINGLES_ES[kind]) || { title: row.title, detail: row.description }
}

const PRIORITY = ['critical', 'elevated', 'standard', 'advisory']
const worst = (rows: readonly WorkspaceRow[]): string =>
  PRIORITY.find((p) => rows.some((r) => r.priority === p)) ?? rows[0]?.priority ?? 'standard'

/**
 * A row a commissioner wrote ("Your week", `weekly:`) is finished by saying so. Anything the scan measured clears
 * itself once it is dealt with, so the most a person can say about it is "I have seen this": Hide.
 */
function settleOf(row: WorkspaceRow): WorkspaceCard['settle'] {
  if (row.sourceKey.startsWith('weekly:')) return { id: row.id, as: 'done' }
  return row.sourceKey.startsWith('operational:') ? { id: row.id, as: 'hide' } : null
}

/** Every stored row as a card, in the order the rows arrived; rows of one kind share the first one's place. */
export function workspaceCards(rows: readonly WorkspaceRow[], language: string = 'en'): WorkspaceCard[] {
  const es = language.startsWith('es')
  const out: WorkspaceCard[] = []
  const folded = new Set<string>()
  for (const row of rows) {
    const kind = KINDS.find((k) => row.sourceKey.startsWith(k.prefix))
    if (!kind) {
      const copy = singleCopy(row, es)
      out.push({
        id: row.id,
        kind: row.sourceKey,
        title: copy.title,
        detail: copy.detail,
        priority: row.priority,
        dueAt: row.dueAt,
        href: row.href,
        settle: settleOf(row),
      })
      continue
    }
    if (folded.has(kind.prefix)) continue
    folded.add(kind.prefix)
    const group = rows.filter((r) => r.sourceKey.startsWith(kind.prefix))
    const copy = es ? kind.es : kind.en
    const who = kind.who ? [...new Set(group.map(kind.who).filter((n): n is string => Boolean(n)))] : []
    const due = group.map((r) => r.dueAt).filter((d): d is Date => d != null).sort((a, b) => a.getTime() - b.getTime())[0] ?? null
    out.push({
      // One row keeps its own id, so a card does not change identity when a second one joins and leaves.
      id: group.length === 1 ? row.id : `${kind.prefix}all`,
      kind: kind.prefix,
      title: copy.title(group.length),
      detail: copy.detail(group.length, names(who, (n) => (es ? `y ${n} más` : `and ${n} more`))),
      priority: worst(group),
      dueAt: due,
      href: row.href,
      settle: group.length === 1 ? settleOf(row) : null,
    })
  }
  return out
}

/** The kind the live lineup check answers, so a stored copy from an older scan can step aside. */
export const WORKSPACE_LINEUP_KIND = 'operational:lineup:'
/** One row per league, answered by the dues flag and the weekly checklist. */
export const WORKSPACE_DUES_PREFIX = 'operational:dues:'
