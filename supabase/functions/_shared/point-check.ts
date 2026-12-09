import { geocodeVenue } from './geocode.ts';

/** Порог «точка под вопросом»: заведение найдено дальше этого расстояния (м) от точки заказа. */
export const POINT_DOUBT_M = 80;

/** Расстояние по большому кругу, метры. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Чистая часть проверки: на сколько метров (округлено) точка заказа далека от точки заведения; null — в пределах порога. */
export function pointDoubt(point: { lat: number; lng: number }, venue: { lat: number; lng: number } | null): number | null {
  if (!venue) return null;
  const d = distanceM(point, venue);
  return d > POINT_DOUBT_M ? Math.round(d) : null;
}

/**
 * Если у заказа указан отель: ищем заведение по «отель + адрес» и сравниваем с точкой заказа. Только пометка — точку не меняем.
 * Возвращает расстояние в метрах, если точка заказа дальше порога от заведения; иначе null (в т.ч. нет ключа/заведение не найдено/ошибка).
 */
export async function checkHotelPoint(hotel: string, address: string, lat: number | null, lng: number | null): Promise<number | null> {
  if (!hotel.trim() || lat === null || lng === null) return null;
  return pointDoubt({ lat, lng }, await geocodeVenue(`${hotel.trim()}, ${address.trim()}`));
}
