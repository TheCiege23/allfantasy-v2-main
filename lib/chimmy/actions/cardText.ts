/**
 * A Chimmy confirm card in the reader's language. PURE and client-safe.
 *
 * The server writes a card once, in English (the model reads the same words), and the browser shows it.
 * The fixed sentences are in `chimmyActionCardMessages`; here are the ones that carry a name, a week or a
 * number. A sentence neither knows is shown as it came — never blank, never guessed.
 */
import { PRESET_LABELS, PRESET_LABELS_ES, presetStepLabel, type PresetStep } from '@/lib/commissioner-hub/automationPresetLabels'
import { playerStatusCode } from '@/lib/core-app/playerStatusTag'
import { chimmyActionCardMessages } from '@/lib/core-app/messages/chimmyActionCards'
import { matchupDetailsMessages, statusLabel } from '@/lib/core-app/messages/matchupDetails'
import { swapNowMessages } from '@/lib/core-app/messages/swapNow'
import { messagesFor, translateKnown } from '@/lib/i18n/messages'
import type { ChimmyActionCard, ChimmyActionConfirmResult } from './types'

const swap = messagesFor(swapNowMessages, 'es')
const known = (english: string) => translateKnown(chimmyActionCardMessages, english, 'es')

/** Every automation line a preset card can list, English → Spanish. */
const AUTOMATIONS = new Map<string, string>(
  (Object.keys(PRESET_LABELS) as PresetStep['key'][]).flatMap((key) => {
    const steps: PresetStep[] =
      key === 'auto_handover'
        ? [{ key, rule: null }, { key, rule: { days: 14, to: 'autopilot' } }, { key, rule: { days: 14, to: 'lineups' } }]
        : key === 'rookie_draft_starts'
          ? [{ key, days: 7 }]
          : [{ key, on: true }, { key, on: false }]
    return [
      [PRESET_LABELS[key], PRESET_LABELS_ES[key]],
      ...steps.map((step) => [presetStepLabel(step, 'en'), presetStepLabel(step, 'es')]),
    ] as Array<[string, string]>
  }),
)

/** "the FAAB budget" on a title: a setting's name mid-sentence, with its article. */
const THE_SETTING: Record<string, string> = {
  'league name': 'el nombre de la liga',
  'waiver type': 'el tipo de reclamos',
  'FAAB budget': 'el presupuesto FAAB',
  'minimum FAAB bid': 'la puja mínima de FAAB',
  'trade review period': 'el periodo de revisión de intercambios',
  'trade deadline': 'la fecha límite de intercambios',
  'playoff teams': 'el número de equipos en los playoffs',
  'playoffs start': 'el inicio de los playoffs',
  'IR slots': 'los puestos de IR',
}

const players = (n: string) => `${n} ${n === '1' ? 'jugador' : 'jugadores'}`
const TARGETS: Record<string, string> = {
  'AllFantasy sets its lineups': 'AllFantasy pone sus alineaciones',
  'Chimmy autopilot runs it': 'lo lleva el piloto automático de Chimmy',
}

function valueInSpanish(value: string): string {
  const week = /^Week (\d+)$/.exec(value)
  if (week) return `Semana ${week[1]}`
  const hours = /^(\d+) hours?$/.exec(value)
  if (hours) return `${hours[1]} ${hours[1] === '1' ? 'hora' : 'horas'}`
  return known(value)
}

/** "FAAB budget is now $200", "Waiver type is already FAAB bidding". The league's own name is a person's words. */
function settingInSpanish(clause: string): string | null {
  const m = /^(.+?) is (now|already) (.+)$/.exec(clause)
  if (!m) return null
  const value = m[1] === 'League name' ? m[3]! : valueInSpanish(m[3]!)
  return `${known(m[1]!)}: ${m[2] === 'now' ? 'ahora es' : 'ya es'} ${value}`
}

