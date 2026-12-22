// Проверка чистых функций склада: node --experimental-strip-types tools/stock-check/check.mts
import { balances, canDelete, fmtStock, parseQty } from '../../src/lib/admin/stock.ts';
import { productKey } from '../../supabase/functions/_shared/stock-key.ts';

let bad = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` ≠ ${JSON.stringify(want)}`}`);
};

eq('2,5 kg', parseQty('2,5', 'g'), 2500);
eq('0,35 l', parseQty('0,35', 'ml'), 350);
eq('1.008 kg', parseQty('1.008', 'g'), 1008);
eq('12 шт', parseQty('12', 'pc'), 12);
eq('1,5 шт → нет', parseQty('1,5', 'pc'), null);
eq('0 → нет', parseQty('0', 'g'), null);
eq('-1 → нет', parseQty('-1', 'g'), null);
eq('abc → нет', parseQty('abc', 'g'), null);

eq('850 g', fmtStock(850, 'g'), '850 g');
eq('1008 g', fmtStock(1008, 'g'), '1,0 kg');
eq('1206 g', fmtStock(1206, 'g'), '1,2 kg');
eq('3600 ml', fmtStock(3600, 'ml'), '3,6 l');
eq('-250 g', fmtStock(-250, 'g'), '−250 g');
eq('-1500 g', fmtStock(-1500, 'g'), '−1,5 kg');
eq('0 g', fmtStock(0, 'g'), '0 g');
eq('12 шт', fmtStock(12, 'pc'), '12 шт');
eq('-3 шт', fmtStock(-3, 'pc'), '−3 шт');

const b = balances([
  { product_key: 'a', kind: 'in', qty: 2500 },
  { product_key: 'a', kind: 'out', qty: 300 },
  { product_key: 'b', kind: 'out', qty: 1 },
]);
eq('остаток a', b.get('a'), 2200);
eq('остаток b', b.get('b'), -1);
eq('нет движений', b.get('c') ?? 0, 0);

eq('ключ', productKey('Hộp cơm giấy', new Set()), 'hop_com_giay');
eq('ключ đ', productKey('Đậu phụ', new Set()), 'dau_phu');
eq('ключ занят', productKey('Túi', new Set(['tui'])), 'tui_2');
eq('ключ из RU (перевод не удался)', productKey('Куриное филе', new Set()), 'kurinoe_file');
eq('ключ из пустого', productKey('!!!', new Set()), 'sp');

const now = Date.parse('2026-12-22T10:00:00Z');
eq('6 дней — можно', canDelete('2026-12-16T11:00:00Z', now), true);
eq('8 дней — нельзя', canDelete('2026-12-14T10:00:00Z', now), false);

if (bad) {
  console.log(`\n${bad} FAIL`);
  process.exit(1);
}
console.log('\nвсё ок');
