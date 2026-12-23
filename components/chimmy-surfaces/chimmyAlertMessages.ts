import { defineMessages } from '@/lib/i18n/messages'

/** Copy for the Chimmy alert controls' own failure states (Settings › Notifications). */
export const chimmyAlertMessages = defineMessages({
  en: {
    loadFailed: 'We couldn’t load your Chimmy alert settings.',
    retry: 'Try again',
    saveFailed: 'That change didn’t save, so it was put back. Check your connection and try again.',
  },
  es: {
    loadFailed: 'No pudimos cargar tus ajustes de alertas de Chimmy.',
    retry: 'Reintentar',
    saveFailed: 'Ese cambio no se guardó, así que lo deshicimos. Revisa tu conexión e inténtalo de nuevo.',
  },
})
