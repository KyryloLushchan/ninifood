// Склад: чистые функции (форматирование, ввод количества, остатки, ключ нового продукта). Без БД — проверка `tools/stock-check/check.mts`.

export type Unit = 'g' | 'ml' | 'pc';
export type Category = 'food' | 'spice' | 'pack';

export const CATEGORY_LABEL: Record<Category, string> = { food: 'Продукты', spice: 'Специи', pack: 'Упаковка' };
export const REASON_LABEL = { spoiled: 'Испортилось', defect: 'Брак', other: 'Другое' } as const;
export type Reason = keyof typeof REASON_LABEL;

/** Единица ввода: граммы и мл вводятся в kg / l, штуки — целыми. */
export const inputUnit = (u: Unit) => (u === 'g' ? 'kg' : u === 'ml' ? 'l' : 'шт');

/**
 * Количество из поля ввода → единицы справочника (g / ml / pc). «2,5» kg → 2500 g; штуки — только целые.
 * Неверно или не больше нуля — null.
 */
export function parseQty(text: string, u: Unit): number | null {
  const s = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!(n > 0)) return null;
  if (u === 'pc') return Number.isInteger(n) ? n : null;
  const base = Math.round(n * 1000 * 1000) / 1000; // до 0,001 g
  return base > 0 ? base : null;
}

const dec1 = (x: number) => (Math.round(x * 10 + 1e-9) / 10).toFixed(1).replace('.', ',');

/** Как в сообщении повару: от 1000 g / ml — kg / l с одним знаком, меньше — целые g / ml; штуки — «шт». Знак минус сохраняется. */
export function fmtStock(qty: number, u: Unit): string {
  const sign = qty < 0 ? '−' : '';
  const a = Math.abs(qty);
  if (u === 'pc') return `${sign}${Math.round(a * 1000) / 1000} шт`;
  const big = u === 'g' ? 'kg' : 'l';
  const g = Math.round(a);
  return g >= 1000 ? `${sign}${dec1(g / 1000)} ${big}` : `${g === 0 ? '' : sign}${g} ${u}`;
}

export interface Move {
  product_key: string;
  kind: 'in' | 'out';
  qty: number;
}

/** Остаток по продуктам: приход − списание (старт 0). */
export function balances(moves: Move[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of moves) m.set(x.product_key, (m.get(x.product_key) ?? 0) + (x.kind === 'in' ? 1 : -1) * Number(x.qty));
  return m;
}

/** Ключ нового продукта из вьетнамского названия: без диакритики, a–z0–9 и «_», до 40 символов, уникальный. */
export function productKey(nameVi: string, taken: Set<string>): string {
  const base =
    nameVi
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 34) || 'sp';
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`;
  return k;
}

/** Удалить движение можно только в течение 7 дней с момента записи (так же проверяет RLS). */
export const canDelete = (createdAt: string, now = Date.now()) => now - new Date(createdAt).getTime() < 7 * 24 * 3600 * 1000;
