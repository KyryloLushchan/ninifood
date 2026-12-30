// Проверка автосписания со склада без БД: node --experimental-strip-types tools/stock-writeoff-check/check.mts
import { packSetting, planWriteoff, plural, type StockProduct } from '../../supabase/functions/_shared/stock-writeoff.ts';
import type { KitchenRecipe } from '../../supabase/functions/_shared/kitchen-ingredients.ts';

let fails = 0;
const ok = (c: boolean, msg: string) => { if (!c) { fails++; console.log('  ❌', msg); } else console.log('  ✅', msg); };

const products: StockProduct[] = [
  { key: 'khoai_tay', name_ru: 'Картофель', unit: 'g' },
  { key: 'trung', name_ru: 'Яйцо', unit: 'pc' },
  { key: 'muoi', name_ru: 'Соль', unit: 'g' },
  { key: 'nuoc_dung_ga', name_ru: 'Бульон куриный', unit: 'ml', stock_hidden: true },
  { key: 'hop', name_ru: 'Боксы', unit: 'pc' },
  { key: 'tui', name_ru: 'Пакеты', unit: 'pc' },
];
const recipes: KitchenRecipe[] = [
  { weekday: 3, position: 1, name_vi: 'Súp', name_ru: 'Суп', items: [{ p: 'khoai_tay', q: 60 }, { p: 'nuoc_dung_ga', q: 300 }, { p: 'muoi', q: 0.3 }] },
  { weekday: 3, position: 2, name_vi: 'Món', name_ru: 'Горячее', items: [{ p: 'khoai_tay', q: 150 }, { p: 'trung', q: 0.5 }, { p: 'xxx', q: 5 }] },
  { weekday: 4, position: 1, name_vi: 'Khác', name_ru: 'Другой день', items: [{ p: 'khoai_tay', q: 999 }] },
];
const by = (rows: { product_key: string; qty: number }[]) => Object.fromEntries(rows.map((r) => [r.product_key, r.qty]));

// Ср 30.12: 8 порций из заказов + 3 доп. = 11
const w = planWriteoff('2026-12-30', 8, 3, recipes, products, { boxes: 4, bags: 1 });
const q = by(w.rows);
ok(q.khoai_tay === 11 * 210, 'картофель суммируется по блюдам дня: 11 × (60 + 150)');
ok(q.trung === 6, 'яйца 11 × 0,5 = 5,5 → вверх 6');
ok(q.muoi === 4, 'соль 11 × 0,3 = 3,3 → 4 g');
ok(!('nuoc_dung_ga' in q) && w.skipped.some((s) => s.key === 'nuoc_dung_ga') && w.skipped.some((s) => s.key === 'xxx'), 'скрытый бульон и неизвестный ключ пропущены и перечислены');
ok(q.hop === 32 && q.tui === 8, 'упаковка только на заказанные: боксы 8 × 4, пакеты 8 × 1');
ok(w.rows.every((r) => r.kind === 'out' && r.reason === 'other' && r.date === '2026-12-30'), 'списание, причина «другое», дата дня');
const kp = w.rows.find((r) => r.product_key === 'khoai_tay')!;
const box = w.rows.find((r) => r.product_key === 'hop')!;
ok(kp.comment === 'Авто: техкарта Ср 30.12 — 11 порций' && box.comment === 'Авто: упаковка Ср 30.12 — 8 обедов', 'комментарии');
ok(kp.auto_key === 'recipe:2026-12-30:khoai_tay' && box.auto_key === 'pack:2026-12-30:hop', 'ключи повтора');
ok(new Set(w.rows.map((r) => r.auto_key)).size === w.rows.length, 'одна запись на продукт');

// Нет заказов: ничего (ни продуктов на доп. порции, ни упаковки)
ok(planWriteoff('2026-12-30', 0, 3, recipes, products, { boxes: 4, bags: 1 }).rows.length === 0, 'нет заказов: ничего не списывается');
// Воскресенье — ничего
ok(planWriteoff('2027-01-03', 5, 3, [...recipes, { weekday: 0, position: 1, name_vi: '', name_ru: '', items: [{ p: 'khoai_tay', q: 1 }] }], products, { boxes: 4, bags: 1 }).rows.length === 0, 'воскресенье: ничего');
// Склонение
const c1 = planWriteoff('2027-01-04', 1, 3, [{ ...recipes[0], weekday: 1 }], products, { boxes: 4, bags: 1 }).rows;
ok(c1.some((r) => r.comment === 'Авто: техкарта Пн 04.01 — 4 порции') && c1.some((r) => r.comment === 'Авто: упаковка Пн 04.01 — 1 обед'), '4 порции / 1 обед');
const c2 = planWriteoff('2027-01-04', 2, 0, [{ ...recipes[0], weekday: 1 }], products, { boxes: 4, bags: 1 }).rows;
ok(c2.some((r) => r.comment === 'Авто: упаковка Пн 04.01 — 2 обеда'), '2 обеда');
const c3 = planWriteoff('2027-01-04', 1, 0, [{ ...recipes[0], weekday: 1 }], products, { boxes: 4, bags: 1 }).rows;
ok(c3.some((r) => r.comment === 'Авто: техкарта Пн 04.01 — 1 порция'), '1 порция');
ok(plural(11, 'обед', 'обеда', 'обедов') === '11 обедов' && plural(21, 'обед', 'обеда', 'обедов') === '21 обед' && plural(14, 'порция', 'порции', 'порций') === '14 порций' && plural(22, 'порция', 'порции', 'порций') === '22 порции', '11 обедов / 21 обед / 14 порций / 22 порции');
// Упаковка 0 в настройке — записи нет; воскресенье/нет техкарт — только упаковка
ok(!('tui' in by(planWriteoff('2026-12-30', 5, 3, recipes, products, { boxes: 4, bags: 0 }).rows)), 'пакетов 0 → записи нет');
const nr = planWriteoff('2027-01-02', 5, 3, recipes, products, { boxes: 4, bags: 1 }).rows;
ok(nr.length === 2 && nr.every((r) => r.auto_key.startsWith('pack:')), 'день без техкарт — только упаковка');
// Нет продукта упаковки в справочнике — не пишем
ok(!planWriteoff('2026-12-30', 5, 3, recipes, products.filter((p) => p.key !== 'tui'), { boxes: 4, bags: 1 }).rows.some((r) => r.product_key === 'tui'), 'нет «Пакетов» в справочнике — пропуск');

ok(packSetting('4', 1) === 4 && packSetting('', 4) === 4 && packSetting('abc', 1) === 1 && packSetting('2.5', 1) === 1 && packSetting('0', 4) === 0 && packSetting('99', 4) === 4, 'настройка: целое 0–20, иначе по умолчанию');

console.log(fails ? `\n❌ ошибок: ${fails}` : '\n✅ автосписание: все проверки пройдены');
if (fails) process.exit(1);
