// Тексты сообщения о заказе в группе Orders и уведомлений по заказу — на языке заказа (orders.lang: ru/ua/en (vi → en); нет языка — ru).
// Кнопки управления (✅ Подтвердить / ❌ Отклонить / ↩️ Отменить) и отчёты курьеру/кухне — по-русски, здесь их нет.
import { dayOfWeek } from './dates.ts';

export type OrderLang = 'ru' | 'ua' | 'en';
export const orderLang = (l: string | null | undefined): OrderLang => (l === 'ua' || l === 'en' ? l : l === 'vi' ? 'en' : 'ru');

interface Dict {
  wd: string[];
  title: string;
  type: string;
  once: string;
  /** Подписка: n дней (n ≤ 5) / с допами. */
  sub: (n: number) => string;
  subExtra: (n: number) => string;
  days: string;
  /** Слово перед временем доставки в строке дней: «— доставка 13:00–16:00». */
  deliveryWord: string;
  portions: (qty: number, total: number) => string;
  /** Порции разные по дням: list — «Чт 1 · Пт 1 · Сб 2», t — сумма. */
  portionsByDay: (list: string, total: number) => string;
  cutlery: string;
  lunches: string;
  discount: (p: number | undefined) => string;
  delivery: string;
  total: string;
  payQr: string;
  payOther: string;
  payCash: string;
  telegram: string;
  open: string;
  address: string;
  map: string;
  /** Предупреждение в Orders: у заказа нет координат (ссылка/адрес не удалось превратить в точку). */
  noPoint: string;
  /** Точка на карте может быть смещена относительно отеля (адресная запись вместо заведения). */
  pointDoubt: (m: number) => string;
  hotel: string;
  comment: string;
  confirmed: string;
  cancelled: string;
  rejected: string;
  /** Заказ восстановлен из отмены (строка статуса и уведомление). */
  restored: string;
  thanks: string;
  /** Уведомления по заказу. */
  portionsChanged: (n: string, a: number, b: number, money: string) => string;
  surcharge: string;
  refund: string;
  noSurcharge: string;
  addressChanged: (n: string, from: string, to: string) => string;
  /** Правки из админки без смены адреса (отель/комментарий), точки, контактов и комментария курьеру. Тексты аргументов уже экранированы. */
  phone: string;
  detailsChanged: (n: string, lines: string[]) => string;
  pointChanged: (n: string, map: string) => string;
  contactChanged: (n: string, lines: string[]) => string;
  courierNoteSet: (n: string, day: string, note: string) => string;
  courierNoteDeleted: (n: string, day: string) => string;
}

