// Проверка ЗП курьера целиком (недельный отчёт без кнопок, закрытие дней, старые кнопки «устарела») на заглушках: без БД, без Telegram, без Google.
//   node --experimental-strip-types tools/payroll-check/check.mts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'payroll-'));
let fails = 0;
const ok = (c: boolean, msg: string) => { if (!c) { fails++; console.log('  ❌', msg); } else console.log('  ✅', msg); };

// ── заглушки ──
const store: Record<string, any[]> = { orders: [], settings: [], order_days: [], route_overrides: [], courier_pay_days: [], courier_payouts: [], cash_movements: [] };
let seq = 100;
const get = (r: any, p: string) => p.split('.').reduce((o, k) => o?.[k], r);
function from(name: string) {
  const filters: ((r: any) => boolean)[] = [];
  let mode: 'select' | 'upsert' | 'update' = 'select';
  let up: any = null, patch: any = null;
  const run = (single: boolean) => {
    const t = store[name];
    if (mode === 'upsert') {
      const keys = String(up.onConflict).split(',');
      let r = t.find((x) => keys.every((k) => x[k] === up.obj[k]));
      if (r) Object.assign(r, up.obj); else { r = { id: ++seq, ...up.obj }; t.push(r); }
      return Promise.resolve({ data: single ? r : [r], error: null });
    }
    const hit = t.filter((r) => filters.every((f) => f(r)));
    if (mode === 'update') { hit.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: hit, error: null }); }
    return Promise.resolve({ data: single ? (hit[0] ?? null) : hit, error: null });
  };
  const q: any = {
    select: () => q, eq: (c: string, v: any) => (filters.push((r) => get(r, c) === v), q), in: (c: string, vs: any[]) => (filters.push((r) => vs.includes(get(r, c))), q),
    upsert: (obj: any, o: any) => ((mode = 'upsert'), (up = { obj, onConflict: o.onConflict }), q), update: (p: any) => ((mode = 'update'), (patch = p), q),
    maybeSingle: () => run(true), single: () => run(true), then: (a: any, b: any) => run(false).then(a, b),
  };
  return q;
}
let isAdminJwt = false;
const rpcLog: any[] = [];
const client = {
  from,
  rpc: async (fn: string, args: any) => {
    if (fn === 'is_admin') return { data: isAdminJwt, error: null };
    // эмуляция courier_week_close (как в SQL): закрывает дни недели, уже закрытые не меняет; в кассу ничего не пишет
    rpcLog.push(fn);
    if (fn !== 'courier_week_close') return { data: null, error: { message: 'unknown rpc ' + fn } };
    const po = store.courier_payouts.find((p) => p.id === args.p_payout);
    if (!po) return { data: { status: 'not_found' }, error: null };
    for (const d of args.p_days) {
      let r = store.courier_pay_days.find((x) => x.date === d.date && x.courier === d.courier);
      if (!r) store.courier_pay_days.push((r = { date: d.date, courier: d.courier, addresses_manual: null, km_manual: null }));
      if (r.paid_at) continue;
      Object.assign(r, { paid_at: new Date().toISOString(), paid_by: 'недельный отчёт', paid_addresses: d.addresses, paid_km: d.km, paid_amount: d.amount, payout_id: po.id });
    }
    return { data: { status: 'closed', days: args.p_days.length }, error: null };
  },
};
fs.writeFileSync(path.join(tmp, 'stub-supabase.mts'), 'export const client: any = (globalThis as any).__client;\nexport function createClient() { return client; }\n');
(globalThis as any).__client = client;

const tgCalls: { method: string; body: any }[] = [];
let msgId = 500;
(globalThis as any).fetch = async (url: string, init: any) => {
  const m = /api\.telegram\.org\/bot[^/]*\/(\w+)/.exec(String(url));
  if (!m) throw new Error('внешний запрос запрещён в проверке: ' + url);
  const body = JSON.parse(init.body);
  tgCalls.push({ method: m[1], body });
  return { json: async () => ({ ok: true, result: { message_id: ++msgId } }) };
};
const env: Record<string, string> = { CRON_SECRET: 'cron', ORDERS_CHAT_ID: '-100', TG_WEBHOOK_SECRET: 'wh', ADMIN_TG_IDS: '11,22', TELEGRAM_BOT_TOKEN: 'x', SUPABASE_URL: 'u', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's' };
let handler: any;
(globalThis as any).Deno = { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } };

