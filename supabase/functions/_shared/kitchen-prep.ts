// Заготовки повару (группа NiniFood Ops, каждый день в 12:00 Дананг, edge-функция kitchen-prep): два сообщения на вьетнамском с русским в скобках.
// 1) «🔪 Chuẩn bị cho …» — заготовки на следующий рабочий день (в субботу — на понедельник); 2) «⏰ … за 2 дня» — продукты из техкарт на блюдо,
// которое ставят заранее (Пн — квашеная капуста на среду, Чт — морковь по-корейски на субботу). Списки — таблица kitchen_prep (правится SQL-ом).
// К строке ahead можно добавить вторую дату той же партией (extra_*): Пн — квашеная капуста ещё и на пятничный винегрет.
// Чистые функции: без БД и Telegram.
import { dishLines, fmtAmount, type KitchenProduct, type KitchenRecipe } from './kitchen-ingredients.ts';
import { esc } from './telegram.ts';

export interface PrepItem {
  /** prep — заготовка на следующий день; ahead — поставить заранее за lead_days дней (продукты из техкарты recipe_position того дня). */
  kind: 'prep' | 'ahead';
  /** День недели, ДЛЯ которого заготовка (1 = Пн … 6 = Сб). */
  weekday: number;
  sort: number;
  text_vi: string;
  text_ru: string;
  recipe_position: number | null;
  lead_days: number;
  /** Вторая дата той же партией (ближайший такой день недели после сегодня): готовый продукт extra_product из техкарт того дня. */
  extra_weekday?: number | null;
  extra_product?: string | null;
  /** Сколько граммов готового продукта даёт 1 порция техкарты ahead (капуста: 120). */
  extra_yield?: number | null;
  /** Продукты техкарты ahead, которые во вторую часть не входят (добавляются при подаче). */
  extra_skip?: string[] | null;
}

/** Строка заранее на сегодня: date — основной день (null — закрыт), extra — вторая дата той же партией (null — нет / закрыта). */
export interface AheadEntry {
  item: PrepItem;
  date: string | null;
  extra: string | null;
}

const WD_VI = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const WD_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const wdOf = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();
const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const open = (d: string, closed: Set<string>, lastDay: string | null) => wdOf(d) !== 0 && !closed.has(d) && !(lastDay && d > lastDay);

/** Порции для заготовок: (заказы + доп. порции) + 20 %, вверх до целых. */
export const prepPortions = (orders: number, extra: number) => Math.ceil((orders + extra) * 1.2 - 1e-9);

/** День, на который делают заготовки сегодня: завтра (в субботу — понедельник). Сегодня воскресенье или закрыт (кухня не работает), либо тот день закрыт / после последнего дня — null. */
export function prepTarget(today: string, closed: Set<string>, lastDay: string | null): string | null {
  if (wdOf(today) === 0 || closed.has(today)) return null;
  const t = addDays(today, wdOf(today) === 6 ? 2 : 1);
  return open(t, closed, lastDay) ? t : null;
}

/** Ближайшая дата с днём недели wd после today (1…7 дней). */
const nextWeekday = (today: string, wd: number) => addDays(today, (wd - wdOf(today) + 7) % 7 || 7);

/**
 * Что сегодня поставить заранее: строки ahead, у которых сегодня + lead_days — их день недели. Основной день закрыт — его часть не берём;
 * вторая дата (extra_weekday) — своя часть, если рабочая. Обе части закрыты — строки нет. Сегодня воскресенье или закрыто — ничего (переноса нет).
 */
export function aheadToday(today: string, items: PrepItem[], closed: Set<string>, lastDay: string | null): AheadEntry[] {
  if (wdOf(today) === 0 || closed.has(today)) return [];
  return items
    .filter((i) => i.kind === 'ahead' && wdOf(addDays(today, i.lead_days)) === i.weekday)
    .map((item) => {
      const d = addDays(today, item.lead_days);
      const x = item.extra_weekday && item.extra_product && Number(item.extra_yield) > 0 ? nextWeekday(today, item.extra_weekday) : null;
      return { item, date: open(d, closed, lastDay) ? d : null, extra: x && open(x, closed, lastDay) ? x : null };
    })
    .filter((a) => a.date || a.extra)
    .sort((a, b) => a.item.sort - b.item.sort);
}

const head = (date: string, n: number, orders: number, extra: number) => `${WD_RU[wdOf(date)]} ${ddmm(date)} — ${n} порций: (${orders} + ${extra}) + 20%`;

/** «🔪 Chuẩn bị cho Thứ Hai 28.12 — 10 suất (Заготовки на Пн 28.12 — 10 порций: (5 + 3) + 20%)» + список заготовок того дня. Нет строк — null. */
export function buildPrepMessage(date: string, orders: number, extra: number, items: PrepItem[]): string | null {
  const list = items.filter((i) => i.kind === 'prep' && i.weekday === wdOf(date)).sort((a, b) => a.sort - b.sort);
  if (!list.length) return null;
  const n = prepPortions(orders, extra);
  return [`🔪 <b>Chuẩn bị cho ${WD_VI[wdOf(date)]} ${ddmm(date)} — ${n} suất</b> (Заготовки на ${head(date, n, orders, extra)})`, '', ...list.map((i) => `• ${esc(i.text_vi)} (${esc(i.text_ru)})`)].join('\n');
}

