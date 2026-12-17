import { WarehouseProduct } from '../types';

const CYRILLIC_TO_LATIN_MAP: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'j',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'x',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sh',
  ъ: '',
  ы: 'i',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  ў: 'o',
  қ: 'q',
  ғ: 'g',
  ҳ: 'h',
  є: 'e',
  і: 'i',
  ї: 'yi',
};

/**
 * Transliterates Russian & Uzbek Cyrillic characters into Latin.
 */
export function transliterateCyrillicToLatin(input: string): string {
  if (!input) return '';
  const lower = input.toLowerCase();
  let out = '';
  for (let i = 0; i < lower.length; i++) {
    const ch = lower[i];
    out += CYRILLIC_TO_LATIN_MAP[ch] !== undefined ? CYRILLIC_TO_LATIN_MAP[ch] : ch;
  }
  return out;
}

function cleanBasicNorm(input: string): string {
  return transliterateCyrillicToLatin(input)
    .replace(/['‘’ʻʼ`"]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function collapseDoubles(str: string): string {
  return str.replace(/([a-z])\1+/g, '$1');
}

function phoneticPrimary(input: string): string {
  const base = cleanBasicNorm(input);
  if (!base) return '';
  const converted = base
    .replace(/ph/g, 'f')
    .replace(/qu/g, 'kv')
    .replace(/w/g, 'v')
    .replace(/q/g, 'k')
    .replace(/ch/g, '\u0001') // preserve ch before c->k/s
    .replace(/c([eiy])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/\u0001/g, 'ch')
    .replace(/x/g, 'ks')
    .replace(/y/g, 'i');
  return collapseDoubles(converted);
}

/**
 * Broader phonetic equivalence for tokens >= 3 chars:
 * handles Russian/German/English brand transliterations like:
 * - "фольксваген" (folksvagen) <-> "volkswagen" (volksvagen) [f <-> v]
 * - "хонда" / "хундай" (xonda/xundai) <-> "honda" / "hyundai" [x <-> h]
 * - "мерцедес" (mertsedes) <-> "mercedes" (mersedes) [ts <-> s]
 */
function phoneticBroad(input: string): string {
  const base = cleanBasicNorm(input);
  if (!base) return '';
  const converted = base
    .replace(/ph/g, 'v')
    .replace(/f/g, 'v')
    .replace(/w/g, 'v')
    .replace(/qu/g, 'kv')
    .replace(/q/g, 'k')
    .replace(/ch/g, '\u0001')
    .replace(/c([eiy])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/\u0001/g, 'ch')
    .replace(/x/g, 'h')
    .replace(/ts/g, 's')
    .replace(/y/g, 'i');
  return collapseDoubles(converted);
}

/**
 * Matches multi-word queries in ANY word order with Cyrillic-to-Latin and phonetic support.
 * Example: query "430 герот фолькс" matches "Volkswagen 430 gerot".
 */
export function matchesMultiWordSearch(
  haystackOrParts: string | Array<string | undefined | null>,
  query: string
): boolean {
  const rawQuery = (query || '').trim();
  if (!rawQuery) return true;

  const haystackRaw = Array.isArray(haystackOrParts)
    ? haystackOrParts.filter(Boolean).join(' ')
    : haystackOrParts || '';
  if (!haystackRaw) return false;

  const hayLower = haystackRaw.toLowerCase();
  const hayBasic = cleanBasicNorm(haystackRaw);
  const hayBasicCompact = hayBasic.replace(/\s+/g, '');
  const hayPhonetic = phoneticPrimary(haystackRaw);
  const hayPhoneticCompact = hayPhonetic.replace(/\s+/g, '');
  const hayBroad = phoneticBroad(haystackRaw);
  const hayBroadCompact = hayBroad.replace(/\s+/g, '');

  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return true;

  return tokens.every((token) => {
    if (hayLower.includes(token)) return true;

    const tokBasic = cleanBasicNorm(token);
    const tokBasicCompact = tokBasic.replace(/\s+/g, '');
    if (tokBasic && hayBasic.includes(tokBasic)) return true;
    if (tokBasicCompact && hayBasicCompact.includes(tokBasicCompact)) return true;

    const tokPhonetic = phoneticPrimary(token);
    const tokPhoneticCompact = tokPhonetic.replace(/\s+/g, '');
    if (tokPhonetic && hayPhonetic.includes(tokPhonetic)) return true;
    if (tokPhoneticCompact && hayPhoneticCompact.includes(tokPhoneticCompact)) return true;

    // Broad phonetic rules (f<->v, h<->x/ks, ts<->s) for tokens with >= 3 chars
    if (tokBasicCompact.length >= 3) {
      const tokBroad = phoneticBroad(token);
      const tokBroadCompact = tokBroad.replace(/\s+/g, '');
      if (tokBroad && hayBroad.includes(tokBroad)) return true;
      if (tokBroadCompact && hayBroadCompact.includes(tokBroadCompact)) return true;
    }

    return false;
  });
}

export function matchesWarehouseProductSearch(
  product: WarehouseProduct,
  query: string
): boolean {
  if (!query || !query.trim()) return true;
  return matchesMultiWordSearch(
    [
      product.brand,
      product.name,
      product.mark1,
      product.mark2,
      ...(product.extraMarks || []),
      product.secondaryName,
      product.packageUnitName,
      product.pieceUnitName,
      product.baseUnit,
      product.notes,
    ],
    query
  );
}
