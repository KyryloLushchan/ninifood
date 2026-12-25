// Заготовки повару (группа NiniFood Ops, каждый день в 12:00 Дананг, edge-функция kitchen-prep): два сообщения на вьетнамском с русским в скобках.
// 1) «🔪 Chuẩn bị cho …» — заготовки на следующий рабочий день (в субботу — на понедельник); 2) «⏰ … за 2 дня» — продукты из техкарт на блюдо,
// которое ставят заранее (Пн — квашеная капуста на среду, Чт — морковь по-корейски на субботу). Списки — таблица kitchen_prep (правится SQL-ом).
// Чистые функции: без БД и Telegram.
import { dishLines, type KitchenProduct, type KitchenRecipe } from './kitchen-ingredients.ts';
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

/** Что сегодня поставить заранее: строки ahead, у которых сегодня + lead_days — их день недели и он рабочий. */
export function aheadToday(today: string, items: PrepItem[], closed: Set<string>, lastDay: string | null): { item: PrepItem; date: string }[] {
  if (wdOf(today) === 0 || closed.has(today)) return [];
  return items
    .filter((i) => i.kind === 'ahead')
    .map((item) => ({ item, date: addDays(today, item.lead_days) }))
    .filter(({ item, date }) => wdOf(date) === item.weekday && open(date, closed, lastDay))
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

/** «⏰ Hôm nay chuẩn bị trước …» — что поставить за lead_days дней, с продуктами техкарты блюда той даты на N порций. Нет техкарты — null. */
export function buildAheadMessage(list: { item: PrepItem; date: string; orders: number }[], extra: number, recipes: KitchenRecipe[], products: KitchenProduct[]): string | null {
  const parts: string[] = [];
  for (const { item, date, orders } of list) {
    const r = recipes.find((x) => x.weekday === item.weekday && x.position === item.recipe_position);
    if (!r) continue;
    const n = prepPortions(orders, extra);
    parts.push(
      `⏰ <b>Hôm nay chuẩn bị trước ${item.lead_days} ngày: ${esc(item.text_vi)} cho ${WD_VI[wdOf(date)]} ${ddmm(date)} — ${n} suất</b> (Сегодня поставить за ${item.lead_days} дня: ${esc(item.text_ru)} на ${head(date, n, orders, extra)})`,
      '',
      ...dishLines(r, n, products),
    );
  }
  return parts.length ? parts.join('\n') : null;
}
