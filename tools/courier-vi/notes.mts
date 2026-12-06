// Проверка сопоставления постоянного комментария клиента с точкой заказа (радиус 50 м; ник ИЛИ телефон).
import { distM, matchNote, normNick, normPhone, type ClientNote } from '../../supabase/functions/_shared/courier-notes.ts';
let bad = 0;
const ok = (c: boolean, m: string) => { console.log(`  ${c ? '✅' : '❌'} ${m}`); if (!c) bad++; };
const n = (id: number, nick: string | null, phone: string | null, lat: number, lng: number): ClientNote => ({ id, nick, phone, lat, lng, note: 'x', note_vi: null, photo_url: null });
const base = { lat: 16.0451809, lng: 108.2454086 };
const all = [n(1, 'razleytsev', '84396662880', base.lat, base.lng), n(2, 'other_nick', null, base.lat, base.lng)];
ok(Math.abs(distM(base, { lat: base.lat + 0.00045, lng: base.lng }) - 50) < 1, '0,00045° широты ≈ 50 м');
ok(matchNote(all, { nick: 'razleytsev', phone: null, ...base })?.id === 1, 'тот же клиент, та же точка');
ok(matchNote(all, { nick: 'razleytsev', phone: null, lat: base.lat + 0.0004, lng: base.lng })?.id === 1, 'сдвиг ~44 м — показываем');
ok(matchNote(all, { nick: 'razleytsev', phone: null, lat: base.lat + 0.0006, lng: base.lng }) === null, 'сдвиг ~67 м — не показываем');
ok(matchNote(all, { nick: null, phone: '84396662880', ...base })?.id === 1, 'совпадение по телефону без ника');
ok(matchNote(all, { nick: 'someone_else', phone: '1234567', ...base }) === null, 'другой клиент — нет');
ok(matchNote(all, { nick: 'razleytsev', phone: null, lat: null, lng: null }) === null, 'нет координат — нет');
ok(normNick('@Razleytsev') === 'razleytsev' && normNick('+84 90') === null, 'нормализация ника');
ok(normPhone('+84 39 666 28 80') === '84396662880', 'нормализация телефона');
console.log(bad ? `❌ провалено: ${bad}` : '✅ все проверки комментариев пройдены');
if (bad) Deno.exit(1);
