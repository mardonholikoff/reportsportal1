const EN_US_INT_FMT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const EN_US_DEC2_FMT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const UZ_NUM_FMT = new Intl.NumberFormat('uz-UZ');

export function formatMoney(amount: number | undefined | null): string {
  const num = typeof amount === 'number' ? amount : Number(amount);
  if (amount === undefined || amount === null || !Number.isFinite(num)) return '0 USD';
  const clamped = Math.abs(num) > 1_000_000_000_000 ? 0 : num;
  const rounded = Math.round(clamped * 100) / 100;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const fmt = normalized % 1 === 0 ? EN_US_INT_FMT : EN_US_DEC2_FMT;
  return fmt.format(normalized) + ' USD';
}

export function formatNumber(val: number | undefined | null): string {
  const num = typeof val === 'number' ? val : Number(val);
  if (val === undefined || val === null || !Number.isFinite(num)) return '0';
  const clamped = Math.abs(num) > 1_000_000_000_000 ? 0 : num;
  return UZ_NUM_FMT.format(Object.is(clamped, -0) ? 0 : clamped);
}

export function formatDateDMY(isoString?: string | null): string {
  if (!isoString || typeof isoString !== 'string') return '—';
  try {
    const trimmed = isoString.trim();
    if (!trimmed) return '—';
    // Handle YYYY-MM-DD directly to avoid timezone shift
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-');
      return `${d}/${m}/${y}`;
    }
    const d = new Date(trimmed);
    if (isNaN(d.getTime())) return trimmed;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  } catch {
    return isoString;
  }
}

export function formatDate(isoString: string): string {
  if (!isoString || typeof isoString !== 'string') return '—';
  try {
    const trimmed = isoString.trim();
    if (!trimmed) return '—';
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-');
      return `${d}/${m}/${y}`;
    }
    const d = new Date(trimmed);
    if (isNaN(d.getTime())) return trimmed;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return isoString;
  }
}

export function formatShortDate(isoString: string): string {
  return formatDateDMY(isoString);
}

const MANAGED_PROFILES_STORAGE_KEY = 'savdo_managed_profiles_v1';

type StoredProfileFast = {
  username?: string;
  name?: string;
  role?: string;
  status?: string;
};

let _cachedProfilesRaw: string | null | undefined = undefined;
let _cachedProfilesList: StoredProfileFast[] = [];
let _cachedProfileNameByUsername = new Map<string, string>();
let _cachedAssignableAgents: Array<{ username: string; name: string }> | null = null;

function ensureProfilesCacheFresh(): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(MANAGED_PROFILES_STORAGE_KEY) || '';
    if (raw === _cachedProfilesRaw) return;
    _cachedProfilesRaw = raw;
    if (!raw) {
      _cachedProfilesList = [];
      _cachedProfileNameByUsername = new Map();
      _cachedAssignableAgents = null;
      return;
    }
    const parsed = JSON.parse(raw);
    const list: StoredProfileFast[] = Array.isArray(parsed) ? parsed : [];
    _cachedProfilesList = list;
    const nameMap = new Map<string, string>();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (typeof p?.username === 'string' && typeof p?.name === 'string' && p.name.trim()) {
        nameMap.set(p.username.trim().toLowerCase(), p.name.trim());
      }
    }
    _cachedProfileNameByUsername = nameMap;
    _cachedAssignableAgents = null;
  } catch {
    _cachedProfilesRaw = '';
    _cachedProfilesList = [];
    _cachedProfileNameByUsername = new Map();
    _cachedAssignableAgents = null;
  }
}

export function getAgentDisplayName(username?: string | null): string {
  if (!username) return "Noma'lum";
  const raw = username.trim();
  const clean = raw.replace(/^@/, '').toLowerCase();
  ensureProfilesCacheFresh();
  const cachedName = _cachedProfileNameByUsername.get(clean);
  if (cachedName) return cachedName;
  if (clean === 'agentc1' || clean === 'eldorbek') return 'Eldorbek';
  if (clean === 'agentp1' || clean === 'mirsaid') return 'Mirsaid';
  if (clean === 'adminc1') return 'Administrator (adminc1)';
  if (clean === 'adminc') return 'Administrator (adminc)';
  return raw;
}

