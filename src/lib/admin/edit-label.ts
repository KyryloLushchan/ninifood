import { fmtMoney } from '@/lib/format';
import { formatPhone } from '@/lib/phone';
import { ddmm } from '@/lib/dates';

/** Запись журнала правок заказа (`order_edits`). */
export interface Edit {
  id: number;
  created_at: string;
  created_by_email: string | null;
  kind: string;
  changes: Record<string, any> | any[];
  old_portions: number;
  new_portions: number;
  old_total: number;
  new_total: number;
}

const v = (s: unknown) => (typeof s === 'string' && s.trim() ? s.trim() : '—');
const cut = (s: unknown, n = 80) => {
  const t = v(s);
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const day = (iso: unknown) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? ddmm(iso) : '—');
const phone = (p: unknown) => (typeof p === 'string' && p.trim() ? formatPhone(p) : '—');

/** Понятная строка журнала по виду правки (без технических полей). */
export function editLabel(x: Edit): string {
  const c = (Array.isArray(x.changes) ? {} : x.changes ?? {}) as Record<string, any>;
  switch (x.kind) {
    case 'address': {
      const parts: string[] = [];
      const addrChanged = c.address_changed ?? v(c.address_from) !== v(c.address_to);
      if (addrChanged) parts.push(`адрес: ${cut(c.address_from)} → ${cut(c.address_to)}`);
      if ('hotel_from' in c && v(c.hotel_from) !== v(c.hotel_to)) parts.push(`отель: ${cut(c.hotel_from, 40)} → ${cut(c.hotel_to, 40)}`);
      if ('comment_from' in c && v(c.comment_from) !== v(c.comment_to)) parts.push(`комментарий: ${cut(c.comment_from, 40)} → ${cut(c.comment_to, 40)}`);
      return parts.join('; ') || 'адрес без изменений';
    }
    case 'point':
      return c.lat_from == null ? 'точка на карте указана' : 'точка на карте изменена';
    case 'telegram': {
      const parts: string[] = [];
      if (v(c.telegram_from) !== v(c.telegram_to)) parts.push(`Telegram: ${v(c.telegram_from)} → ${v(c.telegram_to)}`);
      if (v(c.phone_from) !== v(c.phone_to)) parts.push(`телефон: ${phone(c.phone_from)} → ${phone(c.phone_to)}`);
      return parts.join('; ') || 'контакты без изменений';
    }
    case 'courier_note':
      return c.note_to ? `комментарий курьеру на ${day(c.date)}: ${cut(c.note_to)}` : `комментарий курьеру на ${day(c.date)} удалён`;
    case 'restore':
      return 'восстановлен из отмены (→ подтверждён)';
    case 'taxi':
      return c.taxi_to ? 'отмечен «Такси»' : 'снят «Такси»';
    case 'move_day':
      return `перенос дня: ${day(c.date_from)} → ${day(c.date_to)}`;
    default: {
      const days = Array.isArray(x.changes) ? (x.changes as { date?: string; old?: number; new?: number }[]).map((d) => `${day(d.date)}: ${d.old} → ${d.new}`).join(', ') : '';
      return `порции ${x.old_portions} → ${x.new_portions}${days ? ` (${days})` : ''}, ${fmtMoney(x.old_total)} → ${fmtMoney(x.new_total)}`;
    }
  }
}