async function load(fn: string) {
  let s = fs.readFileSync(path.join(ROOT, 'supabase/functions', fn, 'index.ts'), 'utf8');
  s = s.replace("'npm:@supabase/supabase-js@2'", `'${path.join(tmp, 'stub-supabase.mts')}'`).replace(/'\.\.\/_shared\/([\w-]+)\.ts'/g, `'${ROOT}/supabase/functions/_shared/$1.ts'`);
  const f = path.join(tmp, `${fn}.mts`);
  fs.writeFileSync(f, s);
  await import(f + '?v=' + Math.random());
  return handler;
}

// ── данные: неделя 02.11–07.11, кухня, настройки ──
const S = (key: string, value: string) => store.settings.push({ key, value });
S('kitchen_lat', '16.0462726'); S('kitchen_lng', '108.2356202'); S('couriers_count', '1'); S('trip_capacity', '9'); S('courier_pay_per_address', '20000'); S('courier_fuel_l100', '2.2'); S('courier_fuel_price', '26000');
let n = 0;
const od = (date: string, tg: string, e: number, nn: number, status = 'confirmed', addr?: string) => store.order_days.push({ delivery_date: date, qty: 1, orders: { status, telegram: tg, address: addr ?? `Addr ${tg}`, lat: 16.0462726 + nn / 111, lng: 108.2356202 + e / 107 } });
for (let i = 0; i < 5; i++) od('2026-11-02', `@c${i}`, 1 + i * 0.4, 1 + i * 0.3);
od('2026-11-02', '@same', 3, 3, 'confirmed', 'House 1'); od('2026-11-02', '@same', 3, 3, 'confirmed', 'House 1'); od('2026-11-02', '@other', 3, 3, 'delivered', 'House 1'); // 2 заказа одного клиента + другой клиент на том же адресе
od('2026-11-02', '@cancelled', 2, 2, 'cancelled'); od('2026-11-02', '@pending', 2, 2, 'new'); // не платим
for (let i = 0; i < 4; i++) od('2026-11-03', `@d${i}`, -1 - i * 0.5, -1 - i * 0.2);
for (let i = 0; i < 3; i++) od('2026-11-05', `@e${i}`, 1 + i * 0.5, -1 - i * 0.3); // 05.11 — с этого дня вычитается обед
for (let i = 0; i < 2; i++) od('2026-11-06', `@f${i}`, -2 - i * 0.5, 1 + i * 0.3); // 06.11 — админ уберёт вычет
store.courier_pay_days.push({ date: '2026-11-06', courier: 1, addresses_manual: null, km_manual: null, lunch_skip: true });
for (let i = 0; i < 3; i++) od('2026-10-30', `@old${i}`, 1 + i, 1 + i); // до 02.11 — не считается
void n;

