import { createClient } from 'npm:@supabase/supabase-js@2';
import { addDays, todayISO } from '../_shared/dates.ts';
import { removePhoto } from '../_shared/courier-notes.ts';
import { safeEqual } from '../_shared/security.ts';
import { errMsg } from '../_shared/redact.ts';

const KEEP_DAYS = 60;

/**
 * Автоочистка (cron раз в сутки ночью): удаляет комментарии и фото клиентов (courier_client_notes), у которых не было доставок 60 дней.
 * Последняя доставка клиента — по max(order_days.delivery_date) его заказов (ник или телефон; будущие дни тоже считаются); доставок не было вовсе — считаем от даты записи.
 * Тестовые записи (is_test) убирает test_dm_clear. Доступ: только x-cron-secret.
 */
Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('bad request', { status: 405 });
  if (!(await safeEqual(req.headers.get('x-cron-secret') ?? '', Deno.env.get('CRON_SECRET') ?? ''))) return new Response('forbidden', { status: 403 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  try {
    const limit = addDays(todayISO(), -KEEP_DAYS);
    const { data: notes } = await db.from('courier_client_notes').select('id, nick, phone, photo_url, updated_at').eq('is_test', false);
    if (!(notes ?? []).length) return Response.json({ ok: true, removed: 0, kept: 0 });
    // даты доставок по клиентам: ник Telegram (без @/регистра) и телефон (цифры)
    const { data: ords } = await db.from('orders').select('telegram, phone, order_days(delivery_date)').neq('status', 'cancelled');
    const last = new Map<string, string>();
    const bump = (k: string, d: string) => { if (k && (last.get(k) ?? '') < d) last.set(k, d); };
    for (const o of (ords ?? []) as any[]) {
      const nick = String(o.telegram ?? '').trim().replace(/^https?:\/\/(www\.)?t\.me\//i, '').replace(/^t\.me\//i, '').replace(/^@/, '').toLowerCase();
      const phone = String(o.phone ?? '').replace(/\D/g, '');
      for (const d of o.order_days ?? []) { bump(nick ? `n:${nick}` : '', d.delivery_date); bump(phone ? `p:${phone}` : '', d.delivery_date); }
    }
    let removed = 0;
    for (const n of notes as any[]) {
      const l = [n.nick ? last.get(`n:${n.nick}`) : '', n.phone ? last.get(`p:${n.phone}`) : ''].filter(Boolean).sort().pop() ?? String(n.updated_at).slice(0, 10);
      if (l >= limit) continue;
      if (n.photo_url) await removePhoto(db, n.photo_url);
      await db.from('courier_client_notes').delete().eq('id', n.id);
      removed++;
    }
    return Response.json({ ok: true, removed, kept: (notes ?? []).length - removed });
  } catch (e) {
    console.error('courier-notes-cleanup failed:', errMsg(e));
    return Response.json({ ok: false, code: 'server_error' }, { status: 500 });
  }
});
