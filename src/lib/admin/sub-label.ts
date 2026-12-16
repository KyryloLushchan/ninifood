/** «Подписка 5 дн.» или «Подписка 5 дн. + 2 доп. (всего 7)» — как в сообщениях в Telegram. */
export const subLabel = (n: number) => (n <= 5 ? `Подписка ${n} дн.` : `Подписка 5 дн. + ${n - 5} доп. (всего ${n})`);

/** Порции заказа по дням: одинаково — «× N», разные — «· порции 1·1·2·1 = 5». */
export const qtyLabel = (days: { delivery_date: string; qty: number }[], fallback: number): string => {
  const list = [...days].sort((a, b) => a.delivery_date.localeCompare(b.delivery_date)).map((d) => d.qty);
  if (new Set(list).size <= 1) return `× ${list[0] ?? fallback}`;
  return `· порции ${list.join('·')} = ${list.reduce((n, q) => n + q, 0)}`;
};

/** Для списка подписок: одинаково — «N порц./день», разные — «M порц. (по дням разные)». */
export const perDayLabel = (days: { qty: number }[], fallback: number): string => {
  const list = days.map((d) => d.qty);
  if (new Set(list).size <= 1) return `${list[0] ?? fallback} порц./день`;
  return `${list.reduce((n, q) => n + q, 0)} порц. (по дням разные)`;
};
