import { defineMessages } from '@/lib/i18n/messages'

const MENTION_ES: Record<string, string> = {
  'Broadcast to all your leagues': 'Aviso para todas tus ligas',
  'Private message to Chimmy (only you see this)': 'Mensaje privado para Chimmy (solo tú lo ves)',
  'Notify everyone in this chat': 'Avisa a todos en este chat',
  League: 'Liga',
  Player: 'Jugador',
}

/** The message box's own tools: photos, voice notes, polls, and what it says when something fails. */
export const chatComposerMessages = defineMessages({
  en: {
    photoHint: 'Add photos — or drop / paste them into the chat',
    uploadFailed: 'Upload failed',
    videoTooLong: 'Video must be under 2 minutes',
    videoUnreadable: 'Could not read video',
    offline: "You're offline — message not sent. It's back in the box, try again when you reconnect.",
    /** `why` is the reason on its own, or null. */
    notSent: (why: string | null) => `Message not sent${why ? ` (${why})` : ''}. It's back in the box.`,
    notSentElsewhere: 'Message not sent in the previous conversation. Reopen it and re-enter your message; reselect any media.',
    loading: 'Loading…',
    mentions: 'Mention suggestions',
    dismiss: 'dismiss',
    /** What an @ suggestion does. Somebody's own name or team comes through as it is. */
    mentionNote: (note: string): string => note,

    kind: (type: string): string => type,
    voice: (seconds: number) => `Voice · ${seconds}s`,
    removeAttachment: 'Remove attachment',
    removePoll: 'Remove poll',
    pollPreview: (question: string) => `Poll: ${question}`,

    recording: 'Recording',
    recordingEnds: 'Recording stops in ~10s (5 min max)',
    microphone: 'Microphone permission needed',
    stop: 'Stop',
    cancel: 'Cancel',

    question: 'Ask the league a question...',
    option: (n: number) => `Option ${n}...`,
    removeOption: 'Remove option',
    addOption: 'Add option',
    multiple: 'Allow multiple answers',
    anonymous: 'Hide who voted',
    closesIn: 'Closes in:',
    createPoll: 'Create Poll',
  },
  es: {
    photoHint: 'Añade fotos, o arrástralas o pégalas en el chat',
    uploadFailed: 'No se pudo subir el archivo',
    videoTooLong: 'El video debe durar menos de 2 minutos',
    videoUnreadable: 'No se pudo leer el video',
    offline: 'No tienes conexión: el mensaje no se envió. Sigue en el cuadro; inténtalo de nuevo cuando vuelvas a conectarte.',
    notSent: (why) => `No se envió el mensaje${why ? ` (${why})` : ''}. Sigue en el cuadro.`,
    notSentElsewhere: 'No se envió el mensaje en la conversación anterior. Vuelve a abrirla, escríbelo de nuevo y elige otra vez las fotos o los videos.',
    loading: 'Cargando…',
    mentions: 'Sugerencias de menciones',
    dismiss: 'cerrar',
    mentionNote: (note) => MENTION_ES[note] ?? note,

    kind: (type) => ({ image: 'foto', video: 'video', voice: 'nota de voz' })[type] ?? type,
    voice: (seconds) => `Nota de voz · ${seconds} s`,
    removeAttachment: 'Quitar archivo adjunto',
    removePoll: 'Quitar encuesta',
    pollPreview: (question) => `Encuesta: ${question}`,

    recording: 'Grabando',
    recordingEnds: 'La grabación termina en unos 10 s (máximo 5 min)',
    microphone: 'Hace falta permiso para usar el micrófono',
    stop: 'Detener',
    cancel: 'Cancelar',

    question: 'Hazle una pregunta a la liga...',
    option: (n) => `Opción ${n}...`,
    removeOption: 'Quitar opción',
    addOption: 'Añadir opción',
    multiple: 'Permitir varias respuestas',
    anonymous: 'Ocultar quién votó',
    closesIn: 'Cierra en:',
    createPoll: 'Crear encuesta',
  },
})
