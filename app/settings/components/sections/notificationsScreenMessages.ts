import { defineMessages, type Catalog } from "@/lib/i18n/messages"
import type { TestNotificationOutcome } from "@/lib/notification-settings/testResultMessage"

/**
 * Copy for Settings › Notifications that is NEW with the 2026-12 pass. The screen's older strings
 * stay in the shared dictionary (`settings.notifications.*`); nothing here duplicates one.
 */
export const notificationsScreenMessages = defineMessages({
  en: {
    groupWhat: "What you hear about",
    groupWhenWhere: "When and where",
    groupFine: "Fine-tune",
    groupTools: "Tools",
    paused: "Notifications are paused. Your choices below are kept for when you turn them back on.",

    pushTitle: "Push alerts",
    pushDevicesHint:
      "Which kinds of device may get push alerts from this account. Each device still has to allow them once, below.",
    pushMobile: "Phones and tablets",
    pushDesktop: "Desktop browsers",

    allTitle: "Every category at once",
    allDesc: "A shortcut for the Email and Push switches under “By category”.",
    allEmail: "Email",
    allPush: "Push",
    allCount: (on: number, total: number): string =>
      on === total ? "On for every category" : on === 0 ? "Off for every category" : `On for ${on} of ${total} categories`,

    testDesc:
      "Sends one sample to the bell, email and text — whichever are on for the category you pick. Push has its own test under “Push alerts”.",
    testSaveFirst: "Save your changes first. The test uses your saved settings.",
    testFailed: "The test couldn’t be sent. Please try again.",
    testRateLimited: "That’s a lot of tests. Wait a minute, then try again.",
    testSent: (channels: string): string => `Test sent to ${channels}.`,
    testPartial: (channels: string, reasons: string): string => `Test sent to ${channels}. Not sent: ${reasons}.`,
    testBlocked: (reasons: string): string => `No test was sent: ${reasons}.`,
    testNone: "No test was sent. Turn this category on, with at least one way to reach you, then save.",
    list: (items: string[]): string => new Intl.ListFormat("en", { type: "conjunction" }).format(items),
    channel: (id: string): string =>
      id === "inApp" ? "your notification bell" : id === "email" ? "your email" : id === "sms" ? "your phone by text" : id,
    reason: (code: string): string => {
      switch (code) {
        case "global_disabled":
          return "notifications are turned off"
        case "category_disabled":
          return "this category is turned off"
        case "inapp_send_failed":
          return "the bell alert could not be saved"
        case "inapp_unavailable":
          return "bell alerts are unavailable"
        case "inapp_disabled":
          return "In-app is off for this category"
        case "email_send_failed":
          return "the email could not be sent"
        case "email_unavailable":
          return "this account has no email address"
        case "email_disabled":
          return "Email is off for this category"
        case "sms_send_failed":
          return "the text could not be sent"
        case "twilio_raw_sms_not_configured":
          return "text messages are not available yet"
        case "sms_unavailable":
          return "there is no verified phone number"
        case "sms_disabled":
          return "Text is off for this category"
        case "phone_missing":
          return "this account has no phone number"
        default:
          return code
      }
    },
  },
  es: {
    groupWhat: "De qué te avisamos",
    groupWhenWhere: "Cuándo y dónde",
    groupFine: "Ajuste fino",
    groupTools: "Herramientas",
    paused: "Las notificaciones están en pausa. Tus ajustes de abajo se conservan para cuando las reactives.",

    pushTitle: "Alertas push",
    pushDevicesHint:
      "Qué tipos de dispositivo pueden recibir alertas push de esta cuenta. Cada dispositivo debe permitirlas una vez, abajo.",
    pushMobile: "Teléfonos y tabletas",
    pushDesktop: "Navegadores de escritorio",

    allTitle: "Todas las categorías a la vez",
    allDesc: "Un atajo para los interruptores de Email y Push de «Por categoría».",
    allEmail: "Email",
    allPush: "Push",
    allCount: (on, total) =>
      on === total
        ? "Activado en todas las categorías"
        : on === 0
          ? "Desactivado en todas las categorías"
          : `Activado en ${on} de ${total} categorías`,

    testDesc:
      "Envía una muestra a la campana, al email y por SMS, según lo que esté activado en la categoría que elijas. El push tiene su propia prueba en «Alertas push».",
    testSaveFirst: "Guarda tus cambios primero. La prueba usa tus ajustes guardados.",
    testFailed: "No se pudo enviar la prueba. Inténtalo de nuevo.",
    testRateLimited: "Son muchas pruebas. Espera un minuto e inténtalo de nuevo.",
    testSent: (channels) => `Prueba enviada a ${channels}.`,
    testPartial: (channels, reasons) => `Prueba enviada a ${channels}. No se envió: ${reasons}.`,
    testBlocked: (reasons) => `No se envió ninguna prueba: ${reasons}.`,
    testNone: "No se envió ninguna prueba. Activa esta categoría, con al menos una vía para avisarte, y guarda.",
    list: (items) => new Intl.ListFormat("es", { type: "conjunction" }).format(items),
    channel: (id) =>
      id === "inApp" ? "tu campana de notificaciones" : id === "email" ? "tu email" : id === "sms" ? "tu teléfono por SMS" : id,
    reason: (code) => {
      switch (code) {
        case "global_disabled":
          return "las notificaciones están desactivadas"
        case "category_disabled":
          return "esta categoría está desactivada"
        case "inapp_send_failed":
          return "no se pudo guardar el aviso de la campana"
        case "inapp_unavailable":
          return "los avisos de la campana no están disponibles"
        case "inapp_disabled":
          return "«En la app» está desactivado en esta categoría"
        case "email_send_failed":
          return "no se pudo enviar el email"
        case "email_unavailable":
          return "esta cuenta no tiene email"
        case "email_disabled":
          return "el email está desactivado en esta categoría"
        case "sms_send_failed":
          return "no se pudo enviar el SMS"
        case "twilio_raw_sms_not_configured":
          return "los SMS aún no están disponibles"
        case "sms_unavailable":
          return "no hay un teléfono verificado"
        case "sms_disabled":
          return "el SMS está desactivado en esta categoría"
        case "phone_missing":
          return "esta cuenta no tiene teléfono"
        default:
          return code
      }
    },
  },
})

type NotificationsMessages = typeof notificationsScreenMessages extends Catalog<infer M> ? M : never

/**
 * The sentence shown after "Send test notification", in the reader's words.
 *
 * `describeTestNotificationResult` decides what happened and prints the route's machine values
 * ("Test sent via inApp. Not sent on: sms_unavailable."). That went on screen as it was. This turns
 * the same outcome into "Test sent to your notification bell. Not sent: there is no verified phone
 * number." Pure, so it is tested without rendering the screen.
 */
export function testResultSentence(m: NotificationsMessages, outcome: TestNotificationOutcome): string {
  const channels = m.list(outcome.channels.map((id) => m.channel(id)))
  // The same reason can arrive twice (once for the account, once for a channel); say it once.
  const reasons = m.list([...new Set(outcome.reasons.map((code) => m.reason(code)))])
  if (outcome.kind === "sent") return m.testSent(channels)
  if (outcome.kind === "partial") return m.testPartial(channels, reasons)
  if (outcome.kind === "blocked") return m.testBlocked(reasons)
  return m.testNone
}