export const ASSIGNABLE_AGENTS = [
  { username: 'agentp1', name: 'Mirsaid' },
  { username: 'agentc1', name: 'Eldorbek' },
] as const;

export function getAssignableAgents(): Array<{ username: string; name: string }> {
  ensureProfilesCacheFresh();
  if (_cachedAssignableAgents) {
    return _cachedAssignableAgents;
  }
  const stored = _cachedProfilesList;
  if (stored.length === 0) {
    _cachedAssignableAgents = ASSIGNABLE_AGENTS.map((a) => ({ username: a.username, name: a.name }));
    return _cachedAssignableAgents;
  }
  const byUsername = new Map<string, { username: string; name: string }>();
  const storedByUname = new Map<string, StoredProfileFast>();
  for (let i = 0; i < stored.length; i++) {
    const p = stored[i];
    const uname = typeof p?.username === 'string' ? p.username.trim().toLowerCase() : '';
    if (uname && !storedByUname.has(uname)) storedByUname.set(uname, p);
  }
  for (const def of ASSIGNABLE_AGENTS) {
    const found = storedByUname.get(def.username);
    if (!found || found.status !== 'deleted') {
      byUsername.set(def.username, {
        username: def.username,
        name: found?.name?.trim() || def.name,
      });
    }
  }
  for (const p of stored) {
    const uname = typeof p?.username === 'string' ? p.username.trim().toLowerCase() : '';
    if (!uname || p.role !== 'agent' || p.status === 'deleted') continue;
    if (!byUsername.has(uname)) {
      byUsername.set(uname, {
        username: uname,
        name: (p.name || uname).trim(),
      });
    }
  }
  _cachedAssignableAgents = Array.from(byUsername.values());
  return _cachedAssignableAgents;
}

export const MIRSAID_DEFAULT_CLIENT_CODES = new Set<string>([
  'K013', 'K017', 'K033', 'K034', 'K059', 'K072', 'K073', 'K077', 'K086',
  'K115', 'K116', 'K121', 'K126', 'K129', 'K149', 'K159', 'K161', 'K177',
  'K183', 'K186', 'K188', 'K190', 'K191', 'K210', 'K233', 'K239', 'K262',
  'K280', 'K281', 'K286', 'K287', 'K288', 'K310', 'K312', 'K313', 'K314',
  'K315', 'K317', 'K318', 'K319', 'K379', 'K394', 'K407', 'K410', 'K419',
  'K447', 'K462', 'K466', 'K471', 'K473', 'K481', 'K498', 'K502', 'K506',
  'K513',
]);

export function normalizeAssignableAgent(raw?: string | null): string {
  if (!raw) return '';
  const clean = raw.trim().replace(/^@/, '').toLowerCase();
  if (clean === 'agentp1' || clean === 'mirsaid') return 'agentp1';
  if (clean === 'agentc1' || clean === 'eldorbek') return 'agentc1';
  return clean;
}

export function normalizeClientCodeKey(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/К/g, 'K')
    .replace(/[\s_-]+/g, '');
  const m = cleaned.match(/^K(\d{1,6})$/);
  if (m && m[1]) {
    const num = parseInt(m[1], 10);
    if (!isNaN(num)) {
      return `K${String(num).padStart(3, '0')}`;
    }
  }
  return cleaned;
}

export function extractNormalizedClientCodes(client?: {
  clientCode?: string | null;
  name?: string | null;
  region?: string | null;
} | null): string[] {
  if (!client) return [];
  const codes = new Set<string>();
  if (client.clientCode) {
    const norm = normalizeClientCodeKey(client.clientCode);
    if (norm) codes.add(norm);
  }
  const scanText = (txt?: string | null) => {
    if (!txt) return;
    const regex = /(?:^|[\s(\[.,;:/-])([KkКк]\s*-?\s*\d{1,6})(?=$|[\s)\],.;:/-])/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(txt)) !== null) {
      if (match[1]) {
        const norm = normalizeClientCodeKey(match[1]);
        if (norm) codes.add(norm);
      }
    }
  };
  scanText(client.name);
  scanText(client.region);
  return Array.from(codes);
}

