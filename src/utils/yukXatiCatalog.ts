import { ProductItem, WarehouseProduct } from '../types';

export interface YukXatiNameInput {
  id?: string;
  brand?: string;
  name: string;
  mark1?: string;
  mark2?: string;
  extraMarks?: string[];
  baseUnit?: string;
  pieceUnitName?: string;
  volumePerPiece?: number;
  packageUnitName?: string;
  piecesPerPackage?: number;
}

const MAX_YUK_XATI_NAME_LEN = 380;

function normalizeSpaces(str: string): string {
  return (str || '').replace(/\s+/g, ' ').trim();
}

function normalizeLookupKey(str: string): string {
  return normalizeSpaces(str)
    .toLowerCase()
    .replace(/['"`’ʻ]/g, '')
    .replace(/[^a-z0-9а-яёўқғҳ]+/gi, ' ')
    .trim();
}

function stableHashCode(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const num = (h >>> 0) % 9000 + 1000;
  return String(num);
}

/**
 * Strips raw warehouse housekeeping phrases, box dimensions, and any square brackets
 * while keeping recognizable OEM numbers, car models, grades, colors, positions, and weights
 * so the identifier blends naturally into the technical sentence.
 */
function extractRecognizableMarker(input: YukXatiNameInput): string {
  let raw = normalizeSpaces(input.name || '').replace(/[\[\]]+/g, ' ');

  // Strip noisy warehouse admin notes in parentheses
  raw = raw
    .replace(/\(\s*коди[^)]*\)/gi, '')
    .replace(/\(\s*kodi[^)]*\)/gi, '')
    .replace(/\(\s*bilan bir xil[^)]*\)/gi, '')
    .replace(/без\s+коробки/gi, '')
    .replace(/коробкали/gi, '')
    .replace(/ручкали/gi, 'tutqichli')
    .trim();

  // Strip raw warehouse prefix keywords so the formal technical phrase carries the meaning,
  // while leaving the recognizable code / car model / spec intact
  let marker = raw
    .replace(/^(VF|MF|SF|TF|KF|RF)\s+/i, '')
    .replace(/^(Воздух|Возду|Масло|Салон|Топливный|Коробка|Редуктор)\s+фильтр\s*/gi, '')
    .replace(/\/\s*toplivniy\s+filtr\s*/gi, '')
    .replace(/Масло\s+моторное\s*/gi, '')
    .replace(/^(Kolodka|Provoda|Amortizator|Antifriz|Prokladka|Pampers|Poluos)\s+/i, '')
    .replace(/^(Тосол|Антифриз|Прокладка|Свеча\s+зажигания)\s+/i, '')
    .replace(/\bSPANICE\b/gi, '')
    .replace(/\bAVTOSIL\b/gi, '')
    .replace(/GERMETIK-prokladka\s*/gi, '')
    .replace(/\b\d+(?:\.\d+)?\s*[xх]\s*\d+(?:\.\d+)?(?:\s*[xх]\s*\d+(?:\.\d+)?)?\b/gi, '')
    .replace(/\b\d+\s*(?:EA|PCS)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!marker) {
    marker = normalizeSpaces(input.name || 'Mahsulot').replace(/[\[\]]+/g, ' ');
  }

  const brand = normalizeSpaces(input.brand || '').replace(/[\[\]]+/g, ' ');
  const includeBrand =
    Boolean(brand) &&
    brand.toLowerCase() !== 'umumiy' &&
    !marker.toLowerCase().includes(brand.toLowerCase());

  const parts: string[] = [];
  if (includeBrand) parts.push(brand);
  parts.push(marker);

  const m1 = normalizeSpaces(input.mark1 || '').replace(/[\[\]]+/g, ' ');
  const m2 = normalizeSpaces(input.mark2 || '').replace(/[\[\]]+/g, ' ');
  if (m1 && !marker.toLowerCase().includes(m1.toLowerCase())) {
    parts.push(m1);
  }
  if (m2 && !marker.toLowerCase().includes(m2.toLowerCase())) {
    parts.push(m2);
  }

  const vol = Number(input.volumePerPiece || 0);
  const unit = normalizeSpaces(input.baseUnit || '');
  if (
    vol > 0 &&
    unit &&
    unit.toLowerCase() !== 'dona' &&
    !marker.toLowerCase().includes(`${vol}`.toLowerCase())
  ) {
    parts.push(`${vol} ${unit}`);
  }

  return normalizeSpaces(parts.join(', '));
}

