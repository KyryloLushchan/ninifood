'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { todayISO } from '@/lib/dates';
import { fmtMoney } from '@/lib/format';
import { adminDb } from '@/lib/admin/client';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/supabase';
import { ruError } from '@/lib/admin/errors';
import {
  CATEGORY_LABEL,
  REASON_LABEL,
  balances,
  canDelete,
  fmtStock,
  inputUnit,
  parseQty,
  type Category,
  type Move,
  type Reason,
  type Unit,
} from '@/lib/admin/stock';
import { Btn, Card, Err, Label, Note, inputCls } from './ui';
import { useReadOnly } from './role';

interface Product {
  key: string;
  name_ru: string;
  unit: Unit;
  category: Category;
  sort: number;
  stock_hidden: boolean;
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

/** Новый продукт / смена названия — edge-функция stock-product: вводится только RU, вьетнамское (для сообщения повару) переводит сервер. */
async function stockProduct(body: Record<string, string>): Promise<{ ok: true; translated: boolean } | { ok: false; error: string }> {
  try {
    const { data } = await adminDb.auth.getSession();
    const res = await fetch(`${SUPABASE_URL}/functions/v1/stock-product`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.session?.access_token ?? ''}` },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.ok) return { ok: true, translated: j.translated === true };
    return { ok: false, error: j.code === 'forbidden' ? 'Нет прав.' : j.code === 'bad_name' ? 'Введите название (до 80 символов).' : 'Не удалось сохранить. Попробуйте ещё раз.' };
  } catch {
    return { ok: false, error: 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.' };
  }
}
/** Продукты из техкарт повара (kitchen_recipes.items[].p) — их нельзя удалить, только скрыть со склада. */
function usedKeys(rows: { items: unknown }[]): Set<string> {
  const s = new Set<string>();
  for (const r of rows) for (const it of Array.isArray(r.items) ? r.items : []) if (it && typeof it.p === 'string') s.add(it.p);
  return s;
}
/** «запись / записи / записей» для числа. */
const plural = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'запись' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'записи' : 'записей');
const NO_TR = 'Перевод на вьетнамский не удался — повару будет показано русское название.';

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
  const [cat, setCat] = useState<'' | Category | 'hidden'>('');
  const [used, setUsed] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>(null);
  const [form, setForm] = useState<MoveForm>(emptyMove());
  const [np, setNp] = useState({ name_ru: '', unit: 'g' as Unit, category: 'food' as Category });
  const [warn, setWarn] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, m, r] = await Promise.all([
      adminDb.from('kitchen_products').select('key, name_ru, unit, category, sort, stock_hidden').order('sort').order('key'),
      loadAllMoves(),
      adminDb.from('kitchen_recipes').select('items'),
    ]);
    if (p.error) return setError(ruError(p.error.message));
    if (m.error) return setError(ruError(m.error));
    if (r.error) return setError(ruError(r.error.message));
    setProducts((p.data ?? []) as Product[]);
    setMoves(m.data);
    setUsed(usedKeys((r.data ?? []) as { items: unknown }[]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const bal = useMemo(() => balances(moves), [moves]);
  const moveCount = useMemo(() => {
    const c = new Map<string, number>();
    for (const x of moves) c.set(x.product_key, (c.get(x.product_key) ?? 0) + 1);
    return c;
  }, [moves]);
  const byKey = useMemo(() => new Map((products ?? []).map((p) => [p.key, p])), [products]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (products ?? []).filter((p) => (cat === 'hidden' ? p.stock_hidden : !p.stock_hidden && (!cat || p.category === cat)) && (!q || p.name_ru.toLowerCase().includes(q)));
  }, [products, search, cat]);

  const startMove = (kind: 'in' | 'out', key = '') => {
    setMode(kind);
    setForm(emptyMove(key));
    setError('');
    setMsg('');
    setWarn('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveMove = async () => {
    setError('');
    setMsg('');
    setWarn('');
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
    setWarn('');
    const ru = np.name_ru.trim();
    if (!ru) return setError('Введите название.');
    if (ru.length > 80) return setError('Название — не длиннее 80 символов.');
    setBusy(true);
    const r = await stockProduct({ action: 'create', name_ru: ru, unit: np.unit, category: np.category });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setMsg(`Продукт добавлен: ${ru}`);
    if (!r.translated) setWarn(NO_TR);
    setNp({ name_ru: '', unit: 'g', category: 'food' });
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
                const items = (products ?? []).filter((p) => p.category === c && !p.stock_hidden);
                return items.length ? (
                  <optgroup key={c} label={CATEGORY_LABEL[c]}>
                    {items.map((p) => (
                      <option key={p.key} value={p.key}>{p.name_ru}</option>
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
          <div className="text-xs text-ink-muted">Вьетнамское название для повара переводится автоматически. Единицу после добавления изменить нельзя.</div>
          <Err>{error}</Err>
          <div className="flex gap-2">
            <Btn onClick={saveProduct} disabled={busy} className="flex-1">{busy ? 'Сохраняем…' : 'Добавить'}</Btn>
            <Btn kind="ghost" onClick={() => setMode(null)}>Отмена</Btn>
          </div>
        </Card>
      )}

      {warn && <div className="rounded-chip bg-accent-soft px-3 py-2 text-sm font-bold text-accent-dark">{warn}</div>}
      {msg && <div className="rounded-chip bg-success-bg px-3 py-2 text-sm font-bold text-success">{msg}</div>}
      {!mode && <Err>{error}</Err>}

      <input className={inputCls} placeholder="Поиск по названию" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="grid grid-cols-3 gap-1.5 md:grid-cols-5">
        {([['', 'Все'], ...Object.entries(CATEGORY_LABEL), ['hidden', 'Скрытые']] as [string, string][]).map(([v, label]) => (
          <Btn key={v} kind={cat === v ? 'outline' : 'ghost'} className="!px-1 !text-sm" onClick={() => setCat(v as '' | Category | 'hidden')}>{label}</Btn>
        ))}
      </div>

      {products === null && !error && <Note>Загрузка…</Note>}
      {products && list.length === 0 && <Note>{cat === 'pack' && !search ? 'В «Упаковке» пока нет продуктов' : cat === 'hidden' && !search ? 'Скрытых продуктов нет' : 'Ничего не найдено'}</Note>}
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
            inRecipes={used.has(p.key)}
            moves={moveCount.get(p.key) ?? 0}
            onDeleted={(name, n) => {
              setOpen(null);
              setError('');
              setWarn('');
              setMsg(`Продукт удалён: ${name}${n ? ` (и ${n} ${plural(n)} движений)` : ''}`);
              load();
            }}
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
  inRecipes,
  moves,
  onDeleted,
}: {
  p: Product;
  balance: number;
  open: boolean;
  onToggle: () => void;
  readOnly: boolean;
  onMove: (kind: 'in' | 'out', key: string) => void;
  onChanged: () => void;
  inRecipes: boolean;
  moves: number;
  onDeleted: (name: string, moves: number) => void;
}) {
  const [rows, setRows] = useState<MoveRow[] | null>(null);
  const [error, setError] = useState('');
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [warn, setWarn] = useState('');
  const [saving, setSaving] = useState(false);
  const [del, setDel] = useState<null | 'confirm' | 'hide'>(null);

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
    if (edit === null) return;
    const ru = edit.trim();
    if (!ru) return setError('Введите название.');
    if (ru === p.name_ru) return setEdit(null);
    setError('');
    setWarn('');
    setSaving(true);
    const r = await stockProduct({ action: 'rename', key: p.key, name_ru: ru });
    setSaving(false);
    if (!r.ok) return setError(r.error);
    if (!r.translated) setWarn(NO_TR);
    setEdit(null);
    onChanged();
  };

  const setHidden = async (hidden: boolean) => {
    setError('');
    setSaving(true);
    const { error } = await adminDb.from('kitchen_products').update({ stock_hidden: hidden }).eq('key', p.key);
    setSaving(false);
    if (error) return setError(ruError(error.message));
    setDel(null);
    onChanged();
  };

  const askDelete = () => {
    setError('');
    setDel(del ? null : inRecipes ? 'hide' : 'confirm');
  };

  const doDelete = async () => {
    setError('');
    setSaving(true);
    const { data, error } = await adminDb.rpc('admin_stock_delete_product', { p_key: p.key });
    setSaving(false);
    if (error) {
      if (error.message.includes('in_recipes')) return setDel('hide');
      return setError(error.message.includes('forbidden') ? 'Нет прав.' : ruError(error.message));
    }
    onDeleted(p.name_ru, Number((data as { moves?: number } | null)?.moves ?? 0));
  };

  return (
    <Card className="flex flex-col gap-2">
      <div role="button" tabIndex={0} onClick={onToggle} onKeyDown={(e) => e.key === 'Enter' && onToggle()} className="flex cursor-pointer items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-extrabold">{p.name_ru}</div>
          <div className="text-xs text-ink-muted">{CATEGORY_LABEL[p.category]} · {p.unit === 'pc' ? 'шт' : p.unit}</div>
        </div>
        <div className={`whitespace-nowrap font-serif text-[17px] font-bold ${balance < 0 ? 'text-danger' : 'text-ink'}`}>{fmtStock(balance, p.unit)}</div>
      </div>
      {open && (
        <div className="flex flex-col gap-2 border-t border-line pt-2">
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => onMove('in', p.key)}>➕ Приход</Btn>
              <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => onMove('out', p.key)}>➖ Списание</Btn>
              <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => setEdit(edit === null ? p.name_ru : null)}>✏️ Название</Btn>
              {p.stock_hidden ? (
                <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => setHidden(false)} disabled={saving}>↩️ Вернуть</Btn>
              ) : (
                <Btn kind="danger" className="!min-h-9 !px-3 !text-sm" onClick={askDelete}>🗑 Удалить</Btn>
              )}
            </div>
          )}
          {!readOnly && p.stock_hidden && <div className="text-xs text-ink-muted">Скрыт со склада: в списке не показывается, повару продолжает идти.</div>}
          {!readOnly && del === 'confirm' && (
            <div className="flex flex-col gap-2 rounded-chip bg-danger-bg px-3 py-2">
              <div className="text-sm font-bold text-danger">
                Удалить «{p.name_ru}» из справочника?{moves ? ` Вместе с ним будут удалены его движения (приход и списание): ${moves} ${plural(moves)}.` : ''}
              </div>
              <div className="flex gap-2">
                <Btn kind="danger" className="!min-h-9 flex-1 !text-sm" onClick={doDelete} disabled={saving}>{saving ? 'Удаляем…' : 'Точно удалить'}</Btn>
                <Btn kind="ghost" className="!min-h-9 !text-sm" onClick={() => setDel(null)}>Отмена</Btn>
              </div>
            </div>
          )}
          {!readOnly && del === 'hide' && (
            <div className="flex flex-col gap-2 rounded-chip bg-accent-soft px-3 py-2">
              <div className="text-sm font-bold text-accent-dark">
                Продукт есть в техкартах повара — удалить нельзя. Можно скрыть со склада: здесь он не будет показываться, а в сообщении повару останется.
              </div>
              <div className="flex gap-2">
                <Btn className="!min-h-9 flex-1 !text-sm" onClick={() => setHidden(true)} disabled={saving}>{saving ? 'Сохраняем…' : 'Скрыть со склада'}</Btn>
                <Btn kind="ghost" className="!min-h-9 !text-sm" onClick={() => setDel(null)}>Отмена</Btn>
              </div>
            </div>
          )}
          {edit !== null && (
            <div className="flex flex-col gap-2">
              <div>
                <Label>Название (RU)</Label>
                <input className={inputCls} value={edit} maxLength={80} onChange={(e) => setEdit(e.target.value)} />
              </div>
              <div className="text-xs text-ink-muted">Название меняется и в сообщении повару (переводится на вьетнамский автоматически). Единицу изменить нельзя.</div>
              <div className="flex gap-2">
                <Btn className="!min-h-9 flex-1 !text-sm" onClick={saveName} disabled={saving}>{saving ? 'Сохраняем…' : 'Сохранить'}</Btn>
                <Btn kind="ghost" className="!min-h-9 !text-sm" onClick={() => setEdit(null)}>Отмена</Btn>
              </div>
            </div>
          )}
          {warn && <div className="rounded-chip bg-accent-soft px-3 py-2 text-sm font-bold text-accent-dark">{warn}</div>}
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
