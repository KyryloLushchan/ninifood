import { errMsg } from './redact.ts';
import { inDanang } from './danang.ts';

const OK_TYPES = new Set(['street_address', 'premise', 'subpremise', 'route', 'establishment', 'point_of_interest', 'intersection']);

/**
 * Обратное геокодирование (координаты → адрес для людей, язык vi). Только Дананг; нет ключа/ошибка/таймаут → null.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  const key = Deno.env.get('GOOGLE_GEOCODING_KEY') ?? '';
  if (!key || !inDanang(lat, lng)) return null;
  try {
    const u = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    u.searchParams.set('latlng', `${lat},${lng}`);
    u.searchParams.set('language', 'vi');
    u.searchParams.set('key', key);
    const res = await fetch(u, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.status !== 'OK') return null;
    const results: any[] = data.results ?? [];
    const r = results.find((x) => (x.types ?? []).some((t: string) => OK_TYPES.has(t))) ?? null;
    const text = String(r?.formatted_address ?? '').trim();
    return text ? text.slice(0, 250) : null;
  } catch (e) {
    console.error('reverse geocode failed:', errMsg(e));
    return null;
  }
}

/**
 * Геокодирование адреса текстом (Google Geocoding API, ключ GOOGLE_GEOCODING_KEY — только секрет Supabase).
 * Принимается точка только в пределах Дананга и только «адресного» уровня (улица/дом/заведение — не «город» целиком).
 * Любая ошибка/таймаут/нет ключа → null: заказ из-за геокодинга не ломается.
 */
export async function geocodeAddress(address: string): Promise<{ lat: number; lng: number } | null> {
  const key = Deno.env.get('GOOGLE_GEOCODING_KEY') ?? '';
  const q = address.trim();
  if (!key || !q) return null;
  try {
    const u = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    u.searchParams.set('address', q);
    u.searchParams.set('region', 'vn');
    u.searchParams.set('language', 'vi');
    u.searchParams.set('bounds', '15.94,108.08|16.14,108.32'); // Дананг (подсказка для выдачи; границы проверяем сами)
    u.searchParams.set('key', key);
    const res = await fetch(u, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      console.error('geocode http', res.status);
      return null;
    }
    const data = await res.json();
    if (data.status !== 'OK') {
      if (data.status !== 'ZERO_RESULTS') console.error('geocode status', data.status); // текст адреса в лог не пишем
      return null;
    }
    const r = (data.results ?? []).find((x: any) => inDanang(x?.geometry?.location?.lat, x?.geometry?.location?.lng) && (x.types ?? []).some((t: string) => OK_TYPES.has(t)));
    return r ? { lat: Number(r.geometry.location.lat), lng: Number(r.geometry.location.lng) } : null;
  } catch (e) {
    console.error('geocode failed:', errMsg(e));
    return null;
  }
}

const VENUE_TYPES = new Set(['establishment', 'point_of_interest', 'lodging']);

/**
 * Точка именно ЗАВЕДЕНИЯ по названию + адресу (Google Geocoding). Принимается только результат-заведение внутри Дананга
 * (адресный/уличный результат — не годится, он и даёт сдвиг). Нет ключа/ошибка/таймаут/не заведение → null.
 */
export async function geocodeVenue(query: string): Promise<{ lat: number; lng: number } | null> {
  const key = Deno.env.get('GOOGLE_GEOCODING_KEY') ?? '';
  const q = query.trim();
  if (!key || !q) return null;
  try {
    const u = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    u.searchParams.set('address', q);
    u.searchParams.set('region', 'vn');
    u.searchParams.set('language', 'vi');
    u.searchParams.set('bounds', '15.94,108.08|16.14,108.32');
    u.searchParams.set('key', key);
    const res = await fetch(u, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.status !== 'OK') return null;
    const r = (data.results ?? [])[0];
    const loc = r?.geometry?.location;
    if (!r || !inDanang(loc?.lat, loc?.lng) || !(r.types ?? []).some((t: string) => VENUE_TYPES.has(t))) return null;
    return { lat: Number(loc.lat), lng: Number(loc.lng) };
  } catch (e) {
    console.error('geocode venue failed:', errMsg(e));
    return null;
  }
}
