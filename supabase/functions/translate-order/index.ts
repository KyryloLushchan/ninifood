import { createClient } from 'npm:@supabase/supabase-js@2';
import { ensureOrderTranslated } from '../_shared/translate.ts';
import { safeEqual } from '../_shared/security.ts';
import { errMsg } from '../_shared/redact.ts';

/**
 * Перевод комментария и «отеля» заказа на вьетнамский для точек курьера (OpenAI, один раз; сохраняется в orders.comment_vi/hotel_vi).
 * Вызывает триггер БД orders_translate (после создания заказа и правки comment/hotel) — тело {order_id}; {backfill:true} — все заказы с будущими днями без актуального перевода.
 * Доступ: только x-cron-secret = CRON_SECRET.
 */
Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('bad request', { status: 405 });
  if (!(await safeEqual(req.headers.get('x-cron-secret') ?? '', Deno.env.get('CRON_SECRET') ?? ''))) return new Response('forbidden', { status: 403 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  try {
    const b = await req.json().catch(() => ({}));
    if (b?.backfill === true) {
      const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
      const { data } = await db.from('orders').select('id, comment, hotel, tr_src, order_days!inner(delivery_date)').gte('order_days.delivery_date', today).in('status', ['new', 'confirmed']);
      let done = 0, failed = 0, skipped = 0;
      for (const o of (data ?? []) as any[]) {
        const src = `${(o.comment ?? '').trim()}\u0001${(o.hotel ?? '').trim()}`;
        if (o.tr_src === src) { skipped++; continue; }
        if (await ensureOrderTranslated(db, o.id)) done++; else failed++;
      }
      return Response.json({ ok: true, done, failed, skipped });
    }
    if (typeof b?.order_id === 'string') return Response.json({ ok: await ensureOrderTranslated(db, b.order_id) });
    return Response.json({ ok: false, code: 'bad_request' }, { status: 400 });
  } catch (e) {
    console.error('translate-order failed:', errMsg(e));
    return Response.json({ ok: false, code: 'server_error' }, { status: 500 });
  }
});