const payroll = await load('courier-payroll');
const post = (body: any, headers: Record<string, string> = {}) => payroll(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
console.log('\n── недельный отчёт ──');
isAdminJwt = false;
let r = await post({ action: 'weekly', date: '2026-11-08' });
ok(r.status === 403, 'без секрета и не админ (viewer/аноним): 403 forbidden');
ok(tgCalls.length === 0 && store.courier_payouts.length === 0, 'при отказе ничего не отправлено и не записано');
r = await post({ action: 'weekly', date: '2026-11-08' }, { 'x-cron-secret': 'cron' });
const body1: any = await r.json();
ok(r.status === 200 && body1.ok && body1.amount > 0, `отчёт отправлен, итого ${body1.amount} ₫`);
const rep = tgCalls.find((c) => c.method === 'sendMessage')!;
console.log(rep.body.text.replace(/<[^>]+>/g, '').split('\n').map((l: string) => '    ' + l).join('\n'));
ok(/Пн 02\.11 — 7 адр\./.test(rep.body.text), '02.11: 7 адресов (5 + @same×2→1 + @other; отменённый и новый не считаются)');
ok(/Вт 03\.11 — 4 адр\./.test(rep.body.text), '03.11: 4 адреса');
ok(/Пн 02\.11 — 7 адр\./.test(rep.body.text) && !/Пн 02\.11[^\n]*без вычета/.test(rep.body.text), '02.11 и 03.11 — без вычета обеда (считаем с 05.11)');
ok(/🍲 Обеды: −50 000 ₫ × 1 дн\./.test(rep.body.text), 'в отчёте строка «Обеды: −50 000 × 1 дн.» (05.11; на 06.11 админ убрал вычет)');
ok(/Пт 06\.11 — 2 адр\.[^\n]*\(без вычета обеда\)/.test(rep.body.text), '06.11: «(без вычета обеда)»');
ok(!rep.body.reply_markup, 'без кнопок («Одобрить»/«Да» убраны)');
ok(/💰 <b>Итого: /.test(rep.body.text) && /Расход в кассу вносится вручную/.test(rep.body.text) && !/К выплате|выплачено/.test(rep.body.text), 'итог «💰 Итого», пометка «Расход в кассу вносится вручную», без «К выплате/выплачено»');
ok(store.cash_movements.length === 0, 'в кассу ничего не записано');
const payoutId = body1.payout_id;
const total1 = body1.amount;
ok(store.courier_payouts[0].status === 'closed' && store.courier_payouts[0].report_message_id, 'неделя записана со статусом closed и id сообщения');
const closed = store.courier_pay_days.filter((d) => d.paid_at && d.payout_id === payoutId);
ok(closed.length === 4 && closed.reduce((s2, d) => s2 + d.paid_amount, 0) === total1, 'дни недели закрыты (4 дня), сумма закрытых = итог отчёта');
{
  const nOld = tgCalls.length;
  const ro = await post({ action: 'weekly', date: '2026-11-01' }, { 'x-cron-secret': 'cron' });
  const bo: any = await ro.json();
  ok(bo.ok && bo.skipped === 'no_deliveries' && tgCalls.length === nOld && store.courier_payouts.length === 1, 'неделя 26–31.10 (раньше «Учитывать ЗП с даты» 02.11): отчёта и записи нет');
}
// правка после закрытия не влияет: закрытый день остаётся как в отчёте
store.courier_pay_days.find((d) => d.date === '2026-11-02')!.km_manual = 40;
{
  const nOld = tgCalls.length;
  const rr: any = await (await post({ action: 'weekly', date: '2026-11-08' }, { 'x-cron-secret': 'cron' })).json();
  ok(rr.skipped === 'already_sent' && tgCalls.length === nOld && store.courier_payouts.length === 1, 'повторный запуск за ту же неделю: не отправляется (already_sent)');
}

console.log('\n── старые кнопки ЗП в Orders ──');
const hook = await load('tg-webhook');
const cb = (data: string, from = 11) => hook(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wh' }, body: JSON.stringify({ callback_query: { id: 'q' + ++seq, from: { id: from, username: from === 11 ? 'boss' : 'rando' }, data, message: { chat: { id: -100 }, message_id: 777 } } }) }));
const answers = () => tgCalls.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.body.text);
for (const data of [`p:ok:${payoutId}`, `p:yes:${payoutId}:${total1}`, `p:no:${payoutId}`]) {
  const before = tgCalls.length;
  const rpcBefore = rpcLog.length;
  await cb(data);
  ok(/устарела/.test(answers().pop() ?? '') && tgCalls.length === before + 1 && rpcLog.length === rpcBefore && store.cash_movements.length === 0, `«${data}»: ответ «устарела», ничего не отправлено и не записано`);
}
await cb(`p:yes:${payoutId}:${total1}`, 999);
ok(/устарела/.test(answers().pop() ?? '') && store.cash_movements.length === 0, 'чужой на старой кнопке: тоже «устарела», ничего не меняется');

console.log('\n── такси в ЗП не учитывается ──');
{
  const { loadPayroll } = await import(`${ROOT}/supabase/functions/_shared/payroll.ts`);
  const A = '2026-11-17', B = '2026-11-18'; // одинаковые обычные доставки; в B ещё такси вручную и клиент в зоне FPT
  for (const dt of [A, B]) for (let i = 0; i < 3; i++) od(dt, `@t${i}`, 1 + i * 0.5, 1 + i * 0.3);
  store.order_days.push({ delivery_date: B, qty: 2, orders: { status: 'confirmed', taxi: true, telegram: '@manualtaxi', address: 'Far 1', lat: 16.1, lng: 108.15 } });
  store.order_days.push({ delivery_date: B, qty: 1, orders: { status: 'confirmed', taxi: false, telegram: '@fpt', address: 'FPT City', lat: 15.9824019, lng: 108.2603871 } });
  const pa = (await loadPayroll(client, [A]))!.days, pb = (await loadPayroll(client, [B]))!.days;
  ok(pb.length === 1 && pa[0].addresses === 3 && pb[0].addresses === 3 && pb[0].km === pa[0].km && pb[0].total === pa[0].total, `такси (вручную и FPT) не добавляют ни адресов, ни км: ${pb[0].addresses} адр., ${pb[0].km} км — как без них`);
  const C = '2026-11-19';
  store.order_days.push({ delivery_date: C, qty: 1, orders: { status: 'confirmed', taxi: true, telegram: '@onlytaxi', address: 'Far 2', lat: 16.1, lng: 108.15 } });
  ok((await loadPayroll(client, [C]))!.days.length === 0, 'день, где только такси: ЗП курьера нет');
}

console.log('\n── кнопки заказов (✅/❌) продолжают работать ──');
store.orders.push({ id: 'o1', order_number: 'NF-5001', status: 'new', type: 'single', telegram: '@x', phone: '+84900000000', address: 'A', hotel: null, comment: null, payment_method: 'cash', qty: 1, total: 190000, delivery_total: 20000, discount_percent: 0, discount_amount: 0, lang: 'ru', cutlery: false, is_vip: false, lat: null, lng: null, place_id: null });
store.order_days.push({ delivery_date: '2026-11-20', order_id: 'o1', qty: 1, orders: { status: 'new', telegram: '@x', address: 'A', lat: null, lng: null } });
await cb('c:NF-5001');
ok(store.orders[0].status === 'confirmed' && store.orders[0].status_changed_by === 'boss', 'админ ✅ Подтвердить: статус confirmed, кто нажал записан');
await cb('c:NF-5001', 999);
ok(store.orders[0].status === 'confirmed' && answers().pop() === 'Нет доступа', 'чужой на кнопке заказа: «Нет доступа», ничего не меняется');
await cb('x:NF-5001');
ok(store.orders[0].status === 'cancelled', 'админ ❌ Отклонить: статус cancelled');

console.log('\n── снимок расчёта дня (23:30) ──');
{
  const { computeDayPay, DEFAULT_PAY, parsePaySettings, clientKey } = await import(`${ROOT}/supabase/functions/_shared/courier-pay.ts`);
  const { loadPayroll } = await import(`${ROOT}/supabase/functions/_shared/payroll.ts`);
  const snapFn = await load('courier-pay-snapshot');
  const SD = '2026-11-12'; // Чт
  for (let i = 0; i < 4; i++) od(SD, `@s${i}`, 1 + i * 0.5, 1 + i * 0.4);
  const callSnap = (h: Record<string, string>, body: any = {}) => snapFn(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }));
  isAdminJwt = false;
  ok((await callSnap({}, { date: SD })).status === 403 && (await callSnap({ authorization: 'Bearer viewer' }, { date: SD })).status === 403 && !store.courier_pay_days.some((d) => d.date === SD), 'снимок: без секрета и не админ (viewer) — 403, ничего не записано');
  ok((await (await callSnap({ 'x-cron-secret': 'cron' }, { date: '2026-11-15' })).json()).skipped === 'sunday', 'воскресенье — пропуск');
  const before = await loadPayroll(client, [SD]);
  const dayBefore = before!.days[0];
  const r1: any = await (await callSnap({ 'x-cron-secret': 'cron' }, { date: SD })).json();
  const row = store.courier_pay_days.find((d) => d.date === SD && d.courier === 1)!;
  ok(r1.ok && r1.written === 1 && row.snap_source === 'cron' && row.snap_addresses === dayBefore.autoAddresses && Number(row.snap_km) === dayBefore.autoKm && row.snap_per_address === 20000 && row.snap_fuel_price === 26000 && row.snap_lunch === 50000, `снимок записан: ${row.snap_addresses} адр., ${row.snap_km} км, ставка ${row.snap_per_address}, бензин ${row.snap_fuel_price} ₫/л, обед ${row.snap_lunch}`);
  const frozenTotal = dayBefore.total;
  // смена настроек: ставка за адрес, цена бензина, вместимость рейса и радиус — день не должен измениться
  for (const [k, v] of [['courier_pay_per_address', '35000'], ['courier_fuel_price', '40000'], ['trip_capacity', '2'], ['courier_finish_radius_km', '9']] as const) { const e = store.settings.find((x) => x.key === k); if (e) e.value = v; else store.settings.push({ key: k, value: v }); }
  const after = await loadPayroll(client, [SD]);
  const dAfter = after!.days[0];
  ok(dAfter.snapshot && dAfter.total === frozenTotal && dAfter.addresses === dayBefore.addresses && dAfter.km === dayBefore.km && dAfter.fuel === dayBefore.fuel, `после смены настроек (ставка 35 000, бензин 40 000, вместимость 2) зафиксированный день НЕ изменился: ${dAfter.total} ₫ (было ${frozenTotal} ₫)`);
  // а несфиксированный день на тех же настройках пересчитывается
  const other = await loadPayroll(client, ['2026-11-03']);
  ok(other!.days[0] && !other!.days[0].snapshot, 'день без снимка по-прежнему считается по текущим настройкам');
  // повторный запуск не перезаписывает cron-снимок
  const r2: any = await (await callSnap({ 'x-cron-secret': 'cron' }, { date: SD })).json();
  ok(r2.written === 0 && r2.kept === 1 && row.snap_per_address === 20000, 'повторный запуск: зафиксированный день не перезаписывается');
  // ручная правка поверх снимка: адреса/км меняются, ставки — из снимка
  row.addresses_manual = 5; row.km_manual = 20;
  const man = (await loadPayroll(client, [SD]))!.days[0];
  const expectFuel = Math.round(((20 * 2.2) / 100) * 26000 / 500) * 500;
  ok(man.manual && man.addresses === 5 && man.km === 20 && man.total === 5 * 20000 + expectFuel - 50000 && man.autoAddresses === dayBefore.autoAddresses, `ручная правка поверх снимка работает (5 адр. × 20 000 + бензин 20 км − обед 50 000 по ставкам снимка = ${man.total} ₫)`);
  row.addresses_manual = null; row.km_manual = null;
  // предварительный снимок (provisional) обновляется, cron — нет
  const PD = '2026-11-13';
  for (let i = 0; i < 3; i++) od(PD, `@p${i}`, 1 + i * 0.5, -1 - i * 0.4);
  store.settings.find((x) => x.key === 'courier_pay_per_address')!.value = '20000'; store.settings.find((x) => x.key === 'courier_fuel_price')!.value = '26000';
  await callSnap({ 'x-cron-secret': 'cron' }, { date: PD, source: 'provisional' });
  const prow = store.courier_pay_days.find((d) => d.date === PD)!;
  ok(prow.snap_source === 'provisional', 'предварительный снимок записан (provisional)');
  od(PD, '@p3', 3, -2); // добавился заказ
  await callSnap({ 'x-cron-secret': 'cron' }, { date: PD });
  ok(prow.snap_source === 'cron' && prow.snap_addresses === 4, 'ночной запуск обновил предварительный снимок (теперь cron, 4 адреса) и дальше не меняет');
  // выплаченный день не трогаем
  const XD = '2026-11-14';
  for (let i = 0; i < 3; i++) od(XD, `@x${i}`, 1 + i * 0.5, 2 + i * 0.4);
  store.courier_pay_days.push({ date: XD, courier: 1, paid_at: new Date().toISOString(), paid_addresses: 3, paid_km: 4, paid_amount: 99000 });
  const r3: any = await (await callSnap({ 'x-cron-secret': 'cron' }, { date: XD })).json();
  ok(r3.written === 0 && !store.courier_pay_days.find((d) => d.date === XD)!.snap_at, 'выплаченный день снимком не трогаем');
  // день со снимком виден, даже если заказов потом не осталось
  store.order_days = store.order_days.filter((d: any) => d.delivery_date !== SD);
  const gone = (await loadPayroll(client, [SD]))!.days;
  ok(gone.length === 1 && gone[0].snapshot && gone[0].addresses === dayBefore.autoAddresses, 'зафиксированный день остаётся в расчёте, даже если заказы потом отменили');
}
console.log('\n── без бензина с 14.12.2026 ──');
{
  const { computeDayPay, DEFAULT_PAY, payLine, buildPayrollReport } = await import(`${ROOT}/supabase/functions/_shared/courier-pay.ts`);
  const { DEFAULT_TRIP_SETTINGS } = await import(`${ROOT}/supabase/functions/_shared/trips.ts`);
  const pay = { ...DEFAULT_PAY, lunch: 0 };
  const snapRow = (date: string) => ({ date, courier: 1, addresses_manual: null, km_manual: null, paid_at: null, paid_addresses: null, paid_km: null, paid_amount: null, snap_at: '2026-12-01T16:30:00Z', snap_source: 'cron', snap_addresses: 10, snap_km: 30.8, snap_per_address: 20000, snap_fuel_l100: 2.2, snap_fuel_price: 26000, snap_lunch: 0 });
  const acc = { lat: () => 0, lng: () => 0, address: () => '', qty: () => 1, taxi: () => false, nick: () => '' };
  const day = (date: string) => computeDayPay(date, [], acc as any, () => '', { lat: 16, lng: 108 }, 1, DEFAULT_TRIP_SETTINGS, null, pay, [snapRow(date)])[0];
  const old = day('2026-12-12'), cur = day('2026-12-14');
  ok(old.fuel === 17500 && old.total === 217500, `до 13.12 бензин считается: 10 × 20 000 + 17 500 = ${old.total}`);
  ok(cur.fuel === 0 && cur.total === 200000, `с 14.12 только адреса: 10 × 20 000 = ${cur.total} (снимок с бензином пересчитан без него)`);
  ok(payLine(cur, pay) === '10 адресов × 20 000 ₫ = 200 000 ₫' && payLine(old, pay).includes('+ бензин 30,8 км'), `строка ЗП: «${payLine(cur, pay)}», до 13.12 — с бензином`);
  const paidOld = computeDayPay('2026-12-12', [], acc as any, () => '', { lat: 16, lng: 108 }, 1, DEFAULT_TRIP_SETTINGS, null, pay, [{ ...snapRow('2026-12-12'), paid_at: '2026-12-13T02:00:00Z', paid_addresses: 10, paid_km: 30.8, paid_amount: 217500 }])[0];
  ok(paidOld.total === 217500 && paidOld.paid, 'закрытая прошлая неделя не меняется (217 500)');
  const rep = buildPayrollReport('2026-12-14', '2026-12-19', [cur], pay).text.replace(/<[^>]+>/g, '');
  ok(rep.includes('Пн 14.12 — 10 адр. · 200 000 ₫') && !/км|бензин/.test(rep), `недельный отчёт без км и бензина: «${rep.split('\n')[2]}»`);
}
console.log(fails ? `\n❌ ПРОВАЛОВ: ${fails}` : '\n✅ все проверки ЗП курьера пройдены');
fs.rmSync(tmp, { recursive: true, force: true });
