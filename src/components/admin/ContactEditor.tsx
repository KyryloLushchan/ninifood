'use client';

import { useEffect, useRef, useState } from 'react';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/supabase';
import { labelShort } from '@/lib/dates';
import { formatDigits, formatPhone, parsePhoneInput, PHONE_DIGITS, PHONE_PREFIX } from '@/lib/phone';
import { adminDb, type AdminOrder } from '@/lib/admin/client';
import { tgLabel } from '@/lib/admin/telegram-link';
import { clientOrders, openDays, todayWarnings, type ClientOrder } from '@/lib/admin/today';
import { Btn, Err, inputCls, Label, Warn } from './ui';
import { Modal } from './PortionsEditor';

const ERR: Record<string, string> = {
  forbidden: 'Нет прав на изменение заказа.',
  not_found: 'Заказ не найден (возможно, удалён).',
  order_not_active: 'Заказ не активен (отменён или доставлен).',
  no_future_days: 'У заказа нет недоставленных дней с сегодняшнего.',
  other_client: 'Выбранный заказ принадлежит другому клиенту.',
  bad_nick: 'Ник Telegram — латиница, цифры и «_», от 4 до 32 символов.',
  bad_phone: `Телефон — ${PHONE_DIGITS} цифр после ${PHONE_PREFIX}.`,
  no_changes: 'Ничего не изменилось.',
};

