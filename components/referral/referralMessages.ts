import { defineMessages } from '@/lib/i18n/messages'

/** The share buttons and the "Give a week" card, beside every referral link. */
export const referralMessages = defineMessages({
  en: {
    share: 'Share:',
    copyLink: 'Copy link',
    copied: 'Copied',
    sms: 'Text',
    email: 'Email',
    message: 'Join me on AllFantasy for smarter fantasy tools, league intel, and coaching from Chimmy.',
    subject: 'Join me on AllFantasy',
    copyFallback: 'Couldn\u2019t copy automatically. Press and hold (or select) the link to copy it:',
    offerTitle: 'Give a week, get a week',
    offerBody: (days: number): string =>
      `When a friend joins with your link and brings a league (imports theirs or joins yours), you both get ${days} days of AF Pro, free. No card needed, for either of you.`,
    offerFull: (cap: number): string =>
      `You've earned ${cap} free weeks in the last 30 days, the most a month holds. Friends who join still get theirs.`,
    offerProgress: (earned: number, cap: number): string => `You've earned ${earned} of ${cap} free weeks in the last 30 days.`,
  },
  es: {
    share: 'Compartir:',
    copyLink: 'Copiar enlace',
    copied: 'Copiado',
    sms: 'Mensaje',
    email: 'Correo',
    message: 'Únete a mí en AllFantasy: herramientas de fantasy más inteligentes, información de tu liga y consejos de Chimmy.',
    subject: 'Únete a mí en AllFantasy',
    copyFallback: 'No se pudo copiar automáticamente. Mantén pulsado (o selecciona) el enlace para copiarlo:',
    offerTitle: 'Regala una semana, gana una semana',
    offerBody: (days: number): string =>
      `Cuando un amigo se une con tu enlace y trae una liga (importa la suya o se une a la tuya), los dos reciben ${days} días de AF Pro gratis. Sin tarjeta, para ninguno de los dos.`,
    offerFull: (cap: number): string =>
      `Ganaste ${cap} semanas gratis en los últimos 30 días, el máximo de un mes. Los amigos que se unan igual reciben la suya.`,
    offerProgress: (earned: number, cap: number): string =>
      `Ganaste ${earned} de ${cap} semanas gratis en los últimos 30 días.`,
  },
})
