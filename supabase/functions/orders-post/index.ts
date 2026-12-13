import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/redact.ts';
import { errMsg } from '../_shared/redact.ts';
import { safeEqual } from '../_shared/security.ts';
import { chatHint, esc, tg } from '../_shared/telegram.ts';

/**
 * Отправить новое сообщение в группу Orders (только туда; другие группы — нельзя).
 * Тело: {text: "…", html?: true} — text ≤ 4000 символов; по умолчанию экранируется (обычный текст),
 * html: true — text уже в Telegram HTML (<b>, <i>, <code>, <a>), его проверяет Telegram.
 * Доступ: x-cron-secret = CRON_SECRET или JWT админа (viewer и остальные — 403). verify_jwt = false (config.toml).
 * Ответ: {ok, message_id} или {ok:false, code}.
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

  let text = '';
  let html = false;
  try {
    const b = await req.json();
    text = typeof b?.text === 'string' ? b.text.trim() : '';
    html = b?.html === true;
  } catch { /* пустое тело */ }
  if (!text || text.length > 4000) return json({ ok: false, code: 'bad_text' }, 400);

  try {
    const r = await tg('sendMessage', { chat_id: Deno.env.get('ORDERS_CHAT_ID')!, text: html ? text : esc(text), parse_mode: 'HTML', disable_web_page_preview: true });
    if (!r.ok) {
      console.error('orders-post: send failed:', r.description, chatHint(r.description, 'ORDERS_CHAT_ID'));
      return json({ ok: false, code: 'telegram_failed', description: r.description ?? null }, 502);
    }
    return json({ ok: true, message_id: r.result?.message_id ?? null });
  } catch (e) {
    console.error('orders-post failed:', errMsg(e));
    return json({ ok: false, code: 'server_error' }, 500);
  }
});
