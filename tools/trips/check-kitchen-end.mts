// Новый режим с 02.12: маршрут заканчивается на кухне, зона FPT City — всегда такси; до 02.12 — прежние правила.
//   deno run -A tools/trips/check-kitchen-end.mts
import { DEFAULT_TRIP_SETTINGS as D, FPT_ZONE, NEW_ROUTE_FROM, planDay, tripForDate, type TripSettings } from '../../supabase/functions/_shared/trips.ts';
const K = { lat: 16.067889, lng: 108.2302282 };
const st: TripSettings = { ...D, finish: { lat: FPT_ZONE.lat, lng: FPT_ZONE.lng }, finishRadiusKm: 3, noBoxPortions: 3, boxThreshold: 3 };
const rows = [
  { n: 'A', lat: 16.0661599, lng: 108.2436273, qty: 2 },
  { n: 'B', lat: 16.0552433, lng: 108.2451555, qty: 3 },
  { n: 'FPT', lat: 15.9827071, lng: 108.2600255, qty: 1 }, // FPT Plaza 2
  { n: 'NEAR', lat: 15.981, lng: 108.2515, qty: 1 },     // ≈0.9 км от центра зоны
  { n: 'NOGEO', lat: null, lng: null, qty: 1 },
];
const acc = { lat: (r: any) => r.lat, lng: (r: any) => r.lng, address: (r: any) => r.n, qty: (r: any) => r.qty };
let bad = 0;
const ok = (c: boolean, m: string) => { console.log(`  ${c ? '✅' : '❌'} ${m}`); if (!c) bad++; };

const old = planDay(rows, acc, K, 1, tripForDate(st, '2026-12-01'));
ok(old.taxi.length === 0, '01.12: зона FPT не такси (прежние правила)');
ok(old.couriers[0].trips.some((t) => t.toFinish), '01.12: последний рейс — до финиша (как отправлено)');

ok(NEW_ROUTE_FROM === '2026-12-02', 'граница 02.12');
const p = planDay(rows, acc, K, 1, tripForDate(st, '2026-12-02'));
ok(p.taxi.map((r) => r.n).sort().join() === 'FPT,NEAR', `02.12: такси = FPT, NEAR (${p.taxi.map((r) => r.n)})`);
ok(p.noPoint.length === 1 && p.noPoint[0].n === 'NOGEO', 'без координат — не такси, а «без точки»');
const trips = p.couriers[0].trips;
ok(trips.every((t) => t.closed && !t.toFinish && t.finishKm === 0), 'все рейсы с возвратом на кухню, финиша нет');
ok(trips.every((t) => !t.box), 'нет «ящика»');
ok(trips.every((t) => t.links.every((u) => /destination=16\.0678\d*,108\.230\d*/.test(u))), 'ссылка заканчивается на кухне');
ok(trips.flatMap((t) => t.stops.map((s) => s.stop.items.map((i: any) => i.n))).flat().join() !== '' && !trips.flatMap((t) => t.stops.flatMap((s) => s.stop.items.map((i: any) => i.n))).some((n: string) => n === 'FPT'), 'FPT не в рейсах');
const manual = planDay(rows, acc, K, 1, tripForDate(st, '2026-12-02'), { couriers: 1, assign: { '16.06616,108.24363': { c: 1, t: 1 } } });
ok(manual.couriers[0].trips.every((t) => t.closed), 'ручное распределение: тоже с возвратом');
// флаг заказа по-прежнему работает вместе с зоной
const flagged = planDay(rows, { ...acc, taxi: (r: any) => r.n === 'A' }, K, 1, tripForDate(st, '2026-12-02'));
ok(flagged.taxi.map((r) => r.n).sort().join() === 'A,FPT,NEAR', 'флаг taxi + зона вместе');
console.log(bad ? `❌ провалено: ${bad}` : '✅ все проверки нового режима пройдены');
if (bad) Deno.exit(1);
