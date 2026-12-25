import { defineMessages } from '@/lib/i18n/messages'

/**
 * Messaging several leagues at once: the "Send to @everyone" window (components/commish) and the
 * announcement/event/poll window (GlobalBroadcastModal). The announcement itself is the
 * commissioner's own words and is never touched.
 */
export const everyoneMessages = defineMessages({
  en: {
    dialog: 'Send to everyone',
    title: 'Send to @everyone',
    intro: (n: number) =>
      `Every member of the leagues you pick gets a notification. You commission ${n} AllFantasy-hosted ${n === 1 ? 'league' : 'leagues'}.`,
    close: 'Close',
    sendTo: 'Send to',
    loading: 'Loading your leagues…',
    none: "You don't commission any leagues yet.",
    announcement: 'Announcement',
    placeholder: 'What does everyone need to know?',
    posts: "Posts in each league's chat as a commissioner notice.",
    partial: (sent: number, total: number | undefined, refused: number) =>
      `Sent to ${sent} of ${total}. Refused for ${refused} ${refused === 1 ? 'league' : 'leagues'} — you may no longer commission ${refused === 1 ? 'it' : 'them'}.`,
    recipients: (people: number, leagues: number) =>
      `${people} ${people === 1 ? 'person' : 'people'} will be notified across ${leagues} ${leagues === 1 ? 'league' : 'leagues'}.`,
    cancel: 'Cancel',
    sending: 'Sending…',
    send: 'Send @everyone',
    livesThere: (subtitle: string) => `${subtitle} — chat lives there`,
    readOnly: 'Read-only',
    members: (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`,
    notified: (n: number) => `${n} notified`,
  },
  es: {
    dialog: 'Enviar a todos',
    title: 'Enviar a @everyone',
    intro: (n) =>
      `Todos los miembros de las ligas que elijas reciben una notificación. Eres comisionado de ${n} ${n === 1 ? 'liga' : 'ligas'} de AllFantasy.`,
    close: 'Cerrar',
    sendTo: 'Enviar a',
    loading: 'Cargando tus ligas…',
    none: 'Todavía no eres comisionado de ninguna liga.',
    announcement: 'Anuncio',
    placeholder: '¿Qué tienen que saber todos?',
    posts: 'Se publica en el chat de cada liga como aviso del comisionado.',
    partial: (sent, total, refused) =>
      `Enviado a ${sent} de ${total}. ${refused === 1 ? '1 liga lo rechazó' : `${refused} ligas lo rechazaron`}: puede que ya no seas su comisionado.`,
    recipients: (people, leagues) =>
      `Se notificará a ${people} ${people === 1 ? 'persona' : 'personas'} en ${leagues} ${leagues === 1 ? 'liga' : 'ligas'}.`,
    cancel: 'Cancelar',
    sending: 'Enviando…',
    send: 'Enviar a @everyone',
    livesThere: (subtitle) => `${subtitle}: el chat está allí`,
    readOnly: 'Solo lectura',
    members: (n) => `${n} ${n === 1 ? 'miembro' : 'miembros'}`,
    notified: (n) => (n === 1 ? '1 aviso' : `${n} avisos`),
  },
})

export const globalBroadcastMessages = defineMessages({
  en: {
    title: '📡 Global Broadcast',
    intro: 'Send to multiple leagues you commission',
    close: 'Close',
    message: 'message',
    event: 'event',
    poll: 'poll',
    placeholder: 'Your announcement...',
    eventType: 'Event type',
    draft: 'Draft',
    trade_deadline: 'Trade deadline',
    playoff: 'Playoff',
    custom: 'Custom',
    eventTitle: 'Title',
    eventDate: 'Date',
    eventTime: 'Time',
    description: 'Description (optional)',
    sendTo: 'Send to leagues',
    selectAll: 'Select all',
    none: 'No commissioner leagues in your list.',
    teams: (n: number) => `${n} teams`,
    count: (chars: number, leagues: number) => `${chars} chars · ${leagues} leagues`,
    cancel: 'Cancel',
    sending: 'Sending…',
    send: '📡 Broadcast',
    sent: (n: number) => `Broadcast sent to ${n} league${n === 1 ? '' : 's'}`,
    partial: (sent: number, total: number, names: string) =>
      `Sent to ${sent} of ${total}. Not sent to ${names} — you do not own those leagues.`,
  },
  es: {
    title: '📡 Mensaje a varias ligas',
    intro: 'Envía a varias ligas de las que eres comisionado',
    close: 'Cerrar',
    message: 'mensaje',
    event: 'evento',
    poll: 'encuesta',
    placeholder: 'Tu anuncio...',
    eventType: 'Tipo de evento',
    draft: 'Draft',
    trade_deadline: 'Fecha límite de intercambios',
    playoff: 'Playoffs',
    custom: 'Otro',
    eventTitle: 'Título',
    eventDate: 'Fecha',
    eventTime: 'Hora',
    description: 'Descripción (opcional)',
    sendTo: 'Enviar a estas ligas',
    selectAll: 'Seleccionar todas',
    none: 'No hay ligas de las que seas comisionado.',
    teams: (n) => `${n} ${n === 1 ? 'equipo' : 'equipos'}`,
    count: (chars, leagues) =>
      `${chars} ${chars === 1 ? 'carácter' : 'caracteres'} · ${leagues} ${leagues === 1 ? 'liga' : 'ligas'}`,
    cancel: 'Cancelar',
    sending: 'Enviando…',
    send: '📡 Enviar',
    sent: (n) => `Mensaje enviado a ${n} ${n === 1 ? 'liga' : 'ligas'}`,
    partial: (sent, total, names) => `Enviado a ${sent} de ${total}. No se envió a ${names}: esas ligas no son tuyas.`,
  },
})

/** What the two send routes answer when they refuse, keyed by the English they send. */
export const broadcastErrorMessages = defineMessages({
  en: {
    loadFailed: 'Could not load your leagues.',
    sendFailed: 'Send failed',
    broadcastFailed: 'Broadcast failed',
    tooMany: 'Too many announcements in a short time. Try again in a few minutes.',
    tooLong: 'Message too long',
    needLeague: 'leagueIds required',
    needMessage: 'message required',
    noneSelected: 'No leagues selected',
    noneYours: 'No leagues you commission',
    signedOut: 'Unauthorized',
    importedLeague: 'Announcements go only to leagues AllFantasy runs',
    notYours: 'Forbidden',
  },
  es: {
    loadFailed: 'No se pudieron cargar tus ligas.',
    sendFailed: 'No se pudo enviar',
    broadcastFailed: 'No se pudo enviar el mensaje',
    tooMany: 'Demasiados anuncios en poco tiempo. Inténtalo de nuevo en unos minutos.',
    tooLong: 'El mensaje es demasiado largo',
    needLeague: 'Elige al menos una liga',
    needMessage: 'Escribe un mensaje',
    noneSelected: 'No elegiste ninguna liga',
    noneYours: 'No eres comisionado de esas ligas',
    signedOut: 'Inicia sesión para continuar',
    importedLeague: 'Los anuncios solo llegan a las ligas que se juegan en AllFantasy',
    notYours: 'No eres comisionado de esa liga',
  },
})
