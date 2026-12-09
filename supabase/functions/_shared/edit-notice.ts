// Короткие уведомления в группу Orders о правках заказа из админки (ответом на сообщение заказа, на языке заказа).
// Чистые функции текста — проверка: node --experimental-strip-types tools/order-edits-check/check.mts
import { dayLabel, dict } from './order-i18n.ts';
import { mapUrl, phoneText } from './order-text.ts';
import { esc, tg } from './telegram.ts';

/** Длинный текст в уведомлении обрезаем (полностью — в журнале правок карточки). */
export const short = (s: string, max = 120) => (s.length > max ? `${s.slice(0, max - 3)}…` : s);
const val = (s: string | null | undefined) => (s && s.trim() ? esc(short(s.trim())) : '—');
const changed = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() !== (b ?? '').trim();

/** «✏️ Изменены данные доставки NF-…» (отель/комментарий без смены адреса). null — менять нечего. */
export function detailsText(n: string, lang: string | null | undefined, x: { hotel_from?: string | null; hotel_to?: string | null; comment_from?: string | null; comment_to?: string | null }): string | null {
  const d = dict(lang);
  const lines: string[] = [];
  if (changed(x.hotel_from, x.hotel_to)) lines.push(`${d.hotel}: ${val(x.hotel_from)} → ${val(x.hotel_to)}`);
  if (changed(x.comment_from, x.comment_to)) lines.push(`${d.comment}: ${val(x.comment_from)} → ${val(x.comment_to)}`);
  return lines.length ? d.detailsChanged(esc(n), lines) : null;
}

/** «📍 Изменена точка на карте NF-…: Карта» (ссылка Google Maps на новую точку). */
export function pointText(n: string, lang: string | null | undefined, lat: number, lng: number): string {
  const d = dict(lang);
  const url = mapUrl(lat, lng) ?? '';
  return d.pointChanged(esc(n), `<a href="${url.replace(/&/g, '&amp;')}">${d.map}</a>`);
}

const phoneShown = (p: string | null | undefined) => (p && p.trim() ? esc(phoneText(p)) : '—');

/** «👤 Изменены контакты NF-…» — строки Telegram/Телефон, только то, что поменялось. null — ничего не поменялось. */
export function contactText(n: string, lang: string | null | undefined, x: { telegram_from?: string | null; telegram_to?: string | null; phone_from?: string | null; phone_to?: string | null }): string | null {
  const d = dict(lang);
  const lines: string[] = [];
  if (changed(x.telegram_from, x.telegram_to)) lines.push(`${d.telegram}: ${val(x.telegram_from)} → ${val(x.telegram_to)}`);
  if (changed(x.phone_from, x.phone_to)) lines.push(`${d.phone}: ${phoneShown(x.phone_from)} → ${phoneShown(x.phone_to)}`);
  return lines.length ? d.contactChanged(esc(n), lines) : null;
}

/** «📝 Комментарий курьеру NF-… на Ср 10.12: …» / «… удалён». */
export function courierNoteText(n: string, lang: string | null | undefined, date: string, note: string | null): string {
  const d = dict(lang);
  const day = dayLabel(date, lang);
  return note ? d.courierNoteSet(esc(n), day, esc(short(note, 300))) : d.courierNoteDeleted(esc(n), day);
}

/** Ответ на сообщение заказа в Orders (нет сообщения — просто в группу). false — Telegram не принял (правку это не откатывает). */
export async function replyOrders(text: string, replyTo: number | null | undefined, label: string): Promise<boolean> {
  const res = await tg('sendMessage', {
    chat_id: Deno.env.get('ORDERS_CHAT_ID')!,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(replyTo ? { reply_to_message_id: replyTo, allow_sending_without_reply: true } : {}),
  });
  if (!res.ok) console.error(`${label}: telegram failed:`, res.description);
  return res.ok;
}
