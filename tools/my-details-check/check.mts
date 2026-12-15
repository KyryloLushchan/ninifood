// Проверка «моих данных» на устройстве (src/lib/my-details.ts) без браузера: node --experimental-strip-types tools/my-details-check/check.mts
import { MY_DETAILS_TTL, parseMyDetails, serializeMyDetails, type MyDetails } from '../../src/lib/my-details.ts';

let fail = 0;
const ok = (c: unknown, m: string) => { if (!c) { fail++; console.error('✗', m); } else console.log('✓', m); };

const now = Date.UTC(2026, 11, 15);
const d: MyDetails = { telegram: '@nick_1', phone: '901234567', address: 'Hotel X, 1 Street', hotel: 'Hotel X', comment: 'без лука', place: { placeId: 'p1', text: 'Hotel X, 1 Street', lat: 16.06, lng: 108.24 }, cutlery: true };
const raw = serializeMyDetails(d, now);

ok(JSON.stringify(parseMyDetails(raw, now)) === JSON.stringify(d), 'сохранённое читается как есть');
ok(parseMyDetails(raw, now + MY_DETAILS_TTL - 1000) !== null, 'живёт почти 180 дней');
ok(parseMyDetails(raw, now + MY_DETAILS_TTL + 1000) === null, 'через 180 дней — нет');
ok(parseMyDetails('{bad', now) === null, 'мусор — null');
ok(parseMyDetails(null, now) === null, 'нет записи — null');
ok(parseMyDetails(JSON.stringify({ v: 2, at: now, d }), now) === null, 'другая версия — null');
ok(parseMyDetails(serializeMyDetails({ ...d, place: { ...d.place!, text: 'другой адрес' } }, now), now)?.place === null, 'точка с другим текстом адреса отбрасывается');
ok(parseMyDetails(serializeMyDetails({ ...d, phone: '12345' }, now), now)?.phone === '', 'телефон не из 9 цифр отбрасывается');
ok(parseMyDetails(serializeMyDetails({ telegram: '', phone: '', address: '', hotel: '', comment: '', place: null, cutlery: false }, now), now) === null, 'пустая запись — null');

if (fail) { console.error(`ошибок: ${fail}`); process.exit(1); }
console.log('всё OK');
