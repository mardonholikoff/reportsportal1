import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore,
  collection,
  doc,
  onSnapshot,
  getDocFromServer,
  getDocsFromServer,
  writeBatch,
  Firestore,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  Client,
  DailyPlanItem,
  WarehouseProduct,
  SystemLog,
  MonthlyPlan,
  AgentMonthlyPlanPermission,
  ManagedUserProfile,
  AuthUser,
  UserDeviceSession,
  WarehouseZakupIntake,
} from '../types';
import {
  mergeManagedProfilesLists,
  finalizeExpiredProfileDeletions,
} from '../utils/authCrypto';
import {
  buildDeviceSessionId,
  mergeDeviceSessionsLists,
  normalizeDeviceSessionUsername,
} from '../utils/deviceSessions';
import { sanitizeJsonSafe } from '../utils/inputSanitizers';
import {
  storageService,
  getDeletedClientIds,
  markClientAsDeleted,
  getDeletedWarehouseIds,
  markWarehouseProductAsDeleted,
  getDeletedZakupIds,
  markZakupIntakeAsDeleted,
  getDeletedPlanIds,
  markPlanAsDeleted,
  isClosedPlanExpired7Days,
  isLegacyWipedRecord,
} from './storage';
import { isOfflineNow } from '../utils/offlineGuard';

// Initialize Firebase App singleton
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firestore with offline persistence and ignoreUndefinedProperties
let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    {
      ignoreUndefinedProperties: true,
      experimentalAutoDetectLongPolling: true,
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  // If already initialized
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = dbInstance;
export const auth = getAuth(app);

// Helper to strip undefined fields and sanitize NaN/Infinity recursively so Firestore setDoc never rejects or corrupts payload
function cleanFirestoreData<T>(data: T): T {
  return sanitizeJsonSafe(data);
}

// Connection test helper
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'systemConfig', 'connection_test'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase client is offline. Offline cache will be used.');
    }
    return false;
  }
}

// Client IP detection cache
let cachedIpAddress: string | null = null;

export async function getClientIpAddress(): Promise<string> {
  if (cachedIpAddress) return cachedIpAddress;
  try {
    const res = await fetch('https://api.ipify.org?format=json', {
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.ip) {
        cachedIpAddress = data.ip;
        return data.ip;
      }
    }
  } catch {
    // Offline or network restricted
  }
  cachedIpAddress = '192.168.1.104 (mahalliy)';
  return cachedIpAddress;
}

export function getCachedClientIpAddress(): string {
  return cachedIpAddress || '192.168.1.104 (mahalliy)';
}

export function getClientDeviceMetaSync(): {
  ipAddress: string;
  macAddress: string;
  deviceInfo: string;
} {
  const { macAddress, deviceInfo } = getClientDeviceMacAndInfo();
  return {
    ipAddress: getCachedClientIpAddress(),
    macAddress,
    deviceInfo,
  };
}

// -------------------------------------------------------------
// Device Persistent Hardware-Anchored MAC Address & Device Info
// -------------------------------------------------------------
const DEVICE_MAC_STORAGE_KEY = 'savdo_device_mac_v1';
let cachedDeviceMac: string | null = null;

function hashString32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  const expires = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

export function getClientDeviceMacAndInfo(): { macAddress: string; deviceInfo: string } {
  if (typeof window === 'undefined') {
    return { macAddress: 'DA:4F:8C:00:00:01', deviceInfo: 'Server [Web]' };
  }

  // Detect OS / Device & Mode (PWA vs Web)
  const ua = window.navigator.userAgent || '';
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const modeTag = isStandalone ? 'PWA' : 'Web';

  let osName = 'Qurilma';
  if (/android/i.test(ua)) osName = 'Android';
  else if (/iphone/i.test(ua)) osName = 'iPhone (iOS)';
  else if (/ipad/i.test(ua)) osName = 'iPad (iOS)';
  else if (/windows/i.test(ua)) osName = 'Windows PC';
  else if (/macintosh|mac os x/i.test(ua)) osName = 'MacOS';
  else if (/linux/i.test(ua)) osName = 'Linux';

  let browserName = 'Browser';
  if (/edg\//i.test(ua)) browserName = 'Edge';
  else if (/chrome|crios/i.test(ua)) browserName = 'Chrome';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browserName = 'Safari';
  else if (/firefox|fxios/i.test(ua)) browserName = 'Firefox';

  const deviceInfo = `${osName} • ${browserName} [${modeTag}]`;

  if (cachedDeviceMac) {
    return { macAddress: cachedDeviceMac, deviceInfo };
  }

  try {
    const storedLocal = localStorage.getItem(DEVICE_MAC_STORAGE_KEY);
    const storedCookie = readCookie(DEVICE_MAC_STORAGE_KEY);
    const existingMac = storedLocal || storedCookie;
    if (existingMac && /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(existingMac)) {
      cachedDeviceMac = existingMac.toUpperCase();
      if (!storedLocal) localStorage.setItem(DEVICE_MAC_STORAGE_KEY, cachedDeviceMac);
      if (!storedCookie) writeCookie(DEVICE_MAC_STORAGE_KEY, cachedDeviceMac);
      return { macAddress: cachedDeviceMac, deviceInfo };
    }

    // Generate deterministic hardware-prefix + unique device suffix
    const hwSignature = [
      window.navigator.platform || '',
      osName,
      window.screen?.width || 0,
      window.screen?.height || 0,
      window.screen?.colorDepth || 24,
      window.navigator.hardwareConcurrency || 4,
      (window.navigator as unknown as { deviceMemory?: number }).deviceMemory || 4,
    ].join('|');

    const hwHash = hashString32(hwSignature);
    // First byte: locally administered unicast MAC (bit 1 = 1, bit 0 = 0 -> e.g. DA, E2, F6...)
    const b0 = ((hwHash & 0xfc) | 0x02) & 0xff;
    const b1 = (hwHash >>> 8) & 0xff;
    const b2 = (hwHash >>> 16) & 0xff;

    // Last 3 bytes: unique per physical device instance
    const randSeed = Math.floor(Math.random() * 0xffffff);
    const b3 = (randSeed >>> 16) & 0xff;
    const b4 = (randSeed >>> 8) & 0xff;
    const b5 = randSeed & 0xff;

    const toHex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
    const generatedMac = [toHex(b0), toHex(b1), toHex(b2), toHex(b3), toHex(b4), toHex(b5)].join(':');

    cachedDeviceMac = generatedMac;
    localStorage.setItem(DEVICE_MAC_STORAGE_KEY, generatedMac);
    writeCookie(DEVICE_MAC_STORAGE_KEY, generatedMac);
    return { macAddress: generatedMac, deviceInfo };
  } catch {
    return { macAddress: 'DA:4F:8C:21:9B:07', deviceInfo };
  }
}

// -------------------------------------------------------------
// System Audit Log Service (with In-Memory Read/Write Cache)
// -------------------------------------------------------------
const SYSTEM_LOGS_STORAGE_KEY = 'savdo_system_logs_v1';
const SYSTEM_ARCHIVES_STORAGE_KEY = 'savdo_system_archives_v1';
let localSystemLogsCache: SystemLog[] | null = null;

// Seed initial realistic logs for previous and current months if local storage is blank
function getInitialSampleLogs(): SystemLog[] {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0-indexed

  // Dates for current month and previous month
  const prevMonthDate = new Date(currentYear, currentMonth - 1, 15, 14, 30, 0);
  const prevMonthDate2 = new Date(currentYear, currentMonth - 1, 22, 10, 15, 0);
  const prevMonthDate3 = new Date(currentYear, currentMonth - 1, 28, 16, 45, 0);
  const currMonthDate1 = new Date(currentYear, currentMonth, 2, 9, 0, 0);
  const currMonthDate2 = new Date(currentYear, currentMonth, 5, 11, 20, 0);
  const currMonthDate3 = new Date(currentYear, currentMonth, 10, 15, 10, 0);

  return [
    {
      id: 'log_seed_6',
      timestamp: currMonthDate3.toISOString(),
      userId: 'adminc1',
      userRole: 'admin',
      actionType: 'kirish',
      actionTitle: 'Tizimga kirish (adminc1 nazorat seansi)',
      details: 'adminc1 boshqaruvi orqali tizimga muvaffaqiyatli kirildi. IP va MAC tekshiruvi amalga oshirildi.',
      ipAddress: '195.158.12.84',
      macAddress: 'DA:4F:8C:10:A2:01',
      deviceInfo: 'Windows PC • Chrome [Web]',
    },
    {
      id: 'log_seed_5',
      timestamp: currMonthDate2.toISOString(),
      userId: 'agentc1',
      userRole: 'agent',
      actionType: 'amal_bajarish',
      actionTitle: 'Mijoz bilan amal: Jamshidbek Nurmatov',
      details: 'Joyiga borildi va to\'lov qabul qilindi: 1 500 000 so\'m (naqd). Qarzdorlik kamaytirildi.',
      ipAddress: '84.54.80.19',
      macAddress: 'E2:9A:34:7B:11:C8',
      deviceInfo: 'Android • Chrome [PWA]',
    },
    {
      id: 'log_seed_4',
      timestamp: currMonthDate1.toISOString(),
      userId: 'agentp1',
      userRole: 'agent',
      actionType: 'reja_tuzish',
      actionTitle: 'Kunlik savdo rejasi tuzildi (3 ta mijoz)',
      details: 'Akromjon Karimov, Jamshidbek Nurmatov, Nodirbek Aliyev rejaga kiritildi va tasdiqlandi.',
      ipAddress: '84.54.80.19',
      macAddress: 'F6:1C:55:89:4D:32',
      deviceInfo: 'iPhone (iOS) • Safari [PWA]',
    },
    {
      id: 'log_seed_3',
      timestamp: prevMonthDate3.toISOString(),
      userId: 'adminc',
      userRole: 'admin',
      actionType: 'ombor_kirimi',
      actionTitle: 'Omborga kirim: Castrol - Magnatec Motor moyi',
      details: '20 korobka (80 dona, 400 litr) qabul qilindi. Umumiy summa: 30 400 000 so\'m.',
      ipAddress: '195.158.12.84',
      macAddress: 'DA:4F:8C:10:A2:01',
      deviceInfo: 'Windows PC • Chrome [Web]',
    },
    {
      id: 'log_seed_2',
      timestamp: prevMonthDate2.toISOString(),
      userId: 'agentp1',
      userRole: 'agent',
      actionType: 'tushum_qabul',
      actionTitle: 'To\'lov qabul qilindi: Dilshod Rahimov',
      details: 'Bank o\'tkazmasi orqali 4 200 000 so\'m qabul qilindi va hisobga o\'tkazildi.',
      ipAddress: '84.54.80.25',
      macAddress: 'F6:1C:55:89:4D:32',
      deviceInfo: 'iPhone (iOS) • Safari [PWA]',
    },
    {
      id: 'log_seed_1',
      timestamp: prevMonthDate.toISOString(),
      userId: 'adminc1',
      userRole: 'admin',
      actionType: 'kirish',
      actionTitle: 'Tizimga kirish va xavfsizlik audit tekshiruvi',
      details: 'adminc1 orqali tizim loglari va agentlar amallari nazorat qilindi.',
      ipAddress: '195.158.12.84',
      macAddress: 'DA:4F:8C:10:A2:01',
      deviceInfo: 'Windows PC • Chrome [Web]',
    },
  ];
}

export function getLocalSystemLogs(): SystemLog[] {
  if (localSystemLogsCache) return localSystemLogsCache;
  try {
    const raw = localStorage.getItem(SYSTEM_LOGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        localSystemLogsCache = parsed;
        return parsed;
      }
    }
    localSystemLogsCache = [];
    return [];
  } catch {
    return [];
  }
}

export function saveLocalSystemLogs(logs: SystemLog[]): void {
  if (isOfflineNow()) return;
  try {
    const sliced = logs.slice(0, 2500);
    localSystemLogsCache = sliced;
    // Keep only a compact window in localStorage so mobile quota stays free for clients, plans & monthly indicators
    const persistWindow = sliced.slice(0, 200);
    try {
      localStorage.setItem(SYSTEM_LOGS_STORAGE_KEY, JSON.stringify(persistWindow));
    } catch {
      try {
        localStorage.setItem(SYSTEM_LOGS_STORAGE_KEY, JSON.stringify(sliced.slice(0, 50)));
      } catch {
        // Keep logs in memory only when mobile storage is completely full
      }
    }
  } catch (e) {
    console.error('Failed to save local system logs', e);
  }
}

export function deleteLocalSystemLogs(logIds: string[]): void {
  if (isOfflineNow()) return;
  try {
    const current = getLocalSystemLogs();
    const idSet = new Set(logIds);
    const updated = current.filter((l) => !idSet.has(l.id));
    saveLocalSystemLogs(updated);
  } catch (err) {
    console.error('Failed to delete local system logs', err);
  }
}

// -------------------------------------------------------------
// Multi-Device Chunked Cloud Snapshot + Server Relay Sync Engine
// -------------------------------------------------------------
const SHARED_CLOUD_DOC_ID = 'shared_cloud_state_v1';
const SNAP_META_DOC_ID = 'sync_snap_v2_meta';
const MONTHLY_PLANS_INDEX_DOC_ID = 'sync_snap_v2_monthly_plans_index';
const MONTHLY_PLAN_DOC_MONTH_KEY = '__monthly_plan_doc__';
const LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID = 'app_setting_agent_monthly_plan';
const AGENT_MONTHLY_PLAN_PERM_DOC_ID = 'sync_snap_v2_agent_monthly_plan_perm';
const MANAGED_PROFILES_DOC_ID = 'sync_snap_v2_managed_profiles';
const DEVICE_SESSIONS_DOC_ID = 'sync_snap_v2_device_sessions';
const ZAKUP_INTAKES_DOC_ID = 'sync_snap_v2_zakup_intakes';
const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;

let hasCleanedLegacyPermDoc = false;

interface MonthlyPlansIndexDoc {
  planIds: string[];
  deletedMonthlyPlanIds: string[];
  updatedAt: string;
}

const snapshotDocParseCache = new Map<string, { rawJson: string; parsed: any }>();

function parseDocPayloadJsonCached(docId: string, rawJson: string): any {
  const hit = snapshotDocParseCache.get(docId);
  if (hit && hit.rawJson === rawJson) {
    return hit.parsed;
  }
  const parsed = JSON.parse(rawJson);
  snapshotDocParseCache.set(docId, { rawJson, parsed });
  return parsed;
}

function extractMonthlyPlanFromFirestoreDoc(docId: string, rawDoc: any): MonthlyPlan | null {
  if (!rawDoc || typeof rawDoc !== 'object') return null;
  if (
    docId === SNAP_META_DOC_ID ||
    docId === SHARED_CLOUD_DOC_ID ||
    docId === MONTHLY_PLANS_INDEX_DOC_ID ||
    docId === AGENT_MONTHLY_PLAN_PERM_DOC_ID ||
    docId === LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID ||
    docId === MANAGED_PROFILES_DOC_ID ||
    docId.startsWith('sync_snap_v2_')
  ) {
    return null;
  }
  if (rawDoc.monthKey === MONTHLY_PLAN_DOC_MONTH_KEY && typeof rawDoc.payloadJson === 'string') {
    try {
      const parsed = parseDocPayloadJsonCached(docId, rawDoc.payloadJson);
      if (isValidMonthlyPlanRecord(parsed)) {
        return parsed;
      }
    } catch {
      return null;
    }
    return null;
  }
  if (isValidMonthlyPlanRecord(rawDoc)) {
    return rawDoc;
  }
  return null;
}

function mergeMonthlyPlanLists(
  lists: Array<MonthlyPlan[] | undefined | null>,
  deletedPlanSet: Set<string>
): MonthlyPlan[] {
  const mpMap = new Map<string, MonthlyPlan>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const mp of list) {
      if (!isValidMonthlyPlanRecord(mp) || deletedPlanSet.has(mp.id)) continue;
      const ex = mpMap.get(mp.id);
      if (!ex) {
        mpMap.set(mp.id, mp);
        continue;
      }
      const exMs = new Date(ex.updatedAt || ex.createdAt || 0).getTime();
      const newMs = new Date(mp.updatedAt || mp.createdAt || 0).getTime();
      const exHist = ex.editHistory?.length || 0;
      const newHist = mp.editHistory?.length || 0;
      if (newHist > exHist || (newHist === exHist && newMs >= exMs)) {
        mpMap.set(mp.id, mp);
      }
    }
  }
  return Array.from(mpMap.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );
}

function isValidMonthlyPlanRecord(mp: any): mp is MonthlyPlan {
  if (!mp || typeof mp !== 'object') return false;
  const id = typeof mp.id === 'string' ? mp.id : '';
  if (!id) return false;
  if (
    id === SNAP_META_DOC_ID ||
    id === SHARED_CLOUD_DOC_ID ||
    id === AGENT_MONTHLY_PLAN_PERM_DOC_ID ||
    id === LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID ||
    id === MANAGED_PROFILES_DOC_ID ||
    id.startsWith('sync_snap_v2_') ||
    isLegacyWipedRecord(id)
  ) {
    return false;
  }
  if (typeof mp.payloadJson === 'string' || mp.monthKey === '__sync_snapshot__') {
    return false;
  }
  if (typeof mp.startDate !== 'string' || typeof mp.endDate !== 'string') {
    return false;
  }
  const sYmd = mp.startDate.slice(0, 10);
  const eYmd = mp.endDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(eYmd)) {
    return false;
  }
  const sMs = new Date(`${sYmd}T00:00:00`).getTime();
  const eMs = new Date(`${eYmd}T00:00:00`).getTime();
  return Number.isFinite(sMs) && Number.isFinite(eMs);
}

let isFirestoreSdkQuotaExhausted = true; // Use compact chunked REST snapshots instead of 400-doc gRPC batches
let firestoreCooldownUntil = 0;
let firestoreQuotaHit = false;
let firestoreConsecutive429s = 0;
let hasCompletedInitialCloudMerge = false;
let activeBidirectionalSyncPromise: Promise<boolean> | null = null;

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 12000
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function isFirestoreQuotaLimited(): boolean {
  return firestoreQuotaHit && Date.now() < firestoreCooldownUntil;
}

export async function pushToServerRelay(payload: Record<string, any>): Promise<any | null> {
  if (typeof window === 'undefined' || isOfflineNow()) return null;
  try {
    const res = await fetchWithTimeout(
      '/api/sync-state',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanFirestoreData(payload)),
      },
      12000
    );
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      return await res.json();
    }
  } catch {
    // ignore transient offline errors or static hosts without /api
  }
  return null;
}

