import { labelRu } from './dates.ts';
import { esc } from './telegram.ts';

/** Порции рейса для кухни: подтверждённые (+ доставленные) и ждущие подтверждения (⏳). */
export interface KitchenTrip {
  portions: number;
  pending: number;
}

/**
 * «🍱 Порции на Пт, 31.10: 18 + 2 = 20» (+ «🍴 Приборов: N», если есть). Сообщение для повара/компаньона (группа NiniFood Ops).
 * trips — порции по рейсам (по курьерам; рейсы строятся и по неподтверждённым заказам, у них «⏳»): «🚚 Рейс 1 — 9 · Рейс 2 — 2 (⏳ 1)»;
 * unplaced — порции доставок без координат (в рейсы не входят).
 * taxi — порции заказов «Такси» (они в итоге уже учтены, но в рейсы не входят).
 * stage — этап: 'prelim' (00:00, «(предварительно)») или 'final' (09:00, «(итог)»; unchanged → строка «Без изменений с 00:00»); без него — как раньше.
 * special — «Особые пометки» (постоянные комментарии клиентов, `_shared/client-notes.ts`): отдельный блок в самом конце.
 * notes — заметки кухне на эту дату (таблица kitchen_notes): по строке «📝 …» в конце; порции и заказы не меняют.
 */
export function buildKitchenMessage(date: string, portions: number, extra: number, cutlery: number, trips?: KitchenTrip[][], unplaced = 0, notes: (string | { html: string })[] = [], taxi = 0, special: string[] = [], stage?: { kind: 'prelim' | 'final'; unchanged?: boolean }): string {
  const label = labelRu(date).replace(' ', ', ');
  // stage: 00:00 — «предварительно» (заказы на сегодня принимаются до 09:00), 09:00 — «итог» (+ «без изменений», если с предварительного ничего не поменялось).
  const mark = stage?.kind === 'prelim' ? ' (предварительно)' : stage?.kind === 'final' ? ' (итог)' : '';
  const lines = [`🍱 <b>Порции на ${label}: ${portions} + ${extra} = ${portions + extra}${mark}</b>`];
  if (stage?.kind === 'final' && stage.unchanged) lines.push('✅ Без изменений с 00:00');
  if (cutlery > 0) lines.push(`🍴 Приборов: ${cutlery}`);
  const fmt = (t: KitchenTrip, i: number) => `Рейс ${i + 1} — ${t.portions}${t.pending > 0 ? ` (⏳ ${t.pending})` : ''}`;
  if (trips && trips.length === 1) lines.push(`🚚 ${trips[0].map(fmt).join(' · ')}`);
  else if (trips && trips.length > 1) trips.forEach((c, ci) => lines.push(`🛵 Курьер ${ci + 1}: ${c.map(fmt).join(' · ')}`));
  if (unplaced > 0) lines.push(`📍 Без точки на карте: ${unplaced}`);
  if (taxi > 0) lines.push(`🚕 Такси: ${taxi}`);
  for (const n of notes) lines.push(typeof n === 'string' ? `📝 ${esc(n)}` : n.html); // {html} — датированная заметка с @ником: «№ точки · NF-… · текст» (client-notes.ts)
  if (special.length) lines.push('', '📝 <b>Особые пометки:</b>', ...special); // special — уже готовые экранированные строки (client-notes.ts)
  return lines.join('\n');
}
