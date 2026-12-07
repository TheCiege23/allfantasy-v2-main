import { defineMessages } from '@/lib/i18n/messages'

/**
 * /pricing guide copy (2026-11-14): the answer at the top, the yearly saving, Supreme's value in
 * numbers, and the folds. Prices arrive already formatted from the catalog — none is written here.
 */
export const pricingGuideMessages = defineMessages({
  en: {
    allBenefits: "See all benefits",
    headPlan: (plan: string) => `You’re on ${plan}`,
    headFree: (from: string) => `Every league is free. Plans from ${from} a month`,
    headFreeNoPrice: 'Every league is free',
    introSupreme: 'Every paid tool is included: AF Pro’s player tools, AF Commissioner’s league tools and AF Legacy.',
    introPlan: 'Your card is marked below. AF Supreme includes AF Pro, AF Commissioner and AF Legacy.',
    introFree: 'Creating, importing and running leagues never costs anything. Pay for more Chimmy answers and player tools, for commissioner tools, or buy tokens and pay only for what you use.',
    saveRange: (min: number, max: number): string => (min === max ? `Save ${min}% paying yearly` : `Save ${min}–${max}% paying yearly`),
    // `separately` is AF Pro + AF Commissioner bought apart; AF Legacy (included since 2026-11-27) comes on top.
    supremeMonth: (supreme: string, separately: string) => `AF Pro and AF Commissioner for ${supreme} a month instead of ${separately} — AF Legacy included.`,
    supremeYear: (supreme: string, separately: string) => `AF Pro and AF Commissioner for ${supreme} a year instead of ${separately} — AF Legacy included.`,
    inYourPlan: 'In your plan',
    // The AF Pro free trial (lib/monetization/freeTrial.ts) — web only; never shown in a store build.
    trialCta: (days: number) => `Start your ${days}-day free trial`,
    trialTerms: (days: number, price: string, per: string) =>
      `Free for ${days} days, then ${price} ${per}. Cancel before the trial ends and you won’t be charged.`,
    trialNewMembers: (days: number) => `New members get ${days} days free.`,
    trialPer: (interval: 'month' | 'year'): string => (interval === 'month' ? 'a month' : 'a year'),
    compareSummary: 'Compare every feature',
    comingSoon: (list: string) => `Coming soon on every plan: ${list}.`,
    tokensTitle: 'Or pay only for what you use',
    tokensSub: 'Tokens are for managers who do not want a subscription. Every action shows its cost before you click, and tokens you buy do not reset each month.',
  },
  es: {
    allBenefits: "Ver todos los beneficios",
    headPlan: (plan: string) => `Tienes ${plan}`,
    headFree: (from: string) => `Todas las ligas son gratis. Planes desde ${from} al mes`,
    headFreeNoPrice: 'Todas las ligas son gratis',
    introSupreme: 'Todas las herramientas de pago están incluidas: las de jugador de AF Pro, las de liga de AF Commissioner y AF Legacy.',
    introPlan: 'Tu tarjeta está marcada abajo. AF Supreme incluye AF Pro, AF Commissioner y AF Legacy.',
    introFree: 'Crear, importar y llevar ligas nunca cuesta nada. Paga por más respuestas de Chimmy y herramientas de jugador, por herramientas de comisionado, o compra tokens y paga solo por lo que uses.',
    saveRange: (min: number, max: number): string => (min === max ? `Ahorra ${min}% pagando al año` : `Ahorra ${min}–${max}% pagando al año`),
    supremeMonth: (supreme: string, separately: string) => `AF Pro y AF Commissioner por ${supreme} al mes en vez de ${separately}, con AF Legacy incluido.`,
    supremeYear: (supreme: string, separately: string) => `AF Pro y AF Commissioner por ${supreme} al año en vez de ${separately}, con AF Legacy incluido.`,
    inYourPlan: 'En tu plan',
    trialCta: (days) => `Empieza tu prueba gratis de ${days} días`,
    trialTerms: (days, price, per) =>
      `Gratis durante ${days} días y después ${price} ${per}. Cancela antes de que termine la prueba y no se te cobrará.`,
    trialNewMembers: (days) => `Los miembros nuevos tienen ${days} días gratis.`,
    trialPer: (interval) => (interval === 'month' ? 'al mes' : 'al año'),
    compareSummary: 'Comparar todas las funciones',
    comingSoon: (list: string) => `Próximamente en todos los planes: ${list}.`,
    tokensTitle: 'O paga solo por lo que uses',
    tokensSub: 'Los tokens son para quien no quiere suscripción. Cada acción muestra su costo antes de tocarla, y los tokens que compras no se reinician cada mes.',
  },
})
