import { hourDanang, ORDER_CUTOFF_HOUR, todayISO } from '@/lib/dates';
import { adminDb } from './client';

/** После этого часа (Дананг) сверка маршрута в группе Courier на сегодня не работает (`syncFrozen` в `_shared/dates.ts`). */
export const COURIER_FREEZE_HOUR = 16;

/** Недоставленные дни заказа с сегодняшнего (Дананг) — их можно править из админки. */
export const openDays = (o: { order_days: { delivery_date: string; delivered: boolean }[] }, today = todayISO()) =>
  o.order_days.filter((d) => !d.delivered && d.delivery_date >= today).map((d) => d.delivery_date).sort();

/**
 * Предупреждения для правки, затрагивающей эти даты: сегодня после 16:00 курьер в группе изменение не увидит;
 * kitchen — правка меняет порции: сегодня после 09:00 кухня уже получила итог (в Ops уйдёт «⚠️ Изменение после итога»).
 */
export function todayWarnings(dates: string[], kitchen = false, now = new Date()): string[] {
  const today = todayISO(now);
  if (!dates.includes(today)) return [];
  const h = hourDanang(now);
  const out: string[] = [];
  if (kitchen && h >= ORDER_CUTOFF_HOUR) out.push('Кухня уже получила итог на сегодня — в группу Ops уйдёт «⚠️ Изменение после итога» с новым количеством.');
  if (h >= COURIER_FREEZE_HOUR) out.push('Сегодня после 16:00 маршрут в группе Courier больше не обновляется — курьер этого не увидит, напишите ему сам.');
  return out;
}

export interface ClientOrder {
  id: string;
  order_number: string;
  address: string;
  lat: number | null;
  lng: number | null;
  telegram: string;
  phone: string | null;
  /** Недоставленные дни с сегодняшнего. */
  days: string[];
}

/** Другие активные заказы того же клиента (тот же ник без учёта @/регистра или тот же аккаунт) — RPC `admin_client_orders` (только админ). Ошибка — пустой список. */
export async function clientOrders(orderId: string): Promise<ClientOrder[]> {
  const { data, error } = await adminDb.rpc('admin_client_orders', { p_order: orderId });
  if (error) {
    console.error('admin_client_orders:', error.message);
    return [];
  }
  return (data ?? []) as ClientOrder[];
}
