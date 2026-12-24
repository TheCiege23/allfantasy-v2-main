import { defineMessages } from '@/lib/i18n/messages'

/** Copy for the "Send a test" push button (the push cards in Settings › Notifications and /core). */
export const pushTestMessages = defineMessages({
  en: {
    send: 'Send a test',
    sending: 'Sending…',
    offline: 'Couldn’t reach AllFantasy. Check your connection and try again.',
    signIn: 'Sign in again, then retry.',
    rateLimited: 'Give it a minute before sending another test.',
    noDevices: 'Turn on alerts on this device first.',
    deviceOff:
      'Push is switched off for this kind of device. Turn it on under “Push alerts” in Settings › Notifications, save, and send the test again.',
    sentOne: 'Sent to your device. It should pop up within a few seconds.',
    sentMany: (n: number): string => `Sent to ${n} devices. It should pop up within a few seconds.`,
    sentOneButFailed: (hint: string): string => `Sent to your device. One other device didn’t accept it: ${hint}`,
    sentManyButFailed: (n: number, hint: string): string =>
      `Sent to ${n} devices. One other device didn’t accept it: ${hint}`,
    deliveryFailed: 'delivery failed.',
    failed: 'The test could not be sent.',
  },
  es: {
    send: 'Enviar una prueba',
    sending: 'Enviando…',
    offline: 'No pudimos conectar con AllFantasy. Revisa tu conexión e inténtalo de nuevo.',
    signIn: 'Vuelve a iniciar sesión e inténtalo de nuevo.',
    rateLimited: 'Espera un minuto antes de enviar otra prueba.',
    noDevices: 'Activa primero las alertas en este dispositivo.',
    deviceOff:
      'El push está desactivado para este tipo de dispositivo. Actívalo en «Alertas push», en Ajustes › Notificaciones, guarda y envía la prueba otra vez.',
    sentOne: 'Enviada a tu dispositivo. Debería aparecer en unos segundos.',
    sentMany: (n) => `Enviada a ${n} dispositivos. Debería aparecer en unos segundos.`,
    sentOneButFailed: (hint) => `Enviada a tu dispositivo. Otro dispositivo no la aceptó: ${hint}`,
    sentManyButFailed: (n, hint) => `Enviada a ${n} dispositivos. Otro dispositivo no la aceptó: ${hint}`,
    deliveryFailed: 'falló la entrega.',
    failed: 'No se pudo enviar la prueba.',
  },
})