interface CloudStatePayload {
  clients: Client[];
  warehouseProducts: WarehouseProduct[];
  zakupIntakes?: WarehouseZakupIntake[];
  dailyPlans: any[];
  systemLogs: SystemLog[];
  monthlyPlans?: MonthlyPlan[];
  agentMonthlyPlanPermission?: AgentMonthlyPlanPermission;
  managedProfiles?: ManagedUserProfile[];
  deviceSessions?: UserDeviceSession[];
  deletedClientIds: string[];
  deletedWarehouseIds: string[];
  deletedZakupIds?: string[];
  deletedPlanIds: string[];
  updatedAt: string;
  _metaClientChunks?: number;
  _metaWarehouseChunks?: number;
  _metaPlanChunks?: number;
  _metaLogChunks?: number;
}

const lastKnownDocJsonById = new Map<string, string>();

async function readFirestoreDocJson(docId: string): Promise<any | null> {
  try {
    const url = `${FIRESTORE_REST_BASE}/monthlyPlans/${docId}?key=${firebaseConfig.apiKey}`;
    const res = await fetchWithTimeout(url, { cache: 'no-store' }, 12000);
    if (!res.ok) return null;
    const docData = await res.json();
    const rawJson = docData?.fields?.payloadJson?.stringValue;
    if (!rawJson || typeof rawJson !== 'string') return null;
    lastKnownDocJsonById.set(docId, rawJson);
    return parseDocPayloadJsonCached(docId, rawJson);
  } catch {
    return null;
  }
}

async function patchFirestoreDocJson(
  docId: string,
  jsonStr: string,
  monthKey = '__sync_snapshot__',
  skipIfSameJson = false
): Promise<'ok' | 'quota' | 'error'> {
  if (isOfflineNow()) return 'error';
  if (skipIfSameJson && lastKnownDocJsonById.get(docId) === jsonStr) {
    return 'ok';
  }
  if (Date.now() < firestoreCooldownUntil) return 'quota';
  try {
    const url = `${FIRESTORE_REST_BASE}/monthlyPlans/${docId}?key=${firebaseConfig.apiKey}`;
    const bodyStr = JSON.stringify({
      fields: {
        id: { stringValue: docId },
        monthKey: { stringValue: monthKey },
        payloadJson: { stringValue: jsonStr },
        updatedAt: { stringValue: new Date().toISOString() },
      },
    });
    const res = await fetchWithTimeout(
      url,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
      },
      15000
    );
    if (res.status === 200) {
      firestoreQuotaHit = false;
      firestoreConsecutive429s = 0;
      firestoreCooldownUntil = 0;
      lastKnownDocJsonById.set(docId, jsonStr);
      return 'ok';
    }
    if (res.status === 429) {
      firestoreQuotaHit = true;
      firestoreConsecutive429s += 1;
      const backoffMs = Math.min(300_000, 60_000 * firestoreConsecutive429s);
      firestoreCooldownUntil = Date.now() + backoffMs;
      return 'quota';
    }
    return 'error';
  } catch {
    return 'error';
  }
}

async function patchDocsWithConcurrency(
  tasks: Array<{ docId: string; jsonStr: string; monthKey?: string; skipIfSame?: boolean }>,
  concurrency = 6
): Promise<'ok' | 'quota'> {
  if (tasks.length === 0) return 'ok';
  let quotaHit = false;
  for (let i = 0; i < tasks.length; i += concurrency) {
    if (quotaHit) return 'quota';
    const batch = tasks.slice(i, i + concurrency);
    const statuses = await Promise.all(
      batch.map((t) =>
        patchFirestoreDocJson(t.docId, t.jsonStr, t.monthKey || '__sync_snapshot__', Boolean(t.skipIfSame))
      )
    );
    if (statuses.includes('quota')) {
      quotaHit = true;
      return 'quota';
    }
  }
  return quotaHit ? 'quota' : 'ok';
}

async function deleteFirestoreDoc(docId: string): Promise<void> {
  if (isOfflineNow()) return;
  if (Date.now() < firestoreCooldownUntil) return;
  try {
    const url = `${FIRESTORE_REST_BASE}/monthlyPlans/${docId}?key=${firebaseConfig.apiKey}`;
    await fetchWithTimeout(url, { method: 'DELETE' }, 10000);
  } catch {
    // ignore cleanup failures
  }
}

function cleanupLegacyAgentPermDocOnce(): void {
  if (hasCleanedLegacyPermDoc || typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  hasCleanedLegacyPermDoc = true;
  deleteFirestoreDoc(LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID);
}

function chunkItemsAsWrappedJsonStrings<T>(items: T[], maxBytes = 320_000): string[] {
  if (!items || items.length === 0) return [];
  const chunks: string[] = [];
  let parts: string[] = [];
  let currentBytes = 11; // '{"items":[]}'
  for (let i = 0; i < items.length; i++) {
    const serialized = JSON.stringify(items[i]) ?? 'null';
    const len = serialized.length + (parts.length > 0 ? 1 : 0);
    if (parts.length > 0 && currentBytes + len > maxBytes) {
      chunks.push(`{"items":[${parts.join(',')}]}`);
      parts = [serialized];
      currentBytes = 11 + serialized.length;
    } else {
      parts.push(serialized);
      currentBytes += len;
    }
  }
  if (parts.length > 0) {
    chunks.push(`{"items":[${parts.join(',')}]}`);
  }
  return chunks;
}

let latestOnSnapshotCloudPayload: CloudStatePayload | null = null;

function parseMonthlySnapshotDocs(
  docs: Array<{ id: string; data: () => any }>
): CloudStatePayload | null {
  try {
    let meta: any = null;
    const clientChunks = new Map<number, any[]>();
    const whChunks = new Map<number, any[]>();
    const planChunks = new Map<number, any[]>();
    const logChunks = new Map<number, any[]>();
    let legacySnap: CloudStatePayload | null = null;

    let standalonePerm: AgentMonthlyPlanPermission | undefined;
    let standaloneProfiles: ManagedUserProfile[] | undefined;
    let standaloneDeviceSessions: UserDeviceSession[] | undefined;
    let standaloneZakupIntakes: WarehouseZakupIntake[] | undefined;
    let standaloneDeletedZakupIds: string[] = [];
    let monthlyIndex: MonthlyPlansIndexDoc | null = null;
    const standaloneMonthlyPlans: MonthlyPlan[] = [];

    for (const d of docs) {
      const data = d.data();
      if (!data) continue;
      if (d.id === SNAP_META_DOC_ID && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        meta = parseDocPayloadJsonCached(d.id, data.payloadJson);
      } else if (d.id === MONTHLY_PLANS_INDEX_DOC_ID && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const parsedIdx = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (parsedIdx && typeof parsedIdx === 'object') {
          monthlyIndex = {
            planIds: Array.isArray(parsedIdx.planIds) ? parsedIdx.planIds : [],
            deletedMonthlyPlanIds: Array.isArray(parsedIdx.deletedMonthlyPlanIds)
              ? parsedIdx.deletedMonthlyPlanIds
              : [],
            updatedAt: typeof parsedIdx.updatedAt === 'string' ? parsedIdx.updatedAt : '',
          };
        }
      } else if (d.id === AGENT_MONTHLY_PLAN_PERM_DOC_ID && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const parsedPerm = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (parsedPerm && typeof parsedPerm === 'object') {
          standalonePerm = parsedPerm as AgentMonthlyPlanPermission;
        }
      } else if (d.id === MANAGED_PROFILES_DOC_ID && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const parsedProf = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (Array.isArray(parsedProf)) {
          standaloneProfiles = parsedProf as ManagedUserProfile[];
        } else if (parsedProf && Array.isArray(parsedProf.profiles)) {
          standaloneProfiles = parsedProf.profiles as ManagedUserProfile[];
        }
      } else if (d.id === DEVICE_SESSIONS_DOC_ID && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const parsedDev = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (Array.isArray(parsedDev)) {
          standaloneDeviceSessions = parsedDev as UserDeviceSession[];
        } else if (parsedDev && Array.isArray(parsedDev.sessions)) {
          standaloneDeviceSessions = parsedDev.sessions as UserDeviceSession[];
        }
      } else if (d.id === ZAKUP_INTAKES_DOC_ID && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const parsedZakup = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (Array.isArray(parsedZakup)) {
          standaloneZakupIntakes = parsedZakup as WarehouseZakupIntake[];
        } else if (parsedZakup && Array.isArray(parsedZakup.items)) {
          standaloneZakupIntakes = parsedZakup.items as WarehouseZakupIntake[];
          if (Array.isArray(parsedZakup.deletedIds)) {
            standaloneDeletedZakupIds = parsedZakup.deletedIds;
          }
        }
      } else if (d.id.startsWith('sync_snap_v2_clients_') && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const idx = Number(d.id.replace('sync_snap_v2_clients_', ''));
        const parsed = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (!isNaN(idx) && Array.isArray(parsed?.items)) clientChunks.set(idx, parsed.items);
      } else if (d.id.startsWith('sync_snap_v2_warehouse_') && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const idx = Number(d.id.replace('sync_snap_v2_warehouse_', ''));
        const parsed = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (!isNaN(idx) && Array.isArray(parsed?.items)) whChunks.set(idx, parsed.items);
      } else if (d.id.startsWith('sync_snap_v2_plans_') && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const idx = Number(d.id.replace('sync_snap_v2_plans_', ''));
        const parsed = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (!isNaN(idx) && Array.isArray(parsed?.items)) planChunks.set(idx, parsed.items);
      } else if (d.id.startsWith('sync_snap_v2_logs_') && typeof data.payloadJson === 'string') {
        lastKnownDocJsonById.set(d.id, data.payloadJson);
        const idx = Number(d.id.replace('sync_snap_v2_logs_', ''));
        const parsed = parseDocPayloadJsonCached(d.id, data.payloadJson);
        if (!isNaN(idx) && Array.isArray(parsed?.items)) logChunks.set(idx, parsed.items);
      } else if (d.id === SHARED_CLOUD_DOC_ID && typeof data.payloadJson === 'string') {
        legacySnap = parseDocPayloadJsonCached(d.id, data.payloadJson) as CloudStatePayload;
      } else {
        const mp = extractMonthlyPlanFromFirestoreDoc(d.id, data);
        if (mp) {
          standaloneMonthlyPlans.push(mp);
        }
      }
    }

    if (
      meta ||
      monthlyIndex ||
      standaloneMonthlyPlans.length > 0 ||
      standalonePerm ||
      standaloneProfiles ||
      standaloneDeviceSessions ||
      standaloneZakupIntakes ||
      clientChunks.size > 0 ||
      whChunks.size > 0 ||
      planChunks.size > 0 ||
      logChunks.size > 0
    ) {
      const clients: Client[] = [];
      Array.from(clientChunks.keys())
        .sort((a, b) => a - b)
        .forEach((k) => clients.push(...(clientChunks.get(k) || [])));

      const warehouseProducts: WarehouseProduct[] = [];
      Array.from(whChunks.keys())
        .sort((a, b) => a - b)
        .forEach((k) => warehouseProducts.push(...(whChunks.get(k) || [])));

      const dailyPlans: any[] = [];
      Array.from(planChunks.keys())
        .sort((a, b) => a - b)
        .forEach((k) => dailyPlans.push(...(planChunks.get(k) || [])));

      const combinedLogsMap = new Map<string, SystemLog>();
      if (Array.isArray(meta?.systemLogs)) {
        meta.systemLogs.forEach((l: SystemLog) => {
          if (l && l.id) combinedLogsMap.set(l.id, l);
        });
      }
      Array.from(logChunks.keys())
        .sort((a, b) => a - b)
        .forEach((k) => {
          (logChunks.get(k) || []).forEach((l: SystemLog) => {
            if (l && l.id) combinedLogsMap.set(l.id, l);
          });
        });

      const systemLogs = Array.from(combinedLogsMap.values()).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      const metaPerm =
        meta?.agentMonthlyPlanPermission && typeof meta.agentMonthlyPlanPermission === 'object'
          ? (meta.agentMonthlyPlanPermission as AgentMonthlyPlanPermission)
          : undefined;
      let resolvedPerm = metaPerm;
      if (standalonePerm) {
        const sMs = standalonePerm.updatedAt ? new Date(standalonePerm.updatedAt).getTime() : 0;
        const mMs = metaPerm?.updatedAt ? new Date(metaPerm.updatedAt).getTime() : 0;
        if (!metaPerm || (Number.isFinite(sMs) && (!Number.isFinite(mMs) || sMs >= mMs))) {
          resolvedPerm = standalonePerm;
        }
      }

      const deletedPlanIdsSet = new Set<string>([
        ...(Array.isArray(meta?.deletedPlanIds) ? meta.deletedPlanIds : []),
        ...(monthlyIndex?.deletedMonthlyPlanIds || []),
      ]);

      const mergedMonthlyPlans = mergeMonthlyPlanLists(
        [
          Array.isArray(meta?.monthlyPlans) ? meta.monthlyPlans : undefined,
          standaloneMonthlyPlans,
        ],
        deletedPlanIdsSet
      );

      const latestUpdatedAt = (() => {
        const candidates = [meta?.updatedAt, monthlyIndex?.updatedAt].filter(
          (x): x is string => typeof x === 'string' && x.length > 0
        );
        if (candidates.length === 0) return new Date().toISOString();
        return candidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];
      })();

      const resolvedManagedProfiles =
        Array.isArray(meta?.managedProfiles) || standaloneProfiles
          ? mergeManagedProfilesLists([
              Array.isArray(meta?.managedProfiles) ? meta.managedProfiles : undefined,
              standaloneProfiles,
            ])
          : undefined;

      const resolvedDeviceSessions =
        Array.isArray(meta?.deviceSessions) || standaloneDeviceSessions
          ? mergeDeviceSessionsLists([
              Array.isArray(meta?.deviceSessions) ? meta.deviceSessions : undefined,
              standaloneDeviceSessions,
            ])
          : undefined;

      const deletedZakupIdsSet = new Set<string>([
        ...(Array.isArray(meta?.deletedZakupIds) ? meta.deletedZakupIds : []),
        ...standaloneDeletedZakupIds,
      ]);

      return {
        clients,
        warehouseProducts,
        zakupIntakes: (standaloneZakupIntakes || []).filter(
          (z) => z && z.id && !deletedZakupIdsSet.has(z.id) && !isLegacyWipedRecord(z.id)
        ),
        dailyPlans,
        monthlyPlans:
          Array.isArray(meta?.monthlyPlans) ||
          standaloneMonthlyPlans.length > 0 ||
          Boolean(monthlyIndex)
            ? mergedMonthlyPlans
            : undefined,
        agentMonthlyPlanPermission: resolvedPerm,
        managedProfiles: resolvedManagedProfiles,
        deviceSessions: resolvedDeviceSessions,
        systemLogs,
        deletedClientIds: Array.isArray(meta?.deletedClientIds) ? meta.deletedClientIds : [],
        deletedWarehouseIds: Array.isArray(meta?.deletedWarehouseIds)
          ? meta.deletedWarehouseIds
          : [],
        deletedZakupIds: Array.from(deletedZakupIdsSet),
        deletedPlanIds: Array.from(deletedPlanIdsSet),
        updatedAt: latestUpdatedAt,
        _metaClientChunks: Number(meta?.clientChunksCount) || 0,
        _metaWarehouseChunks: Number(meta?.warehouseChunksCount) || 0,
        _metaPlanChunks: Number(meta?.planChunksCount) || 0,
        _metaLogChunks: Number(meta?.logChunksCount) || 0,
      };
    }

    return legacySnap;
  } catch {
    return null;
  }
}

let lastReadFirestoreMetaUpdatedAt = '';
let lastReadMonthlyIndexUpdatedAt = '';
let lastReadManagedProfilesUpdatedAt = '';
let lastReadDeviceSessionsUpdatedAt = '';
let lastReadZakupIntakesUpdatedAt = '';
let cachedFirestoreSnapshot: CloudStatePayload | null = null;
let lastReadCloudWasUnchanged = false;