export function getDefaultAssignedAgentForClient(client?: {
  clientCode?: string | null;
  name?: string | null;
  region?: string | null;
} | null): 'agentp1' | 'agentc1' {
  const codes = extractNormalizedClientCodes(client);
  for (const code of codes) {
    if (MIRSAID_DEFAULT_CLIENT_CODES.has(code)) {
      return 'agentp1'; // Mirsaid
    }
  }
  return 'agentc1'; // Eldorbek
}

export function getClientAssignedAgent(client?: {
  assignedAgent?: string | null;
  clientCode?: string | null;
  name?: string | null;
  region?: string | null;
} | null): string {
  if (!client) return 'agentc1';
  const explicit = normalizeAssignableAgent(client.assignedAgent);
  if (explicit) return explicit;
  return getDefaultAssignedAgentForClient(client);
}

/**
 * Resolves which agent a client was assigned to at a given historical timestamp / date.
 * Ensures that if an admin reassigns a client to a new agent, past actions/payments/periods
 * still filter under the OLD agent who managed the client at that time.
 */
export function getClientAssignedAgentAtTime(
  client: {
    assignedAgent?: string | null;
    agentAssignmentHistory?: Array<{
      agent: string;
      assignedAt: string;
      unassignedAt?: string;
    }>;
    clientCode?: string | null;
    name?: string | null;
    region?: string | null;
  } | null | undefined,
  refTimestampOrDate?: string | null
): string {
  if (!client) return 'agentc1';
  const currentAgent = getClientAssignedAgent(client);
  const history = client.agentAssignmentHistory;
  if (!Array.isArray(history) || history.length === 0 || !refTimestampOrDate) {
    return currentAgent;
  }

  const trimmed = refTimestampOrDate.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const refMs = isDateOnly
    ? new Date(`${trimmed}T23:59:59.999`).getTime()
    : new Date(trimmed).getTime();
  if (!Number.isFinite(refMs)) {
    return currentAgent;
  }

  const sorted = [...history]
    .filter((h) => h && h.agent)
    .sort((a, b) => new Date(a.assignedAt || 0).getTime() - new Date(b.assignedAt || 0).getTime());

  if (sorted.length === 0) return currentAgent;

  // If timestamp is before the earliest recorded assignment, attribute to the earliest (old) agent
  const firstStartMs = new Date(sorted[0].assignedAt || 0).getTime();
  if (Number.isFinite(firstStartMs) && refMs < firstStartMs) {
    return normalizeAssignableAgent(sorted[0].agent) || currentAgent;
  }

  // Find the matching historical interval
  for (let i = sorted.length - 1; i >= 0; i--) {
    const entry = sorted[i];
    const startMs = new Date(entry.assignedAt || 0).getTime();
    const endMs = entry.unassignedAt ? new Date(entry.unassignedAt).getTime() : Infinity;
    if (Number.isFinite(startMs) && refMs >= startMs && refMs < endMs) {
      return normalizeAssignableAgent(entry.agent) || currentAgent;
    }
  }

  return currentAgent;
}

/**
 * Checks whether a client matches a selected assigned-agent filter, optionally across a date range.
 * If a date range is provided, matches if the client was assigned to that agent during the period
 * (so historical records under an old agent remain filterable under the old agent).
 */
