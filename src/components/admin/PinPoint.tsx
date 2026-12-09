'use client';

import { useState } from 'react';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/supabase';
import { adminDb } from '@/lib/admin/client';
import { clientOrders, openDays, todayWarnings, type ClientOrder } from '@/lib/admin/today';
import { Btn, Err, inputCls, Warn } from './ui';
import { Modal } from './PortionsEditor';

export interface PointOrder {
  id: string;
  order_number: string;
  address: string;
  lat: number | null;
  lng: number | null;
  status: string;
  order_days: { delivery_date: string; delivered?: boolean }[];
}

const ERR: Record<string, string> = {
  not_found: 'Не нашёл координаты в Дананге. Вставьте ссылку Google Maps с точкой или «lat, lng», например 16.0544, 108.2478.',
  forbidden: 'Нет прав.',
  order_not_active: 'Заказ не активен (отменён или доставлен).',
  no_future_days: 'У заказа нет недоставленных дней с сегодняшнего.',
  other_client: 'Выбранный заказ принадлежит другому клиенту.',
  other_address: 'У другого заказа клиента уже другой адрес — обновите страницу.',
  bad_point: 'Точка вне Дананга.',
  no_changes: 'Эта точка уже стоит в заказе.',
};

export const mapHref = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

/**
 * «📍 Указать точку» (нет координат) / «📍 Изменить точку» (есть, но неверная): ссылка Google Maps (в т.ч. maps.app.goo.gl из «Поделиться»)
 * или «lat, lng». Галочка — те же координаты у других активных заказов клиента с тем же адресом. Сохранение — edge-функция `change-point`
 * (RPC с is_admin(): журнал, сброс point_diff_m, профиль клиента, ответ в Orders). Показывать только админу (viewer — нет, решает вызывающий).
 */
export function PinPoint({ o, onSaved, onNotice }: { o: PointOrder; onSaved: () => void; onNotice?: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [others, setOthers] = useState<ClientOrder[]>([]);
  const [useOthers, setUseOthers] = useState(true);
  const days = openDays({ order_days: o.order_days.map((d) => ({ delivery_date: d.delivery_date, delivered: d.delivered === true })) });
  const hasPoint = o.lat != null && o.lng != null;

  if (!['new', 'confirmed'].includes(o.status) || days.length === 0) return null;

  const chosen = useOthers ? others : [];
  const warnings = todayWarnings([...days, ...chosen.flatMap((x) => x.days)]);

  const start = async () => {
    setValue('');
    setError('');
    setUseOthers(true);
    setOthers([]);
    setOpen(true);
    const list = await clientOrders(o.id);
    setOthers(list.filter((x) => x.address.trim() === o.address.trim()));
  };
  const close = () => {
    if (!busy) setOpen(false);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await adminDb.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/change-point`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ id: o.id, input: value.trim(), also: chosen.map((x) => x.id) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        setError(ERR[body.code] ?? 'Не удалось сохранить точку. Попробуйте ещё раз.');
        return;
      }
      setOpen(false);
      onNotice?.(
        `Точка на карте ${hasPoint ? 'изменена' : 'указана'}: ${(body.orders as { order_number: string }[]).map((x) => x.order_number).join(', ')}.` +
          (body.telegram === 'failed' ? ' Сообщение в Telegram отправить не удалось.' : ''),
      );
      onSaved();
    } catch {
      setError('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {hasPoint ? (
        <Btn kind="ghost" className="!min-h-9 !px-3 !text-sm" onClick={(e) => { e.stopPropagation(); void start(); }}>
          📍 Изменить точку
        </Btn>
      ) : (
        <Btn kind="outline" className="mt-2 !min-h-9 w-full !px-3 !text-sm" onClick={(e) => { e.stopPropagation(); void start(); }}>
          📍 Указать точку (нет координат)
        </Btn>
      )}
      {open && (
        <Modal title={`Точка на карте ${o.order_number}`} onClose={close}>
          <div className="flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="text-sm">
              <div className="text-ink-muted">{o.address}</div>
              {hasPoint ? (
                <a href={mapHref(o.lat!, o.lng!)} target="_blank" rel="noreferrer">Сейчас: открыть точку на карте →</a>
              ) : (
                <div className="font-bold text-danger">Сейчас точки нет — заказ не попадает в рейсы курьера.</div>
              )}
            </div>
            <div className="text-[13px] font-bold text-ink-2">Ссылка Google Maps («Поделиться» → maps.app.goo.gl/…) или «lat, lng»</div>
            <input
              className={inputCls}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="https://maps.app.goo.gl/… или 16.0544, 108.2478"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
            />
            {others.length > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={useOthers} onChange={(e) => setUseOthers(e.target.checked)} />
                <span>
                  Та же точка для других активных заказов клиента с этим адресом: <b>{others.map((x) => x.order_number).join(', ')}</b>
                </span>
              </label>
            )}
            <Warn items={warnings} />
            <Err>{error}</Err>
            <div className="flex gap-2">
              <Btn className="flex-1" disabled={busy || !value.trim()} onClick={save}>{busy ? 'Ищем…' : 'Сохранить точку'}</Btn>
              <Btn kind="ghost" onClick={close}>Отмена</Btn>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
