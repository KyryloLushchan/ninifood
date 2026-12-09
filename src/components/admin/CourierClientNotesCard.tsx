'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminDb } from '@/lib/admin/client';
import { ruError } from '@/lib/admin/errors';
import { Btn, Card, Err, inputCls } from './ui';
import { useReadOnly } from './role';

interface Note {
  nick: string;
  note: string;
}

const ERR: Record<string, string> = {
  forbidden: 'Нет прав на изменение заметок.',
  bad_nick: 'Ник Telegram — латиница, цифры и «_», от 3 до 32 символов.',
  bad_note: 'Заметка — от 1 до 300 символов.',
};

/**
 * «Постоянная заметка курьеру по клиенту»: @ник → текст. Строка «📌 …» в точке этого клиента каждый день, во всех его заказах
 * (отчёт Orders и маршрут курьера; в режиме VI — перевод на вьетнамский). Запись — RPC `admin_set_courier_client_note` (is_admin()); viewer только видит.
 */
export function CourierClientNotesCard() {
  const readOnly = useReadOnly();
  const [list, setList] = useState<Note[] | null>(null);
  const [nick, setNick] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmNick, setConfirmNick] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await adminDb.from('client_courier_notes').select('nick, note').order('nick');
    if (error) setError(ruError(error.message));
    else setList((data ?? []) as Note[]);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (n: string, t: string) => {
    const { error } = await adminDb.rpc('admin_set_courier_client_note', { p_nick: n, p_note: t });
    if (error) {
      const code = Object.keys(ERR).find((c) => error.message.includes(c));
      setError(code ? ERR[code] : ruError(error.message));
      return false;
    }
    return true;
  };

  const add = async () => {
    const t = text.trim();
    if (!nick.trim()) return setError('Укажите ник Telegram клиента.');
    if (t.length < 1 || t.length > 300) return setError('Заметка — от 1 до 300 символов.');
    setError('');
    setBusy(true);
    const ok = await save(nick, t);
    setBusy(false);
    if (!ok) return;
    setNick('');
    setText('');
    void load();
  };

  const remove = async (n: string) => {
    if (confirmNick !== n) return setConfirmNick(n); // удаление — вторым нажатием
    setConfirmNick(null);
    setError('');
    if (await save(n, '')) void load();
  };

  return (
    <Card className="flex flex-col gap-3">
      <div>
        <div className="text-[15px] font-extrabold">Заметка курьеру по клиенту (постоянная)</div>
        <div className="text-[13px] text-ink-muted">Строка «📌 …» в точке этого клиента каждый день, во всех его заказах (отчёт Orders и маршрут курьера; для курьера-вьетнамца — в переводе). Порции и заказы не меняются.</div>
      </div>
      {!list ? (
        <div className="text-sm text-ink-muted">Загрузка…</div>
      ) : list.length === 0 ? (
        <div className="text-sm text-ink-muted">Заметок нет.</div>
      ) : (
        list.map((n) => (
          <div key={n.nick} className="flex items-center justify-between gap-2 rounded-chip bg-bg px-3 py-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-ink-muted">@{n.nick}</div>
              <div className="break-words text-[15px] font-bold">📌 {n.note}</div>
            </div>
            {!readOnly && (
              <Btn kind={confirmNick === n.nick ? 'danger' : 'ghost'} className="min-h-9 flex-none px-3 text-sm" onClick={() => void remove(n.nick)}>
                {confirmNick === n.nick ? 'Точно удалить?' : 'Удалить'}
              </Btn>
            )}
          </div>
        ))
      )}
      {!readOnly && (
        <div className="flex flex-col gap-2">
          <input className={inputCls} placeholder="@ник клиента" maxLength={64} autoCapitalize="none" autoCorrect="off" value={nick} onChange={(e) => setNick(e.target.value)} />
          <input className={inputCls} placeholder="Текст заметки" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
          <Btn onClick={add} disabled={busy || !nick.trim() || !text.trim()}>{busy ? 'Сохраняем…' : 'Добавить / изменить заметку'}</Btn>
        </div>
      )}
      <Err>{error}</Err>
    </Card>
  );
}
