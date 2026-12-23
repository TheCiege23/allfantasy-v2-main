import { defineMessages } from '@/lib/i18n/messages'

/**
 * Copy for the rebuilt Settings screens (2026-12-23): Profile, Connected Accounts, Billing and the
 * Notifications fixes. One catalog per screen, English and Spanish side by side, so a string that
 * exists in one language cannot be missing from the other without the test for it going red.
 */

export const profileScreenMessages = defineMessages({
  en: {
    changePhoto: 'Change your profile picture',
    uploadPhoto: 'Upload a photo',
    replacePhoto: 'Replace photo',
    removePhoto: 'Remove photo',
    removing: 'Removing…',
    photoHint: (mb: number): string => `JPG, PNG, GIF or WebP, up to ${mb} MB.`,
    dragHint: 'You can also drag a picture onto your avatar.',
    dropHere: 'Drop to upload',
    photoUpdated: 'Photo updated.',
    photoRemoved: 'Photo removed.',
    notAnImage: 'That file is not a picture we can use. Pick a JPG, PNG, GIF or WebP.',
    usernameFixed: 'Your username can’t be changed.',
    pickAvatar: 'Or pick an avatar',
    pickAvatarReplaces: 'Picking one replaces your photo when you save.',
    aboutTitle: 'About you',
    aboutDesc: 'Your name, a short bio and the sports you play.',
    displayNameHint: 'What other managers see in chat, standings and trades.',
    previewTitle: 'How others see you',
    previewDesc: 'Updates as you type. Nobody else sees a change until you save.',
    previewNoBio: 'No bio yet.',
    viewProfile: 'Open your profile page',
    unsaved: 'You have unsaved changes.',
    saveFailed: 'Couldn’t save your profile. Check the message at the top and try again.',
  },
  es: {
    changePhoto: 'Cambiar tu foto de perfil',
    uploadPhoto: 'Subir una foto',
    replacePhoto: 'Cambiar foto',
    removePhoto: 'Quitar foto',
    removing: 'Quitando…',
    photoHint: (mb: number): string => `JPG, PNG, GIF o WebP, hasta ${mb} MB.`,
    dragHint: 'También puedes arrastrar una imagen sobre tu avatar.',
    dropHere: 'Suelta para subir',
    photoUpdated: 'Foto actualizada.',
    photoRemoved: 'Foto quitada.',
    notAnImage: 'Ese archivo no es una imagen que podamos usar. Elige un JPG, PNG, GIF o WebP.',
    usernameFixed: 'Tu nombre de usuario no se puede cambiar.',
    pickAvatar: 'O elige un avatar',
    pickAvatarReplaces: 'Si eliges uno, sustituirá tu foto al guardar.',
    aboutTitle: 'Sobre ti',
    aboutDesc: 'Tu nombre, una biografía corta y los deportes que juegas.',
    displayNameHint: 'Lo que ven los demás mánagers en el chat, la clasificación y los traspasos.',
    previewTitle: 'Cómo te ven los demás',
    previewDesc: 'Se actualiza mientras escribes. Nadie más ve un cambio hasta que guardas.',
    previewNoBio: 'Aún sin biografía.',
    viewProfile: 'Abrir tu página de perfil',
    unsaved: 'Tienes cambios sin guardar.',
    saveFailed: 'No se pudo guardar tu perfil. Revisa el mensaje de arriba e inténtalo de nuevo.',
  },
})

/**
 * Settings › Billing.
 *
 * ⚠ NO SENTENCE HERE SAYS "RENEWS". A Stripe row does not record that a subscriber turned renewal
 * off (lib/subscription/billingSummary.ts), so the tab can say when the paid period ends and — when
 * the store told us — that a plan will not renew. It cannot promise a renewal.
 */