function selectVariantByHash<T>(items: T[], seed: string): T {
  const idx = parseInt(stableHashCode(seed), 10) % items.length;
  return items[idx];
}

function buildCategoryTechnicalDescription(input: YukXatiNameInput): string {
  const fullText = `${input.brand || ''} ${input.name || ''} ${input.mark1 || ''} ${input.mark2 || ''}`;
  const lower = fullText.toLowerCase();
  const seed = `${input.id || ''}:${input.brand || ''}:${input.name || ''}:${input.mark1 || ''}`;

  // 1. Air filter (VF)
  if (/^\s*vf\b|воздух\s*фильтр|возду\s*фильтр/i.test(lower)) {
    return selectVariantByHash(
      [
        "Ichki yonuv dvigatelining havo qabul qilish traktini mayda chang va abraziv zarralardan ko'p bosqichli tozalovchi gofrirlangan mikro-tolali filtr moduli",
        "Dvigatel silindrlariga kiruvchi atmosfera havosini aerodinamik oqim bo'yicha yuqori aniqlikda tozalovchi kassetali filtr elementi",
        "Havo olish tizimining gidro-statik qarshiligini muvozanatlovchi ko'p qatlamli sellyuloza-sintetik havo tozalash kartriji",
      ],
      seed
    );
  }

  // 2. Oil filter (MF)
  if (/^\s*mf\b|масло\s*фильтр/i.test(lower)) {
    return selectVariantByHash(
      [
        "Dvigatelning bosim ostidagi moylash konturidan metall qirindi va kuyindi cho'kindilarini ajratib oluvchi germetik filtratsiya agregati",
        "Yuqori aylanish rejimlarida moy bosimini barqaror ushlovchi aylanma klapanli va nozik filtrlash pardali moy tozalash moduli",
        "Moylash magistralining termobarqaror muhrlangan korpusli hamda yuqori o'tkazuvchanlikka ega gidravlik moy filtri",
      ],
      seed
    );
  }

  // 3. Fuel filter (TF)
  if (/^\s*tf\b|топливн|toplivniy/i.test(lower)) {
    return selectVariantByHash(
      [
        "Yonilg'i uzatish magistrali hamda yuqori bosimli injektor tizimini suv kondensati va mikro-zarralardan himoyalovchi nozik tozalash filtri",
        "Yoqilg'i tizimining forsunka kanallari ifloslanishining oldini oluvchi antikorrozion korpusli bosimli yonilg'i filtr moduli",
      ],
      seed
    );
  }

  // 4. Cabin filter (SF)
  if (/^\s*sf\b|салон\s*фильтр/i.test(lower)) {
    return selectVariantByHash(
      [
        "Avtomobil saloni iqlim-nazorat va ventilyatsiya kanaliga kiruvchi chang, allergen hamda chiqindi gazlarni ushlab qoluvchi ko'p qatlamli kassetali filtr",
        "Kabina havo aylanish tizimi uchun yuqori sorbsion sig'imli elektrostatik mikro-tolali iqlim tozalash kartriji",
      ],
      seed
    );
  }

  // 5. Transmission / Gearbox filter (KF)
  if (/^\s*kf\b|коробка\s*фильтр/i.test(lower)) {
    return selectVariantByHash(
      [
        "Uzatmalar qutisi gidro-transformator mexanizmining transmissiya suyuqligini friksion changdan tozalovchi ichki tarmoqli filtr kompleksi",
        "Avtomatik va variator uzatmalar qutisi bosim blokini himoyalovchi yuqori aniqlikdagi transmissiya moyi filtr elementi",
      ],
      seed
    );
  }

  // 6. Reducer filter (RF)
  if (/^\s*rf\b|редуктор\s*фильтр/i.test(lower)) {
    return "Gibrid va reduktor uzatma agregatining aylanma moylash kamerasidagi mayda metall zarralarini tutib qoluvchi maxsus filtratsiya kartriji";
  }

  // 7. Brake pads (Kolodka)
  if (/kolodka|колодк/i.test(lower)) {
    const isRear = /\b(rr|rear|zad|orqa)\b/i.test(lower);
    const isFront = /\b(fr|front|pered|old)\b/i.test(lower);
    const axleLabel = isRear
      ? "orqa g'ildirak o'qi"
      : isFront
      ? "old g'ildirak o'qi"
      : "diskli tormoz o'qi";
    return selectVariantByHash(
      [
        `Yuqori termik yuklamaga bardoshli keramik-yarimmetall friksion tarkibli ${axleLabel} uchun tormoz nakladkalari komplekti`,
        `Shovqinsiz va titrashsiz sekinlashuvni ta'minlovchi issiqlik tarqatuvchi qatlamga ega ${axleLabel} friksion tormoz tizimi to'plami`,
      ],
      seed
    );
  }

  // 8. Ignition wires / Spark plugs
  if (/provoda|провод/i.test(lower)) {
    return selectVariantByHash(
      [
        "O't oldirish g'altagidan uchqun shamchalariga yuqori kuchlanishli impuls uzatuvchi ko'p qatlamli silikon-izolyatsiyali ekranlangan simlar komplekti",
        "Elektromagnit shovqinlarni bostiruvchi grafit o'zakli va issiqqa chidamli dielektrik qobiqli yuqori voltli o't oldirish kabellari to'plami",
      ],
      seed
    );
  }
  if (/свеча|svecha/i.test(lower)) {
    return "Silindr yonish kamerasida barqaror elektr yoyli uchqun hosil qiluvchi yuqori haroratli elektrodli o't oldirish shamchalari komplekti";
  }

  // 9. Shock absorbers (Amortizator)
  if (/amortizator|амортизатор/i.test(lower)) {
    return "Yo'l notekisliklaridan keluvchi dinamik zarba va tebranishlarni gidro-pnevmatik klapan orqali so'ndiruvchi ikki quvurli osma amortizator agregati";
  }

  // 10. Drive shaft (Poluos)
  if (/poluos|полуось/i.test(lower)) {
    return "Differensialdan g'ildirak stupitsasiga aylanuvchi torsion momentni uzatuvchi termik chiniqtirilgan shlitsli po'lat yarim o'q vali";
  }

  // 11. Antifreeze / Tosol
  if (/antifriz|антифриз|тосол|tosol/i.test(lower)) {
    return "Dvigatel sovutish ko'ylagini kavitatsiya, muzlash va ichki korroziyadan himoyalovchi organik-prisadkali etilenglikol termoregulyatsiya suyuqligi";
  }

  // 12. Engine / Transmission / Industrial Oils
  if (/масло|0w-|5w-|10w-|15w-|20w-|75w-|atf|dexron|r&o|synthetic/i.test(lower)) {
    if (/75w-|atf|dexron/i.test(lower)) {
      return "Uzatmalar qutisi va gidravlik tizim tishli ilashish juftliklari uchun yuqori bosimga chidamli sintetik transmissiya suyuqligi";
    }
    if (/r&o/i.test(lower)) {
      return "Sanoat va gidravlik mexanizmlar aylanish konturini zanglash hamda oksidlanishdan himoyalovchi yuqori barqarorlikdagi texnik moy";
    }
    return selectVariantByHash(
      [
        "Dvigatelning ishqalanuvchi detal yuzalarida mustahkam molekulyar moy pardasi hosil qiluvchi ko'p funksiyali prisadkalar paketiga ega motor moylash suyuqligi",
        "Termik oksidlanish va cho'kindi hosil bo'lishiga qarshi yuqori indeksli viskozitetga ega kompleks dvigatel moyi formulasi",
      ],
      seed
    );
  }

  // 13. Undercarriage protection (Pampers)
  if (/pampers|памперс/i.test(lower)) {
    return "Dvigatel karteri va pastki uzatma agregatlarini mexanik tosh zarbalari, chang hamda namlikdan himoyalovchi akustik ostki qoplama bloki";
  }

  // 14. Gasket / Sealant (Prokladka / Germetik / Avtosil)
  if (/prokladka|прокладка|germetik|герметик|avtosil/i.test(lower)) {
    return "Yuqori harorat va moy-benzin muhitiga bardoshli elastik silikon-polimerli birikma zichlash va germetiklash tarkibi";
  }

  // 15. Windshield washer / Avto Trassa
  if (/dvornik|dvo'rnik|trassa|tassa|yashil 1 kg/i.test(lower)) {
    return "Old oyna sirtidan yog', chang va hasharot qoldiqlarini iz qoldirmasdan erituvchi sirt-faol moddalar asosidagi tozalovchi suyuqlik tarkibi";
  }

  // 16. Carb cleaner
  if (/carb\s*cleaner/i.test(lower)) {
    return "Karbyurator, drossel zaslonkasi va yonilg'i kanallaridagi smola hamda uglerod qatlamlarini tezkor erituvchi yuqori bosimli aerozol tozalagichi";
  }

  // 17. Lithium grease (Litol)
  if (/litol/i.test(lower)) {
    return "Rul va podshipnik tugunlarining namlik hamda yuqori mexanik bosim sharoitida ishlashi uchun lityum sovunli plastik surkov tarkibi";
  }

  // Fallback for any new/custom warehouse item
  return "Avtotransport tizimlari va texnik ekspluatatsiya uzellarining ishonchli ishlashini ta'minlovchi sertifikatlangan ehtiyot qism hamda sarf materiali";
}

