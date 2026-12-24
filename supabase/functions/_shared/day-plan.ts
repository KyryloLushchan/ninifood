// Данные и план дня для ночных сообщений (отчёт курьеру, порции кухне, маршрут в группу курьера): один источник, чтобы все три считали одно и то же.
import { translateNote, trSrc } from './translate.ts';
import type { ReportDelivery } from './courier-report.ts';
import { parseTripSettings, type RouteOverride, type TripSettings } from './trips.ts';
import type { LatLng } from './route.ts';
import { nickKey, noteBody, noteNick } from './dated-notes.ts';

const SETTING_KEYS = ['kitchen_lat', 'kitchen_lng', 'couriers_count', 'trip_capacity', 'courier_speed_kmh', 'stop_minutes', 'road_factor', 'depart_time', 'deadline_time', 'trip_gap_min', 'courier_home_lat', 'courier_home_lng', 'home_route_nicks', 'home_route_max', 'home_route_points', 'home_route_radius_m'];

/** Заказы new (⏳) + confirmed + delivered на дату (отменённые не считаются; delivered остаются в плане, чтобы рейсы не «плыли» в течение дня). */
export async function loadDayRows(db: any, date: string): Promise<{ error: string | null; rows: any[] }> {
  const { data, error } = await db
    .from('order_days')
    .select('id, qty, delivered, courier_marked_at, orders!inner(id, order_number, type, status, taxi, telegram, phone, address, place_id, lat, lng, hotel, comment, comment_vi, hotel_vi, tr_src, payment_method, total, cutlery, lang, order_days(delivery_date, delivered))')
    .eq('delivery_date', date)
    .in('orders.status', ['new', 'confirmed', 'delivered']);
  if (error) return { error: error.message as string, rows: [] };
  return { error: null, rows: (data ?? []) as any[] };
}

export interface DayPlanInput {
  kitchen: LatLng | null;
  couriers: 1 | 2;
  trip: TripSettings;
  override: RouteOverride | null;
  deliveries: ReportDelivery[];
}

/** Настройки рейсов, кухня, число курьеров (couriersOverride — на конкретный день), ручное распределение дня и доставки для отчёта. */
export async function loadDayPlan(db: any, date: string, rows: any[], couriersOverride: 1 | 2 | null = null): Promise<DayPlanInput> {
  const { data: st } = await db.from('settings').select('key, value').in('key', SETTING_KEYS);
  const cfg = Object.fromEntries((st ?? []).map((r: any) => [r.key, r.value]));
  const klat = Number(cfg.kitchen_lat);
  const klng = Number(cfg.kitchen_lng);
  const kitchen = cfg.kitchen_lat && cfg.kitchen_lng && Number.isFinite(klat) && Number.isFinite(klng) ? { lat: klat, lng: klng } : null;
  const couriers: 1 | 2 = couriersOverride ?? (cfg.couriers_count === '2' ? 2 : 1);
  const trip = parseTripSettings(cfg);
  const { data: ov } = await db.from('route_overrides').select('couriers, assign').eq('date', date).maybeSingle();
  const override: RouteOverride | null = ov ? { couriers: ov.couriers === 2 ? 2 : 1, assign: ov.assign ?? {} } : null;
  // Датированные заметки кухне с @ником клиента → строка «📝 …» в его точке (отчёт Orders и маршрут курьера)
  const { data: nt } = await db.from('kitchen_notes').select('text').eq('date', date).order('id');
  const notesByNick = new Map<string, string[]>();
  for (const n of (nt ?? []) as { text: string }[]) {
    const t = String(n.text ?? '').trim();
    const k = t ? noteNick(t) : null;
    if (k) notesByNick.set(k, [...(notesByNick.get(k) ?? []), noteBody(t)]);
  }
  // Постоянные заметки курьеру по клиенту (@ник → «📌 …»); перевод на вьетнамский делаем один раз и кладём в таблицу (нет перевода — показываем оригинал)
  const nicks = [...new Set(rows.map((r: any) => nickKey(r.orders.telegram)).filter(Boolean))];
  const courierNotes = new Map<string, { note: string; vi: string | null }>();
  if (nicks.length) {
    const { data: cn } = await db.from('client_courier_notes').select('nick, note, note_vi, vi_src').in('nick', nicks);
    for (const n of (cn ?? []) as { nick: string; note: string; note_vi: string | null; vi_src: string | null }[]) {
      let vi = n.vi_src === n.note ? n.note_vi : null;
      if (vi === null && n.vi_src !== n.note) {
        vi = await translateNote(db, n.note);
        if (vi) await db.from('client_courier_notes').update({ note_vi: vi, vi_src: n.note }).eq('nick', n.nick).eq('note', n.note);
      }
      courierNotes.set(n.nick, { note: n.note, vi });
    }
  }
  const deliveries: ReportDelivery[] = rows.map((r: any) => {
    const o = r.orders;
    const sortedDays = [...o.order_days].sort((a: any, b: any) => String(a.delivery_date).localeCompare(String(b.delivery_date)));
    const all: string[] = sortedDays.map((d: any) => d.delivery_date);
    // наличные не получены, пока первый день заказа не отмечен «Доставлено» админом
    const cashPending = o.payment_method === 'cash' && !sortedDays[0]?.delivered;
    return {
      order_number: o.order_number,
      telegram: o.telegram,
      phone: o.phone,
      address: o.address,
      place_id: o.place_id,
      lat: o.lat,
      lng: o.lng,
      hotel: o.hotel,
      comment: o.comment,
      // вьетнамский перевод (для точек курьера в режиме VI) — только если сделан с текущего текста; иначе показываем оригинал
      hotelVi: o.tr_src === trSrc(o.comment, o.hotel) ? o.hotel_vi : null,
      commentVi: o.tr_src === trSrc(o.comment, o.hotel) ? o.comment_vi : null,
      payment_method: o.payment_method,
      total: o.total,
      cutlery: o.cutlery === true,
      qty: r.qty,
      status: r.delivered || o.status === 'delivered' ? 'delivered' : o.status === 'new' ? 'new' : 'confirmed',
      sub: o.type === 'subscription' ? { total: all.length, dayNo: all.indexOf(date) + 1 } : null,
      firstDay: all[0] === date,
      cashPending,
      cashSince: cashPending && all[0] !== date ? all[0] : null,
      dayIds: r.id != null ? [Number(r.id)] : [],
      markedAt: r.courier_marked_at ?? null,
      lang: o.lang ?? null,
      taxi: o.taxi === true,
      kitchenNotes: notesByNick.get(nickKey(o.telegram)) ?? [],
      courierNote: courierNotes.get(nickKey(o.telegram))?.note ?? null,
      courierNoteVi: courierNotes.get(nickKey(o.telegram))?.vi ?? null,
    } as ReportDelivery;
  });
  return { kitchen, couriers, trip, override, deliveries };
}