export function doesClientMatchAssignedAgentFilter(
  client: {
    assignedAgent?: string | null;
    agentAssignmentHistory?: Array<{
      agent: string;
      assignedAt: string;
      unassignedAt?: string;
    }>;
    clientCode?: string | null;
    name?: string | null;
    region?: string | null;
  } | null | undefined,
  selectedAgent: string,
  refStartDate?: string,
  refEndDate?: string
): boolean {
  if (!selectedAgent || selectedAgent === 'all') return true;
  if (!client) return false;
  const target = normalizeAssignableAgent(selectedAgent);
  if (!target) return true;

  const history = client.agentAssignmentHistory;
  const hasDateRange = Boolean(refStartDate || refEndDate);

  if (hasDateRange && Array.isArray(history) && history.length > 0) {
    const rangeStartMs = refStartDate
      ? new Date(`${refStartDate}T00:00:00`).getTime()
      : -Infinity;
    const rangeEndMs = refEndDate
      ? new Date(`${refEndDate}T23:59:59.999`).getTime()
      : Infinity;

    const sorted = [...history]
      .filter((h) => h && h.agent)
      .sort((a, b) => new Date(a.assignedAt || 0).getTime() - new Date(b.assignedAt || 0).getTime());

    for (let i = 0; i < sorted.length; i++) {
      const entry = sorted[i];
      const entryAgent = normalizeAssignableAgent(entry.agent);
      if (entryAgent !== target) continue;
      // Earliest entry covers all time prior to its end
      const eStart = i === 0 ? -Infinity : new Date(entry.assignedAt || 0).getTime();
      const eEnd = entry.unassignedAt ? new Date(entry.unassignedAt).getTime() : Infinity;
      if (eStart <= rangeEndMs && eEnd >= rangeStartMs) {
        return true;
      }
    }
    return false;
  }

  // Without a date filter: match current assigned agent
  return getClientAssignedAgent(client) === target;
}

export function formatWarehouseStock(p: {
  totalPieces: number;
  pieceUnitName?: string;
  packageUnitName?: string;
  piecesPerPackage?: number;
  totalVolume?: number;
  baseUnit?: string;
}): {
  primary: string;
  secondary: string;
  packagesCount: number;
  remainderPieces: number;
  hasPackage: boolean;
} {
  const pieces = p.totalPieces || 0;
  const piecesPerPkg = p.piecesPerPackage && p.piecesPerPackage > 0 ? p.piecesPerPackage : 1;
  const hasPackage = Boolean(p.packageUnitName && p.packageUnitName.trim() && piecesPerPkg > 1);
  const pieceName = p.pieceUnitName || 'dona';
  const pkgName = p.packageUnitName || 'qadoq';
  const vol = p.totalVolume || 0;
  const base = p.baseUnit || 'litr';

  if (!hasPackage) {
    return {
      primary: `${formatNumber(pieces)} ${pieceName}`,
      secondary: `Jami hajm: ${formatNumber(vol)} ${base}`,
      packagesCount: 0,
      remainderPieces: pieces,
      hasPackage: false,
    };
  }

  const packagesCount = Math.floor(pieces / piecesPerPkg);
  const remainderPieces = pieces % piecesPerPkg;

  let primary = '';
  if (packagesCount > 0 && remainderPieces > 0) {
    primary = `${formatNumber(packagesCount)} ${pkgName} va ${remainderPieces} ${pieceName}`;
  } else if (packagesCount > 0) {
    primary = `${formatNumber(packagesCount)} ${pkgName}`;
  } else {
    primary = `${remainderPieces} ${pieceName}`;
  }

  const secondary = `Jami: ${formatNumber(pieces)} ${pieceName} (${formatNumber(vol)} ${base})`;

  return {
    primary,
    secondary,
    packagesCount,
    remainderPieces,
    hasPackage: true,
  };
}

export function calculateProfitMargin(product: {
  price?: number;
  pricingUnitType?: 'piece' | 'package';
  minSellingPrice?: number;
  minSellingPricingUnitType?: 'piece' | 'package';
  piecesPerPackage?: number;
}): {
  hasCost: boolean;
  costPerPiece: number;
  sellingPerPiece: number;
  profitPerPiece: number;
  marginPercent: number;
} {
  const piecesPerPkg = product.piecesPerPackage && product.piecesPerPackage > 0 ? product.piecesPerPackage : 1;
  const rawCost = product.price || 0;
  const rawSelling = product.minSellingPrice || 0;

  const costPerPiece = product.pricingUnitType === 'package' ? rawCost / piecesPerPkg : rawCost;
  const sellingPerPiece = product.minSellingPricingUnitType === 'package' ? rawSelling / piecesPerPkg : rawSelling;

  const hasCost = rawCost > 0;
  const profitPerPiece = hasCost ? sellingPerPiece - costPerPiece : 0;
  const marginPercent = hasCost && costPerPiece > 0 ? ((sellingPerPiece - costPerPiece) / costPerPiece) * 100 : 0;

  return {
    hasCost,
    costPerPiece,
    sellingPerPiece,
    profitPerPiece,
    marginPercent,
  };
}

