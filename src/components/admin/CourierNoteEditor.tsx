'use client';

import { useState } from 'react';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/supabase';
import { labelShort, todayISO } from '@/lib/dates';
import { adminDb, type AdminOrder } from '@/lib/admin/client';
import { ruError } from '@/lib/admin/errors';
import { todayWarnings } from '@/lib/admin/today';
import { Btn, Err, Label, Warn } from './ui';
import { Modal } from './PortionsEditor';

const ERR: Record<string, string> = {
  forbidden: 'Нет прав на изменение заказа.',
  not_found: 'День не найден (возможно, заказ удалён).',
  order_not_active: 'Заказ не активен (отменён или доставлен).',
  day_locked: 'Этот день уже доставлен или прошёл.',
  bad_note: 'Комментарий — до 500 символов.',
  no_changes: 'Комментарий не изменился.',
};

interface DayNote {
  id: number;
  delivery_date: string;
  courier_note: string | null;
}

/**
 * «📝 Комментарий курьеру» на один день доставки (как кнопка «📝» у точки в группе Courier): выбор дня, текст, «Удалить».
 * Сохранение — edge-функция `courier-note` (RPC с is_admin(): order_days.courier_note, журнал; правка уже опубликованной точки в Courier; ответ в Orders).
 */
export function CourierNoteEditor({ o, onChanged, onNotice }: { o: AdminOrder; onChanged: () => void; onNotice?: (s: string) => void }) {
  const today = todayISO();
  const open_ = o.order_days.filter((d) => !d.delivered && d.delivery_date >= today).sort((a, b) => a.delivery_date.localeCompare(b.delivery_date));
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<DayNote[]>([]);
  const [dayId, setDayId] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!['new', 'confirmed'].includes(o.status) || open_.length === 0) return null;

  const cur = days.find((d) => d.id === dayId) ?? null;
  const pick = (list: DayNote[], id: number) => {
    setDayId(id);
    setText(list.find((d) => d.id === id)?.courier_note ?? '');
    setError('');
  };

  const start = async () => {
    setError('');
    setDays([]);
    setDayId(null);
    setText('');
    setOpen(true);
    const { data, error } = await adminDb
      .from('order_days')
      .select('id, delivery_date, courier_note')
      .eq('order_id', o.id)
      .eq('delivered', false)
      .gte('delivery_date', today)
      .order('delivery_date');
    if (error) return setError(ruError(error.message));
    const list = (data ?? []) as DayNote[];
    setDays(list);
    if (list.length) pick(list, list[0].id);
  };
  const close = () => {
    if (!busy) setOpen(false);
  };

  const save = async (note: string) => {
    if (!cur) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await adminDb.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/courier-note`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ day_id: cur.id, note }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        setError(ERR[body.code] ?? 'Не удалось сохранить комментарий. Попробуйте ещё раз.');
        return;
      }
      setOpen(false);
      onNotice?.(
        `${o.order_number}, ${labelShort(cur.delivery_date, 'ru')}: комментарий курьеру ${body.note ? 'сохранён' : 'удалён'}.` +
          (body.courier > 0 ? ' Точка в группе Courier обновлена.' : body.courier_failed ? ' Группу Courier обновить не удалось — напишите курьеру сам.' : ' Маршрут ещё не опубликован — комментарий попадёт в точку при публикации.') +
          (body.telegram === 'failed' ? ' Сообщение в Orders отправить не удалось.' : ''),
      );
      onChanged();
    } catch {
      setError('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  const changed = cur !== null && text.trim() !== (cur.courier_note ?? '').trim();

  return (
    <>
      <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => void start()}>
        📝 Комментарий курьеру
      </Btn>
      {open && (
        <Modal title={`Комментарий курьеру ${o.order_number}`} onClose={close}>
          <div className="flex flex-col gap-3">
            <div>
              <Label>День доставки</Label>
              <div className="flex flex-wrap gap-2">
                {days.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => pick(days, d.id)}
                    className={`min-h-11 rounded-chip border px-3 text-sm font-bold ${d.id === dayId ? 'border-accent bg-accent text-white' : 'border-line bg-card text-ink'}`}
                  >
                    {labelShort(d.delivery_date, 'ru')}
                    {d.delivery_date === today ? ' · сегодня' : ''}
                    {d.courier_note ? ' 📝' : ''}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label>Текст для курьера (видит в точке маршрута)</Label>
              <textarea
                className="min-h-24 w-full rounded-chip border border-line bg-card px-3 py-2 text-base text-ink placeholder:text-ink-muted/60 focus:border-accent"
                value={text}
                maxLength={500}
                onChange={(e) => setText(e.target.value)}
                placeholder="например: позвонить за 10 минут, оставить у охраны"
              />
            </div>
            <Warn items={cur ? todayWarnings([cur.delivery_date]) : []} />
            <Err>{error}</Err>
            <div className="flex flex-wrap gap-2">
              <Btn className="flex-1" disabled={busy || !changed || !text.trim()} onClick={() => void save(text)}>{busy ? 'Сохраняем…' : 'Сохранить'}</Btn>
              {cur?.courier_note && (
                <Btn kind="danger" disabled={busy} onClick={() => void save('')}>Удалить</Btn>
              )}
              <Btn kind="ghost" onClick={close}>Закрыть</Btn>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