/** Сколько граммов готового продукта key на 1 порцию в техкартах дня wd (сумма по блюдам) и первое такое блюдо. */
function productOnDay(recipes: KitchenRecipe[], wd: number, key: string): { q: number; dish: KitchenRecipe | null } {
  let q = 0;
  let dish: KitchenRecipe | null = null;
  for (const r of recipes.filter((x) => x.weekday === wd).sort((a, b) => a.position - b.position)) {
    for (const it of r.items ?? []) {
      const v = Number(it?.q);
      if (it?.p === key && Number.isFinite(v) && v > 0) {
        q += v;
        dish ??= r;
      }
    }
  }
  return { q, dish };
}

/** Две части одной партией: строка «Название — всего (Ср … · Пт …)», специи < 10 g — одной строкой «Gia vị». */
function mergedLines(r: KitchenRecipe, nMain: number, base: number, skip: Set<string>, wdMain: number, wdX: number, products: KitchenProduct[]): string[] {
  const byKey = new Map(products.map((p) => [p.key, p]));
  const lines: string[] = [];
  const spices: string[] = [];
  for (const it of r.items ?? []) {
    const q = Number(it?.q);
    if (!Number.isFinite(q) || q <= 0) continue;
    const p = byKey.get(it.p) ?? { key: it.p, name_vi: it.p, name_ru: '?', unit: 'g' as const, spice: false };
    const a = q * nMain;
    const b = skip.has(it.p) ? 0 : q * base;
    if (a + b <= 0) continue;
    // части — в g / ml / quả целыми вверх (без kg / l), чтобы было видно, из чего складывается итог
    const part = (x: number) => `${Math.ceil(x - 1e-9)} ${p.unit === 'pc' ? 'quả' : p.unit}`;
    const parts = [a > 0 ? `${WD_RU[wdMain]} ${part(a)}` : '', b > 0 ? `${WD_RU[wdX]} ${part(b)}` : ''].filter(Boolean).join(' · ');
    const amount = `${fmtAmount(a + b, p.unit)} (${parts})`;
    const name = `${esc(p.name_vi)} (${esc(p.name_ru)})`;
    if (p.spice && p.unit === 'g' && Math.ceil(a + b - 1e-9) < 10) spices.push(`${name} ${amount}`);
    else lines.push(`${name} — ${amount}`);
  }
  if (spices.length) lines.push(`Gia vị (Специи): ${spices.join(' · ')}`);
  return lines;
}

/**
 * «⏰ Hôm nay chuẩn bị trước …» — что поставить заранее, с продуктами техкарты блюда на N порций. Есть вторая дата (extra) — та же партия:
 * её часть = готовый продукт на порцию того дня × N / extra_yield порций техкарты, без extra_skip; в строке продукта — всего и (Ср … · Пт …).
 * Нет техкарты — null.
 */
export function buildAheadMessage(
  list: { item: PrepItem; date: string | null; orders: number; extra?: string | null; extraOrders?: number }[],
  extra: number,
  recipes: KitchenRecipe[],
  products: KitchenProduct[],
): string | null {
  const parts: string[] = [];
  for (const { item, date, orders, extra: xDate = null, extraOrders = 0 } of list) {
    const r = recipes.find((x) => x.weekday === item.weekday && x.position === item.recipe_position);
    if (!r) continue;
    const x = xDate && item.extra_product ? productOnDay(recipes, wdOf(xDate), item.extra_product) : null;
    const useX = !!(x && x.q > 0 && x.dish);
    if (!date && !useX) continue;
    const n = date ? prepPortions(orders, extra) : 0;
    if (!useX) {
      parts.push(
        `⏰ <b>Hôm nay chuẩn bị trước ${item.lead_days} ngày: ${esc(item.text_vi)} cho ${WD_VI[wdOf(date!)]} ${ddmm(date!)} — ${n} suất</b> (Сегодня поставить за ${item.lead_days} дня: ${esc(item.text_ru)} на ${head(date!, n, orders, extra)})`,
        '',
        ...dishLines(r, n, products),
      );
      continue;
    }
    const nx = prepPortions(extraOrders, extra);
    const ready = x!.q * nx;
    const base = ready / Number(item.extra_yield);
    const xr = x!.dish!;
    const viX = `${WD_VI[wdOf(xDate!)]} ${ddmm(xDate!)} cho ${esc(xr.name_vi)} — ${nx} suất`;
    const ruX = `на ${head(xDate!, nx, extraOrders, extra)}, для «${esc(xr.name_ru)}» ${String(x!.q).replace('.', ',')} g готовой на порцию = ${fmtAmount(ready, 'g')}`;
    const vi = date ? `${WD_VI[wdOf(date)]} ${ddmm(date)} — ${n} suất + ${viX}` : viX;
    const ru = date ? `на ${head(date, n, orders, extra)}; ${ruX}` : ruX;
    parts.push(
      `⏰ <b>Hôm nay chuẩn bị trước: ${esc(item.text_vi)} — ${vi}</b> (Сегодня поставить заранее, одной партией: ${esc(item.text_ru)} ${ru})`,
      '',
      ...mergedLines(r, n, base, new Set(item.extra_skip ?? []), date ? wdOf(date) : wdOf(xDate!), wdOf(xDate!), products),
    );
  }
  return parts.length ? parts.join('\n') : null;
}
