import { defineMessages } from '@/lib/i18n/messages'

/** A queue change Chimmy proposed in a mock draft (`MockQueueCard`). */
export const mockQueueCardMessages = defineMessages({
  en: {
    title: 'Queue change',
    add: (at: 'top' | 'bottom', who: string) => `Add to the ${at}: ${who}`,
    remove: (who: string) => `Take off: ${who}`,
    willStart: (who: string) => `Your queue will start: ${who}`,
    nothingYet: 'Nothing changes until you tap Confirm. Chimmy never makes a pick.',
    confirm: 'Confirm',
    dismiss: 'Dismiss',
    applied: 'Done — your queue is updated.',
    stale: 'Your queue changed after this card was made, so nothing was applied. Ask Chimmy again.',
    dismissed: 'Dismissed — nothing changed.',
  },
  es: {
    title: 'Cambio en la cola',
    add: (at, who) => `Poner ${at === 'top' ? 'al principio' : 'al final'}: ${who}`,
    remove: (who) => `Quitar: ${who}`,
    willStart: (who) => `Tu cola empezará así: ${who}`,
    nothingYet: 'Nada cambia hasta que toques Confirmar. Chimmy nunca elige por ti.',
    confirm: 'Confirmar',
    dismiss: 'Descartar',
    applied: 'Listo: tu cola está actualizada.',
    stale: 'Tu cola cambió después de hacer esta tarjeta, así que no se aplicó nada. Pregúntale de nuevo a Chimmy.',
    dismissed: 'Descartado: no cambió nada.',
  },
})

/** Chimmy's alerts for one bracket (`BracketChangeAlertToggle`). */
export const bracketAlertMessages = defineMessages({
  en: {
    loading: 'Loading Chimmy alerts…',
    on: 'Chimmy alerts on',
    get: 'Get Chimmy change alerts',
    about: 'Open an exact before-and-after explanation when your score or pick changes. If pool alerts are also on, you may get both updates.',
    unavailable: 'Alert setting unavailable',
    notSaved: 'Could not save alert setting',
  },
  es: {
    loading: 'Cargando los avisos de Chimmy…',
    on: 'Avisos de Chimmy activados',
    get: 'Recibir avisos de Chimmy',
    about: 'Te enseña el antes y el después exactos cuando cambia tu puntuación o un pronóstico. Si también tienes activados los avisos del grupo, puede que recibas los dos.',
    unavailable: 'No se pudo leer si tienes los avisos activados',
    notSaved: 'No se pudo guardar el cambio',
  },
})
