// Ключ нового продукта склада (kitchen_products.key). Чистая функция, без Deno — её же проверяет tools/stock-check/check.mts.

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};

/** Ключ из названия (VI-перевод, а если перевода нет — RU транслитом): без диакритики, a–z0–9 и «_», до 40 символов, уникальный. */
export function productKey(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[а-яёіїєґ]/g, (c) => CYR[c] ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 34) || 'sp';
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`;
  return k;
}
