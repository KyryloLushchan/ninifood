// Изменение порций на СЕГОДНЯ после итогового отчёта кухне (09:00 Дананг): короткое сообщение в NiniFood Ops (KITCHEN_CHAT_ID)
// «⚠️ Изменение после итога» + новый итог на сегодня (тот же подсчёт, что в daily-report: new + confirmed + delivered + доп. порции).
// До 09:00 ничего не шлём — изменения войдут в итог сами. Проверка текста: tools/order-edits-check/check.mts
import { labelRu, todayISO, todayOrderable } from './dates.ts';
import { loadDayRows } from './day-plan.ts';
import { tg } from './telegram.ts';

/** Как в daily-report (DEFAULT_EXTRA_PORTIONS): нет настройки / мусор → 2. */
export const DEFAULT_EXTRA = 2;
export const parseExtra = (v: unknown): number => {
  const s = String(v ?? '').trim();
  const n = Number(s);
  return s !== '' && Number.isInteger(n) && n >= 0 && n <= 50 ? n : DEFAULT_EXTRA;
};

/** Итог кухне на эту дату уже отправлен: дата — сегодня и уже 09:00 или позже (Дананг). */
export const afterKitchenFinal = (date: string, now = new Date()) => date === todayISO(now) && !todayOrderable(now);

export function kitchenAfterFinalText(date: string, changes: string[], portions: number, extra: number): string {
  return [`⚠️ <b>Изменение после итога</b> · ${labelRu(date)}`, ...changes, `🍱 <b>Итого на ${labelRu(date)}: ${portions} + ${extra} = ${portions + extra}</b>`].join('\n');
}

/** Сообщение в Ops (db — service role). 'skipped' — итога ещё не было (или дата не сегодня). Ошибка Telegram правку не откатывает. */
export async function notifyKitchenAfterFinal(db: any, date: string, changes: string[], now = new Date()): Promise<'sent' | 'failed' | 'skipped'> {
  if (!afterKitchenFinal(date, now) || !changes.length) return 'skipped';
  const chat = Deno.env.get('KITCHEN_CHAT_ID') ?? '';
  if (!chat) return 'failed';
  const day = await loadDayRows(db, date);
  if (day.error) {
    console.error('kitchen-change: day rows failed:', day.error);
    return 'failed';
  }
  const portions = day.rows.reduce((n: number, r: any) => n + (Number(r.qty) || 0), 0);
  const { data: ex } = await db.from('settings').select('value').eq('key', 'extra_portions').maybeSingle();
  const res = await tg('sendMessage', { chat_id: chat, text: kitchenAfterFinalText(date, changes, portions, parseExtra(ex?.value)), parse_mode: 'HTML' });
  if (!res.ok) console.error('kitchen-change: telegram failed:', res.description);
  return res.ok ? 'sent' : 'failed';
}
