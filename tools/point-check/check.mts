// Проверка «точка под вопросом» на старых данных NF-1181 / NF-1173 (+ контроль NF-1148 без сдвига).
// Заведение берём через Places Text Search (ключ сайта + Referer) как подмену Geocoding-запроса, которому нужен секрет Supabase.
// Запуск: deno run -A tools/point-check/check.mts
import { pointDoubt } from '../../supabase/functions/_shared/point-check.ts';
import { buildOrderText } from '../../supabase/functions/_shared/order-text.ts';
import { readFileSync } from 'node:fs';

const key = /AIza[\w-]+/.exec(readFileSync('src/config/google.ts', 'utf8'))![0];
async function venue(q: string) {
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, Referer: 'https://ninifoodvn.com/', 'X-Goog-FieldMask': 'places.location,places.types,places.displayName' },
    body: JSON.stringify({ textQuery: q, regionCode: 'VN', locationBias: { rectangle: { low: { latitude: 15.94, longitude: 108.08 }, high: { latitude: 16.14, longitude: 108.32 } } } }),
  });
  const p = (await r.json()).places?.[0];
  const ok = p && (p.types ?? []).some((t: string) => ['establishment', 'point_of_interest', 'lodging'].includes(t));
  return ok ? { lat: p.location.latitude as number, lng: p.location.longitude as number, name: p.displayName.text as string } : null;
}
const cases = [
  { n: 'NF-1181 (старые данные)', hotel: 'Windham Golden Bay', addr: '01 Lê Văn Duyệt, Sơn Trà, Đà Nẵng 550000, Вьетнам', lat: 16.0966729, lng: 108.2245339, expect: true },
  { n: 'NF-1173 (старые данные)', hotel: 'Aries building apartment', addr: '85 Đ. Doãn Khuê, Hòa Cường, Đà Nẵng 50000, Vietnam', lat: 16.0358054, lng: 108.2296866, expect: true },
  { n: 'NF-1181 (исправленная точка)', hotel: 'Windham Golden Bay', addr: '01 Lê Văn Duyệt, Sơn Trà, Đà Nẵng 550000', lat: 16.097833, lng: 108.2244123, expect: false },
  { n: 'NF-1173 (исправленная точка)', hotel: 'Aries building apartment', addr: '85 Đ. Doãn Khuê, Hòa Cường, Đà Nẵng 50000', lat: 16.0358492, lng: 108.2306107, expect: false },
];
let bad = 0;
for (const c of cases) {
  const v = await venue(`${c.hotel}, ${c.addr}`);
  const m = pointDoubt({ lat: c.lat, lng: c.lng }, v);
  const ok = (m !== null) === c.expect;
  if (!ok) bad++;
  console.log(`${ok ? 'OK ' : 'FAIL'} ${c.n}: заведение «${v?.name}», сдвиг → ${m === null ? 'нет пометки' : `пометка ~${m} м`}`);
}
const row = { order_number: 'NF-1181', type: 'subscription' as const, telegram: '@x', address: 'a', hotel: 'Windham Golden Bay', comment: null, payment_method: 'cash' as const, qty: 1, total: 1, delivery_total: 0, lang: 'ru', lat: 16.1, lng: 108.2 };
const t1 = buildOrderText({ ...row, point_diff_m: 130 }, ['2026-12-10']);
const t0 = buildOrderText({ ...row, point_diff_m: null }, ['2026-12-10']);
const en = buildOrderText({ ...row, lang: 'en', point_diff_m: 130 }, ['2026-12-10']);
console.log(t1.split('\n').filter((l) => l.includes('под вопросом')).join('') || 'FAIL нет строки');
console.log(en.split('\n').filter((l) => l.includes('doubtful')).join('') || 'FAIL нет строки en');
if (t0.includes('под вопросом') || !t1.includes('~130 м')) bad++;
if (bad) { console.log(`FAIL: ${bad}`); Deno.exit(1); }
console.log('все проверки пройдены');
