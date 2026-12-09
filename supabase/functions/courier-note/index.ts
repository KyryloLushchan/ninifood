import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsFor } from '../_shared/cors.ts';
import { applyAdminNote } from '../_shared/courier-route.ts';
import { courierNoteText, replyOrders } from '../_shared/edit-notice.ts';
import { errMsg } from '../_shared/redact.ts';

/**
 * «📝 Комментарий курьеру» на один день доставки из карточки заказа (то же, что кнопка «📝» у точки в группе Courier). Тело: { day_id, note }
 * (пустой note — удалить). Запись и журнал (kind = 'courier_note') — RPC admin_set_courier_day_note от имени вызывающего (is_admin() внутри).
 * Затем (service role): перевод для курьера-вьетнамца и правка уже опубликованной точки в группе Courier; ответ в Orders на сообщение заказа.
 */
const ERRORS: Record<string, number> = { forbidden: 403, not_found: 404, order_not_active: 409, day_locked: 409, bad_note: 400, no_changes: 400, bad_request: 400 };

Deno.serve(async (req) => {
  const cors = corsFor(req.headers.get('origin'));
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, code: 'bad_request' }, 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: isAdmin, error: adminErr } = await db.rpc('is_admin');
  if (adminErr || isAdmin !== true) return json({ ok: false, code: 'forbidden' }, 403);

  let dayId = 0;
  let note = '';
  try {
    const b = await req.json();
    dayId = Number(b?.day_id);
    note = typeof b?.note === 'string' ? b.note : '';
  } catch { /* пусто */ }
  if (!Number.isInteger(dayId) || dayId <= 0 || note.length > 2000) return json({ ok: false, code: 'bad_request' }, 400);

  const { data, error } = await db.rpc('admin_set_courier_day_note', { p_day: dayId, p_note: note });
  if (error) {
    const code = Object.keys(ERRORS).find((c) => error.message.includes(c)) ?? 'server_error';
    if (code === 'server_error') console.error('courier-note rpc failed:', error.message);
    return json({ ok: false, code }, ERRORS[code] ?? 500);
  }
  const r = data as { order_id: string; order_number: string; tg_message_id: number | null; day_id: number; date: string; note_from: string | null; note_to: string | null };

  // Группа Courier: ошибки здесь комментарий не откатывают (он уже записан и попадёт в точку при публикации/сверке).
  let courier = 0;
  let courierFailed = false;
  try {
    const svc = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    courier = await applyAdminNote(svc, r.day_id, r.date, r.note_to);
  } catch (e) {
    courierFailed = true;
    console.error('courier-note: courier group update failed:', errMsg(e));
  }
  const { data: lg } = await db.from('orders').select('lang').eq('id', r.order_id).maybeSingle();
  const sent = await replyOrders(courierNoteText(r.order_number, lg?.lang, r.date, r.note_to), r.tg_message_id, `courier-note ${r.order_number}`);
  return json({ ok: true, telegram: sent ? 'sent' : 'failed', courier, courier_failed: courierFailed, date: r.date, note: r.note_to });
});
