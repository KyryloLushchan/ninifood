'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { todayISO } from '@/lib/dates';
import { fmtMoney } from '@/lib/format';
import { adminDb } from '@/lib/admin/client';
import { ruError } from '@/lib/admin/errors';
import {
  CATEGORY_LABEL,
  REASON_LABEL,
  balances,
  canDelete,
  fmtStock,
  inputUnit,
  parseQty,
  productKey,
  type Category,
  type Move,
  type Reason,
  type Unit,
} from '@/lib/admin/stock';
import { Btn, Card, Err, Label, Note, inputCls } from './ui';
import { useReadOnly } from './role';

interface Product {
  key: string;
  name_vi: string;
  name_ru: string;
  unit: Unit;
  category: Category;
  sort: number;
}

interface MoveRow {
  id: number;
  product_key: string;
  kind: 'in' | 'out';
  qty: number;
  price: number | null;
  reason: Reason | null;
  date: string;
  comment: string | null;
  created_at: string;
  created_by_email: string | null;
}

const UNIT_LABEL: Record<Unit, string> = { g: 'g (вводится в kg)', ml: 'ml (вводится в l)', pc: 'шт' };
const fmtDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const fmtAt = (iso: string) =>
  new Intl.DateTimeFormat('ru', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const who = (email: string | null) => (email ? email.split('@')[0] : '—');

/** Все движения (для остатков) — страницами по 1000. */
async function loadAllMoves(): Promise<{ data: Move[]; error: string | null }> {
  const out: Move[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await adminDb.from('stock_moves').select('product_key, kind, qty').order('id').range(from, from + 999);
    if (error) return { data: out, error: error.message };
    out.push(...((data ?? []) as Move[]));
    if (!data || data.length < 1000) return { data: out, error: null };
  }
}

type Mode = null | 'in' | 'out' | 'product';
interface MoveForm {
  key: string;
  qty: string;
  price: string;
  date: string;
  reason: Reason;
  comment: string;
}
const emptyMove = (key = ''): MoveForm => ({ key, qty: '', price: '', date: todayISO(), reason: 'spoiled', comment: '' });

export function StockTab() {
  const readOnly = useReadOnly();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState<'' | Category>('');
  const [mode, setMode] = useState<Mode>(null);
  const [form, setForm] = useState<MoveForm>(emptyMove());
  const [np, setNp] = useState({ name_vi: '', name_ru: '', unit: 'g' as Unit, category: 'food' as Category });
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, m] = await Promise.all([adminDb.from('kitchen_products').select('key, name_vi, name_ru, unit, category, sort').order('sort').order('key'), loadAllMoves()]);
    if (p.error) return setError(ruError(p.error.message));
    if (m.error) return setError(ruError(m.error));
    setProducts((p.data ?? []) as Product[]);
    setMoves(m.data);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const bal = useMemo(() => balances(moves), [moves]);
  const byKey = useMemo(() => new Map((products ?? []).map((p) => [p.key, p])), [products]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (products ?? []).filter((p) => (!cat || p.category === cat) && (!q || p.name_ru.toLowerCase().includes(q) || p.name_vi.toLowerCase().includes(q)));
  }, [products, search, cat]);

  const startMove = (kind: 'in' | 'out', key = '') => {
    setMode(kind);
    setForm(emptyMove(key));
    setError('');
    setMsg('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveMove = async () => {
    setError('');
    setMsg('');
    const p = byKey.get(form.key);
    if (!p) return setError('Выберите продукт.');
    const qty = parseQty(form.qty, p.unit);
    if (qty === null) return setError(p.unit === 'pc' ? 'Введите целое число штук больше нуля.' : `Введите количество в ${inputUnit(p.unit)} больше нуля (например 2,5).`);
    if (!form.date) return setError('Укажите дату.');
    const price = form.price.trim() ? parseInt(form.price, 10) : null;
    if (mode === 'in' && form.price.trim() && !(price !== null && price >= 0)) return setError('Цена — целое число ₫ (или оставьте пустой).');
    setBusy(true);
    const row = {
      product_key: p.key,
      kind: mode,
      qty,
      price: mode === 'in' ? price : null,
      reason: mode === 'out' ? form.reason : null,
      date: form.date,
      comment: form.comment.trim() || null,
    };
    const { error } = await adminDb.from('stock_moves').insert(row);
    setBusy(false);
    if (error) return setError(ruError(error.message));
    setMsg(`${mode === 'in' ? 'Приход' : 'Списание'}: ${p.name_ru} ${mode === 'in' ? '+' : '−'}${fmtStock(qty, p.unit)}`);
    setMode(null);
    load();
  };

  const saveProduct = async () => {
    setError('');
    setMsg('');
    const vi = np.name_vi.trim();
    const ru = np.name_ru.trim();
    if (!vi || !ru) return setError('Введите название на вьетнамском и на русском.');
    if (vi.length > 80 || ru.length > 80) return setError('Название — не длиннее 80 символов.');
    const all = products ?? [];
    const key = productKey(vi, new Set(all.map((p) => p.key)));
    const sort = Math.max(0, ...all.map((p) => p.sort)) + 10;
    setBusy(true);
    const { error } = await adminDb
      .from('kitchen_products')
      .insert({ key, name_vi: vi, name_ru: ru, unit: np.unit, category: np.category, spice: np.category === 'spice', sort });
    setBusy(false);
    if (error) return setError(ruError(error.message));
    setMsg(`Продукт добавлен: ${ru}`);
    setNp({ name_vi: '', name_ru: '', unit: 'g', category: 'food' });
    setMode(null);
    load();
  };

  const formProduct = byKey.get(form.key);

  return (
    <div className="flex flex-col gap-3">
      {!readOnly && (
        <div className="grid grid-cols-3 gap-1.5">
          <Btn kind={mode === 'in' ? 'primary' : 'ghost'} className="!px-1 !text-sm" onClick={() => (mode === 'in' ? setMode(null) : startMove('in'))}>➕ Приход</Btn>
          <Btn kind={mode === 'out' ? 'primary' : 'ghost'} className="!px-1 !text-sm" onClick={() => (mode === 'out' ? setMode(null) : startMove('out'))}>➖ Списание</Btn>
          <Btn kind={mode === 'product' ? 'primary' : 'ghost'} className="!px-1 !text-sm" onClick={() => setMode(mode === 'product' ? null : 'product')}>＋ Продукт</Btn>
        </div>
      )}

      {!readOnly && (mode === 'in' || mode === 'out') && (
        <Card className="flex flex-col gap-3">
          <div className="text-[15px] font-extrabold">{mode === 'in' ? '➕ Приход' : '➖ Списание'}</div>
          <div>
            <Label>Продукт</Label>
            <select className={inputCls} value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })}>
              <option value="">Выберите…</option>
              {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => {
                const items = (products ?? []).filter((p) => p.category === c);
                return items.length ? (
                  <optgroup key={c} label={CATEGORY_LABEL[c]}>
                    {items.map((p) => (
                      <option key={p.key} value={p.key}>{p.name_ru} · {p.name_vi}</option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>Количество{formProduct ? `, ${inputUnit(formProduct.unit)}` : ''}</Label>
              <input className={inputCls} inputMode="decimal" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} placeholder={formProduct?.unit === 'pc' ? '10' : '2,5'} />
            </div>
            <div>
              <Label>Дата</Label>
              <input type="date" lang="ru" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
          </div>
          {mode === 'in' ? (
            <div>
              <Label>Сумма за закупку, ₫ (необязательно)</Label>
              <input className={inputCls} inputMode="numeric" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value.replace(/\D/g, '') })} />
            </div>
          ) : (
            <div>
              <Label>Причина</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {(Object.keys(REASON_LABEL) as Reason[]).map((r) => (
                  <Btn key={r} kind={form.reason === r ? 'outline' : 'ghost'} className="!px-1 !text-sm" onClick={() => setForm({ ...form, reason: r })}>{REASON_LABEL[r]}</Btn>
                ))}
              </div>
            </div>
          )}
          <div>
            <Label>Комментарий</Label>
            <input className={inputCls} value={form.comment} maxLength={300} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
          </div>
          <Err>{error}</Err>
          <div className="flex gap-2">
            <Btn onClick={saveMove} disabled={busy} className="flex-1">{busy ? 'Сохраняем…' : 'Сохранить'}</Btn>
            <Btn kind="ghost" onClick={() => setMode(null)}>Отмена</Btn>
          </div>
        </Card>
      )}

      {!readOnly && mode === 'product' && (
        <Card className="flex flex-col gap-3">
          <div className="text-[15px] font-extrabold">Новый продукт</div>
          <div>
            <Label>Название (VI)</Label>
            <input className={inputCls} value={np.name_vi} maxLength={80} onChange={(e) => setNp({ ...np, name_vi: e.target.value })} />
          </div>
          <div>
            <Label>Название (RU)</Label>
            <input className={inputCls} value={np.name_ru} maxLength={80} onChange={(e) => setNp({ ...np, name_ru: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label>Единица</Label>
              <select className={inputCls} value={np.unit} onChange={(e) => setNp({ ...np, unit: e.target.value as Unit })}>
                {(Object.keys(UNIT_LABEL) as Unit[]).map((u) => (
                  <option key={u} value={u}>{UNIT_LABEL[u]}</option>
                ))}
              </select>
            </div>
            <div>
              <Label>Категория</Label>
              <select className={inputCls} value={np.category} onChange={(e) => setNp({ ...np, category: e.target.value as Category })}>
                {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
                  <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="text-xs text-ink-muted">Единицу после добавления изменить нельзя.</div>
          <Err>{error}</Err>
          <div className="flex gap-2">
            <Btn onClick={saveProduct} disabled={busy} className="flex-1">{busy ? 'Сохраняем…' : 'Добавить'}</Btn>
            <Btn kind="ghost" onClick={() => setMode(null)}>Отмена</Btn>
          </div>
        </Card>
      )}

      {msg && <div className="rounded-chip bg-success-bg px-3 py-2 text-sm font-bold text-success">{msg}</div>}
      {!mode && <Err>{error}</Err>}

      <input className={inputCls} placeholder="Поиск: название VI или RU" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="grid grid-cols-4 gap-1.5">
        {([['', 'Все'], ...Object.entries(CATEGORY_LABEL)] as [string, string][]).map(([v, label]) => (
          <Btn key={v} kind={cat === v ? 'outline' : 'ghost'} className="!px-1 !text-sm" onClick={() => setCat(v as '' | Category)}>{label}</Btn>
        ))}
      </div>

      {products === null && !error && <Note>Загрузка…</Note>}
      {products && list.length === 0 && <Note>{cat === 'pack' && !search ? 'В «Упаковке» пока нет продуктов' : 'Ничего не найдено'}</Note>}
      <div className="contents lg:grid lg:grid-cols-2 lg:items-start lg:gap-3 min-[1536px]:grid-cols-3">
        {list.map((p) => (
          <ProductCard
            key={p.key}
            p={p}
            balance={bal.get(p.key) ?? 0}
            open={open === p.key}
            onToggle={() => setOpen(open === p.key ? null : p.key)}
            readOnly={readOnly}
            onMove={startMove}
            onChanged={load}
          />
        ))}
      </div>
    </div>
  );
}

function ProductCard({
  p,
  balance,
  open,
  onToggle,
  readOnly,
  onMove,
  onChanged,
}: {
  p: Product;
  balance: number;
  open: boolean;
  onToggle: () => void;
  readOnly: boolean;
  onMove: (kind: 'in' | 'out', key: string) => void;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<MoveRow[] | null>(null);
  const [error, setError] = useState('');
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ vi: string; ru: string } | null>(null);

  const loadRows = useCallback(async () => {
    const { data, error } = await adminDb
      .from('stock_moves')
      .select('id, product_key, kind, qty, price, reason, date, comment, created_at, created_by_email')
      .eq('product_key', p.key)
      .order('date', { ascending: false })
      .order('id', { ascending: false })
      .limit(200);
    if (error) setError(ruError(error.message));
    else setRows((data ?? []) as MoveRow[]);
  }, [p.key]);

  useEffect(() => {
    if (open) loadRows();
  }, [open, loadRows]);

  const remove = async (id: number) => {
    if (confirmDel !== id) return setConfirmDel(id);
    setConfirmDel(null);
    const { error, count } = await adminDb.from('stock_moves').delete({ count: 'exact' }).eq('id', id);
    if (error) return setError(ruError(error.message));
    if (!count) return setError('Запись не удалена: удалять можно только записи за последние 7 дней.');
    loadRows();
    onChanged();
  };

  const saveName = async () => {
    if (!edit) return;
    const vi = edit.vi.trim();
    const ru = edit.ru.trim();
    if (!vi || !ru) return setError('Введите оба названия.');
    const { error } = await adminDb.from('kitchen_products').update({ name_vi: vi, name_ru: ru }).eq('key', p.key);
    if (error) return setError(ruError(error.message));
    setEdit(null);
    onChanged();
  };

  return (
    <Card className="flex flex-col gap-2">
      <div role="button" tabIndex={0} onClick={onToggle} onKeyDown={(e) => e.key === 'Enter' && onToggle()} className="flex cursor-pointer items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-extrabold">{p.name_ru}</div>
          <div className="text-xs text-ink-muted">{p.name_vi} · {CATEGORY_LABEL[p.category]} · {p.unit === 'pc' ? 'шт' : p.unit}</div>
        </div>
        <div className={`whitespace-nowrap font-serif text-[17px] font-bold ${balance < 0 ? 'text-danger' : 'text-ink'}`}>{fmtStock(balance, p.unit)}</div>
      </div>
      {open && (
        <div className="flex flex-col gap-2 border-t border-line pt-2">
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => onMove('in', p.key)}>➕ Приход</Btn>
              <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => onMove('out', p.key)}>➖ Списание</Btn>
              <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => setEdit(edit ? null : { vi: p.name_vi, ru: p.name_ru })}>✏️ Название</Btn>
            </div>
          )}
          {edit && (
            <div className="flex flex-col gap-2">
              <input className={inputCls} value={edit.vi} maxLength={80} onChange={(e) => setEdit({ ...edit, vi: e.target.value })} placeholder="Название (VI)" />
              <input className={inputCls} value={edit.ru} maxLength={80} onChange={(e) => setEdit({ ...edit, ru: e.target.value })} placeholder="Название (RU)" />
              <div className="text-xs text-ink-muted">Название меняется и в сообщении повару. Единицу изменить нельзя.</div>
              <div className="flex gap-2">
                <Btn className="!min-h-9 flex-1 !text-sm" onClick={saveName}>Сохранить</Btn>
                <Btn kind="ghost" className="!min-h-9 !text-sm" onClick={() => setEdit(null)}>Отмена</Btn>
              </div>
            </div>
          )}
          <Err>{error}</Err>
          <div className="text-[13px] font-bold text-ink-muted">История движений</div>
          {rows === null && <div className="text-sm text-ink-muted">Загрузка…</div>}
          {rows?.length === 0 && <div className="text-sm text-ink-muted">Движений нет</div>}
          {rows?.map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-2 border-b border-line pb-2 text-sm last:border-0">
              <div className="min-w-0">
                <div className="text-xs text-ink-muted">
                  {fmtDate(r.date)} · {who(r.created_by_email)}, {fmtAt(r.created_at)}
                </div>
                <div>
                  {r.kind === 'in' ? (r.price !== null ? `Приход · ${fmtMoney(r.price)}` : 'Приход') : `Списание · ${r.reason ? REASON_LABEL[r.reason] : ''}`}
                  {r.comment ? ` · ${r.comment}` : ''}
                </div>
                {!readOnly && canDelete(r.created_at) && (
                  <div className="mt-1 flex gap-2">
                    <Btn kind="danger" className="!min-h-8 !px-2 !text-xs" onClick={() => remove(r.id)}>{confirmDel === r.id ? 'Точно удалить?' : 'Удалить'}</Btn>
                    {confirmDel === r.id && <Btn kind="ghost" className="!min-h-8 !px-2 !text-xs" onClick={() => setConfirmDel(null)}>Отмена</Btn>}
                  </div>
                )}
              </div>
              <div className={`whitespace-nowrap font-bold ${r.kind === 'in' ? 'text-success' : 'text-danger'}`}>
                {r.kind === 'in' ? '+' : '−'}{fmtStock(Number(r.qty), p.unit)}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
