// Уведомления о правках заказа из админки (Orders) и «Изменение после итога» (Ops) — только тексты, без БД и Telegram:
//   node --experimental-strip-types tools/order-edits-check/check.mts
import { contactText, courierNoteText, detailsText, pointText } from '../../supabase/functions/_shared/edit-notice.ts';
import { afterKitchenFinal, kitchenAfterFinalText, parseExtra } from '../../supabase/functions/_shared/kitchen-change.ts';

let fails = 0;
const ok = (c: boolean, msg: string) => { if (!c) { fails++; console.log('  ❌', msg); } else console.log('  ✅', msg); };
const show = (t: string | null) => console.log((t ?? '(null)').split('\n').map((l) => '     │ ' + l).join('\n'));

for (const lang of ['ru', 'ua', 'en', null]) {
  console.log(`\n━━ ${lang ?? 'нет языка'} ━━`);
  const d = detailsText('NF-1200', lang, { hotel_from: 'Sun', hotel_to: 'Moon <b>', comment_from: null, comment_to: 'этаж 3' });
  show(d);
  ok(!!d && d.includes('&lt;b&gt;') && d.includes('—') && !d.includes('Адрес'), `${lang}: данные доставки — экранировано, пустое «—»`);
  ok(detailsText('NF-1', lang, { hotel_from: 'A', hotel_to: ' A ', comment_from: '', comment_to: null }) === null, `${lang}: ничего не поменялось → null`);
  const p = pointText('NF-1200', lang, 16.0544, 108.2478);
  show(p);
  ok(p.includes('query=16.0544,108.2478') && p.includes('<a href='), `${lang}: точка — ссылка на карту`);
  const c = contactText('NF-1200', lang, { telegram_from: '@old', telegram_to: '@New_Nick', phone_from: '+84901234567', phone_to: '+84907654321' });
  show(c);
  ok(!!c && c.includes('@old → @New_Nick') && c.includes('+84 90 123 45 67') && c.includes('+84 90 765 43 21'), `${lang}: контакты — ник и телефон`);
  ok(contactText('NF-1', lang, { telegram_from: '@a', telegram_to: '@a', phone_from: '+84901234567', phone_to: '+84901234567' }) === null, `${lang}: контакты без изменений → null`);
  const only = contactText('NF-1', lang, { telegram_from: '@a', telegram_to: '@a', phone_from: null, phone_to: '+84901234567' });
  ok(!!only && !only.includes('@a') && only.includes('— →'), `${lang}: только телефон (был пуст)`);
  const n = courierNoteText('NF-1200', lang, '2026-12-10', 'Позвонить & ждать');
  show(n);
  ok(n.includes('&amp;') && /10\.12/.test(n), `${lang}: комментарий курьеру — дата и экранирование`);
  show(courierNoteText('NF-1200', lang, '2026-12-10', null));
}

console.log('\n━━ Ops: изменение после итога ━━');
const k = kitchenAfterFinalText('2026-12-09', ['✏️ NF-1200 · @nick: 2 → 3 порц.'], 21, 2);
show(k);
ok(k.includes('Изменение после итога') && k.includes('21 + 2 = 23') && k.includes('Ср 09.12'), 'итог на сегодня');
const at = (h: number) => new Date(Date.UTC(2026, 11, 9, h - 7, 5)); // ЧЧ:05 по Данангу 09.12
const atm = (h: number, m: number) => new Date(Date.UTC(2026, 11, 9, h - 7, m));
ok(!afterKitchenFinal('2026-12-09', at(6)), '06:05 — итога ещё не было (не шлём)');
ok(!afterKitchenFinal('2026-12-09', atm(7, 29)), '07:29 — итога ещё не было (не шлём)');
ok(afterKitchenFinal('2026-12-09', atm(7, 30)), '07:30 — после итога (шлём)');
ok(afterKitchenFinal('2026-12-09', at(8)), '08:05 — после итога (шлём)');
ok(afterKitchenFinal('2026-12-09', at(18)), '18:05 — после итога (шлём)');
ok(!afterKitchenFinal('2026-12-10', at(12)), 'завтра — не шлём (войдёт в итог)');
ok(parseExtra('3') === 3 && parseExtra('') === 2 && parseExtra('x') === 2 && parseExtra(null) === 2 && parseExtra('51') === 2, 'доп. порции как в daily-report');

console.log(fails ? `\n❌ ошибок: ${fails}` : '\n✅ всё сходится');
process.exit(fails ? 1 : 0);
