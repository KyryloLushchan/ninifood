import { createClient } from 'npm:@supabase/supabase-js@2';
import { safeEqual } from '../_shared/security.ts';
import { errMsg } from '../_shared/redact.ts';

const BUCKET = 'courier-photos';
const KEEP_DAYS = 7;

/**
 * Автоочистка бакета courier-photos (cron раз в сутки ночью): удаляет фото точек курьера старше 7 дней (по дате создания файла)
 * и обнуляет ссылки на них в courier_route_msgs.photo_url / order_days.courier_photo_url. Доступ: только x-cron-secret.
 */
Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('bad request', { status: 405 });
  if (!(await safeEqual(req.headers.get('x-cron-secret') ?? '', Deno.env.get('CRON_SECRET') ?? ''))) return new Response('forbidden', { status: 403 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  try {
    const limit = Date.now() - KEEP_DAYS * 86_400_000;
    const old: string[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.storage.from(BUCKET).list('', { limit: 1000, offset, sortBy: { column: 'created_at', order: 'asc' } });
      if (error) throw new Error(error.message);
      for (const f of data ?? []) if (f.name && f.created_at && Date.parse(f.created_at) < limit) old.push(f.name);
      if ((data ?? []).length < 1000) break;
    }
    for (let i = 0; i < old.length; i += 100) {
      const part = old.slice(i, i + 100);
      const { error } = await db.storage.from(BUCKET).remove(part);
      if (error) throw new Error(error.message);
      for (const name of part) {
        await db.from('courier_route_msgs').update({ photo_url: null }).like('photo_url', `%/${BUCKET}/${name}`);
        await db.from('order_days').update({ courier_photo_url: null }).like('courier_photo_url', `%/${BUCKET}/${name}`);
      }
    }
    return Response.json({ ok: true, removed: old.length });
  } catch (e) {
    console.error('courier-photos-cleanup failed:', errMsg(e));
    return Response.json({ ok: false, code: 'server_error' }, { status: 500 });
  }
});