/** Ник без @ и t.me/ (как вводит админ). */
const bareNick = (s: string) => s.trim().replace(/^https?:\/\/(www\.)?t\.me\//i, '').replace(/^t\.me\//i, '').replace(/^@/, '');
const NICK_RE = /^[A-Za-z0-9_]{4,32}$/;
/** «+84901234567» → «901234567» (иначе пусто). */
const storedDigits = (p: string | null) => /^\+84(\d{9})$/.exec((p ?? '').trim())?.[1] ?? '';

const NOTE_MSG: Record<string, string> = {
  moved: 'перенесена на новый ник/телефон',
  kept: 'осталась на прежнем нике/телефоне — у него ещё есть активные заказы',
  conflict: 'НЕ перенесена: у нового ника/телефона уже есть своя заметка (её не трогали) — проверьте в Настройках',
};

/**
 * «Изменить ник / телефон»: поле ника и телефона (+84 и 9 цифр), галочка «ко всем активным заказам клиента» (по умолчанию вкл.),
 * окно подтверждения. Сохранение — edge-функция `change-contact` (RPC с is_admin(): заказы, профиль клиента, журнал, перенос заметок курьеру/кухне, ответ в Orders).
 */
export function ContactEditor({ o, onChanged, onNotice }: { o: AdminOrder; onChanged: () => void; onNotice?: (s: string) => void }) {
  const mine = openDays(o);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [nick, setNick] = useState('');
  const [digits, setDigits] = useState('');
  const [others, setOthers] = useState<ClientOrder[]>([]);
  const [useOthers, setUseOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirm) cancelRef.current?.focus();
  }, [confirm]);

  if (!['new', 'confirmed'].includes(o.status) || mine.length === 0) return null;

  const oldNick = bareNick(o.telegram);
  const oldDigits = storedDigits(o.phone);
  const nickChanged = bareNick(nick) !== oldNick;
  const phoneChanged = digits !== oldDigits && digits.length > 0;
  const nickOk = !nickChanged || NICK_RE.test(bareNick(nick));
  const phoneOk = !phoneChanged || digits.length === PHONE_DIGITS;
  const valid = (nickChanged || phoneChanged) && nickOk && phoneOk;
  const chosen = useOthers ? others : [];
  const targets = [{ id: o.id, order_number: o.order_number, days: mine }, ...chosen];
  const newPhone = `${PHONE_PREFIX}${digits}`;

  const start = async () => {
    setNick(oldNick);
    setDigits(oldDigits);
    setUseOthers(true);
    setOthers([]);
    setError('');
    setConfirm(false);
    setOpen(true);
    setOthers(await clientOrders(o.id));
  };
  const close = () => {
    if (busy) return;
    setOpen(false);
    setConfirm(false);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await adminDb.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/change-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({
          id: o.id,
          ...(nickChanged ? { telegram: `@${bareNick(nick)}` } : {}),
          ...(phoneChanged ? { phone: newPhone } : {}),
          also: chosen.map((x) => x.id),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        setConfirm(false);
        setError(ERR[body.code] ?? 'Не удалось изменить контакты. Попробуйте ещё раз.');
        return;
      }
      setOpen(false);
      setConfirm(false);
      const notes: string[] = [];
      if (body.notes?.courier) notes.push(`Заметка курьеру ${NOTE_MSG[body.notes.courier] ?? body.notes.courier}.`);
      if (body.notes?.kitchen) notes.push(`Заметка кухне ${NOTE_MSG[body.notes.kitchen] ?? body.notes.kitchen}.`);
      onNotice?.(
        [`Контакты изменены: ${(body.orders as { order_number: string }[]).map((x) => x.order_number).join(', ')}.`, ...notes, body.telegram === 'failed' ? 'Сообщение в Telegram отправить не удалось.' : '']
          .filter(Boolean)
          .join(' '),
      );
      onChanged();
    } catch {
      setConfirm(false);
      setError('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={() => void start()}>
        👤 Ник / телефон
      </Btn>
      {open && !confirm && (
        <Modal title={`Контакты ${o.order_number}`} onClose={close}>
          <div className="flex flex-col gap-3">
            <div>
              <Label>Telegram</Label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-ink-muted">@</span>
                <input
                  className={`${inputCls} pl-7`}
                  value={nick}
                  onChange={(e) => setNick(bareNick(e.target.value))}
                  placeholder="nickname"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={64}
                />
              </div>
              {!nickOk && <div className="mt-1 text-xs font-bold text-danger">{ERR.bad_nick}</div>}
            </div>
            <div>
              <Label>Телефон</Label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-ink-muted">{PHONE_PREFIX}</span>
                <input
                  className={`${inputCls} pl-12`}
                  value={formatDigits(digits)}
                  onChange={(e) => setDigits(parsePhoneInput(e.target.value).digits)}
                  placeholder="90 123 45 67"
                  type="tel"
                  inputMode="tel"
                />
              </div>
              {!phoneOk && <div className="mt-1 text-xs font-bold text-danger">{ERR.bad_phone}</div>}
              {!o.phone && <div className="mt-1 text-xs text-ink-muted">Сейчас телефона нет — пустое поле оставит как есть.</div>}
            </div>
            {others.length > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={useOthers} onChange={(e) => setUseOthers(e.target.checked)} />
                <span>
                  Применить ко всем активным заказам этого клиента: <b>{others.map((x) => x.order_number).join(', ')}</b>
                </span>
              </label>
            )}
            <div className="text-xs text-ink-muted">
              Постоянные заметки курьеру и кухне по этому клиенту перейдут на новый ник/телефон (если у нового уже есть своя — не трогаем). Курьер увидит новый ник в маршруте (до 16:00 сегодня).
            </div>
            <Warn items={todayWarnings(targets.flatMap((t) => t.days))} />
            <Err>{error}</Err>
            <div className="flex gap-2">
              <Btn className="flex-1" disabled={!valid} onClick={() => setConfirm(true)}>Сохранить</Btn>
              <Btn kind="ghost" onClick={close}>Закрыть</Btn>
            </div>
          </div>
        </Modal>
      )}
      {open && confirm && (
        <Modal title="Подтвердите изменение контактов" onClose={close}>
          <div
            className="flex flex-col gap-3"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          >
            <div className="text-sm leading-relaxed">
              {nickChanged && (
                <div>
                  Telegram: <span className="text-ink-muted">{tgLabel(o.telegram)}</span> → <b>@{bareNick(nick)}</b>
                </div>
              )}
              {phoneChanged && (
                <div>
                  Телефон: <span className="text-ink-muted">{o.phone ? formatPhone(o.phone) : '—'}</span> → <b>{formatPhone(newPhone)}</b>
                </div>
              )}
              <ul className="mt-2 list-disc pl-5">
                {targets.map((t) => (
                  <li key={t.id}>
                    <b>{t.order_number}</b>: {t.days.map((d) => labelShort(d, 'ru')).join(', ')}
                  </li>
                ))}
              </ul>
              <div className="mt-1 text-ink-muted">В группу Orders уйдёт ответ на сообщение каждого заказа.</div>
            </div>
            <div className="flex gap-2">
              <button ref={cancelRef} type="button" autoFocus onClick={close} className="min-h-11 flex-1 rounded-md2 border-2 border-accent px-4 text-[15px] font-extrabold text-accent">
                Отмена
              </button>
              <Btn kind="ghost" disabled={busy} onClick={save}>{busy ? 'Сохраняем…' : 'Подтвердить'}</Btn>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
