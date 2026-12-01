// Сообщения курьера на вьетнамском (courier_lang = vi) и русская версия без изменений; тексты клиенту — на языке клиента.
//   deno run -A tools/courier-vi/check.mts
import { buildRoutePlan, etaKeyboard, rowKeyboard, etaText, arrivedText } from '../../supabase/functions/_shared/courier-route.ts';
import { clFor, parseCL } from '../../supabase/functions/_shared/courier-i18n.ts';
import { DEFAULT_TRIP_SETTINGS as ST, planDay } from '../../supabase/functions/_shared/trips.ts';
import type { ReportDelivery } from '../../supabase/functions/_shared/courier-report.ts';

const K = { lat: 16.067889, lng: 108.2302282 };
const base = { phone: '+84901234567', hotel: null, comment: null, payment_method: 'qr' as const, total: 190000, qty: 1, sub: null, firstDay: true, lang: 'ua' };
const items: ReportDelivery[] = [
  { ...base, order_number: 'NF-1144', telegram: '@zolkins', address: '14 Lưu Quang Thuận, Ngũ Hành Sơn, Đà Nẵng', lat: 16.0407, lng: 108.2452, qty: 2, cutlery: true, payment_method: 'cash', total: 360000, kitchenNotes: ['2 куриных супа'], dayIds: [1] },
  { ...base, order_number: 'NF-1150', telegram: '@aimer133', address: '24 Mạc Đĩnh Chi, Hải Châu', lat: 16.0655, lng: 108.2154, qty: 1, dayIds: [2], lang: 'ru' },
  { ...base, order_number: 'NF-1160', telegram: '@taxi_client', address: 'FPT Plaza 2, FPT City', lat: 15.9827, lng: 108.2600, qty: 1, dayIds: [3], taxi: true, payment_method: 'cash', total: 190000, lang: 'en' },
];
const plan = planDay(items, { lat: (d) => d.lat, lng: (d) => d.lng, address: (d) => d.address, qty: (d) => d.qty, taxi: (d) => d.taxi === true }, K, 1, ST);
const vi = buildRoutePlan('2026-12-02', plan, 1, 'vi');
const ru = buildRoutePlan('2026-12-02', plan, 1, 'ru');
const strip = (t: string) => t.replace(/<a href="[^"]*">/g, '<a>');
let bad = 0;
const ok = (c: boolean, m: string) => { console.log(`  ${c ? '✅' : '❌'} ${m}`); if (!c) bad++; };

