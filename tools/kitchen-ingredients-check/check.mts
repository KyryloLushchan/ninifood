// Проверка сообщения повару (продукты на день) без БД и Telegram: node --experimental-strip-types tools/kitchen-ingredients-check/check.mts
import { buildIngredientsMessage, cabbageReminder, fmtAmount, type KitchenProduct, type KitchenRecipe } from '../../supabase/functions/_shared/kitchen-ingredients.ts';

let fails = 0;
const ok = (c: boolean, msg: string) => { if (!c) { fails++; console.log('  ❌', msg); } else console.log('  ✅', msg); };
const strip = (t: string) => t.replace(/<[^>]+>/g, '');

ok(fmtAmount(5400, 'ml') === '5,4 l' && fmtAmount(540, 'ml') === '540 ml' && fmtAmount(3600, 'ml') === '3,6 l', 'мл / литры');
ok(fmtAmount(1440, 'g') === '1,4 kg' && fmtAmount(4950, 'g') === '5,0 kg' && fmtAmount(999.2, 'g') === '1,0 kg', 'кг: обычное округление до 0,1');
ok(fmtAmount(1008, 'g') === '1,0 kg' && fmtAmount(1206, 'g') === '1,2 kg' && fmtAmount(1250, 'g') === '1,3 kg' && fmtAmount(2880, 'g') === '2,9 kg', '1,008 → 1,0; 1,206 → 1,2; 1,25 → 1,3');
ok(fmtAmount(999, 'g') === '999 g' && fmtAmount(39.6, 'g') === '40 g', 'меньше 1 kg — граммы вверх');
ok(fmtAmount(0.2 * 15, 'g') === '3 g' && fmtAmount(3.6, 'g') === '4 g', 'граммы вверх, без ошибок дробей');
ok(fmtAmount(9.5, 'pc') === '10 quả' && fmtAmount(3, 'pc') === '3 quả', 'яйца вверх до целых');

const products: KitchenProduct[] = [
  { key: 'khoai_tay', name_vi: 'Khoai tây', name_ru: 'Картофель', unit: 'g', spice: false },
  { key: 'trung', name_vi: 'Trứng', name_ru: 'Яйцо', unit: 'pc', spice: false },
  { key: 'muoi', name_vi: 'Muối', name_ru: 'Соль', unit: 'g', spice: true },
  { key: 'nguyet_que', name_vi: 'Lá nguyệt quế', name_ru: 'Лавровый лист', unit: 'g', spice: true },
  { key: 'tieu_den', name_vi: 'Tiêu đen', name_ru: 'Перец чёрный', unit: 'g', spice: true },
];
const recipes: KitchenRecipe[] = [
  { weekday: 5, position: 2, name_vi: 'Món B', name_ru: 'Блюдо Б', items: [{ p: 'khoai_tay', q: 200 }, { p: 'tieu_den', q: 0.5 }] },
  { weekday: 5, position: 1, name_vi: 'Món A', name_ru: 'Блюдо А', items: [{ p: 'khoai_tay', q: 50 }, { p: 'trung', q: 0.5 }, { p: 'muoi', q: 3 }, { p: 'nguyet_que', q: 0.2 }, { p: 'tieu_den', q: 0.1 }] },
];
const t = strip(buildIngredientsMessage('2026-12-18', 15, 3, recipes, products) ?? '');
const L = t.split('\n');
ok(L[0] === '🍲 Thứ Sáu 18.12 — 18 suất (Пт — 18 порций: 15 + 3)', `шапка: ${L[0]}`);
ok(L.indexOf('Món A (Блюдо А):') < L.indexOf('Món B (Блюдо Б):') && L.indexOf('Món A (Блюдо А):') > 0, 'блюда по порядку, каждое отдельно');
ok(L.includes('Khoai tây (Картофель) — 900 g') && L.includes('Khoai tây (Картофель) — 3,6 kg'), 'продукты не суммируются между блюдами');
ok(L.includes('Trứng (Яйцо) — 9 quả') && L.includes('Muối (Соль) — 54 g'), 'яйца и соль ≥ 10 g — обычной строкой');
ok(L.includes('Gia vị (Специи): Lá nguyệt quế (Лавровый лист) 4 g · Tiêu đen (Перец чёрный) 2 g') && L.includes('Gia vị (Специи): Tiêu đen (Перец чёрный) 9 g'), 'специи < 10 g — одной строкой в своём блюде');
ok(buildIngredientsMessage('2026-12-19', 15, 3, recipes, products) === null, 'нет техкарт на день — сообщения нет');
ok(cabbageReminder('2026-12-19', new Set(), null)?.includes('Thứ Tư 23.12') === true, 'суббота → напоминание про капусту на среду 23.12');
ok(cabbageReminder('2026-12-18', new Set(), null) === null, 'не суббота — без напоминания');
ok(cabbageReminder('2026-12-26', new Set(['2026-12-30']), null) === null && cabbageReminder('2026-12-26', new Set(), '2026-12-29') === null, 'среда закрыта или после последнего дня — без напоминания');
const withRem = strip(buildIngredientsMessage('2026-12-18', 15, 3, recipes, products, 'REM') ?? '');
ok(withRem.endsWith('\n\nREM'), 'напоминание в конце сообщения');
console.log(fails ? `\n❌ ПРОВАЛОВ: ${fails}` : '\n✅ все проверки продуктов повару пройдены');
if (fails) process.exit(1);