export function getInitialDebtForClient(client: {
  initialDebt?: number;
  currentDebt?: number;
  logs?: Array<{ type?: string; title?: string; details?: string }>;
}): number {
  if (!client) return 0;

  // 1. Explicit initialDebt property (authoritative source whenever set or edited by admin)
  if (typeof client.initialDebt === 'number' && !isNaN(client.initialDebt) && client.initialDebt >= 0) {
    return Math.round(client.initialDebt * 100) / 100;
  }

  // 2. Fallback to creation audit log only if explicit initialDebt is missing (legacy records)
  if (Array.isArray(client.logs) && client.logs.length > 0) {
    const createLog =
      client.logs.find((l) => l && l.type === 'created') ||
      client.logs.find(
        (l) =>
          l &&
          l.title &&
          (l.title === "Mijoz ro'yxatga qo'shildi" ||
            l.title === "Mijoz qo'shildi" ||
            l.title.includes('Excel (.xlsx) orqali'))
      ) ||
      client.logs[client.logs.length - 1];

    if (createLog && createLog.details) {
      const match = createLog.details.match(/Qarz:\s*([\d\s.,]+)/i);
      if (match && match[1]) {
        const cleanVal = match[1].replace(/[\s,]/g, '');
        const parsed = parseFloat(cleanVal);
        if (!isNaN(parsed) && parsed >= 0) {
          return Math.round(parsed * 100) / 100;
        }
      }
    }
  }

  // 3. Fallback to currentDebt
  return client.currentDebt || 0;
}

type ClientLogLike = {
  id?: string;
  type?: string;
  title?: string;
  details?: string;
  amountChanged?: number;
};

type ClientBalanceLike = {
  initialDebt?: number;
  currentDebt?: number;
  currentAdvance?: number;
  logs?: ClientLogLike[];
};

function findClientCreationLog(logs?: ClientLogLike[]): ClientLogLike | undefined {
  if (!Array.isArray(logs) || logs.length === 0) return undefined;
  return (
    logs.find((l) => l && l.type === 'created') ||
    logs.find(
      (l) =>
        l &&
        l.title &&
        (l.title === "Mijoz ro'yxatga qo'shildi" ||
          l.title === "Mijoz qo'shildi" ||
          l.title.includes('Excel (.xlsx) orqali'))
    )
  );
}

export function hasClientCreationLog(client?: ClientBalanceLike | null): boolean {
  if (!client) return false;
  return Boolean(findClientCreationLog(client.logs));
}

export function getInitialAdvanceForClient(client?: ClientBalanceLike | null): number {
  if (!client) return 0;
  const createLog = findClientCreationLog(client.logs);
  if (createLog && createLog.details) {
    const match = createLog.details.match(/Avans:\s*([\d\s.,]+)/i);
    if (match && match[1]) {
      const cleanVal = match[1].replace(/[\s,]/g, '');
      const parsed = parseFloat(cleanVal);
      if (!isNaN(parsed) && parsed >= 0) {
        return Math.round(parsed * 100) / 100;
      }
    }
  }
  return 0;
}

/**
 * Returns the signed net-debt delta of a single audit log entry:
 *  - positive (+) means client's net debt increased (or advance decreased)
 *  - negative (-) means client's net debt decreased (or advance increased)
 */
