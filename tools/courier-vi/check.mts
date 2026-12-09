// Сообщения курьера на вьетнамском (courier_lang = vi) и русская версия без изменений; тексты клиенту — на языке клиента.
//   deno run -A tools/courier-vi/check.mts
import { buildRoutePlan, etaKeyboard, hereText, rowKeyboard, etaText, arrivedText } from '../../supabase/functions/_shared/courier-route.ts';
import { clFor, loadCL, parseBtns, parseCL } from '../../supabase/functions/_shared/courier-i18n.ts';
import { DEFAULT_TRIP_SETTINGS as ST, planDay } from '../../supabase/functions/_shared/trips.ts';
import type { ReportDelivery } from '../../supabase/functions/_shared/courier-report.ts';

const K = { lat: 16.067889, lng: 108.2302282 };
const base = { phone: '+84901234567', hotel: null, comment: null, payment_method: 'qr' as const, total: 190000, qty: 1, sub: null, firstDay: true, lang: 'ua' };
const items: ReportDelivery[] = [
  { ...base, order_number: 'NF-1144', telegram: '@zolkins', address: '14 Lưu Quang Thuận, Ngũ Hành Sơn, Đà Nẵng', lat: 16.0407, lng: 108.2452, qty: 2, cutlery: true, payment_method: 'cash', total: 360000, kitchenNotes: ['2 куриных супа'], dayIds: [1] },
  { ...base, order_number: 'NF-1150', telegram: '@aimer133', courierNote: 'Код 0301#. Фото отправляй @kim_yanita', courierNoteVi: 'Mã 0301#. Chụp ảnh gửi cho @kim_yanita', address: '24 Mạc Đĩnh Chi, Hải Châu', lat: 16.0655, lng: 108.2154, qty: 1, dayIds: [2], lang: 'ru' },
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
ok(stop1.title.includes('🟡 <b>Dụng cụ ăn: 2</b>'), 'приборы: 🟡, N = порции дня (порций 2 → 2)');
ok(!vi.trips[0].stops.find((s) => s.title.includes('NF-1150'))!.title.includes('🟡'), 'без приборов — строки нет');
const two = buildRoutePlan('2026-12-02', planDay([{ ...items[0], order_number: 'NF-1 + NF-2', cutlery: true, cutleryCount: 2 }], { lat: (d) => d.lat, lng: (d) => d.lng, address: (d) => d.address, qty: (d) => d.qty }, K, 1, ST), 1, 'vi');
ok(two.trips[0].stops[0].title.includes('Dụng cụ ăn: 2'), 'объединённая точка: N = cutleryCount (сумма порций заказов с приборами)');
ok(!/[А-Яа-яЁё]/.test(stop1.title.replace('2 куриных супа', '')), 'в точке нет русского (кроме текста заметки кухни)');
ok(!/[А-Яа-яЁё]/.test(vi.header + vi.trips[0].text + vi.taxi[0].title), 'шапка/рейс/такси без русского');
const vi1150 = vi.trips[0].stops.find((s) => s.title.includes('NF-1150'))!.title;
const ru1150 = ru.trips[0].stops.find((s) => s.title.includes('NF-1150'))!.title;
ok(vi1150.includes('📌 Mã 0301#. Chụp ảnh gửi cho @kim_yanita'), 'VI: постоянная заметка курьеру — «📌» с переводом');
ok(ru1150.includes('📌 Код 0301#. Фото отправляй @kim_yanita'), 'RU: постоянная заметка курьеру — «📌» оригиналом');
ok(!vi.trips[0].stops.find((s) => s.title.includes('NF-1144'))!.title.includes('📌'), 'у клиента без заметки строки «📌» нет');
const flat = (k: any) => k.inline_keyboard.flat().map((b: any) => b.text);
ok(flat(kb).join('|') === '✅ Đã giao|📍 Đã đến nơi|📝 Ghi chú', 'по умолчанию клиенту одна кнопка «Đã đến nơi»');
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
ok(ruStop.title.includes('🍽 2 порции · 🍴 Приборы: 2') && ruStop.title.includes('💵 Взять наличными: <b>360 000 ₫</b>') && ruStop.title.startsWith('<b>'), 'RU: прежний вид точки');
ok(ruStop.body === stop1.body, 'подпись точки не зависит от языка (смена языка не «меняет» точку)');
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'ru')).join('|') === '✅ Доставлено|📍 Курьер на месте|📝 Комментарий', 'RU: то же — одна кнопка «Курьер на месте»');
ok(ru.header.startsWith('🚚 <b>Маршрут на Ср 02.12</b>'), 'RU: прежняя шапка');
// переключатель
const cfg = parseCL({ courier_lang: 'vi', courier_lang_from: '2026-12-02' });
ok(clFor(cfg, '2026-12-01') === 'ru' && clFor(cfg, '2026-12-02') === 'vi' && clFor(parseCL({ courier_lang: 'ru' }), '2026-12-05') === 'ru' && clFor(parseCL({}), '2026-12-05') === 'ru', 'язык по настройке и дате');
// текст «Курьер на месте» на языке заказа; кнопка — ссылка в чат клиента
const hereUrl = (lang: string) => decodeURIComponent(new URL(rowKeyboard({ id: 1, nick: 'x_client', lang, marked_at: null }, 'url', 'vi').inline_keyboard[0][1].url!).searchParams.get('text')!);
for (const l of ['ru', 'ua', 'en', 'vi']) ok(hereUrl(l) === '🛵 I am here 🇻🇳', `«на месте»: одинаковый текст для ${l}`);
// галочки: включить все три / выключить все
const fake = (m: Record<string, string>) => ({ from: () => ({ select: () => ({ in: async () => ({ data: Object.entries(m).map(([key, value]) => ({ key, value })) }) }) }) });
await loadCL(fake({ courier_btn_here: '1', courier_btn_arrived: '1', courier_btn_eta: '1' }));
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'vi')).join('|') === '✅ Đã giao|📍 Đã đến nơi|💬 Đơn hàng đã đến|⏱ Sẽ đến sau … phút|📝 Ghi chú', 'все три кнопки включены');
await loadCL(fake({ courier_btn_here: '1', courier_btn_photo: '1' }));
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'vi')).join('|') === '✅ Đã giao|📍 Đã đến nơi|📷 Gửi ảnh|📝 Ghi chú', 'фото: VI');
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'ru')).join('|') === '✅ Доставлено|📍 Курьер на месте|📷 Фото|📝 Комментарий', 'фото: RU');
const photoUrl = rowKeyboard({ id: 5, nick: 'zolkins', lang: 'en', marked_at: null }, 'url', 'vi').inline_keyboard[1][0].url!;
ok(decodeURIComponent(new URL(photoUrl).searchParams.get('text')!) === 'Cảm ơn 🇻🇳', 'подпись фото «Cảm ơn 🇻🇳»');
await loadCL(fake({ courier_btn_here: '0', courier_btn_arrived: '0', courier_btn_eta: '0' }));
ok(flat(rowKeyboard({ id: 5, nick: 'zolkins', lang: 'ua', marked_at: null }, 'url', 'vi')).join('|') === '✅ Đã giao|📝 Ghi chú', 'все три выключены');
await loadCL(fake({}));
ok(JSON.stringify(parseBtns({})) === '{"here":true,"arrived":false,"eta":false,"photo":false}', 'по умолчанию: только «на месте»');
ok(flat(rowKeyboard({ id: 5, nick: null, lang: 'ua', marked_at: null }, 'url', 'vi')).join('|') === '✅ Đã giao|📝 Ghi chú', 'нет ника — клиентских кнопок нет');
console.log(bad ? `❌ провалено: ${bad}` : '✅ все проверки языка курьера пройдены');
if (bad) Deno.exit(1);
