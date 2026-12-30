// Автосписание со склада (stock_moves, kind = 'out') в 07:30 вместе с итогом кухне (`daily-report`, cron, stage final).
// Продукты: (порции из заказов + доп. порции) × количество на 1 порцию из техкарт дня (kitchen_recipes), по одной записи на продукт.
// Упаковка: только порции из заказов × настройки stock_pack_boxes / stock_pack_bags (продукты «Боксы» hop, «Пакеты» tui).
// Нет заказанных порций (0), воскресенье или закрытый день (проверяет daily-report) — ничего не списывается.
// Пропускаются продукты, скрытые со склада (kitchen_products.stock_hidden: бульоны и т. п.), и неизвестные ключи.
// Повтор на ту же дату не создаёт записей: уникальный stock_moves.auto_key («recipe:2026-12-30:khoai_tay», «pack:…»). Минус остатка не блокируется.
// Чистые функции: без БД и Telegram (кроме loadWriteoff / saveWriteoff). Проверка: tools/stock-writeoff-check/check.mts.
import type { KitchenRecipe } from './kitchen-ingredients.ts';

export interface StockProduct {
  key: string;
  name_ru: string;
  unit: 'g' | 'ml' | 'pc';
  stock_hidden?: boolean | null;
}
export interface WriteoffRow {
  product_key: string;
  kind: 'out';
  reason: 'other';
  qty: number;
  date: string;
  comment: string;
  auto_key: string;
}
export interface WriteoffPlan {
  rows: WriteoffRow[];
  /** Ключи техкарт, которые не списываются (скрыты со склада / нет в справочнике), с названием. */
  skipped: { key: string; name_ru: string }[];
}

/** Ключи продуктов упаковки (созданы данными 30.12.2026). */
export const PACK_BOXES = 'hop';
export const PACK_BAGS = 'tui';
/** Значения по умолчанию на 1 обед, если настройки нет/мусор. */
export const DEFAULT_PACK = { boxes: 4, bags: 1 };

const WD_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const wdOf = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();
const dayLabel = (iso: string) => `${WD_RU[wdOf(iso)]} ${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
/** Вверх до целых g / ml / шт (как в сообщении повару для < 1000); эпсилон — от ошибок дробей. */
const up = (x: number) => Math.ceil(x - 1e-9);

/** Русское склонение: 1 порция / 4 порции / 11 порций. */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  const w = a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
  return `${n} ${w}`;
}

/** Настройка «на 1 обед»: целое 0–20, иначе значение по умолчанию. */
export function packSetting(v: unknown, def: number): number {
  const s = String(v ?? '').trim();
  const n = Number(s);
  return s !== '' && Number.isInteger(n) && n >= 0 && n <= 20 ? n : def;
}

export function planWriteoff(
  date: string,
  portions: number,
  extra: number,
  recipes: KitchenRecipe[],
  products: StockProduct[],
  pack: { boxes: number; bags: number },
): WriteoffPlan {
  const byKey = new Map(products.map((p) => [p.key, p]));
  const n = portions + extra;
  const sums = new Map<string, number>();
  const skipped = new Map<string, string>();
  const wd = wdOf(date);
  // Нет ни одной заказанной порции или воскресенье — ничего не списываем (доп. порции только при заказах).
  if (portions <= 0 || wd === 0) return { rows: [], skipped: [] };
  {
    for (const r of recipes.filter((x) => x.weekday === wd).sort((a, b) => a.position - b.position)) {
      for (const it of r.items ?? []) {
        const q = Number(it?.q);
        if (!Number.isFinite(q) || q <= 0) continue;
        const p = byKey.get(it.p);
        if (!p || p.stock_hidden) {
          skipped.set(it.p, p?.name_ru ?? '?');
          continue;
        }
        sums.set(it.p, (sums.get(it.p) ?? 0) + q * n);
      }
    }
  }
  const rows: WriteoffRow[] = [];
  const label = dayLabel(date);
  for (const [key, total] of sums) {
    const qty = up(total);
    if (qty <= 0) continue;
    rows.push({ product_key: key, kind: 'out', reason: 'other', qty, date, comment: `Авто: техкарта ${label} — ${plural(n, 'порция', 'порции', 'порций')}`, auto_key: `recipe:${date}:${key}` });
  }
  for (const [key, per] of [[PACK_BOXES, pack.boxes], [PACK_BAGS, pack.bags]] as const) {
    const qty = per * portions;
    if (qty <= 0 || !byKey.has(key)) continue;
    rows.push({ product_key: key, kind: 'out', reason: 'other', qty, date, comment: `Авто: упаковка ${label} — ${plural(portions, 'обед', 'обеда', 'обедов')}`, auto_key: `pack:${date}:${key}` });
  }
  return { rows, skipped: [...skipped].map(([key, name_ru]) => ({ key, name_ru })) };
}

/** Справочник склада и настройки упаковки (service role). */
export async function loadWriteoffRefs(db: any): Promise<{ products: StockProduct[]; pack: { boxes: number; bags: number } }> {
  const [p, s] = await Promise.all([
    db.from('kitchen_products').select('key, name_ru, unit, stock_hidden'),
    db.from('settings').select('key, value').in('key', ['stock_pack_boxes', 'stock_pack_bags']),
  ]);
  if (p.error) throw new Error(p.error.message);
  const set = new Map((s.data ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));
  return {
    products: p.data ?? [],
    pack: { boxes: packSetting(set.get('stock_pack_boxes'), DEFAULT_PACK.boxes), bags: packSetting(set.get('stock_pack_bags'), DEFAULT_PACK.bags) },
  };
}

/** Записать (service role): уже записанные auto_key пропускаются. Возвращает число новых записей. */
export async function saveWriteoff(db: any, rows: WriteoffRow[]): Promise<number> {
  if (!rows.length) return 0;
  const { data, error } = await db.from('stock_moves').upsert(rows, { onConflict: 'auto_key', ignoreDuplicates: true }).select('id');
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}
