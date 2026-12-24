import { defineMessages } from '@/lib/i18n/messages'

/**
 * New copy for Settings › Security (and its passkey card), Preferences and Account. Strings those
 * screens already had stay in the shared dictionary (`settings.security.*` and so on).
 */

export const securityScreenMessages = defineMessages({
  en: {
    subtitle: 'How you sign in, and where you’re signed in.',
    groupSignIn: 'How you sign in',
    groupSessions: 'Where you’re signed in',
    addPhone: 'Add phone',
    noPhone: 'Add one to get text alerts and sign in with a code.',
    passwordOn: 'Changing it signs out your other devices.',
    recovery: (email: boolean, phone: boolean): string =>
      email && phone
        ? 'If you forget it, we can send a reset to your email or phone.'
        : email
          ? 'If you forget it, we can send a reset to your email.'
          : 'If you forget it, we can send a reset to your phone.',
    passwordChangedOthersOut: 'Password changed. Your other devices were signed out.',
    passwordChangedOthersMaybe:
      'Password changed, but we couldn’t sign out your other devices. Use “Sign out everywhere” below to end their sessions.',
    breached: 'That password has appeared in a known data breach. Please choose a different one.',
    tooManyPasswords: 'Too many incorrect passwords. Try again in 15 minutes.',
    setPasswordFirst: 'Set a password first, with the button below. Then you can change your email.',
    phoneTaken: 'That number is already linked to another account.',
    idleSaved: 'Saved.',
  },
  es: {
    subtitle: 'Cómo inicias sesión y dónde la tienes abierta.',
    groupSignIn: 'Cómo inicias sesión',
    groupSessions: 'Dónde tienes la sesión abierta',
    addPhone: 'Añadir teléfono',
    noPhone: 'Añade uno para recibir alertas por SMS e iniciar sesión con un código.',
    passwordOn: 'Al cambiarla se cierra la sesión en tus otros dispositivos.',
    recovery: (email, phone) =>
      email && phone
        ? 'Si la olvidas, podemos enviarte un restablecimiento a tu correo o a tu teléfono.'
        : email
          ? 'Si la olvidas, podemos enviarte un restablecimiento a tu correo.'
          : 'Si la olvidas, podemos enviarte un restablecimiento a tu teléfono.',
    passwordChangedOthersOut: 'Contraseña cambiada. Se cerró la sesión en tus otros dispositivos.',
    passwordChangedOthersMaybe:
      'Contraseña cambiada, pero no pudimos cerrar la sesión en tus otros dispositivos. Usa «Cerrar sesión en todas partes», más abajo.',
    breached: 'Esa contraseña ha aparecido en una filtración de datos conocida. Elige otra.',
    tooManyPasswords: 'Demasiadas contraseñas incorrectas. Inténtalo de nuevo en 15 minutos.',
    setPasswordFirst: 'Primero crea una contraseña con el botón de abajo. Después podrás cambiar tu correo.',
    phoneTaken: 'Ese número ya está vinculado a otra cuenta.',
    idleSaved: 'Guardado.',
  },
})

export const passkeyMessages = defineMessages({
  en: {
    title: (unlock: string): string => `Sign in with ${unlock}`,
    desc: 'No password to type. Your face or fingerprint stays on your device — we never see it.',
    on: 'On',
    fallbackName: 'Passkey',
    lastUsed: (day: string): string => `Last used ${day}`,
    added: (day: string): string => `Added ${day}`,
    remove: 'Remove',
    removing: 'Removing…',
    removeTitle: (name: string): string => `Remove ${name}?`,
    removeBody: (name: string): string =>
      `${name} can no longer sign in to AllFantasy with a passkey. You can set it up again from that device.`,
    cancel: 'Cancel',
    turnOn: (unlock: string): string => `Turn on ${unlock}`,
    addThisDevice: 'Set up this device too',
    settingUp: 'Setting up…',
    notHere: 'This browser can’t set one up. Open AllFantasy on a phone or computer with a screen lock to turn it on.',
    done: (unlock: string): string => `Done. Next time, tap “Sign in with ${unlock}”.`,
    removeFailed: 'Couldn’t remove it. Please try again.',
    loadFailed: 'We couldn’t load your passkeys.',
    retry: 'Try again',
  },
  es: {
    title: (unlock) => `Iniciar sesión con ${unlock}`,
    desc: 'Sin escribir contraseñas. Tu cara o tu huella no salen de tu dispositivo: nunca las vemos.',
    on: 'Activado',
    fallbackName: 'Clave de acceso',
    lastUsed: (day) => `Último uso: ${day}`,
    added: (day) => `Añadida: ${day}`,
    remove: 'Quitar',
    removing: 'Quitando…',
    removeTitle: (name) => `¿Quitar ${name}?`,
    removeBody: (name) =>
      `${name} ya no podrá iniciar sesión en AllFantasy con una clave de acceso. Puedes volver a configurarla desde ese dispositivo.`,
    cancel: 'Cancelar',
    turnOn: (unlock) => `Activar ${unlock}`,
    addThisDevice: 'Configurar también este dispositivo',
    settingUp: 'Configurando…',
    notHere:
      'Este navegador no puede configurarla. Abre AllFantasy en un teléfono o una computadora con bloqueo de pantalla para activarla.',
    done: (unlock) => `Listo. La próxima vez, toca «Inicia sesión con ${unlock}».`,
    removeFailed: 'No se pudo quitar. Inténtalo de nuevo.',
    loadFailed: 'No pudimos cargar tus claves de acceso.',
    retry: 'Reintentar',
  },
})

export const preferencesScreenMessages = defineMessages({
  en: {
    basicsTitle: 'Language, time and look',
    basicsDesc: 'These apply everywhere you’re signed in, once you save.',
    noSport: 'No default yet',
    sportHint: 'Opens first across the app. Pick the rest under Profile.',
    groupAuto: 'These save as you change them',
    unsaved: 'You have unsaved changes.',
    saveFailed: 'Couldn’t save your preferences. Please try again.',
  },
  es: {
    basicsTitle: 'Idioma, hora y aspecto',
    basicsDesc: 'Se aplican en todos los sitios donde tengas la sesión abierta, cuando guardes.',
    noSport: 'Sin deporte predeterminado',
    sportHint: 'Se abre primero en toda la app. Elige los demás en Perfil.',
    groupAuto: 'Estos se guardan al cambiarlos',
    unsaved: 'Tienes cambios sin guardar.',
    saveFailed: 'No se pudieron guardar tus preferencias. Inténtalo de nuevo.',
  },
})

export const accountScreenMessages = defineMessages({
  en: {
    openBilling: 'Plan and billing',
    checkingPlan: 'Checking…',
    signOutTitle: 'Sign out of this browser',
    signOutDesc: 'Your other devices stay signed in. To end those too, use “Sign out everywhere” in Security.',
  },
  es: {
    openBilling: 'Plan y facturación',
    checkingPlan: 'Comprobando…',
    signOutTitle: 'Cerrar sesión en este navegador',
    signOutDesc:
      'Tus otros dispositivos seguirán con la sesión abierta. Para cerrarla también ahí, usa «Cerrar sesión en todas partes» en Seguridad.',
  },
})
