import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsFor } from '../_shared/cors.ts';
import { geocodeAddress } from '../_shared/geocode.ts';
import { expandMapsLink } from '../_shared/maps-link.ts';
import { parsePoint } from '../_shared/point.ts';
import { pointText, replyOrders } from '../_shared/edit-notice.ts';
import '../_shared/redact.ts';

/**
 * «📍 Изменить точку» из админки (и для заказа без точки, и для заказа с неверной точкой). Тело: { id, input, also? } — input: ссылка Google Maps
 * (в т.ч. короткая maps.app.goo.gl, разворачиваем здесь, переходы только по google-доменам) или «lat, lng». also — другие активные заказы клиента
 * с тем же адресом. В БД всё делает RPC admin_change_point от имени вызывающего (is_admin() внутри: журнал kind = 'point', сброс point_diff_m,
 * точка в профиле клиента). Затем — ответ в Orders на сообщение каждого заказа. Маршрут в группе Courier подтянет cron courier-route-sync (до 16:00).
 */
const ERRORS: Record<string, number> = { forbidden: 403, not_found: 404, order_not_active: 409, no_future_days: 409, other_client: 400, other_address: 400, bad_point: 422, no_changes: 400, bad_request: 400 };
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
  let input = '';
  let also: string[] = [];
  try {
    const b = await req.json();
    id = typeof b?.id === 'string' ? b.id : '';
    input = typeof b?.input === 'string' ? b.input.trim().slice(0, 2000) : '';
    also = Array.isArray(b?.also) ? b.also.filter((x: unknown) => typeof x === 'string' && uuid.test(x)).slice(0, 20) : [];
  } catch { /* пусто */ }
  if (!uuid.test(id) || !input) return json({ ok: false, code: 'bad_request' }, 400);

  let hit = parsePoint(input);
  if (!hit && /^https?:\/\//i.test(input)) {
    const r = await expandMapsLink(input);
    hit = r.point ?? (r.query ? await geocodeAddress(r.query) : null); // короткая ссылка может вести на ?q=<адрес> без координат
  }
  if (!hit) return json({ ok: false, code: 'not_found' }, 422);

  const { data, error } = await db.rpc('admin_change_point', { p_order: id, p_lat: hit.lat, p_lng: hit.lng, p_also: also });
  if (error) {
    const code = Object.keys(ERRORS).find((c) => error.message.includes(c)) ?? 'server_error';
    if (code === 'server_error') console.error('change-point rpc failed:', error.message);
    return json({ ok: false, code }, ERRORS[code] ?? 500);
  }
  const r = data as { lat: number; lng: number; orders: { id: string; order_number: string; tg_message_id: number | null; days: string[] }[] };

  let failed = 0;
  const { data: langs } = await db.from('orders').select('id, lang').in('id', r.orders.map((o) => o.id));
  for (const o of r.orders) {
    const lang = (langs ?? []).find((x: { id: string; lang: string | null }) => x.id === o.id)?.lang;
    if (!(await replyOrders(pointText(o.order_number, lang, r.lat, r.lng), o.tg_message_id, `change-point ${o.order_number}`))) failed++;
  }
  return json({ ok: true, telegram: failed ? 'failed' : 'sent', lat: r.lat, lng: r.lng, orders: r.orders.map((o) => ({ id: o.id, order_number: o.order_number, days: o.days })) });
});