async function readFirestoreCloudSnapshot(forceFull = false): Promise<CloudStatePayload | null> {
  if (typeof window === 'undefined') return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  lastReadCloudWasUnchanged = false;
  let restResult: CloudStatePayload | null = null;
  try {
    // 1. Try reading chunked v2 metadata + dedicated monthly plans index + managed profiles + device sessions + zakup intakes via REST in parallel
    const [meta, monthlyIndex, profilesDoc, devicesDoc, zakupDoc] = await Promise.all([
      readFirestoreDocJson(SNAP_META_DOC_ID),
      readFirestoreDocJson(MONTHLY_PLANS_INDEX_DOC_ID),
      readFirestoreDocJson(MANAGED_PROFILES_DOC_ID),
      readFirestoreDocJson(DEVICE_SESSIONS_DOC_ID),
      readFirestoreDocJson(ZAKUP_INTAKES_DOC_ID),
    ]);
    const indexUpdatedAt =
      monthlyIndex && typeof monthlyIndex.updatedAt === 'string' ? monthlyIndex.updatedAt : '';
    const profilesUpdatedAt =
      profilesDoc && typeof profilesDoc.updatedAt === 'string' ? profilesDoc.updatedAt : '';
    const devicesUpdatedAt =
      devicesDoc && typeof devicesDoc.updatedAt === 'string' ? devicesDoc.updatedAt : '';
    const zakupUpdatedAt =
      zakupDoc && typeof zakupDoc.updatedAt === 'string' ? zakupDoc.updatedAt : '';
    const standaloneProfilesList = Array.isArray(profilesDoc)
      ? profilesDoc
      : Array.isArray(profilesDoc?.profiles)
      ? profilesDoc.profiles
      : undefined;
    const standaloneDevicesList = Array.isArray(devicesDoc)
      ? devicesDoc
      : Array.isArray(devicesDoc?.sessions)
      ? devicesDoc.sessions
      : undefined;
    const standaloneZakupList: WarehouseZakupIntake[] = Array.isArray(zakupDoc)
      ? zakupDoc
      : Array.isArray(zakupDoc?.items)
      ? zakupDoc.items
      : [];
    const standaloneDeletedZakupIds: string[] = Array.isArray(zakupDoc?.deletedIds)
      ? zakupDoc.deletedIds
      : [];

    if (meta && typeof meta === 'object') {
      const metaUpdatedAt = typeof meta.updatedAt === 'string' ? meta.updatedAt : '';
      const metaUnchanged = Boolean(
        metaUpdatedAt && metaUpdatedAt === lastReadFirestoreMetaUpdatedAt
      );
      const indexUnchanged = indexUpdatedAt === lastReadMonthlyIndexUpdatedAt;
      const profilesUnchanged = profilesUpdatedAt === lastReadManagedProfilesUpdatedAt;
      const devicesUnchanged = devicesUpdatedAt === lastReadDeviceSessionsUpdatedAt;
      const zakupUnchanged = zakupUpdatedAt === lastReadZakupIntakesUpdatedAt;
      if (
        !forceFull &&
        metaUnchanged &&
        indexUnchanged &&
        profilesUnchanged &&
        devicesUnchanged &&
        zakupUnchanged &&
        cachedFirestoreSnapshot
      ) {
        lastReadCloudWasUnchanged = true;
        return cachedFirestoreSnapshot;
      }

      const deletedPlanIdsSet = new Set<string>([
        ...(Array.isArray(meta.deletedPlanIds) ? meta.deletedPlanIds : []),
        ...(Array.isArray(monthlyIndex?.deletedMonthlyPlanIds)
          ? monthlyIndex.deletedMonthlyPlanIds
          : []),
      ]);

      const standalonePlanIds = new Set<string>();
      if (Array.isArray(monthlyIndex?.planIds)) {
        monthlyIndex.planIds.forEach((id: unknown) => {
          if (typeof id === 'string' && id && !deletedPlanIdsSet.has(id)) {
            standalonePlanIds.add(id);
          }
        });
      }
      if (Array.isArray(meta.monthlyPlanIds)) {
        meta.monthlyPlanIds.forEach((id: unknown) => {
          if (typeof id === 'string' && id && !deletedPlanIdsSet.has(id)) {
            standalonePlanIds.add(id);
          }
        });
      }

      // Fast path: when meta itself is unchanged (only small standalone docs like deviceSessions, profiles, zakup, or monthlyIndex changed),
      // patch ONLY the changed lightweight docs onto cachedFirestoreSnapshot without re-downloading client/warehouse/plan/log chunks!
      if (!forceFull && metaUnchanged && cachedFirestoreSnapshot) {
        let nextSnap: CloudStatePayload = { ...cachedFirestoreSnapshot };

        if (!indexUnchanged) {
          const fetchedPlans = await Promise.all(
            Array.from(standalonePlanIds).map((pid) => readFirestoreDocJson(pid))
          );
          const validStandalone = fetchedPlans.filter(isValidMonthlyPlanRecord);
          nextSnap.monthlyPlans = mergeMonthlyPlanLists(
            [
              Array.isArray(meta.monthlyPlans) ? meta.monthlyPlans : undefined,
              validStandalone,
            ],
            deletedPlanIdsSet
          );
          nextSnap.deletedPlanIds = Array.from(
            new Set<string>([
              ...(cachedFirestoreSnapshot.deletedPlanIds || []),
              ...Array.from(deletedPlanIdsSet),
            ])
          );
          lastReadMonthlyIndexUpdatedAt = indexUpdatedAt;
        }

        if (!profilesUnchanged && (Array.isArray(meta.managedProfiles) || standaloneProfilesList)) {
          nextSnap.managedProfiles = mergeManagedProfilesLists([
            cachedFirestoreSnapshot.managedProfiles,
            Array.isArray(meta.managedProfiles) ? meta.managedProfiles : undefined,
            standaloneProfilesList,
          ]);
          lastReadManagedProfilesUpdatedAt = profilesUpdatedAt;
        }

        if (!devicesUnchanged && (Array.isArray(meta.deviceSessions) || standaloneDevicesList)) {
          nextSnap.deviceSessions = mergeDeviceSessionsLists([
            cachedFirestoreSnapshot.deviceSessions,
            Array.isArray(meta.deviceSessions) ? meta.deviceSessions : undefined,
            standaloneDevicesList,
          ]);
          lastReadDeviceSessionsUpdatedAt = devicesUpdatedAt;
        }

        if (!zakupUnchanged) {
          const deletedZakupSet = new Set<string>([
            ...(Array.isArray(meta.deletedZakupIds) ? meta.deletedZakupIds : []),
            ...standaloneDeletedZakupIds,
          ]);
          nextSnap.zakupIntakes = standaloneZakupList.filter(
            (z) => z && z.id && !deletedZakupSet.has(z.id) && !isLegacyWipedRecord(z.id)
          );
          nextSnap.deletedZakupIds = Array.from(deletedZakupSet);
          lastReadZakupIntakesUpdatedAt = zakupUpdatedAt;
        }

        cachedFirestoreSnapshot = nextSnap;
        return nextSnap;
      }

      const metaClientChunks = Number(meta.clientChunksCount) || 0;
      const metaWarehouseChunks = Number(meta.warehouseChunksCount) || 0;
      const metaPlanChunks = Number(meta.planChunksCount) || 0;
      const metaLogChunks = Number(meta.logChunksCount) || 0;

      const clientChunksToRead = Math.max(metaClientChunks, 1);
      const warehouseChunksToRead = Math.max(metaWarehouseChunks, 1);
      const planChunksToRead = Math.max(metaPlanChunks, 1);

      const fetchPromises: Promise<{ type: string; items: any[] }>[] = [];
      for (let i = 0; i < clientChunksToRead; i++) {
        fetchPromises.push(
          readFirestoreDocJson(`sync_snap_v2_clients_${i}`).then((d) => ({
            type: 'clients',
            items: Array.isArray(d?.items) ? d.items : [],
          }))
        );
      }
      for (let i = 0; i < warehouseChunksToRead; i++) {
        fetchPromises.push(
          readFirestoreDocJson(`sync_snap_v2_warehouse_${i}`).then((d) => ({
            type: 'warehouse',
            items: Array.isArray(d?.items) ? d.items : [],
          }))
        );
      }
      for (let i = 0; i < planChunksToRead; i++) {
        fetchPromises.push(
          readFirestoreDocJson(`sync_snap_v2_plans_${i}`).then((d) => ({
            type: 'plans',
            items: Array.isArray(d?.items) ? d.items : [],
          }))
        );
      }
      for (let i = 0; i < metaLogChunks; i++) {
        fetchPromises.push(
          readFirestoreDocJson(`sync_snap_v2_logs_${i}`).then((d) => ({
            type: 'logs',
            items: Array.isArray(d?.items) ? d.items : [],
          }))
        );
      }
      Array.from(standalonePlanIds).forEach((pid) => {
        fetchPromises.push(
          readFirestoreDocJson(pid).then((d) => ({
            type: 'monthly_plan',
            items: isValidMonthlyPlanRecord(d) ? [d] : [],
          }))
        );
      });

      const results = await Promise.all(fetchPromises);
      const clients: Client[] = [];
      const warehouseProducts: WarehouseProduct[] = [];
      const dailyPlans: any[] = [];
      const standaloneMonthlyPlans: MonthlyPlan[] = [];
      const logsMap = new Map<string, SystemLog>();
      if (Array.isArray(meta.systemLogs)) {
        meta.systemLogs.forEach((l: SystemLog) => {
          if (l && l.id) logsMap.set(l.id, l);
        });
      }
      for (const r of results) {
        if (r.type === 'clients') clients.push(...r.items);
        else if (r.type === 'warehouse') warehouseProducts.push(...r.items);
        else if (r.type === 'plans') dailyPlans.push(...r.items);
        else if (r.type === 'monthly_plan') standaloneMonthlyPlans.push(...r.items);
        else if (r.type === 'logs') {
          r.items.forEach((l: SystemLog) => {
            if (l && l.id) logsMap.set(l.id, l);
          });
        }
      }

      const systemLogs = Array.from(logsMap.values()).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      const mergedMonthlyPlans = mergeMonthlyPlanLists(
        [
          Array.isArray(meta.monthlyPlans) ? meta.monthlyPlans : undefined,
          standaloneMonthlyPlans,
        ],
        deletedPlanIdsSet
      );

      const resolvedManagedProfiles =
        Array.isArray(meta.managedProfiles) || standaloneProfilesList
          ? mergeManagedProfilesLists([
              Array.isArray(meta.managedProfiles) ? meta.managedProfiles : undefined,
              standaloneProfilesList,
            ])
          : undefined;

      const resolvedDeviceSessions =
        Array.isArray(meta.deviceSessions) || standaloneDevicesList
          ? mergeDeviceSessionsLists([
              Array.isArray(meta.deviceSessions) ? meta.deviceSessions : undefined,
              standaloneDevicesList,
            ])
          : undefined;

      const deletedZakupSet = new Set<string>([
        ...(Array.isArray(meta.deletedZakupIds) ? meta.deletedZakupIds : []),
        ...standaloneDeletedZakupIds,
      ]);

      restResult = {
        clients,
        warehouseProducts,
        zakupIntakes: standaloneZakupList.filter(
          (z) => z && z.id && !deletedZakupSet.has(z.id) && !isLegacyWipedRecord(z.id)
        ),
        dailyPlans,
        monthlyPlans:
          Array.isArray(meta.monthlyPlans) ||
          standaloneMonthlyPlans.length > 0 ||
          Boolean(monthlyIndex)
            ? mergedMonthlyPlans
            : undefined,
        agentMonthlyPlanPermission:
          meta.agentMonthlyPlanPermission && typeof meta.agentMonthlyPlanPermission === 'object'
            ? meta.agentMonthlyPlanPermission
            : undefined,
        managedProfiles: resolvedManagedProfiles,
        deviceSessions: resolvedDeviceSessions,
        systemLogs,
        deletedClientIds: Array.isArray(meta.deletedClientIds) ? meta.deletedClientIds : [],
        deletedWarehouseIds: Array.isArray(meta.deletedWarehouseIds) ? meta.deletedWarehouseIds : [],
        deletedZakupIds: Array.from(deletedZakupSet),
        deletedPlanIds: Array.from(deletedPlanIdsSet),
        updatedAt: meta.updatedAt || indexUpdatedAt || new Date().toISOString(),
        _metaClientChunks: metaClientChunks,
        _metaWarehouseChunks: metaWarehouseChunks,
        _metaPlanChunks: metaPlanChunks,
        _metaLogChunks: metaLogChunks,
      };
    } else {
      // 2. If meta is missing, probe chunk 0 docs, monthly index, or legacy snapshot directly
      const [c0, w0, p0, legacy] = await Promise.all([
        readFirestoreDocJson('sync_snap_v2_clients_0'),
        readFirestoreDocJson('sync_snap_v2_warehouse_0'),
        readFirestoreDocJson('sync_snap_v2_plans_0'),
        readFirestoreDocJson(SHARED_CLOUD_DOC_ID),
      ]);
      const deletedFromIndex = new Set<string>(
        Array.isArray(monthlyIndex?.deletedMonthlyPlanIds)
          ? monthlyIndex.deletedMonthlyPlanIds
          : []
      );
      const indexPlanIds: string[] = Array.isArray(monthlyIndex?.planIds)
        ? monthlyIndex.planIds.filter(
            (id: unknown): id is string => typeof id === 'string' && !deletedFromIndex.has(id)
          )
        : [];
      const fetchedStandalone =
        indexPlanIds.length > 0
          ? (await Promise.all(indexPlanIds.map((pid) => readFirestoreDocJson(pid)))).filter(
              isValidMonthlyPlanRecord
            )
          : [];

      if (c0 || w0 || p0 || fetchedStandalone.length > 0 || monthlyIndex || standaloneZakupList.length > 0) {
        const deletedZakupSet = new Set<string>(standaloneDeletedZakupIds);
        restResult = {
          clients: Array.isArray(c0?.items) ? c0.items : [],
          warehouseProducts: Array.isArray(w0?.items) ? w0.items : [],
          zakupIntakes: standaloneZakupList.filter(
            (z) => z && z.id && !deletedZakupSet.has(z.id) && !isLegacyWipedRecord(z.id)
          ),
          dailyPlans: Array.isArray(p0?.items) ? p0.items : [],
          monthlyPlans:
            fetchedStandalone.length > 0 || Boolean(monthlyIndex)
              ? mergeMonthlyPlanLists([fetchedStandalone], deletedFromIndex)
              : undefined,
          systemLogs: [],
          deletedClientIds: [],
          deletedWarehouseIds: [],
          deletedZakupIds: Array.from(deletedZakupSet),
          deletedPlanIds: Array.from(deletedFromIndex),
          updatedAt: indexUpdatedAt || zakupUpdatedAt || new Date().toISOString(),
          _metaClientChunks: 0,
          _metaWarehouseChunks: 0,
          _metaPlanChunks: 0,
        };
      } else if (legacy && typeof legacy === 'object') {
        restResult = legacy as CloudStatePayload;
      }
    }

    const restHasExpectedClients =
      !restResult?._metaClientChunks || (restResult?.clients.length || 0) > 0;
    const restHasExpectedWh =
      !restResult?._metaWarehouseChunks || (restResult?.warehouseProducts.length || 0) > 0;
    const restHasExpectedPlans =
      !restResult?._metaPlanChunks || (restResult?.dailyPlans.length || 0) > 0;

    if (
      restResult &&
      restHasExpectedClients &&
      restHasExpectedWh &&
      restHasExpectedPlans &&
      (restResult.clients.length > 0 ||
        restResult.warehouseProducts.length > 0 ||
        (restResult.zakupIntakes && restResult.zakupIntakes.length > 0) ||
        restResult.dailyPlans.length > 0 ||
        (restResult.monthlyPlans && restResult.monthlyPlans.length > 0))
    ) {
      if (meta && typeof meta.updatedAt === 'string' && meta.updatedAt) {
        lastReadFirestoreMetaUpdatedAt = meta.updatedAt;
      } else if (restResult.updatedAt) {
        lastReadFirestoreMetaUpdatedAt = restResult.updatedAt;
      }
      lastReadMonthlyIndexUpdatedAt = indexUpdatedAt;
      lastReadManagedProfilesUpdatedAt = profilesUpdatedAt;
      lastReadDeviceSessionsUpdatedAt = devicesUpdatedAt;
      lastReadZakupIntakesUpdatedAt = zakupUpdatedAt;
      cachedFirestoreSnapshot = restResult;
      return restResult;
    }
  } catch {
    restResult = null;
  }

  // 3. SDK WebChannel fallback via getDocsFromServer (works even if REST fetch is blocked on mobile network/browser)
  try {
    const sdkSnap = await getDocsFromServer(collection(db, 'monthlyPlans'));
    const sdkParsed = parseMonthlySnapshotDocs(sdkSnap.docs);
    if (sdkParsed) {
      return sdkParsed;
    }
  } catch {
    // ignore SDK read fallback error
  }

  return restResult || latestOnSnapshotCloudPayload;
}

let isWritingCloudSnapshot = false;
let queuedCloudSnapshotPayload: CloudStatePayload | null = null;
let lastSavedCloudSignature = '';

function mergeStockHistoryArrays(
  a?: any[],
  b?: any[]
): any[] {
  const byId = new Map<string, any>();
  const add = (item: any) => {
    if (!item) return;
    const key = item.id || `${item.changeType || 'log'}_${item.timestamp || ''}_${item.dateStr || ''}`;
    if (!byId.has(key)) {
      byId.set(key, item);
    }
  };
  (Array.isArray(a) ? a : []).forEach(add);
  (Array.isArray(b) ? b : []).forEach(add);
  return Array.from(byId.values()).sort((x, y) => {
    const tA = x.timestamp ? new Date(x.timestamp).getTime() : 0;
    const tB = y.timestamp ? new Date(y.timestamp).getTime() : 0;
    return tB - tA;
  });
}

