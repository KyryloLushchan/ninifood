// Рейсы курьера по вместимости: чистые функции без зависимостей и без платных сервисов (расстояние = по прямой × коэффициент).
// ВАЖНО: файл дублируется в src/lib/admin/trips.ts (админка) — править оба одинаково (сверка: diff, различается только строка импорта).
import { directionsLinks, groupStops, type Access, type LatLng, type Stop } from './route.ts';

export interface TripSettings {
  /** Порций за рейс. */
  capacity: number;
  speedKmh: number;
  /** Время на точку, мин. */
  stopMin: number;
  /** Коэффициент «прямая → дорога». */
  roadFactor: number;
  /** Выезд и конец окна, минут от 00:00. */
  departMin: number;
  deadlineMin: number;
  /** Пауза между рейсами (перезагрузка на кухне), мин. */
  gapMin: number;
  /**
   * «По дороге домой»: дом курьера (settings.courier_home_lat/lng), ники клиентов (settings.home_route_nicks), точки-места (отели;
   * settings.home_route_points, радиус settings.home_route_radius_m) и лимит порций без ящика (settings.home_route_max).
   */
  home: LatLng | null;
  homeNicks: string[];
  homePoints: LatLng[];
  homeRadiusM: number;
  homeMax: number;
}

export const DEFAULT_TRIP_SETTINGS: TripSettings = { capacity: 18, speedKmh: 25, stopMin: 4, roadFactor: 1.3, departMin: 13 * 60, deadlineMin: 16 * 60, gapMin: 10, home: null, homeNicks: [], homePoints: [], homeRadiusM: 100, homeMax: 4 };

/** Зона FPT City: доставки с координатами внутри (по прямой от центра, км) — всегда «Такси», в рейсы и км не входят. */
export const FPT_ZONE = { lat: 15.9824019, lng: 108.2603871, radiusKm: 3 };

const hm = (v: string | undefined, d: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec((v ?? '').trim());
  return m ? +m[1] * 60 + +m[2] : d;
};
const num = (v: string | undefined, d: number, min: number, max: number) => {
  if (v === undefined || v.trim() === '') return d; // нет значения — по умолчанию (а не 0)
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};

/** Ключи settings: trip_capacity, courier_speed_kmh, stop_minutes, road_factor, depart_time, deadline_time, trip_gap_min. Неверные/пустые значения → по умолчанию. */
export function parseTripSettings(s: Record<string, string | undefined>): TripSettings {
  const d = DEFAULT_TRIP_SETTINGS;
  return {
    capacity: Math.round(num(s.trip_capacity, d.capacity, 1, 50)),
    speedKmh: num(s.courier_speed_kmh, d.speedKmh, 5, 80),
    stopMin: num(s.stop_minutes, d.stopMin, 0, 30),
    roadFactor: num(s.road_factor, d.roadFactor, 1, 3),
    departMin: hm(s.depart_time, d.departMin),
    deadlineMin: hm(s.deadline_time, d.deadlineMin),
    gapMin: num(s.trip_gap_min, d.gapMin, 0, 120),
    home: homePoint(s.courier_home_lat, s.courier_home_lng),
    homeNicks: [...new Set((s.home_route_nicks ?? '').split(/[\s,;]+/).map(normNick).filter(Boolean))],
    homePoints: parsePoints(s.home_route_points),
    homeRadiusM: Math.round(num(s.home_route_radius_m, d.homeRadiusM, 10, 1000)),
    homeMax: Math.round(num(s.home_route_max, d.homeMax, 1, 50)),
  };
}

/** Точки «по дороге домой»: по одной на строку (или через «;»), в конце строки «широта, долгота»; текст перед ними — подпись (например, название отеля). */
export function parsePoints(v: string | undefined): LatLng[] {
  const out: LatLng[] = [];
  for (const line of (v ?? '').split(/[\n;]+/)) {
    const m = /(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(line.trim());
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) out.push({ lat, lng });
  }
  return out;
}

/** Ник Telegram для сравнения: нижний регистр, без @, t.me/ и пробелов. */
export const normNick = (v: string | null | undefined) => String(v ?? '').trim().toLowerCase().replace(/^(https?:\/\/)?(t\.me\/)?@?/, '').replace(/\s+/g, '');

