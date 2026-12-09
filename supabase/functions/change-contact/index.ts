import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsFor } from '../_shared/cors.ts';
import { contactText, replyOrders } from '../_shared/edit-notice.ts';
import '../_shared/redact.ts';

/**
 * Ник Telegram и/или телефон клиента из админки. Тело: { id, telegram?, phone?, also? } (поле не передано — не меняется; телефон «+84XXXXXXXXX»).
 * В БД всё делает RPC admin_change_contact от имени вызывающего (is_admin() внутри): заказы, профиль клиента, журнал kind = 'telegram',
 * перенос постоянных заметок курьеру/кухне на новый ник/телефон. Затем — ответ в Orders на сообщение каждого заказа.
 */
const ERRORS: Record<string, number> = { forbidden: 403, not_found: 404, order_not_active: 409, no_future_days: 409, other_client: 400, bad_nick: 400, bad_phone: 400, no_changes: 400, bad_request: 400 };
const uuid = /^[0-9a-f-]{36}$/i;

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

  let id = '';
  let telegram: string | null = null;
  let phone: string | null = null;
  let also: string[] = [];
  try {
    const b = await req.json();
    id = typeof b?.id === 'string' ? b.id : '';
    telegram = typeof b?.telegram === 'string' ? b.telegram.trim().slice(0, 64) : null;
    phone = typeof b?.phone === 'string' ? b.phone.trim().slice(0, 32) : null;
    also = Array.isArray(b?.also) ? b.also.filter((x: unknown) => typeof x === 'string' && uuid.test(x)).slice(0, 20) : [];
  } catch { /* пусто */ }
  if (!uuid.test(id) || (telegram === null && phone === null)) return json({ ok: false, code: 'bad_request' }, 400);

  const { data, error } = await db.rpc('admin_change_contact', { p_order: id, p_telegram: telegram, p_phone: phone, p_also: also });
  if (error) {
    const code = Object.keys(ERRORS).find((c) => error.message.includes(c)) ?? 'server_error';
    if (code === 'server_error') console.error('change-contact rpc failed:', error.message);
    return json({ ok: false, code }, ERRORS[code] ?? 500);
  }
  type R = { id: string; order_number: string; tg_message_id: number | null; telegram_from: string | null; telegram_to: string | null; phone_from: string | null; phone_to: string | null; days: string[] };
  const r = data as { orders: R[]; notes: { courier: string | null; kitchen: string | null } };

  let failed = 0;
  const { data: langs } = await db.from('orders').select('id, lang').in('id', r.orders.map((o) => o.id));
  for (const o of r.orders) {
    const lang = (langs ?? []).find((x: { id: string; lang: string | null }) => x.id === o.id)?.lang;
    const text = contactText(o.order_number, lang, o);
    if (text && !(await replyOrders(text, o.tg_message_id, `change-contact ${o.order_number}`))) failed++;
  }
  return json({ ok: true, telegram: failed ? 'failed' : 'sent', notes: r.notes, orders: r.orders.map((o) => ({ id: o.id, order_number: o.order_number, days: o.days })) });
});