function mergeTwoCloudPayloads(
  baseSnap: Partial<CloudStatePayload> | null,
  overlayPayload: CloudStatePayload
): CloudStatePayload {
  const deletedClientSet = new Set<string>([
    ...(baseSnap?.deletedClientIds || []),
    ...(overlayPayload.deletedClientIds || []),
    ...Array.from(getDeletedClientIds()),
  ]);
  const deletedWhSet = new Set<string>([
    ...(baseSnap?.deletedWarehouseIds || []),
    ...(overlayPayload.deletedWarehouseIds || []),
    ...Array.from(getDeletedWarehouseIds()),
  ]);
  const deletedZakupSet = new Set<string>([
    ...(baseSnap?.deletedZakupIds || []),
    ...(overlayPayload.deletedZakupIds || []),
    ...Array.from(getDeletedZakupIds()),
  ]);
  const deletedPlanSet = new Set<string>([
    ...(baseSnap?.deletedPlanIds || []),
    ...(overlayPayload.deletedPlanIds || []),
    ...Array.from(getDeletedPlanIds()),
  ]);

  const clientsMap = new Map<string, Client>();
  const addClient = (c: Client) => {
    if (!c || !c.id || deletedClientSet.has(c.id) || isLegacyWipedRecord(c.id)) return;
    const ex = clientsMap.get(c.id);
    if (!ex) {
      clientsMap.set(c.id, c);
      return;
    }
    const exMs = ex.updatedAt ? new Date(ex.updatedAt).getTime() : 0;
    const newMs = c.updatedAt ? new Date(c.updatedAt).getTime() : 0;
    const exLogs = Array.isArray(ex.logs) ? ex.logs.length : 0;
    const newLogs = Array.isArray(c.logs) ? c.logs.length : 0;
    if (newMs > exMs || (newMs === exMs && newLogs >= exLogs)) {
      clientsMap.set(c.id, c);
    }
  };
  (baseSnap?.clients || []).forEach(addClient);
  (overlayPayload.clients || []).forEach(addClient);

  const whMap = new Map<string, WarehouseProduct>();
  const addWh = (rawW: WarehouseProduct) => {
    if (!rawW || !rawW.id || deletedWhSet.has(rawW.id) || isLegacyWipedRecord(rawW.id)) return;
    const { yukXatiName: _drop, ...w } = rawW as WarehouseProduct & { yukXatiName?: unknown };
    const ex = whMap.get(w.id);
    if (!ex) {
      whMap.set(w.id, w);
      return;
    }
    const exUpd = (ex as any).updatedAt ? new Date((ex as any).updatedAt).getTime() : 0;
    const newUpd = (w as any).updatedAt ? new Date((w as any).updatedAt).getTime() : 0;
    const exEdits = ex.initialEditCount || 0;
    const newEdits = w.initialEditCount || 0;
    const mergedHist = mergeStockHistoryArrays(ex.stockHistory, w.stockHistory);
    const pickNew =
      newUpd > exUpd ||
      (newUpd === exUpd && (newEdits > exEdits || (Array.isArray(w.stockHistory) ? w.stockHistory.length : 0) >= (Array.isArray(ex.stockHistory) ? ex.stockHistory.length : 0)));
    const winner = pickNew ? w : ex;
    const loser = pickNew ? ex : w;
    const resolvedSecondary =
      winner.secondaryName !== undefined
        ? winner.secondaryName
        : loser.secondaryName;
    const resolvedGroup =
      winner.productGroup !== undefined
        ? winner.productGroup
        : loser.productGroup;
    whMap.set(w.id, {
      ...winner,
      ...(resolvedSecondary ? { secondaryName: resolvedSecondary } : { secondaryName: undefined }),
      ...(resolvedGroup ? { productGroup: resolvedGroup } : { productGroup: undefined }),
      initialIntakeDate: winner.initialIntakeDate || loser.initialIntakeDate,
      initialIntakeUnitType: winner.initialIntakeUnitType || loser.initialIntakeUnitType,
      initialIntakeQuantity: winner.initialIntakeQuantity ?? loser.initialIntakeQuantity,
      initialTotalPieces: winner.initialTotalPieces ?? loser.initialTotalPieces,
      initialTotalVolume: winner.initialTotalVolume ?? loser.initialTotalVolume,
      initialEditCount: Math.max(exEdits, newEdits),
      stockHistory: mergedHist,
    });
  };
  (baseSnap?.warehouseProducts || []).forEach(addWh);
  (overlayPayload.warehouseProducts || []).forEach(addWh);

  const plansMap = new Map<string, any>();
  const addPlan = (raw: any) => {
    const p = normalizeIncomingPlanFromFirestore(raw);
    if (
      !p ||
      !p.id ||
      !p.clientId ||
      deletedClientSet.has(p.clientId) ||
      deletedPlanSet.has(p.id) ||
      isLegacyWipedRecord(p.id) ||
      isLegacyWipedRecord(p.clientId) ||
      isClosedPlanExpired7Days(p)
    ) {
      return;
    }
    const ex = plansMap.get(p.id);
    if (!ex) {
      plansMap.set(p.id, p);
      return;
    }
    if (!shouldIncomingPlanReplace(ex, p)) {
      return;
    }
    plansMap.set(p.id, p);
  };
  (baseSnap?.dailyPlans || []).forEach(addPlan);
  (overlayPayload.dailyPlans || []).forEach(addPlan);

  const logsMap = new Map<string, SystemLog>();
  const addLog = (l: SystemLog) => {
    if (!l || !l.id || isLegacyWipedRecord(l.id)) return;
    logsMap.set(l.id, l);
  };
  (baseSnap?.systemLogs || []).forEach(addLog);
  (overlayPayload.systemLogs || []).forEach(addLog);

  const mpMap = new Map<string, MonthlyPlan>();
  const addMp = (mp: MonthlyPlan) => {
    if (!isValidMonthlyPlanRecord(mp) || deletedPlanSet.has(mp.id)) return;
    const ex = mpMap.get(mp.id);
    if (!ex) {
      mpMap.set(mp.id, mp);
      return;
    }
    const exMs = new Date(ex.updatedAt || ex.createdAt || 0).getTime();
    const newMs = new Date(mp.updatedAt || mp.createdAt || 0).getTime();
    const exHist = ex.editHistory?.length || 0;
    const newHist = mp.editHistory?.length || 0;
    if (newHist > exHist || (newHist === exHist && newMs >= exMs)) {
      mpMap.set(mp.id, mp);
    }
  };
  (baseSnap?.monthlyPlans || []).forEach(addMp);
  (overlayPayload.monthlyPlans || []).forEach(addMp);

  const pickNewerPerm = (
    a?: AgentMonthlyPlanPermission,
    b?: AgentMonthlyPlanPermission
  ): AgentMonthlyPlanPermission | undefined => {
    if (!a && !b) return undefined;
    if (!a) return b;
    if (!b) return a;
    const aMs = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const bMs = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return bMs >= aMs ? b : a;
  };
  const mergedPerm = pickNewerPerm(
    baseSnap?.agentMonthlyPlanPermission,
    overlayPayload.agentMonthlyPlanPermission
  );
  const mergedManagedProfiles = mergeManagedProfilesLists([
    baseSnap?.managedProfiles,
    overlayPayload.managedProfiles,
  ]);
  const mergedDeviceSessions = mergeDeviceSessionsLists([
    baseSnap?.deviceSessions,
    overlayPayload.deviceSessions,
  ]);

  const normalizedMergedWh = Array.from(whMap.values());

  const zakupMap = new Map<string, WarehouseZakupIntake>();
  const addZakup = (z: WarehouseZakupIntake) => {
    if (!z || !z.id || deletedZakupSet.has(z.id) || isLegacyWipedRecord(z.id)) return;
    const ex = zakupMap.get(z.id);
    if (!ex) {
      zakupMap.set(z.id, z);
      return;
    }
    const exMs = new Date(ex.updatedAt || ex.createdAt || 0).getTime();
    const newMs = new Date(z.updatedAt || z.createdAt || 0).getTime();
    if (newMs >= exMs) {
      zakupMap.set(z.id, z);
    }
  };
  (baseSnap?.zakupIntakes || []).forEach(addZakup);
  (overlayPayload.zakupIntakes || []).forEach(addZakup);

  const mergedZakupIntakes = Array.from(zakupMap.values()).sort((a, b) => {
    if (b.intakeDate !== a.intakeDate) return b.intakeDate.localeCompare(a.intakeDate);
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });

  return {
    clients: Array.from(clientsMap.values()),
    warehouseProducts: normalizedMergedWh,
    zakupIntakes: mergedZakupIntakes,
    dailyPlans: Array.from(plansMap.values()).map((p) => preparePlanPayloadForFirestore(p)),
    monthlyPlans: Array.from(mpMap.values()),
    agentMonthlyPlanPermission: mergedPerm,
    managedProfiles: mergedManagedProfiles,
    deviceSessions: mergedDeviceSessions,
    systemLogs: Array.from(logsMap.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    ),
    deletedClientIds: Array.from(deletedClientSet),
    deletedWarehouseIds: Array.from(deletedWhSet),
    deletedZakupIds: Array.from(deletedZakupSet),
    deletedPlanIds: Array.from(deletedPlanSet),
    updatedAt: new Date().toISOString(),
  };
}

function computeZakupIntakesSliceSig(items?: WarehouseZakupIntake[]): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map(
      (z) =>
        `${z.id}:${z.warehouseProductId}:${z.quantity}:${z.purchasePrice}:${z.totalSum}:${z.intakeDate}:${z.supplierName || ''}:${z.updatedAt || z.createdAt || ''}`
    )
    .sort()
    .join('|');
}

function computeManagedProfilesSliceSig(items?: ManagedUserProfile[]): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map(
      (p) =>
        `${p.username}:${p.name}:${p.role}:${p.isFrozen ? 1 : 0}:${p.status}:${p.deleteEffectiveAt || ''}:${p.passwordHash || ''}:${p.updatedAt || ''}`
    )
    .sort()
    .join('|');
}

function computeDeviceSessionsSliceSig(items?: UserDeviceSession[]): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map(
      (d) =>
        `${d.id}:${d.isLoggedIn ? 1 : 0}:${d.loginAt || ''}:${d.lastActiveAt || ''}:${d.revokedAt || ''}:${d.logoutAt || ''}:${d.ipAddress || ''}`
    )
    .sort()
    .join('|');
}

function computeStateSignature(state: CloudStatePayload): string {
  const cSig = (state.clients || [])
    .map(
      (c) =>
        `${c.id}:${c.updatedAt || ''}:${c.initialDebt ?? ''}:${c.currentDebt}:${c.currentAdvance ?? 0}:${(c.logs || []).length}`
    )
    .sort()
    .join('|');
  const wSig = (state.warehouseProducts || [])
    .map(
      (w) =>
        `${w.id}:${(w as any).updatedAt || ''}:${w.totalPieces}:${w.initialTotalPieces ?? ''}:${w.initialEditCount ?? 0}:${(w.stockHistory || []).length}:${w.secondaryName || ''}:${w.productGroup || ''}:${w.brand || ''}`
    )
    .sort()
    .join('|');
  const pSig = (state.dailyPlans || [])
    .map(
      (p) =>
        `${p.id}:${p.status}:${p.isClosed ? 1 : 0}:${p.lastExecutedAt || ''}:${p.closedAt || ''}:${p.reopenedAt || ''}`
    )
    .sort()
    .join('|');
  const delSig = [
    ...(state.deletedClientIds || []),
    ...(state.deletedWarehouseIds || []),
    ...(state.deletedZakupIds || []),
    ...(state.deletedPlanIds || []),
  ]
    .sort()
    .join(',');
  const mpSig = (state.monthlyPlans || [])
    .map(
      (m) =>
        `${m.id}:${m.planType || 'debt'}:${m.status || ''}:${m.startDate || ''}:${m.endDate || ''}:${m.targets?.[0]?.targetAmount || 0}:${(m.clientPlans || []).length}:${(m.productClientPlans || []).length}:${m.updatedAt || m.createdAt || ''}:${(m.editHistory || []).length}`
    )
    .sort()
    .join('|');
  const permSig = state.agentMonthlyPlanPermission
    ? `${state.agentMonthlyPlanPermission.enabled ? 1 : 0}:${state.agentMonthlyPlanPermission.updatedAt || ''}`
    : '';
  const profSig = computeManagedProfilesSliceSig(state.managedProfiles);
  const devSig = computeDeviceSessionsSliceSig(state.deviceSessions);
  const zakupSig = computeZakupIntakesSliceSig(state.zakupIntakes);
  return `${cSig}#${wSig}#${pSig}#${delSig}#${mpSig}#${permSig}#${profSig}#${devSig}#${zakupSig}`;
}

async function writeFirestoreCloudSnapshot(payload: CloudStatePayload): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (Date.now() < firestoreCooldownUntil) return false;

  const sig = computeStateSignature(payload);
  if (sig === lastSavedCloudSignature && hasCompletedInitialCloudMerge) {
    return true;
  }

  queuedCloudSnapshotPayload = payload;
  if (isWritingCloudSnapshot) {
    return true;
  }

  isWritingCloudSnapshot = true;
  let lastSuccess = false;

  try {
    while (queuedCloudSnapshotPayload) {
      let currentPayload = queuedCloudSnapshotPayload;
      queuedCloudSnapshotPayload = null;

      if (Date.now() < firestoreCooldownUntil) {
        lastSuccess = false;
        break;
      }

      // Safety merge: ALWAYS verify remote snapshot before overwriting sync_snap_v2_meta
      // so an un-hydrated or empty device can NEVER wipe existing clients/warehouse/plans!
      const remoteSnap = await readFirestoreCloudSnapshot();
      if (remoteSnap) {
        currentPayload = mergeTwoCloudPayloads(remoteSnap, currentPayload);
      } else if (
        !hasCompletedInitialCloudMerge &&
        currentPayload.clients.length === 0 &&
        currentPayload.warehouseProducts.length === 0 &&
        (currentPayload.zakupIntakes?.length || 0) === 0 &&
        currentPayload.dailyPlans.length === 0
      ) {
        lastSuccess = false;
        continue;
      }

      const currentSig = computeStateSignature(currentPayload);
      const remoteNeedsMetaHeal = Boolean(
        remoteSnap &&
          ((Number(remoteSnap._metaClientChunks) === 0 && remoteSnap.clients.length > 0) ||
            (Number(remoteSnap._metaWarehouseChunks) === 0 &&
              remoteSnap.warehouseProducts.length > 0) ||
            (Number(remoteSnap._metaPlanChunks) === 0 && remoteSnap.dailyPlans.length > 0) ||
            (Number(remoteSnap._metaLogChunks) === 0 && currentPayload.systemLogs.length > 80))
      );
      if (
        !remoteNeedsMetaHeal &&
        currentSig === lastSavedCloudSignature &&
        remoteSnap &&
        currentPayload.systemLogs.length <= remoteSnap.systemLogs.length
      ) {
        lastSuccess = true;
        continue;
      }

      const compactClients = cleanFirestoreData(
        (currentPayload.clients || []).map((c) => ({
          ...c,
          logs:
            Array.isArray(c.logs) && c.logs.length > 60
              ? c.logs.filter(
                  (l, idx) =>
                    idx < 60 ||
                    l.type === 'created' ||
                    l.type === 'payment' ||
                    l.type === 'product_added'
                )
              : c.logs || [],
        }))
      );
      const compactWh = cleanFirestoreData(
        (currentPayload.warehouseProducts || []).map((w) => ({
          ...w,
          stockHistory:
            Array.isArray(w.stockHistory) && w.stockHistory.length > 35
              ? w.stockHistory.slice(0, 35)
              : w.stockHistory || [],
        }))
      );
      const compactPlans = currentPayload.dailyPlans || [];
      const compactLogs = cleanFirestoreData((currentPayload.systemLogs || []).slice(0, 2500));

      const clientChunkJsons = chunkItemsAsWrappedJsonStrings(compactClients, 320_000);
      const warehouseChunkJsons = chunkItemsAsWrappedJsonStrings(compactWh, 320_000);
      const planChunkJsons = chunkItemsAsWrappedJsonStrings(compactPlans, 320_000);
      const logChunkJsons = chunkItemsAsWrappedJsonStrings(compactLogs, 300_000);

      const cleanMonthlyPlans = cleanFirestoreData(currentPayload.monthlyPlans || []);
      const deletedMonthlyPlanIds = (currentPayload.deletedPlanIds || []).filter(
        (id) => typeof id === 'string' && (id.startsWith('mp_') || id.startsWith('mpp_'))
      );

      // Persist standalone monthly plan docs + chunks concurrently, skipping byte-identical chunks!
      const monthlyPlanTasks: Array<{ docId: string; jsonStr: string; monthKey?: string; skipIfSame?: boolean }> = [];
      for (const mp of cleanMonthlyPlans) {
        if (!mp || !mp.id) continue;
        monthlyPlanTasks.push({
          docId: mp.id,
          jsonStr: JSON.stringify(mp),
          monthKey: MONTHLY_PLAN_DOC_MONTH_KEY,
          skipIfSame: true,
        });
      }
      if ((await patchDocsWithConcurrency(monthlyPlanTasks, 6)) === 'quota') {
        lastSuccess = false;
        break;
      }

      const prevIdxContentSig = `${lastKnownDocJsonById.get(MONTHLY_PLANS_INDEX_DOC_ID) || ''}`;
      const nextIdxPlanIds = cleanMonthlyPlans.map((m) => m.id);
      let needPatchMonthlyIdx = true;
      if (prevIdxContentSig) {
        try {
          const prevIdxObj = JSON.parse(prevIdxContentSig);
          if (
            JSON.stringify(prevIdxObj?.planIds || []) === JSON.stringify(nextIdxPlanIds) &&
            JSON.stringify(prevIdxObj?.deletedMonthlyPlanIds || []) === JSON.stringify(deletedMonthlyPlanIds)
          ) {
            needPatchMonthlyIdx = false;
          }
        } catch {
          needPatchMonthlyIdx = true;
        }
      }
      if (needPatchMonthlyIdx) {
        const indexUpdatedAt = new Date().toISOString();
        const idxSt = await patchFirestoreDocJson(
          MONTHLY_PLANS_INDEX_DOC_ID,
          JSON.stringify({
            planIds: nextIdxPlanIds,
            deletedMonthlyPlanIds,
            updatedAt: indexUpdatedAt,
          })
        );
        if (idxSt === 'quota') {
          lastSuccess = false;
          break;
        }
        if (idxSt === 'ok') {
          lastReadMonthlyIndexUpdatedAt = indexUpdatedAt;
        }
      }

      const chunkTasks: Array<{ docId: string; jsonStr: string; skipIfSame?: boolean }> = [];
      for (let i = 0; i < clientChunkJsons.length; i++) {
        chunkTasks.push({
          docId: `sync_snap_v2_clients_${i}`,
          jsonStr: clientChunkJsons[i],
          skipIfSame: true,
        });
      }
      for (let i = 0; i < warehouseChunkJsons.length; i++) {
        chunkTasks.push({
          docId: `sync_snap_v2_warehouse_${i}`,
          jsonStr: warehouseChunkJsons[i],
          skipIfSame: true,
        });
      }
      for (let i = 0; i < planChunkJsons.length; i++) {
        chunkTasks.push({
          docId: `sync_snap_v2_plans_${i}`,
          jsonStr: planChunkJsons[i],
          skipIfSame: true,
        });
      }
      for (let i = 0; i < logChunkJsons.length; i++) {
        chunkTasks.push({
          docId: `sync_snap_v2_logs_${i}`,
          jsonStr: logChunkJsons[i],
          skipIfSame: true,
        });
      }
      if ((await patchDocsWithConcurrency(chunkTasks, 6)) === 'quota') {
        lastSuccess = false;
        break;
      }

      const newUpdatedAt = new Date().toISOString();
      if (Array.isArray(currentPayload.deviceSessions) && currentPayload.deviceSessions.length > 0) {
        const prevDevJson = lastKnownDocJsonById.get(DEVICE_SESSIONS_DOC_ID);
        const nextDevSig = computeDeviceSessionsSliceSig(currentPayload.deviceSessions);
        let devChanged = true;
        if (prevDevJson) {
          try {
            const parsedPrev = JSON.parse(prevDevJson);
            const prevList = Array.isArray(parsedPrev) ? parsedPrev : parsedPrev?.sessions;
            if (Array.isArray(prevList) && computeDeviceSessionsSliceSig(prevList) === nextDevSig) {
              devChanged = false;
            }
          } catch {
            devChanged = true;
          }
        }
        if (devChanged) {
          const devSt = await patchFirestoreDocJson(
            DEVICE_SESSIONS_DOC_ID,
            JSON.stringify({ sessions: currentPayload.deviceSessions, updatedAt: newUpdatedAt })
          );
          if (devSt === 'quota') {
            lastSuccess = false;
            break;
          }
          if (devSt === 'ok') {
            lastReadDeviceSessionsUpdatedAt = newUpdatedAt;
          }
        }
      }
      if (
        (Array.isArray(currentPayload.zakupIntakes) && currentPayload.zakupIntakes.length > 0) ||
        (Array.isArray(currentPayload.deletedZakupIds) && currentPayload.deletedZakupIds.length > 0)
      ) {
        const cleanZakupItems = cleanFirestoreData(currentPayload.zakupIntakes || []);
        const cleanDelZakup = currentPayload.deletedZakupIds || [];
        const prevZakupJson = lastKnownDocJsonById.get(ZAKUP_INTAKES_DOC_ID);
        let zakupChanged = true;
        if (prevZakupJson) {
          try {
            const pz = JSON.parse(prevZakupJson);
            if (
              computeZakupIntakesSliceSig(Array.isArray(pz?.items) ? pz.items : []) ===
                computeZakupIntakesSliceSig(cleanZakupItems) &&
              JSON.stringify(pz?.deletedIds || []) === JSON.stringify(cleanDelZakup)
            ) {
              zakupChanged = false;
            }
          } catch {
            zakupChanged = true;
          }
        }
        if (zakupChanged) {
          const zakupSt = await patchFirestoreDocJson(
            ZAKUP_INTAKES_DOC_ID,
            JSON.stringify({
              items: cleanZakupItems,
              deletedIds: cleanDelZakup,
              updatedAt: newUpdatedAt,
            })
          );
          if (zakupSt === 'quota') {
            lastSuccess = false;
            break;
          }
          if (zakupSt === 'ok') {
            lastReadZakupIntakesUpdatedAt = newUpdatedAt;
          }
        }
      }

      const baseMetaObj = cleanFirestoreData({
        clientChunksCount: clientChunkJsons.length,
        warehouseChunksCount: warehouseChunkJsons.length,
        planChunksCount: planChunkJsons.length,
        logChunksCount: logChunkJsons.length,
        systemLogs: compactLogs.slice(0, 80),
        monthlyPlanIds: cleanMonthlyPlans.map((m) => m.id),
        monthlyPlans: cleanMonthlyPlans,
        agentMonthlyPlanPermission: currentPayload.agentMonthlyPlanPermission || null,
        managedProfiles: Array.isArray(currentPayload.managedProfiles)
          ? currentPayload.managedProfiles
          : null,
        deviceSessions: Array.isArray(currentPayload.deviceSessions)
          ? currentPayload.deviceSessions
          : null,
        deletedClientIds: currentPayload.deletedClientIds || [],
        deletedWarehouseIds: currentPayload.deletedWarehouseIds || [],
        deletedZakupIds: currentPayload.deletedZakupIds || [],
        deletedPlanIds: currentPayload.deletedPlanIds || [],
        updatedAt: newUpdatedAt,
      });

      // Guard against Firestore's 1 MiB single-document limit: if inline monthlyPlans + logs makes meta too large,
      // omit the inline copy (standalone per-plan docs + monthlyPlanIds + index already hold the complete plans!).
      let metaJson = JSON.stringify(baseMetaObj);
      if (metaJson.length > 720_000) {
        const slimMetaObj = {
          ...baseMetaObj,
          monthlyPlans: undefined,
          systemLogs: compactLogs.slice(0, 40),
        };
        metaJson = JSON.stringify(cleanFirestoreData(slimMetaObj));
      }

      const metaSt = await patchFirestoreDocJson(SNAP_META_DOC_ID, metaJson);
      if (metaSt === 'ok') {
        lastSavedCloudSignature = currentSig;
        lastReadFirestoreMetaUpdatedAt = newUpdatedAt;
        cachedFirestoreSnapshot = {
          ...currentPayload,
          updatedAt: newUpdatedAt,
          _metaClientChunks: clientChunkJsons.length,
          _metaWarehouseChunks: warehouseChunkJsons.length,
          _metaPlanChunks: planChunkJsons.length,
          _metaLogChunks: logChunkJsons.length,
        };
        lastSuccess = true;
      } else {
        lastSuccess = false;
      }
    }
  } finally {
    isWritingCloudSnapshot = false;
  }

  return lastSuccess;
}