export const billingScreenMessages = defineMessages({
  en: {
    subtitle: 'Your plan, how it’s billed, and your Chimmy tokens.',
    pillActive: 'Active',
    pillGrace: 'Payment issue',
    pillPastDue: 'Payment failed',
    pillEnded: 'Ended',
    pillFree: 'Free',
    pillUnknown: 'Unknown',
    pillAdmin: 'Admin access',
    freeBlurb: 'Leagues, drafts and imports are free. A plan adds the deeper tools on top.',
    previousEnded: (date: string): string => `Your last plan ended ${date}.`,
    intervalMonthly: 'Monthly',
    intervalYearly: 'Yearly',
    storeStripe: 'Billed by card',
    storeApple: 'Billed through the App Store',
    storeGooglePlay: 'Billed through Google Play',
    storeReward: 'A reward — nothing is billed',
    includedWithAccount: 'Included with your account',
    periodEnds: (date: string): string => `Current period ends ${date}`,
    endsNoRenew: (date: string): string => `Ends ${date} · won’t renew`,
    accessThrough: (date: string): string => `Access through ${date}`,
    graceLine: (date: string): string => `Payment didn’t go through · access until ${date}`,
    graceLineNoDate: 'Payment didn’t go through',
    pastDueLine: 'Payment failed · plan paused',
    graceAlert: (date: string): string =>
      `Your last payment didn’t go through. You keep access until ${date} — update your payment method to stay subscribed.`,
    graceAlertNoDate: 'Your last payment didn’t go through. Update your payment method to stay subscribed.',
    pastDueAlert: (plan: string): string =>
      `Your last payment failed, so ${plan} is paused. Update your payment method to get it back.`,
    pastDueAlertNoPlan: 'Your last payment failed, so your plan is paused. Update your payment method to get it back.',
    updatePayment: 'Update payment method',
    portalHint: 'Your card, receipts and cancellation are in the billing portal.',
    storeHintApple: 'Change or cancel this plan in your App Store subscriptions.',
    storeHintGooglePlay: 'Change or cancel this plan in Google Play, under Payments & subscriptions.',
    noBillingAccount: 'There’s no card on file to manage — this plan isn’t billed to a card here.',
    noBillingAccountFree: 'There’s nothing to manage yet: you don’t have a subscription billed to a card.',
    verifyFailed: 'We couldn’t check your plan just now. Nothing has changed on your account.',
    retry: 'Try again',
    playManageFallback: 'Open Google Play → Payments & subscriptions → Subscriptions to manage your plan.',
    includesTitle: 'What your plan includes',
    addsTitle: 'What a plan adds',
    comparePlans: 'Compare plans',
    tokensBuy: 'Get more tokens',
  },
  es: {
    subtitle: 'Tu plan, cómo se cobra y tus tokens de Chimmy.',
    pillActive: 'Activo',
    pillGrace: 'Problema de pago',
    pillPastDue: 'Pago fallido',
    pillEnded: 'Finalizado',
    pillFree: 'Gratis',
    pillUnknown: 'Desconocido',
    pillAdmin: 'Acceso admin',
    freeBlurb: 'Las ligas, los drafts y las importaciones son gratis. Un plan añade las herramientas avanzadas.',
    previousEnded: (date: string): string => `Tu último plan terminó el ${date}.`,
    intervalMonthly: 'Mensual',
    intervalYearly: 'Anual',
    storeStripe: 'Se cobra con tarjeta',
    storeApple: 'Se cobra a través del App Store',
    storeGooglePlay: 'Se cobra a través de Google Play',
    storeReward: 'Una recompensa: no se cobra nada',
    includedWithAccount: 'Incluido con tu cuenta',
    periodEnds: (date: string): string => `El periodo actual termina el ${date}`,
    endsNoRenew: (date: string): string => `Termina el ${date} · no se renovará`,
    accessThrough: (date: string): string => `Acceso hasta el ${date}`,
    graceLine: (date: string): string => `El pago no se completó · acceso hasta el ${date}`,
    graceLineNoDate: 'El pago no se completó',
    pastDueLine: 'Pago fallido · plan en pausa',
    graceAlert: (date: string): string =>
      `Tu último pago no se completó. Conservas el acceso hasta el ${date}: actualiza tu método de pago para seguir suscrito.`,
    graceAlertNoDate: 'Tu último pago no se completó. Actualiza tu método de pago para seguir suscrito.',
    pastDueAlert: (plan: string): string =>
      `Tu último pago falló y ${plan} está en pausa. Actualiza tu método de pago para recuperarlo.`,
    pastDueAlertNoPlan: 'Tu último pago falló y tu plan está en pausa. Actualiza tu método de pago para recuperarlo.',
    updatePayment: 'Actualizar método de pago',
    portalHint: 'Tu tarjeta, los recibos y la cancelación están en el portal de facturación.',
    storeHintApple: 'Cambia o cancela este plan en tus suscripciones del App Store.',
    storeHintGooglePlay: 'Cambia o cancela este plan en Google Play, en Pagos y suscripciones.',
    noBillingAccount: 'No hay ninguna tarjeta que gestionar: este plan no se cobra con tarjeta aquí.',
    noBillingAccountFree: 'Aún no hay nada que gestionar: no tienes una suscripción cobrada con tarjeta.',
    verifyFailed: 'No pudimos comprobar tu plan ahora mismo. No ha cambiado nada en tu cuenta.',
    retry: 'Reintentar',
    playManageFallback: 'Abre Google Play → Pagos y suscripciones → Suscripciones para gestionar tu plan.',
    includesTitle: 'Qué incluye tu plan',
    addsTitle: 'Qué añade un plan',
    comparePlans: 'Comparar planes',
    tokensBuy: 'Conseguir más tokens',
  },
})