console.log('--- VI: шапка и рейс\n' + strip(vi.header) + '\n' + strip(vi.trips[0].text));
console.log('--- VI: точка 1 (наличные + приборы + заметка)\n' + strip(vi.trips[0].stops.find((s) => s.title.includes('NF-1144'))!.title));
console.log('--- VI: точка (оплачено)\n' + strip(vi.trips[0].stops.find((s) => s.title.includes('NF-1150'))!.title));
console.log('--- VI: такси\n' + strip(vi.taxi[0].title));
console.log('--- VI: клавиатура');
const kb = rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'vi');
console.log(kb.inline_keyboard.map((r: any[]) => r.map((b) => b.text).join(' | ')).join('\n'));
const stop1 = vi.trips[0].stops.find((s) => s.title.includes('NF-1144'))!;
ok(stop1.title.startsWith('<b>Số suất: 2</b>\n<b>'), 'порции — первой строкой и жирным');
ok(stop1.title.includes('🛑 <b>Thu tiền mặt: 360 000 ₫</b>'), 'наличные: 🛑 + сумма');
ok(stop1.title.includes('🟡 <b>Dụng cụ ăn: 1</b>'), 'приборы: 🟡, N из заказа (1 заказ с приборами, порций 2)');
ok(!vi.trips[0].stops.find((s) => s.title.includes('NF-1150'))!.title.includes('🟡'), 'без приборов — строки нет');
const two = buildRoutePlan('2026-12-02', planDay([{ ...items[0], order_number: 'NF-1 + NF-2', cutlery: true, cutleryCount: 2 }], { lat: (d) => d.lat, lng: (d) => d.lng, address: (d) => d.address, qty: (d) => d.qty }, K, 1, ST), 1, 'vi');
ok(two.trips[0].stops[0].title.includes('Dụng cụ ăn: 2'), 'объединённая точка: N = число заказов с приборами');
ok(!/[А-Яа-яЁё]/.test(stop1.title.replace('2 куриных супа', '')), 'в точке нет русского (кроме текста заметки кухни)');
ok(!/[А-Яа-яЁё]/.test(vi.header + vi.trips[0].text + vi.taxi[0].title), 'шапка/рейс/такси без русского');
const flat = (k: any) => k.inline_keyboard.flat().map((b: any) => b.text);
ok(flat(kb).join('|') === '✅ Đã giao|💬 Đơn hàng đã đến|⏱ Sẽ đến sau … phút|📝 Ghi chú', 'кнопки на вьетнамском');
ok(!/[А-Яа-яЁё]/.test(flat(etaKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'vi')).join('')), 'выбор минут на вьетнамском');
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: '2026-12-02' }, 'url', 'vi')).join('|') === '↩️ Hủy|📝 Ghi chú', 'после «Đã giao»: Hủy / Ghi chú');
// клиентские тексты — на языке клиента, число минут перед словом
const url = (k: any, i: number) => decodeURIComponent(new URL(k.inline_keyboard.flat().filter((b: any) => b.url)[i].url).searchParams.get('text')!);
const eta = (lang: string) => etaKeyboard({ id: 1, nick: 'x_client', lang, marked_at: null }, 'url', 'vi');
ok(url(eta('ua'), 1) === "Добрий день! 👋 Кур'єр NiniFood буде у вас через 10 хв 🛵💨", 'UA: «через 10 хв»');
ok(url(eta('ru'), 1) === 'Добрый день! 👋 Курьер NiniFood будет у вас через 10 мин 🛵💨', 'RU: «через 10 мин»');
ok(url(eta('en'), 1) === 'Good afternoon! 👋 Your NiniFood courier will be there in 10 min 🛵💨', 'EN: «in 10 min»');
ok(arrivedText('ua').startsWith('Добрий день!') && arrivedText('vi').startsWith('Good afternoon'), 'клиентский «заказ прибыл» без изменений (vi-клиент → EN)');
ok(etaText('ua', 45).includes('через 45 хв'), 'etaText(…, 45)');
// RU-режим: без изменений
const ruStop = ru.trips[0].stops.find((s) => s.title.includes('NF-1144'))!;
ok(ruStop.title.includes('🍽 2 порции · 🍴 приборы: да') && ruStop.title.includes('💵 Взять наличными: <b>360 000 ₫</b>') && ruStop.title.startsWith('<b>'), 'RU: прежний вид точки');
ok(ruStop.body === stop1.body, 'подпись точки не зависит от языка (смена языка не «меняет» точку)');
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'ru')).join('|') === '✅ Доставлено|💬 Заказ прибыл|⏱ Через сколько буду|📝 Комментарий', 'RU: прежние кнопки');
ok(ru.header.startsWith('🚚 <b>Маршрут на Ср 02.12</b>'), 'RU: прежняя шапка');
// переключатель
const cfg = parseCL({ courier_lang: 'vi', courier_lang_from: '2026-12-02' });
ok(clFor(cfg, '2026-12-01') === 'ru' && clFor(cfg, '2026-12-02') === 'vi' && clFor(parseCL({ courier_lang: 'ru' }), '2026-12-05') === 'ru' && clFor(parseCL({}), '2026-12-05') === 'ru', 'язык по настройке и дате');
console.log(bad ? `❌ провалено: ${bad}` : '✅ все проверки языка курьера пройдены');
if (bad) Deno.exit(1);