function buildLocalCloudStatePayload(): CloudStatePayload {
  const deletedClientIds = getDeletedClientIds();
  const deletedWhIds = getDeletedWarehouseIds();
  const deletedZakupIds = getDeletedZakupIds();
  const deletedPlanIds = getDeletedPlanIds();

  const localClients = storageService
    .getClients()
    .filter((c) => c && c.id && !deletedClientIds.has(c.id) && !isLegacyWipedRecord(c.id));
  const localWarehouse = storageService
    .getWarehouseProducts()
    .filter((w) => w && w.id && !deletedWhIds.has(w.id) && !isLegacyWipedRecord(w.id));
  const localZakupIntakes = storageService
    .getZakupIntakes()
    .filter((z) => z && z.id && !deletedZakupIds.has(z.id) && !isLegacyWipedRecord(z.id));
  const localPlans = storageService
    .getDailyPlans()
    .filter(
      (p) =>
        p &&
        p.id &&
        !deletedClientIds.has(p.clientId) &&
        !deletedPlanIds.has(p.id) &&
        !isLegacyWipedRecord(p.id) &&
        !isLegacyWipedRecord(p.clientId)
    )
    .map((p) => preparePlanPayloadForFirestore(p));
  const localLogs = getLocalSystemLogs().filter((l) => l && l.id && !isLegacyWipedRecord(l.id));
  const localMonthlyPlans = storageService
    .getMonthlyPlans()
    .filter((m) => isValidMonthlyPlanRecord(m) && !deletedPlanIds.has(m.id));
  const localAgentMonthlyPlanPerm = storageService.getAgentMonthlyPlanPermission();
  const localManagedProfiles = storageService.getManagedProfiles();
  const localDeviceSessions = storageService.getDeviceSessions();

  return {
    clients: localClients,
    warehouseProducts: localWarehouse,
    zakupIntakes: localZakupIntakes,
    dailyPlans: localPlans,
    monthlyPlans: localMonthlyPlans,
    agentMonthlyPlanPermission: localAgentMonthlyPlanPerm,
    managedProfiles: localManagedProfiles,
    deviceSessions: localDeviceSessions,
    systemLogs: localLogs,
    deletedClientIds: Array.from(deletedClientIds),
    deletedWarehouseIds: Array.from(deletedWhIds),
    deletedZakupIds: Array.from(deletedZakupIds),
    deletedPlanIds: Array.from(deletedPlanIds),
    updatedAt: new Date().toISOString(),
  };
}

let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleCloudStatePush(delayMs = 150): void {
  if (typeof window === 'undefined' || isOfflineNow()) {
    if (pushDebounceTimer) {
      clearTimeout(pushDebounceTimer);
      pushDebounceTimer = null;
    }
    return;
  }
  if (pushDebounceTimer) clearTimeout(pushDebounceTimer);
  pushDebounceTimer = setTimeout(() => {
    pushDebounceTimer = null;
    if (isOfflineNow()) return;
    const payload = buildLocalCloudStatePayload();
    pushToServerRelay(payload);
    // Never push an un-hydrated device snapshot over cloud state before initial merge finishes
    if (
      !hasCompletedInitialCloudMerge &&
      payload.clients.length === 0 &&
      payload.warehouseProducts.length === 0 &&
      (payload.zakupIntakes?.length || 0) === 0 &&
      payload.dailyPlans.length === 0
    ) {
      return;
    }
    writeFirestoreCloudSnapshot(payload);
  }, delayMs);
}

export async function deleteSystemLogsFromFirestore(logIds: string[]): Promise<void> {
  if (isOfflineNow()) return;
  pushToServerRelay({ deletedLogIds: logIds });
  scheduleCloudStatePush(100);
  if (isFirestoreSdkQuotaExhausted) return;
  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < logIds.length; i += CHUNK_SIZE) {
      const chunk = logIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((id) => {
        batch.delete(doc(db, 'systemLogs', id));
      });
      await batch.commit();
    }
  } catch {
    isFirestoreSdkQuotaExhausted = true;
  }
}

// 15-Day Period Archives Storage
const SYSTEM_PERIOD_ARCHIVES_STORAGE_KEY = 'savdo_system_15day_archives_v1';

