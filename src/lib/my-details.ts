import type { PlaceInfo } from '@/lib/places';

/**
 * «Мои данные» на устройстве клиента: после успешного заказа запоминаем ник, телефон, адрес (+ точку), отель, комментарий и приборы,
 * при следующем заказе подставляем в пустые поля (клиент может изменить). Живут 180 дней с последнего заказа.
 * Только localStorage этого устройства — с сервера по нику ничего не подтягивается. «Очистить мои данные» на оформлении удаляет запись.
 */
export interface MyDetails {
  telegram: string;
  /** 9 цифр после +84 (как в поле формы); пусто — не сохраняли. */
  phone: string;
  address: string;
  hotel: string;
  comment: string;
  /** Точка из подсказок Google — только вместе с тем же текстом адреса. */
  place: PlaceInfo | null;
  cutlery: boolean;
}

const KEY = 'ninifood.my-details';
export const MY_DETAILS_TTL = 180 * 24 * 60 * 60 * 1000;

const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');

/** Проверка формы записи (мусор/старый формат → null). */
export function parseMyDetails(raw: string | null, now = Date.now()): MyDetails | null {
  if (!raw) return null;
  try {
    const { v, at, d } = JSON.parse(raw) as { v: number; at: number; d: Partial<MyDetails> };
    if (v !== 1 || typeof at !== 'number' || now - at > MY_DETAILS_TTL || now < at - 60_000 || !d || typeof d !== 'object') return null;
    const address = str(d.address, 300);
    const p = d.place;
    const place =
      p && typeof p === 'object' && typeof p.placeId === 'string' && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.text === address && address
        ? { placeId: p.placeId, text: address, lat: p.lat, lng: p.lng }
        : null;
    const out: MyDetails = {
      telegram: str(d.telegram, 64),
      phone: /^\d{9}$/.test(String(d.phone ?? '')) ? String(d.phone) : '',
      address,
      hotel: str(d.hotel, 200),
      comment: str(d.comment, 500),
      place,
      cutlery: d.cutlery === true,
    };
    return out.telegram || out.phone || out.address || out.hotel || out.comment || out.cutlery ? out : null;
  } catch {
    return null;
  }
}

export function serializeMyDetails(d: MyDetails, now = Date.now()): string {
  return JSON.stringify({ v: 1, at: now, d });
}

export function loadMyDetails(): MyDetails | null {
  try {
    const raw = localStorage.getItem(KEY);
    const d = parseMyDetails(raw);
    if (raw && !d) localStorage.removeItem(KEY); // просрочено или испорчено
    return d;
  } catch {
    return null;
  }
}

export function saveMyDetails(d: MyDetails): void {
  try {
    localStorage.setItem(KEY, serializeMyDetails(d));
  } catch {
    /* приватный режим / нет места — просто не запомним */
  }
}

export function clearMyDetails(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