/** Why a save was refused, after "Nothing was saved: ". The service's own reasons; an unknown one stays as sent. */
function reasonInSpanish(reason: string): string {
  const m =
    /^Queue contains players with positions not starter-eligible for this draft: (.+?)\. Allowed positions: (.+)$/.exec(reason)
  if (m) return `tu cola tiene jugadores de posiciones que no pueden ser titulares en este draft: ${m[1]}. Posiciones permitidas: ${m[2]}`
  const limit = /^Roster would exceed league limit \((\d+)\)$/.exec(reason)
  if (limit) return `tu plantilla pasaría del límite de la liga (${limit[1]})`
  const drops = /^This trade would put your team over the league's roster limit \((\d+)\)\. Choose (\d+) players? to drop$/.exec(reason)
  if (drops) return `este intercambio dejaría a tu equipo por encima del límite de la liga (${drops[1]}). Elige ${players(drops[2]!)} que soltar`
  const deadline = /^Trade deadline passed after Week (\d+)$/.exec(reason)
  if (deadline) return `la fecha límite de intercambios pasó después de la semana ${deadline[1]}`
  if (/^Player .+ is not on the sending roster$/.test(reason)) return 'un jugador ya no está en el equipo que lo envía'
  return REASONS[reason] ?? reason
}
const REASONS: Record<string, string> = {
  'Trades are disabled for this league format or settings': 'los intercambios están desactivados en esta liga',
  'Trade deadline has passed': 'la fecha límite de intercambios ya pasó',
  'the trade could not be created': 'no se pudo crear el intercambio',
  'the settings could not be updated': 'no se pudieron actualizar los ajustes',
  'League not found': 'no se encontró la liga',
  'No draft session': 'no hay un draft en curso',
  'Automations run in leagues AllFantasy runs': 'las automatizaciones funcionan en ligas que lleva AllFantasy',
  Forbidden: 'no tienes permiso para hacerlo',
  'Chimmy is running this team while its manager is away, and it is not taking trade offers':
    'Chimmy lleva este equipo mientras su mánager no está, y no acepta ofertas de intercambio',
}

type Rule = [RegExp, (...groups: string[]) => string | null]
const stop = (text: string) => text.replace(/\.+$/, '')