export function getPeriodArchives(): import('../types').SystemLogPeriodArchive[] {
  try {
    const raw = localStorage.getItem(SYSTEM_PERIOD_ARCHIVES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function savePeriodArchive(archive: import('../types').SystemLogPeriodArchive): void {
  if (isOfflineNow()) return;
  try {
    const current = getPeriodArchives();
    const existingIdx = current.findIndex((a) => a.periodKey === archive.periodKey);
    if (existingIdx >= 0) {
      current[existingIdx] = archive;
    } else {
      current.unshift(archive);
    }
    localStorage.setItem(SYSTEM_PERIOD_ARCHIVES_STORAGE_KEY, JSON.stringify(current));
  } catch (e) {
    console.error('Failed to save 15-day period archive', e);
  }
}

export function deletePeriodArchive(id: string): void {
  if (isOfflineNow()) return;
  try {
    const current = getPeriodArchives();
    const updated = current.filter((a) => a.id !== id);
    localStorage.setItem(SYSTEM_PERIOD_ARCHIVES_STORAGE_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to delete period archive', e);
  }
}

// Monthly Archive Records Storage (legacy compatibility)
export function getArchiveRecords(): import('../types').SystemLogMonthlyArchiveRecord[] {
  try {
    const raw = localStorage.getItem(SYSTEM_ARCHIVES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveArchiveRecord(record: import('../types').SystemLogMonthlyArchiveRecord): void {
  if (isOfflineNow()) return;
  try {
    const current = getArchiveRecords();
    current.unshift(record);
    localStorage.setItem(SYSTEM_ARCHIVES_STORAGE_KEY, JSON.stringify(current));
  } catch (e) {
    console.error('Failed to save archive record', e);
  }
}

export async function addSystemLog(entry: {
  userId: string;
  userRole: 'admin' | 'agent';
  actionType: SystemLog['actionType'];
  actionTitle: string;
  details: string;
  metadata?: Record<string, any>;
}): Promise<SystemLog> {
  if (isOfflineNow()) {
    const now = new Date().toISOString();
    return {
      id: 'offline_noop',
      timestamp: now,
      userId: entry.userId,
      userRole: entry.userRole,
      actionType: entry.actionType,
      actionTitle: entry.actionTitle,
      details: entry.details,
      ipAddress: getCachedClientIpAddress(),
      macAddress: '',
      deviceInfo: '',
      metadata: entry.metadata || {},
      createdAt: now,
    };
  }
  const ip = await getClientIpAddress();
  const { macAddress, deviceInfo } = getClientDeviceMacAndInfo();
  const now = new Date();
  const log: SystemLog = {
    id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    timestamp: now.toISOString(),
    userId: entry.userId,
    userRole: entry.userRole,
    actionType: entry.actionType,
    actionTitle: entry.actionTitle,
    details: entry.details,
    ipAddress: ip,
    macAddress,
    deviceInfo,
    metadata: entry.metadata || {},
    createdAt: now.toISOString(),
  };

  // 1. Save immediately to LocalStorage (works offline!)
  const localLogs = [...getLocalSystemLogs()];
  localLogs.unshift(log);
  saveLocalSystemLogs(localLogs);

  // 2. Push to Server Relay & Cloud Snapshot
  pushToServerRelay({ systemLogs: [log] });
  scheduleCloudStatePush(250);

  return log;
}

// -------------------------------------------------------------
// Firestore & Server Relay Realtime Collections Synchronizers
// -------------------------------------------------------------

// Sync Clients (Single & Batched Bulk)
export async function syncClientToFirestore(client: Client): Promise<void> {
  if (isOfflineNow()) return;
  await pushToServerRelay({ clients: [client] });
  scheduleCloudStatePush(100);
}

export async function syncClientsBulkToFirestore(clients: Client[]): Promise<void> {
  if (isOfflineNow() || !clients || clients.length === 0) return;
  await pushToServerRelay({ clients });
  const payload = buildLocalCloudStatePayload();
  await writeFirestoreCloudSnapshot(payload);
}

export async function deleteClientFromFirestore(
  clientId: string,
  knownPlanIds: string[] = []
): Promise<boolean> {
  if (isOfflineNow()) return false;
  markClientAsDeleted(clientId);
  knownPlanIds.forEach((pid) => markPlanAsDeleted(pid));
  pushToServerRelay({
    deletedClientIds: [clientId],
    deletedPlanIds: knownPlanIds,
  });
  scheduleCloudStatePush(50);
  return true;
}

function preparePlanPayloadForFirestore(plan: DailyPlanItem): any {
  const payload: any = cleanFirestoreData(plan);
  payload.financialAction =
    plan.financialAction && plan.financialAction.amount > 0 ? payload.financialAction : null;
  payload.productsDelivered =
    plan.productsDelivered && plan.productsDelivered.length > 0 ? payload.productsDelivered : null;
  payload.deliveryPayment =
    plan.productsDelivered && plan.productsDelivered.length > 0 && plan.deliveryPayment
      ? payload.deliveryPayment
      : null;
  if (!plan.isClosed && plan.status !== 'yopildi') {
    payload.isClosed = false;
    payload.closedWithoutAction = false;
    payload.unperformedClose = null;
    payload.closedAt = null;
    payload.closedDisplayDate = null;
    payload.closedUpdatedAt = null;
    payload.closedBy = null;
    payload.closeReason = null;
    payload.closedClientDebt = null;
    payload.closedClientAdvance = null;
    if (plan.planDate) {
      payload.planDate = plan.planDate;
    }
    if ((plan as any).lastClosedDateKey) {
      payload.lastClosedDateKey = (plan as any).lastClosedDateKey;
    }
    if ((plan as any).updatedAt || plan.reopenedAt) {
      payload.updatedAt = (plan as any).updatedAt || plan.reopenedAt;
    }
    if (!payload.status || payload.status === 'yopildi') {
      payload.status = 'rejalashtirilgan';
    }
  } else {
    const displayClosedAt =
      (plan as any).closedDisplayDate || plan.closedAt || new Date().toISOString();
    payload.isClosed = true;
    payload.status = 'yopildi';
    payload.closedDisplayDate = displayClosedAt;
    payload.closedAt = displayClosedAt;
    const dKey = String(displayClosedAt).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dKey)) {
      payload.planDate = dKey;
      payload.lastClosedDateKey = dKey;
    }
    payload.unperformedClose = Boolean(plan.closedWithoutAction);
    payload.closedWithoutAction = Boolean(plan.closedWithoutAction);
    payload.reopenedAt = null;
    payload.reopenedBy = null;
    payload.reopenReason = null;
  }
  return payload;
}

export function normalizeIncomingPlanFromFirestore(raw: any): DailyPlanItem {
  if (!raw || typeof raw !== 'object') return raw as DailyPlanItem;
  const item: any = { ...raw };
  if (!item.financialAction || !(item.financialAction.amount > 0)) {
    delete item.financialAction;
  }
  if (!Array.isArray(item.productsDelivered) || item.productsDelivered.length === 0) {
    delete item.productsDelivered;
    delete item.deliveryPayment;
  }
  if (item.isClosed || item.status === 'yopildi') {
    if (item.closedDisplayDate) {
      item.closedAt = item.closedDisplayDate;
      const dKey = String(item.closedDisplayDate).slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dKey)) {
        item.planDate = dKey;
        item.lastClosedDateKey = dKey;
      }
    }
    if (item.unperformedClose !== undefined && item.unperformedClose !== null) {
      item.closedWithoutAction = Boolean(item.unperformedClose);
    } else {
      item.closedWithoutAction = Boolean(item.closedWithoutAction);
    }
  } else {
    delete item.closedAt;
    delete item.closedDisplayDate;
    delete item.closedUpdatedAt;
    delete item.closedBy;
    delete item.closeReason;
    delete item.closedClientDebt;
    delete item.closedClientAdvance;
    delete item.unperformedClose;
    if (
      item.lastClosedDateKey &&
      /^\d{4}-\d{2}-\d{2}/.test(String(item.lastClosedDateKey).trim())
    ) {
      item.planDate = String(item.lastClosedDateKey).trim().slice(0, 10);
    }
  }
  return item as DailyPlanItem;
}

function getPlanAuthoritativeMs(item: any): number {
  if (!item || typeof item !== 'object') return 0;
  const candidates = [
    item.updatedAt,
    item.closedUpdatedAt,
    item.reopenedAt,
    item.lastExecutedAt,
    item.closedDisplayDate,
    item.closedAt,
    item.completedAt,
    item.createdAt,
  ];
  let maxMs = 0;
  for (const c of candidates) {
    if (!c) continue;
    const ms = new Date(c).getTime();
    if (!isNaN(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

function getPlanCloseWallMsForMerge(item: any): number {
  if (!item || typeof item !== 'object') return 0;
  const candidates = [item.closedUpdatedAt, item.closedDisplayDate, item.closedAt];
  let maxMs = 0;
  for (const c of candidates) {
    if (!c) continue;
    const ms = new Date(c).getTime();
    if (!isNaN(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

function shouldIncomingPlanReplace(existing: any, incoming: any): boolean {
  const incClosed = Boolean(incoming?.isClosed || incoming?.status === 'yopildi');
  const exClosed = Boolean(existing?.isClosed || existing?.status === 'yopildi');
  const incReopenMs = incoming?.reopenedAt ? new Date(incoming.reopenedAt).getTime() || 0 : 0;
  const exReopenMs = existing?.reopenedAt ? new Date(existing.reopenedAt).getTime() || 0 : 0;
  const incCloseMs = getPlanCloseWallMsForMerge(incoming);
  const exCloseMs = getPlanCloseWallMsForMerge(existing);

  if (!incClosed && incReopenMs > 0 && exClosed) {
    return incReopenMs >= exCloseMs;
  }
  if (incClosed && !exClosed && exReopenMs > 0) {
    return incCloseMs > exReopenMs;
  }
  return getPlanAuthoritativeMs(incoming) >= getPlanAuthoritativeMs(existing);
}

// Sync Daily Plans (Single & Batched Bulk)
export async function syncPlanToFirestore(plan: DailyPlanItem): Promise<void> {
  if (isOfflineNow()) return;
  const payload = preparePlanPayloadForFirestore(plan);
  pushToServerRelay({ dailyPlans: [payload] });
  scheduleCloudStatePush(100);
}

export async function syncPlansBulkToFirestore(plans: DailyPlanItem[]): Promise<void> {
  if (isOfflineNow() || !plans || plans.length === 0) return;
  const prepared = plans.map((p) => preparePlanPayloadForFirestore(p));
  pushToServerRelay({ dailyPlans: prepared });
  scheduleCloudStatePush(100);
}

export async function deletePlanFromFirestore(planId: string): Promise<void> {
  if (isOfflineNow()) return;
  markPlanAsDeleted(planId);
  pushToServerRelay({ deletedPlanIds: [planId] });
  scheduleCloudStatePush(50);
}

// Sync Warehouse Products
export async function syncWarehouseProductToFirestore(product: WarehouseProduct): Promise<void> {
  if (isOfflineNow()) return;
  await pushToServerRelay({ warehouseProducts: [product] });
  scheduleCloudStatePush(100);
}

export async function syncWarehouseProductsBulkToFirestore(
  products: WarehouseProduct[]
): Promise<void> {
  if (isOfflineNow() || !products || products.length === 0) return;
  await pushToServerRelay({ warehouseProducts: products });
  const payload = buildLocalCloudStatePayload();
  await writeFirestoreCloudSnapshot(payload);
}

export async function deleteWarehouseProductFromFirestore(productId: string): Promise<void> {
  if (isOfflineNow()) return;
  markWarehouseProductAsDeleted(productId);
  pushToServerRelay({ deletedWarehouseIds: [productId] });
  scheduleCloudStatePush(50);
}

// Sync Separate Zakup Intakes (Alohida Zakup bazasi)
export async function syncZakupIntakeToFirestore(intake: WarehouseZakupIntake): Promise<void> {
  if (isOfflineNow()) return;
  const cleanIntake = cleanFirestoreData(intake);
  await pushToServerRelay({ zakupIntakes: [cleanIntake] });
  const deletedZakupIds = Array.from(getDeletedZakupIds());
  const allZakup = cleanFirestoreData(storageService.getZakupIntakes());
  const updatedAt = new Date().toISOString();
  lastReadZakupIntakesUpdatedAt = updatedAt;
  patchFirestoreDocJson(
    ZAKUP_INTAKES_DOC_ID,
    JSON.stringify({
      items: allZakup,
      deletedIds: deletedZakupIds,
      updatedAt,
    })
  );
  scheduleCloudStatePush(100);
}

export async function deleteZakupIntakeFromFirestore(zakupId: string): Promise<void> {
  if (isOfflineNow() || !zakupId) return;
  markZakupIntakeAsDeleted(zakupId);
  await pushToServerRelay({ deletedZakupIds: [zakupId] });
  const deletedZakupIds = Array.from(getDeletedZakupIds());
  const allZakup = cleanFirestoreData(storageService.getZakupIntakes());
  const updatedAt = new Date().toISOString();
  lastReadZakupIntakesUpdatedAt = updatedAt;
  patchFirestoreDocJson(
    ZAKUP_INTAKES_DOC_ID,
    JSON.stringify({
      items: allZakup,
      deletedIds: deletedZakupIds,
      updatedAt,
    })
  );
  scheduleCloudStatePush(50);
}

// Sync Monthly Plans (direct immediate per-plan doc + lightweight index, so plans NEVER vanish!)
const recentMonthlyPlanPushCache = new Map<string, { sig: string; at: number }>();

async function syncMonthlyPlansIndexDoc(extraPlanId?: string, extraDeletedId?: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    const remoteIndex = await readFirestoreDocJson(MONTHLY_PLANS_INDEX_DOC_ID);
    const deletedSet = new Set<string>(
      Array.from(getDeletedPlanIds()).filter((id) => id.startsWith('mp_') || id.startsWith('mpp_'))
    );
    if (Array.isArray(remoteIndex?.deletedMonthlyPlanIds)) {
      remoteIndex.deletedMonthlyPlanIds.forEach((id: unknown) => {
        if (typeof id === 'string' && id) {
          deletedSet.add(id);
          markPlanAsDeleted(id);
        }
      });
    }
    if (extraDeletedId) {
      deletedSet.add(extraDeletedId);
    }

    const planIdsSet = new Set<string>();
    if (Array.isArray(remoteIndex?.planIds)) {
      remoteIndex.planIds.forEach((id: unknown) => {
        if (typeof id === 'string' && id && !deletedSet.has(id)) {
          planIdsSet.add(id);
        }
      });
    }
    storageService.getMonthlyPlans().forEach((mp) => {
      if (mp && mp.id && !deletedSet.has(mp.id)) {
        planIdsSet.add(mp.id);
      }
    });
    if (extraPlanId && !deletedSet.has(extraPlanId)) {
      planIdsSet.add(extraPlanId);
    }

    const updatedAt = new Date().toISOString();
    const st = await patchFirestoreDocJson(
      MONTHLY_PLANS_INDEX_DOC_ID,
      JSON.stringify({
        planIds: Array.from(planIdsSet),
        deletedMonthlyPlanIds: Array.from(deletedSet),
        updatedAt,
      })
    );
    if (st === 'ok') {
      lastReadMonthlyIndexUpdatedAt = updatedAt;
    }
  } catch {
    // ignore transient network errors; background snapshot sync will retry
  }
}

export async function syncMonthlyPlanToFirestore(plan: MonthlyPlan): Promise<void> {
  if (isOfflineNow() || !plan || !plan.id) return;
  const cleanPlan = cleanFirestoreData(plan);
  const planSig = computeMonthlyPlansSliceSig([cleanPlan]);
  const prevPush = recentMonthlyPlanPushCache.get(plan.id);
  const now = Date.now();
  if (prevPush && prevPush.sig === planSig && now - prevPush.at < 4000) {
    return;
  }
  recentMonthlyPlanPushCache.set(plan.id, { sig: planSig, at: now });

  // 1. Immediately persist to dedicated per-plan Firestore document (<200ms, full 1 MiB budget)
  //    and push to server relay in parallel — NEVER wait for large client/log chunk uploads!
  await Promise.allSettled([
    patchFirestoreDocJson(plan.id, JSON.stringify(cleanPlan), MONTHLY_PLAN_DOC_MONTH_KEY),
    pushToServerRelay({ monthlyPlans: [cleanPlan] }),
  ]);

  // 2. Update the tiny monthly plans index doc so all other devices & REST polls discover this plan immediately
  await syncMonthlyPlansIndexDoc(plan.id);

  // 3. Also schedule full cloud snapshot sync in the background
  scheduleCloudStatePush(200);
}

export async function deleteMonthlyPlanFromFirestore(planId: string): Promise<void> {
  if (isOfflineNow() || !planId) return;
  markPlanAsDeleted(planId);
  recentMonthlyPlanPushCache.delete(planId);
  await Promise.allSettled([
    deleteFirestoreDoc(planId),
    syncMonthlyPlansIndexDoc(undefined, planId),
    pushToServerRelay({ deletedPlanIds: [planId] }),
  ]);
  const payload = buildLocalCloudStatePayload();
  await writeFirestoreCloudSnapshot(payload);
  scheduleCloudStatePush(50);
}

// Sync Admin -> Agent permission for creating/editing 1-month debt & product plans
export async function syncAgentMonthlyPlanPermissionToFirestore(
  permission: AgentMonthlyPlanPermission
): Promise<void> {
  if (isOfflineNow()) return;
  const cleanPerm = cleanFirestoreData(permission);
  pushToServerRelay({ agentMonthlyPlanPermission: cleanPerm });
  patchFirestoreDocJson(AGENT_MONTHLY_PLAN_PERM_DOC_ID, JSON.stringify(cleanPerm));
  deleteFirestoreDoc(LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID);
  scheduleCloudStatePush(100);
}

// Sync adminc1 Managed Profiles immediately to relay + dedicated Firestore doc + full snapshot
export async function syncManagedProfilesToFirestore(
  profiles: ManagedUserProfile[]
): Promise<void> {
  if (isOfflineNow()) return;
  const cleanProfiles = cleanFirestoreData(finalizeExpiredProfileDeletions(profiles).profiles);
  const updatedAt = new Date().toISOString();
  lastReadManagedProfilesUpdatedAt = updatedAt;
  pushToServerRelay({ managedProfiles: cleanProfiles });
  patchFirestoreDocJson(
    MANAGED_PROFILES_DOC_ID,
    JSON.stringify({ profiles: cleanProfiles, updatedAt })
  );
  scheduleCloudStatePush(80);
}

// Sync User Device Sessions directly to relay + dedicated Firestore doc (never trigger full-DB snapshot push on 45s heartbeat!)
export async function syncDeviceSessionsToFirestore(
  sessions: UserDeviceSession[]
): Promise<void> {
  if (isOfflineNow()) return;
  const cleanSessions = cleanFirestoreData(mergeDeviceSessionsLists([sessions]));
  const updatedAt = new Date().toISOString();
  lastReadDeviceSessionsUpdatedAt = updatedAt;
  if (cachedFirestoreSnapshot) {
    cachedFirestoreSnapshot = {
      ...cachedFirestoreSnapshot,
      deviceSessions: cleanSessions,
    };
  }
  pushToServerRelay({ deviceSessions: cleanSessions });
  patchFirestoreDocJson(
    DEVICE_SESSIONS_DOC_ID,
    JSON.stringify({ sessions: cleanSessions, updatedAt })
  );
}

let lastDeviceHeartbeatSentAt = 0;

export async function recordDeviceLoginSession(
  user: AuthUser
): Promise<UserDeviceSession> {
  const nowIso = user.sessionStartedAt || new Date().toISOString();
  const cleanUsername = normalizeDeviceSessionUsername(user.username);
  if (isOfflineNow()) {
    const { macAddress, deviceInfo } = getClientDeviceMacAndInfo();
    return {
      id: buildDeviceSessionId(cleanUsername, macAddress),
      username: cleanUsername,
      userName: user.name || cleanUsername,
      userRole: user.role,
      deviceInfo,
      ipAddress: getCachedClientIpAddress(),
      macAddress,
      loginAt: nowIso,
      lastActiveAt: nowIso,
      isLoggedIn: true,
    };
  }
  const ipAddress = await getClientIpAddress();
  const { macAddress, deviceInfo } = getClientDeviceMacAndInfo();
  const sessionId = buildDeviceSessionId(cleanUsername, macAddress);

  const session: UserDeviceSession = {
    id: sessionId,
    username: cleanUsername,
    userName: user.name || cleanUsername,
    userRole: user.role,
    deviceInfo,
    ipAddress,
    macAddress,
    loginAt: nowIso,
    lastActiveAt: nowIso,
    isLoggedIn: true,
  };

  lastDeviceHeartbeatSentAt = Date.now();
  const saved = storageService.upsertDeviceSession(session);
  await syncDeviceSessionsToFirestore(saved);
  return session;
}

export async function touchDeviceHeartbeatSession(
  user: AuthUser,
  force = false
): Promise<UserDeviceSession | null> {
  if (typeof window === 'undefined' || isOfflineNow()) return null;
  const nowMs = Date.now();
  if (!force && nowMs - lastDeviceHeartbeatSentAt < 45_000) {
    return null;
  }

  const { macAddress, deviceInfo } = getClientDeviceMacAndInfo();
  const cleanUsername = normalizeDeviceSessionUsername(user.username);
  const sessionId = buildDeviceSessionId(cleanUsername, macAddress);
  const existing = storageService.getDeviceSessions().find((d) => d.id === sessionId);

  // If this device session was remotely revoked after current login, return it without re-marking online
  if (existing?.revokedAt) {
    const revMs = new Date(existing.revokedAt).getTime();
    const sessionStartMs = user.sessionStartedAt
      ? new Date(user.sessionStartedAt).getTime()
      : new Date(existing.loginAt || 0).getTime();
    if (!Number.isNaN(revMs) && revMs >= sessionStartMs) {
      return existing;
    }
  }

  lastDeviceHeartbeatSentAt = nowMs;
  const ipAddress = await getClientIpAddress();
  const nowIso = new Date(nowMs).toISOString();
  const updated: UserDeviceSession = {
    id: sessionId,
    username: cleanUsername,
    userName: user.name || existing?.userName || cleanUsername,
    userRole: user.role,
    deviceInfo,
    ipAddress,
    macAddress,
    loginAt: existing?.isLoggedIn ? existing.loginAt : user.sessionStartedAt || nowIso,
    lastActiveAt: nowIso,
    isLoggedIn: true,
  };

  const saved = storageService.upsertDeviceSession(updated);
  if (typeof navigator === 'undefined' || navigator.onLine) {
    await syncDeviceSessionsToFirestore(saved);
  }
  return updated;
}

export async function recordDeviceLogoutSession(username: string): Promise<void> {
  if (isOfflineNow()) return;
  const ipAddress = await getClientIpAddress().catch(() => getCachedClientIpAddress());
  const { macAddress, deviceInfo } = getClientDeviceMacAndInfo();
  const cleanUsername = normalizeDeviceSessionUsername(username);
  if (!cleanUsername) return;
  const sessionId = buildDeviceSessionId(cleanUsername, macAddress);
  const existing = storageService.getDeviceSessions().find((d) => d.id === sessionId);
  const nowIso = new Date().toISOString();

  const updated: UserDeviceSession = {
    id: sessionId,
    username: cleanUsername,
    userName: existing?.userName || cleanUsername,
    userRole: existing?.userRole || 'agent',
    deviceInfo: existing?.deviceInfo || deviceInfo,
    ipAddress: ipAddress || existing?.ipAddress || "Noma'lum",
    macAddress,
    loginAt: existing?.loginAt || nowIso,
    lastActiveAt: nowIso,
    logoutAt: nowIso,
    isLoggedIn: false,
  };

  const saved = storageService.upsertDeviceSession(updated);
  await syncDeviceSessionsToFirestore(saved);
}

export async function revokeRemoteDeviceSession(
  sessionId: string,
  revokedBy: string
): Promise<UserDeviceSession[]> {
  const current = storageService.getDeviceSessions();
  if (isOfflineNow()) return current;
  const target = current.find((s) => s.id === sessionId);
  if (!target) return current;
  const nowIso = new Date().toISOString();
  const revoked: UserDeviceSession = {
    ...target,
    isLoggedIn: false,
    revokedAt: nowIso,
    revokedBy: normalizeDeviceSessionUsername(revokedBy),
    lastActiveAt: nowIso,
  };
  const saved = storageService.upsertDeviceSession(revoked);
  await syncDeviceSessionsToFirestore(saved);
  return saved;
}

// Per-slice signature cache so identical cloud/relay polls NEVER trigger redundant localStorage writes or full React re-renders
const lastAppliedSliceSigs = {
  clients: '',
  warehouse: '',
  zakupIntakes: '',
  plans: '',
  monthlyPlans: '',
  agentMonthlyPlanPermission: '',
  managedProfiles: '',
  deviceSessions: '',
  logs: '',
};

function computeClientsSliceSig(items: Client[]): string {
  return items
    .map(
      (c) =>
        `${c.id}:${c.updatedAt || ''}:${c.assignedAgent || ''}:${(c.agentAssignmentHistory || []).length}:${c.initialDebt ?? ''}:${c.currentDebt}:${c.currentAdvance ?? 0}:${(c.logs || []).length}:${(c.products || []).length}`
    )
    .sort()
    .join('|');
}

function computeWarehouseSliceSig(items: WarehouseProduct[]): string {
  return items
    .map(
      (w) =>
        `${w.id}:${(w as any).updatedAt || ''}:${w.totalPieces}:${w.initialTotalPieces ?? ''}:${w.initialEditCount ?? 0}:${(w.stockHistory || []).length}:${w.secondaryName || ''}:${w.productGroup || ''}:${w.brand || ''}`
    )
    .sort()
    .join('|');
}

function computePlansSliceSig(items: DailyPlanItem[]): string {
  return items
    .map(
      (p) =>
        `${p.id}:${p.status}:${p.isClosed ? 1 : 0}:${p.lastExecutedAt || ''}:${p.closedAt || ''}:${p.reopenedAt || ''}:${(p.actionsHistory || []).length}`
    )
    .sort()
    .join('|');
}

function computeMonthlyPlansSliceSig(items: MonthlyPlan[]): string {
  return items
    .map(
      (m) =>
        `${m.id}:${m.planType || 'debt'}:${m.status || ''}:${m.startDate || ''}:${m.endDate || ''}:${m.targets?.[0]?.targetAmount || 0}:${(m.clientPlans || []).length}:${(m.productClientPlans || []).length}:${m.updatedAt || m.createdAt || ''}:${(m.editHistory || []).length}`
    )
    .sort()
    .join('|');
}

function computeLogsSliceSig(items: SystemLog[]): string {
  if (items.length === 0) return '0';
  const first = items[0];
  const last = items[items.length - 1];
  return `${items.length}:${first?.id || ''}:${first?.timestamp || ''}:${last?.id || ''}`;
}

// Helper to apply incoming cloud snapshot state to callbacks (only fires callbacks for slices that actually changed)
function applyIncomingStateToCallbacks(
  data: Partial<CloudStatePayload>,
  callbacks: {
    onClientsChange?: (clients: Client[]) => void;
    onPlansChange?: (plans: DailyPlanItem[]) => void;
    onWarehouseChange?: (products: WarehouseProduct[]) => void;
    onZakupIntakesChange?: (items: WarehouseZakupIntake[]) => void;
    onLogsChange?: (logs: SystemLog[]) => void;
    onMonthlyPlansChange?: (plans: MonthlyPlan[]) => void;
    onAgentMonthlyPlanPermissionChange?: (permission: AgentMonthlyPlanPermission) => void;
    onManagedProfilesChange?: (profiles: ManagedUserProfile[]) => void;
    onDeviceSessionsChange?: (sessions: UserDeviceSession[]) => void;
  },
  forceApply = false
): boolean {
  if (!data) return false;
  let anyChanged = false;

  if (Array.isArray(data.deletedClientIds)) {
    data.deletedClientIds.forEach((id: string) => markClientAsDeleted(id));
  }
  if (Array.isArray(data.deletedWarehouseIds)) {
    data.deletedWarehouseIds.forEach((id: string) => markWarehouseProductAsDeleted(id));
  }
  if (Array.isArray(data.deletedZakupIds)) {
    data.deletedZakupIds.forEach((id: string) => markZakupIntakeAsDeleted(id));
  }
  if (Array.isArray(data.deletedPlanIds)) {
    data.deletedPlanIds.forEach((id: string) => markPlanAsDeleted(id));
  }

  const deletedIds = getDeletedClientIds();
  const deletedWhIds = getDeletedWarehouseIds();
  const deletedZakupIds = getDeletedZakupIds();
  const deletedPlanIds = getDeletedPlanIds();

  // Apply lightweight monthly plan indicators & permissions FIRST so larger slices can never block them
  if (callbacks.onMonthlyPlansChange && Array.isArray(data.monthlyPlans)) {
    const cleanMp = (data.monthlyPlans as MonthlyPlan[]).filter(
      (m) => isValidMonthlyPlanRecord(m) && !deletedPlanIds.has(m.id)
    );
    const sig = computeMonthlyPlansSliceSig(cleanMp);
    if (forceApply || sig !== lastAppliedSliceSigs.monthlyPlans) {
      try {
        callbacks.onMonthlyPlansChange(cleanMp);
        lastAppliedSliceSigs.monthlyPlans = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onMonthlyPlansChange apply warning:', err);
      }
    }
  }

  if (
    callbacks.onAgentMonthlyPlanPermissionChange &&
    data.agentMonthlyPlanPermission &&
    typeof data.agentMonthlyPlanPermission === 'object'
  ) {
    const perm: AgentMonthlyPlanPermission = {
      enabled: Boolean(data.agentMonthlyPlanPermission.enabled),
      updatedAt: String(data.agentMonthlyPlanPermission.updatedAt || ''),
      updatedBy: String(data.agentMonthlyPlanPermission.updatedBy || ''),
    };
    const sig = `${perm.enabled ? 1 : 0}:${perm.updatedAt}`;
    if (forceApply || sig !== lastAppliedSliceSigs.agentMonthlyPlanPermission) {
      try {
        callbacks.onAgentMonthlyPlanPermissionChange(perm);
        lastAppliedSliceSigs.agentMonthlyPlanPermission = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onAgentMonthlyPlanPermissionChange apply warning:', err);
      }
    }
  }

  if (callbacks.onClientsChange && Array.isArray(data.clients)) {
    const cleanClients = (data.clients as Client[]).filter(
      (c) => c && c.id && !deletedIds.has(c.id) && !isLegacyWipedRecord(c.id)
    );
    const sig = computeClientsSliceSig(cleanClients);
    if (forceApply || sig !== lastAppliedSliceSigs.clients) {
      try {
        callbacks.onClientsChange(cleanClients);
        lastAppliedSliceSigs.clients = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onClientsChange apply warning:', err);
      }
    }
  }

  if (callbacks.onWarehouseChange && Array.isArray(data.warehouseProducts)) {
    const cleanWh = (data.warehouseProducts as WarehouseProduct[]).filter(
      (w) => w && w.id && !deletedWhIds.has(w.id) && !isLegacyWipedRecord(w.id)
    );
    const sig = computeWarehouseSliceSig(cleanWh);
    if (forceApply || sig !== lastAppliedSliceSigs.warehouse) {
      try {
        callbacks.onWarehouseChange(cleanWh);
        lastAppliedSliceSigs.warehouse = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onWarehouseChange apply warning:', err);
      }
    }
  }

  if (callbacks.onZakupIntakesChange && Array.isArray(data.zakupIntakes)) {
    const cleanZakup = (data.zakupIntakes as WarehouseZakupIntake[]).filter(
      (z) => z && z.id && !deletedZakupIds.has(z.id) && !isLegacyWipedRecord(z.id)
    );
    const sig = computeZakupIntakesSliceSig(cleanZakup);
    if (forceApply || sig !== lastAppliedSliceSigs.zakupIntakes) {
      try {
        callbacks.onZakupIntakesChange(cleanZakup);
        lastAppliedSliceSigs.zakupIntakes = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onZakupIntakesChange apply warning:', err);
      }
    }
  }

  if (callbacks.onPlansChange && Array.isArray(data.dailyPlans)) {
    const cleanPlans: DailyPlanItem[] = [];
    for (const raw of data.dailyPlans) {
      const item = normalizeIncomingPlanFromFirestore(raw);
      if (
        item &&
        item.clientId &&
        !deletedIds.has(item.clientId) &&
        !deletedPlanIds.has(item.id) &&
        !isLegacyWipedRecord(item.id) &&
        !isLegacyWipedRecord(item.clientId) &&
        !isClosedPlanExpired7Days(item)
      ) {
        cleanPlans.push(item);
      }
    }
    const sig = computePlansSliceSig(cleanPlans);
    if (forceApply || sig !== lastAppliedSliceSigs.plans) {
      try {
        callbacks.onPlansChange(cleanPlans);
        lastAppliedSliceSigs.plans = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onPlansChange apply warning:', err);
      }
    }
  }

  if (
    callbacks.onManagedProfilesChange &&
    Array.isArray(data.managedProfiles)
  ) {
    const mergedProf = mergeManagedProfilesLists([
      storageService.getManagedProfiles(),
      data.managedProfiles,
    ]);
    const sig = computeManagedProfilesSliceSig(mergedProf);
    if (forceApply || sig !== lastAppliedSliceSigs.managedProfiles) {
      try {
        storageService.saveManagedProfiles(mergedProf);
        callbacks.onManagedProfilesChange(mergedProf);
        lastAppliedSliceSigs.managedProfiles = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onManagedProfilesChange apply warning:', err);
      }
    }
  }

  if (
    callbacks.onDeviceSessionsChange &&
    Array.isArray(data.deviceSessions)
  ) {
    const mergedDevices = mergeDeviceSessionsLists([
      storageService.getDeviceSessions(),
      data.deviceSessions,
    ]);
    const sig = computeDeviceSessionsSliceSig(mergedDevices);
    if (forceApply || sig !== lastAppliedSliceSigs.deviceSessions) {
      try {
        storageService.saveDeviceSessions(mergedDevices);
        callbacks.onDeviceSessionsChange(mergedDevices);
        lastAppliedSliceSigs.deviceSessions = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onDeviceSessionsChange apply warning:', err);
      }
    }
  }

  if (callbacks.onLogsChange && Array.isArray(data.systemLogs)) {
    const cleanLogs = (data.systemLogs as SystemLog[]).filter(
      (l) => l && l.id && !isLegacyWipedRecord(l.id)
    );
    const sig = computeLogsSliceSig(cleanLogs);
    if (forceApply || sig !== lastAppliedSliceSigs.logs) {
      try {
        callbacks.onLogsChange(cleanLogs);
        lastAppliedSliceSigs.logs = sig;
        anyChanged = true;
      } catch (err) {
        console.warn('onLogsChange apply warning:', err);
      }
    }
  }

  return anyChanged;
}

function recordSuccessfulSyncTimestamp() {
  if (typeof window === 'undefined' || isOfflineNow()) return;
  try {
    const nowIso = new Date().toISOString();
    localStorage.setItem('savdo_last_synced_at', nowIso);
    window.dispatchEvent(new CustomEvent('savdo-sync-updated', { detail: nowIso }));
  } catch {
    // ignore storage errors
  }
}

// Subscribe to real-time updates from Firestore & Cloud Snapshot
export function subscribeToFirestoreData(callbacks: {
  onClientsChange?: (clients: Client[]) => void;
  onPlansChange?: (plans: DailyPlanItem[]) => void;
  onWarehouseChange?: (products: WarehouseProduct[]) => void;
  onZakupIntakesChange?: (items: WarehouseZakupIntake[]) => void;
  onLogsChange?: (logs: SystemLog[]) => void;
  onMonthlyPlansChange?: (plans: MonthlyPlan[]) => void;
  onAgentMonthlyPlanPermissionChange?: (permission: AgentMonthlyPlanPermission) => void;
  onManagedProfilesChange?: (profiles: ManagedUserProfile[]) => void;
  onDeviceSessionsChange?: (sessions: UserDeviceSession[]) => void;
}) {
  const unsubscribers: (() => void)[] = [];

  cleanupLegacyAgentPermDocOnce();

  // Listen to monthlyPlans collection which also holds our real-time chunked sync snapshots & settings!
  let hasProcessedInitialOnSnapshot = false;
  const unsubCloudState = onSnapshot(
    collection(db, 'monthlyPlans'),
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const monthlyList: MonthlyPlan[] = [];
      let hasV2Update = false;
      let hasStandaloneMonthlyChange = false;

      const docChanges =
        hasProcessedInitialOnSnapshot && typeof snapshot.docChanges === 'function'
          ? snapshot.docChanges()
          : null;

      if (docChanges) {
        if (docChanges.length === 0) return;
        for (const change of docChanges) {
          const d = change.doc;
          if (!d) continue;
          const docData = d.data();
          if (d.id === AGENT_MONTHLY_PLAN_PERM_DOC_ID || d.id === LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID) {
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsedPerm = parseDocPayloadJsonCached(d.id, docData.payloadJson) as AgentMonthlyPlanPermission;
                applyIncomingStateToCallbacks({ agentMonthlyPlanPermission: parsedPerm }, callbacks);
              } catch {
                // ignore malformed JSON
              }
            }
            if (d.id === LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID) {
              deleteFirestoreDoc(LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID);
            }
            continue;
          }
          if (d.id === MANAGED_PROFILES_DOC_ID) {
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson);
                const profList = Array.isArray(parsed)
                  ? parsed
                  : Array.isArray(parsed?.profiles)
                  ? parsed.profiles
                  : null;
                if (profList) {
                  applyIncomingStateToCallbacks({ managedProfiles: profList }, callbacks);
                }
              } catch {
                // ignore malformed JSON
              }
            }
            continue;
          }
          if (d.id === DEVICE_SESSIONS_DOC_ID) {
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson);
                const devList = Array.isArray(parsed)
                  ? parsed
                  : Array.isArray(parsed?.sessions)
                  ? parsed.sessions
                  : null;
                if (devList) {
                  applyIncomingStateToCallbacks({ deviceSessions: devList }, callbacks);
                }
              } catch {
                // ignore malformed JSON
              }
            }
            continue;
          }
          if (d.id === ZAKUP_INTAKES_DOC_ID) {
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson);
                const zakupList = Array.isArray(parsed)
                  ? parsed
                  : Array.isArray(parsed?.items)
                  ? parsed.items
                  : null;
                const delIds = Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : [];
                if (zakupList) {
                  applyIncomingStateToCallbacks(
                    { zakupIntakes: zakupList, deletedZakupIds: delIds },
                    callbacks
                  );
                }
              } catch {
                // ignore malformed JSON
              }
            }
            continue;
          }
          if (
            d.id === SNAP_META_DOC_ID ||
            d.id === MONTHLY_PLANS_INDEX_DOC_ID ||
            d.id === SHARED_CLOUD_DOC_ID ||
            d.id.startsWith('sync_snap_v2_')
          ) {
            hasV2Update = true;
            continue;
          }
          hasStandaloneMonthlyChange = true;
        }
        if (!hasV2Update && !hasStandaloneMonthlyChange) {
          return;
        }
      } else {
        snapshot.forEach((d) => {
          if (d.id === AGENT_MONTHLY_PLAN_PERM_DOC_ID || d.id === LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID) {
            const docData = d.data();
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsedPerm = parseDocPayloadJsonCached(d.id, docData.payloadJson) as AgentMonthlyPlanPermission;
                applyIncomingStateToCallbacks({ agentMonthlyPlanPermission: parsedPerm }, callbacks);
              } catch {
                // ignore malformed JSON
              }
            }
            if (d.id === LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID) {
              deleteFirestoreDoc(LEGACY_AGENT_MONTHLY_PLAN_PERM_DOC_ID);
            }
            return;
          }
          if (d.id === MANAGED_PROFILES_DOC_ID) {
            const docData = d.data();
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson);
                const profList = Array.isArray(parsed)
                  ? parsed
                  : Array.isArray(parsed?.profiles)
                  ? parsed.profiles
                  : null;
                if (profList) {
                  applyIncomingStateToCallbacks({ managedProfiles: profList }, callbacks);
                }
              } catch {
                // ignore malformed JSON
              }
            }
            return;
          }
          if (d.id === DEVICE_SESSIONS_DOC_ID) {
            const docData = d.data();
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson);
                const devList = Array.isArray(parsed)
                  ? parsed
                  : Array.isArray(parsed?.sessions)
                  ? parsed.sessions
                  : null;
                if (devList) {
                  applyIncomingStateToCallbacks({ deviceSessions: devList }, callbacks);
                }
              } catch {
                // ignore malformed JSON
              }
            }
            return;
          }
          if (d.id === ZAKUP_INTAKES_DOC_ID) {
            const docData = d.data();
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                lastKnownDocJsonById.set(d.id, docData.payloadJson);
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson);
                const zakupList = Array.isArray(parsed)
                  ? parsed
                  : Array.isArray(parsed?.items)
                  ? parsed.items
                  : null;
                const delIds = Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : [];
                if (zakupList) {
                  applyIncomingStateToCallbacks(
                    { zakupIntakes: zakupList, deletedZakupIds: delIds },
                    callbacks
                  );
                }
              } catch {
                // ignore malformed JSON
              }
            }
            return;
          }
          if (
            d.id === SNAP_META_DOC_ID ||
            d.id === MONTHLY_PLANS_INDEX_DOC_ID ||
            d.id.startsWith('sync_snap_v2_')
          ) {
            hasV2Update = true;
            return;
          }
          if (d.id === SHARED_CLOUD_DOC_ID) {
            const docData = d.data();
            if (docData && typeof docData.payloadJson === 'string') {
              try {
                const parsed = parseDocPayloadJsonCached(d.id, docData.payloadJson) as CloudStatePayload;
                applyIncomingStateToCallbacks(parsed, callbacks);
              } catch {
                // ignore malformed JSON
              }
            }
            return;
          }
          const mp = extractMonthlyPlanFromFirestoreDoc(d.id, d.data());
          if (mp) {
            monthlyList.push(mp);
          }
        });
      }

      hasProcessedInitialOnSnapshot = true;

      if (hasV2Update) {
        const directSnap = parseMonthlySnapshotDocs(snapshot.docs);
        if (
          directSnap &&
          (directSnap.clients.length > 0 ||
            directSnap.warehouseProducts.length > 0 ||
            (directSnap.zakupIntakes && directSnap.zakupIntakes.length > 0) ||
            directSnap.dailyPlans.length > 0 ||
            Boolean(directSnap.agentMonthlyPlanPermission) ||
            (directSnap.managedProfiles && directSnap.managedProfiles.length > 0) ||
            (directSnap.deviceSessions && directSnap.deviceSessions.length > 0) ||
            (directSnap.monthlyPlans && directSnap.monthlyPlans.length > 0) ||
            (directSnap.deletedPlanIds && directSnap.deletedPlanIds.length > 0))
        ) {
          latestOnSnapshotCloudPayload = directSnap;
          if (directSnap.updatedAt) {
            lastReadFirestoreMetaUpdatedAt = directSnap.updatedAt;
            cachedFirestoreSnapshot = directSnap;
          }
          applyIncomingStateToCallbacks(directSnap, callbacks);
          if (!snapshot.metadata.fromCache) {
            hasCompletedInitialCloudMerge = true;
            recordSuccessfulSyncTimestamp();
          }
        } else {
          readFirestoreCloudSnapshot().then((parsed) => {
            if (parsed) {
              applyIncomingStateToCallbacks(parsed, callbacks);
              hasCompletedInitialCloudMerge = true;
              recordSuccessfulSyncTimestamp();
            }
          });
        }
      } else if (callbacks.onMonthlyPlansChange && (monthlyList.length > 0 || hasStandaloneMonthlyChange)) {
        const listToApply =
          monthlyList.length > 0
            ? monthlyList
            : snapshot.docs
                .map((d) => extractMonthlyPlanFromFirestoreDoc(d.id, d.data()))
                .filter((x): x is MonthlyPlan => Boolean(x));
        if (listToApply.length > 0) {
          const deletedIds = getDeletedPlanIds();
          const filteredStandalone = listToApply.filter((m) => !deletedIds.has(m.id));
          const mpSig = computeMonthlyPlansSliceSig(filteredStandalone);
          if (mpSig !== lastAppliedSliceSigs.monthlyPlans) {
            lastAppliedSliceSigs.monthlyPlans = mpSig;
            callbacks.onMonthlyPlansChange(filteredStandalone);
          }
        }
      }
    },
    (error) => {
      console.warn('Cloud state listener warning:', error.message);
    }
  );
  unsubscribers.push(unsubCloudState);

  // Lightweight conditional Cloud Snapshot + Server Relay poll every 10s (short-circuits in <1ms when idle)
  const relayTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    syncBidirectionalCloudAndRelay(callbacks, false);
  }, 10000);
  unsubscribers.push(() => clearInterval(relayTimer));

  return () => {
    unsubscribers.forEach((fn) => fn());
  };
}

