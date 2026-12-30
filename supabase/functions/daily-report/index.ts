import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsFor } from '../_shared/cors.ts';
import { buildCourierReport } from '../_shared/courier-report.ts';
import { buildKitchenMessage, type KitchenTrip } from '../_shared/kitchen-report.ts';
import { publishRoute } from '../_shared/courier-route.ts';
import { loadDayPlan, loadDayRows } from '../_shared/day-plan.ts';
import { datedNoteHtml, loadSpecialNotes, routePlanFromRows, specialNoteLine } from '../_shared/client-notes.ts';
import { hhmm, planDay } from '../_shared/trips.ts';
import { isSunday, todayISO, todayOrderable } from '../_shared/dates.ts';
import { safeEqual } from '../_shared/security.ts';
import { chatHint, esc, tg } from '../_shared/telegram.ts';
import { errMsg } from '../_shared/redact.ts';
import { buildIngredientsMessage, loadKitchenRecipes } from '../_shared/kitchen-ingredients.ts';
import { loadWriteoffRefs, planWriteoff, saveWriteoff } from '../_shared/stock-writeoff.ts';
import { dayOffReason, loadClosedDays } from '../_shared/closed-days.ts';

/** Запас порций сверх заказов по умолчанию (повар готовит заказанное + это количество); настройка `extra_portions` (Настройки → Курьеры) важнее. */
const DEFAULT_EXTRA_PORTIONS = 2;

/**
 * Два сообщения: (1) курьеру в группу Orders, (2) порции для кухни в группу NiNi Ops (KITCHEN_CHAT_ID). Тело запроса `parts`: 'courier' | 'kitchen' (по умолчанию — оба).
 * Расписание (заказы на сегодня принимаются до 07:30 Дананг): 00:00 — кухня, `{parts:'kitchen', stage:'prelim'}` («(предварительно)», без продуктов; текст сохраняется в kitchen_prelim);
 * 07:30 — кухня, `{parts:'kitchen', stage:'final'}` («(итог)», «Без изменений с 00:00», если текст не отличается от предварительного) + продукты повару на итоговое количество;
 * 09:00 — курьерский отчёт в Orders + маршрут в группу курьера, `{parts:'courier', stage:'final'}`.
 * `stage` без явного значения: сегодня до 07:30 — prelim, иначе final.
 * Отчёт для курьера в группу Orders: доставки на дату (по умолчанию сегодня по Дананг-времени) — подтверждённые и новые (⏳), рейсы по вместимости, ручное распределение дня (route_overrides). Порции кухне — по рейсам.
 * Доступ: заголовок x-cron-secret = CRON_SECRET (pg_cron) ИЛИ JWT админа (кнопка в админке).
 * verify_jwt выключен, потому что cron не имеет JWT, — проверка здесь.
 */