const homePoint = (la: string | undefined, ln: string | undefined): LatLng | null => {
  const lat = Number((la ?? '').replace(',', '.'));
  const lng = Number((ln ?? '').replace(',', '.'));
  return (la ?? '').trim() && (ln ?? '').trim() && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

export const hhmm = (min: number) => {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export const stopKey = (p: LatLng) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;

export interface TimedStop<T> {
  stop: Stop<T>;
  key: string;
  arriveMin: number;
}
export interface Trip<T> {
  stops: TimedStop<T>[];
  portions: number;
  km: number;
  startMin: number;
  endMin: number;
  /** Рейс кухня → точки → кухня (возврат на кухню входит в `km`); false — последний рейс «по дороге домой». */
  closed: boolean;
  /** «По дороге домой»: рейс заканчивается у дома курьера (отрезок до дома входит в `km`, по нему ЗП). */
  endHome?: boolean;
  overCapacity: boolean;
  /** Ссылки Google Maps (по LINK_STOPS остановок в части). */
  links: string[];
}
export interface CourierTrips<T> {
  trips: Trip<T>[];
  lastArrivalMin: number;
  onTime: boolean;
  /** Среднее время прибытия по порциям, мин. */
  meanArrivalMin: number;
  /** Км по заказам: кухня → точки → кухня, возвраты на кухню (в том числе после последнего рейса) входят; по ним ЗП курьера. */
  totalKm: number;
  /** Сколько вариантов деления перебрано. */
  candidates: number;
}
export interface DayPlan<T> {
  couriers: CourierTrips<T>[];
  /** Доставки без координат — в рейсы не входят. */
  noPoint: T[];
  /** Доставки «Такси» (флаг заказа или зона FPT City): в рейсах, ссылках и км не участвуют. */
  taxi: T[];
  /** Использовано ручное распределение. */
  manual: boolean;
}
/** Доступ к доставке для плана: как `Access` + ник Telegram (для правила «по дороге домой»). */
export interface TripAccess<T> extends Access<T> {
  nick?: (t: T) => string | null | undefined;
}
/**
 * Ручное распределение дня: ключ точки (`stopKey`) → курьер и номер рейса.
 * Необязательно: `s` — место точки в рейсе (по возрастанию; точки без `s` программа вставляет туда, где короче);
 * `h` — «без ящика, по дороге домой»: точка едет в конце последнего рейса курьера (порядок по `s`), рейс заканчивается у дома курьера.
 */
export interface RouteOverride {
  couriers: 1 | 2;
  assign: Record<string, { c: number; t: number; s?: number; h?: boolean }>;
}
type Asg = RouteOverride['assign'][string];

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;
const hav = (a: LatLng, b: LatLng) => {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
/** Точка с координатами внутри зоны (по прямой). Без координат — не в зоне. */
const inZone = (lat: number | null | undefined, lng: number | null | undefined, z: { lat: number; lng: number; radiusKm: number }) =>
  typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && hav({ lat, lng }, z) <= z.radiusKm + 1e-9;

interface Tour {
  order: number[];
  km: number;
  /** Смещения прибытия к точкам (мин от выезда) и конец рейса. */
  arr: number[];
  endOff: number;
  weighted: number;
}

class Ctx<T> {
  stops: Stop<T>[];
  kitchen: LatLng;
  st: TripSettings;
  /** Индексы точек по углу вокруг кухни. */
  sorted: number[];
  tours = new Map<string, Tour>();
  constructor(stops: Stop<T>[], kitchen: LatLng, st: TripSettings) {
    this.stops = stops;
    this.kitchen = kitchen;
    this.st = st;
    const k = Math.cos(rad(kitchen.lat));
    const ang = (i: number) => Math.atan2(stops[i].lat - kitchen.lat, (stops[i].lng - kitchen.lng) * k);
    this.sorted = [...stops.keys()].sort((a, b) => ang(a) - ang(b));
  }
  km = (a: LatLng, b: LatLng) => hav(a, b) * this.st.roadFactor;
  drive = (a: LatLng, b: LatLng) => (this.km(a, b) / this.st.speedKmh) * 60;
}

function timeline<T>(c: Ctx<T>, order: number[]) {
  let t = 0;
  let prev: LatLng = c.kitchen;
  let km = 0;
  let weighted = 0;
  const arr: number[] = [];
  for (const i of order) {
    const s = c.stops[i];
    t += c.drive(prev, s);
    km += c.km(prev, s);
    arr.push(t);
    weighted += t * s.portions;
    t += c.st.stopMin;
    prev = s;
  }
  t += c.drive(prev, c.kitchen);
  km += c.km(prev, c.kitchen);
  return { arr, endOff: t, km, weighted };
}

/**
 * Лучший порядок точек в рейсе: кухня → точки → кухня (кратчайший замкнутый обход, затем направление с меньшим средним прибытием). До 12 точек — точный (Хелд–Карп), больше — nearest neighbor + 2-opt.
 */
function bestTour<T>(c: Ctx<T>, idx: number[]): Tour {
  const key = [...idx].sort((a, b) => a - b).join(',');
  const hit = c.tours.get(key);
  if (hit) return hit;
  const m = idx.length;
  let order: number[];
  if (m === 1) order = [idx[0]];
  else if (m <= 12) {
    const D = (i: number, j: number) => c.km(c.stops[idx[i]], c.stops[idx[j]]);
    const K = (i: number) => c.km(c.kitchen, c.stops[idx[i]]);
    const N = 1 << m;
    const dp = new Float64Array(N * m).fill(Infinity);
    const par = new Int8Array(N * m).fill(-1);
    for (let j = 0; j < m; j++) dp[(1 << j) * m + j] = K(j);
    for (let mask = 1; mask < N; mask++) {
      for (let j = 0; j < m; j++) {
        const cur = dp[mask * m + j];
        if (!(mask & (1 << j)) || cur === Infinity) continue;
        for (let n = 0; n < m; n++) {
          if (mask & (1 << n)) continue;
          const nm = mask | (1 << n);
          const v = cur + D(j, n);
          if (v < dp[nm * m + n] - 1e-12) {
            dp[nm * m + n] = v;
            par[nm * m + n] = j;
          }
        }
      }
    }
    let bj = 0;
    let bv = Infinity;
    for (let j = 0; j < m; j++) {
      const v = dp[(N - 1) * m + j] + K(j);
      if (v < bv - 1e-12) {
        bv = v;
        bj = j;
      }
    }
    const seq: number[] = [];
    let mask = N - 1;
    let j = bj;
    while (j >= 0) {
      seq.push(idx[j]);
      const pj = par[mask * m + j];
      mask ^= 1 << j;
      j = pj;
    }
    order = seq.reverse();
  } else {
    const left = [...idx];
    order = [];
    let cur: LatLng = c.kitchen;
    while (left.length) {
      let bi = 0;
      for (let i = 1; i < left.length; i++) if (c.km(cur, c.stops[left[i]]) < c.km(cur, c.stops[left[bi]])) bi = i;
      const [x] = left.splice(bi, 1);
      order.push(x);
      cur = c.stops[x];
    }
    let improved = true;
    let guard = 0;
    while (improved && guard++ < 100) {
      improved = false;
      for (let i = 0; i < order.length - 1; i++) {
        for (let j = i + 1; j < order.length; j++) {
          const cand = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
          const a = timeline(c, cand);
          const b = timeline(c, order);
          if (a.km + 1e-9 < b.km) {
            order = cand;
            improved = true;
          }
        }
      }
    }
  }
  let tl = timeline(c, order);
  const rev = [...order].reverse();
  const r = timeline(c, rev);
  if (r.weighted + 1e-9 < tl.weighted) {
    order = rev;
    tl = r;
  }
  const tour: Tour = { order, km: tl.km, arr: tl.arr, endOff: tl.endOff, weighted: tl.weighted };
  c.tours.set(key, tour);
  return tour;
}

const permutations = (n: number): number[][] => {
  // больше 5 рейсов не бывает на практике: два порядка
  if (n > 5) return [[...Array(n).keys()], [...Array(n).keys()].reverse()];
  const out: number[][] = [];
  const rec = (a: number[], rest: number[]) => {
    if (!rest.length) return void out.push(a);
    rest.forEach((x, i) => rec([...a, x], rest.filter((_, j) => j !== i)));
  };
  rec([], [...Array(n).keys()]);
  return out;
};

interface Eval {
  feasible: boolean;
  mean: number;
  km: number;
  last: number;
  perm: number[];
  sectors: number[][];
}

function evaluate<T>(c: Ctx<T>, sectors: number[][], perms: number[][]): Eval {
  const P = sectors.reduce((s, sec) => s + sec.reduce((x, i) => x + c.stops[i].portions, 0), 0);
  let best: Eval | null = null;
  for (const perm of perms) {
    let t = c.st.departMin;
    let w = 0;
    let last = 0;
    let km = 0;
    for (const p of perm) {
      const tr = bestTour(c, sectors[p]);
      tr.order.forEach((i, k) => {
        const a = t + tr.arr[k];
        w += a * c.stops[i].portions;
        last = Math.max(last, a);
      });
      km += tr.km;
      t += tr.endOff + c.st.gapMin;
    }
    const e: Eval = { feasible: last <= c.st.deadlineMin + 1e-9, mean: w / P, km, last, perm, sectors };
    if (!best || betterTrips(e, best)) best = e;
  }
  return best!;
}

/** а) успевают до конца окна; б) меньше среднее время прибытия по порциям; в) меньше км. */
function betterTrips(a: { feasible: boolean; mean: number; km: number }, b: { feasible: boolean; mean: number; km: number }): boolean {
  if (a.feasible !== b.feasible) return a.feasible;
  if (Math.abs(a.mean - b.mean) > 1e-6) return a.mean < b.mean;
  return a.km + 1e-9 < b.km;
}

/** Деление точек (по углу) на k подряд идущих секторов (по кругу) ≤ cap порций в каждом; перебираются все места разреза. Точка не делится. */
function sectorCandidates<T>(c: Ctx<T>, subset: number[], k: number, cap: number, limit = 6000): number[][][] {
  const inSet = new Set(subset);
  const sorted = c.sorted.filter((i) => inSet.has(i));
  const m = sorted.length;
  const p = sorted.map((i) => c.stops[i].portions);
  const total = p.reduce((a, b) => a + b, 0);
  const seen = new Set<string>();
  const out: number[][][] = [];
  for (let s = 0; s < m && out.length < limit; s++) {
    const rec = (pos: number, j: number, cuts: number[], secs: number[][], left: number) => {
      if (out.length >= limit) return;
      const take = (len: number) => Array.from({ length: len }, (_, q) => sorted[(s + pos + q) % m]);
      if (j === k - 1) {
        const len = m - pos;
        if (len < 1) return;
        const sec = take(len);
        if (sec.reduce((a, i) => a + c.stops[i].portions, 0) > cap) return;
        const key = [...cuts, pos].map((x) => (s + x) % m).sort((a, b) => a - b).join('-');
        if (!seen.has(key)) {
          seen.add(key);
          out.push([...secs, sec]);
        }
        return;
      }
      let sum = 0;
      for (let len = 1; pos + len <= m - (k - 1 - j); len++) {
        sum += p[(s + pos + len - 1) % m];
        if (sum > cap) break;
        if (left - sum > (k - 1 - j) * cap) continue;
        rec(pos + len, j + 1, [...cuts, pos], [...secs, take(len)], left - sum);
      }
    };
    rec(0, 0, [], [], total);
  }
  return out;
}

function buildTrips<T>(c: Ctx<T>, sectors: number[][], perm: number[], candidates: number): CourierTrips<T> {
  const trips: Trip<T>[] = [];
  let t = c.st.departMin;
  for (const p of perm) {
    const tr = bestTour(c, sectors[p]);
    const ordered = tr.order.map((i) => c.stops[i]);
    const portions = ordered.reduce((s, x) => s + x.portions, 0);
    trips.push({
      stops: ordered.map((stop, k) => ({ stop, key: stopKey(stop), arriveMin: t + tr.arr[k] })),
      portions,
      km: tr.km,
      startMin: t,
      endMin: t + tr.endOff,
      closed: true,
      overCapacity: portions > c.st.capacity,
      links: directionsLinks(c.kitchen, [...ordered, c.kitchen]),
    });
    t += tr.endOff + c.st.gapMin;
  }
  return summarize(c, trips, candidates);
}

function summarize<T>(c: Ctx<T>, trips: Trip<T>[], candidates: number): CourierTrips<T> {
  const P = trips.reduce((s, x) => s + x.portions, 0);
  const last = Math.max(...trips.flatMap((x) => x.stops.map((s) => s.arriveMin)));
  const mean = trips.reduce((s, x) => s + x.stops.reduce((a, y) => a + y.arriveMin * y.stop.portions, 0), 0) / P;
  return { trips, lastArrivalMin: last, onTime: last <= c.st.deadlineMin + 1e-9, meanArrivalMin: mean, totalKm: trips.reduce((s, x) => s + x.km, 0), candidates };
}

/** Рейсы одного курьера по его точкам (subset — индексы в ctx.stops): деление по вместимости, порядок рейсов и точек. */
function planCourier<T>(c: Ctx<T>, subset: number[]): CourierTrips<T> | null {
  if (!subset.length) return null;
  const P = subset.reduce((s, i) => s + c.stops[i].portions, 0);
  const n0 = Math.ceil(P / c.st.capacity);
  if (n0 <= 1 || subset.length === 1) return buildTrips(c, [subset], [0], 1);
  let cands: number[][][] = [];
  for (let k = n0; k <= Math.min(subset.length, n0 + 2) && !cands.length; k++) cands = sectorCandidates(c, subset, k, c.st.capacity);
  if (!cands.length) {
    // точка крупнее рейса: делим как можно ближе к вместимости, переполнение неизбежно
    const maxStop = Math.max(...subset.map((i) => c.stops[i].portions));
    cands = sectorCandidates(c, subset, Math.min(subset.length, n0), Math.max(c.st.capacity, maxStop));
  }
  if (!cands.length) cands = [subset.map((i) => [i])];
  let best: Eval | null = null;
  for (const sec of cands) {
    const e = evaluate(c, sec, permutations(sec.length));
    if (!best || betterTrips(e, best)) best = e;
  }
  return buildTrips(c, best!.sectors, best!.perm, cands.length);
}

/**
 * Ручное распределение: номер рейса из asg; рейсы идут по возрастанию номера, переполнение разрешено.
 * Без `s`/`h` порядок точек и время считает программа (как раньше). С `s` — заданный порядок (точки без `s` вставляются
 * туда, где короче). С `h` (и известным домом курьера) — эти точки в конце последнего рейса, финиш у дома курьера.
 */
function planManual<T>(c: Ctx<T>, subset: number[], asg: Asg[], home: LatLng | null): CourierTrips<T> | null {
  if (!subset.length) return null;
  const tail = home ? subset.filter((i) => asg[i].h === true) : [];
  const body = subset.filter((i) => !tail.includes(i));
  const fixed = tail.length > 0 || body.some((i) => typeof asg[i].s === 'number');
  const nums = [...new Set(body.map((i) => asg[i].t))].sort((a, b) => a - b);
  const sectors = nums.map((n) => body.filter((i) => asg[i].t === n));
  if (!fixed) return buildTrips(c, sectors, sectors.map((_, i) => i), 1);
  if (!sectors.length) sectors.push([]);
  const trips: Trip<T>[] = [];
  let t = c.st.departMin;
  sectors.forEach((sec, k) => {
    const last = k === sectors.length - 1 && tail.length > 0;
    const end = last ? home! : c.kitchen;
    const order = fixedOrder(c, sec, asg, end);
    const full = last ? [...order, ...fixedOrder(c, tail, asg, home!, order.length ? c.stops[order[order.length - 1]] : c.kitchen)] : order;
    const trip = timedTrip(c, full, t, end);
    trip.overCapacity = sec.reduce((a, i) => a + c.stops[i].portions, 0) > c.st.capacity;
    if (last) {
      trip.closed = false;
      trip.endHome = true;
    }
    trips.push(trip);
    t = trip.endMin + c.st.gapMin;
  });
  return summarize(c, trips, 1);
}

/** Порядок точек: с `s` — по возрастанию `s`, остальные — дешёвой вставкой после первой точки с `s`; ни у кого нет `s` — дешёвая вставка (кухня → кухня — кратчайший обход). */
function fixedOrder<T>(c: Ctx<T>, idx: number[], asg: Asg[], end: LatLng, start: LatLng = c.kitchen): number[] {
  if (!idx.length) return [];
  const withS = idx.filter((i) => typeof asg[i].s === 'number').sort((a, b) => (asg[a].s as number) - (asg[b].s as number));
  const rest = idx.filter((i) => typeof asg[i].s !== 'number');
  const P = (i: number) => c.stops[i];
  if (!withS.length && end === c.kitchen && start === c.kitchen) return bestTour(c, idx).order;
  const order = [...withS];
  for (const i of rest) {
    let bp = order.length;
    let bc = Infinity;
    for (let p = withS.length ? 1 : 0; p <= order.length; p++) {
      const a = p === 0 ? start : P(order[p - 1]);
      const b = p === order.length ? end : P(order[p]);
      const d = c.km(a, P(i)) + c.km(P(i), b) - c.km(a, b);
      if (d < bc - 1e-12) {
        bc = d;
        bp = p;
      }
    }
    order.splice(bp, 0, i);
  }
  return order;
}

/** Рейс по готовому порядку: выезд с кухни в startMin, на точке stopMin, конец — end (кухня или дом курьера; отрезок до end входит в км). */
function timedTrip<T>(c: Ctx<T>, order: number[], startMin: number, end: LatLng): Trip<T> {
  let t = 0;
  let km = 0;
  let prev: LatLng = c.kitchen;
  const stops: TimedStop<T>[] = [];
  for (const i of order) {
    const s = c.stops[i];
    t += c.drive(prev, s);
    km += c.km(prev, s);
    stops.push({ stop: s, key: stopKey(s), arriveMin: startMin + t });
    t += c.st.stopMin;
    prev = s;
  }
  t += c.drive(prev, end);
  km += c.km(prev, end);
  const ordered = order.map((i) => c.stops[i]);
  return {
    stops,
    portions: ordered.reduce((a, x) => a + x.portions, 0),
    km,
    startMin,
    endMin: startMin + t,
    closed: true,
    overCapacity: false,
    links: directionsLinks(c.kitchen, [...ordered, end]),
  };
}

/** Ручное распределение применимо, если число курьеров то же и есть хотя бы одна знакомая точка. */
export function overrideApplies<T>(stops: Stop<T>[], o: RouteOverride | null | undefined, couriers: 1 | 2): o is RouteOverride {
  return !!o && o.couriers === couriers && stops.some((s) => o.assign[stopKey(s)]);
}

/** Для новых точек (после ручной правки) берём рейс ближайшей по углу знакомой точки. */
function assignmentFor<T>(c: Ctx<T>, o: RouteOverride): Asg[] {
  const known = c.sorted.filter((i) => o.assign[stopKey(c.stops[i])]);
  const k = Math.cos(rad(c.kitchen.lat));
  const ang = (i: number) => Math.atan2(c.stops[i].lat - c.kitchen.lat, (c.stops[i].lng - c.kitchen.lng) * k);
  return c.stops.map((s, i) => {
    const a = o.assign[stopKey(s)];
    if (a) return a;
    let best = known[0];
    let bd = Infinity;
    for (const j of known) {
      let d = Math.abs(ang(i) - ang(j));
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    const n = o.assign[stopKey(c.stops[best])];
    return { c: n.c, t: n.t }; // новая точка: только курьер и рейс соседа, без места в порядке и без «по дороге домой»
  });
}

/** Сколько вариантов деления между курьерами оцениваем (самые ровные по порциям). */
const MAX_SPLITS = 60;

/** Деление между двумя курьерами: дуги по углу (по кругу), оба должны успеть, затем раньше последнее прибытие, среднее время, км. */
function planTwo<T>(c: Ctx<T>): CourierTrips<T>[] {
  const m = c.sorted.length;
  const P = c.stops.reduce((s, x) => s + x.portions, 0);
  // доли порций у курьеров не должны различаться больше чем на вместимость рейса (иначе перекос заведомо хуже)
  const maxDiff = Math.max(c.st.capacity, 4);
  type Pair = { a: CourierTrips<T>; b: CourierTrips<T> };
  let best: (Pair & { feasible: boolean; maxLast: number; mean: number; km: number }) | null = null;
  // все дуги (по кругу, любое начало и длина) с приемлемым перекосом порций; самые ровные оцениваем первыми, не больше MAX_SPLITS (предсказуемое время)
  const arcs: { arc: number[]; pA: number }[] = [];
  const seenSplit = new Set<string>();
  for (let r = 0; r < m; r++) {
    for (let s = 1; s <= m - 1; s++) {
      const arc = Array.from({ length: s }, (_, q) => c.sorted[(r + q) % m]);
      const pA = arc.reduce((x, i) => x + c.stops[i].portions, 0);
      if (Math.abs(P - 2 * pA) > maxDiff) continue;
      const key = [...arc].sort((x, y) => x - y).join(',');
      if (seenSplit.has(key)) continue;
      seenSplit.add(key);
      arcs.push({ arc, pA });
    }
  }
  arcs.sort((x, y) => Math.abs(P - 2 * x.pA) - Math.abs(P - 2 * y.pA));
  for (const { arc: arcA, pA } of arcs.slice(0, MAX_SPLITS)) {
    const inA = new Set(arcA);
    const arcB = c.sorted.filter((i) => !inA.has(i));
    if (!arcB.length) continue;
    const a = planCourier(c, arcA)!;
    const b = planCourier(c, arcB)!;
    const feasible = a.onTime && b.onTime;
    const maxLast = Math.max(a.lastArrivalMin, b.lastArrivalMin);
    const mean = (a.meanArrivalMin * pA + b.meanArrivalMin * (P - pA)) / P;
    const km = a.totalKm + b.totalKm;
    const better =
      !best ||
      (feasible !== best.feasible
        ? feasible
        : Math.abs(maxLast - best.maxLast) > 1e-6
          ? maxLast < best.maxLast
          : Math.abs(mean - best.mean) > 1e-6
            ? mean < best.mean
            : km + 1e-9 < best.km);
    if (better) best = { a, b, feasible, maxLast, mean, km };
  }
  if (!best) return [planCourier(c, c.sorted)!];
  // Курьер 1 — тот, чья первая точка ближе к кухне
  const d = (x: CourierTrips<T>) => hav(c.kitchen, x.trips[0].stops[0].stop);
  return d(best.a) <= d(best.b) ? [best.a, best.b] : [best.b, best.a];
}

/**
 * «По дороге домой» (каждый день, если курьер один и задан дом курьера): точки клиентов из settings.home_route_nicks и точки
 * в радиусе home_route_radius_m от мест из home_route_points (отели). Возвращает их индексы; пусто — обычный маршрут.
 */
function homeTail<T>(c: Ctx<T>, a: TripAccess<T>, couriers: 1 | 2): number[] {
  const st = c.st;
  if (couriers !== 1 || !st.home || (!st.homeNicks.length && !st.homePoints.length)) return [];
  const r = st.homeRadiusM / 1000;
  return [...c.stops.keys()].filter((i) => {
    const s = c.stops[i];
    if (!s.items.length) return false;
    if (st.homePoints.some((p) => hav(p, s) <= r + 1e-9)) return true;
    return !!a.nick && st.homeNicks.length > 0 && s.items.every((x) => st.homeNicks.includes(normNick(a.nick!(x))));
  });
}

/** Порции «по дороге домой», которые не помещаются в лимит без ящика (home_route_max), — едут в ящике (место в рейсе), но остаются в конце маршрута. */
const tailBoxed = <T>(c: Ctx<T>, tail: number[]) => Math.max(0, tail.reduce((s, i) => s + c.stops[i].portions, 0) - c.st.homeMax);

/** Порядок последнего рейса: точки рейса (body) → точки «по дороге домой» (tail) → дом; кратчайший по км. */
function homeOrder<T>(c: Ctx<T>, body: number[], tail: number[], home: LatLng): number[] {
  const perms: number[][] =
    tail.length <= 6 ? permutations(tail.length).map((p) => p.map((k) => tail[k])) : [[...tail].sort((x, y) => hav(c.stops[y], home) - hav(c.stops[x], home))];
  const heads = new Map<number, number[]>();
  let best: number[] = [];
  let bestKm = Infinity;
  for (const p of perms) {
    if (!heads.has(p[0])) heads.set(p[0], body.length ? pathTo(c, body, p[0]) : []);
    const ord = [...heads.get(p[0])!, ...p];
    let km = 0;
    let prev: LatLng = c.kitchen;
    for (const i of ord) {
      km += c.km(prev, c.stops[i]);
      prev = c.stops[i];
    }
    km += c.km(prev, home);
    if (km < bestKm - 1e-9) {
      bestKm = km;
      best = ord;
    }
  }
  return best;
}

/** Порядок точек кухня → idx → h (h — последняя), кратчайший путь: до 11 точек точно, иначе nearest neighbor + 2-opt. */
function pathTo<T>(c: Ctx<T>, idx: number[], h: number): number[] {
  const m = idx.length;
  if (m <= 1) return [...idx];
  const S = (i: number) => c.stops[idx[i]];
  const cost = (ord: number[]) => {
    let km = 0;
    let prev: LatLng = c.kitchen;
    for (const i of ord) {
      km += c.km(prev, c.stops[i]);
      prev = c.stops[i];
    }
    return km + c.km(prev, c.stops[h]);
  };
  if (m <= 11) {
    const N = 1 << m;
    const dp = new Float64Array(N * m).fill(Infinity);
    const par = new Int8Array(N * m).fill(-1);
    for (let j = 0; j < m; j++) dp[(1 << j) * m + j] = c.km(c.kitchen, S(j));
    for (let mask = 1; mask < N; mask++) {
      for (let j = 0; j < m; j++) {
        const cur = dp[mask * m + j];
        if (!(mask & (1 << j)) || cur === Infinity) continue;
        for (let n = 0; n < m; n++) {
          if (mask & (1 << n)) continue;
          const v = cur + c.km(S(j), S(n));
          if (v < dp[(mask | (1 << n)) * m + n] - 1e-12) {
            dp[(mask | (1 << n)) * m + n] = v;
            par[(mask | (1 << n)) * m + n] = j;
          }
        }
      }
    }
    let bj = 0;
    let bv = Infinity;
    for (let j = 0; j < m; j++) {
      const v = dp[(N - 1) * m + j] + c.km(S(j), c.stops[h]);
      if (v < bv - 1e-12) {
        bv = v;
        bj = j;
      }
    }
    const seq: number[] = [];
    let mask = N - 1;
    let j = bj;
    while (j >= 0) {
      seq.push(idx[j]);
      const pj = par[mask * m + j];
      mask ^= 1 << j;
      j = pj;
    }
    return seq.reverse();
  }
  const left = [...idx];
  let order: number[] = [];
  let cur: LatLng = c.kitchen;
  while (left.length) {
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (c.km(cur, c.stops[left[i]]) < c.km(cur, c.stops[left[bi]])) bi = i;
    const [x] = left.splice(bi, 1);
    order.push(x);
    cur = c.stops[x];
  }
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 100) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const cand = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        if (cost(cand) + 1e-9 < cost(order)) {
          order = cand;
          improved = true;
        }
      }
    }
  }
  return order;
}

