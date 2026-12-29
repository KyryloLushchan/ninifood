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
// вторая дата той же партией: Пн — капуста на Ср + на пятничный винегрет
const cab: PrepItem = { ...items[3], extra_weekday: 5, extra_product: 'bap_cai_muoi', extra_yield: 120, extra_skip: ['hanh_tay', 'dau'] };
const its2 = [cab, items[4]];
const mon = aheadToday('2027-01-04', its2, none, null);
ok(mon.length === 1 && mon[0].date === '2027-01-06' && mon[0].extra === '2027-01-08', 'Пн → Ср + Пт');
const wedClosed = aheadToday('2027-01-04', its2, new Set(['2027-01-06']), null);
ok(wedClosed.length === 1 && wedClosed[0].date === null && wedClosed[0].extra === '2027-01-08', 'Ср закрыта — только Пт');
ok(aheadToday('2027-01-04', its2, new Set(['2027-01-08']), null)[0].extra === null, 'Пт закрыта — только Ср');
ok(aheadToday('2027-01-04', its2, new Set(['2027-01-06', '2027-01-08']), null).length === 0, 'обе закрыты — ничего');
ok(aheadToday('2027-01-04', its2, new Set(['2027-01-04']), null).length === 0, 'Пн закрыт — ничего (переноса нет)');
ok(aheadToday('2027-01-04', its2, none, '2027-01-07')[0].extra === null, 'Пт после последнего дня — без Пт');
const r2 = [
  { weekday: 3, position: 3, name_vi: 'Bắp cải muối chua', name_ru: 'Квашеная капуста', items: [{ p: 'bap_cai', q: 110 }, { p: 'ca_rot', q: 10 }, { p: 'hanh_tay', q: 5 }, { p: 'dau', q: 5 }, { p: 'duong', q: 1 }, { p: 'muoi', q: 3 }] },
  { weekday: 5, position: 3, name_vi: 'Salad Vinegret', name_ru: 'Винегрет', items: [{ p: 'cu_den', q: 45 }, { p: 'bap_cai_muoi', q: 35 }, { p: 'dau', q: 5 }] },
];
const pr2 = [
  ...products,
  { key: 'ca_rot', name_vi: 'Cà rốt', name_ru: 'Морковь', unit: 'g' as const, spice: false },
  { key: 'hanh_tay', name_vi: 'Hành tây', name_ru: 'Лук', unit: 'g' as const, spice: false },
  { key: 'dau', name_vi: 'Dầu', name_ru: 'Масло', unit: 'ml' as const, spice: false },
  { key: 'muoi', name_vi: 'Muối', name_ru: 'Соль', unit: 'g' as const, spice: true },
];
const m = buildAheadMessage([{ ...mon[0], orders: 9, extraOrders: 9 }], 3, r2, pr2)!;
console.log(m.split('\n').map((l) => '    ' + l).join('\n'));
// Ср 15 порций: капуста 1650; Пт 15 × 35 = 525 g готовой = 4,375 порции техкарты: капуста 481,25 → всего 2131,25
ok(m.includes('Thứ Tư 06.01 — 15 suất + Thứ Sáu 08.01 cho Salad Vinegret — 15 suất'), 'шапка: обе даты и порции');
ok(m.includes('Bắp cải trắng (Капуста) — 2,1 kg (Ср 1650 g · Пт 482 g)'), 'капуста: всего и разбивка');
ok(m.includes('Hành tây (Лук) — 75 g (Ср 75 g)') && m.includes('Dầu (Масло) — 75 ml (Ср 75 ml)'), 'лук и масло — только среда');
ok(m.includes('Muối (Соль) — 59 g (Ср 45 g · Пт 14 g)') && m.includes('Gia vị') === false, 'соль ≥ 10 g — обычной строкой');
const onlyFri = buildAheadMessage([{ ...wedClosed[0], orders: 0, extraOrders: 9 }], 3, r2, pr2)!;
ok(onlyFri.includes('— Thứ Sáu 08.01 cho Salad Vinegret — 15 suất</b>') && onlyFri.includes('Bắp cải trắng (Капуста) — 482 g (Пт 482 g)') && !onlyFri.includes('Hành tây'), 'Ср закрыта — только пятничная часть, без лука и масла');
const noVin = buildAheadMessage([{ ...mon[0], orders: 1, extraOrders: 9 }], 3, [r2[0]], pr2)!;
ok(noVin.includes('Hôm nay chuẩn bị trước 2 ngày: Bắp cải muối chua cho Thứ Tư 06.01 — 5 suất'), 'на Пт нет блюда с капустой — как раньше, только Ср');
console.log(fails ? `\n❌ ПРОВАЛОВ: ${fails}` : '\n✅ все проверки заготовок пройдены');
if (fails) process.exit(1);
