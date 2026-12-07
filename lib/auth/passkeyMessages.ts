import { defineMessages, messagesFor } from '@/lib/i18n/messages'

const messages = defineMessages({
  en: {
    fingerprint: 'your fingerprint',
    passkey: 'a passkey',
    signIn: (method: string) => `Sign in with ${method}`,
    signingIn: 'Signing in…',
    offer: (method: string) => `Sign in with ${method} next time?`,
    ready: "You're all set",
    nextTime: (method: string) => `Next time, tap “Sign in with ${method}”.`,
    privacy: 'Skip the password next time. Your device keeps your biometric data and PIN private.',
    turnOn: (method: string) => `Set up ${method}`,
    settingUp: 'Setting up…',
    notNow: 'Not now',
    retry: "That didn't work. Please try again.",
    setupError: 'Could not set up a passkey. Try again or continue.',
    signInError: 'Could not sign in with that passkey. Try another sign-in method.',
    suspended: "This account can't sign in right now. Email support@allfantasy.ai.",
    alreadySetUp: 'This device is already set up.',
  },
  es: {
    fingerprint: 'tu huella digital',
    passkey: 'una clave de acceso',
    signIn: (method) => `Inicia sesión con ${method}`,
    signingIn: 'Iniciando sesión…',
    offer: (method) => `¿Iniciar sesión con ${method} la próxima vez?`,
    ready: 'Todo listo',
    nextTime: (method) => `La próxima vez, selecciona «Inicia sesión con ${method}».`,
    privacy: 'Entra sin contraseña la próxima vez. Tu dispositivo protege tus datos biométricos y tu PIN.',
    turnOn: (method) => `Configurar ${method}`,
    settingUp: 'Configurando…',
    notNow: 'Ahora no',
    retry: 'Algo salió mal. Inténtalo de nuevo.',
    setupError: 'No se pudo configurar la clave de acceso. Inténtalo de nuevo o continúa.',
    signInError: 'No se pudo iniciar sesión con esa clave. Prueba otro método.',
    suspended: 'Esta cuenta no puede iniciar sesión en este momento. Escribe a support@allfantasy.ai.',
    alreadySetUp: 'Este dispositivo ya está configurado.',
  },
})

export function passkeyCopy(language: string, unlock: string) {
  const copy = messagesFor(messages, language)
  const method = unlock === 'your fingerprint' ? copy.fingerprint : unlock === 'a passkey' ? copy.passkey : unlock
  return { copy, method }
}

export function passkeyError(language: string, message: string | undefined, action: 'signIn' | 'setup'): string {
  const copy = messagesFor(messages, language)
  if (!message) return copy.retry
  if (language !== 'es') return message
  if (message === messages.en.suspended) return copy.suspended
  if (message === messages.en.alreadySetUp) return copy.alreadySetUp
  if (message === messages.en.retry) return copy.retry
  return action === 'signIn' ? copy.signInError : copy.setupError
}
