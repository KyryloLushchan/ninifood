// Заготовки повару (12:00): выбор дня, формула порций, тексты. Без БД и Telegram.
// node --experimental-strip-types tools/kitchen-prep-check/check.mts
import { aheadToday, buildAheadMessage, buildPrepMessage, prepPortions, prepTarget, type PrepItem } from '../../supabase/functions/_shared/kitchen-prep.ts';

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`  ${c ? '✅' : '❌'} ${m}`); if (!c) fails++; };
const items: PrepItem[] = [
  { kind: 'prep', weekday: 1, sort: 1, text_vi: 'Phi sẵn', text_ru: 'Зажарка', recipe_position: null, lead_days: 1 },
  { kind: 'prep', weekday: 2, sort: 2, text_vi: 'B2', text_ru: 'Б2', recipe_position: null, lead_days: 1 },
  { kind: 'prep', weekday: 2, sort: 1, text_vi: 'B1', text_ru: 'Б1', recipe_position: null, lead_days: 1 },
  { kind: 'ahead', weekday: 3, sort: 1, text_vi: 'Bắp cải muối chua', text_ru: 'квашеная капуста', recipe_position: 3, lead_days: 2 },
  { kind: 'ahead', weekday: 6, sort: 2, text_vi: 'Cà rốt trộn kiểu Hàn', text_ru: 'морковь по-корейски', recipe_position: 3, lead_days: 2 },
];
const none = new Set<string>();
const closed = new Set(['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
ok(prepPortions(5, 3) === 10 && prepPortions(0, 3) === 4 && prepPortions(12, 3) === 18, 'N = (заказы + доп.) + 20 %, вверх: 8→10, 3→4, 15→18');
ok(prepTarget('2026-12-28', none, null) === '2026-12-29', 'Пн → Вт');
ok(prepTarget('2026-12-26', none, null) === '2026-12-28', 'Сб → Пн');
ok(prepTarget('2026-12-27', none, null) === null, 'Вс — не шлём');
ok(prepTarget('2026-12-30', closed, null) === null && prepTarget('2027-01-02', closed, null) === null, 'завтра закрыто (30.12→31.12) и сегодня закрыто (02.01) — не шлём');
ok(prepTarget('2026-12-28', none, '2026-12-28') === null, 'после последнего дня доставки — не шлём');
ok(aheadToday('2026-12-28', items, none, null).map((a) => a.date).join() === '2026-12-30', 'Пн → капуста на Ср');
ok(aheadToday('2026-12-24', items, none, null).map((a) => a.date).join() === '2026-12-26', 'Чт → морковь на Сб');
ok(aheadToday('2026-12-29', items, none, null).length === 0, 'Вт — ничего заранее');
ok(aheadToday('2026-12-31', items, closed, null).length === 0 && aheadToday('2026-12-28', items, new Set(['2026-12-30']), null).length === 0, 'целевой день закрыт — не шлём');
const p = buildPrepMessage('2026-12-29', 4, 3, items)!;
ok(p.startsWith('🔪 <b>Chuẩn bị cho Thứ Ba 29.12 — 9 suất</b> (Заготовки на Вт 29.12 — 9 порций: (4 + 3) + 20%)') && p.indexOf('B1') < p.indexOf('B2'), `шапка и порядок: ${p.split('\n')[0]}`);
ok(buildPrepMessage('2026-12-30', 4, 3, items) === null, 'нет заготовок на день — сообщения нет');
const recipes = [{ weekday: 3, position: 3, name_vi: 'x', name_ru: 'x', items: [{ p: 'bap_cai', q: 110 }, { p: 'duong', q: 1 }] }];
const products = [{ key: 'bap_cai', name_vi: 'Bắp cải trắng', name_ru: 'Капуста', unit: 'g' as const, spice: false }, { key: 'duong', name_vi: 'Đường', name_ru: 'Сахар', unit: 'g' as const, spice: true }];
const a = buildAheadMessage([{ item: items[3], date: '2026-12-30', orders: 1 }], 3, recipes, products)!;
console.log(a.split('\n').map((l) => '    ' + l).join('\n'));
ok(a.includes('Thứ Tư 30.12 — 5 suất') && a.includes('Bắp cải trắng (Капуста) — 550 g') && a.includes('Gia vị (Специи): Đường (Сахар) 5 g'), 'за 2 дня: продукты техкарты × N');
ok(buildAheadMessage([{ item: items[4], date: '2026-12-26', orders: 1 }], 3, recipes, products) === null, 'нет техкарты — сообщения нет');
console.log(fails ? `\n❌ ПРОВАЛОВ: ${fails}` : '\n✅ все проверки заготовок пройдены');
if (fails) process.exit(1);
