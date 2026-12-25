import { defineMessages, translateKnown } from '@/lib/i18n/messages'

/** Your plan and tokens, beside a paid feature (`InContextMonetizationCard`). */
export const planCardMessages = defineMessages({
  en: {
    loading: 'Loading monetization details...',
    free: 'Free',
    refresh: 'Refresh',
    noBalance: '— tokens (unavailable)',
    balance: (n: number) => `${n} tokens`,
    withSupreme: 'Included with AF Supreme bundle inheritance',
    withPlan: 'Included with your plan',
    required: (plan: string | null) => `${plan ?? 'Premium'} required`,
    cost: (n: number) => `Cost before run: ${n} token${n === 1 ? '' : 's'}`,
    included: 'This feature is included with your subscription. Tokens only apply to token-metered actions where policy requires.',
    unlock: (plan: string) => `Unlock with ${plan}`,
    seeOptions: 'See upgrade options',
    buyTokens: 'Buy tokens',
    getSupreme: 'Get AF Supreme',
    requiredHere: (plan: string) => `${plan} is required for this action.`,
  },
  es: {
    loading: 'Cargando tu plan y tus tokens...',
    free: 'Gratis',
    refresh: 'Actualizar',
    noBalance: '— tokens (no disponible)',
    balance: (n) => `${n} ${n === 1 ? 'token' : 'tokens'}`,
    withSupreme: 'Incluido en AF Supreme',
    withPlan: 'Incluido en tu plan',
    required: (plan) => (plan ? `Necesitas ${plan}` : 'Necesitas un plan de pago'),
    cost: (n) => `Cuesta ${n} ${n === 1 ? 'token' : 'tokens'}`,
    included: 'Esto está incluido en tu suscripción. Los tokens solo se usan en lo que se cobra aparte.',
    unlock: (plan) => `Obtener con ${plan}`,
    seeOptions: 'Ver los planes',
    buyTokens: 'Comprar tokens',
    getSupreme: 'Obtener AF Supreme',
    requiredHere: (plan) => `Necesitas ${plan} para esto.`,
  },
})

/** Why a feature is locked, as the server words it (`FeatureGateService`). */
export const planLockMessages = defineMessages({
  en: {
    upgrade: 'Upgrade to access this feature.',
    pastDue: 'Subscription is past due. Update billing to restore premium access.',
    expired: 'Subscription expired. Renew to restore premium access.',
    notLoaded: 'Unable to load monetization context.',
  },
  es: {
    upgrade: 'Mejora tu plan para usar esto.',
    pastDue: 'Tu suscripción tiene un pago pendiente. Actualiza tu método de pago para recuperar el acceso.',
    expired: 'Tu suscripción venció. Renuévala para recuperar el acceso.',
    notLoaded: 'No se pudieron cargar tu plan y tus tokens.',
  },
})

/** A lock message in the reader's language; one the app did not write is shown as it came. */
export function planLockText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const named = /^(.+) is required to access this feature\.$/.exec(english)
  return named ? `Necesitas ${named[1]} para usar esto.` : translateKnown(planLockMessages, english, 'es')
}
