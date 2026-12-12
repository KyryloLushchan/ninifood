import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/redact.ts';
import { errMsg } from '../_shared/redact.ts';
import { safeEqual } from '../_shared/security.ts';
import { esc, tg } from '../_shared/telegram.ts';
import { buildOrderText, getDeliveryHours, type OrderRow } from '../_shared/order-text.ts';
import { replyOrders, short } from '../_shared/edit-notice.ts';
import { notifyKitchenAfterFinal } from '../_shared/kitchen-change.ts';
import { statusView } from './view.ts';

/**
 * Обновить сообщение заказа в группе Orders после правки заказа: текст пересобирается из базы (ник, телефон, дни, порции, суммы, адрес, точка…),
 * кнопки — по текущему статусу; исходное сообщение РЕДАКТИРУЕТСЯ (editMessageText, у фото — editMessageCaption), нового поста нет.
 * Тело: {order: "NF-1186", note?: "дни 12.12 → 18.12"} — note (≤ 300) даёт ответ под сообщением «✏️ Изменено: …».
 * Доступ: x-cron-secret = CRON_SECRET или JWT админа (viewer и остальные — 403). verify_jwt = false (config.toml).
 * Нет сообщения (tg_message_id пусто) — ничего не правит (`no_message`; досылает tg-resend).
 * kitchen (необязательно): {date: "2026-12-12", changes: ["@ник −2 порц. (…)"]} — после итога кухне (сегодня, с 09:00) шлёт в Ops
 * «⚠️ Изменение после итога» + новый итог (тот же подсчёт, что change-portions: new + confirmed + delivered + доп. порции); иначе `skipped`.
 */
Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  if (req.method !== 'POST') return json({ ok: false, code: 'bad_request' }, 405);

  let allowed = await safeEqual(req.headers.get('x-cron-secret') ?? '', Deno.env.get('CRON_SECRET') ?? '');
  if (!allowed && req.headers.get('authorization')) {
    const anon = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('authorization')! } }, auth: { persistSession: false } });
    const { data, error } = await anon.rpc('is_admin');
    allowed = !error && data === true;
  }
  if (!allowed) return json({ ok: false, code: 'forbidden' }, 403);

  let number = '';
  let note = '';
  let kitchen: { date: string; changes: string[] } | null = null;
  try {
    const b = await req.json();
    number = String(b?.order ?? '').trim().toUpperCase();
    note = typeof b?.note === 'string' ? b.note.trim() : '';
    const k = b?.kitchen;
    if (k && typeof k.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k.date) && Array.isArray(k.changes)) {
      const changes = k.changes.map((x: unknown) => String(x ?? '').trim()).filter(Boolean).slice(0, 10).map((x: string) => esc(short(x, 200)));
      if (changes.length) kitchen = { date: k.date, changes };
    }
  } catch { /* пустое тело */ }
  if (!/^NF-\d+$/.test(number)) return json({ ok: false, code: 'bad_order' }, 400);

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: o } = await db.from('orders').select('*').eq('order_number', number).maybeSingle();
    if (!o) return json({ ok: false, code: 'not_found' }, 404);
    if (!o.tg_message_id) return json({ ok: false, code: 'no_message' }, 409);

    const { data: days } = await db.from('order_days').select('delivery_date').eq('order_id', o.id);
    const { data: last } = await db.from('order_edits').select('kind, created_at').eq('order_id', o.id).eq('kind', 'restore').order('created_at', { ascending: false }).limit(1);
    // «Восстановлен» — если восстановление не раньше последней смены статуса (restore-order пишет обе метки почти одновременно)
    const restored = !!last?.length && !!o.status_changed_at && new Date(last[0].created_at).getTime() >= new Date(o.status_changed_at).getTime() - 60_000;
    const view = statusView(o, restored);
    const text = buildOrderText(o as OrderRow, (days ?? []).map((d: { delivery_date: string }) => d.delivery_date), view.line, await getDeliveryHours(db));

    const chat_id = Deno.env.get('ORDERS_CHAT_ID')!;
    const base = { chat_id, message_id: o.tg_message_id, parse_mode: 'HTML', reply_markup: view.keyboard };
    const editText = () => tg('editMessageText', { ...base, text, disable_web_page_preview: true });
    const editCaption = () => tg('editMessageCaption', { ...base, caption: text });
    // фото с подписью или текст — заранее не известно (при длинной подписи send-order шлёт текст + фото ответом): пробуем по receipt_file_id, при «нет текста/подписи» — другой способ
    let r = o.receipt_file_id ? await editCaption() : await editText();
    if (!r.ok && /no text in the message|no caption|there is no (text|caption)/i.test(r.description ?? '')) r = o.receipt_file_id ? await editText() : await editCaption();
    const unchanged = !r.ok && /message is not modified/i.test(r.description ?? '');
    if (!r.ok && !unchanged) console.error(`order-refresh: edit failed for ${number}:`, r.description);
    const edited = r.ok ? 'edited' : unchanged ? 'unchanged' : 'failed';

    let reply: 'sent' | 'failed' | 'skipped' = 'skipped';
    if (note) reply = (await replyOrders(`✏️ <b>${esc(number)}</b> — изменено: ${esc(short(note, 300))}`, o.tg_message_id, 'order-refresh')) ? 'sent' : 'failed';

    const kitchenRes = kitchen ? await notifyKitchenAfterFinal(db, kitchen.date, kitchen.changes) : 'skipped';

    return json({ ok: edited !== 'failed', message: edited, reply, kitchen: kitchenRes }, edited === 'failed' ? 502 : 200);
  } catch (e) {
    console.error('order-refresh failed:', errMsg(e));
    return json({ ok: false, code: 'server_error' }, 500);
  }
});
