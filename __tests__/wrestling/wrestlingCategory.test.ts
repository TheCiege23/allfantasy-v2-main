import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_CATEGORY_IDS,
  NOTIFICATION_CATEGORY_LABELS,
  OPT_IN_NOTIFICATION_CATEGORY_IDS,
} from '@/lib/notification-settings/types'
import {
  getDefaultCategoryPreferences,
  resolveNotificationPreferences,
} from '@/lib/notification-settings/NotificationPreferenceResolver'
import { PUSH_NOTIFICATION_CATEGORIES } from '@/lib/push-notifications/categories'
import { translationsEn as en } from '@/lib/i18n/translations-en'
import { translationsEsParity as es } from '@/lib/i18n/translations-es-parity'

describe('wrestling notification category', () => {
  it('is a listed, labelled, opt-in category', () => {
    expect(NOTIFICATION_CATEGORY_IDS).toContain('wrestling')
    expect(OPT_IN_NOTIFICATION_CATEGORY_IDS).toContain('wrestling')
    expect(NOTIFICATION_CATEGORY_LABELS.wrestling).toMatch(/WWE & AEW/)
  })
  it('is off on every channel until the person turns it on', () => {
    expect(getDefaultCategoryPreferences('wrestling')).toEqual({ enabled: false, inApp: false, email: false, sms: false, push: false })
    expect(resolveNotificationPreferences(null).categories?.wrestling?.enabled).toBe(false)
  })
  it('switched on with bell and push, it stays on', () => {
    const p = resolveNotificationPreferences({ globalEnabled: true, categories: { wrestling: { enabled: true, inApp: true, push: true, email: false, sms: false } } } as never)
    expect(p.categories?.wrestling).toMatchObject({ enabled: true, inApp: true, push: true })
  })
  it('can push (the dispatcher drops push for an unlisted category)', () => {
    expect(PUSH_NOTIFICATION_CATEGORIES).toContain('wrestling')
  })
  it('has English and Spanish labels', () => {
    expect(en['settings.notifications.category.wrestling']).toBeTruthy()
    expect(es['settings.notifications.category.wrestling']).toBeTruthy()
  })
})
