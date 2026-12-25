// Неподтверждённый заказ в группе курьера — обычная точка; подтверждение не меняет подпись точки (сверка не шлёт «Маршрут изменён»).
// node --experimental-strip-types tools/courier-route-check/unconfirmed.mts (без БД/Telegram)
import { buildRoutePlan, canonSig } from '../../supabase/functions/_shared/courier-route.ts';
import { planDay, parseTripSettings } from '../../supabase/functions/_shared/trips.ts';

let fail = 0;
const ok = (c: boolean, m: string) => {
  console.log(`  ${c ? '✅' : '❌'} ${m}`);
  if (!c) fail++;
};
const kitchen = { lat: 16.067889, lng: 108.2302282 };
const base = (status: 'new' | 'confirmed') => [
  { order_number: 'NF-1', telegram: '@alpha_one', phone: '+84901234567', address: 'A 1', hotel: null, comment: null, lat: 16.07, lng: 108.24, place_id: null, payment_method: 'cash', total: 190000, qty: 1, sub: null, firstDay: true, status, dayIds: [11], lang: 'ru' },
  { order_number: 'NF-2', telegram: '@beta_two', phone: '+84901234568', address: 'B 2', hotel: null, comment: null, lat: 16.05, lng: 108.22, place_id: null, payment_method: 'qr', total: 190000, qty: 1, sub: null, firstDay: true, status: 'confirmed' as const, dayIds: [12], lang: 'ru' },
] as any[];
const A = { lat: (d: any) => d.lat, lng: (d: any) => d.lng, address: (d: any) => d.address, qty: (d: any) => d.qty, taxi: () => false, nick: (d: any) => d.telegram };
const plan = (st: 'new' | 'confirmed', cl: 'ru' | 'vi') => buildRoutePlan('2026-12-25', planDay(base(st), A, kitchen, 1, parseTripSettings({}), null), 1, cl);
for (const cl of ['ru', 'vi'] as const) {
  const n = plan('new', cl).trips.flatMap((t) => t.stops);
  const c = plan('confirmed', cl).trips.flatMap((t) => t.stops);
  ok(n.every((s) => !s.title.includes('⏳')), `${cl}: в точках нет «⏳ не подтверждён»`);
  ok(n.length === c.length && n.every((s, i) => s.body === c[i].body && s.title === c[i].title), `${cl}: подтверждение не меняет ни подпись, ни текст точек`);
}
const s = plan('confirmed', 'ru').trips.flatMap((t) => t.stops).find((x) => x.body.includes('NF-1'))!;
ok(canonSig(`⏳ <b>Не подтверждён</b>\n${s.body}`) === s.body, 'старая подпись с «⏳ Не подтверждён» (опубликованные точки) приводится к новой — сверка их не меняет');
console.log(fail ? `\n❌ ошибок: ${fail}` : '\n✅ все проверки неподтверждённых точек пройдены');
if (fail) process.exit(1);
