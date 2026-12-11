import { nowDanang } from '../_shared/dates.ts';
import { statusLabel } from '../_shared/order-i18n.ts';
import { keyboardConfirmed, keyboardNew, keyboardNone } from '../_shared/order-text.ts';

export interface StatusInfo {
  order_number: string;
  status: string;
  lang: string | null;
  status_changed_by: string | null;
  status_changed_at: string | null;
}

/** Кто сменил статус: ник Telegram → «@ник», email/пусто → «админка». */
const who = (by: string | null) => (by && !by.includes('@') ? '@' + by : by ? by.split('@')[0] : 'админка');

/**
 * Строка статуса и кнопки сообщения заказа по ТЕКУЩЕМУ статусу (как их ставят tg-webhook / tg-resend / restore-order):
 * new — без строки, «✅ Подтвердить / ❌ Отклонить»; confirmed — «Подтверждён» (или «Восстановлен», если последним был restore), «↩️ Отменить»;
 * delivered — «Подтверждён», без кнопок (отменить доставленный нельзя); cancelled — «Отменён», без кнопок.
 */
export function statusView(o: StatusInfo, restored: boolean) {
  const at = o.status_changed_at ? nowDanang(new Date(o.status_changed_at)) : null;
  const line = (label: string) => `${label} — ${who(o.status_changed_by)}${at ? `, ${at}` : ''}`;
  switch (o.status) {
    case 'new':
      return { line: undefined, keyboard: keyboardNew(o.order_number) };
    case 'confirmed':
      return { line: line(statusLabel(restored ? 'restored' : 'confirmed', o.lang)), keyboard: keyboardConfirmed(o.order_number) };
    case 'delivered':
      return { line: line(statusLabel('confirmed', o.lang)), keyboard: keyboardNone };
    default:
      return { line: line(statusLabel('cancelled', o.lang)), keyboard: keyboardNone };
  }
}
