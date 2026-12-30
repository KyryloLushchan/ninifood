import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/redact.ts';
import { errMsg } from '../_shared/redact.ts';
import { safeEqual } from '../_shared/security.ts';
import { chatHint, tg } from '../_shared/telegram.ts';
import { todayISO } from '../_shared/dates.ts';
import { buildIncomeMessage, loadIncome } from '../_shared/income-report.ts';

/**
 * Поступления денег в Orders (cron 18:00 Дананг, `daily-income-report`, каждый день, включая воскресенья и закрытые дни):
 * все приходы «Кассы» за [вчера 18:00, сегодня 18:00) и итог, без кнопок (`_shared/income-report.ts`).
 * Тело: {date?: 'YYYY-MM-DD' (день окна), dry_run?: true — только текст, ничего не шлёт,
 *   edit_message_id?: число — не новое сообщение, а правка уже отправленного (editMessageText; не вышло — удалить его и прислать заново)}. Доступ: x-cron-secret или JWT админа (viewer → 403).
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

  let day = todayISO();
  let dry = false;
  let editId = 0;
  try {
    const b = await req.json();
    if (typeof b?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) day = b.date;
    dry = b?.dry_run === true || b?.dry === true;
    if (Number.isInteger(b?.edit_message_id) && b.edit_message_id > 0) editId = b.edit_message_id;
  } catch { /* без тела — сегодня */ }

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const items = await loadIncome(db, day);
    const text = buildIncomeMessage(day, items);
    if (dry) return json({ ok: true, dry_run: true, day, count: items.length, text });
    const chat = Deno.env.get('ORDERS_CHAT_ID') ?? '';
    if (!chat) return json({ ok: false, code: 'telegram_failed', day }, 502);
    if (editId) {
      const e = await tg('editMessageText', { chat_id: chat, message_id: editId, text, disable_web_page_preview: true });
      if (e.ok || /not modified/i.test(e.description ?? '')) return json({ ok: true, day, count: items.length, message_id: editId, mode: 'edited' });
      console.error(`income-report edit failed for ${day}:`, e.description);
      await tg('deleteMessage', { chat_id: chat, message_id: editId });
    }
    const r = await tg('sendMessage', { chat_id: chat, text, disable_web_page_preview: true });
    if (!r.ok) {
      console.error(`income-report telegram failed for ${day}:`, r.description, chatHint(r.description, 'ORDERS_CHAT_ID'));
      return json({ ok: false, code: 'telegram_failed', day }, 502);
    }
    return json({ ok: true, day, count: items.length, message_id: r.result?.message_id ?? null, mode: editId ? 'resent' : 'sent' });
  } catch (e) {
    console.error('income-report error:', errMsg(e));
    return json({ ok: false, code: 'error' }, 500);
  }
});