Deno.serve(async (req) => {
  const cors = { ...corsFor(req.headers.get('origin')), 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-cron-secret' };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, code: 'bad_request' }, 405);

  const secret = Deno.env.get('CRON_SECRET') ?? '';
  const given = req.headers.get('x-cron-secret') ?? '';
  const viaCron = await safeEqual(given, secret);
  let allowed = viaCron;
  if (!allowed) {
    const auth = req.headers.get('authorization') ?? '';
    const anon = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    });
    const { data, error } = await anon.rpc('is_admin');
    allowed = !error && data === true;
  }
  if (!allowed) return json({ ok: false, code: 'forbidden' }, 403);

  let date = todayISO();
  let couriersOverride: 1 | 2 | null = null;
  let parts: 'courier' | 'kitchen' | 'both' = 'both';
  let stageIn: 'prelim' | 'final' | null = null;
  // dry_run (или dry): считает и возвращает тексты, но НИКОГДА не шлёт в Telegram, не публикует маршрут и ничего не пишет; работает с любыми parts. Все проверки — только так.
  let dry = false;
  try {
    const body = await req.json();
    if (typeof body?.date === 'string') date = body.date;
    if (body?.couriers === 1 || body?.couriers === 2) couriersOverride = body.couriers;
    if (body?.parts === 'courier' || body?.parts === 'kitchen') parts = body.parts;
    if (body?.stage === 'prelim' || body?.stage === 'final') stageIn = body.stage;
    dry = body?.dry_run === true || body?.dry === true;
  } catch { /* без тела — сегодня, число курьеров из настроек */ }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ ok: false, code: 'bad_request' }, 400);
  if (isSunday(date)) return json({ ok: true, skipped: 'sunday' });

  // Единственная точка отправки в Telegram: в dry_run кидает ошибку (защита от случайной отправки).
  const tgSend: typeof tg = (method, body) => {
    if (dry) throw new Error('dry_run: отправка в Telegram запрещена');
    return tg(method, body);
  };
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  // Закрытый день (settings.closed_days — тот же список, что у сайта и send-order): ни порций кухне (00:00, 07:30), ни продуктов/списания, ни отчёта курьеру и маршрута (09:00). Как воскресенье.
  if (dayOffReason(date, await loadClosedDays(db))) return json({ ok: true, skipped: 'closed_day', date, ...(dry ? { dry_run: true } : {}) });
  const ordersChat = Deno.env.get('ORDERS_CHAT_ID')!;
  const warnOrders = async (text: string) => {
    try {
      if (dry) return console.log('dry_run: предупреждение не отправлено:', text);
      await tgSend('sendMessage', { chat_id: ordersChat, text: `⚠️ ${text}`, parse_mode: 'HTML' });
    } catch (e) {
      console.error('warnOrders failed:', errMsg(e));
    }
  };

  // Один набор данных на дату для всех сообщений (`_shared/day-plan.ts`): заказы new (⏳) + confirmed + delivered. Снимок на момент вызова (в 00:00 по Дананг-времени).
  const loadDay = () => loadDayRows(db, date);
  const loadPlan = (rows: any[]) => loadDayPlan(db, date, rows, couriersOverride);

  const stageKind: 'prelim' | 'final' = stageIn ?? (date === todayISO() && todayOrderable() ? 'prelim' : 'final');
  const sendKitchen = async (rows: any[]) => {
    let portions = 0;
    let cutlery = 0;
    const seenOrders = new Set<string>();
    for (const r of rows) {
      portions += Number(r.qty) || 0;
      if (r.orders?.cutlery === true && !seenOrders.has(r.orders.id)) cutlery += Number(r.qty) || 0; // приборов = порции дня
      seenOrders.add(r.orders.id);
    }
    const { data: exs } = await db.from('settings').select('value').eq('key', 'extra_portions').maybeSingle();
    const exn = Number(String(exs?.value ?? '').trim());
    const EXTRA_PORTIONS = String(exs?.value ?? '').trim() !== '' && Number.isInteger(exn) && exn >= 0 && exn <= 50 ? exn : DEFAULT_EXTRA_PORTIONS;
    const kitchenChat = Deno.env.get('KITCHEN_CHAT_ID') ?? '';
    if (!kitchenChat) {
      await warnOrders('Порции для NiniFood Ops не отправлены: не задан KITCHEN_CHAT_ID.');
      return { ok: false as const, code: 'kitchen_chat_missing' };
    }
    // Порции по рейсам: тот же план, что у курьера (по подтверждённым + новым; новые — «⏳»).
    let trips: KitchenTrip[][] | undefined;
    let unplaced = 0;
    let taxiQty = 0;
    let routePlan: ReturnType<typeof routePlanFromRows> = null;
    try {
      const p = await loadPlan(rows);
      if (p.kitchen) {
        const plan = planDay(p.deliveries, { lat: (d) => d.lat, lng: (d) => d.lng, address: (d) => d.address, qty: (d) => d.qty, taxi: (d) => d.taxi === true, nick: (d) => d.telegram }, p.kitchen, p.couriers, p.trip, p.override);
        trips = plan.couriers.map((c) => c.trips.map((t) => ({ portions: t.portions, pending: t.stops.reduce((n, s) => n + s.stop.items.filter((x) => x.status === 'new').reduce((a, x) => a + x.qty, 0), 0) })));
        unplaced = plan.noPoint.reduce((n, d) => n + d.qty, 0);
        taxiQty = plan.taxi.reduce((n, d) => n + d.qty, 0);
        routePlan = routePlanFromRows(p);
      }
    } catch (e) {
      console.error('daily-report kitchen trips failed:', errMsg(e)); // сообщение уйдёт без рейсов
    }
    // Заметки кухне на эту дату (kitchen_notes); ошибка чтения сообщение не ломает.
    const { data: nt, error: ntErr } = await db.from('kitchen_notes').select('text').eq('date', date).order('id');
    if (ntErr) console.error('daily-report kitchen notes failed:', ntErr.message);
    const notes = (nt ?? []).map((n: { text: string }) => String(n.text).trim()).filter(Boolean).map((t: string) => { const h = datedNoteHtml(t, rows, routePlan); return h ? { html: h } : t; });
    const special = (await loadSpecialNotes(db, rows, routePlan)).map(specialNoteLine); // постоянные комментарии клиентов; ошибка → без блока
    const base = buildKitchenMessage(date, portions, EXTRA_PORTIONS, cutlery, trips, unplaced, notes, taxiQty, special); // без пометки этапа — им сравниваем предварительное и итог
    let unchanged = false;
    if (stageKind === 'final') {
      const { data: pre } = await db.from('kitchen_prelim').select('text').eq('date', date).maybeSingle();
      unchanged = !!pre && pre.text === base;
    }
    const kitchenText = buildKitchenMessage(date, portions, EXTRA_PORTIONS, cutlery, trips, unplaced, notes, taxiQty, special, { kind: stageKind, unchanged });
    // Продукты повару (техкарты kitchen_recipes): только итог 07:30 (final, cron), отдельным сообщением после порций, на итоговое количество; закрытый день — нет. Ошибка — без сообщения.
    const ingredientsText = async (): Promise<string | null> => {
      if (stageKind !== 'final') return null;
      try {
        const [closed, kr] = await Promise.all([loadClosedDays(db), loadKitchenRecipes(db)]);
        if (!kr || closed.has(date)) return null;
        return buildIngredientsMessage(date, portions, EXTRA_PORTIONS, kr.recipes, kr.products);
      } catch (e) {
        console.error('daily-report ingredients failed:', errMsg(e));
        return null;
      }
    };
    // Автосписание со склада (только итог 07:30): продукты — (порции + доп.) × техкарты, упаковка — порции из заказов × настройки. Закрытый день — нет.
    const writeoffPlan = async () => {
      if (stageKind !== 'final') return null;
      const [closed, kr, refs] = await Promise.all([loadClosedDays(db), loadKitchenRecipes(db), loadWriteoffRefs(db)]);
      if (!kr || closed.has(date)) return null;
      return planWriteoff(date, portions, EXTRA_PORTIONS, kr.recipes, refs.products, refs.pack);
    };
    if (dry) {
      let stock: unknown = null;
      try {
        stock = await writeoffPlan();
      } catch (e) {
        stock = { error: errMsg(e) };
      }
      return { ok: true as const, dry: kitchenText, ingredients: await ingredientsText(), stock, stage: stageKind, unchanged };
    }
    const res = await tgSend('sendMessage', { chat_id: kitchenChat, text: kitchenText, parse_mode: 'HTML', disable_web_page_preview: true });
    if (!res.ok) {
      console.error(`daily-report kitchen telegram failed for ${date}:`, res.description);
      await warnOrders(`Не удалось отправить порции в NiniFood Ops (${esc(String(res.description ?? 'ошибка Telegram'))}).${chatHint(res.description, 'KITCHEN_CHAT_ID')}`);
      return { ok: false as const, code: 'telegram_failed' };
    }
    let ingredients: 'sent' | 'failed' | 'skipped' = 'skipped';
    if (stageKind === 'final' && viaCron) {
      const it = await ingredientsText();
      if (it) {
        let desc = '';
        try {
          const r2 = await tgSend('sendMessage', { chat_id: kitchenChat, text: it, parse_mode: 'HTML', disable_web_page_preview: true });
          ingredients = r2.ok ? 'sent' : 'failed';
          desc = String(r2.description ?? 'ошибка Telegram');
        } catch (e) {
          ingredients = 'failed';
          desc = errMsg(e);
        }
        if (ingredients === 'failed') {
          console.error(`daily-report ingredients telegram failed for ${date}:`, desc);
          await warnOrders(`Не удалось отправить продукты повару в NiniFood Ops (${esc(desc)}).`);
        }
      }
    }
    // Списание пишется после отправки итога (не зависит от продуктов повару); ошибка — предупреждение в Orders, отчёт не страдает.
    let stock: 'written' | 'failed' | 'skipped' = 'skipped';
    let stockRows = 0;
    if (stageKind === 'final' && viaCron) {
      try {
        const wp = await writeoffPlan();
        if (wp) {
          stockRows = await saveWriteoff(db, wp.rows);
          stock = 'written';
        }
      } catch (e) {
        stock = 'failed';
        console.error(`daily-report stock writeoff failed for ${date}:`, errMsg(e));
        await warnOrders(`Не удалось списать продукты и упаковку со склада за ${esc(date)} (${esc(errMsg(e))}).`);
      }
    }
    if (stageKind === 'prelim' && viaCron) {
      const { error: snapErr } = await db.from('kitchen_prelim').upsert({ date, text: base, created_at: new Date().toISOString() });
      if (snapErr) console.error('daily-report kitchen_prelim save failed:', snapErr.message); // без снимка итог просто не получит «Без изменений»
    }
    return { ok: true as const, portions, extra: EXTRA_PORTIONS, total: portions + EXTRA_PORTIONS, cutlery, stage: stageKind, unchanged, ingredients, stock, stock_rows: stockRows };
  };

  const sendCourier = async (rows: any[]) => {
    const p = await loadPlan(rows);
    const chat_id = Deno.env.get('ORDERS_CHAT_ID')!;
    const texts = buildCourierReport(date, p.deliveries, p.trip.departMin ? hhmm(p.trip.departMin) : '13:00', hhmm(p.trip.deadlineMin), { kitchen: p.kitchen, couriers: p.couriers, trip: p.trip, override: p.override });
    if (dry) return { ok: true as const, addresses: rows.length, couriers: p.couriers, messages: texts.length, dry: texts };
    for (const text of texts) {
      const r = await tgSend('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true });
      if (!r.ok) {
        console.error(`daily-report telegram failed for ${date}:`, r.description);
        return { ok: false as const, code: 'telegram_failed' };
      }
    }
    return { ok: true as const, addresses: rows.length, couriers: p.couriers, messages: texts.length };
  };

  const day = await loadDay();
  if (day.error) {
    console.error('daily-report query failed:', day.error);
    if (parts !== 'courier') await warnOrders(`Не удалось посчитать порции для NiniFood Ops на ${esc(date)}.`);
    return json({ ok: false, code: 'server_error' }, 500);
  }
  const courier = parts === 'kitchen' ? null : await sendCourier(day.rows);
  const kitchenRes = parts === 'courier' ? null : await sendKitchen(day.rows);
  // Запуск 09:00 (cron, курьерский отчёт): сразу после отчёта — маршрут дня в группу курьера (точки с кнопкой «Доставлено»). Ручные кнопки админки (JWT) маршрут не публикуют.
  let route: unknown = null;
  if (viaCron && parts !== 'kitchen' && courier?.ok && !dry) {
    try {
      route = await publishRoute(db, date, 'publish', warnOrders);
    } catch (e) {
      console.error('daily-report route failed:', errMsg(e));
      await warnOrders(`Маршрут ${esc(date)} в группу курьера не отправлен (ошибка). Кнопка «Отправить маршрут курьеру сейчас» в админке повторит.`);
    }
  }
  if (dry) return json({ ok: true, dry_run: true, date, courier, kitchen: kitchenRes, route: null }); // тексты есть в courier.dry / kitchen.dry; ничего не отправлено
  const failed = (courier && !courier.ok) || (kitchenRes && !kitchenRes.ok);
  if (failed) return json({ ok: false, code: 'telegram_failed', courier, kitchen: kitchenRes }, 502);
  return json({ ok: true, date, ...(courier ?? {}), kitchen: kitchenRes, route });
});
