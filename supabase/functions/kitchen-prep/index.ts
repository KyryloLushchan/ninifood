import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/redact.ts';
import { errMsg } from '../_shared/redact.ts';
import { safeEqual } from '../_shared/security.ts';
import { chatHint, esc, tg } from '../_shared/telegram.ts';
import { todayISO } from '../_shared/dates.ts';
import { loadDayRows } from '../_shared/day-plan.ts';
import { loadClosedDays } from '../_shared/closed-days.ts';
import { loadLastDay } from '../_shared/last-day.ts';
import { parseExtra } from '../_shared/kitchen-change.ts';
import { loadKitchenRecipes } from '../_shared/kitchen-ingredients.ts';
import { aheadToday, buildAheadMessage, buildPrepMessage, prepTarget, type PrepItem } from '../_shared/kitchen-prep.ts';

/**
 * Заготовки повару в Ops (cron 12:00 Дананг, `daily-kitchen-prep`): (1) «🔪 Chuẩn bị cho …» на следующий рабочий день (в субботу — понедельник),
 * (2) «⏰ … за 2 дня» с продуктами из техкарты (вторая дата той же партией — extra_* в kitchen_prep: Пн — капуста ещё и на пятничный винегрет). Списки — таблица kitchen_prep. Порции = (заказы new+confirmed+delivered на тот день + extra_portions) + 20 %, вверх.
 * Сегодня воскресенье или закрытый день — ничего; целевой день закрыт / после последнего дня — соответствующее сообщение не шлётся.
 * Тело: {date?: 'YYYY-MM-DD' (как будто сегодня), dry_run?: true — только тексты, ничего не шлёт}. Доступ: x-cron-secret или JWT админа (viewer → 403).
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

  let today = todayISO();
  let dry = false;
  try {
    const b = await req.json();
    if (typeof b?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) today = b.date;
    dry = b?.dry_run === true || b?.dry === true;
  } catch { /* без тела — сегодня */ }

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const [closed, lastDay, ex, it] = await Promise.all([
      loadClosedDays(db),
      loadLastDay(db),
      db.from('settings').select('value').eq('key', 'extra_portions').maybeSingle(),
      db.from('kitchen_prep').select('kind, weekday, sort, text_vi, text_ru, recipe_position, lead_days, extra_weekday, extra_product, extra_yield, extra_skip'),
    ]);
    if (it.error) throw new Error(`kitchen_prep: ${it.error.message}`);
    const items = (it.data ?? []) as PrepItem[];
    const extra = parseExtra(ex.data?.value);
    const ordersOn = async (date: string) => {
      const d = await loadDayRows(db, date);
      if (d.error) throw new Error(`order_days ${date}: ${d.error}`);
      return d.rows.reduce((n: number, r: any) => n + (Number(r.qty) || 0), 0);
    };

    const target = prepTarget(today, closed, lastDay);
    const prep = target ? buildPrepMessage(target, await ordersOn(target), extra, items) : null;
    const ahead = aheadToday(today, items, closed, lastDay);
    let aheadText: string | null = null;
    if (ahead.length) {
      const kr = await loadKitchenRecipes(db);
      if (kr) aheadText = buildAheadMessage(await Promise.all(ahead.map(async (a) => ({ ...a, orders: a.date ? await ordersOn(a.date) : 0, extraOrders: a.extra ? await ordersOn(a.extra) : 0 }))), extra, kr.recipes, kr.products);
    }
    if (dry) return json({ ok: true, dry_run: true, today, target, prep, ahead: aheadText });

    const chat = Deno.env.get('KITCHEN_CHAT_ID') ?? '';
    const res: Record<string, string> = { prep: prep ? 'pending' : 'skipped', ahead: aheadText ? 'pending' : 'skipped' };
    const fails: string[] = [];
    for (const [k, text] of [['prep', prep], ['ahead', aheadText]] as const) {
      if (!text) continue;
      const r = chat ? await tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }) : { ok: false, description: 'KITCHEN_CHAT_ID не задан' };
      res[k] = r.ok ? 'sent' : 'failed';
      if (!r.ok) fails.push(`${k === 'prep' ? 'заготовки' : 'за 2 дня'}: ${esc(String(r.description ?? 'ошибка Telegram'))}${chatHint(r.description, 'KITCHEN_CHAT_ID')}`);
    }
    if (fails.length) {
      console.error('kitchen-prep failed:', fails.join('; '));
      await tg('sendMessage', { chat_id: Deno.env.get('ORDERS_CHAT_ID')!, text: `⚠️ Не удалось отправить заготовки повару в NiniFood Ops (${fails.join('; ')}).`, parse_mode: 'HTML' });
    }
    return json({ ok: !fails.length, today, target, ...res });
  } catch (e) {
    console.error('kitchen-prep error:', errMsg(e));
    return json({ ok: false, code: 'error' }, 500);
  }
});
