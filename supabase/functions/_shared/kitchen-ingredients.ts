// Продукты для повара на день (группа NiniFood Ops, 00:00 вместе с предварительным «Порции на …», отдельным сообщением).
// Техкарты — таблицы `kitchen_recipes` (день недели × блюдо, состав на 1 порцию) и `kitchen_products` (названия VI/RU, единица, «специя»).
// Чистые функции: без БД и Telegram (кроме loadKitchenRecipes).
import { esc } from './telegram.ts';

export interface KitchenProduct {
  key: string;
  name_vi: string;
  name_ru: string;
  unit: 'g' | 'ml' | 'pc';
  spice: boolean;
}
export interface KitchenRecipe {
  weekday: number;
  position: number;
  name_vi: string;
  name_ru: string;
  items: { p: string; q: number }[];
}

const WD_VI = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const WD_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
/** Специи меньше этого (за день, в граммах) — одной строкой внутри блюда. */
const SPICE_LINE_BELOW = 10;

const wdOf = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();
const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
/** Вверх (продуктов не меньше нужного); эпсилон — от ошибок дробей (0,2 × 15 = 3.0000000000000004). */
const up = (x: number, step = 1) => Math.ceil(x / step - 1e-9) * step;
/** Обычное округление до 0,1, всегда с одним знаком: 1,008 → «1,0»; 1,206 → «1,2»; 1,25 → «1,3». */
const dec1 = (x: number) => (Math.round(x * 10 + 1e-9) / 10).toFixed(1).replace('.', ',');

/**
 * Количество за день: меньше 1000 g / ml — вверх до целых («450 g», «540 ml»); от 1000 — kg / l с обычным округлением
 * до 0,1 («1,0 kg», «1,2 kg», «5,4 l»); pc (яйца) → «10 quả», вверх до целых.
 */
export function fmtAmount(total: number, unit: KitchenProduct['unit']): string {
  if (unit === 'pc') return `${up(total)} quả`;
  const big = unit === 'g' ? 'kg' : 'l';
  const g = up(total);
  return g >= 1000 ? `${dec1(g / 1000)} ${big}` : `${g} ${unit}`;
}

/** Суббота: напомнить поставить квашеную капусту на ближайшую среду (готовится 4–5 дней), если среда рабочая. */
export function cabbageReminder(date: string, closed: Set<string>, lastDay: string | null): string | null {
  if (wdOf(date) !== 6) return null;
  const wed = addDays(date, 4);
  if (closed.has(wed) || (lastDay && wed > lastDay)) return null;
  return `⏰ Hôm nay muối bắp cải cho Thứ Tư ${ddmm(wed)} (Сегодня поставить квашеную капусту на среду ${ddmm(wed)})`;
}

/**
 * Сообщение повару: шапка «🍲 Thứ Sáu 18.12 — 18 suất (Пт — 18 порций: 15 + 3)», дальше каждое блюдо отдельно со своими продуктами
 * (количество = на 1 порцию × порции, вверх), специи < 10 g — одной строкой в своём блюде. Нет техкарт на день — null.
 */
export function buildIngredientsMessage(
  date: string,
  portions: number,
  extra: number,
  recipes: KitchenRecipe[],
  products: KitchenProduct[],
  reminder: string | null = null,
): string | null {
  const wd = wdOf(date);
  const day = recipes.filter((r) => r.weekday === wd).sort((a, b) => a.position - b.position);
  if (!day.length) return null;
  const n = portions + extra;
  const byKey = new Map(products.map((p) => [p.key, p]));
  const lines = [`🍲 <b>${WD_VI[wd]} ${ddmm(date)} — ${n} suất</b> (${WD_RU[wd]} — ${n} порций: ${portions} + ${extra})`];
  for (const r of day) {
    lines.push('', `<b>${esc(r.name_vi)}</b> (${esc(r.name_ru)}):`);
    const spices: string[] = [];
    for (const it of r.items ?? []) {
      const q = Number(it?.q);
      if (!Number.isFinite(q) || q <= 0) continue;
      const p = byKey.get(it.p) ?? { key: it.p, name_vi: it.p, name_ru: '?', unit: 'g' as const, spice: false };
      const total = q * n;
      const name = `${esc(p.name_vi)} (${esc(p.name_ru)})`;
      if (p.spice && p.unit === 'g' && up(total) < SPICE_LINE_BELOW) spices.push(`${name} ${fmtAmount(total, p.unit)}`);
      else lines.push(`${name} — ${fmtAmount(total, p.unit)}`);
    }
    if (spices.length) lines.push(`Gia vị (Специи): ${spices.join(' · ')}`);
  }
  if (reminder) lines.push('', reminder);
  return lines.join('\n');
}

/** Техкарты и продукты из базы (service role). Ошибка — null (сообщение повару просто не уйдёт, отчёт кухне не страдает). */
export async function loadKitchenRecipes(db: any): Promise<{ recipes: KitchenRecipe[]; products: KitchenProduct[] } | null> {
  const [r, p] = await Promise.all([
    db.from('kitchen_recipes').select('weekday, position, name_vi, name_ru, items'),
    db.from('kitchen_products').select('key, name_vi, name_ru, unit, spice'),
  ]);
  if (r.error || p.error) {
    console.error('kitchen recipes load failed:', r.error?.message ?? p.error?.message);
    return null;
  }
  return { recipes: r.data ?? [], products: p.data ?? [] };
}