/**
 * Последний рейс курьера + точки «по дороге домой» в конце (порядок по пути к дому), дальше — дом курьера (без возврата на кухню).
 * В вместимость рейса входят только порции сверх home_route_max (ящик). Рейсов нет (все точки «по дороге домой») — один рейс кухня → точки → дом.
 */
function withHome<T>(c: Ctx<T>, cr: CourierTrips<T> | null, tail: number[], home: LatLng): CourierTrips<T> {
  const trips = cr ? [...cr.trips] : [];
  const last = trips.at(-1);
  const body = last ? last.stops.map((s) => c.stops.indexOf(s.stop)) : [];
  const startMin = last ? last.startMin : c.st.departMin;
  const order = homeOrder(c, body, tail, home);
  let t = 0;
  let km = 0;
  let prev: LatLng = c.kitchen;
  const stops: TimedStop<T>[] = [];
  for (const i of order) {
    const s = c.stops[i];
    t += c.drive(prev, s);
    km += c.km(prev, s);
    stops.push({ stop: s, key: stopKey(s), arriveMin: startMin + t });
    t += c.st.stopMin;
    prev = s;
  }
  t += c.drive(prev, home);
  km += c.km(prev, home);
  const bodyP = last ? last.portions : 0;
  const trip: Trip<T> = {
    stops,
    portions: bodyP + tail.reduce((s, i) => s + c.stops[i].portions, 0),
    km,
    startMin,
    endMin: startMin + t,
    closed: false,
    endHome: true,
    overCapacity: bodyP + tailBoxed(c, tail) > c.st.capacity,
    links: directionsLinks(c.kitchen, [...order.map((i) => c.stops[i]), home]),
  };
  if (last) trips[trips.length - 1] = trip;
  else trips.push(trip);
  return summarize(c, trips, cr?.candidates ?? 1);
}

