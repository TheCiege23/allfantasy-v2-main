/**
 * Why a chat action failed, in the reader's language.
 *
 * Translated where it is SHOWN, not where it is thrown: the same failure passes through three or four
 * `throw new Error(...)`s before it reaches a screen, some of it is the server's own sentence, and code
 * along the way still reads the English.
 *
 * Shapes: a whole sentence ("Could not load messages."), "what: why." (`chatFailure`), "what — why."
 * (reactions, votes, pins) and "what. what to do." A failure with no Spanish here is shown as it
 * arrived: a reason in English beats no reason.
 */

const ES: Record<string, string> = {
  // What failed
  'Could not load messages': 'No se pudieron cargar los mensajes',
  "Could not load this league's chat": 'No se pudo cargar el chat de esta liga',
  'Could not load members': 'No se pudieron cargar los miembros',
  'Message not sent': 'No se envió el mensaje',
  'Message could not be sent': 'No se pudo enviar el mensaje',
  'Could not send message': 'No se pudo enviar el mensaje',
  'Unable to send message': 'No se pudo enviar el mensaje',
  'Unable to load chat for this draft': 'No se pudo cargar el chat de este draft',
  'Could not update reaction': 'No se pudo cambiar la reacción',
  'Reaction did not save': 'No se guardó la reacción',
  "Reaction didn't save": 'No se guardó la reacción',
  'Vote did not save': 'No se guardó tu voto',
  "Vote didn't save": 'No se guardó tu voto',
  'Could not close the poll': 'No se pudo cerrar la encuesta',
  'Could not close poll': 'No se pudo cerrar la encuesta',
  "Couldn't close the poll": 'No se pudo cerrar la encuesta',
  'Could not pin that': 'No se pudo fijar el mensaje',
  'Could not unpin that': 'No se pudo quitar el mensaje fijado',
  'Could not change mute': 'No se pudo cambiar el silencio',
  'Could not save that edit': 'No se guardó el cambio',
  "Couldn't save that edit": 'No se guardó el cambio',
  'Could not delete that message': 'No se pudo eliminar el mensaje',
  "Couldn't delete that message": 'No se pudo eliminar el mensaje',
  'Could not delete that': 'No se pudo eliminar',
  'Report not sent': 'No se envió el reporte',
  'Could not send that report': 'No se pudo enviar el reporte',
  'Not blocked': 'No se pudo bloquear',
  'Could not block them': 'No se pudo bloquear',
  'Could not block that person': 'No se pudo bloquear a esa persona',
  'There is nobody to block on that message': 'Ese mensaje no tiene a nadie a quien bloquear',
  'Nobody added': 'No se añadió a nadie',
  'Could not add them': 'No se pudo añadir a nadie',
  'Not renamed': 'No se cambió el nombre',
  'Could not rename the huddle': 'No se pudo cambiar el nombre del grupo',
  'Still in the huddle': 'Sigues en el grupo',
  'Could not leave the huddle': 'No se pudo salir del grupo',

  // Starting a conversation
  'Could not start that conversation': 'No se pudo empezar la conversación',
  'Unable to start this conversation right now': 'No se puede empezar esta conversación por ahora',
  "You can't start a conversation with this person": 'No puedes empezar una conversación con esta persona',
  'Unable to create thread': 'No se pudo empezar la conversación',
  'No valid participants found for those usernames': 'Nadie usa esos nombres de usuario',
  'A direct message needs one other person': 'Un mensaje directo necesita a otra persona',
  'At least one participant is required to create a group': 'Un grupo necesita al menos a otra persona',
  'A direct message is one-to-one': 'Un mensaje directo es entre dos personas',
  'Start a group for more than two people': 'Para más de dos, crea un grupo',
  "Couldn't load your league-mates": 'No se pudieron cargar tus compañeros de liga',
  'You can still type a username': 'Puedes escribir un nombre de usuario',

  // What to do about it
  'Try again': 'Inténtalo de nuevo',
  'Try again in a moment': 'Inténtalo de nuevo en un momento',
  'Check your connection and try again': 'Revisa tu conexión e inténtalo de nuevo',
  'Check the usernames and try again': 'Revisa los nombres de usuario e inténtalo de nuevo',
  'It took too long to load': 'Tardó demasiado en cargar',

  // Uploads
  'Upload failed': 'No se pudo subir el archivo',
  'Private chat storage is not configured': 'No se pueden guardar archivos en el chat por ahora',
  'Contact support': 'Escríbele a soporte',
  'Invalid image type': 'Ese tipo de imagen no se puede usar',
  'Image too large (max 25MB)': 'La imagen es demasiado grande (máximo 25 MB)',
  'Invalid video type': 'Ese tipo de video no se puede usar',
  'Video too large (max 100MB)': 'El video es demasiado grande (máximo 100 MB)',
  'Invalid audio type': 'Ese tipo de audio no se puede usar',
  'Voice note too large (max 5MB)': 'La nota de voz es demasiado grande (máximo 5 MB)',

  // Why
  'no conversation open': 'no hay ninguna conversación abierta',
  'No conversation is open': 'No hay ninguna conversación abierta',
  'No huddle is open': 'No hay ningún grupo abierto',
  'no league selected': 'no hay ninguna liga elegida',
  'no league': 'no hay ninguna liga elegida',
  'this chat has no league': 'este chat no tiene liga',
  'chat is paused': 'el chat está en pausa',
  'still sending the previous message': 'todavía se está enviando el mensaje anterior',
  'nothing to send': 'no hay nada que enviar',
  'you cannot react in this league': 'no puedes reaccionar en esta liga',

  // The server's own words
  Unauthorized: 'Vuelve a iniciar sesión',
  Forbidden: 'No tienes acceso a este chat',
  'Not a member': 'No eres miembro de esta liga',
  'Invalid league room': 'Este chat no corresponde a ninguna liga',
  'Message not found': 'El mensaje ya no existe',
  'Thread not found': 'La conversación ya no existe',
  'Message too long': 'El mensaje es demasiado largo',
  'Message body required': 'Escribe un mensaje',
  'Message required': 'Escribe un mensaje',
  'Content required': 'Escribe un mensaje',
  "Chimmy's posts can't be edited": 'Los mensajes de Chimmy no se pueden editar',
  'Failed to send': 'No se pudo enviar',
  'Failed to send privately': 'No se pudo enviar en privado',
  'Poll requires a question and at least two options': 'La encuesta necesita una pregunta y al menos dos opciones',
  'Messages are temporarily unavailable': 'Los mensajes no están disponibles por ahora',
  'Cannot block yourself': 'No puedes bloquearte a ti mismo',
  'No valid participants supplied': 'No se reconoció a ningún usuario',
  "You can't add one or more of these people": 'No puedes añadir a una o más de estas personas',
  'Unable to add participants right now': 'No se puede añadir a nadie en este momento',
  'Unable to add participants': 'No se pudo añadir a nadie',
  'Unable to leave': 'No se pudo salir',
  'Unable to update': 'No se pudo actualizar',
}

/** "server said 500", "Send returned 502", "Chat returned 503" — a status and nothing else. */
const STATUS = /^(?:server said|Send returned|Chat returned) (\d{3})$/

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

function phraseEs(phrase: string): string | null {
  const status = STATUS.exec(phrase)
  if (status) return `el servidor respondió ${status[1]}`
  return ES[phrase] ?? null
}

/** Sentences in a row, all known or none: "Message not sent. Try again." */
function sentencesEs(text: string): string | null {
  const out = text.split('. ').map(phraseEs)
  return out.every((s): s is string => s != null) ? out.join('. ') : null
}

export function chatErrorText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const stop = english.endsWith('.') ? '.' : ''
  const text = stop ? english.slice(0, -1) : english
  const whole = sentencesEs(text)
  if (whole) return `${whole}${stop}`
  const joined = /^(.+?)(?:: | — )([\s\S]+)$/.exec(text)
  const what = joined ? phraseEs(joined[1]!) : null
  if (!joined || !what) return english
  const why = sentencesEs(joined[2]!)
  return `${what}: ${why ? lowerFirst(why) : joined[2]}${stop}`
}