function buildInlineSentence(description: string, markerAndSpecs: string): string {
  const combined = normalizeSpaces(
    `${description}, ${markerAndSpecs} texnik ijro va spetsifikatsiyasida`
  ).replace(/[\[\]]+/g, '');
  if (combined.length <= MAX_YUK_XATI_NAME_LEN) {
    return combined;
  }
  const suffix = ' texnik ijroda';
  const maxMarkerLen = Math.max(40, MAX_YUK_XATI_NAME_LEN - description.length - suffix.length - 3);
  const trimmedMarker = markerAndSpecs.slice(0, maxMarkerLen).trim();
  return normalizeSpaces(`${description}, ${trimmedMarker}${suffix}`).replace(/[\[\]]+/g, '');
}

/**
 * Generates an elaborate, complex, formal technical/commercial Yuk Xati name
 * with the recognizable marker woven directly into the sentence (NO square brackets),
 * and enforces strict uniqueness against `usedNames`.
 */
export function generateYukXatiProductName(
  input: YukXatiNameInput,
  usedNames?: Set<string>
): string {
  const description = buildCategoryTechnicalDescription(input);
  const marker = extractRecognizableMarker(input);
  const candidate = buildInlineSentence(description, marker);

  if (!usedNames) {
    return candidate;
  }

  const key = normalizeLookupKey(candidate);
  if (!usedNames.has(key)) {
    usedNames.add(key);
    return candidate;
  }

  // Disambiguate collisions smoothly inline without brackets
  const extraDifferentiators: string[] = [];
  if (input.volumePerPiece && input.baseUnit) {
    extraDifferentiators.push(`${input.volumePerPiece} ${input.baseUnit} hajmli`);
  }
  if (input.packageUnitName && (input.piecesPerPackage || 0) > 1) {
    extraDifferentiators.push(`${input.piecesPerPackage} dona qadoqli`);
  }
  if (input.id) {
    extraDifferentiators.push(`seriya ${stableHashCode(input.id)}`);
  }

  for (const diff of extraDifferentiators) {
    const alt = buildInlineSentence(description, `${marker}, ${diff}`);
    const altKey = normalizeLookupKey(alt);
    if (!usedNames.has(altKey)) {
      usedNames.add(altKey);
      return alt;
    }
  }

  let seq = 2;
  while (seq < 9999) {
    const alt = buildInlineSentence(description, `${marker}, pozitsiya ${seq}`);
    const altKey = normalizeLookupKey(alt);
    if (!usedNames.has(altKey)) {
      usedNames.add(altKey);
      return alt;
    }
    seq++;
  }

  usedNames.add(key);
  return candidate;
}