// Initial full sync push: upload existing local items to Server Relay & Firestore Cloud Snapshot
const BOOTSTRAP_FLAG_KEY = 'savdo_firestore_bootstrapped_v1';

export async function bootstrapFirestoreData(
  _localClients: Client[],
  _localPlans: DailyPlanItem[],
  _localWarehouse: WarehouseProduct[]
): Promise<void> {
  if (typeof window !== 'undefined') {
    localStorage.setItem(BOOTSTRAP_FLAG_KEY, 'true');
  }
  const payload = buildLocalCloudStatePayload();
  if (
    payload.clients.length > 0 ||
    payload.warehouseProducts.length > 0 ||
    payload.dailyPlans.length > 0
  ) {
    pushToServerRelay(payload);
    writeFirestoreCloudSnapshot(payload);
  }
}

let lastRelayUpdatedAt = 0;
let cachedRelayData: any = null;
let lastMergedLocalSig = '';

async function syncBidirectionalCloudAndRelay(
  callbacks: {
    onClientsChange?: (clients: Client[]) => void;
    onPlansChange?: (plans: DailyPlanItem[]) => void;
    onWarehouseChange?: (products: WarehouseProduct[]) => void;
    onZakupIntakesChange?: (items: WarehouseZakupIntake[]) => void;
    onLogsChange?: (logs: SystemLog[]) => void;
    onMonthlyPlansChange?: (plans: MonthlyPlan[]) => void;
    onAgentMonthlyPlanPermissionChange?: (permission: AgentMonthlyPlanPermission) => void;
    onManagedProfilesChange?: (profiles: ManagedUserProfile[]) => void;
    onDeviceSessionsChange?: (sessions: UserDeviceSession[]) => void;
  },
  forceFull = false
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (activeBidirectionalSyncPromise) {
    return activeBidirectionalSyncPromise;
  }

  activeBidirectionalSyncPromise = (async () => {
    try {
      // 1. Read both Firestore Cloud Snapshot (meta-gated) and Server Relay (?since= conditional) in parallel
      const relayUrl =
        !forceFull && lastRelayUpdatedAt > 0
          ? `/api/sync-state?since=${lastRelayUpdatedAt}`
          : '/api/sync-state';

      const [cloudSnap, relayResp] = await Promise.all([
        readFirestoreCloudSnapshot(forceFull),
        fetchWithTimeout(relayUrl, { cache: 'no-store' }, 12000)
          .then(async (r) => {
            const ct = r.headers.get('content-type') || '';
            if (r.ok && ct.includes('application/json')) return await r.json();
            return null;
          })
          .catch(() => null),
      ]);

      const relayUnchanged = Boolean(relayResp && relayResp.unchanged === true);
      const relayData = relayUnchanged ? cachedRelayData : relayResp;
      if (!relayUnchanged && relayResp && typeof relayResp.updatedAt === 'number') {
        lastRelayUpdatedAt = relayResp.updatedAt;
        cachedRelayData = relayResp;
      }

      // Fast idle short-circuit: if neither Cloud nor Relay changed AND initial merge already completed
      if (
        !forceFull &&
        hasCompletedInitialCloudMerge &&
        lastReadCloudWasUnchanged &&
        relayUnchanged
      ) {
        const localNowSig = `${storageService.getClients().length}:${storageService.getWarehouseProducts().length}:${storageService.getZakupIntakes().length}:${storageService.getDailyPlans().length}:${getLocalSystemLogs().length}:${computeMonthlyPlansSliceSig(storageService.getMonthlyPlans())}:${computeManagedProfilesSliceSig(storageService.getManagedProfiles())}:${computeDeviceSessionsSliceSig(storageService.getDeviceSessions())}`;
        if (localNowSig === lastMergedLocalSig) {
          return true;
        }
      }

      // 2. Union deleted IDs across Local + Cloud Snapshot + Server Relay
      const allDeletedClients = new Set<string>(getDeletedClientIds());
      const allDeletedWh = new Set<string>(getDeletedWarehouseIds());
      const allDeletedZakup = new Set<string>(getDeletedZakupIds());
      const allDeletedPlans = new Set<string>(getDeletedPlanIds());

      for (const src of [cloudSnap, relayData]) {
        if (!src) continue;
        if (Array.isArray(src.deletedClientIds)) {
          src.deletedClientIds.forEach((id: string) => {
            allDeletedClients.add(id);
            markClientAsDeleted(id);
          });
        }
        if (Array.isArray(src.deletedWarehouseIds)) {
          src.deletedWarehouseIds.forEach((id: string) => {
            allDeletedWh.add(id);
            markWarehouseProductAsDeleted(id);
          });
        }
        if (Array.isArray(src.deletedZakupIds)) {
          src.deletedZakupIds.forEach((id: string) => {
            allDeletedZakup.add(id);
            markZakupIntakeAsDeleted(id);
          });
        }
        if (Array.isArray(src.deletedPlanIds)) {
          src.deletedPlanIds.forEach((id: string) => {
            allDeletedPlans.add(id);
            markPlanAsDeleted(id);
          });
        }
      }

      // 3. Merge Clients (Local + Cloud Snapshot + Server Relay)
      const clientsMap = new Map<string, Client>();
      const mergeClientItem = (c: Client) => {
        if (!c || !c.id || allDeletedClients.has(c.id) || isLegacyWipedRecord(c.id)) return;
        const existing = clientsMap.get(c.id);
        if (!existing) {
          clientsMap.set(c.id, c);
          return;
        }
        const exMs = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
        const newMs = c.updatedAt ? new Date(c.updatedAt).getTime() : 0;
        const exLogs = Array.isArray(existing.logs) ? existing.logs.length : 0;
        const newLogs = Array.isArray(c.logs) ? c.logs.length : 0;
        if (newMs > exMs || (newMs === exMs && newLogs > exLogs)) {
          clientsMap.set(c.id, c);
        }
      };

      (cloudSnap?.clients || []).forEach(mergeClientItem);
      (relayData?.clients || []).forEach(mergeClientItem);
      storageService.getClients().forEach(mergeClientItem);

      // 4. Merge Warehouse Products (Local + Cloud Snapshot + Server Relay)
      const whMap = new Map<string, WarehouseProduct>();
      const mergeWhItem = (rawW: WarehouseProduct) => {
        if (!rawW || !rawW.id || allDeletedWh.has(rawW.id) || isLegacyWipedRecord(rawW.id)) return;
        const { yukXatiName: _drop, ...w } = rawW as WarehouseProduct & { yukXatiName?: unknown };
        const existing = whMap.get(w.id);
        if (!existing) {
          whMap.set(w.id, w);
          return;
        }
        const exUpd = (existing as any).updatedAt ? new Date((existing as any).updatedAt).getTime() : 0;
        const newUpd = (w as any).updatedAt ? new Date((w as any).updatedAt).getTime() : 0;
        const exEdits = existing.initialEditCount || 0;
        const newEdits = w.initialEditCount || 0;
        const mergedHist = mergeStockHistoryArrays(existing.stockHistory, w.stockHistory);
        const pickNew =
          newUpd > exUpd ||
          (newUpd === exUpd &&
            (newEdits > exEdits ||
              (Array.isArray(w.stockHistory) ? w.stockHistory.length : 0) >=
                (Array.isArray(existing.stockHistory) ? existing.stockHistory.length : 0)));
        const winner = pickNew ? w : existing;
        const loser = pickNew ? existing : w;
        const resolvedSecondary =
          winner.secondaryName !== undefined
            ? winner.secondaryName
            : loser.secondaryName;
        const resolvedGroup =
          winner.productGroup !== undefined
            ? winner.productGroup
            : loser.productGroup;
        whMap.set(w.id, {
          ...winner,
          ...(resolvedSecondary ? { secondaryName: resolvedSecondary } : { secondaryName: undefined }),
          ...(resolvedGroup ? { productGroup: resolvedGroup } : { productGroup: undefined }),
          initialIntakeDate: winner.initialIntakeDate || loser.initialIntakeDate,
          initialIntakeUnitType: winner.initialIntakeUnitType || loser.initialIntakeUnitType,
          initialIntakeQuantity: winner.initialIntakeQuantity ?? loser.initialIntakeQuantity,
          initialTotalPieces: winner.initialTotalPieces ?? loser.initialTotalPieces,
          initialTotalVolume: winner.initialTotalVolume ?? loser.initialTotalVolume,
          initialEditCount: Math.max(exEdits, newEdits),
          stockHistory: mergedHist,
        });
      };

      (cloudSnap?.warehouseProducts || []).forEach(mergeWhItem);
      (relayData?.warehouseProducts || []).forEach(mergeWhItem);
      storageService.getWarehouseProducts().forEach(mergeWhItem);

      // 5. Merge Daily Plans (Local + Cloud Snapshot + Server Relay)
      const plansMap = new Map<string, DailyPlanItem>();
      const mergePlanItem = (raw: any) => {
        const p = normalizeIncomingPlanFromFirestore(raw);
        if (
          !p ||
          !p.id ||
          !p.clientId ||
          allDeletedClients.has(p.clientId) ||
          allDeletedPlans.has(p.id) ||
          isLegacyWipedRecord(p.id) ||
          isLegacyWipedRecord(p.clientId) ||
          isClosedPlanExpired7Days(p)
        ) {
          return;
        }
        const existing = plansMap.get(p.id);
        if (!existing) {
          plansMap.set(p.id, p);
          return;
        }
        if (shouldIncomingPlanReplace(existing, p)) {
          plansMap.set(p.id, p);
        }
      };

      (cloudSnap?.dailyPlans || []).forEach(mergePlanItem);
      (relayData?.dailyPlans || []).forEach(mergePlanItem);
      storageService.getDailyPlans().forEach(mergePlanItem);

      // 6. Merge System Logs
      const logsMap = new Map<string, SystemLog>();
      const mergeLogItem = (l: SystemLog) => {
        if (!l || !l.id || isLegacyWipedRecord(l.id)) return;
        logsMap.set(l.id, l);
      };
      (cloudSnap?.systemLogs || []).forEach(mergeLogItem);
      (relayData?.systemLogs || []).forEach(mergeLogItem);
      getLocalSystemLogs().forEach(mergeLogItem);

      // 6b. Merge Monthly Plans
      const monthlyPlansMap = new Map<string, MonthlyPlan>();
      const mergeMonthlyPlanItem = (mp: MonthlyPlan) => {
        if (!isValidMonthlyPlanRecord(mp) || allDeletedPlans.has(mp.id)) return;
        const ex = monthlyPlansMap.get(mp.id);
        if (!ex) {
          monthlyPlansMap.set(mp.id, mp);
          return;
        }
        const exMs = new Date(ex.updatedAt || ex.createdAt || 0).getTime();
        const newMs = new Date(mp.updatedAt || mp.createdAt || 0).getTime();
        const exHist = ex.editHistory?.length || 0;
        const newHist = mp.editHistory?.length || 0;
        if (newHist > exHist || (newHist === exHist && newMs >= exMs)) {
          monthlyPlansMap.set(mp.id, mp);
        }
      };
      (cloudSnap?.monthlyPlans || []).forEach(mergeMonthlyPlanItem);
      (relayData?.monthlyPlans || []).forEach(mergeMonthlyPlanItem);
      storageService.getMonthlyPlans().forEach(mergeMonthlyPlanItem);

      // 6c. Merge Agent Monthly Plan Permission (newest updatedAt wins)
      const permCandidates: AgentMonthlyPlanPermission[] = [
        cloudSnap?.agentMonthlyPlanPermission,
        relayData?.agentMonthlyPlanPermission,
        storageService.getAgentMonthlyPlanPermission(),
      ].filter((x): x is AgentMonthlyPlanPermission => Boolean(x && typeof x === 'object'));

      let mergedPerm: AgentMonthlyPlanPermission = { enabled: false, updatedAt: '', updatedBy: '' };
      permCandidates.forEach((cand) => {
        const cMs = cand.updatedAt ? new Date(cand.updatedAt).getTime() : 0;
        const mMs = mergedPerm.updatedAt ? new Date(mergedPerm.updatedAt).getTime() : 0;
        if (cMs >= mMs) {
          mergedPerm = {
            enabled: Boolean(cand.enabled),
            updatedAt: String(cand.updatedAt || ''),
            updatedBy: String(cand.updatedBy || ''),
          };
        }
      });

      const mergedManagedProfiles = mergeManagedProfilesLists([
        cloudSnap?.managedProfiles,
        relayData?.managedProfiles,
        storageService.getManagedProfiles(),
      ]);
      const mergedDeviceSessions = mergeDeviceSessionsLists([
        cloudSnap?.deviceSessions,
        relayData?.deviceSessions,
        storageService.getDeviceSessions(),
      ]);

      const zakupMap = new Map<string, WarehouseZakupIntake>();
      const mergeZakupItem = (z: WarehouseZakupIntake) => {
        if (!z || !z.id || allDeletedZakup.has(z.id) || isLegacyWipedRecord(z.id)) return;
        const ex = zakupMap.get(z.id);
        if (!ex) {
          zakupMap.set(z.id, z);
          return;
        }
        const exMs = new Date(ex.updatedAt || ex.createdAt || 0).getTime();
        const newMs = new Date(z.updatedAt || z.createdAt || 0).getTime();
        if (newMs >= exMs) {
          zakupMap.set(z.id, z);
        }
      };
      (cloudSnap?.zakupIntakes || []).forEach(mergeZakupItem);
      (relayData?.zakupIntakes || []).forEach(mergeZakupItem);
      storageService.getZakupIntakes().forEach(mergeZakupItem);

      const mergedClients = Array.from(clientsMap.values());
      const mergedWh = Array.from(whMap.values());
      const mergedZakupIntakes = Array.from(zakupMap.values()).sort((a, b) => {
        if (b.intakeDate !== a.intakeDate) return b.intakeDate.localeCompare(a.intakeDate);
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
      const mergedPlans = Array.from(plansMap.values());
      const mergedMonthlyPlans = Array.from(monthlyPlansMap.values()).sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
      const mergedLogs = Array.from(logsMap.values()).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      const mergedPayload: CloudStatePayload = {
        clients: mergedClients,
        warehouseProducts: mergedWh,
        zakupIntakes: mergedZakupIntakes,
        dailyPlans: mergedPlans.map((p) => preparePlanPayloadForFirestore(p)),
        monthlyPlans: mergedMonthlyPlans,
        agentMonthlyPlanPermission: mergedPerm,
        managedProfiles: mergedManagedProfiles,
        deviceSessions: mergedDeviceSessions,
        systemLogs: mergedLogs.slice(0, 2500),
        deletedClientIds: Array.from(allDeletedClients),
        deletedWarehouseIds: Array.from(allDeletedWh),
        deletedZakupIds: Array.from(allDeletedZakup),
        deletedPlanIds: Array.from(allDeletedPlans),
        updatedAt: new Date().toISOString(),
      };

      // 7. Apply merged state directly to storage + callbacks (only for slices that changed!) & mark initial hydration complete
      if (!callbacks.onClientsChange) {
        const cSig = computeClientsSliceSig(mergedClients);
        if (forceFull || cSig !== lastAppliedSliceSigs.clients) {
          lastAppliedSliceSigs.clients = cSig;
          storageService.saveClients(mergedClients);
        }
      }
      if (!callbacks.onWarehouseChange) {
        const wSig = computeWarehouseSliceSig(mergedWh);
        if (forceFull || wSig !== lastAppliedSliceSigs.warehouse) {
          lastAppliedSliceSigs.warehouse = wSig;
          storageService.saveWarehouseProducts(mergedWh);
        }
      }
      if (!callbacks.onZakupIntakesChange) {
        const zSig = computeZakupIntakesSliceSig(mergedZakupIntakes);
        if (forceFull || zSig !== lastAppliedSliceSigs.zakupIntakes) {
          lastAppliedSliceSigs.zakupIntakes = zSig;
          storageService.saveZakupIntakes(mergedZakupIntakes);
        }
      }
      if (!callbacks.onPlansChange) {
        const pSig = computePlansSliceSig(mergedPlans);
        if (forceFull || pSig !== lastAppliedSliceSigs.plans) {
          lastAppliedSliceSigs.plans = pSig;
          storageService.saveDailyPlans(mergedPlans);
        }
      }
      if (!callbacks.onLogsChange) {
        const lSig = computeLogsSliceSig(mergedPayload.systemLogs);
        if (forceFull || lSig !== lastAppliedSliceSigs.logs) {
          lastAppliedSliceSigs.logs = lSig;
          saveLocalSystemLogs(mergedPayload.systemLogs);
        }
      }
      if (!callbacks.onMonthlyPlansChange) {
        const mpSig = computeMonthlyPlansSliceSig(mergedMonthlyPlans);
        if (forceFull || mpSig !== lastAppliedSliceSigs.monthlyPlans) {
          lastAppliedSliceSigs.monthlyPlans = mpSig;
          storageService.saveMonthlyPlans(mergedMonthlyPlans);
        }
      }
      if (!callbacks.onAgentMonthlyPlanPermissionChange && mergedPerm.updatedAt) {
        const permSig = `${mergedPerm.enabled ? 1 : 0}:${mergedPerm.updatedAt}`;
        if (forceFull || permSig !== lastAppliedSliceSigs.agentMonthlyPlanPermission) {
          lastAppliedSliceSigs.agentMonthlyPlanPermission = permSig;
          storageService.saveAgentMonthlyPlanPermission(mergedPerm);
        }
      }
      if (!callbacks.onManagedProfilesChange) {
        const profSig = computeManagedProfilesSliceSig(mergedManagedProfiles);
        if (forceFull || profSig !== lastAppliedSliceSigs.managedProfiles) {
          lastAppliedSliceSigs.managedProfiles = profSig;
          storageService.saveManagedProfiles(mergedManagedProfiles);
        }
      }
      if (!callbacks.onDeviceSessionsChange) {
        const devSig = computeDeviceSessionsSliceSig(mergedDeviceSessions);
        if (forceFull || devSig !== lastAppliedSliceSigs.deviceSessions) {
          lastAppliedSliceSigs.deviceSessions = devSig;
          storageService.saveDeviceSessions(mergedDeviceSessions);
        }
      }
      applyIncomingStateToCallbacks(mergedPayload, callbacks, forceFull);
      hasCompletedInitialCloudMerge = true;
      lastMergedLocalSig = `${mergedClients.length}:${mergedWh.length}:${mergedZakupIntakes.length}:${mergedPlans.length}:${mergedPayload.systemLogs.length}:${computeMonthlyPlansSliceSig(mergedMonthlyPlans)}:${computeManagedProfilesSliceSig(mergedManagedProfiles)}:${computeDeviceSessionsSliceSig(mergedDeviceSessions)}`;

      // 8. Check if our merged state has data missing from Firestore Cloud Snapshot or if meta was zeroed
      const snapSig = cloudSnap ? computeStateSignature(cloudSnap) : '';
      const mergedSig = computeStateSignature(mergedPayload);
      const metaNeedsRepair = Boolean(
        cloudSnap &&
          ((Number(cloudSnap._metaClientChunks) === 0 && mergedClients.length > 0) ||
            (Number(cloudSnap._metaWarehouseChunks) === 0 && mergedWh.length > 0) ||
            (Number(cloudSnap._metaPlanChunks) === 0 && mergedPlans.length > 0) ||
            (Number(cloudSnap._metaLogChunks) === 0 && mergedLogs.length > 80))
      );

      const legacyFieldNeedsPurge = Boolean(
        cloudSnap?.warehouseProducts?.some((w: any) => w && 'yukXatiName' in w)
      );

      if (
        (mergedSig !== snapSig || metaNeedsRepair || legacyFieldNeedsPurge) &&
        (mergedClients.length > 0 ||
          mergedWh.length > 0 ||
          mergedZakupIntakes.length > 0 ||
          mergedPlans.length > 0 ||
          mergedMonthlyPlans.length > 0 ||
          Boolean(mergedPerm.updatedAt) ||
          mergedManagedProfiles.length > 0 ||
          mergedDeviceSessions.length > 0 ||
          allDeletedClients.size > 0 ||
          allDeletedWh.size > 0 ||
          allDeletedZakup.size > 0 ||
          allDeletedPlans.size > 0)
      ) {
        pushToServerRelay(mergedPayload);
        writeFirestoreCloudSnapshot(mergedPayload);
      }

      const syncedOk = Boolean(
        cloudSnap ||
          relayData ||
          mergedClients.length > 0 ||
          mergedWh.length > 0 ||
          mergedZakupIntakes.length > 0
      );
      if (syncedOk) {
        recordSuccessfulSyncTimestamp();
      }
      return syncedOk;
    } catch {
      return false;
    } finally {
      activeBidirectionalSyncPromise = null;
    }
  })();

  return activeBidirectionalSyncPromise;
}

// Active Server Pull: Ensures PWA & Web on any device stay 100% in sync with Firestore Cloud Snapshot & Server Relay
export async function pullAllFromFirestoreServer(callbacks: {
  onClientsChange?: (clients: Client[]) => void;
  onPlansChange?: (plans: DailyPlanItem[]) => void;
  onWarehouseChange?: (products: WarehouseProduct[]) => void;
  onZakupIntakesChange?: (items: WarehouseZakupIntake[]) => void;
  onLogsChange?: (logs: SystemLog[]) => void;
  onMonthlyPlansChange?: (plans: MonthlyPlan[]) => void;
  onAgentMonthlyPlanPermissionChange?: (permission: AgentMonthlyPlanPermission) => void;
  onManagedProfilesChange?: (profiles: ManagedUserProfile[]) => void;
  onDeviceSessionsChange?: (sessions: UserDeviceSession[]) => void;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  await syncBidirectionalCloudAndRelay(callbacks);
}

export async function forceCloudSyncNow(callbacks?: {
  onClientsChange?: (clients: Client[]) => void;
  onPlansChange?: (plans: DailyPlanItem[]) => void;
  onWarehouseChange?: (products: WarehouseProduct[]) => void;
  onZakupIntakesChange?: (items: WarehouseZakupIntake[]) => void;
  onLogsChange?: (logs: SystemLog[]) => void;
  onMonthlyPlansChange?: (plans: MonthlyPlan[]) => void;
  onAgentMonthlyPlanPermissionChange?: (permission: AgentMonthlyPlanPermission) => void;
  onManagedProfilesChange?: (profiles: ManagedUserProfile[]) => void;
  onDeviceSessionsChange?: (sessions: UserDeviceSession[]) => void;
}): Promise<{ success: boolean; message: string; count: number }> {
  const queueCount = storageService.getSyncQueue().length;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      success: false,
      message: "Hozir oflayn rejimdasiz. Internetga ulanganda avtomatik sinxronlanadi.",
      count: queueCount,
    };
  }

  // Wait if another sync is in flight, then run one fresh bidirectional pull+merge
  if (activeBidirectionalSyncPromise) {
    await activeBidirectionalSyncPromise;
  }
  const ok = await syncBidirectionalCloudAndRelay(callbacks || {}, true);
  const clientsCount = storageService.getClients().length;
  const whCount = storageService.getWarehouseProducts().length;
  const plansCount = storageService.getDailyPlans().length;

  if (!ok) {
    return {
      success: false,
      message: "Bulut serveriga ulanib bo'lmadi. Internet aloqasini tekshiring.",
      count: queueCount,
    };
  }

  return {
    success: true,
    message: `Bulut bilan sinxronlandi: ${clientsCount} ta mijoz, ${whCount} ta ombor mahsuloti, ${plansCount} ta reja.`,
    count: queueCount,
  };
}

if (typeof window !== 'undefined') {
  queueMicrotask(() => {
    storageService.registerCloudSyncRunner(() => forceCloudSyncNow());
  });
}