/**
 * План дня: точки (одинаковые координаты/адрес — одна точка, не делится) → 1 или 2 курьера → рейсы у каждого.
 * Есть применимое ручное распределение — оно; иначе авто. Доставки без координат — в noPoint; «Такси» (`Access.taxi`) — в taxi, в планирование не входят.
 */
export function planDay<T>(all: T[], a: TripAccess<T>, kitchen: LatLng, couriers: 1 | 2, st: TripSettings, override?: RouteOverride | null): DayPlan<T> {
  const isTaxi = (x: T) => a.taxi?.(x) === true || inZone(a.lat(x), a.lng(x), FPT_ZONE);
  const taxi = all.filter(isTaxi);
  const items = all.filter((x) => !isTaxi(x));
  const { stops, noPoint } = groupStops(items, a);
  if (!stops.length) return { couriers: [], noPoint, taxi, manual: false };
  const c = new Ctx(stops, kitchen, st);
  // «По дороге домой» (1 курьер): точки tail не входят в рейсы по вместимости (кроме порций сверх лимита без ящика), затем ставятся в конец последнего рейса, финиш — дом курьера
  const manualHome = overrideApplies(stops, override, couriers) && Object.values(override.assign).some((x) => x.h === true || typeof x.s === 'number');
  // ручной порядок / «по дороге домой» на день заменяют автоматическое правило «по дороге домой»
  const tail = manualHome ? [] : homeTail(c, a, couriers);
  const home = (cr: CourierTrips<T> | null) => (tail.length ? withHome(c, cr, tail, st.home!) : cr);
  if (overrideApplies(stops, override, couriers)) {
    const asg = assignmentFor(c, override);
    const out: CourierTrips<T>[] = [];
    for (let ci = 1; ci <= couriers; ci++) {
      const sub = stops.map((_, i) => i).filter((i) => !tail.includes(i) && Math.min(couriers, Math.max(1, asg[i].c)) === ci);
      const r = home(planManual(c, sub, asg, st.home));
      if (r) out.push(r);
    }
    return { couriers: out, noPoint, taxi, manual: true };
  }
  if (couriers === 1 || stops.length < 2) {
    const body = c.sorted.filter((i) => !tail.includes(i));
    let cr = planCourier(c, body);
    // порции «по дороге домой» сверх лимита едут в ящике последнего рейса: не помещаются — рейсы по меньшей вместимости
    const boxed = tail.length ? tailBoxed(c, tail) : 0;
    if (cr && boxed > 0 && cr.trips.at(-1)!.portions + boxed > st.capacity && st.capacity - boxed >= 1) {
      cr = planCourier(new Ctx(stops, kitchen, { ...st, capacity: st.capacity - boxed }), body) ?? cr;
    }
    return { couriers: [home(cr)!], noPoint, taxi, manual: false };
  }
  return { couriers: planTwo(c), noPoint, taxi, manual: false };
}

/** Распределение текущего плана (для сохранения ручной правки): ключ точки → курьер и рейс. */
export function planAssignment<T>(p: DayPlan<T>): RouteOverride['assign'] {
  const assign: RouteOverride['assign'] = {};
  p.couriers.forEach((cr, ci) => cr.trips.forEach((t, ti) => t.stops.forEach((s) => (assign[s.key] = { c: ci + 1, t: ti + 1 }))));
  return assign;
}