/**
 * Ensures every product in a warehouse list has a non-empty, unique, bracket-free `yukXatiName`.
 * Any legacy name containing square brackets `[` or `]` is automatically upgraded inline.
 */
export function ensureWarehouseYukXatiNames(products: WarehouseProduct[]): {
  products: WarehouseProduct[];
  changed: boolean;
} {
  if (!Array.isArray(products) || products.length === 0) {
    return { products: Array.isArray(products) ? products : [], changed: false };
  }

  const usedNames = new Set<string>();
  let changed = false;

  const seenValidIds = new Set<string>();
  products.forEach((p) => {
    if (!p || !p.id) return;
    const existing = normalizeSpaces(p.yukXatiName || '');
    const hasSquareBrackets = /[\[\]]/.test(existing);
    if (existing.length >= 24 && !hasSquareBrackets) {
      const k = normalizeLookupKey(existing);
      if (!usedNames.has(k)) {
        usedNames.add(k);
        seenValidIds.add(p.id);
      }
    }
  });

  const nextProducts = products.map((p) => {
    if (!p || !p.id) return p;
    if (seenValidIds.has(p.id)) {
      return p;
    }
    const generated = generateYukXatiProductName(p, usedNames);
    changed = true;
    return {
      ...p,
      yukXatiName: generated,
    };
  });

  return { products: nextProducts, changed };
}