export function getClientLogNetDelta(log?: ClientLogLike | null): number {
  if (!log) return 0;
  const amt = Number(log.amountChanged) || 0;
  if (amt <= 0) return 0;

  if (log.type === 'product_added') {
    const isReturn =
      String(log.id || '').endsWith('_ret') ||
      (log.title || '').toLowerCase().includes('qaytarildi');
    return Math.round((isReturn ? -amt : amt) * 100) / 100;
  }

  if (log.type === 'payment') {
    const text = `${log.title || ''} ${log.details || ''}`.toLowerCase();
    const isDebtAddition =
      text.includes("qarz qo'shildi") ||
      text.includes("qarzdorlik qo'shildi") ||
      String(log.id || '').endsWith('_whdebt');
    return Math.round((isDebtAddition ? amt : -amt) * 100) / 100;
  }

  return 0;
}

export function computeClientSubsequentOpsNetDelta(client?: ClientBalanceLike | null): number {
  if (!client || !Array.isArray(client.logs) || client.logs.length === 0) return 0;
  let deltaSum = 0;
  for (let i = 0; i < client.logs.length; i++) {
    deltaSum += getClientLogNetDelta(client.logs[i]);
  }
  return Math.round(deltaSum * 100) / 100;
}

export function getClientSubsequentOpsBreakdown(client?: ClientBalanceLike | null): {
  totalPayments: number;
  totalProductDebts: number;
  totalExtraDebts: number;
  totalReturns: number;
  netDelta: number;
} {
  let totalPayments = 0;
  let totalProductDebts = 0;
  let totalExtraDebts = 0;
  let totalReturns = 0;

  if (client && Array.isArray(client.logs)) {
    for (let i = 0; i < client.logs.length; i++) {
      const log = client.logs[i];
      if (!log) continue;
      const amt = Number(log.amountChanged) || 0;
      if (amt <= 0) continue;

      if (log.type === 'product_added') {
        const isReturn =
          String(log.id || '').endsWith('_ret') ||
          (log.title || '').toLowerCase().includes('qaytarildi');
        if (isReturn) {
          totalReturns += amt;
        } else if (String(log.id || '').endsWith('_whdebt')) {
          totalExtraDebts += amt;
        } else {
          totalProductDebts += amt;
        }
      } else if (log.type === 'payment') {
        const text = `${log.title || ''} ${log.details || ''}`.toLowerCase();
        const isDebtAddition =
          text.includes("qarz qo'shildi") ||
          text.includes("qarzdorlik qo'shildi") ||
          String(log.id || '').endsWith('_whdebt');
        if (isDebtAddition) {
          totalExtraDebts += amt;
        } else {
          totalPayments += amt;
        }
      }
    }
  }

  totalPayments = Math.round(totalPayments * 100) / 100;
  totalProductDebts = Math.round(totalProductDebts * 100) / 100;
  totalExtraDebts = Math.round(totalExtraDebts * 100) / 100;
  totalReturns = Math.round(totalReturns * 100) / 100;
  const netDelta =
    Math.round((totalProductDebts + totalExtraDebts - totalPayments - totalReturns) * 100) / 100;

  return {
    totalPayments,
    totalProductDebts,
    totalExtraDebts,
    totalReturns,
    netDelta,
  };
}

export function computeExpectedBalanceFromInitial(
  client: ClientBalanceLike,
  overrideInitialDebt?: number
): {
  initDebt: number;
  initAdvance: number;
  subsequentDelta: number;
  expectedNet: number;
  currentDebt: number;
  currentAdvance: number;
} {
  const initDebt =
    overrideInitialDebt !== undefined && !isNaN(overrideInitialDebt)
      ? Math.round(Math.max(0, overrideInitialDebt) * 100) / 100
      : getInitialDebtForClient(client);
  const rawInitAdvance = getInitialAdvanceForClient(client);
  const initAdvance =
    overrideInitialDebt !== undefined && initDebt > 0 ? 0 : rawInitAdvance;
  const subsequentDelta = computeClientSubsequentOpsNetDelta(client);
  const expectedNet = Math.round((initDebt - initAdvance + subsequentDelta) * 100) / 100;
  return {
    initDebt,
    initAdvance,
    subsequentDelta,
    expectedNet,
    currentDebt: expectedNet > 0 ? expectedNet : 0,
    currentAdvance: expectedNet < 0 ? Math.round(Math.abs(expectedNet) * 100) / 100 : 0,
  };
}


