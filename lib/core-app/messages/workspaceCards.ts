import { defineMessages } from '@/lib/i18n/messages'

/** The to-do cards made from the daily scan's stored findings (lib/core-app/commissioner/workspaceCards.ts). */
export const workspaceCardMessages = defineMessages({
  en: {
    andMore: (n: number) => `and ${n} more`,
    lineupTitle: (n: number) => (n === 1 ? '1 team has an empty starting spot' : `${n} teams have empty starting spots`),
    lineupDetail: (who: string) => `${who ? `${who}. ` : ''}Ask them to set a lineup before it locks.`,
    noScoreTitle: (n: number) => (n === 1 ? '1 lineup could not score' : `${n} lineups could not score`),
    noScoreDetail: 'A starter who could not play was left in. Look at the week and decide if anything changes.',
    fairPlayTitle: (n: number) => (n === 1 ? '1 fair play flag to review' : `${n} fair play flags to review`),
    fairPlayDetail: (n: number): string => (n === 1 ? 'Look at what was flagged and decide what to do.' : 'Look at each one and decide what to do.'),
    tradeTitle: (n: number) => (n === 1 ? '1 trade is waiting on your review' : `${n} trades are waiting on your review`),
    tradeDetail: 'Both managers accepted. Approve or veto so the rosters can move.',
  },
  es: {
    andMore: (n) => `y ${n} más`,
    lineupTitle: (n) => (n === 1 ? '1 equipo tiene un puesto titular vacío' : `${n} equipos tienen puestos titulares vacíos`),
    lineupDetail: (who) => `${who ? `${who}. ` : ''}Pídeles que pongan su alineación antes de que se bloquee.`,
    noScoreTitle: (n) => (n === 1 ? '1 alineación no pudo sumar puntos' : `${n} alineaciones no pudieron sumar puntos`),
    noScoreDetail: 'Quedó de titular alguien que no podía jugar. Mira la semana y decide si algo cambia.',
    fairPlayTitle: (n) => (n === 1 ? '1 alerta de juego limpio por revisar' : `${n} alertas de juego limpio por revisar`),
    fairPlayDetail: (n) => (n === 1 ? 'Mira qué se marcó y decide qué hacer.' : 'Mira cada una y decide qué hacer.'),
    tradeTitle: (n) => (n === 1 ? '1 intercambio espera tu revisión' : `${n} intercambios esperan tu revisión`),
    tradeDetail: 'Los dos mánagers aceptaron. Aprueba o veta para que se muevan las plantillas.',
  },
})

type StoredWords = { title: string; detail: string }

/**
 * The kinds that stay one card each. They are stored in English, so only the other languages are listed, by the
 * second part of `operational:<kind>:…`. A kind missing here keeps the English it was stored with.
 */
const STORED_FINDINGS: Record<string, Record<string, StoredWords> | undefined> = {
  es: {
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
  },
}

/** A stored finding in the reader's language, or as it was stored. */
export function storedFindingWords(row: { sourceKey: string; title: string; description: string }, language: string): StoredWords {
  const kind = row.sourceKey.startsWith('operational:') ? row.sourceKey.split(':')[1] : ''
  return STORED_FINDINGS[language]?.[kind] ?? { title: row.title, detail: row.description }
}
