'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { dayRangeUTC, todayISO } from '@/lib/dates';
import { fmtMoney } from '@/lib/format';
import { adminDb } from '@/lib/admin/client';
import { ruError } from '@/lib/admin/errors';
import type { CashCategory, CashMovement } from '@/lib/admin/money';
import { PRESETS, periodRange, type Preset } from '@/lib/admin/period';
import { Btn, Card, Err, Label, Note, inputCls } from './ui';
import { useReadOnly } from './role';

const TYPE_LABEL = { in: 'Приход', out: 'Расход' } as const;
type Type = keyof typeof TYPE_LABEL;

/** Способ оплаты строки прихода по заказу. */
type Pay = 'cash' | 'qr' | 'other';
const PAY_TAG: Record<Pay, string> = { cash: 'Нал', qr: 'QR', other: 'Прочее' };
const PAY_TITLE: Record<Exclude<Pay, 'cash'>, string> = { qr: 'Оплата по QR', other: 'Другой способ оплаты' };

/**
 * Строка списка: запись кассы (ручная или автозапись наличных) или приход по заказу QR / «другой способ» (только показ,
 * в cash_movements не хранится — «Деньги» его не видят дважды). `at` — время поступления: наличные — отметка админом «Доставлено»
 * первого дня (`order_days.delivered_at`), QR/прочее — первое подтверждение (`orders.confirmed_at`); нет времени — не показываем.
 */
interface Row {
  key: string;
  date: string;
  at: string | null;
  type: Type;
  amount: number;
  comment: string | null;
  pay: Pay | null;
  title: string | null;
  move: CashMovement | null;
}

interface OrderPay {
  id: string;
  order_number: string;
  telegram: string;
  payment_method: Pay;
  total: number;
  created_at: string;
  confirmed_at: string | null;
}

const danangDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(iso));
const hhmm = (iso: string) => new Intl.DateTimeFormat('ru', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const nick = (t: string) => '@' + t.trim().replace(/^(https?:\/\/)?(www\.)?t\.me\//i, '').replace(/^@/, '');

interface Form {
  type: Type;
  date: string;
  categoryId: string;
  amount: string;
  comment: string;
}
const emptyForm = (type: Type = 'out'): Form => ({ type, date: todayISO(), categoryId: '', amount: '', comment: '' });

export function CashTab() {
  const readOnly = useReadOnly();
  const [preset, setPreset] = useState<Preset>('week');
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [typeFilter, setTypeFilter] = useState<'' | Type>('');
  const [cats, setCats] = useState<CashCategory[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [editId, setEditId] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [a, b] = periodRange(preset, from, to);

  const catName = useMemo(() => new Map(cats.map((c) => [c.id, c.name])), [cats]);
  const formCats = cats.filter((c) => c.type === form.type && (c.is_active || String(c.id) === form.categoryId));

  useEffect(() => {
    adminDb
      .from('cash_categories')
      .select('*')
      .order('sort')
      .then(({ data, error }) => {
        if (error) setError(ruError(error.message));
        else setCats((data ?? []) as CashCategory[]);
      });
  }, []);

  const load = useCallback(async () => {
    let q = adminDb
      .from('cash_movements')
      .select('id, date, type, category_id, amount, comment, order_id, orders(order_days(delivery_date, delivered_at))')
      .gte('date', a)
      .lte('date', b)
      .order('date', { ascending: false })
      .order('id', { ascending: false });
    if (typeFilter) q = q.eq('type', typeFilter);
    // QR и «другой способ»: дата — первое подтверждение; старые заказы без времени подтверждения — по дате создания.
    const { from: f, to: t } = dayRangeUTC(a, b);
    const cols = 'id, order_number, telegram, payment_method, total, created_at, confirmed_at';
    const base = () => adminDb.from('orders').select(cols).in('status', ['confirmed', 'delivered']).neq('payment_method', 'cash');
    const withIn = typeFilter !== 'out';
    const [m, c, n] = await Promise.all([
      q,
      withIn ? base().gte('confirmed_at', f).lt('confirmed_at', t) : Promise.resolve({ data: [], error: null }),
      withIn ? base().is('confirmed_at', null).gte('created_at', f).lt('created_at', t) : Promise.resolve({ data: [], error: null }),
    ]);
    const err = m.error ?? c.error ?? n.error;
    if (err) return setError(ruError(err.message));
    type MoveRow = CashMovement & { orders: { order_days: { delivery_date: string; delivered_at: string | null }[] } | null };
    const list: Row[] = ((m.data ?? []) as unknown as MoveRow[]).map(({ orders, ...mv }) => ({
      key: `m${mv.id}`,
      date: mv.date,
      at: orders?.order_days.find((d) => d.delivery_date === mv.date)?.delivered_at ?? null,
      type: mv.type,
      amount: mv.amount,
      comment: mv.comment,
      pay: mv.order_id ? 'cash' : null,
      title: null,
      move: mv,
    }));
    for (const o of [...(c.data ?? []), ...(n.data ?? [])] as OrderPay[]) {
      const pay = o.payment_method === 'other' ? 'other' : 'qr';
      list.push({
        key: `o${o.id}`,
        date: danangDate(o.confirmed_at ?? o.created_at),
        at: o.confirmed_at,
        type: 'in',
        amount: o.total,
        comment: `${o.order_number} ${nick(o.telegram)}`,
        pay,
        title: PAY_TITLE[pay],
        move: null,
      });
    }
    // По дате (новые сверху), внутри дня — по времени; строки без времени — ниже.
    list.sort((x, y) => y.date.localeCompare(x.date) || (y.at ?? '').localeCompare(x.at ?? '') || (y.move?.id ?? 0) - (x.move?.id ?? 0));
    setRows(list);
  }, [a, b, typeFilter]);

  useEffect(() => {
    setRows(null);
    load();
  }, [load]);

  const setType = (type: Type) => setForm((f) => ({ ...f, type, categoryId: '' }));

  const save = async () => {
    setError('');
    setMsg('');
    const amount = parseInt(form.amount, 10);
    if (!form.categoryId) return setError('Выберите категорию.');
    if (!(amount > 0)) return setError('Введите сумму больше нуля.');
    if (!form.date) return setError('Укажите дату.');
    setBusy(true);
    const row = { type: form.type, date: form.date, category_id: Number(form.categoryId), amount, comment: form.comment.trim() || null };
    const { error } = editId ? await adminDb.from('cash_movements').update(row).eq('id', editId) : await adminDb.from('cash_movements').insert(row);
    setBusy(false);
    if (error) return setError(ruError(error.message));
    setMsg(editId ? 'Запись изменена' : 'Запись добавлена');
    setEditId(null);
    setForm(emptyForm(form.type));
    load();
  };

  const startEdit = (r: CashMovement) => {
    setEditId(r.id);
    setForm({ type: r.type, date: r.date, categoryId: String(r.category_id), amount: String(r.amount), comment: r.comment ?? '' });
    setMsg('');
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = async (id: number) => {
    if (confirmDel !== id) return setConfirmDel(id);
    setConfirmDel(null);
    const { error } = await adminDb.from('cash_movements').delete().eq('id', id);
    if (error) setError(ruError(error.message));
    else {
      if (editId === id) {
        setEditId(null);
        setForm(emptyForm());
      }
      load();
    }
  };

  const sums = useMemo(() => {
    let i = 0;
    let o = 0;
    const by = { cash: 0, qr: 0, other: 0, manual: 0 };
    (rows ?? []).forEach((r) => {
      if (r.type === 'out') return void (o += r.amount);
      i += r.amount;
      by[r.pay ?? 'manual'] += r.amount;
    });
    return { in: i, out: o, by };
  }, [rows]);

  return (
    <div className="flex flex-col gap-3">
      {!readOnly && (
      <Card className="flex flex-col gap-3">
          <div className="text-[15px] font-extrabold">{editId ? 'Изменить запись' : 'Новая запись'}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(TYPE_LABEL) as Type[]).map((t) => (
              <Btn key={t} kind={form.type === t ? 'primary' : 'ghost'} onClick={() => setType(t)} disabled={!!editId && form.type !== t}>
                {TYPE_LABEL[t]}
              </Btn>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>Дата</Label>
              <input type="date" lang="ru" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <Label>Сумма, ₫</Label>
              <input className={inputCls} inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/\D/g, '') })} />
            </div>
          </div>
          <div>
            <Label>Категория</Label>
            <select className={inputCls} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              <option value="">Выберите…</option>
              {formCats.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <Label>Комментарий</Label>
            <input className={inputCls} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
          </div>
          <Err>{error}</Err>
          {msg && <div className="rounded-chip bg-success-bg px-3 py-2 text-sm font-bold text-success">{msg}</div>}
          <div className="flex gap-2">
            <Btn onClick={save} disabled={busy} className="flex-1">{busy ? 'Сохраняем…' : editId ? 'Сохранить' : 'Добавить'}</Btn>
            {editId && (
              <Btn kind="ghost" onClick={() => { setEditId(null); setForm(emptyForm()); }}>Отмена</Btn>
            )}
          </div>
        </Card>
  
      )}

      <div className="grid grid-cols-4 gap-1.5">
        {PRESETS.map(([id, label]) => (
          <Btn key={id} kind={preset === id ? 'primary' : 'ghost'} className="!px-1 !text-sm" onClick={() => setPreset(id)}>
            {label}
          </Btn>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="flex items-center gap-2">
          <input type="date" lang="ru" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className={inputCls} />
          <span>—</span>
          <input type="date" lang="ru" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className={inputCls} />
        </div>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        {([['', 'Все'], ['in', 'Приход'], ['out', 'Расход']] as const).map(([v, label]) => (
          <Btn key={v} kind={typeFilter === v ? 'outline' : 'ghost'} className="!px-1 !text-sm" onClick={() => setTypeFilter(v)}>
            {label}
          </Btn>
        ))}
      </div>
      <Card className="flex flex-col gap-1 text-sm">
        <div className="flex justify-between">
          <div>Приход: <b className="text-success">{fmtMoney(sums.in)}</b></div>
          <div>Расход: <b className="text-danger">{fmtMoney(sums.out)}</b></div>
        </div>
        {sums.in > 0 && (
          <div className="text-xs text-ink-muted">
            Нал {fmtMoney(sums.by.cash)} · QR {fmtMoney(sums.by.qr)} · Прочее {fmtMoney(sums.by.other)}
            {sums.by.manual > 0 && ` · вручную ${fmtMoney(sums.by.manual)}`}
          </div>
        )}
      </Card>

      {rows === null && <Note>Загрузка…</Note>}
      {rows?.length === 0 && <Note>Записей за период нет</Note>}
      <div className="contents lg:grid lg:grid-cols-2 lg:items-start lg:gap-3 min-[1536px]:grid-cols-3">
      {rows?.map((r) => (
        <Card key={r.key} className="flex flex-col gap-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[15px] font-extrabold">
                {r.title ?? (r.move ? catName.get(r.move.category_id) : null) ?? 'Без категории'}
                {r.pay === 'qr' ? (
                  <span className="ml-2 rounded-full bg-success-bg px-2.5 py-0.5 align-middle font-serif text-[17px] font-bold text-success">{PAY_TAG.qr}</span>
                ) : r.pay ? (
                  <span className="ml-2 rounded-full bg-sand px-2 py-0.5 align-middle text-[11px] font-extrabold text-ink-muted">{PAY_TAG[r.pay]}</span>
                ) : null}
              </div>
              <div className="text-xs text-ink-muted">
                {r.date.slice(8, 10)}.{r.date.slice(5, 7)}.{r.date.slice(0, 4)}
                {r.at ? ` ${hhmm(r.at)}` : ''}
                {r.comment ? ` · ${r.comment}` : ''}
              </div>
            </div>
            <div className={`whitespace-nowrap font-serif text-[17px] font-bold ${r.type === 'in' ? 'text-success' : 'text-danger'}`}>
              {r.type === 'in' ? '+' : '−'}{fmtMoney(r.amount)}
            </div>
          </div>
          {r.pay === 'cash' ? (
            <div className="text-xs text-ink-muted">Создаётся автоматически при отметке «Доставлено» (вкладка «Курьер»); вручную не меняется.</div>
          ) : r.pay ? (
            <div className="text-xs text-ink-muted">Из заказа: время подтверждения; вручную не меняется.</div>
          ) : readOnly || !r.move ? null : (
          <div className="flex gap-2">
            <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => startEdit(r.move!)}>Изменить</Btn>
            <Btn kind="danger" className="!min-h-9 !px-3 !text-sm" onClick={() => remove(r.move!.id)}>
              {confirmDel === r.move.id ? 'Точно удалить?' : 'Удалить'}
            </Btn>
            {confirmDel === r.move.id && <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => setConfirmDel(null)}>Отмена</Btn>}
          </div>
          )}
        </Card>
      ))}
      </div>
    </div>
  );
}
