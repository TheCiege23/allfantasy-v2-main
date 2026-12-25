import { notificationImageUrl } from './notificationImages'
import { escapeHtml } from '@/lib/trade-intel/tradeGradeEmail'

type Action = { label: string; href: string }

export type NotificationEmailItem = {
  title: string
  detail?: string
  imageUrls?: readonly (string | null | undefined)[]
}

type Section = {
  title?: string
  caption?: string
  items: readonly NotificationEmailItem[]
  actions?: readonly Action[]
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif"
const PAPER = '#f2f6f3'
const INK = '#17271e'
const MUTED = '#475a50'
const ACCENT = '#146347'
const LINE = '#dce6df'

function actionLink(action: Action, primary: boolean): string {
  const style = primary
    ? `background:${ACCENT};color:#ffffff;border-radius:9px;text-decoration:none;padding:11px 15px;line-height:22px`
    : `color:${ACCENT};text-decoration:underline;padding:11px 0;line-height:22px`
  if (!/^https?:\/\//i.test(action.href) && !/^\/(?![\/\\])/.test(action.href)) return ''
  return `<a href="${escapeHtml(action.href)}" style="display:inline-block;font-size:14px;font-weight:650;${style}">${escapeHtml(action.label)}</a>`
}

function itemRow(item: NotificationEmailItem, separated: boolean): string {
  const photos = (item.imageUrls ?? []).flatMap((value) => {
    const src = notificationImageUrl(value)
    return src ? [src] : []
  }).slice(0, 2)
  return `<tr><td style="padding:${separated ? '12px 0 0' : '0'}">
    <table role="presentation" cellspacing="0" cellpadding="0" width="100%"><tr>
      ${photos.map((src, i) => `<td valign="top" width="${i === 0 && photos.length > 1 ? 40 : 54}">
        <img src="${escapeHtml(src)}" alt="" width="38" height="38" style="display:block;width:38px;height:38px;border-radius:50%;background:#e6efe8;object-fit:cover;border:0">
      </td>`).join('')}
      <td valign="middle" style="font-family:${FONT}">
        <div style="font-size:16px;line-height:1.35;color:${INK};overflow-wrap:anywhere"><strong>${escapeHtml(item.title)}</strong></div>
        ${item.detail ? `<div style="margin-top:3px;font-size:14px;line-height:1.5;color:${MUTED};white-space:pre-line;overflow-wrap:anywhere">${escapeHtml(item.detail)}</div>` : ''}
      </td>
    </tr></table>
  </td></tr>`
}

export function renderNotificationEmail(args: {
  category: string
  title: string
  summary?: string
  sections: readonly Section[]
  footerAction?: Action
  baseUrl?: string | null
  /** The reader's language, for the shell's own words. Everything else arrives already worded. */
  language?: string
}): string {
  const spanish = args.language === 'es'
  const preferences = args.baseUrl
    ? actionLink({ href: `${args.baseUrl}/settings?tab=notifications`, label: spanish ? 'Gestionar notificaciones' : 'Manage notifications' }, false)
    : ''
  const footerLinks = [
    args.footerAction ? actionLink(args.footerAction, false) : '',
    preferences,
  ].filter(Boolean)
  const sections = args.sections.map((section) => `<tr><td style="padding-bottom:12px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="border:1px solid ${LINE};border-radius:16px;background:#ffffff">
      <tr><td style="padding:18px;font-family:${FONT}">
        ${section.title ? `<div style="margin-bottom:${section.caption ? 3 : 13}px;font-size:14px;font-weight:700;line-height:1.4;color:${MUTED};overflow-wrap:anywhere">${escapeHtml(section.title)}</div>` : ''}
        ${section.caption ? `<div style="margin-bottom:12px;font-size:13px;line-height:1.4;color:${MUTED}">${escapeHtml(section.caption)}</div>` : ''}
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${section.items.map((item, i) => itemRow(item, i > 0)).join('')}</table>
        ${section.actions?.length ? `<div style="margin-top:12px">${section.actions.map((action, i) => `<span style="display:inline-block;margin:0 12px 4px 0">${actionLink(action, i === 0)}</span>`).join('')}</div>` : ''}
      </td></tr>
    </table>
  </td></tr>`).join('')
  return `<!DOCTYPE html>
<html lang="${spanish ? 'es' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${PAPER};color:${INK}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${PAPER}"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;text-align:left;font-family:${FONT}">
    <tr><td style="padding:1px 3px 20px">
      <div style="font-size:14px;font-weight:750;color:${ACCENT}">AllFantasy</div>
      <div style="margin-top:16px;font-size:13px;font-weight:650;color:${MUTED}">${escapeHtml(args.category)}</div>
      <h1 style="margin:5px 0 0;font-size:29px;line-height:1.15;letter-spacing:-0.025em;color:${INK}">${escapeHtml(args.title)}</h1>
      ${args.summary ? `<p style="margin:8px 0 0;font-size:15px;line-height:1.45;color:${MUTED}">${escapeHtml(args.summary)}</p>` : ''}
    </td></tr>
    ${sections}
    ${footerLinks.length ? `<tr><td style="padding:0 3px;font-family:${FONT}">${footerLinks.map((link) => `<span style="display:inline-block;margin-right:20px">${link}</span>`).join('')}</td></tr>` : ''}
  </table>
</td></tr></table>
</body>
</html>`
}
