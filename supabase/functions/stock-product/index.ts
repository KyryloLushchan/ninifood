import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsFor } from '../_shared/cors.ts';
import { productKey } from '../_shared/stock-key.ts';
import { translateNote } from '../_shared/translate.ts';
import '../_shared/redact.ts';

/**
 * Склад: новый продукт и смена названия. В админке вводится только название RU; вьетнамское (оно нужно только в сообщении повару)
 * переводится здесь той же моделью, что комментарии курьеру (settings.translate_model, translateNote). Перевод не удался — name_vi = RU,
 * продукт всё равно сохраняется, в ответе translated: false (админка показывает предупреждение).
 * Тело: { action: 'create', name_ru, unit: g|ml|pc, category: food|spice|pack } или { action: 'rename', key, name_ru }.
 * Запись — от имени вызывающего (RLS kitchen_products: только is_admin()); viewer → forbidden.
 */
const UNITS = new Set(['g', 'ml', 'pc']);
const CATS = new Set(['food', 'spice', 'pack']);
const hasCyr = (s: string) => /[\u0400-\u04FF]/.test(s);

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

  let b: Record<string, unknown> = {};
  try {
    b = await req.json();
  } catch { /* пусто */ }
  const action = b.action;
  const ru = typeof b.name_ru === 'string' ? b.name_ru.trim().replace(/\s+/g, ' ') : '';
  if (!ru || ru.length > 80) return json({ ok: false, code: 'bad_name' }, 400);

  const tr = await translateNote(db, ru).catch(() => null);
  const translated = !!tr && !hasCyr(tr) && tr.length <= 80;
  const vi = translated ? tr! : ru;

  if (action === 'create') {
    const unit = String(b.unit ?? '');
    const category = String(b.category ?? '');
    if (!UNITS.has(unit) || !CATS.has(category)) return json({ ok: false, code: 'bad_request' }, 400);
    const { data: all, error: e1 } = await db.from('kitchen_products').select('key, sort');
    if (e1) return json({ ok: false, code: 'server_error' }, 500);
    const key = productKey(vi, new Set((all ?? []).map((p: { key: string }) => p.key)));
    const sort = Math.max(0, ...(all ?? []).map((p: { sort: number }) => p.sort ?? 0)) + 10;
    const { error } = await db.from('kitchen_products').insert({ key, name_vi: vi, name_ru: ru, unit, category, spice: category === 'spice', sort });
    if (error) {
      console.error('stock-product create failed:', error.message);
      return json({ ok: false, code: 'server_error' }, 500);
    }
    return json({ ok: true, key, name_vi: vi, translated });
  }

  if (action === 'rename') {
    const key = typeof b.key === 'string' ? b.key : '';
    if (!/^[a-z0-9_]{1,40}$/.test(key)) return json({ ok: false, code: 'bad_request' }, 400);
    const { data, error } = await db.from('kitchen_products').update({ name_ru: ru, name_vi: vi }).eq('key', key).select('key');
    if (error) {
      console.error('stock-product rename failed:', error.message);
      return json({ ok: false, code: 'server_error' }, 500);
    }
    if (!data?.length) return json({ ok: false, code: 'not_found' }, 404);
    return json({ ok: true, key, name_vi: vi, translated });
  }

  return json({ ok: false, code: 'bad_request' }, 400);
});
