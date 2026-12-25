import { kickoffText, weekdayEs } from '@/lib/core-app/kickoffText'
import { defineMessages } from '@/lib/i18n/messages'

const weekdayEn = (then: Date) => then.toLocaleDateString('en-US', { weekday: 'short' })
const monthDayEn = (then: Date) => then.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** The Huddle and DM lists, the open conversation's header, and the message box. */
export const chatThreadMessages = defineMessages({
  en: {
    now: 'now',
    minutes: (n: number) => `${n}m`,
    hours: (n: number) => `${n}h`,
    weekday: (then: Date) => weekdayEn(then),
    /** "Sep 12", and "Sep 12, 2025" once it is another year. */
    day: (then: Date, sameYear: boolean) => (sameYear ? monthDayEn(then) : `${monthDayEn(then)}, ${then.getFullYear()}`),
    activeNow: 'Active now',
    activeMinutes: (n: number) => `Active ${n}m ago`,
    activeHours: (n: number) => `Active ${n}h ago`,
    activeYesterday: 'Active yesterday',
    activeDays: (n: number) => `Active ${n}d ago`,
    /** Read out after a name in the list. */
    activeNowAfterName: ' (active now)',
    activeHelp: 'When they last had a conversation open on AllFantasy',
    /** A list preview the app wrote ("Photo"); the second is its Spanish, null when a person wrote the line. */
    preview: (line: string, _es: string | null | undefined) => line,
    you: (preview: string) => `You: ${preview}`,
    noMessages: 'No messages yet',
    noMessagesTitle: 'No messages yet.',
    noMessagesBody: 'Nobody outside this thread can read what you send here.',
    people: (n: number) => `${n} people`,
    muted: 'Muted',
    unread: ' unread',
    seen: 'Seen',
    sent: 'Sent',
    messageTo: (name: string) => `Message ${name}…`,
    messageLeague: 'Message league...',
    thisPerson: 'this person',
    thisGroup: 'this group',
    /** A league whose name has not arrived. */
    theLeague: 'the league',
    replyingTo: (name: string) => `Replying to ${name}`,
    cancelReply: 'Cancel reply',
  },
  es: {
    now: 'ahora',
    minutes: (n) => `${n} min`,
    hours: (n) => `${n} h`,
    weekday: (then) => weekdayEs(weekdayEn(then)),
    // The day first, and no comma before the year.
    day: (then, sameYear) => `${kickoffText(monthDayEn(then), 'es')}${sameYear ? '' : ` ${then.getFullYear()}`}`,
    activeNow: 'Activo ahora',
    activeMinutes: (n) => `Activo hace ${n} min`,
    activeHours: (n) => `Activo hace ${n} h`,
    activeYesterday: 'Activo ayer',
    activeDays: (n) => `Activo hace ${n} d`,
    activeNowAfterName: ' (activo ahora)',
    activeHelp: 'La última vez que tuvo una conversación abierta en AllFantasy',
    preview: (line, es) => es || line,
    you: (preview) => `Tú: ${preview}`,
    noMessages: 'Aún no hay mensajes',
    noMessagesTitle: 'Aún no hay mensajes.',
    noMessagesBody: 'Nadie fuera de esta conversación puede leer lo que envíes aquí.',
    people: (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`,
    muted: 'Silenciada',
    unread: ' sin leer',
    seen: 'Visto',
    sent: 'Enviado',
    messageTo: (name) => `Mensaje para ${name}…`,
    messageLeague: 'Mensaje para la liga...',
    thisPerson: 'esta persona',
    thisGroup: 'este grupo',
    theLeague: 'la liga',
    replyingTo: (name) => `Respondiendo a ${name}`,
    cancelReply: 'Cancelar respuesta',
  },
})