const D: Record<OrderLang, Dict> = {
  ru: {
    wd: ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'],
    title: 'Заказ',
    type: 'Тип',
    once: 'Разовый',
    sub: (n) => `Подписка ${n} дн.`,
    subExtra: (n) => `Подписка 5 дн. + ${n - 5} доп. (всего ${n})`,
    days: 'Дни',
    deliveryWord: 'доставка',
    portions: (q, t) => `Порций: <b>${q} в день</b> (всего ${t})`,
    portionsByDay: (l, t) => `Порций: ${l}, всего <b>${t}</b>`,
    cutlery: 'Приборы: да',
    lunches: 'Обеды',
    discount: (p) => `Скидка ${p}%`,
    delivery: 'Доставка',
    total: 'Итого',
    payQr: 'Оплата: QR (скриншот приложен)',
    payOther: 'Оплата: другой способ (скриншот приложен)',
    payCash: 'Оплата: наличными — к получению:',
    telegram: 'Telegram',
    open: 'открыть',
    address: 'Адрес',
    map: 'Карта',
    noPoint: '⚠️ адрес без точки на карте — проверьте',
    pointDoubt: (m) => `⚠️ точка на карте под вопросом: отель найден в ~${m} м от неё — проверьте`,
    hotel: 'Отель',
    comment: 'Комментарий',
    confirmed: '✅ Подтверждён',
    cancelled: '❌ Отменён',
    rejected: '❌ Отклонён',
    restored: '♻️ Восстановлен',
    thanks: 'Спасибо за заказ! 🙏',
    portionsChanged: (n, a, b, m) => `✏️ Изменён заказ ${n}: ${a} → ${b} порций, ${m}`,
    surcharge: 'доплата',
    refund: 'возврат',
    noSurcharge: 'без доплаты',
    addressChanged: (n, f, t) => `📍 Изменён адрес ${n}: ${f} → ${t}`,
    phone: 'Телефон',
    detailsChanged: (n, l) => `✏️ Изменены данные доставки ${n}:\n${l.join('\n')}`,
    pointChanged: (n, m) => `📍 Изменена точка на карте ${n}: ${m}`,
    contactChanged: (n, l) => `👤 Изменены контакты ${n}:\n${l.join('\n')}`,
    courierNoteSet: (n, d, t) => `📝 Комментарий курьеру ${n} на ${d}: ${t}`,
    courierNoteDeleted: (n, d) => `📝 Комментарий курьеру ${n} на ${d} удалён`,
  },
  ua: {
    wd: ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'],
    title: 'Замовлення',
    type: 'Тип',
    once: 'Разове',
    sub: (n) => `Підписка ${n} дн.`,
    subExtra: (n) => `Підписка 5 дн. + ${n - 5} дод. (всього ${n})`,
    days: 'Дні',
    deliveryWord: 'доставка',
    portions: (q, t) => `Порцій: <b>${q} на день</b> (разом ${t})`,
    portionsByDay: (l, t) => `Порцій: ${l}, разом <b>${t}</b>`,
    cutlery: 'Прибори: так',
    lunches: 'Обіди',
    discount: (p) => `Знижка ${p}%`,
    delivery: 'Доставка',
    total: 'Разом',
    payQr: 'Оплата: QR (скріншот додано)',
    payOther: 'Оплата: інший спосіб (скріншот додано)',
    payCash: 'Оплата: готівкою — до отримання:',
    telegram: 'Telegram',
    open: 'відкрити',
    address: 'Адреса',
    map: 'Мапа',
    noPoint: '⚠️ адреса без точки на мапі — перевірте',
    pointDoubt: (m) => `⚠️ точка на мапі під питанням: готель знайдено за ~${m} м від неї — перевірте`,
    hotel: 'Готель',
    comment: 'Коментар',
    confirmed: '✅ Підтверджено',
    cancelled: '❌ Скасовано',
    rejected: '❌ Відхилено',
    restored: '♻️ Відновлено',
    thanks: 'Дякуємо за замовлення! 🙏',
    portionsChanged: (n, a, b, m) => `✏️ Змінено замовлення ${n}: ${a} → ${b} порцій, ${m}`,
    surcharge: 'доплата',
    refund: 'повернення',
    noSurcharge: 'без доплати',
    addressChanged: (n, f, t) => `📍 Змінено адресу ${n}: ${f} → ${t}`,
    phone: 'Телефон',
    detailsChanged: (n, l) => `✏️ Змінено дані доставки ${n}:\n${l.join('\n')}`,
    pointChanged: (n, m) => `📍 Змінено точку на мапі ${n}: ${m}`,
    contactChanged: (n, l) => `👤 Змінено контакти ${n}:\n${l.join('\n')}`,
    courierNoteSet: (n, d, t) => `📝 Коментар кур'єру ${n} на ${d}: ${t}`,
    courierNoteDeleted: (n, d) => `📝 Коментар кур'єру ${n} на ${d} видалено`,
  },
  en: {
    wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    title: 'Order',
    type: 'Type',
    once: 'One-time',
    sub: (n) => `Subscription ${n} days`,
    subExtra: (n) => `Subscription 5 days + ${n - 5} extra (${n} total)`,
    days: 'Days',
    deliveryWord: 'delivery',
    portions: (q, t) => `Portions: <b>${q} per day</b> (${t} total)`,
    portionsByDay: (l, t) => `Portions: ${l}, <b>${t}</b> total`,
    cutlery: 'Cutlery: yes',
    lunches: 'Lunches',
    discount: (p) => `Discount ${p}%`,
    delivery: 'Delivery',
    total: 'Total',
    payQr: 'Payment: QR (screenshot attached)',
    payOther: 'Payment: other method (screenshot attached)',
    payCash: 'Payment: cash — to collect:',
    telegram: 'Telegram',
    open: 'open',
    address: 'Address',
    map: 'Map',
    noPoint: '⚠️ address has no map point — please check',
    pointDoubt: (m) => `⚠️ map point is doubtful: the hotel was found ~${m} m away — please check`,
    hotel: 'Hotel',
    comment: 'Comment',
    confirmed: '✅ Confirmed',
    cancelled: '❌ Cancelled',
    rejected: '❌ Rejected',
    restored: '♻️ Restored',
    thanks: 'Thank you for your order! 🙏',
    portionsChanged: (n, a, b, m) => `✏️ Order ${n} changed: ${a} → ${b} portions, ${m}`,
    surcharge: 'surcharge',
    refund: 'refund',
    noSurcharge: 'no surcharge',
    addressChanged: (n, f, t) => `📍 Address changed ${n}: ${f} → ${t}`,
    phone: 'Phone',
    detailsChanged: (n, l) => `✏️ Delivery details changed ${n}:\n${l.join('\n')}`,
    pointChanged: (n, m) => `📍 Map point changed ${n}: ${m}`,
    contactChanged: (n, l) => `👤 Contacts changed ${n}:\n${l.join('\n')}`,
    courierNoteSet: (n, d, t) => `📝 Note for the courier ${n} on ${d}: ${t}`,
    courierNoteDeleted: (n, d) => `📝 Note for the courier ${n} on ${d} removed`,
  },
};

export const dict = (lang: string | null | undefined): Dict => D[orderLang(lang)];

/** «Сб 24.10» / «Sat 24.10» / «T7 24.10» на языке заказа. */
export const dayLabel = (iso: string, lang: string | null | undefined) => `${dict(lang).wd[dayOfWeek(iso)]} ${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Статус в сообщении заказа: confirmed / cancelled (отмена подтверждённого) / rejected (отказ новому). */
export const statusLabel = (kind: 'confirmed' | 'cancelled' | 'rejected' | 'restored', lang: string | null | undefined) => dict(lang)[kind];

/** Часть уведомления об изменении порций: «доплата 20 000 ₫» / «возврат −20 000 ₫» / «без доплаты». */
export const diffLine = (diff: number, moneyText: string, lang: string | null | undefined) => {
  const d = dict(lang);
  return diff > 0 ? `${d.surcharge} ${moneyText}` : diff < 0 ? `${d.refund} ${moneyText}` : d.noSurcharge;
};
