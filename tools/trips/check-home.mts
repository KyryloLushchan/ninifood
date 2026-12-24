// «По дороге домой»: node --experimental-strip-types tools/trips/check-home.mts (без БД/Telegram/Google)
import { planDay, parseTripSettings } from '../../supabase/functions/_shared/trips.ts';

type D = { n: string; nick: string; qty: number; lat: number; lng: number; taxi?: boolean };
const kitchen = { lat: 16.067889, lng: 108.2302282 };
const home = { lat: 16.03, lng: 108.21 };
const A = { lat: (d: D) => d.lat, lng: (d: D) => d.lng, address: (d: D) => d.n, qty: (d: D) => d.qty, taxi: (d: D) => d.taxi === true, nick: (d: D) => d.nick };
const cfg = { trip_capacity: '18', courier_home_lat: String(home.lat), courier_home_lng: String(home.lng), home_route_nicks: '@MafMerlin, other_nick', home_route_max: '4' };
const pts = (n: number, qty: number): D[] => Array.from({ length: n }, (_, i) => ({ n: `p${i}`, nick: `@c${i}`, qty, lat: 16.05 + i * 0.004, lng: 108.22 + (i % 3) * 0.006 }));
const maf = (qty: number): D => ({ n: 'maf', nick: '@mafmerlin', qty, lat: 16.08, lng: 108.22 });
let fail = 0;
const ok = (c: boolean, m: string) => {
  console.log(`  ${c ? '✅' : '❌'} ${m}`);
  if (!c) fail++;
};
const plan = (items: D[], extra: Record<string, string> = {}, couriers: 1 | 2 = 1) => planDay(items, A, kitchen, couriers, parseTripSettings({ ...cfg, ...extra }), null);
const lastStop = (p: ReturnType<typeof plan>) => {
  const t = p.couriers[0].trips.at(-1)!;
  return t.stops.at(-1)!.stop.items[0].nick;
};

