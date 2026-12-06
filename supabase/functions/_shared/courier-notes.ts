// Постоянные комментарии и фото к точкам курьера (таблица courier_client_notes): хранятся за клиентом и точкой на карте.
import { errMsg } from './redact.ts';

export const PHOTO_BUCKET = 'courier-photos';
/** Точка заказа дальше этого расстояния от сохранённой — комментарий не показываем. */
export const NOTE_RADIUS_M = 50;

export interface Who {
  nick: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
}
export interface ClientNote {
  id: number;
  nick: string | null;
  phone: string | null;
  lat: number;
  lng: number;
  note: string | null;
  note_vi: string | null;
  photo_url: string | null;
}

export const normNick = (raw: string | null | undefined): string | null => {
  const h = String(raw ?? '').trim().replace(/^https?:\/\/(www\.)?t\.me\//i, '').replace(/^t\.me\//i, '').replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_]{4,32}$/.test(h) ? h : null;
};
export const normPhone = (raw: string | null | undefined): string | null => {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length >= 7 ? d : null;
};

export function distM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const hasPoint = (w: Who): w is Who & { lat: number; lng: number } => typeof w.lat === 'number' && typeof w.lng === 'number' && Number.isFinite(w.lat) && Number.isFinite(w.lng);

/** Записи клиентов для набора людей (один запрос на ник и один на телефон). */
async function candidates(db: any, who: Who[], test: boolean): Promise<ClientNote[]> {
  const nicks = [...new Set(who.map((w) => w.nick).filter((x): x is string => !!x))];
  const phones = [...new Set(who.map((w) => w.phone).filter((x): x is string => !!x))];
  const out = new Map<number, ClientNote>();
  if (nicks.length) for (const r of ((await db.from('courier_client_notes').select('*').eq('is_test', test).in('nick', nicks)).data ?? []) as ClientNote[]) out.set(r.id, r);
  if (phones.length) for (const r of ((await db.from('courier_client_notes').select('*').eq('is_test', test).in('phone', phones)).data ?? []) as ClientNote[]) out.set(r.id, r);
  return [...out.values()];
}

/** Ближайшая запись клиента в пределах 50 м от точки (совпадение по нику ИЛИ телефону). */
export const matchNote = (all: ClientNote[], w: Who): ClientNote | null => {
  if (!hasPoint(w)) return null;
  let best: ClientNote | null = null;
  let bestD = Infinity;
  for (const n of all) {
    if (!((w.nick && n.nick === w.nick) || (w.phone && n.phone === w.phone))) continue;
    const d = distM({ lat: w.lat, lng: w.lng }, { lat: n.lat, lng: n.lng });
    if (d <= NOTE_RADIUS_M && d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
};

export async function findNote(db: any, w: Who, test: boolean): Promise<ClientNote | null> {
  if (!hasPoint(w) || (!w.nick && !w.phone)) return null;
  return matchNote(await candidates(db, [w], test), w);
}

/** Для набора доставок: id записей клиентов, подходящих к каждой (по индексу). */
export async function notesFor(db: any, who: Who[], test: boolean): Promise<(ClientNote | null)[]> {
  const all = await candidates(db, who, test);
  return who.map((w) => matchNote(all, w));
}

/** Удалить файл фото из бакета по публичной ссылке. */
export async function removePhoto(db: any, url: string): Promise<void> {
  try {
    const name = url.split(`/${PHOTO_BUCKET}/`)[1];
    if (name) await db.storage.from(PHOTO_BUCKET).remove([decodeURIComponent(name)]);
  } catch (e) {
    console.error('removePhoto failed:', errMsg(e));
  }
}
