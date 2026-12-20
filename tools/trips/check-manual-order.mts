// Ручной порядок точек и «без ящика, по дороге домой» на день (route_overrides.assign: s, h):
// node --experimental-strip-types tools/trips/check-manual-order.mts (без БД/Telegram/Google)
import { planDay, parseTripSettings, stopKey, type RouteOverride } from '../../supabase/functions/_shared/trips.ts';

type D = { n: string; nick: string; qty: number; lat: number; lng: number };
const kitchen = { lat: 16.067889, lng: 108.2302282 };
const home = { lat: 16.11, lng: 108.2 };
const A = { lat: (d: D) => d.lat, lng: (d: D) => d.lng, address: (d: D) => d.n, qty: (d: D) => d.qty, nick: (d: D) => d.nick };
const cfg = { trip_capacity: '18', courier_home_lat: String(home.lat), courier_home_lng: String(home.lng), home_route_nicks: 'auto_home', home_route_max: '4' };
const P: D[] = [
  { n: 'a', nick: '@a', qty: 1, lat: 16.0457, lng: 108.2096 },
  { n: 'b', nick: '@b', qty: 2, lat: 16.0383, lng: 108.2497 },
  { n: 'c', nick: '@c', qty: 1, lat: 16.0502, lng: 108.2339 },
  { n: 'd', nick: '@d', qty: 2, lat: 16.0687, lng: 108.2446 },
  { n: 'e', nick: '@e', qty: 1, lat: 16.0702, lng: 108.2353 },
  { n: 'g1', nick: '@g1', qty: 1, lat: 16.0978, lng: 108.2244 },
  { n: 'g2', nick: '@g2', qty: 1, lat: 16.0978, lng: 108.2244 },
  { n: 'm', nick: '@m', qty: 3, lat: 16.0804, lng: 108.2204 },
];
const key = (n: string) => stopKey(P.find((x) => x.n === n)!);
let fail = 0;
const ok = (c: boolean, m: string) => {
  console.log(`  ${c ? '✅' : '❌'} ${m}`);
  if (!c) fail++;
};
const st = parseTripSettings(cfg);
const run = (o: RouteOverride | null) => planDay(P, A, kitchen, 1, st, o);
const seq = (p: ReturnType<typeof run>) => p.couriers[0].trips.flatMap((t) => t.stops.map((s) => s.stop.items.map((x) => x.n).join('+')));

console.log('— без s/h: как раньше');
{
  const auto = run(null);
  const o: RouteOverride = { couriers: 1, assign: Object.fromEntries(P.map((x) => [stopKey(x), { c: 1, t: 1 }])) };
  const man = run(o);
  ok(man.manual && JSON.stringify(seq(man).sort()) === JSON.stringify(seq(auto).sort()), 'ручное распределение без s/h — те же точки');
  ok(man.couriers[0].trips.every((t) => t.closed && !t.endHome), 'возврат на кухню');
}
console.log('— s: первая точка и предпоследняя; h: в конце, финиш у дома (5 порций без ящика)');
{
  const o: RouteOverride = {
    couriers: 1,
    assign: {
      [key('a')]: { c: 1, t: 1, s: 1 },
      [key('b')]: { c: 1, t: 1 },
      [key('c')]: { c: 1, t: 1 },
      [key('d')]: { c: 1, t: 1, s: 3 },
      [key('e')]: { c: 1, t: 1, s: 4 },
      [key('m')]: { c: 1, t: 1, h: true, s: 10 },
      [key('g1')]: { c: 1, t: 1, h: true, s: 11 },
    },
  };
  const p = run(o);
  const s = seq(p);
  const t = p.couriers[0].trips;
  ok(t.length === 1, `один рейс, рейсов: ${t.length}`);
  ok(s[0] === 'a', `первая — a (${s.join(' → ')})`);
  ok(s.at(-4) === 'd' && s.at(-3) === 'e' && s.at(-2) === 'm' && s.at(-1) === 'g1+g2', 'd, e (s=3, 4) перед хвостом, хвост m → g1+g2');
  ok(s.includes('b') && s.includes('c') && s.indexOf('b') < s.indexOf('d') && s.indexOf('c') < s.indexOf('d'), 'точки без s вставлены до d');
  ok(t[0].endHome === true && t[0].closed === false, 'рейс заканчивается у дома');
  ok(t[0].links.at(-1)!.includes(`destination=${home.lat.toFixed(6)},${home.lng.toFixed(6)}`), 'ссылка — до дома');
  ok(!t[0].overCapacity && t[0].portions === 12, `порции ${t[0].portions}, без ящика 5 > home_route_max — разрешено`);
  const arr = t[0].stops.map((x) => x.arriveMin);
  ok(arr.every((v, i) => i === 0 || v > arr[i - 1]) && arr[0] >= st.departMin, 'время растёт от выезда');
}
console.log('— h без дома курьера в настройках — обычный рейс');
{
  const o: RouteOverride = { couriers: 1, assign: { [key('a')]: { c: 1, t: 1, s: 1 }, [key('m')]: { c: 1, t: 1, h: true } } };
  const p = planDay(P, A, kitchen, 1, parseTripSettings({ trip_capacity: '18' }), o);
  ok(p.couriers[0].trips.every((t) => t.closed && !t.endHome), 'возврат на кухню');
  ok(seq(p)[0] === 'a', 'порядок s соблюдён');
}
console.log('— новая точка после правки: без s/h, рейс соседа');
{
  const o: RouteOverride = { couriers: 1, assign: { [key('a')]: { c: 1, t: 1, s: 1 }, [key('m')]: { c: 1, t: 1, h: true } } };
  const p = run(o);
  const s = seq(p);
  ok(s.at(-1) === 'm' && s[0] === 'a' && s.length === 7, `первая a, последняя m (${s.join(' → ')})`);
}
console.log(fail ? `\n❌ ошибок: ${fail}` : '\n✅ все проверки ручного порядка пройдены');
if (fail) process.exit(1);