const RULES: Rule[] = [
  /* Titles */
  [/^Lineup change — Week (\d+)$/, (w) => `Cambio de alineación: semana ${w}`],
  [/^Trade offer to (.+)$/, (team) => `Oferta de intercambio para ${team}`],
  [/^Change the (.+)$/, (s) => (THE_SETTING[s] ? `Cambiar ${THE_SETTING[s]}` : null)],
  [/^(Put|Add) (\d+) players (at the top of|to) your queue$/, (_v, n, where) => `Poner ${players(n)} ${where === 'to' ? 'en' : 'al principio de'} tu cola`],
  [/^(Put|Add) (.+) (at the top of|to) your queue$/, (_v, who, where) => `Poner a ${who} ${where === 'to' ? 'en' : 'al principio de'} tu cola`],
  [/^Take (\d+) players off your queue$/, (n) => `Quitar ${players(n)} de tu cola`],
  [/^Take (.+) off your queue$/, (who) => `Quitar a ${who} de tu cola`],

  /* Lines and warnings */
  [/^After (\d+) days with no activity from its owner, a team is handed over — (.+)$/, (days, to) =>
    TARGETS[to] ? `Un equipo se pasa tras ${days} días sin actividad de su dueño: ${TARGETS[to]}` : null],
  [/^Left off — needs the league owner's AF Commissioner plan: (.+)\.$/, (list) =>
    `Quedó fuera porque necesita el plan AF Commissioner del dueño de la liga: ${list.split('; ').map((x) => AUTOMATIONS.get(x) ?? x).join('; ')}.`],
  [/^Already set: (.+)\.$/, (clause) => {
    const said = settingInSpanish(clause)
    return said && `Sin cambios. ${said}.`
  }],
  [/^This leaves (\d+) starting slots? empty\.$/, (n) => swap.emptySlots(Number(n))],
  [/^Couldn't confirm (.+)'s kickoff time — make sure his game hasn't started\.$/, (name) => swap.kickoffUnknown(name)],
  [/^(.+) is listed (.+?)\.$/, (name, status) => swap.listed(name, statusLabel(status, playerStatusCode(status), messagesFor(matchupDetailsMessages, 'es')))],
  [/^You'd receive (\d+) more players? than you send — you may need to drop someone to fit\.$/, (n) =>
    `Recibirías ${players(n)} más de los que envías: quizá tengas que soltar a alguien para que quepan.`],
  [/^(.+) has to accept\. The offer expires in 48 hours if they don't answer\.$/, (team) =>
    `${team} tiene que aceptarla. La oferta vence en 48 horas si no responden.`],
  [/^(.+) has already been drafted\.$/, (name) => `${name} ya fue elegido.`],
  [/^"(.+)" matches more than one player \((.+)\); ask which one\.$/, (asked, who) => `«${asked}» coincide con más de un jugador (${who}): dile a Chimmy cuál.`],
  [/^"(.+)" matches more than one queued player; ask which one\.$/, (asked) => `«${asked}» coincide con más de un jugador de tu cola: dile a Chimmy cuál.`],
  [/^"(.+)" is not in this draft's player pool\.$/, (asked) => `«${asked}» no está en la lista de jugadores de este draft.`],
  [/^"(.+)" is not in their queue\.$/, (asked) => `«${asked}» no está en tu cola.`],

  /* How a confirm ends */
  [/^Done — (?:started (.+?))?(?: and )?(?:benched (.+?))? for week (\d+)\.$/, (started, benched, week) =>
    `Listo. ${[started && `Titular: ${started}`, benched && `A la banca: ${benched}`].filter(Boolean).join('. ')} (semana ${week}).`],
  [/^The league has moved on from week (\d+), so nothing was applied\. Ask Chimmy again\.$/, (w) =>
    `La liga ya no está en la semana ${w}, así que no se aplicó nada. Pregúntale de nuevo a Chimmy.`],
  [/^Saved — (\d+) automation settings? changed\.$/, (n) => `Guardado: ${n === '1' ? 'cambió 1 automatización' : `cambiaron ${n} automatizaciones`}.`],
  [/^Saved — quiet teams are handed over after (\d+) days\.$/, (n) => `Guardado: los equipos se pasan tras ${n} días sin actividad.`],
  [/^Saved — (.+)\.$/, (list) => {
    const said = list.split('; ').map(settingInSpanish)
    return said.every(Boolean) ? `Guardado. ${said.join('. ')}.` : null
  }],
  [/^Queue saved — (.+?)\.(?: (\d+) already-drafted players? dropped\.)?$/, (what, dropped) => {
    const said = what.split('; ').map((part) => {
      const off = /^(\d+) taken off$/.exec(part)
      if (off) return off[1] === '1' ? 'se quitó 1 jugador' : `se quitaron ${players(off[1]!)}`
      const top = /^(.+) (at the top|added)$/.exec(part)
      return top && `${top[1]} ${top[2] === 'added' ? 'en tu cola' : 'al principio'}`
    })
    if (!said.every(Boolean)) return null
    const gone = dropped ? ` ${dropped === '1' ? 'Se quitó 1 jugador que ya fue elegido' : `Se quitaron ${players(dropped)} que ya fueron elegidos`}.` : ''
    return `Cola guardada: ${said.join('; ')}.${gone}`
  }],
  /* `loadActionScope` writes these for the model; a card confirmed too late shows them to a person. */
  [/^The signed-in user is not a member of this league, /, () => 'No eres miembro de esta liga, así que no se cambió nada.'],
  [/^(?:Your league membership could not be checked just now|The league could not be loaded), /, () =>
    'No pudimos comprobar tu liga en este momento, así que no se cambió nada.'],
  [/^(?:"(.+)"|This league) is imported from (.+?), so AllFantasy cannot change anything in it/, (name, from) =>
    `${name ? `«${name}»` : 'Esta liga'} está importada de ${from}, así que AllFantasy no puede cambiar nada en ella.`],
  [/^Nothing was saved: (.+)$/, (why) => `No se guardó nada: ${reasonInSpanish(stop(why))}.`],
  [/^Nothing was sent: (.+)$/, (why) => `No se envió nada: ${reasonInSpanish(stop(why))}.`],
]

/** One sentence of a card, in the reader's language. */
export function actionCardText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const fixed = AUTOMATIONS.get(english) ?? known(english)
  if (fixed !== english) return fixed
  for (const [pattern, say] of RULES) {
    const m = pattern.exec(english)
    const said = m && say(...(m.slice(1) as string[]))
    if (said) return said
  }
  return english
}

/** The card as this reader sees it. The token and the players are untouched. */
export function actionCardInLanguage(card: ChimmyActionCard, language: string | null | undefined): ChimmyActionCard {
  if (language !== 'es') return card
  const say = (text: string) => actionCardText(text, language)
  return {
    ...card,
    title: say(card.title),
    warnings: card.warnings.map(say),
    ...(card.automation ? { automation: { changes: card.automation.changes.map(say) } } : {}),
    ...(card.trade ? { trade: { ...card.trade, reviewNote: card.trade.reviewNote && say(card.trade.reviewNote) } } : {}),
    ...(card.settings
      ? {
          settings: {
            ...card.settings,
            changes: card.settings.changes.map((c) => {
              const value = (v: string) => (c.label === 'League name' ? v : valueInSpanish(v))
              return { label: known(c.label), from: value(c.from), to: value(c.to) }
            }),
          },
        }
      : {}),
  }
}

/** How a confirm ended. A lineup refusal comes with its code, so "Swap now" already has the words for it. */
export function actionResultText(result: ChimmyActionConfirmResult, language: string | null | undefined): string {
  const said = actionCardText(result.message, language)
  if (language !== 'es' || said !== result.message || !result.code) return said
  return swap.refusal(result.code, (result.players ?? []).join(', '))
}
