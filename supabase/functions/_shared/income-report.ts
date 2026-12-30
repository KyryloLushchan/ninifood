// Ежедневные поступления в Orders (18:00 Дананг): все приходы, как во вкладке «Касса», за [вчера 18:00, сегодня 18:00).
// Источники и время — те же, что у метки в «Кассе»: «Нал» — автозапись наличных (время — отметка админом «Доставлено»
// первого дня, order_days.delivered_at; нет — время записи); «QR» / «Прочее» — подтверждённые/доставленные заказы
// (время — первое подтверждение orders.confirmed_at; нет — время создания); ручной приход — время записи, метка — категория.
// Последняя строка — «💰 Итого: …» (тот же формат сумм; нет поступлений — итога нет). Расходы не входят. Чистые функции — без БД и Telegram (кроме loadIncome). Проверка: tools/income-report-check/check.mts.

export interface IncomeItem {
  at: string; // ISO (UTC)
  amount: number;
  tag: string;
}

const TZ = 'Asia/Ho_Chi_Minh';
const OFFSET_H = 7;

/** Окно для дня D: [D−1 18:00, D 18:00) Дананг, в UTC. */
export function incomeWindow(day: string): { from: string; to: string } {
  const to = new Date(`${day}T18:00:00Z`).getTime() - OFFSET_H * 3600_000;
  return { from: new Date(to - 24 * 3600_000).toISOString(), to: new Date(to).toISOString() };
}

const parts = (iso: string) => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
  const g = (t: string) => f.find((p) => p.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hm: `${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}` };
};
const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** 850 000 → «850к», 1 250 000 → «1 250к»; не ровные тысячи — «1 250 500 ₫». */
export function fmtK(amount: number): string {
  const n = Math.round(amount);
  return n % 1000 === 0 ? `${group(n / 1000)}к` : `${group(n)} ₫`;
}

export function buildIncomeMessage(day: string, items: IncomeItem[]): string {
  const prev = new Date(new Date(`${day}T00:00:00Z`).getTime() - 86400_000).toISOString().slice(0, 10);
  const head = `💵 Поступления ${ddmm(day)}.${day.slice(0, 4)} (${ddmm(prev)} 18:00 – ${ddmm(day)} 18:00)`;
  if (!items.length) return `${head}\nПоступлений нет`;
  const lines = [...items]
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((it) => {
      const p = parts(it.at);
      return `${p.date === day ? '' : `${ddmm(p.date)} `}${p.hm} — ${fmtK(it.amount)} · ${it.tag}`;
    });
  const total = items.reduce((n, it) => n + Math.round(it.amount), 0);
  return [head, ...lines, `💰 Итого: ${fmtK(total)}`].join('\n');
}

/** Приходы за окно (service role). */
export async function loadIncome(db: any, day: string): Promise<IncomeItem[]> {
  const { from, to } = incomeWindow(day);
  // Записи кассы-приходы: берём с запасом по дате, точное время — в коде (у «Нал» время доставки, у ручных — записи).
  const dFrom = parts(from).date;
  const dTo = parts(to).date;
  const [mv, cats, conf, noConf] = await Promise.all([
    db.from('cash_movements').select('id, date, amount, order_id, category_id, created_at, orders(order_days(delivery_date, delivered_at))').eq('type', 'in').gte('date', addD(dFrom, -7)).lte('date', dTo),
    db.from('cash_categories').select('id, name'),
    db.from('orders').select('id, payment_method, total, confirmed_at, created_at').in('status', ['confirmed', 'delivered']).neq('payment_method', 'cash').gte('confirmed_at', from).lt('confirmed_at', to),
    db.from('orders').select('id, payment_method, total, confirmed_at, created_at').in('status', ['confirmed', 'delivered']).neq('payment_method', 'cash').is('confirmed_at', null).gte('created_at', from).lt('created_at', to),
  ]);
  const err = mv.error ?? cats.error ?? conf.error ?? noConf.error;
  if (err) throw new Error(err.message);
  const catName = new Map((cats.data ?? []).map((c: { id: number; name: string }) => [c.id, c.name]));
  const items: IncomeItem[] = [];
  for (const m of mv.data ?? []) {
    const at = m.order_id ? (m.orders?.order_days ?? []).find((d: any) => d.delivery_date === m.date)?.delivered_at ?? m.created_at : m.created_at;
    if (at >= from && at < to) items.push({ at, amount: Number(m.amount), tag: m.order_id ? 'Нал' : String(catName.get(m.category_id) ?? 'Прочее') });
  }
  for (const o of [...(conf.data ?? []), ...(noConf.data ?? [])]) items.push({ at: o.confirmed_at ?? o.created_at, amount: Number(o.total), tag: o.payment_method === 'other' ? 'Прочее' : 'QR' });
  return items;
}

const addD = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);
