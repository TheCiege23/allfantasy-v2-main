import { defineMessages } from '@/lib/i18n/messages'

/** Copy for the token balance card (pricing surface and Settings › Billing). */
export const tokenBalanceMessages = defineMessages({
  en: {
    label: 'Chimmy token balance',
    title: 'Chimmy Tokens',
    panelTitle: 'Chimmy tokens',
    panelDesc: 'Pay-per-use credits for Chimmy actions. Tokens you buy never expire.',
    open: 'Open',
    available: 'available',
    loading: 'Loading your balance…',
    unavailable: 'We couldn’t load your balance.',
    bypass: 'Admin bypass — synthetic balance, no ledger history',
    retry: 'Retry balance',
  },
  es: {
    label: 'Saldo de tokens de Chimmy',
    title: 'Tokens de Chimmy',
    panelTitle: 'Tokens de Chimmy',
    panelDesc: 'Créditos de pago por uso para las acciones de Chimmy. Los tokens que compras no caducan.',
    open: 'Abrir',
    available: 'disponibles',
    loading: 'Cargando tu saldo…',
    unavailable: 'No pudimos cargar tu saldo.',
    bypass: 'Acceso admin: saldo sintético, sin historial',
    retry: 'Reintentar',
  },
})
