import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/redact.ts';
import { errMsg } from '../_shared/redact.ts';
import { safeEqual } from '../_shared/security.ts';
import { tg } from '../_shared/telegram.ts';

/**
 * ВРЕМЕННАЯ проверка бота в группе Courier (удалить после проверки).
 * Доступ: только x-cron-secret. verify_jwt = false (config.toml).
 * Тело: {} — getMe, getWebhookInfo, getChat + getChatMember бота по COURIER_CHAT_ID и по settings.extra_chat_ids (без отправки).
 * {"test_chat": <id>} — отправить «test» в этот чат (только COURIER_CHAT_ID или extra_chat_ids) и сразу удалить.
 */
Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  if (!(await safeEqual(req.headers.get('x-cron-secret') ?? '', Deno.env.get('CRON_SECRET') ?? ''))) return json({ ok: false, code: 'forbidden' }, 403);
  try {
    const b = await req.json().catch(() => ({}));
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: ex } = await db.from('settings').select('value').eq('key', 'extra_chat_ids').maybeSingle();
    const courier = (Deno.env.get('COURIER_CHAT_ID') ?? '').trim();
    const extra = String(ex?.value ?? '').split(/[\s,;]+/).filter(Boolean);
    const chats = [...new Set([courier, ...extra].filter(Boolean))];

    if (b?.test_chat !== undefined) {
      const id = String(b.test_chat).trim();
      if (!chats.includes(id)) return json({ ok: false, code: 'chat_not_allowed' }, 400);
      const s = await tg('sendMessage', { chat_id: id, text: 'test' });
      if (!s.ok) return json({ ok: false, step: 'send', description: s.description ?? null });
      const d = await tg('deleteMessage', { chat_id: id, message_id: s.result.message_id });
      return json({ ok: d.ok, sent: s.result.message_id, deleted: d.ok, description: d.description ?? null });
    }

    const me = await tg('getMe', {});
    const botId = me.result?.id;
    const wh = await tg('getWebhookInfo', {});
    const w = wh.result ?? {};
    const out: Record<string, unknown> = {
      courier_chat_id_env: courier || null,
      extra_chat_ids: extra,
      bot: me.ok ? { id: botId, username: me.result.username } : { error: me.description },
      webhook: wh.ok
        ? { url_set: !!w.url, url_host: w.url ? new URL(w.url).host + new URL(w.url).pathname : null, has_custom_certificate: w.has_custom_certificate, pending_update_count: w.pending_update_count, last_error_date: w.last_error_date ?? null, last_error_message: w.last_error_message ?? null, allowed_updates: w.allowed_updates ?? null, max_connections: w.max_connections ?? null }
        : { error: wh.description },
      chats: {} as Record<string, unknown>,
    };
    for (const id of chats) {
      const c = await tg('getChat', { chat_id: id });
      const m = botId ? await tg('getChatMember', { chat_id: id, user_id: botId }) : { ok: false, description: 'no bot id' };
      const r = m.result ?? {};
      (out.chats as Record<string, unknown>)[id] = {
        getChat: c.ok ? { id: c.result.id, type: c.result.type, title: c.result.title, migrate_to_chat_id: c.result.migrate_to_chat_id ?? null } : { error: c.description, migrate_to_chat_id: (c as any).parameters?.migrate_to_chat_id ?? null },
        member: m.ok ? { status: r.status, can_delete_messages: r.can_delete_messages ?? null, can_manage_chat: r.can_manage_chat ?? null, can_pin_messages: r.can_pin_messages ?? null } : { error: m.description },
      };
    }
    return json({ ok: true, ...out });
  } catch (e) {
    return json({ ok: false, code: 'error', message: errMsg(e) }, 500);
  }
});