/* ── Connected Accounts ─────────────────────────────────────────────────── */
export const connectedScreenMessages = defineMessages({
  en: {
    subtitle: 'The ways you sign in, the apps you have linked, and the fantasy platforms we can import from.',
    dismiss: 'Dismiss',
    retry: 'Try again',
    // Sign in with
    signInDesc: 'Extra ways to sign in to this AllFantasy account.',
    signInLinked: (provider: string): string => `You can sign in with ${provider}`,
    signInNotLinked: 'Not linked',
    signInOnly: 'Your only sign-in method. Add another before removing it.',
    signInNone: 'No other sign-in methods are available right now.',
    signInLoadFailed: 'We couldn’t load your sign-in methods.',
    linkTitle: (provider: string): string => `Link ${provider} to this account?`,
    linkBody: (provider: string, email: string): string =>
      `Choose the ${provider} account that uses ${email}. If you pick one with a different email, you are signed in to a separate AllFantasy account instead of linking it here.`,
    linkContinue: (provider: string): string => `Continue to ${provider}`,
    linkNeedsEmail: (provider: string): string =>
      `${provider} is matched to your account by email, and this account has no email yet. Add and verify one in Security first.`,
    lastMethodBody:
      'After this, you sign in with your email and password. If you have never set a password, set one in Security first, or you will need a password reset to get back in.',
    // Apps
    appsTitle: 'Apps',
    appsDesc: 'Chat and music linked to your account.',
    comingSoon: 'Coming soon',
    spotifyOnlySignIn:
      'Spotify is the only way you sign in. Set a password or add another sign-in method before disconnecting it.',
    // Fantasy platforms
    espnFoldTitle: 'ESPN private leagues',
    espnFoldSub: 'Connect with the AllFantasy extension, or paste your ESPN cookies.',
    mflFoldTitle: 'MyFantasyLeague API key',
    mflFoldSub: 'MFL needs a key from your account to read any league.',
    yahooConnected: 'Yahoo connected.',
    yahooError: 'Yahoo couldn’t be connected. Please try again.',
    yahooUnavailable: 'Yahoo sign-in isn’t available right now.',
  },
  es: {
    subtitle: 'Cómo inicias sesión, las apps que has vinculado y las plataformas de fantasy desde las que podemos importar.',
    dismiss: 'Cerrar',
    retry: 'Reintentar',
    signInDesc: 'Otras formas de iniciar sesión en esta cuenta de AllFantasy.',
    signInLinked: (provider: string): string => `Puedes iniciar sesión con ${provider}`,
    signInNotLinked: 'Sin vincular',
    signInOnly: 'Tu única forma de iniciar sesión. Añade otra antes de quitarla.',
    signInNone: 'No hay otros métodos de inicio de sesión disponibles ahora mismo.',
    signInLoadFailed: 'No pudimos cargar tus métodos de inicio de sesión.',
    linkTitle: (provider: string): string => `¿Vincular ${provider} a esta cuenta?`,
    linkBody: (provider: string, email: string): string =>
      `Elige la cuenta de ${provider} que usa ${email}. Si eliges una con otro correo, entrarás en una cuenta de AllFantasy distinta en lugar de vincularla aquí.`,
    linkContinue: (provider: string): string => `Continuar con ${provider}`,
    linkNeedsEmail: (provider: string): string =>
      `${provider} se asocia a tu cuenta por correo, y esta cuenta aún no tiene correo. Añade y verifica uno en Seguridad primero.`,
    lastMethodBody:
      'Después de esto, inicias sesión con tu correo y contraseña. Si nunca has creado una contraseña, créala primero en Seguridad, o tendrás que restablecerla para volver a entrar.',
    appsTitle: 'Apps',
    appsDesc: 'Chat y música vinculados a tu cuenta.',
    comingSoon: 'Próximamente',
    spotifyOnlySignIn:
      'Spotify es tu única forma de iniciar sesión. Crea una contraseña o añade otro método antes de desconectarlo.',
    espnFoldTitle: 'Ligas privadas de ESPN',
    espnFoldSub: 'Conecta con la extensión de AllFantasy o pega tus cookies de ESPN.',
    mflFoldTitle: 'Clave API de MyFantasyLeague',
    mflFoldSub: 'MFL necesita una clave de tu cuenta para leer cualquier liga.',
    yahooConnected: 'Yahoo conectado.',
    yahooError: 'No se pudo conectar Yahoo. Inténtalo de nuevo.',
    yahooUnavailable: 'El inicio de sesión con Yahoo no está disponible ahora mismo.',
  },
})