console.log('— порций > вместимости, у клиента ≤ 4');
{
  const p = plan([...pts(9, 2), maf(3)]); // 18 + 3 = 21
  const trips = p.couriers[0].trips;
  ok(trips.length === 1, `один рейс (18 в ящике + 3 без ящика), рейсов: ${trips.length}`);
  ok(lastStop(p) === '@mafmerlin', 'клиент — последняя точка');
  ok(trips.at(-1)!.endHome === true && trips.at(-1)!.closed === false, 'последний рейс заканчивается у дома');
  ok(!trips.at(-1)!.overCapacity, 'без переполнения: порции клиента не в вместимости');
  ok(trips.at(-1)!.links.at(-1)!.includes(`destination=${home.lat.toFixed(6)},${home.lng.toFixed(6)}`), 'ссылка маршрута — до дома курьера');
  const base = plan([...pts(9, 2), maf(3)], { home_route_nicks: '' });
  ok(base.couriers[0].trips.every((t) => t.closed && !t.endHome), 'без ников — обычный маршрут с возвратом');
}
console.log('— км: до дома вместо возврата на кухню');
{
  const p = plan([...pts(9, 2), maf(3)]);
  const t = p.couriers[0].trips[0];
  const k = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    const r = (x: number) => (x * Math.PI) / 180;
    const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3;
  };
  let km = 0;
  let prev = kitchen;
  for (const s of t.stops) {
    km += k(prev, s.stop);
    prev = s.stop;
  }
  km += k(prev, home);
  ok(Math.abs(km - t.km) < 1e-6 && Math.abs(p.couriers[0].totalKm - t.km) < 1e-6, `км рейса = кухня → точки → дом (${t.km.toFixed(1)} км), totalKm для ЗП тот же`);
}
console.log('— правило не действует');
{
  ok(plan([...pts(9, 2), maf(3)], {}, 2).couriers.every((c) => c.trips.every((t) => t.closed && !t.endHome)), '2 курьера — обычный маршрут');
  ok(plan([...pts(9, 2), maf(3)], { courier_home_lat: '' }).couriers[0].trips.every((t) => t.closed && !t.endHome), 'нет точки дома — обычный маршрут');
  ok(plan([...pts(8, 2), { ...maf(3), taxi: true }, { n: 'x', nick: '@x', qty: 2, lat: 16.06, lng: 108.24 }]).couriers[0].trips.every((t) => !t.endHome), 'клиент на такси — правило не применяется');
  const p2 = plan([...pts(8, 2), maf(3)]); // 16 + 3 = 19 > 18
  ok(p2.couriers[0].trips.length === 1 && lastStop(p2) === '@mafmerlin', '16 + 3 = 19 > 18: один рейс, клиент последний');
}
console.log('— каждый день, независимо от порций');
{
  const p = plan([...pts(3, 2), maf(2)]); // 6 + 2 — меньше вместимости
  const t = p.couriers[0].trips;
  ok(t.length === 1 && t[0].endHome === true && lastStop(p) === '@mafmerlin', 'порций ≤ 18: клиент последний, финиш у дома');
  ok(plan(pts(5, 2)).couriers[0].trips.every((x) => x.closed && !x.endHome), 'нет ни ника, ни места из списка — обычный маршрут с возвратом');
  const only = plan([maf(2)]);
  ok(only.couriers[0].trips.length === 1 && only.couriers[0].trips[0].endHome === true, 'только клиент из списка — кухня → он → дом');
}
console.log('— места (отели) по радиусу');
{
  const gb = { lat: 16.097833, lng: 108.2244123 };
  const extra = { home_route_points: 'Wyndham Danang Golden Bay — 16.097833, 108.2244123' };
  const near: D = { n: 'gb1', nick: '@guest1', qty: 1, lat: gb.lat + 0.0005, lng: gb.lng }; // ~55 м
  const near2: D = { n: 'gb2', nick: '@guest2', qty: 1, lat: gb.lat, lng: gb.lng - 0.0006 }; // ~64 м
  const far: D = { n: 'x', nick: '@far', qty: 1, lat: gb.lat + 0.0015, lng: gb.lng }; // ~167 м
  const p = plan([...pts(4, 2), near, near2, far, maf(2)], extra);
  const st = p.couriers[0].trips.at(-1)!.stops.map((s) => s.stop.items[0].nick);
  ok(['@guest1', '@guest2', '@mafmerlin'].every((n) => st.slice(-3).includes(n)), `оба гостя отеля (≤ 100 м) и клиент — в конце: ${st.slice(-3).join(', ')}`);
  ok(st.slice(-3).every((n) => n !== '@far'), 'точка в ~170 м от отеля — не в конце');
  ok(plan([...pts(4, 2), near], { ...extra, home_route_radius_m: '40' }).couriers[0].trips.every((t) => !t.endHome), 'радиус 40 м — гость в 55 м не попадает');
  const ord = plan([...pts(4, 2), near, maf(2)], extra).couriers[0].trips.at(-1)!.stops.map((s) => s.stop.items[0].nick).slice(-2);
  // дом (16.03, 108.21) ближе к mafmerlin (16.08), чем к отелю (16.0978): по пути к дому — сначала отель
  ok(ord[0] === '@guest1' && ord[1] === '@mafmerlin', `порядок по пути к дому: ${ord.join(' → ')}`);
}
console.log('— лимит без ящика');
{
  const p = plan([...pts(8, 2), maf(6)]); // 16 в рейсах + 6 у клиента: 4 без ящика, 2 в ящике
  const tr = p.couriers[0].trips;
  ok(lastStop(p) === '@mafmerlin' && tr.at(-1)!.endHome === true, 'клиент с 6 > 4 порциями всё равно в конце');
  ok(tr.every((t) => !t.overCapacity), `лишние 2 порции — в ящике, рейсы не переполнены (рейсов: ${tr.length}, порций: ${tr.map((t) => t.portions).join('+')})`);
  ok(tr.at(-1)!.portions - 6 + 2 <= 18, 'в ящике последнего рейса ≤ 18');
}
console.log('— больше одного рейса');
{
  const p = plan([...pts(12, 2), maf(2)]); // 24 + 2
  const tr = p.couriers[0].trips;
  ok(tr.length === 2 && tr[0].closed && !tr[0].endHome && tr[1].endHome === true, 'первый рейс с возвратом, последний — до дома');
  ok(lastStop(p) === '@mafmerlin', 'клиент — последняя точка последнего рейса');
}
console.log(fail ? `\n❌ ошибок: ${fail}` : '\n✅ все проверки «по дороге домой» пройдены');
if (fail) process.exit(1);