function findMatchingWarehouseProduct(
  item: ProductItem,
  warehouseProducts?: WarehouseProduct[]
): WarehouseProduct | undefined {
  const list = Array.isArray(warehouseProducts) ? warehouseProducts : [];
  if (item.warehouseId) {
    const byId = list.find((w) => w && w.id === item.warehouseId);
    if (byId) return byId;
  }
  const itemKey = normalizeLookupKey(item.name || '');
  if (!itemKey || list.length === 0) return undefined;
  return list.find((w) => {
    if (!w) return false;
    const wName = normalizeLookupKey(w.name || '');
    const wFull = normalizeLookupKey(`${w.brand || ''} - ${w.name || ''}`);
    const wSpace = normalizeLookupKey(`${w.brand || ''} ${w.name || ''}`);
    const wYx = normalizeLookupKey(w.yukXatiName || '');
    return (
      wName === itemKey ||
      wFull === itemKey ||
      wSpace === itemKey ||
      (wYx !== '' && wYx === itemKey)
    );
  });
}

/**
 * Variant 1 display name: original warehouse product name (no square brackets if any).
 */
export function resolveProductStandardDisplayName(
  item: ProductItem,
  warehouseProducts?: WarehouseProduct[]
): string {
  const matched = findMatchingWarehouseProduct(item, warehouseProducts);
  if (matched) {
    const brand = normalizeSpaces(matched.brand || '').replace(/[\[\]]+/g, ' ');
    const whName = normalizeSpaces(matched.name || '').replace(/[\[\]]+/g, ' ');
    if (
      brand &&
      brand.toLowerCase() !== 'umumiy' &&
      !whName.toLowerCase().includes(brand.toLowerCase())
    ) {
      return normalizeSpaces(`${brand} ${whName}`);
    }
    return normalizeSpaces(whName || item.name || 'Mahsulot').replace(/[\[\]]+/g, ' ');
  }
  return normalizeSpaces(item.name || 'Mahsulot').replace(/[\[\]]+/g, ' ');
}

/**
 * Variant 2 display name: prepared unique long technical name from the warehouse database table.
 */
export function resolveProductYukXatiDisplayName(
  item: ProductItem,
  warehouseProducts?: WarehouseProduct[]
): string {
  const matched = findMatchingWarehouseProduct(item, warehouseProducts);
  if (matched) {
    const existing = normalizeSpaces(matched.yukXatiName || '');
    if (existing && !/[\[\]]/.test(existing)) {
      return existing;
    }
    return generateYukXatiProductName(matched);
  }

  return generateYukXatiProductName({
    id: item.id,
    name: item.name || 'Mahsulot',
    baseUnit: item.unit,
  });
}
