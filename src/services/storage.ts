import {
  Client,
  ClientAuditLog,
  DailyPlanItem,
  PlanActionType,
  FinancialMethodType,
  FinancialPaymentSplit,
  ProductItem,
  WarehouseProduct,
  DeliveryPaymentInfo,
  MonthlyPlan,
  MonthlyPlanTarget,
  MonthlyPlanDecadeTargets,
  MonthlyPlanEditLog,
  MonthlyPlanClientItem,
  MonthlyProductPlanClientItem,
  PlannedProductDeliveryItem,
  ClientReminder,
  WarehouseStockChangeLog,
  AgentMonthlyPlanPermission,
  ManagedUserProfile,
  DailyPlanChangeRecord,
  DailyPlanChangeDetail,
  UserDeviceSession,
  WarehouseZakupIntake,
} from '../types';
import {
  mergeDeviceSessionsLists,
  normalizeDeviceSessionRecord,
} from '../utils/deviceSessions';
import {
  buildDefaultBuiltInProfiles,
  ensureBuiltInProfilesSeeded,
  finalizeExpiredProfileDeletions,
  normalizeManagedProfile,
  normalizeUsernameKey,
} from '../utils/authCrypto';
import { parseLegacyAddress, formatAddress } from '../utils/location';
import {
  getInitialDebtForClient,
  hasClientCreationLog,
  computeExpectedBalanceFromInitial,
  getClientAssignedAgent,
  getDefaultAssignedAgentForClient,
  getAgentDisplayName,
  normalizeAssignableAgent,
} from '../utils/format';
import {
  convertQuantityToPieces,
  isMatchingWarehouseProduct,
  buildWarehouseProductChronology,
  buildWarehouseChronologyMap,
  resolveWarehouseProductIntakeDate,
} from '../utils/warehouseChronology';
import { getPlanDateKey, getClosedDateKey, parseIsoToLocalYmdCached } from '../utils/planDates';
import {
  sanitizeClientRecord,
  sanitizeWarehouseProductRecord,
  sanitizeDailyPlanRecord,
  sanitizeMonthlyPlanRecord,
} from '../utils/inputSanitizers';
import { guardOfflineMutation, isOfflineNow } from '../utils/offlineGuard';
export { getPlanDateKey, getClosedDateKey };

const STORAGE_EN_US_MAX2_FMT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

const STORAGE_KEY = 'savdo_clients_data_v1';
const SYNC_QUEUE_KEY = 'savdo_sync_queue_v1';
const FIREBASE_CONFIG_KEY = 'savdo_firebase_config_v1';
const SYNC_TIMESTAMP_KEY = 'savdo_last_synced_at';
const DAILY_PLANS_KEY = 'savdo_daily_plans_v1';
const WAREHOUSE_KEY = 'savdo_warehouse_products_v1';
const ZAKUP_INTAKES_KEY = 'savdo_warehouse_zakup_intakes_v1';
const MONTHLY_PLANS_KEY = 'savdo_monthly_plans_v1';
const AGENT_MONTHLY_PLAN_PERMISSION_KEY = 'savdo_agent_monthly_plan_permission_v1';
export const MANAGED_PROFILES_KEY = 'savdo_managed_profiles_v1';
export const DEVICE_SESSIONS_KEY = 'savdo_device_sessions_v1';
export const DELETED_CLIENT_IDS_KEY = 'savdo_deleted_client_ids_v1';
export const DELETED_WAREHOUSE_IDS_KEY = 'savdo_deleted_warehouse_ids_v1';
export const DELETED_ZAKUP_IDS_KEY = 'savdo_deleted_zakup_ids_v1';
export const DELETED_PLAN_IDS_KEY = 'savdo_deleted_plan_ids_v1';
export const APP_INITIALIZED_KEY = 'savdo_app_initialized_v1';

// Yopilgan rejalar 7 kundan keyin avtomatik tozalanishi va barchada ko'rinmasligi uchun
export const CLOSED_PLAN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 kun

export const DB_WIPE_CUTOFF_TS = 1794400000000;

export function isLegacyWipedRecord(id?: string | null): boolean {
  if (!id) return false;
  const strId = String(id);
  if (
    strId === 'cli_1' ||
    strId === 'cli_2' ||
    strId === 'cli_3' ||
    strId === 'wh_1' ||
    strId === 'wh_2' ||
    strId === 'month_plan_seed_1' ||
    strId.startsWith('log_seed_') ||
    strId.startsWith('shared_cloud_state_') ||
    strId.startsWith('sync_snap_') ||
    strId.startsWith('test_')
  ) {
    return true;
  }
  const matches = strId.match(/179[34]\d{9}/g);
  if (matches && matches.length > 0) {
    return matches.some((m) => Number(m) < DB_WIPE_CUTOFF_TS);
  }
  return false;
}

export function isClosedPlanExpired7Days(_plan: DailyPlanItem): boolean {
  // Yopilgan rejalar "Yopilganlar" ro'yxatidan o'z-o'zidan o'chib ketmasligi va har doim ko'rinishi uchun false qaytaramiz
  return false;
}

export function toLocalDateKey(raw?: string | Date | null): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return '';
    return `${raw.getFullYear()}-${String(raw.getMonth() + 1).padStart(2, '0')}-${String(raw.getDate()).padStart(2, '0')}`;
  }
  return parseIsoToLocalYmdCached(String(raw));
}

function buildDateSyncedIso(ymd: string, refNow: Date = new Date()): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return refNow.toISOString();
  const [y, m, d] = ymd.split('-').map(Number);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return refNow.toISOString();
  return new Date(y, m - 1, d, 12, refNow.getMinutes(), refNow.getSeconds()).toISOString();
}

export function resolvePlanEditContext(
  plan: DailyPlanItem | null | undefined,
  isReopenAction = false
): {
  wasClosed: boolean;
  editContext: 'reopened_after_close' | 'edited_while_closed' | 'open_plan';
} {
  if (!plan) {
    return {
      wasClosed: false,
      editContext: isReopenAction ? 'reopened_after_close' : 'open_plan',
    };
  }
  const isClosedNow = Boolean(plan.isClosed || plan.status === 'yopildi');
  if (isReopenAction) {
    return { wasClosed: isClosedNow, editContext: 'reopened_after_close' };
  }
  if (isClosedNow && !(plan.reopenedAt && !plan.closedAt)) {
    return { wasClosed: true, editContext: 'edited_while_closed' };
  }
  const hasReopenHistory = Boolean(
    plan.reopenedAt || (Array.isArray(plan.reopenHistory) && plan.reopenHistory.length > 0)
  );
  if (hasReopenHistory) {
    return { wasClosed: false, editContext: 'reopened_after_close' };
  }
  return { wasClosed: false, editContext: 'open_plan' };
}

export function getPlanSoldProductsData(plan: DailyPlanItem | null | undefined): {
  productsDelivered: ProductItem[];
  deliveryPayment?: DeliveryPaymentInfo;
  historyIndex: number;
} {
  if (!plan) return { productsDelivered: [], historyIndex: -1 };
  if (plan.actionsHistory && plan.actionsHistory.length > 0) {
    const idx = plan.actionsHistory.findIndex(
      (act) => act.productsDelivered && act.productsDelivered.length > 0
    );
    if (idx !== -1) {
      return {
        productsDelivered: plan.actionsHistory[idx].productsDelivered || [],
        deliveryPayment: plan.actionsHistory[idx].deliveryPayment || plan.deliveryPayment,
        historyIndex: idx,
      };
    }
  }
  if (plan.productsDelivered && plan.productsDelivered.length > 0) {
    return {
      productsDelivered: plan.productsDelivered,
      deliveryPayment: plan.deliveryPayment,
      historyIndex: -1,
    };
  }
  return { productsDelivered: [], historyIndex: -1 };
}

export function getPlanFinancialActionData(plan: DailyPlanItem | null | undefined): {
  financialAction?: NonNullable<DailyPlanItem['financialAction']>;
  totalFinancialAmount: number;
  historyIndex: number;
} {
  if (!plan) return { totalFinancialAmount: 0, historyIndex: -1 };
  if (plan.actionsHistory && plan.actionsHistory.length > 0) {
    let totalFinancialAmount = 0;
    let firstIdx = -1;
    let latestFinancialAction: NonNullable<DailyPlanItem['financialAction']> | null = null;
    for (let idx = 0; idx < plan.actionsHistory.length; idx++) {
      const act = plan.actionsHistory[idx];
      if (act.financialAction && act.financialAction.amount > 0) {
        if (firstIdx === -1) firstIdx = idx;
        totalFinancialAmount += act.financialAction.amount;
        latestFinancialAction = {
          ...act.financialAction,
          method: act.financialAction.method || 'naqd',
        };
      }
    }
    if (firstIdx !== -1 && latestFinancialAction) {
      const mergedAction: NonNullable<DailyPlanItem['financialAction']> =
        totalFinancialAmount !== latestFinancialAction.amount
          ? {
              ...latestFinancialAction,
              amount: Math.round(totalFinancialAmount * 100) / 100,
            }
          : latestFinancialAction;
      return {
        financialAction: mergedAction,
        totalFinancialAmount: Math.round(totalFinancialAmount * 100) / 100,
        historyIndex: firstIdx,
      };
    }
  }
  if (plan.financialAction && plan.financialAction.amount > 0) {
    return {
      financialAction: plan.financialAction,
      totalFinancialAmount: Math.round(plan.financialAction.amount * 100) / 100,
      historyIndex: -1,
    };
  }
  return { totalFinancialAmount: 0, historyIndex: -1 };
}

let deletedClientIdsCache: Set<string> | null = null;
let deletedWarehouseIdsCache: Set<string> | null = null;

export function getDeletedClientIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  if (deletedClientIdsCache) return deletedClientIdsCache;
  try {
    const raw = localStorage.getItem(DELETED_CLIENT_IDS_KEY);
    deletedClientIdsCache = raw ? new Set(JSON.parse(raw)) : new Set();
    return deletedClientIdsCache;
  } catch {
    deletedClientIdsCache = new Set();
    return deletedClientIdsCache;
  }
}

export function markClientAsDeleted(clientId: string): void {
  if (typeof window === 'undefined' || isOfflineNow()) return;
  try {
    const ids = getDeletedClientIds();
    if (ids.has(clientId)) return;
    ids.add(clientId);
    localStorage.setItem(DELETED_CLIENT_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch (e) {
    console.error('Failed to mark client as deleted', e);
  }
}

export function getDeletedWarehouseIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  if (deletedWarehouseIdsCache) return deletedWarehouseIdsCache;
  try {
    const raw = localStorage.getItem(DELETED_WAREHOUSE_IDS_KEY);
    deletedWarehouseIdsCache = raw ? new Set(JSON.parse(raw)) : new Set();
    return deletedWarehouseIdsCache;
  } catch {
    deletedWarehouseIdsCache = new Set();
    return deletedWarehouseIdsCache;
  }
}

export function markWarehouseProductAsDeleted(productId: string): void {
  if (typeof window === 'undefined' || isOfflineNow()) return;
  try {
    const ids = getDeletedWarehouseIds();
    if (ids.has(productId)) return;
    ids.add(productId);
    localStorage.setItem(DELETED_WAREHOUSE_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch (e) {
    console.error('Failed to mark warehouse product as deleted', e);
  }
}

let deletedPlanIdsCache: Set<string> | null = null;
let deletedZakupIdsCache: Set<string> | null = null;

export function getDeletedZakupIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  if (deletedZakupIdsCache) return deletedZakupIdsCache;
  try {
    const raw = localStorage.getItem(DELETED_ZAKUP_IDS_KEY);
    deletedZakupIdsCache = raw ? new Set(JSON.parse(raw)) : new Set();
    return deletedZakupIdsCache;
  } catch {
    deletedZakupIdsCache = new Set();
    return deletedZakupIdsCache;
  }
}

export function markZakupIntakeAsDeleted(zakupId: string): void {
  if (typeof window === 'undefined' || !zakupId || isOfflineNow()) return;
  try {
    const ids = getDeletedZakupIds();
    if (ids.has(zakupId)) return;
    ids.add(zakupId);
    localStorage.setItem(DELETED_ZAKUP_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch (e) {
    console.error('Failed to mark zakup intake as deleted', e);
  }
}

export function getDeletedPlanIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  if (deletedPlanIdsCache) return deletedPlanIdsCache;
  try {
    const raw = localStorage.getItem(DELETED_PLAN_IDS_KEY);
    deletedPlanIdsCache = raw ? new Set(JSON.parse(raw)) : new Set();
    return deletedPlanIdsCache;
  } catch {
    deletedPlanIdsCache = new Set();
    return deletedPlanIdsCache;
  }
}

export function markPlanAsDeleted(planId: string): void {
  if (typeof window === 'undefined' || !planId || isOfflineNow()) return;
  try {
    const ids = getDeletedPlanIds();
    if (ids.has(planId)) return;
    ids.add(planId);
    localStorage.setItem(DELETED_PLAN_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch (e) {
    console.error('Failed to mark plan as deleted', e);
  }
}

export function unmarkPlanAsDeleted(planId: string): void {
  if (typeof window === 'undefined' || !planId || isOfflineNow()) return;
  try {
    const ids = getDeletedPlanIds();
    if (!ids.has(planId)) return;
    ids.delete(planId);
    localStorage.setItem(DELETED_PLAN_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore
  }
}

const INITIAL_WAREHOUSE_PRODUCTS: WarehouseProduct[] = [];

const INITIAL_CLIENTS: Client[] = [];

class StorageService {
  private listeners: Set<() => void> = new Set();
  private clientsCache: Client[] | null = null;
  private clientsMapCache: Map<string, Client> | null = null;
  private plansCache: DailyPlanItem[] | null = null;
  private warehouseCache: WarehouseProduct[] | null = null;
  private zakupIntakesCache: WarehouseZakupIntake[] | null = null;
  private monthlyPlansCache: MonthlyPlan[] | null = null;
  private agentMonthlyPlanPermissionCache: AgentMonthlyPlanPermission | null = null;
  private managedProfilesCache: ManagedUserProfile[] | null = null;
  private deviceSessionsCache: UserDeviceSession[] | null = null;
  private lastVerifiedAgentAssignRaw: string | null = null;
  private notifyPending: boolean = false;

  private safeSetLocalStorageItem(key: string, serialized: string): boolean {
    if (typeof window === 'undefined' || isOfflineNow()) return false;
    try {
      localStorage.setItem(key, serialized);
      return true;
    } catch {
      // Recover from mobile localStorage quota pressure by evicting large non-critical caches
      try {
        localStorage.removeItem('savdo_system_archives_v1');
        localStorage.removeItem('savdo_system_15day_archives_v1');
        const rawLogs = localStorage.getItem('savdo_system_logs_v1');
        if (rawLogs) {
          const parsedLogs = JSON.parse(rawLogs);
          if (Array.isArray(parsedLogs) && parsedLogs.length > 150) {
            localStorage.setItem('savdo_system_logs_v1', JSON.stringify(parsedLogs.slice(0, 150)));
          }
        }
        localStorage.setItem(key, serialized);
        return true;
      } catch {
        try {
          localStorage.removeItem('savdo_system_logs_v1');
          localStorage.setItem(key, serialized);
          return true;
        } catch {
          return false;
        }
      }
    }
  }

  constructor() {
    if (typeof window !== 'undefined') {
      const FULL_DB_RESET_FLAG = 'savdo_full_db_reset_v20261114_clean_v2';
      if (!isOfflineNow() && !localStorage.getItem(FULL_DB_RESET_FLAG)) {
        localStorage.setItem(FULL_DB_RESET_FLAG, 'true');
        localStorage.removeItem(SYNC_QUEUE_KEY);
        localStorage.setItem(STORAGE_KEY, '[]');
        localStorage.setItem(DAILY_PLANS_KEY, '[]');
        localStorage.setItem(WAREHOUSE_KEY, '[]');
        localStorage.setItem(ZAKUP_INTAKES_KEY, '[]');
        localStorage.setItem(MONTHLY_PLANS_KEY, '[]');
        localStorage.removeItem(DELETED_CLIENT_IDS_KEY);
        localStorage.removeItem(DELETED_WAREHOUSE_IDS_KEY);
        localStorage.removeItem(DELETED_ZAKUP_IDS_KEY);
        localStorage.removeItem(DELETED_PLAN_IDS_KEY);
        localStorage.setItem('savdo_system_logs_v1', '[]');
        localStorage.removeItem('savdo_system_archives_v1');
        localStorage.removeItem('savdo_system_15day_archives_v1');
      }
      const isInit = localStorage.getItem(APP_INITIALIZED_KEY);
      if (!isInit) {
        if (!isOfflineNow()) {
          localStorage.setItem(APP_INITIALIZED_KEY, 'true');
        }
      } else if (!isOfflineNow()) {
        // Upgrade existing records if createdBy or logs missing
        try {
          const existing = localStorage.getItem(STORAGE_KEY);
          if (existing) {
            const parsed: Client[] = JSON.parse(existing);
            let modified = false;
            parsed.forEach((c) => {
              if (!c.createdBy) {
                c.createdBy = 'adminc';
                modified = true;
              }
              if (!c.region || !c.district) {
                const parsedLoc = parseLegacyAddress(c.address);
                if (!c.region && parsedLoc.region) c.region = parsedLoc.region;
                if (!c.district && parsedLoc.district) c.district = parsedLoc.district;
                if (!c.landmark && parsedLoc.landmark) c.landmark = parsedLoc.landmark;
                modified = true;
              }
              if (!c.logs) {
                c.logs = [
                  {
                    id: 'log_' + c.id,
                    clientId: c.id,
                    author: c.createdBy || 'adminc',
                    timestamp: c.createdAt || new Date().toISOString(),
                    type: 'created',
                    title: "Mijoz qo'shildi",
                    details: `Tizimga ${c.createdBy || 'adminc'} tomonidan qo'shildi`,
                  },
                ];
                modified = true;
              }
            });
            if (modified) {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
            }
          }
        } catch {
          // ignore
        }
      }
      window.addEventListener('storage', () => {
        this.invalidateAllCaches();
        this.notify();
      });
    }
  }

  public invalidateAllCaches(): void {
    this.clientsCache = null;
    this.clientsMapCache = null;
    this.plansCache = null;
    this.warehouseCache = null;
    this.zakupIntakesCache = null;
    this.monthlyPlansCache = null;
    this.agentMonthlyPlanPermissionCache = null;
    this.managedProfilesCache = null;
    this.deviceSessionsCache = null;
    this.lastVerifiedAgentAssignRaw = null;
    deletedClientIdsCache = null;
    deletedWarehouseIdsCache = null;
    deletedZakupIdsCache = null;
    deletedPlanIdsCache = null;
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify() {
    if (this.notifyPending) return;
    this.notifyPending = true;
    queueMicrotask(() => {
      this.notifyPending = false;
      this.listeners.forEach((cb) => cb());
    });
  }

  private rebuildClientsMap(clients: Client[]) {
    const map = new Map<string, Client>();
    for (let i = 0; i < clients.length; i++) {
      map.set(clients[i].id, clients[i]);
    }
    this.clientsMapCache = map;
  }

  public getClients(): Client[] {
    if (typeof window === 'undefined') return [];
    if (this.clientsCache) return this.clientsCache;
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      const isInit = localStorage.getItem(APP_INITIALIZED_KEY);
      if (!data) {
        const fallback = isInit ? [] : INITIAL_CLIENTS;
        this.clientsCache = fallback;
        this.rebuildClientsMap(fallback);
        return fallback;
      }
      const deletedIds = getDeletedClientIds();
      const parsed: Client[] = JSON.parse(data);
      const normalized = parsed
        .filter((c) => c && c.id && !deletedIds.has(c.id) && !isLegacyWipedRecord(c.id))
        .map((c) => {
          let region = c.region;
          let district = c.district;
          let landmark = c.landmark;
          if (!region || !district) {
            const parsedLoc = parseLegacyAddress(c.address);
            if (!region) region = parsedLoc.region;
            if (!district) district = parsedLoc.district;
            if (!landmark) landmark = parsedLoc.landmark;
          }
          const resolvedAssignedAgent = getClientAssignedAgent(c);
          const existingHistory = Array.isArray(c.agentAssignmentHistory) && c.agentAssignmentHistory.length > 0
            ? c.agentAssignmentHistory
            : [
                {
                  agent: resolvedAssignedAgent,
                  assignedAt: c.createdAt || '2020-01-01T00:00:00.000Z',
                  changedBy: c.createdBy || 'adminc',
                },
              ];
          return {
            ...c,
            initialDebt: getInitialDebtForClient(c),
            region,
            district,
            landmark,
            createdBy: c.createdBy || 'adminc',
            assignedAgent: resolvedAssignedAgent,
            agentAssignmentHistory: existingHistory,
            logs: c.logs || [],
          };
        });
      this.clientsCache = normalized;
      this.rebuildClientsMap(normalized);
      return normalized;
    } catch (e) {
      console.error('Failed to parse clients:', e);
      return [];
    }
  }

  public saveClients(clients: Client[]): void {
    if (typeof window === 'undefined' || isOfflineNow()) return;
    const deletedIds = getDeletedClientIds();
    const clean = clients
      .filter((c) => c && c.id && !deletedIds.has(c.id) && !isLegacyWipedRecord(c.id))
      .map((c) => sanitizeClientRecord(c));

    const prevMap = this.clientsMapCache;
    let clientIdsChanged = !prevMap || prevMap.size !== clean.length;
    if (!clientIdsChanged && prevMap) {
      for (let i = 0; i < clean.length; i++) {
        if (!prevMap.has(clean[i].id)) {
          clientIdsChanged = true;
          break;
        }
      }
    }

    this.clientsCache = clean;
    this.rebuildClientsMap(clean);
    if (clientIdsChanged) {
      this.plansCache = null; // Invalidate plans cache only when activeClientIds changed
    }
    const serialized = JSON.stringify(clean);
    this.lastVerifiedAgentAssignRaw = null;
    this.safeSetLocalStorageItem(STORAGE_KEY, serialized);
    this.notify();
  }

  public getClientById(id: string): Client | undefined {
    if (!this.clientsMapCache) {
      this.getClients();
    }
    return this.clientsMapCache?.get(id);
  }

  /**
   * One-time backfill for existing clients that don't yet have an explicit assignedAgent persisted:
   * assigns the 55 specified K-codes to Mirsaid ('agentp1') and all remaining clients to Eldorbek ('agentc1').
   */
  public ensureDefaultClientAgentAssignments(): { clients: Client[]; changedClients: Client[] } {
    if (typeof window === 'undefined' || isOfflineNow()) {
      return { clients: typeof window === 'undefined' ? [] : this.getClients(), changedClients: [] };
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { clients: this.getClients(), changedClients: [] };
      if (raw === this.lastVerifiedAgentAssignRaw) {
        return { clients: this.getClients(), changedClients: [] };
      }
      const parsed: Client[] = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        this.lastVerifiedAgentAssignRaw = raw;
        return { clients: this.getClients(), changedClients: [] };
      }
      const changedClients: Client[] = [];
      let anyChanged = false;
      const updated = parsed.map((c) => {
        if (!c || !c.id) return c;
        const explicit = normalizeAssignableAgent(c.assignedAgent);
        const hasHistory = Array.isArray(c.agentAssignmentHistory) && c.agentAssignmentHistory.length > 0;
        if (explicit && hasHistory) return c;
        const targetAgent = explicit || getDefaultAssignedAgentForClient(c);
        const nextHistory = hasHistory
          ? c.agentAssignmentHistory!
          : [
              {
                agent: targetAgent,
                assignedAt: c.createdAt || '2020-01-01T00:00:00.000Z',
                changedBy: c.createdBy || 'adminc',
              },
            ];
        const nextClient: Client = {
          ...c,
          assignedAgent: targetAgent,
          agentAssignmentHistory: nextHistory,
        };
        anyChanged = true;
        changedClients.push(nextClient);
        return nextClient;
      });
      if (anyChanged) {
        this.saveClients(updated);
        this.lastVerifiedAgentAssignRaw = localStorage.getItem(STORAGE_KEY);
      } else {
        this.lastVerifiedAgentAssignRaw = raw;
      }
      return { clients: this.getClients(), changedClients };
    } catch {
      return { clients: this.getClients(), changedClients: [] };
    }
  }

  public addClient(
    clientData: Omit<Client, 'id' | 'createdAt' | 'updatedAt' | 'syncStatus' | 'logs'>,
    author: string = 'adminc'
  ): Client {
    if (guardOfflineMutation("Yangi mijoz qo'shish")) {
      const nowStr = new Date().toISOString();
      return { ...clientData, id: '', createdAt: nowStr, updatedAt: nowStr, syncStatus: 'pending', logs: [] };
    }
    const clients = [...this.getClients()];
    const clientId = 'cli_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const nowStr = new Date().toISOString();

    const initialLog: ClientAuditLog = {
      id: 'log_' + Date.now() + '_init',
      clientId,
      author,
      timestamp: nowStr,
      type: 'created',
      title: "Mijoz ro'yxatga qo'shildi",
      details: `${author} tomonidan yangi mijoz kiritildi. Qarz: ${clientData.currentDebt || 0} USD, Avans: ${clientData.currentAdvance || 0} USD`,
    };

    const resolvedAssigned =
      normalizeAssignableAgent(clientData.assignedAgent) ||
      getDefaultAssignedAgentForClient(clientData);
    const newClient: Client = {
      ...clientData,
      initialDebt: clientData.initialDebt !== undefined ? clientData.initialDebt : (clientData.currentDebt || 0),
      id: clientId,
      createdAt: nowStr,
      updatedAt: nowStr,
      createdBy: author,
      assignedAgent: resolvedAssigned,
      agentAssignmentHistory:
        Array.isArray(clientData.agentAssignmentHistory) && clientData.agentAssignmentHistory.length > 0
          ? clientData.agentAssignmentHistory
          : [
              {
                agent: resolvedAssigned,
                assignedAt: nowStr,
                changedBy: author,
              },
            ],
      syncStatus: navigator.onLine ? 'synced' : 'pending',
      logs: [initialLog],
    };

    clients.unshift(newClient);
    this.saveClients(clients);
    this.addToSyncQueue({ action: 'create', client: newClient });
    return newClient;
  }

  public addClientsBulk(
    clientsData: Array<Omit<Client, 'id' | 'createdAt' | 'updatedAt' | 'syncStatus' | 'logs'>>,
    author: string = 'adminc'
  ): Client[] {
    if (guardOfflineMutation('Mijozlarni import qilish')) return [];
    const existingClients = this.getClients();
    const nowStr = new Date().toISOString();
    const createdClients: Client[] = [];

    clientsData.forEach((clientData, idx) => {
      const clientId =
        'cli_' + Date.now() + '_' + idx + '_' + Math.random().toString(36).substring(2, 6);
      const initialLog: ClientAuditLog = {
        id: 'log_' + Date.now() + '_' + idx + '_init',
        clientId,
        author,
        timestamp: nowStr,
        type: 'created',
        title: "Mijoz Excel (.xlsx) orqali ro'yxatga qo'shildi",
        details: `${author} tomonidan Excel fayldan yuklandi. Qarz: ${clientData.currentDebt || 0} USD, Avans: ${clientData.currentAdvance || 0} USD`,
      };

      const resolvedAssigned =
        normalizeAssignableAgent(clientData.assignedAgent) ||
        getDefaultAssignedAgentForClient(clientData);
      const newClient: Client = {
        ...clientData,
        initialDebt: clientData.initialDebt !== undefined ? clientData.initialDebt : (clientData.currentDebt || 0),
        id: clientId,
        createdAt: nowStr,
        updatedAt: nowStr,
        createdBy: author,
        assignedAgent: resolvedAssigned,
        agentAssignmentHistory: [
          {
            agent: resolvedAssigned,
            assignedAt: nowStr,
            changedBy: author,
          },
        ],
        syncStatus: navigator.onLine ? 'synced' : 'pending',
        logs: [initialLog],
      };

      createdClients.push(newClient);
    });

    // Batch write to syncQueue once (O(N) instead of O(N^2))
    if (typeof window !== 'undefined' && createdClients.length > 0) {
      try {
        const queue = this.getSyncQueue();
        for (let i = 0; i < createdClients.length; i++) {
          queue.push({
            action: 'create',
            client: createdClients[i],
            timestamp: nowStr,
          });
        }
        // Keep queue bounded so localStorage never overflows
        const boundedQueue = queue.length > 2000 ? queue.slice(queue.length - 2000) : queue;
        localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(boundedQueue));
      } catch {
        // ignore quota issues on sync queue
      }
    }

    const updatedAll = [...createdClients, ...existingClients];
    this.saveClients(updatedAll);
    return createdClients;
  }

  public updateClient(id: string, updates: Partial<Omit<Client, 'id'>>): Client | null {
    if (guardOfflineMutation('Mijozni tahrirlash')) return null;
    const clients = [...this.getClients()];
    const index = clients.findIndex((c) => c.id === id);
    if (index === -1) return null;

    const existing = clients[index];
    const newCreatedAt = updates.createdAt || existing.createdAt;
    const prevInitDebt =
      typeof existing.initialDebt === 'number' && !isNaN(existing.initialDebt)
        ? Math.round(existing.initialDebt * 100) / 100
        : getInitialDebtForClient(existing);

    let updatedCurrentDebt =
      updates.currentDebt !== undefined ? updates.currentDebt : existing.currentDebt;
    let updatedCurrentAdvance =
      updates.currentAdvance !== undefined ? updates.currentAdvance : existing.currentAdvance;

    let updatedLogs = updates.logs ? [...updates.logs] : (existing.logs ? [...existing.logs] : []);
    if (updates.initialDebt !== undefined || updates.createdAt) {
      // Find the real client creation log strictly (never match later debt-addition logs)
      let initLogIndex = updatedLogs.findIndex((l) => l && l.type === 'created');
      if (initLogIndex === -1) {
        initLogIndex = updatedLogs.findIndex(
          (l) =>
            l &&
            l.title &&
            (l.title === "Mijoz ro'yxatga qo'shildi" ||
              l.title === "Mijoz qo'shildi" ||
              l.title.includes('Excel (.xlsx) orqali'))
        );
      }

      const effInitDebt =
        updates.initialDebt !== undefined
          ? Math.round(Math.max(0, Number(updates.initialDebt) || 0) * 100) / 100
          : prevInitDebt;

      if (initLogIndex !== -1) {
        const oldLog = updatedLogs[initLogIndex];
        const hasQarzLabel = Boolean(oldLog.details && /Qarz:\s*[\d\s.,]+/i.test(oldLog.details));
        let newDetails = hasQarzLabel
          ? oldLog.details.replace(/Qarz:\s*[\d\s.,]+(\s*USD)?/i, `Qarz: ${effInitDebt} USD`)
          : `${oldLog.details || ''}. Qarz: ${effInitDebt} USD`.trim();
        if (effInitDebt > 0 && /Avans:\s*[\d\s.,]+/i.test(newDetails)) {
          newDetails = newDetails.replace(/Avans:\s*[\d\s.,]+(\s*USD)?/i, 'Avans: 0 USD');
        }
        updatedLogs[initLogIndex] = {
          ...oldLog,
          timestamp: newCreatedAt,
          details: newDetails,
        };
      } else {
        updatedLogs.push({
          id: 'log_' + Date.now() + '_init',
          clientId: id,
          author: existing.createdBy || 'adminc',
          timestamp: newCreatedAt,
          type: 'created',
          title: "Mijoz ro'yxatga qo'shildi",
          details: `Tizimga qo'shildi. Qarz: ${effInitDebt} USD, Avans: 0 USD`,
        });
      }

      // Whenever initialDebt is changed (and admin did not explicitly set manualBalanceOverride),
      // always compute currentDebt/currentAdvance directly from (effInitDebt - initAdvance) + subsequentLogsNetDelta.
      if (
        updates.initialDebt !== undefined &&
        updates.manualBalanceOverride !== true &&
        Math.abs(effInitDebt - prevInitDebt) > 0.001
      ) {
        if (hasClientCreationLog({ ...existing, logs: updatedLogs })) {
          const expected = computeExpectedBalanceFromInitial(
            { ...existing, logs: updatedLogs },
            effInitDebt
          );
          updatedCurrentDebt = expected.currentDebt;
          updatedCurrentAdvance = expected.currentAdvance;
        } else if (updates.currentDebt === undefined && updates.currentAdvance === undefined) {
          const delta = Math.round((effInitDebt - prevInitDebt) * 100) / 100;
          const oldNet = (existing.currentDebt || 0) - (existing.currentAdvance || 0);
          const newNet = Math.round((oldNet + delta) * 100) / 100;
          updatedCurrentDebt = newNet >= 0 ? newNet : 0;
          updatedCurrentAdvance = newNet < 0 ? Math.round(Math.abs(newNet) * 100) / 100 : 0;
        }
      }

      if (updates.initialDebt !== undefined && Math.abs(effInitDebt - prevInitDebt) > 0.001) {
        updatedLogs.unshift({
          id: 'log_' + Date.now() + '_init_edit',
          clientId: id,
          author: updates.createdBy || existing.createdBy || 'adminc',
          timestamp: new Date().toISOString(),
          type: 'updated',
          title: "Dastlabki qarz tahrirlandi",
          details: `Dastlabki (boshlang'ich) qarz ${prevInitDebt} USD dan ${effInitDebt} USD ga o'zgartirildi. Joriy qarz: ${updatedCurrentDebt} USD, Joriy avans: ${updatedCurrentAdvance} USD.`,
        });
      }
    }

    const nowUpdateIso = new Date().toISOString();
    const prevAssignedAgent = getClientAssignedAgent(existing);
    const requestedAssignedAgent =
      updates.assignedAgent !== undefined
        ? normalizeAssignableAgent(updates.assignedAgent) || prevAssignedAgent
        : prevAssignedAgent;

    let nextAssignmentHistory =
      Array.isArray(existing.agentAssignmentHistory) && existing.agentAssignmentHistory.length > 0
        ? existing.agentAssignmentHistory.map((h) => ({ ...h }))
        : [
            {
              agent: prevAssignedAgent,
              assignedAt: existing.createdAt || '2020-01-01T00:00:00.000Z',
              changedBy: existing.createdBy || 'adminc',
            },
          ];

    if (updates.assignedAgent !== undefined && requestedAssignedAgent !== prevAssignedAgent) {
      // Close the previous open assignment entry at the exact moment of change
      for (let i = nextAssignmentHistory.length - 1; i >= 0; i--) {
        if (!nextAssignmentHistory[i].unassignedAt) {
          nextAssignmentHistory[i].unassignedAt = nowUpdateIso;
          break;
        }
      }
      nextAssignmentHistory.push({
        agent: requestedAssignedAgent,
        assignedAt: nowUpdateIso,
        changedBy: (updates as any).updatedBy || 'adminc',
      });
      updatedLogs.unshift({
        id: 'log_' + Date.now() + '_agent_change',
        clientId: id,
        author: (updates as any).updatedBy || 'adminc',
        timestamp: nowUpdateIso,
        type: 'updated',
        title: "Biriktirilgan agent o'zgartirildi",
        details: `Biriktirilgan agent ${getAgentDisplayName(prevAssignedAgent)} (@${prevAssignedAgent}) dan ${getAgentDisplayName(requestedAssignedAgent)} (@${requestedAssignedAgent}) ga o'zgartirildi. Oldingi davrdagi amallar va filtrlar eski agent hisobida saqlanadi.`,
      });
    }

    const updated: Client = {
      ...existing,
      ...updates,
      assignedAgent: requestedAssignedAgent,
      agentAssignmentHistory: nextAssignmentHistory,
      initialDebt:
        updates.initialDebt !== undefined
          ? Math.round(Math.max(0, Number(updates.initialDebt) || 0) * 100) / 100
          : existing.initialDebt,
      currentDebt: updatedCurrentDebt,
      currentAdvance: updatedCurrentAdvance,
      manualBalanceOverride:
        updates.manualBalanceOverride !== undefined
          ? updates.manualBalanceOverride
          : updates.initialDebt !== undefined &&
              Math.abs(
                Math.round(Math.max(0, Number(updates.initialDebt) || 0) * 100) / 100 - prevInitDebt
              ) > 0.001
            ? false
            : existing.manualBalanceOverride,
      createdAt: newCreatedAt,
      logs: updatedLogs,
      updatedAt: nowUpdateIso,
      syncStatus: navigator.onLine ? 'synced' : 'pending',
    };

    clients[index] = updated;
    this.saveClients(clients);
    this.addToSyncQueue({ action: 'update', client: updated });
    return updated;
  }

  /**
   * Auto-reconciles any client whose currentDebt/currentAdvance drifted from
   * (initialDebt - initialAdvance) + subsequentLogsNetDelta (for example, clients whose
   * initialDebt was edited before automatic recalculation was introduced).
   * Returns the array of clients that were updated so the caller can sync them to server/cloud.
   */
  public reconcileClientsWithInitialDebt(): Client[] {
    if (isOfflineNow()) return [];
    const clients = [...this.getClients()];
    if (clients.length === 0) return [];

    const plans = this.getDailyPlans();
    const recPlanClients = new Set<string>();
    for (const p of plans) {
      if (p && typeof p.id === 'string' && p.id.startsWith('plan_rec_') && p.clientId) {
        recPlanClients.add(p.clientId);
      }
    }

    const toEpochDay = (iso?: string): number | null => {
      const ymd = String(iso || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
      const ms = Date.parse(`${ymd}T00:00:00Z`);
      return Number.isFinite(ms) ? ms / 86400000 : null;
    };

    for (let i = 0; i < clients.length; i++) {
      const c = clients[i];
      if (!c || c.manualBalanceOverride) continue;
      if (typeof c.initialDebt !== 'number' || isNaN(c.initialDebt)) continue;
      if (!hasClientCreationLog(c)) continue;

      const hasPlanRec =
        recPlanClients.has(c.id) ||
        (c.logs || []).some((l) => l && String((l as any).planId || '').startsWith('plan_rec_'));

      // Check for duplicate or near-date (±2 day) conflicting _prod/_fin logs
      const recentLogs: Array<{ kind: 'PROD' | 'FIN'; day: number; planId: string; amt: number }> = [];
      let hasConflictingDuplicateLogs = false;
      for (const l of c.logs || []) {
        if (!l) continue;
        const lid = String(l.id || '');
        const isProd = l.type === 'product_added' && (lid.endsWith('_prod') || l.purpose === 'product');
        const isFin =
          l.type === 'payment' &&
          (lid.endsWith('_fin') || l.purpose === 'payment') &&
          !lid.endsWith('_prod_overpay');
        if (!isProd && !isFin) continue;
        const day = toEpochDay(l.timestamp);
        if (day === null) continue;
        const kind = isProd ? 'PROD' : 'FIN';
        const planId = String((l as any).planId || 'NONE');
        const amt = Math.round((Number(l.amountChanged) || 0) * 100) / 100;
        if (
          recentLogs.some(
            (prev) =>
              prev.kind === kind &&
              Math.abs(prev.day - day) <= 2 &&
              (prev.planId !== planId || Math.abs(prev.amt - amt) < 0.05) &&
              (prev.planId.startsWith('plan_rec_') || planId.startsWith('plan_rec_'))
          )
        ) {
          hasConflictingDuplicateLogs = true;
          break;
        }
        recentLogs.push({ kind, day, planId, amt });
      }

      const expected = computeExpectedBalanceFromInitial(c, c.initialDebt);
      const actualNet = Math.round(((Number(c.currentDebt) || 0) - (Number(c.currentAdvance) || 0)) * 100) / 100;

      if (Math.abs(actualNet - expected.expectedNet) > 0.05) {
        console.warn(
          `[reconcile][audit-only] Drift detected for ${c.name} (${c.id}): stored=${actualNet}, expected=${expected.expectedNet}, hasPlanRec=${hasPlanRec}, hasConflictingDuplicateLogs=${hasConflictingDuplicateLogs}. Silent auto-overwrite disabled.`
        );
      }
    }

    // Never silently mutate client balances on startup — report drifts via warning logs only.
    return [];
  }

  public addClientAuditLog(clientId: string, logItem: Omit<ClientAuditLog, 'id' | 'clientId' | 'timestamp'>): void {
    if (isOfflineNow()) return;
    const clients = this.getClients();
    const client = clients.find((c) => c.id === clientId);
    if (!client) return;

    const newLog: ClientAuditLog = {
      ...logItem,
      id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      clientId,
      timestamp: new Date().toISOString(),
    };

    const currentLogs = client.logs || [];
    currentLogs.unshift(newLog);

    this.updateClient(clientId, {
      logs: currentLogs,
      updatedAt: new Date().toISOString(),
    });
  }

  public deleteClient(id: string): boolean {
    if (guardOfflineMutation("Mijozni o'chirish")) return false;
    // 1. Mark client ID as permanently deleted
    markClientAsDeleted(id);
    const deletedIds = getDeletedClientIds();

    // 2. Purge from raw clients storage directly (do not rely on pre-filtered getClients)
    if (typeof window !== 'undefined') {
      try {
        const rawClients = localStorage.getItem(STORAGE_KEY);
        const parsedClients: Client[] = rawClients ? JSON.parse(rawClients) : INITIAL_CLIENTS;
        const remainingClients = parsedClients.filter(
          (c) => c.id !== id && !deletedIds.has(c.id)
        );
        localStorage.setItem(STORAGE_KEY, JSON.stringify(remainingClients));
      } catch (e) {
        console.error('Failed to purge client from localStorage:', e);
      }

      // 3. Cascade delete all daily plans (active, completed, or closed) for this client
      try {
        const rawPlans = localStorage.getItem(DAILY_PLANS_KEY);
        if (rawPlans) {
          const parsedPlans: DailyPlanItem[] = JSON.parse(rawPlans);
          const remainingPlans = parsedPlans.filter(
            (p) => p.clientId !== id && !deletedIds.has(p.clientId)
          );
          localStorage.setItem(DAILY_PLANS_KEY, JSON.stringify(remainingPlans));
        }
      } catch (e) {
        console.warn('Failed to cascade delete daily plans for client', id, e);
      }

      // 4. Cascade clean monthly plans initialClientDebts snapshot
      try {
        const rawMonthly = localStorage.getItem(MONTHLY_PLANS_KEY);
        if (rawMonthly) {
          const parsedMonthly: MonthlyPlan[] = JSON.parse(rawMonthly);
          let monthlyChanged = false;
          const updatedMonthly = parsedMonthly.map((mp) => {
            if (mp.initialClientDebts && id in mp.initialClientDebts) {
              monthlyChanged = true;
              const copyDebts = { ...mp.initialClientDebts };
              delete copyDebts[id];
              const newInitialTotal = Object.values(copyDebts).reduce(
                (acc, v) => acc + (Number(v) || 0),
                0
              );
              return {
                ...mp,
                initialClientDebts: copyDebts,
                initialTotalDebt: newInitialTotal,
              };
            }
            return mp;
          });
          if (monthlyChanged) {
            localStorage.setItem(MONTHLY_PLANS_KEY, JSON.stringify(updatedMonthly));
          }
        }
      } catch (e) {
        console.warn('Failed to clean monthly plans for deleted client', id, e);
      }

      // 5. Remove any pending create/update items for this client from syncQueue and record delete
      try {
        const queue = this.getSyncQueue().filter(
          (q) => q.clientId !== id && q.client?.id !== id
        );
        queue.push({
          action: 'delete',
          clientId: id,
          timestamp: new Date().toISOString(),
        });
        localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
      } catch {
        // ignore
      }
      // Invalidate in-memory caches after deletion
      this.clientsCache = null;
      this.clientsMapCache = null;
      this.plansCache = null;
      this.monthlyPlansCache = null;
    }

    this.notify();
    return true;
  }

  // Quick payment / debt update with audit log
  public updateDebtOrAdvance(
    id: string,
    newDebt: number,
    newAdvance: number,
    noteAddition?: string,
    author: string = 'adminc',
    conversionMeta?: {
      amountUzs?: number;
      exchangeRate?: number;
      purpose?: 'payment' | 'product';
      paymentMethodLabel?: string;
      usdAmount?: number;
    }
  ): Client | null {
    if (guardOfflineMutation("Qarz / avansni o'zgartirish")) return null;
    const client = this.getClients().find((c) => c.id === id);
    if (!client) return null;

    const net = Math.round(((Number(newDebt) || 0) - (Number(newAdvance) || 0)) * 100) / 100;
    const safeDebt = net >= 0 ? net : 0;
    const safeAdvance = net < 0 ? Math.abs(net) : 0;

    let updatedNotes = client.notes || '';
    if (noteAddition) {
      const timeStr = new Date().toLocaleDateString('uz-UZ');
      updatedNotes = updatedNotes ? `${updatedNotes} | [${timeStr}]: ${noteAddition}` : `[${timeStr}]: ${noteAddition}`;
    }

    const currentLogs = [...(client.logs || [])];
    const defaultChanged = Math.abs(
      (client.currentDebt || 0) - safeDebt + (safeAdvance - (client.currentAdvance || 0))
    );
    currentLogs.unshift({
      id: 'log_' + Date.now() + '_pay',
      clientId: id,
      author,
      timestamp: new Date().toISOString(),
      type: 'payment',
      title: "Hisob-kitob yangilandi",
      details: `${author} tomonidan o'zgartirildi: ${noteAddition || ''}. Yangi qarz: ${safeDebt} USD, Yangi avans: ${safeAdvance} USD.`,
      amountChanged:
        conversionMeta?.usdAmount && conversionMeta.usdAmount > 0
          ? conversionMeta.usdAmount
          : defaultChanged || Math.abs((client.currentDebt || 0) - safeDebt),
      amountUzs: conversionMeta?.amountUzs,
      exchangeRate: conversionMeta?.exchangeRate,
      purpose: conversionMeta?.purpose || 'payment',
      paymentMethodLabel: conversionMeta?.paymentMethodLabel,
    });

    return this.updateClient(id, {
      currentDebt: safeDebt,
      currentAdvance: safeAdvance,
      notes: updatedNotes,
      logs: currentLogs,
    });
  }

  // =========================================================================
  // DAILY PLANS (Kunlik rejalar — 24 soatlik amal qilish muddati)
  // =========================================================================

  // Bir mijoz rejada faqat bir marta bo'lishini ta'minlash (dublikatlarni tozalash)
  public deduplicatePlansByClient(plans: DailyPlanItem[]): {
    uniquePlans: DailyPlanItem[];
    duplicateIds: string[];
  } {
    const byClient = new Map<string, DailyPlanItem>();
    const duplicateIds: string[] = [];

    const getPlanCloseWallMs = (p: DailyPlanItem): number => {
      const wallStr = (p as any).closedUpdatedAt;
      const wallMs = wallStr ? new Date(wallStr).getTime() : 0;
      const closedMs = p.closedAt ? new Date(p.closedAt).getTime() : 0;
      return Math.max(isNaN(wallMs) ? 0 : wallMs, isNaN(closedMs) ? 0 : closedMs);
    };

    const getPlanEventTime = (p: DailyPlanItem): number => {
      const times = [
        p.reopenedAt ? new Date(p.reopenedAt).getTime() : 0,
        getPlanCloseWallMs(p),
        p.completedAt ? new Date(p.completedAt).getTime() : 0,
        p.lastExecutedAt ? new Date(p.lastExecutedAt).getTime() : 0,
        p.createdAt ? new Date(p.createdAt).getTime() : 0,
      ].filter((t) => !isNaN(t) && t > 0);
      return times.length > 0 ? Math.max(...times) : 0;
    };

    const scorePlan = (p: DailyPlanItem): number => {
      let score = 0;
      if (p.status === 'bajarildi' || p.actionDone) score += 500;
      score += (p.actionsCount || (p.actionsHistory ? p.actionsHistory.length : 0)) * 50;
      return score;
    };

    for (const plan of plans) {
      if (!plan || !plan.clientId) continue;
      const planDateKey = getPlanDateKey(plan);
      const key = `${plan.clientId}_${planDateKey}`;
      const existing = byClient.get(key);
      if (!existing) {
        byClient.set(key, plan);
      } else {
        const existingClosed = Boolean(existing.isClosed || existing.status === 'yopildi');
        const planClosed = Boolean(plan.isClosed || plan.status === 'yopildi');

        const existingReopened = Boolean(existing.reopenedAt && !existingClosed);
        const planReopened = Boolean(plan.reopenedAt && !planClosed);

        let pickCurrent = false;
        if (planReopened && !existingReopened) {
          const planReopenMs = new Date(plan.reopenedAt!).getTime();
          const existingClosedMs = existingClosed ? getPlanCloseWallMs(existing) : 0;
          pickCurrent = planReopenMs > existingClosedMs;
        } else if (existingReopened && !planReopened) {
          const existingReopenMs = new Date(existing.reopenedAt!).getTime();
          const planClosedMs = planClosed ? getPlanCloseWallMs(plan) : 0;
          pickCurrent = planClosedMs >= existingReopenMs;
        } else if (planClosed && !existingClosed) {
          pickCurrent = true;
        } else if (existingClosed && !planClosed) {
          pickCurrent = false;
        } else {
          const existingTime = getPlanEventTime(existing);
          const currentTime = getPlanEventTime(plan);
          if (currentTime > existingTime) {
            pickCurrent = true;
          } else if (currentTime < existingTime) {
            pickCurrent = false;
          } else {
            const existingScore = scorePlan(existing);
            const currentScore = scorePlan(plan);
            pickCurrent = currentScore >= existingScore;
          }
        }

        const winnerBase = pickCurrent ? plan : existing;
        const loserBase = pickCurrent ? existing : plan;
        if (loserBase.id !== winnerBase.id) {
          duplicateIds.push(loserBase.id);
        }

        const winnerWasEdited = Boolean(winnerBase.lastExecutedAt);
        const authoritativeActionsHistory =
          winnerWasEdited ||
          (winnerBase.actionsHistory && winnerBase.actionsHistory.length > 0)
            ? winnerBase.actionsHistory || []
            : loserBase.actionsHistory || [];
        const latestAction = authoritativeActionsHistory[0];

        const mergedDeliveryPayment =
          winnerBase.deliveryPayment ||
          (!winnerBase.lastExecutedAt ||
          (winnerBase.productsDelivered && winnerBase.productsDelivered.length > 0)
            ? loserBase.deliveryPayment
            : undefined);
        const mergedFinancialAction =
          winnerBase.financialAction ||
          (!winnerBase.lastExecutedAt ? loserBase.financialAction : undefined);

        const mergedChangeMap = new Map<string, DailyPlanChangeRecord>();
        [...(winnerBase.changeHistory || []), ...(loserBase.changeHistory || [])].forEach((ch) => {
          if (ch && ch.id && !mergedChangeMap.has(ch.id)) {
            mergedChangeMap.set(ch.id, ch);
          }
        });
        const mergedChangeHistory = Array.from(mergedChangeMap.values()).sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );

        const mergedReopenMap = new Map<string, { reopenedAt: string; reopenedBy: string; reopenReason: string }>();
        [...(winnerBase.reopenHistory || []), ...(loserBase.reopenHistory || [])].forEach((rh) => {
          if (rh && rh.reopenedAt) {
            mergedReopenMap.set(`${rh.reopenedAt}_${rh.reopenedBy}`, rh);
          }
        });
        const mergedReopenHistory = Array.from(mergedReopenMap.values()).sort(
          (a, b) => new Date(b.reopenedAt).getTime() - new Date(a.reopenedAt).getTime()
        );

        byClient.set(key, {
          ...winnerBase,
          createdBy: winnerBase.createdBy || loserBase.createdBy || winnerBase.agentUsername || loserBase.agentUsername,
          createdIp: winnerBase.createdIp || loserBase.createdIp,
          createdMac: winnerBase.createdMac || loserBase.createdMac,
          createdDeviceInfo: winnerBase.createdDeviceInfo || loserBase.createdDeviceInfo,
          plannedAction: winnerBase.plannedAction || loserBase.plannedAction,
          plannedAmount: winnerBase.plannedAmount ?? loserBase.plannedAmount,
          planNote: winnerBase.planNote || loserBase.planNote,
          productsDelivered: winnerBase.productsDelivered,
          deliveryPayment: mergedDeliveryPayment,
          financialAction: mergedFinancialAction,
          productsReturned: winnerBase.productsReturned || loserBase.productsReturned,
          lastExecutedBy: winnerBase.lastExecutedBy || loserBase.lastExecutedBy || latestAction?.author,
          lastExecutedAt: winnerBase.lastExecutedAt || loserBase.lastExecutedAt || latestAction?.timestamp,
          actionsHistory: authoritativeActionsHistory,
          actionsCount: authoritativeActionsHistory.length,
          changeHistory: mergedChangeHistory.length > 0 ? mergedChangeHistory : undefined,
          reopenHistory: mergedReopenHistory.length > 0 ? mergedReopenHistory : undefined,
        });
      }
    }

    const dedupedByDate = Array.from(byClient.values());

    // Ochiq va qayta ochilgan rejalar har doim ro'yxatning boshida turadi, yopilganlar esa o'z holatida saqlanadi
    const uniquePlans = dedupedByDate.sort((a, b) => {
      const aOpen = !a.isClosed && a.status !== 'yopildi';
      const bOpen = !b.isClosed && b.status !== 'yopildi';
      if (aOpen && !bOpen) return -1;
      if (!aOpen && bOpen) return 1;
      const aTime = getPlanEventTime(a);
      const bTime = getPlanEventTime(b);
      return bTime - aTime;
    });

    return { uniquePlans, duplicateIds };
  }

  private recoverClosedPlansFromClientLogs(plans: DailyPlanItem[]): {
    mergedPlans: DailyPlanItem[];
    recoveredAny: boolean;
  } {
    const clients = this.getClients();
    const deletedPlanIds = getDeletedPlanIds();
    // Remove any synthetic plan_rec_ items that were created unintended on 2026-11-05 without operations or user edits
    const hasDeliveredProds = (p: DailyPlanItem) =>
      Boolean(
        (p.productsDelivered && p.productsDelivered.length > 0) ||
          (p.actionsHistory &&
            p.actionsHistory.some((a) => a.productsDelivered && a.productsDelivered.length > 0))
      );
    const hasFinOps = (p: DailyPlanItem) =>
      Boolean(
        (p.financialAction && p.financialAction.amount > 0) ||
          (p.actionsHistory &&
            p.actionsHistory.some((a) => a.financialAction && a.financialAction.amount > 0))
      );
    const resultPlans = plans.filter((p) => {
      if (!p || !p.id) return false;
      if (
        p.id.startsWith('plan_rec_') &&
        p.id.endsWith('_2026-11-05') &&
        !hasDeliveredProds(p) &&
        !hasFinOps(p) &&
        !p.reopenedAt &&
        !(p.reopenHistory && p.reopenHistory.length > 0)
      ) {
        return false;
      }
      return true;
    });
    let recoveredAny = resultPlans.length !== plans.length;

    const getLogWallMs = (l: ClientAuditLog): number => {
      if (l.id) {
        const m = l.id.match(/^log_(\d+)/);
        if (m && m[1]) {
          const parsed = Number(m[1]);
          if (!isNaN(parsed) && parsed > 0) return parsed;
        }
      }
      const t = l.timestamp ? new Date(l.timestamp).getTime() : 0;
      return isNaN(t) ? 0 : t;
    };

    const buildRecoveredDeliveryPayment = (
      prodLog: ClientAuditLog | undefined,
      prods: ProductItem[]
    ): DeliveryPaymentInfo | undefined => {
      if (!prodLog || prods.length === 0) return undefined;
      const mLabel = prodLog.paymentMethodLabel || '';
      const mLower = mLabel.toLowerCase();
      const hasUzs = Boolean(prodLog.amountUzs && prodLog.amountUzs > 0);
      const isPaidMethod =
        hasUzs ||
        (Boolean(mLabel) &&
          !mLower.includes('qarz') &&
          !mLower.includes('nasiya') &&
          !mLower.includes('chegirma'));
      if (!isPaidMethod) return undefined;

      const totalVal =
        Math.round(
          prods.reduce(
            (s, p) =>
              s +
              (p.totalPrice !== undefined
                ? p.totalPrice
                : (p.quantity || 0) * (p.unitPrice || 0)),
            0
          ) * 100
        ) / 100;

      let paidUsd = 0;
      const labelUsdMatch = mLabel.match(/([\d\s.,]+)\s*USD/i);
      if (labelUsdMatch && labelUsdMatch[1]) {
        const parsed = parseFloat(labelUsdMatch[1].replace(/[\s,]/g, ''));
        if (!isNaN(parsed) && parsed > 0) paidUsd = Math.round(parsed * 100) / 100;
      }
      if (paidUsd <= 0) {
        const detUsdMatch = (prodLog.details || '').match(
          /To'lov\s+(?:shakli|turi):[^(]*\((?:To'landi:\s*)?([\d\s.,]+)\s*USD/i
        );
        if (detUsdMatch && detUsdMatch[1]) {
          const parsed = parseFloat(detUsdMatch[1].replace(/[\s,]/g, ''));
          if (!isNaN(parsed) && parsed > 0) paidUsd = Math.round(parsed * 100) / 100;
        }
      }
      if (paidUsd <= 0 && hasUzs && prodLog.exchangeRate && prodLog.exchangeRate > 0) {
        paidUsd = Math.round(((prodLog.amountUzs || 0) / prodLog.exchangeRate) * 100) / 100;
      }
      if (paidUsd <= 0) {
        const debtVal = Math.max(0, prodLog.amountChanged || 0);
        if (totalVal > debtVal) {
          paidUsd = Math.round((totalVal - debtVal) * 100) / 100;
        }
      }
      if (paidUsd <= 0) return undefined;

      const pType: DeliveryPaymentInfo['paymentType'] = mLower.includes('karta')
        ? 'karta'
        : mLower.includes('bank')
        ? 'bank'
        : mLower.includes('qr')
        ? 'qr'
        : 'naqd';
      const debtAmt = Math.max(0, Math.round((totalVal - paidUsd) * 100) / 100);
      return {
        paymentType: pType,
        paymentLabel: mLabel || 'Naqd pul',
        currency: hasUzs ? 'UZS' : 'USD',
        paidAmount: paidUsd,
        totalAmount: totalVal,
        debtAmount: debtAmt,
        paidAmountUzs: hasUzs ? Math.round(prodLog.amountUzs || 0) : undefined,
        exchangeRate: hasUzs ? prodLog.exchangeRate : undefined,
        isPartialCredit: debtAmt > 0,
      };
    };

    const existingIdxByClientDate = new Map<string, number>();
    const canonicalEpochDaysByClient = new Map<string, number[]>();
    const toYmdDay = (ymd?: string): number | null => {
      const s = String(ymd || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
      const ms = Date.parse(`${s}T00:00:00Z`);
      return Number.isFinite(ms) ? ms / 86400000 : null;
    };
    const registerCanonicalDay = (clientId: string, ymd?: string) => {
      const day = toYmdDay(ymd);
      if (day === null || !clientId) return;
      const arr = canonicalEpochDaysByClient.get(clientId);
      if (arr) arr.push(day);
      else canonicalEpochDaysByClient.set(clientId, [day]);
    };
    for (let i = 0; i < resultPlans.length; i++) {
      const p = resultPlans[i];
      const isCanonical = !(typeof p.id === 'string' && p.id.startsWith('plan_rec_'));
      const pk = getPlanDateKey(p);
      if (pk) {
        const k1 = `${p.clientId}_${pk}`;
        const prevIdx = existingIdxByClientDate.get(k1);
        if (
          prevIdx === undefined ||
          (isCanonical && String(resultPlans[prevIdx]?.id || '').startsWith('plan_rec_'))
        ) {
          existingIdxByClientDate.set(k1, i);
        }
        if (isCanonical) registerCanonicalDay(p.clientId, pk);
      }
      const ck = getClosedDateKey(p);
      if (ck && ck !== pk) {
        const k2 = `${p.clientId}_${ck}`;
        const prevIdx = existingIdxByClientDate.get(k2);
        if (
          prevIdx === undefined ||
          (isCanonical && String(resultPlans[prevIdx]?.id || '').startsWith('plan_rec_'))
        ) {
          existingIdxByClientDate.set(k2, i);
        }
        if (isCanonical) registerCanonicalDay(p.clientId, ck);
      }
      if (isCanonical && p.createdAt) {
        registerCanonicalDay(p.clientId, p.createdAt);
      }
    }
    const hasCanonicalPlanWithinDays = (clientId: string, dateKey: string, maxDays: number): boolean => {
      const targetDay = toYmdDay(dateKey);
      if (targetDay === null) return false;
      const days = canonicalEpochDaysByClient.get(clientId);
      if (!days || days.length === 0) return false;
      return days.some((d) => Math.abs(d - targetDay) <= maxDays);
    };

    for (const client of clients) {
      if (!client || !client.id || !Array.isArray(client.logs) || client.logs.length === 0) {
        continue;
      }

      // Single-pass scan over client.logs to collect closeLogs, reopen/remove timestamps, and same-date product/payment logs
      const closeLogsByDate = new Map<string, { log: ClientAuditLog; wallMs: number }>();
      let latestReopenOrRemoveMs = -Infinity;
      let hasProdEditLog = false;
      let hasFinEditLog = false;
      const explicitProdLogByDate = new Map<string, ClientAuditLog>();
      const sameDatePaymentLogByDate = new Map<string, ClientAuditLog>();

      for (const l of client.logs) {
        if (!l) continue;
        const lid = l.id || '';
        if (lid.endsWith('_prod_edit')) hasProdEditLog = true;
        if (lid.endsWith('_fin_edit')) hasFinEditLog = true;

        if (
          lid.endsWith('_reopen') ||
          l.title === 'Reja qayta ochildi' ||
          lid.includes('_plan_rem_') ||
          l.title === 'Rejadan olib tashlandi'
        ) {
          const rMs = getLogWallMs(l);
          if (rMs > latestReopenOrRemoveMs) latestReopenOrRemoveMs = rMs;
        }

        const isCloseLog =
          lid.endsWith('_close') ||
          l.title === 'Reja bajarilmasdan yopildi' ||
          l.title === 'Reja yakunlandi va yopildi';
        if (isCloseLog) {
          const dateKey = l.timestamp ? parseIsoToLocalYmdCached(l.timestamp) : '';
          if (dateKey) {
            const wallMs = getLogWallMs(l);
            const prev = closeLogsByDate.get(dateKey);
            if (!prev || wallMs > prev.wallMs) {
              closeLogsByDate.set(dateKey, { log: l, wallMs });
            }
          }
        }

        if (l.type === 'product_added' && (lid.endsWith('_prod') || l.title === 'Yangi mahsulotlar topshirildi')) {
          const pDateKey = l.timestamp ? parseIsoToLocalYmdCached(l.timestamp) : '';
          if (pDateKey && !explicitProdLogByDate.has(pDateKey)) {
            explicitProdLogByDate.set(pDateKey, l);
          }
        } else if (l.type === 'payment' && (l.amountChanged || 0) > 0) {
          const payDateKey = l.timestamp ? parseIsoToLocalYmdCached(l.timestamp) : '';
          if (payDateKey && !sameDatePaymentLogByDate.has(payDateKey)) {
            sameDatePaymentLogByDate.set(payDateKey, l);
          }
        }
      }

      if (closeLogsByDate.size === 0) continue;

      const sameDateProductsByDate = new Map<string, ProductItem[]>();
      if (Array.isArray(client.products) && client.products.length > 0) {
        for (const prod of client.products) {
          const prodDate = (prod as any).date || (prod as any).deliveredAt;
          if (!prodDate) continue;
          const dKey = parseIsoToLocalYmdCached(String(prodDate));
          if (!dKey || !closeLogsByDate.has(dKey)) continue;
          const arr = sameDateProductsByDate.get(dKey);
          if (arr) arr.push(prod);
          else sameDateProductsByDate.set(dKey, [prod]);
        }
      }

      for (const [dateKey, { log: closeLog, wallMs: closeWallMs }] of closeLogsByDate.entries()) {
        const hasNewerReopenOrRemove = latestReopenOrRemoveMs > closeWallMs;

        const recId = `plan_rec_${client.id}_${dateKey}`;
        if (deletedPlanIds.has(recId)) continue;

        // O(1) lookup for existing plan for this client & dateKey
        const existingIdxVal = existingIdxByClientDate.get(`${client.id}_${dateKey}`);
        const existingIdx = existingIdxVal !== undefined ? existingIdxVal : -1;
        if (existingIdx === -1 && hasNewerReopenOrRemove) continue;

        const isUnperformed =
          closeLog.title === 'Reja bajarilmasdan yopildi' ||
          Boolean(closeLog.details?.includes('amal bajarilmasdan'));

        let extractedReason =
          client.lastPlanCloseReason ||
          (isUnperformed ? 'Bajarilmasdan yopildi' : 'Amallar yakunlandi');
        if (closeLog.details) {
          const reasonIdx = closeLog.details.indexOf('Yopilish sababi:');
          if (reasonIdx !== -1) {
            const r = closeLog.details.slice(reasonIdx + 'Yopilish sababi:'.length).trim();
            if (r) extractedReason = r;
          }
        }

        const explicitProdLog = explicitProdLogByDate.get(dateKey);
        const sameDateProducts = sameDateProductsByDate.get(dateKey) || [];
        const sameDatePaymentLogForExisting = sameDatePaymentLogByDate.get(dateKey);

        if (existingIdx !== -1) {
          const existingPlan = resultPlans[existingIdx];
          const existingClosed = Boolean(
            existingPlan.isClosed || existingPlan.status === 'yopildi'
          );
          const existingReopenMs = existingPlan.reopenedAt
            ? new Date(existingPlan.reopenedAt).getTime()
            : 0;
          const existingReopenHistoryMs = Array.isArray(existingPlan.reopenHistory)
            ? existingPlan.reopenHistory.reduce((mx, rh) => {
                const t = rh?.reopenedAt ? new Date(rh.reopenedAt).getTime() : 0;
                return !isNaN(t) && t > mx ? t : mx;
              }, 0)
            : 0;
          const effectiveReopenMs = Math.max(
            isNaN(existingReopenMs) ? 0 : existingReopenMs,
            existingReopenHistoryMs
          );
          if (!hasNewerReopenOrRemove && !existingClosed && closeWallMs > effectiveReopenMs) {
            resultPlans[existingIdx] = {
              ...existingPlan,
              isClosed: true,
              status: 'yopildi',
              closedWithoutAction:
                isUnperformed &&
                sameDateProducts.length === 0 &&
                !sameDatePaymentLogForExisting,
              closedAt: closeLog.timestamp,
              closedBy: closeLog.author || client.lastPlanClosedBy || existingPlan.agentUsername,
              closeReason: extractedReason,
            };
            (resultPlans[existingIdx] as any).closedDisplayDate = closeLog.timestamp;
            (resultPlans[existingIdx] as any).closedUpdatedAt = Number.isFinite(closeWallMs)
              ? new Date(closeWallMs).toISOString()
              : new Date().toISOString();
            delete resultPlans[existingIdx].reopenedAt;
            delete resultPlans[existingIdx].reopenedBy;
            delete resultPlans[existingIdx].reopenReason;
            recoveredAny = true;
          }
          if (
            !hasProdEditLog &&
            explicitProdLog &&
            sameDateProducts.length > 0 &&
            !hasDeliveredProds(resultPlans[existingIdx])
          ) {
            const targetP = resultPlans[existingIdx];
            const stampedProds = sameDateProducts.map((sp) => ({
              ...sp,
              date: (sp as any).date || closeLog.timestamp,
            }));
            const recDelivPay =
              targetP.deliveryPayment ||
              buildRecoveredDeliveryPayment(explicitProdLog, stampedProds);
            const updatedHist =
              targetP.actionsHistory && targetP.actionsHistory.length > 0
                ? targetP.actionsHistory.map((ah, idx) =>
                    idx === 0
                      ? {
                          ...ah,
                          productsDelivered: stampedProds,
                          ...(recDelivPay && !ah.deliveryPayment
                            ? { deliveryPayment: recDelivPay }
                            : {}),
                        }
                      : ah
                  )
                : [
                    {
                      timestamp: closeLog.timestamp,
                      author:
                        explicitProdLog.author ||
                        closeLog.author ||
                        targetP.lastExecutedBy ||
                        targetP.agentUsername,
                      actionDone: targetP.actionDone || targetP.plannedAction || 'joyiga borildi',
                      productsDelivered: stampedProds,
                      ...(recDelivPay ? { deliveryPayment: recDelivPay } : {}),
                      reportNote: targetP.reportNote || extractedReason,
                    },
                  ];
            resultPlans[existingIdx] = {
              ...targetP,
              closedWithoutAction: false,
              productsDelivered: stampedProds,
              ...(recDelivPay ? { deliveryPayment: recDelivPay } : {}),
              actionsHistory: updatedHist,
              actionsCount: Math.max(targetP.actionsCount || 0, 1),
            };
            recoveredAny = true;
          } else if (
            !hasProdEditLog &&
            explicitProdLog &&
            !resultPlans[existingIdx].deliveryPayment &&
            !(resultPlans[existingIdx].actionsHistory || []).some(
              (a) => a.deliveryPayment && a.deliveryPayment.paidAmount > 0
            )
          ) {
            const targetP = resultPlans[existingIdx];
            const planProds =
              (targetP.productsDelivered && targetP.productsDelivered.length > 0
                ? targetP.productsDelivered
                : sameDateProducts) || [];
            const recDelivPay = buildRecoveredDeliveryPayment(explicitProdLog, planProds);
            if (recDelivPay) {
              const updatedHist =
                targetP.actionsHistory && targetP.actionsHistory.length > 0
                  ? targetP.actionsHistory.map((ah, idx) =>
                      idx === 0 ? { ...ah, deliveryPayment: recDelivPay } : ah
                    )
                  : targetP.actionsHistory;
              resultPlans[existingIdx] = {
                ...targetP,
                closedWithoutAction: false,
                deliveryPayment: recDelivPay,
                actionsHistory: updatedHist,
              };
              recoveredAny = true;
            }
          }
          if (
            !hasFinEditLog &&
            sameDatePaymentLogForExisting &&
            !hasFinOps(resultPlans[existingIdx])
          ) {
            const targetP = resultPlans[existingIdx];
            const recFin: NonNullable<DailyPlanItem['financialAction']> = {
              method: 'naqd',
              methodLabel: sameDatePaymentLogForExisting.paymentMethodLabel || 'Naqd pul',
              amount: sameDatePaymentLogForExisting.amountChanged || 0,
              amountUzs: sameDatePaymentLogForExisting.amountUzs,
              exchangeRate: sameDatePaymentLogForExisting.exchangeRate,
              note: sameDatePaymentLogForExisting.details,
            };
            const updatedHist =
              targetP.actionsHistory && targetP.actionsHistory.length > 0
                ? targetP.actionsHistory.map((ah, idx) =>
                    idx === 0 ? { ...ah, financialAction: recFin } : ah
                  )
                : [
                    {
                      timestamp: closeLog.timestamp,
                      author:
                        sameDatePaymentLogForExisting.author ||
                        closeLog.author ||
                        targetP.lastExecutedBy ||
                        targetP.agentUsername,
                      actionDone: targetP.actionDone || targetP.plannedAction || 'joyiga borildi',
                      financialAction: recFin,
                      reportNote: targetP.reportNote || extractedReason,
                    },
                  ];
            resultPlans[existingIdx] = {
              ...targetP,
              closedWithoutAction: false,
              financialAction: recFin,
              actionsHistory: updatedHist,
              actionsCount: Math.max(targetP.actionsCount || 0, 1),
            };
            recoveredAny = true;
          }
          continue;
        }

        // Prevent creating duplicate plan_rec_ clones when a canonical plan already exists within ±2 days
        if (hasCanonicalPlanWithinDays(client.id, dateKey, 2)) {
          continue;
        }

        // Only synthesize a missing plan_rec_ record for 2026-11-01 (1-November) OR when an explicit product sale log exists (excluding 2026-11-05)
        const shouldRecoverMissing =
          dateKey === '2026-11-01' ||
          (dateKey !== '2026-11-05' && Boolean(explicitProdLog) && sameDateProducts.length > 0);
        if (!shouldRecoverMissing) {
          continue;
        }

        // Reconstruct missing closed plan from client logs & products on that date
        let actionDone: PlanActionType | undefined =
          isUnperformed && sameDateProducts.length === 0 ? undefined : 'joyiga borildi';
        if (closeLog.details) {
          const actMatch = closeLog.details.match(/Amal:\s*([^)]+)\)/);
          if (actMatch && actMatch[1]) {
            const cand = actMatch[1].trim();
            if (
              cand === 'telefon qilindi' ||
              cand === 'joyiga borildi' ||
              cand === 'telefon qilindi + joyiga borildi'
            ) {
              actionDone = cand;
            }
          }
        }

        const sameDatePaymentLog = sameDatePaymentLogForExisting;

        const financialAction: DailyPlanItem['financialAction'] = sameDatePaymentLog
          ? {
              method: 'naqd',
              methodLabel: sameDatePaymentLog.paymentMethodLabel || 'Naqd pul',
              amount: sameDatePaymentLog.amountChanged || 0,
              amountUzs: sameDatePaymentLog.amountUzs,
              exchangeRate: sameDatePaymentLog.exchangeRate,
              note: sameDatePaymentLog.details,
            }
          : undefined;

        const recoveredDeliveryPayment = buildRecoveredDeliveryPayment(
          explicitProdLog,
          sameDateProducts
        );

        const recoveredPlan: DailyPlanItem = {
          id: recId,
          agentUsername: closeLog.author || client.lastPlanClosedBy || 'agentp1',
          clientId: client.id,
          clientName: client.name,
          clientPhone: client.phone,
          clientAddress: client.address,
          clientRegion: client.region,
          clientDistrict: client.district,
          clientLandmark: client.landmark,
          createdAt: closeLog.timestamp,
          planDate: dateKey,
          status: 'yopildi',
          isClosed: true,
          closedWithoutAction: isUnperformed,
          closedAt: closeLog.timestamp,
          closedBy: closeLog.author || client.lastPlanClosedBy || 'agentp1',
          closeReason: extractedReason,
          plannedAction: actionDone || 'joyiga borildi',
          actionDone,
          completedAt: isUnperformed ? undefined : closeLog.timestamp,
          lastExecutedBy: closeLog.author || client.lastPlanClosedBy || 'agentp1',
          lastExecutedAt: closeLog.timestamp,
          financialAction,
          productsDelivered: sameDateProducts.length > 0 ? sameDateProducts : undefined,
          deliveryPayment: recoveredDeliveryPayment,
          actionsCount: isUnperformed ? 0 : 1,
          actionsHistory: isUnperformed
            ? []
            : [
                {
                  timestamp: closeLog.timestamp,
                  author: closeLog.author || client.lastPlanClosedBy || 'agentp1',
                  actionDone: actionDone || 'joyiga borildi',
                  financialAction,
                  productsDelivered: sameDateProducts.length > 0 ? sameDateProducts : undefined,
                  deliveryPayment: recoveredDeliveryPayment,
                  reportNote: extractedReason,
                },
              ],
        };
        (recoveredPlan as any).closedDisplayDate = closeLog.timestamp;
        (recoveredPlan as any).closedUpdatedAt = Number.isFinite(closeWallMs)
          ? new Date(closeWallMs).toISOString()
          : new Date().toISOString();

        existingIdxByClientDate.set(`${client.id}_${dateKey}`, resultPlans.length);
        resultPlans.push(recoveredPlan);
        recoveredAny = true;
      }
    }

    return { mergedPlans: resultPlans, recoveredAny };
  }

  public getDailyPlans(): DailyPlanItem[] {
    if (typeof window === 'undefined') return [];
    if (this.plansCache) return this.plansCache;
    try {
      const raw = localStorage.getItem(DAILY_PLANS_KEY);
      const deletedIds = getDeletedClientIds();
      const deletedPlanIds = getDeletedPlanIds();
      const parsed: DailyPlanItem[] = raw ? JSON.parse(raw) : [];
      const filtered = parsed.filter(
        (p) =>
          p &&
          p.clientId &&
          !deletedIds.has(p.clientId) &&
          !deletedPlanIds.has(p.id) &&
          !isLegacyWipedRecord(p.id) &&
          !isLegacyWipedRecord(p.clientId) &&
          !isClosedPlanExpired7Days(p)
      );
      const { mergedPlans, recoveredAny } = this.recoverClosedPlansFromClientLogs(filtered);
      const { uniquePlans, duplicateIds } = this.deduplicatePlansByClient(mergedPlans);
      if (duplicateIds.length > 0 || filtered.length !== parsed.length || recoveredAny) {
        this.safeSetLocalStorageItem(DAILY_PLANS_KEY, JSON.stringify(uniquePlans));
      }
      this.plansCache = uniquePlans;
      return uniquePlans;
    } catch {
      this.plansCache = [];
      return [];
    }
  }

  public saveDailyPlans(plans: DailyPlanItem[]): void {
    if (typeof window === 'undefined' || isOfflineNow()) return;
    const deletedIds = getDeletedClientIds();
    const deletedPlanIds = getDeletedPlanIds();
    const activeWithin7Days = plans
      .filter(
        (p) =>
          p &&
          p.clientId &&
          !deletedIds.has(p.clientId) &&
          !deletedPlanIds.has(p.id) &&
          !isLegacyWipedRecord(p.id) &&
          !isLegacyWipedRecord(p.clientId) &&
          !isClosedPlanExpired7Days(p)
      )
      .map((p) => sanitizeDailyPlanRecord(p));
    const { mergedPlans } = this.recoverClosedPlansFromClientLogs(activeWithin7Days);
    const { uniquePlans } = this.deduplicatePlansByClient(mergedPlans);
    this.plansCache = uniquePlans;
    this.safeSetLocalStorageItem(DAILY_PLANS_KEY, JSON.stringify(uniquePlans));
    this.notify();
  }

  // Rejalarni olish (Admin va barcha agentlar uchun barcha agentlar tuzgan rejalar umumiy ko'rinadi)
  public getActive24hPlans(_agentUsername?: string): DailyPlanItem[] {
    return this.getDailyPlans();
  }

  // Kunlik reja tuzish (agent tomonidan tanlangan mijozlar, amal turi, undirish summasi, izohlar va ixtiyoriy sana)
  // Har bir mijoz bir kun (planDate) uchun faqat bir marta tanlanadi va avtomatik bajarildi bo'lmaydi (status: 'rejalashtirilgan')
  public createDailyPlan(
    agentUsername: string,
    selections: Array<
      | {
          clientId: string;
          plannedAction?: PlanActionType;
          plannedAmount?: number;
          planNote?: string;
        }
      | string
    >,
    customDate?: string, // YYYY-MM-DD yoki ISO string
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): DailyPlanItem[] {
    if (guardOfflineMutation('Kunlik reja tuzish')) return [];
    const allClients = this.getClients();
    const existingPlans = this.getDailyPlans();
    const now = new Date();
    const nowStr = now.toISOString();
    const todayLocalStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    let targetCreatedAt = nowStr;
    let targetPlanDate: string = todayLocalStr;

    if (customDate) {
      const trimmedDate = customDate.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
        targetPlanDate = trimmedDate;
        const [y, m, d] = trimmedDate.split('-').map(Number);
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
          const dt = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
          targetCreatedAt = dt.toISOString();
        }
      } else if (trimmedDate.includes('T')) {
        targetCreatedAt = trimmedDate;
        targetPlanDate = trimmedDate.slice(0, 10);
      }
    }

    const touchedItems: DailyPlanItem[] = [];
    const seenClientIds = new Set<string>();

    selections.forEach((sel) => {
      const cId = typeof sel === 'string' ? sel : sel.clientId;
      if (!cId || seenClientIds.has(cId)) return;
      seenClientIds.add(cId);

      const note = typeof sel === 'string' ? undefined : sel.planNote;
      const plannedAction =
        typeof sel === 'string' ? 'joyiga borildi' : sel.plannedAction || 'joyiga borildi';
      const plannedAmount =
        typeof sel === 'string'
          ? undefined
          : sel.plannedAmount && sel.plannedAmount > 0
          ? sel.plannedAmount
          : undefined;
      const client = allClients.find((c) => c.id === cId);
      if (!client) return;

      // Agar mijoz aynan shu sanadagi (targetPlanDate) rejada allaqachon mavjud bo'lsa, dublikat yaratmasdan mavjudini yangilaymiz
      const existingIdx = existingPlans.findIndex((p) => {
        if (p.clientId !== client.id) return false;
        const pDate = p.planDate || (p.createdAt ? p.createdAt.slice(0, 10) : '');
        return pDate === targetPlanDate;
      });
      if (existingIdx !== -1) {
        const current = existingPlans[existingIdx];
        if (!current.isClosed && current.status !== 'yopildi') {
          const originalAuthor = current.createdBy || current.agentUsername;
          const isSameAuthor = originalAuthor === agentUsername;
          const resolvedPlannedAction = isSameAuthor
            ? plannedAction
            : current.plannedAction || plannedAction;
          const resolvedPlannedAmount = isSameAuthor
            ? plannedAmount
            : current.plannedAmount ?? plannedAmount;
          const incomingNote = note?.trim() || '';
          const existingNote = (current.planNote || '').trim();
          const nextNote = isSameAuthor
            ? incomingNote || existingNote || undefined
            : incomingNote && existingNote && !existingNote.includes(incomingNote)
            ? `${existingNote} | ${agentUsername}: ${incomingNote}`
            : existingNote || incomingNote || undefined;

          const changes: DailyPlanChangeDetail[] = [];
          if ((current.plannedAction || '') !== (resolvedPlannedAction || '')) {
            changes.push({
              field: 'Rejalashtirilgan amal',
              before: current.plannedAction || '-',
              after: resolvedPlannedAction || '-',
            });
          }
          if ((current.plannedAmount || 0) !== (resolvedPlannedAmount || 0)) {
            changes.push({
              field: 'Rejalashtirilgan summa',
              before: current.plannedAmount ? `${current.plannedAmount} USD` : '-',
              after: resolvedPlannedAmount ? `${resolvedPlannedAmount} USD` : '-',
            });
          }
          if ((current.planNote || '') !== (nextNote || '')) {
            changes.push({
              field: 'Reja izohi',
              before: current.planNote || '-',
              after: nextNote || '-',
            });
          }
          const { wasClosed: curWasClosed, editContext: curEditContext } = resolvePlanEditContext(current);
          const nextChangeHistory = [...(current.changeHistory || [])];
          if (changes.length > 0 || !isSameAuthor) {
            nextChangeHistory.unshift({
              id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
              timestamp: nowStr,
              planDate: targetPlanDate || getPlanDateKey(current),
              actionKind: 'plan_reupdated',
              changedBy: agentUsername,
              originalAuthor,
              summary:
                changes.length > 0
                  ? `Mavjud kunlik reja qayta yangilandi (${changes.map((c) => c.field).join(', ')})`
                  : `Mavjud kunlik rejaga qayta murojaat qilindi`,
              changes:
                changes.length > 0
                  ? changes
                  : [{ field: 'Reja', before: originalAuthor, after: `Yangilagan: ${agentUsername}` }],
              ipAddress: deviceMeta?.ipAddress,
              macAddress: deviceMeta?.macAddress,
              deviceInfo: deviceMeta?.deviceInfo,
              wasClosed: curWasClosed,
              editContext: curEditContext,
            });
          }
          const updatedItem: DailyPlanItem = {
            ...current,
            createdBy: originalAuthor,
            plannedAction: resolvedPlannedAction,
            plannedAmount: resolvedPlannedAmount,
            planNote: nextNote,
            createdAt: isSameAuthor && customDate ? targetCreatedAt : current.createdAt,
            planDate: targetPlanDate || current.planDate,
            changeHistory: nextChangeHistory.length > 0 ? nextChangeHistory : current.changeHistory,
          };
          existingPlans[existingIdx] = updatedItem;
          touchedItems.push(updatedItem);
        }
        return;
      }

      const planItem: DailyPlanItem = {
        id: 'plan_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        agentUsername,
        createdBy: agentUsername,
        createdIp: deviceMeta?.ipAddress,
        createdMac: deviceMeta?.macAddress,
        createdDeviceInfo: deviceMeta?.deviceInfo,
        clientId: client.id,
        clientName: client.name,
        clientPhone: client.phone,
        clientAddress: client.address,
        clientRegion: client.region,
        clientDistrict: client.district,
        clientLandmark: client.landmark,
        createdAt: targetCreatedAt,
        planDate: targetPlanDate,
        status: 'rejalashtirilgan',
        plannedAction,
        plannedAmount,
        planNote: note?.trim() || undefined,
      };
      existingPlans.unshift(planItem);
      touchedItems.push(planItem);
    });

    this.saveDailyPlans(existingPlans);
    return touchedItems;
  }

  // Rejadagi mijozga izoh qo'shish yoki o'zgartirish
  public updateDailyPlanNote(
    planItemId: string,
    note: string,
    author = 'adminc',
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): boolean {
    if (guardOfflineMutation('Reja izohini tahrirlash')) return false;
    const plans = this.getDailyPlans();
    const index = plans.findIndex((p) => p.id === planItemId);
    if (index === -1) return false;
    const plan = plans[index];
    const oldNote = (plan.planNote || '').trim();
    const nextNote = note.trim();
    if (oldNote !== nextNote) {
      const originalAuthor = plan.createdBy || plan.agentUsername;
      const { wasClosed: noteWasClosed, editContext: noteEditContext } = resolvePlanEditContext(plan);
      const history = [...(plan.changeHistory || [])];
      history.unshift({
        id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: new Date().toISOString(),
        planDate: getPlanDateKey(plan),
        actionKind: 'note_updated',
        changedBy: author,
        originalAuthor,
        summary: `Reja izohi o'zgartirildi`,
        changes: [
          {
            field: 'Reja izohi',
            before: oldNote || "Izoh yo'q",
            after: nextNote || "Izoh olib tashlandi",
          },
        ],
        ipAddress: deviceMeta?.ipAddress,
        macAddress: deviceMeta?.macAddress,
        deviceInfo: deviceMeta?.deviceInfo,
        wasClosed: noteWasClosed,
        editContext: noteEditContext,
      });
      plan.changeHistory = history;
    }
    plan.planNote = nextNote;
    this.saveDailyPlans(plans);
    return true;
  }

  // Rejadagi mijoz uchun rejalashtirilgan amal, summa va izohni tahrirlash
  public updateDailyPlanDetails(
    planItemId: string,
    updates: {
      plannedAction: PlanActionType;
      plannedAmount?: number;
      planNote?: string;
    },
    author = 'adminc',
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): DailyPlanItem | null {
    if (guardOfflineMutation('Reja amalini tahrirlash')) return null;
    const plans = this.getDailyPlans();
    const index = plans.findIndex((p) => p.id === planItemId);
    if (index === -1) return null;
    const plan = plans[index];
    const oldAction = plan.plannedAction || '';
    const oldAmount = plan.plannedAmount || 0;
    const oldNote = (plan.planNote || '').trim();
    const nextAmount =
      updates.plannedAmount !== undefined && updates.plannedAmount > 0
        ? Math.round(updates.plannedAmount * 100) / 100
        : undefined;
    const nextNote = (updates.planNote || '').trim();

    const changes: DailyPlanChangeDetail[] = [];
    if (oldAction !== updates.plannedAction) {
      changes.push({
        field: 'Rejadagi amal',
        before: oldAction || "Belgilanmagan",
        after: updates.plannedAction,
      });
    }
    if (oldAmount !== (nextAmount || 0)) {
      changes.push({
        field: 'Undirish rejasi',
        before: oldAmount > 0 ? `$${oldAmount}` : "Yo'q",
        after: nextAmount ? `$${nextAmount}` : "Yo'q",
      });
    }
    if (oldNote !== nextNote) {
      changes.push({
        field: 'Reja izohi',
        before: oldNote || "Izoh yo'q",
        after: nextNote || "Izoh olib tashlandi",
      });
    }

    if (changes.length > 0) {
      const originalAuthor = plan.createdBy || plan.agentUsername;
      const { wasClosed, editContext } = resolvePlanEditContext(plan);
      const history = [...(plan.changeHistory || [])];
      history.unshift({
        id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: new Date().toISOString(),
        planDate: getPlanDateKey(plan),
        actionKind: 'note_updated',
        changedBy: author,
        originalAuthor,
        summary: `Rejadagi amal tahrirlandi`,
        changes,
        ipAddress: deviceMeta?.ipAddress,
        macAddress: deviceMeta?.macAddress,
        deviceInfo: deviceMeta?.deviceInfo,
        wasClosed,
        editContext,
      });
      plan.changeHistory = history;
    }

    plan.plannedAction = updates.plannedAction;
    plan.plannedAmount = nextAmount;
    plan.planNote = nextNote || undefined;
    (plan as any).updatedAt = new Date().toISOString();
    this.saveDailyPlans(plans);
    return { ...plan };
  }

  private validatePlanDeliveryAndDate(
    plan: DailyPlanItem,
    allPlans: DailyPlanItem[],
    productsDelivered: ProductItem[],
    oldProducts: ProductItem[],
    effectiveDateKey: string,
    explicitTargetDate: string,
    hasDateShift: boolean
  ): { valid: boolean; error?: string } {
    const todayKey = toLocalDateKey(new Date());
    if (explicitTargetDate && todayKey && explicitTargetDate > todayKey) {
      return {
        valid: false,
        error: `Kelajakdagi sanaga (${explicitTargetDate}) hisobot yoki amal saqlab bo'lmaydi!`,
      };
    }

    if (hasDateShift && explicitTargetDate) {
      const collision = allPlans.find(
        (p) =>
          p.id !== plan.id &&
          p.clientId === plan.clientId &&
          (p.isClosed || p.status === 'yopildi') &&
          (getClosedDateKey(p) === explicitTargetDate || getPlanDateKey(p) === explicitTargetDate)
      );
      if (collision) {
        return {
          valid: false,
          error: `Bu mijoz uchun ${explicitTargetDate} sanasida allaqachon yopilgan reja mavjud!`,
        };
      }
    }

    const validProds = (productsDelivered || []).filter(
      (p) => p.name && p.name.trim() !== '' && (p.quantity || 0) > 0
    );
    if (validProds.length === 0) {
      return { valid: true };
    }

    const warehouseProducts = this.getWarehouseProducts();
    const whMap = new Map(warehouseProducts.map((w) => [w.id, w]));

    const reqPiecesByWhId = new Map<string, number>();
    validProds.forEach((vp) => {
      const wh = vp.warehouseId
        ? whMap.get(vp.warehouseId)
        : warehouseProducts.find((w) => isMatchingWarehouseProduct(w, vp, warehouseProducts));
      if (!wh) return;
      const pcs = convertQuantityToPieces(wh, Number(vp.quantity) || 0, vp.unit);
      reqPiecesByWhId.set(wh.id, (reqPiecesByWhId.get(wh.id) || 0) + pcs);
    });

    const oldPiecesByWhId = new Map<string, number>();
    (oldProducts || []).forEach((op) => {
      if ((op.quantity || 0) <= 0) return;
      const wh = op.warehouseId
        ? whMap.get(op.warehouseId)
        : op.name
          ? warehouseProducts.find((w) => isMatchingWarehouseProduct(w, op, warehouseProducts))
          : undefined;
      if (!wh) return;
      const pcs = convertQuantityToPieces(wh, Number(op.quantity) || 0, op.unit);
      oldPiecesByWhId.set(wh.id, (oldPiecesByWhId.get(wh.id) || 0) + pcs);
    });

    const allClients = this.getClients();
    const oldPlanEffDate = getClosedDateKey(plan) || getPlanDateKey(plan);
    const batchChronMap =
      reqPiecesByWhId.size > 1
        ? buildWarehouseChronologyMap(warehouseProducts, allPlans, allClients)
        : null;

    for (const [whId, reqPieces] of reqPiecesByWhId.entries()) {
      const wh = whMap.get(whId);
      if (!wh) continue;

      const whIntakeDate = resolveWarehouseProductIntakeDate(wh);
      if (effectiveDateKey && whIntakeDate && effectiveDateKey < whIntakeDate) {
        return {
          valid: false,
          error: `"${wh.brand} - ${wh.name}" mahsulotini ${effectiveDateKey} sanasida sotib bo'lmaydi, chunki omborga ${whIntakeDate} sanasida kiritilgan!`,
        };
      }

      const chron = batchChronMap
        ? batchChronMap.get(whId)
        : buildWarehouseProductChronology(
            wh,
            allPlans,
            allClients,
            undefined,
            warehouseProducts
          );
      const livePieces = chron ? chron.currentPieces : wh.totalPieces || 0;
      const oldPieces = oldPiecesByWhId.get(whId) || 0;
      const availNow = Math.round((livePieces + oldPieces) * 100) / 100;
      if (reqPieces > availNow + 0.01) {
        return {
          valid: false,
          error: `"${wh.brand} - ${wh.name}" uchun omborda yetarli qoldiq yo'q (Mavjud: ${availNow} ${wh.pieceUnitName || 'dona'}, so'ralmoqda: ${Math.round(reqPieces * 100) / 100})!`,
        };
      }

      if (effectiveDateKey && chron) {
        const snap = chron.getStockAtDate(effectiveDateKey);
        const oldContrib = oldPlanEffDate && oldPlanEffDate <= effectiveDateKey ? oldPieces : 0;
        const availAtDate = Math.min(
          availNow,
          Math.round((snap.piecesAtDate + oldContrib) * 100) / 100
        );
        if (reqPieces > availAtDate + 0.01) {
          return {
            valid: false,
            error: `"${wh.brand} - ${wh.name}" mahsulotidan ${effectiveDateKey} sanasiga ko'ra omborda atigi ${availAtDate} ${wh.pieceUnitName || 'dona'} mavjud (so'ralmoqda: ${Math.round(reqPieces * 100) / 100})!`,
          };
        }
      }
    }

    return { valid: true };
  }

  // Agent tomonidan rejadagi mijoz bo'yicha amalni bajarish (Hisobot topshirish)
  public executeDailyPlanItem(
    planItemId: string,
    author: string,
    report: {
      actionDone: PlanActionType;
      financialAction?: {
        method: FinancialMethodType;
        methodLabel: string;
        amount: number;
        currency?: string;
        note?: string;
        amountUzs?: number;
        exchangeRate?: number;
        splits?: FinancialPaymentSplit[];
      };
      productsDelivered?: ProductItem[];
      deliveryPayment?: DeliveryPaymentInfo;
      productsReturned?: Array<{
        productId: string;
        name: string;
        unit: string;
        quantity: number;
        unitPrice?: number;
        warehouseId?: string;
      }>;
      replaceReturnedProducts?: boolean;
      reportNote?: string;
    },
    targetDate?: string,
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): { success: boolean; error?: string; client?: Client } {
    if (guardOfflineMutation('Rejani bajarish')) {
      return { success: false, error: "Oflayn rejim: hozir faqat ko'rish mumkin." };
    }
    const plans = this.getDailyPlans();
    const planIndex = plans.findIndex((p) => p.id === planItemId);
    if (planIndex === -1) return { success: false, error: 'Reja topilmadi!' };

    const plan = plans[planIndex];
    const prevActionDone = plan.actionDone;
    const prevReportNote = plan.reportNote || '';
    const prevPlanDateKey = getPlanDateKey(plan);
    const prevStatus = plan.status;
    const wasExecutedPreviously = Boolean(
      plan.lastExecutedAt ||
        (plan.actionsHistory && plan.actionsHistory.length > 0) ||
        (plan.reopenHistory && plan.reopenHistory.length > 0) ||
        plan.actionDone
    );
    const { editContext: execEditContext } = resolvePlanEditContext(plan);
    if (plan.reopenedAt && !plan.closedAt) {
      plan.isClosed = false;
      if (plan.status === 'yopildi') {
        plan.status = 'rejalashtirilgan';
      }
    }
    const wasClosed = Boolean(plan.isClosed || plan.status === 'yopildi');
    const now = new Date();
    const nowStr = now.toISOString();
    const todayLocalKey = toLocalDateKey(now);
    const oldDateKeys = new Set<string>(
      [
        getClosedDateKey(plan),
        getPlanDateKey(plan),
        toLocalDateKey(plan.completedAt),
        toLocalDateKey(plan.actionsHistory?.[0]?.timestamp),
        toLocalDateKey(plan.createdAt),
      ].filter(Boolean)
    );
    const explicitTargetDate =
      targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate.trim()) ? targetDate.trim() : '';
    const effectiveDateKey =
      explicitTargetDate ||
      getClosedDateKey(plan) ||
      (plan as any).lastClosedDateKey ||
      getPlanDateKey(plan) ||
      todayLocalKey;
    const effectiveTimestamp =
      explicitTargetDate || effectiveDateKey !== todayLocalKey
        ? buildDateSyncedIso(effectiveDateKey, now)
        : nowStr;
    const hasDateShift = Boolean(
      explicitTargetDate &&
        (!oldDateKeys.has(explicitTargetDate) ||
          Array.from(oldDateKeys).some((k) => k !== explicitTargetDate))
    );

    const existingFin = getPlanFinancialActionData(plan);
    const oldFinAmount = existingFin.totalFinancialAmount || 0;

    const existingSold = getPlanSoldProductsData(plan);
    const oldProducts = existingSold.productsDelivered || [];
    const oldDeliveryPayment = existingSold.deliveryPayment;
    const oldReturns = Array.isArray(plan.productsReturned) ? [...plan.productsReturned] : [];

    const stampedDeliveredProducts = report.productsDelivered
      ? report.productsDelivered
          .filter((p) => p.name.trim() !== '' && (p.quantity || 0) > 0)
          .map((p) => ({
            ...p,
            date: hasDateShift || !(p as any).date ? effectiveTimestamp : (p as any).date,
          }))
      : undefined;

    const validation = this.validatePlanDeliveryAndDate(
      plan,
      plans,
      stampedDeliveredProducts || [],
      oldProducts,
      effectiveDateKey,
      explicitTargetDate,
      hasDateShift
    );
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    // 1. Update plan item (record which agent executed the action)
    const effectiveFinancialAction =
      report.financialAction && report.financialAction.amount > 0
        ? {
            method: report.financialAction.method,
            methodLabel: report.financialAction.methodLabel,
            amount: report.financialAction.amount,
            currency: report.financialAction.currency,
            note: report.financialAction.note,
            amountUzs: report.financialAction.amountUzs,
            exchangeRate: report.financialAction.exchangeRate,
            splits: report.financialAction.splits,
          }
        : undefined;

    const effectiveDeliveredProducts =
      stampedDeliveredProducts && stampedDeliveredProducts.length > 0
        ? stampedDeliveredProducts
        : undefined;

    const effectiveDeliveryPayment =
      stampedDeliveredProducts && stampedDeliveredProducts.length > 0
        ? report.deliveryPayment
        : undefined;

    const hasFinancialOrProductOps = Boolean(
      (effectiveFinancialAction && effectiveFinancialAction.amount > 0) ||
        (effectiveDeliveredProducts && effectiveDeliveredProducts.length > 0) ||
        (report.productsReturned && report.productsReturned.length > 0)
    );

    if (wasClosed) {
      plan.isClosed = true;
      plan.status = 'yopildi';
      plan.closedWithoutAction = !hasFinancialOrProductOps && !report.actionDone;
      (plan as any).unperformedClose = plan.closedWithoutAction;
      (plan as any).closedUpdatedAt = nowStr;
    } else {
      // Faqat moliyaviy yoki mahsulotga oid amaliyot bajarilsagina bajarildi bo'ladi, aks holda rejalashtirilgan holda qoladi
      plan.status = hasFinancialOrProductOps ? 'bajarildi' : 'rejalashtirilgan';
      plan.closedWithoutAction = false;
    }
    if (hasFinancialOrProductOps && (!plan.completedAt || hasDateShift)) {
      plan.completedAt = effectiveTimestamp;
    } else if (!hasFinancialOrProductOps && !wasClosed) {
      delete plan.completedAt;
    }
    if (hasFinancialOrProductOps && !plan.yukXatiNumber) {
      const existingNumbers = new Set<string>();
      for (const p of plans) {
        if (typeof p?.yukXatiNumber === 'string' && p.yukXatiNumber.trim()) {
          existingNumbers.add(p.yukXatiNumber.trim());
        }
      }
      let assigned = '';
      for (let attempt = 0; attempt < 40; attempt++) {
        let rawNum = 0;
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
          const buf = new Uint32Array(1);
          crypto.getRandomValues(buf);
          rawNum = 100000 + (buf[0] % 900000);
        } else {
          rawNum = 100000 + Math.floor(Math.random() * 900000);
        }
        const cand = String(rawNum);
        if (!existingNumbers.has(cand)) {
          assigned = cand;
          break;
        }
      }
      plan.yukXatiNumber = assigned || String(100000 + (Date.now() % 900000));
    }
    if (hasDateShift && effectiveDateKey) {
      plan.planDate = effectiveDateKey;
    }
    plan.lastExecutedBy = author;
    plan.lastExecutedAt = nowStr;
    plan.actionDone = report.actionDone;
    if (effectiveFinancialAction) {
      plan.financialAction = effectiveFinancialAction;
    } else {
      delete plan.financialAction;
    }
    if (effectiveDeliveredProducts && effectiveDeliveredProducts.length > 0) {
      plan.productsDelivered = effectiveDeliveredProducts;
      plan.deliveryPayment = effectiveDeliveryPayment;
    } else {
      delete plan.productsDelivered;
      delete plan.deliveryPayment;
    }
    const stampedReturnedProducts =
      report.productsReturned && report.productsReturned.length > 0
        ? report.productsReturned
            .filter((r) => (r.quantity || 0) > 0)
            .map((r) => ({
              ...r,
              returnedAt: (r as any).returnedAt || effectiveTimestamp,
              author: (r as any).author || author,
            }))
        : undefined;

    if (report.replaceReturnedProducts) {
      if (stampedReturnedProducts && stampedReturnedProducts.length > 0) {
        plan.productsReturned = stampedReturnedProducts;
      } else {
        delete plan.productsReturned;
      }
    } else if (stampedReturnedProducts && stampedReturnedProducts.length > 0) {
      const prevReturns = Array.isArray(plan.productsReturned) ? plan.productsReturned : [];
      plan.productsReturned = [...prevReturns, ...stampedReturnedProducts];
    }

    // Track products that were removed or reduced when editing a plan so ClientDetailModal can display them crossed out as returned/cancelled
    if (oldProducts.length > 0) {
      const prevCancelled: any[] = Array.isArray((plan as any).cancelledProducts)
        ? [...(plan as any).cancelledProducts]
        : [];
      const newProdsList = effectiveDeliveredProducts || [];
      oldProducts.forEach((op) => {
        const matchNew = newProdsList.find(
          (np) =>
            (np.id && op.id && np.id === op.id) ||
            (np.warehouseId && op.warehouseId && np.warehouseId === op.warehouseId) ||
            np.name.trim().toLowerCase() === op.name.trim().toLowerCase()
        );
        if (!matchNew) {
          prevCancelled.push({
            ...op,
            cancelledAt: effectiveTimestamp,
            cancelledBy: author,
          });
        } else if ((matchNew.quantity || 0) < (op.quantity || 0)) {
          const diffQty = Math.round(((op.quantity || 0) - (matchNew.quantity || 0)) * 100) / 100;
          const uPrice = op.unitPrice || matchNew.unitPrice || 0;
          prevCancelled.push({
            ...op,
            id: `${op.id || op.name}_ret_${Date.now()}`,
            quantity: diffQty,
            totalPrice: Math.round(diffQty * uPrice * 100) / 100,
            cancelledAt: effectiveTimestamp,
            cancelledBy: author,
          });
        }
      });
      // Filter out any cancelled product that was re-added with full quantity
      (plan as any).cancelledProducts = prevCancelled;
    }

    if (report.reportNote !== undefined && report.reportNote.trim() !== '') {
      plan.reportNote = report.reportNote;
    }

    // Consolidate into a single authoritative actionsHistory entry so reopened/re-saved plans never duplicate products or payments
    plan.actionsHistory = hasFinancialOrProductOps
      ? [
          {
            timestamp:
              hasDateShift || !plan.actionsHistory?.[0]?.timestamp
                ? effectiveTimestamp
                : plan.actionsHistory[0].timestamp,
            author,
            actionDone: report.actionDone,
            financialAction: effectiveFinancialAction,
            productsDelivered: effectiveDeliveredProducts,
            deliveryPayment: effectiveDeliveryPayment,
            productsReturned: plan.productsReturned,
            reportNote: report.reportNote || plan.reportNote,
          },
        ]
      : [];
    plan.actionsCount = plan.actionsHistory.length;

    // Record structured change history for Admin Plan Changes audit block
    const execChanges: DailyPlanChangeDetail[] = [];
    const oldFinStr =
      oldFinAmount > 0
        ? `${oldFinAmount} USD (${existingFin.financialAction?.methodLabel || "To'lov"})`
        : "Yo'q";
    const newFinStr =
      effectiveFinancialAction && effectiveFinancialAction.amount > 0
        ? `${effectiveFinancialAction.amount} USD (${effectiveFinancialAction.methodLabel})`
        : "Yo'q";
    const oldProdStr =
      oldProducts.length > 0
        ? oldProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
        : "Yo'q";
    const newProdStr =
      effectiveDeliveredProducts && effectiveDeliveredProducts.length > 0
        ? effectiveDeliveredProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
        : "Yo'q";
    const oldPayLabel = oldProducts.length > 0 ? oldDeliveryPayment?.paymentLabel || oldDeliveryPayment?.paymentType || 'Qarzga' : "Yo'q";
    const newPayLabel =
      effectiveDeliveredProducts && effectiveDeliveredProducts.length > 0
        ? effectiveDeliveryPayment?.paymentLabel || effectiveDeliveryPayment?.paymentType || 'Qarzga'
        : "Yo'q";

    if (wasExecutedPreviously) {
      if ((prevActionDone || '') !== (report.actionDone || '')) {
        execChanges.push({
          field: 'Bajarilgan amal',
          before: prevActionDone || '-',
          after: report.actionDone || '-',
        });
      }
      if (oldFinStr !== newFinStr) {
        execChanges.push({
          field: "Moliyaviy to'lov",
          before: oldFinStr,
          after: newFinStr,
        });
      }
      if (oldProdStr !== newProdStr || oldPayLabel !== newPayLabel) {
        execChanges.push({
          field: 'Sotilgan mahsulotlar',
          before: `${oldProdStr}${oldProducts.length > 0 ? ` [${oldPayLabel}]` : ''}`,
          after: `${newProdStr}${effectiveDeliveredProducts && effectiveDeliveredProducts.length > 0 ? ` [${newPayLabel}]` : ''}`,
        });
      }
      if (stampedReturnedProducts && stampedReturnedProducts.length > 0) {
        execChanges.push({
          field: 'Qaytarilgan mahsulot',
          before: '-',
          after: stampedReturnedProducts.map((r) => `${r.name} (${r.quantity} ${r.unit})`).join(', '),
        });
      }
      if (prevReportNote.trim() !== (report.reportNote || '').trim()) {
        execChanges.push({
          field: 'Hisobot izohi',
          before: prevReportNote || '-',
          after: report.reportNote?.trim() || '-',
        });
      }
      if (hasDateShift && prevPlanDateKey !== effectiveDateKey) {
        execChanges.push({
          field: 'Reja sanasi',
          before: prevPlanDateKey,
          after: effectiveDateKey,
        });
      }
    } else {
      if (plan.plannedAction && plan.plannedAction !== report.actionDone) {
        execChanges.push({
          field: 'Rejalashtirilgan amal',
          before: plan.plannedAction,
          after: report.actionDone,
        });
      }
      if (newFinStr !== "Yo'q") {
        execChanges.push({ field: "Moliyaviy to'lov", before: "Yo'q", after: newFinStr });
      }
      if (newProdStr !== "Yo'q") {
        execChanges.push({
          field: 'Sotilgan mahsulotlar',
          before: "Yo'q",
          after: `${newProdStr} [${newPayLabel}]`,
        });
      }
      if (stampedReturnedProducts && stampedReturnedProducts.length > 0) {
        execChanges.push({
          field: 'Qaytarilgan mahsulot',
          before: "Yo'q",
          after: stampedReturnedProducts.map((r) => `${r.name} (${r.quantity} ${r.unit})`).join(', '),
        });
      }
      if (hasDateShift && prevPlanDateKey !== effectiveDateKey) {
        execChanges.push({
          field: 'Reja sanasi',
          before: prevPlanDateKey,
          after: effectiveDateKey,
        });
      }
    }

    const originalAuthor = plan.createdBy || plan.agentUsername;
    const isReopenedPlan = execEditContext === 'reopened_after_close';
    if (
      (wasExecutedPreviously || wasClosed || isReopenedPlan) &&
      (execChanges.length > 0 || originalAuthor !== author || prevStatus !== plan.status || wasClosed || isReopenedPlan)
    ) {
      const chgHistory = [...(plan.changeHistory || [])];
      chgHistory.unshift({
        id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: nowStr,
        planDate: effectiveDateKey || prevPlanDateKey,
        actionKind: wasExecutedPreviously ? 'report_updated' : 'report_executed',
        changedBy: author,
        originalAuthor,
        summary:
          execChanges.length > 0
            ? wasClosed
              ? `Yopilgan reja tahrirlandi (${execChanges.map((c) => c.field).join(', ')})`
              : `Hisobot ma'lumotlari qayta tahrirlandi (${execChanges.map((c) => c.field).join(', ')})`
            : wasClosed
            ? `Yopilgan reja qayta saqlandi`
            : `Hisobot qayta saqlandi`,
        changes:
          execChanges.length > 0
            ? execChanges
            : [{ field: 'Hisobot holati', before: prevStatus, after: plan.status }],
        reason: report.reportNote?.trim() || undefined,
        ipAddress: deviceMeta?.ipAddress,
        macAddress: deviceMeta?.macAddress,
        deviceInfo: deviceMeta?.deviceInfo,
        wasClosed,
        editContext: execEditContext,
      });
      plan.changeHistory = chgHistory;
    } else if (!wasExecutedPreviously && !wasClosed && !isReopenedPlan && (originalAuthor !== author || (plan.plannedAction && plan.plannedAction !== report.actionDone) || hasDateShift)) {
      const chgHistory = [...(plan.changeHistory || [])];
      chgHistory.unshift({
        id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: nowStr,
        planDate: effectiveDateKey || prevPlanDateKey,
        actionKind: 'report_executed',
        changedBy: author,
        originalAuthor,
        summary:
          originalAuthor !== author
            ? `Boshqa agent (@${originalAuthor}) tuzgan rejani @${author} bajardi`
            : `Rejalashtirilgan amal/sana o'zgartirilib bajarildi`,
        changes:
          execChanges.length > 0
            ? execChanges
            : [{ field: 'Bajaruvchi', before: originalAuthor, after: author }],
        reason: report.reportNote?.trim() || undefined,
        ipAddress: deviceMeta?.ipAddress,
        macAddress: deviceMeta?.macAddress,
        deviceInfo: deviceMeta?.deviceInfo,
        wasClosed: false,
        editContext: execEditContext,
      });
      plan.changeHistory = chgHistory;
    }

    plans[planIndex] = plan;

    // Sync only true same-day duplicate plan entries for this client; never let a plan_rec_ clone overwrite a canonical plan on a different date
    const targetPlanDateKey = getPlanDateKey(plan);
    const isCurrentPlanRec = plan.id.startsWith('plan_rec_');
    for (let i = 0; i < plans.length; i++) {
      if (i === planIndex) continue;
      const other = plans[i];
      if (!other || other.clientId !== plan.clientId) continue;
      const otherPlanDateKey = getPlanDateKey(other);
      const otherClosedDateKey = getClosedDateKey(other);
      const isOtherCanonical = !String(other.id || '').startsWith('plan_rec_');
      const isSameExactPlanDay =
        Boolean(targetPlanDateKey && otherPlanDateKey === targetPlanDateKey) ||
        Boolean(effectiveDateKey && otherPlanDateKey === effectiveDateKey && otherClosedDateKey === effectiveDateKey);
      if (!isSameExactPlanDay) continue;
      if (isCurrentPlanRec && isOtherCanonical && !hasFinancialOrProductOps) {
        // Never wipe a canonical plan by cancelling a plan_rec_ duplicate clone
        continue;
      }
      if (isCurrentPlanRec && isOtherCanonical && otherPlanDateKey !== targetPlanDateKey) {
        continue;
      }
      const updatedOther: DailyPlanItem = {
        ...other,
        status: plan.status,
        isClosed: plan.isClosed,
        closedWithoutAction: plan.closedWithoutAction,
        completedAt: plan.completedAt,
        lastExecutedBy: author,
        lastExecutedAt: nowStr,
        actionDone: plan.actionDone,
        financialAction: plan.financialAction,
        productsDelivered: plan.productsDelivered,
        deliveryPayment: plan.deliveryPayment,
        productsReturned: plan.productsReturned,
        actionsHistory: plan.actionsHistory,
        actionsCount: plan.actionsCount,
        changeHistory: plan.changeHistory,
      };
      (updatedOther as any).cancelledProducts = (plan as any).cancelledProducts;
      if (!plan.financialAction) delete updatedOther.financialAction;
      if (!plan.productsDelivered) {
        delete updatedOther.productsDelivered;
        delete updatedOther.deliveryPayment;
      }
      if (wasClosed) {
        (updatedOther as any).closedUpdatedAt = nowStr;
      }
      plans[i] = updatedOther;
    }

    this.saveDailyPlans(plans);

    // 2. Update client in database & write audit logs (applying ONLY deltas if previous values existed on this plan!)
    const client = this.getClients().find((c) => c.id === plan.clientId);
    if (!client) return { success: true };

    let currentNetDebt = (client.currentDebt || 0) - (client.currentAdvance || 0);
    const clientLogs = [...(client.logs || [])];
    const planDatePrefix = effectiveDateKey || (plan.planDate || plan.createdAt || '').slice(0, 10);

    // Financial payment operation (Section 2 - delta-aware, supports both update and removal)
    const newFinAmt =
      report.financialAction && report.financialAction.amount > 0
        ? Math.max(0, Math.round(report.financialAction.amount * 100) / 100)
        : 0;
    if (newFinAmt > 0 || oldFinAmount > 0) {
      const isSiblingPlanId = (logPid: string | undefined, logDateKey: string) => {
        if (logPid === plan.id) return true;
        if (!logPid) return true; // legacy log without planId — still constrained strictly by same date below
        if (!targetPlanDateKey || logDateKey !== targetPlanDateKey) return false;
        return logPid.startsWith('plan_rec_') || plan.id.startsWith('plan_rec_');
      };

      let paymentLogIdx = clientLogs.findIndex(
        (l) =>
          l.type === 'payment' &&
          (l.id.endsWith('_fin') || l.purpose === 'payment') &&
          !l.id.endsWith('_prod_overpay') &&
          (l as any).planId === plan.id
      );
      if (paymentLogIdx === -1) {
        paymentLogIdx = clientLogs.findIndex((l) => {
          if (
            l.type !== 'payment' ||
            (!l.id.endsWith('_fin') && l.purpose !== 'payment') ||
            l.id.endsWith('_prod_overpay')
          ) {
            return false;
          }
          const lDate = toLocalDateKey(l.timestamp);
          if (!isSiblingPlanId((l as any).planId, lDate)) return false;
          return (planDatePrefix && lDate === planDatePrefix) || oldDateKeys.has(lDate);
        });
      }

      // Idempotency guard: if cancelling a plan_rec_ clone with no matching log on this plan/date, do not reverse client debt
      const skipPhantomFinReversal = newFinAmt === 0 && oldFinAmount > 0 && paymentLogIdx === -1 && isCurrentPlanRec;
      if (skipPhantomFinReversal) {
        console.warn(
          `[saveDailyPlanReport] Skipped phantom payment reversal (${oldFinAmount} USD) on ${plan.id} — no matching same-day log found.`
        );
      } else {
        // Oldin oldFinAmount mijoz qarzini kamaytirgan (-oldFinAmount), endi newFinAmt kamaytiradi (-newFinAmt)
        const finDebtDelta = Math.round((oldFinAmount - newFinAmt) * 100) / 100;
        currentNetDebt = Math.round((currentNetDebt + finDebtDelta) * 100) / 100;
      }

      if (newFinAmt > 0 && report.financialAction) {
        const formattedNewAmt = STORAGE_EN_US_MAX2_FMT.format(
          newFinAmt
        );
        const updatedLogDetails = `${author} tomonidan to'lov qabul qilindi: ${formattedNewAmt} USD (${report.financialAction.methodLabel}). ${report.financialAction.note ? `Izoh: ${report.financialAction.note}` : ''}`.trim();

        if (paymentLogIdx !== -1 && oldFinAmount > 0) {
          clientLogs[paymentLogIdx] = {
            ...clientLogs[paymentLogIdx],
            author,
            timestamp:
              hasDateShift || !clientLogs[paymentLogIdx].timestamp
                ? effectiveTimestamp
                : clientLogs[paymentLogIdx].timestamp,
            title: `Moliyaviy amaliyot: ${report.financialAction.methodLabel}`,
            details: updatedLogDetails,
            amountChanged: newFinAmt,
            amountUzs: report.financialAction.amountUzs,
            exchangeRate: report.financialAction.exchangeRate,
            purpose: 'payment',
            paymentMethodLabel: report.financialAction.methodLabel,
            planId: plan.id,
          } as any;
        } else {
          clientLogs.unshift({
            id: 'log_' + Date.now() + '_fin',
            clientId: client.id,
            author,
            timestamp: effectiveTimestamp,
            type: 'payment',
            title: `Moliyaviy amaliyot: ${report.financialAction.methodLabel}`,
            details: updatedLogDetails,
            amountChanged: newFinAmt,
            amountUzs: report.financialAction.amountUzs,
            exchangeRate: report.financialAction.exchangeRate,
            purpose: 'payment',
            paymentMethodLabel: report.financialAction.methodLabel,
            planId: plan.id,
          } as any);
        }
      } else if (paymentLogIdx !== -1 && !skipPhantomFinReversal) {
        clientLogs.splice(paymentLogIdx, 1);
      }

      if (oldFinAmount > 0 && newFinAmt !== oldFinAmount && !skipPhantomFinReversal) {
        const fmtOld = STORAGE_EN_US_MAX2_FMT.format(oldFinAmount);
        const fmtNew = STORAGE_EN_US_MAX2_FMT.format(newFinAmt);
        clientLogs.unshift({
          id: 'log_' + Date.now() + '_fin_edit',
          clientId: client.id,
          author,
          timestamp: nowStr,
          type: 'visit_action',
          title:
            newFinAmt === 0
              ? "Moliyaviy amaliyot (to'lov) bekor qilindi"
              : "Moliyaviy amaliyot (to'lov) tahrirlandi",
          details: `${author} tomonidan moliyaviy amaliyot o'zgartirildi: Oldingi to'lov: ${fmtOld} USD -> Yangi to'lov: ${fmtNew} USD (${report.financialAction?.methodLabel || "To'lov bekor qilindi"}).`,
          amountChanged: newFinAmt,
          planId: plan.id,
        } as any);
      }
    }

    // Products delivered operation (Section 3 - delta-aware, supports both update and removal)
    let updatedProducts = [...(client.products || [])];
    const validProds = stampedDeliveredProducts
      ? stampedDeliveredProducts.filter((p) => p.name.trim() !== '')
      : [];
    if (validProds.length > 0 || oldProducts.length > 0) {
      const isSiblingProdPlanId = (logPid: string | undefined, logDateKey: string) => {
        if (logPid === plan.id) return true;
        if (!logPid) return true; // legacy log without planId — still constrained strictly by same date below
        if (!targetPlanDateKey || logDateKey !== targetPlanDateKey) return false;
        return logPid.startsWith('plan_rec_') || plan.id.startsWith('plan_rec_');
      };

      let prodLogIdx = clientLogs.findIndex(
        (l) =>
          l.type === 'product_added' &&
          (l.id.endsWith('_prod') || l.id.endsWith('_prod_edit') || l.purpose === 'product') &&
          (l as any).planId === plan.id
      );
      if (prodLogIdx === -1) {
        prodLogIdx = clientLogs.findIndex((l) => {
          if (
            l.type !== 'product_added' ||
            (!l.id.endsWith('_prod') && !l.id.endsWith('_prod_edit') && l.purpose !== 'product')
          ) {
            return false;
          }
          const lDate = toLocalDateKey(l.timestamp);
          if (!isSiblingProdPlanId((l as any).planId, lDate)) return false;
          return (planDatePrefix && lDate === planDatePrefix) || oldDateKeys.has(lDate);
        });
      }

      // Idempotency guard: if cancelling a plan_rec_ clone with no matching product log on this plan/date, do not delete unrelated products or reverse debt
      const skipPhantomProdReversal = validProds.length === 0 && oldProducts.length > 0 && prodLogIdx === -1 && isCurrentPlanRec;
      if (skipPhantomProdReversal) {
        console.warn(
          `[saveDailyPlanReport] Skipped phantom product reversal on ${plan.id} — no matching same-day product log found.`
        );
      } else {
        // 1. If this plan already had oldProducts, restore oldProducts to warehouse first and remove them from client.products
        if (oldProducts.length > 0) {
          oldProducts.forEach((op) => {
            if ((op.quantity || 0) > 0) {
              this.restoreProductToWarehouseStockOnly(op.warehouseId, op.quantity, op.unit, op.name);
            }
            let removeIdx = updatedProducts.findIndex((cp) => cp.id && op.id && cp.id === op.id);
            if (removeIdx === -1) {
              removeIdx = updatedProducts.findIndex(
                (cp) => cp.name === op.name && cp.unit === op.unit && cp.quantity === op.quantity
              );
            }
            if (removeIdx === -1) {
              removeIdx = updatedProducts.findIndex((cp) => cp.name === op.name);
            }
            if (removeIdx !== -1) {
              updatedProducts.splice(removeIdx, 1);
            }
          });
        }

        const newProdIds = new Set(validProds.map((vp) => vp.id).filter(Boolean));
        updatedProducts = [
          ...validProds,
          ...updatedProducts.filter((cp) => !cp.id || !newProdIds.has(cp.id)),
        ];

        // 2. Deduct new products from warehouse inventory
        validProds.forEach((vp) => {
          const whList = this.getWarehouseProducts();
          const wh = vp.warehouseId
            ? whList.find((w) => w.id === vp.warehouseId)
            : whList.find((w) => isMatchingWarehouseProduct(w, vp, whList));
          if (wh && (vp.quantity || 0) > 0) {
            this.deductProductFromWarehouse(wh.id, vp.quantity, vp.unit);
          }
        });
      }

      // 3. Calculate old vs new net debt effect
      const oldTotalValue = oldProducts.reduce(
        (sum, p) =>
          sum + (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
        0
      );
      const oldPayType = oldDeliveryPayment?.paymentType || 'qarzga';
      const oldPaidAmt =
        oldDeliveryPayment?.paidAmount !== undefined
          ? oldDeliveryPayment.paidAmount
          : oldPayType === 'qarzga'
          ? 0
          : oldTotalValue;
      const oldNetDebtEffect = oldProducts.length > 0 ? oldTotalValue - oldPaidAmt : 0;

      const totalDeliveredValue = validProds.reduce(
        (sum, p) => sum + (p.totalPrice !== undefined ? p.totalPrice : p.quantity * p.unitPrice),
        0
      );

      const deliveryPay = report.deliveryPayment;
      const payType = deliveryPay?.paymentType || 'qarzga';
      const paidAmt =
        validProds.length === 0
          ? 0
          : deliveryPay?.paidAmount !== undefined
          ? deliveryPay.paidAmount
          : payType === 'qarzga'
          ? 0
          : totalDeliveredValue;
      const newNetDebtEffect = validProds.length > 0 ? totalDeliveredValue - paidAmt : 0;
      const debtAdded = Math.max(0, Math.round(newNetDebtEffect * 100) / 100);

      const prodDebtDelta = Math.round((newNetDebtEffect - oldNetDebtEffect) * 100) / 100;
      if (!skipPhantomProdReversal) {
        currentNetDebt = Math.round((currentNetDebt + prodDebtDelta) * 100) / 100;
      }

      if (validProds.length > 0) {
        const prodSumStr = validProds
          .map((p) => `${p.name} (${p.quantity} ${p.unit})`)
          .join(', ');

        const payDesc =
          totalDeliveredValue <= 0 && paidAmt <= 0 && debtAdded <= 0
            ? "100% chegirma (0 USD — to'lov va qarz yozilmadi)"
            : payType === 'qarzga'
            ? `Qarzga berildi (+${STORAGE_EN_US_MAX2_FMT.format(debtAdded)} USD qarzga yozildi)`
            : `To'lov shakli: ${deliveryPay?.paymentLabel || payType} (${STORAGE_EN_US_MAX2_FMT.format(paidAmt)} USD)${debtAdded > 0 ? `, qoldiq qarz: +${STORAGE_EN_US_MAX2_FMT.format(debtAdded)} USD` : ''}`;

        if (prodLogIdx !== -1 && oldProducts.length > 0) {
          clientLogs[prodLogIdx] = {
            ...clientLogs[prodLogIdx],
            id: clientLogs[prodLogIdx].id.endsWith('_prod')
              ? clientLogs[prodLogIdx].id
              : 'log_' + Date.now() + '_prod',
            author,
            timestamp: effectiveTimestamp,
            type: 'product_added',
            title: 'Yangi mahsulotlar topshirildi',
            details: `${author} tomonidan topshirildi: ${prodSumStr}. Qiymati: ${STORAGE_EN_US_MAX2_FMT.format(totalDeliveredValue)} USD. ${payDesc}`,
            amountChanged: debtAdded,
            amountUzs: deliveryPay?.paidAmountUzs,
            exchangeRate: deliveryPay?.exchangeRate,
            purpose: 'product',
            paymentMethodLabel: deliveryPay?.paymentLabel,
            planId: plan.id,
          } as any;
        } else {
          clientLogs.unshift({
            id: 'log_' + Date.now() + '_prod',
            clientId: client.id,
            author,
            timestamp: effectiveTimestamp,
            type: 'product_added',
            title: 'Yangi mahsulotlar topshirildi',
            details: `${author} tomonidan topshirildi: ${prodSumStr}. Qiymati: ${STORAGE_EN_US_MAX2_FMT.format(totalDeliveredValue)} USD. ${payDesc}`,
            amountChanged: debtAdded,
            amountUzs: deliveryPay?.paidAmountUzs,
            exchangeRate: deliveryPay?.exchangeRate,
            purpose: 'product',
            paymentMethodLabel: deliveryPay?.paymentLabel,
            planId: plan.id,
          } as any);
        }
      } else if (prodLogIdx !== -1 && !skipPhantomProdReversal) {
        clientLogs.splice(prodLogIdx, 1);
      }

      // Mahsulot to'lovidan ortiqcha qismni (avansni) _prod_overpay logi sifatida saqlash
      const overpaidAmt =
        validProds.length > 0
          ? Math.max(0, Math.round((paidAmt - totalDeliveredValue) * 100) / 100)
          : 0;
      let overpayLogIdx = clientLogs.findIndex(
        (l) =>
          l.type === 'payment' &&
          String(l.id || '').endsWith('_prod_overpay') &&
          (l as any).planId === plan.id
      );
      if (overpayLogIdx === -1) {
        overpayLogIdx = clientLogs.findIndex((l) => {
          if (l.type !== 'payment' || !String(l.id || '').endsWith('_prod_overpay')) return false;
          if ((l as any).planId && (l as any).planId !== plan.id) return false;
          const lDate = toLocalDateKey(l.timestamp);
          return (planDatePrefix && lDate === planDatePrefix) || oldDateKeys.has(lDate);
        });
      }
      if (overpaidAmt > 0) {
        const fmtOver = STORAGE_EN_US_MAX2_FMT.format(overpaidAmt);
        const overLogData: any = {
          id: overpayLogIdx !== -1 ? clientLogs[overpayLogIdx].id : 'log_' + Date.now() + '_prod_overpay',
          clientId: client.id,
          author,
          timestamp: effectiveTimestamp,
          type: 'payment',
          title: "Mahsulot to'lovidan ortiqcha avans",
          details: `${author} tomonidan mahsulot uchun ortiqcha to'lov (avans): +${fmtOver} USD (${deliveryPay?.paymentLabel || payType})`,
          amountChanged: overpaidAmt,
          purpose: 'payment',
          paymentMethodLabel: deliveryPay?.paymentLabel,
          planId: plan.id,
        };
        if (overpayLogIdx !== -1) {
          clientLogs[overpayLogIdx] = { ...clientLogs[overpayLogIdx], ...overLogData };
        } else {
          clientLogs.unshift(overLogData);
        }
      } else if (overpayLogIdx !== -1 && !skipPhantomProdReversal) {
        clientLogs.splice(overpayLogIdx, 1);
      }

      if (oldProducts.length > 0 && (validProds.length === 0 || prodDebtDelta !== 0) && !skipPhantomProdReversal) {
        const oldProdSumStr = oldProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ');
        const newProdSumStr =
          validProds.length > 0
            ? validProds.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
            : 'Mahsulotlar bekor qilindi';
        clientLogs.unshift({
          id: 'log_' + Date.now() + '_prod_edit',
          clientId: client.id,
          author,
          timestamp: nowStr,
          type: 'visit_action',
          title:
            validProds.length === 0
              ? 'Sotilgan mahsulotlar bekor qilindi va omborga qaytarildi'
              : "Sotilgan mahsulotlar / to'lov turi o'zgartirildi",
          details: `${author} tomonidan mahsulot amaliyoti o'zgartirildi. Oldin: ${oldProdSumStr} -> Yangi: ${newProdSumStr}.`,
          amountChanged: Math.abs(prodDebtDelta),
          planId: plan.id,
        } as any);
      }
    }

    // Products returned operation (Mahsulotlarni qaytarish / tahrirlash / bekor qilish va ombor bilan delta sinxronlash)
    const validNewReturns = (report.productsReturned || []).filter((r) => (r.quantity || 0) > 0);
    if (report.replaceReturnedProducts && (oldReturns.length > 0 || validNewReturns.length > 0)) {
      const getRetKey = (r: {
        productId?: string;
        warehouseId?: string;
        name?: string;
        unit?: string;
      }) =>
        `${(r.productId || '').trim()}::${(r.warehouseId || '').trim()}::${(r.name || '').trim().toLowerCase()}::${(r.unit || '').trim().toLowerCase()}`;

      type RetAgg = {
        sample: {
          productId: string;
          name: string;
          unit: string;
          quantity: number;
          unitPrice?: number;
          warehouseId?: string;
        };
        qty: number;
        totalValue: number;
      };

      const oldMap = new Map<string, RetAgg>();
      oldReturns.forEach((r) => {
        const qty = Number(r.quantity) || 0;
        if (qty <= 0) return;
        const key = getRetKey(r);
        const price = Number(r.unitPrice) || 0;
        const prev = oldMap.get(key);
        if (prev) {
          prev.qty = Math.round((prev.qty + qty) * 1000) / 1000;
          prev.totalValue = Math.round((prev.totalValue + qty * price) * 100) / 100;
        } else {
          oldMap.set(key, {
            sample: { ...r },
            qty,
            totalValue: Math.round(qty * price * 100) / 100,
          });
        }
      });

      const newMap = new Map<string, RetAgg>();
      validNewReturns.forEach((r) => {
        const qty = Number(r.quantity) || 0;
        if (qty <= 0) return;
        const key = getRetKey(r);
        const price = Number(r.unitPrice) || 0;
        const prev = newMap.get(key);
        if (prev) {
          prev.qty = Math.round((prev.qty + qty) * 1000) / 1000;
          prev.totalValue = Math.round((prev.totalValue + qty * price) * 100) / 100;
        } else {
          newMap.set(key, {
            sample: { ...r },
            qty,
            totalValue: Math.round(qty * price * 100) / 100,
          });
        }
      });

      const allKeys = new Set<string>([...oldMap.keys(), ...newMap.keys()]);
      let netReturnDebtDelta = 0; // positive = return reduced debt, negative = reversed return raises debt
      const addedLogs: string[] = [];
      const reversedLogs: string[] = [];

      allKeys.forEach((key) => {
        const oldEntry = oldMap.get(key);
        const newEntry = newMap.get(key);
        const oldQty = oldEntry?.qty || 0;
        const newQty = newEntry?.qty || 0;
        const oldVal = oldEntry?.totalValue || 0;
        const newVal = newEntry?.totalValue || 0;
        const sample = (newEntry?.sample || oldEntry?.sample)!;
        const deltaQty = Math.round((newQty - oldQty) * 1000) / 1000;
        const deltaVal = Math.round((newVal - oldVal) * 100) / 100;

        const retNameClean = (sample.name || '').trim().toLowerCase();
        const findClientProdIndex = () => {
          let idx = updatedProducts.findIndex(
            (p) =>
              (p.id && sample.productId && p.id === sample.productId) ||
              (p.warehouseId && sample.warehouseId && p.warehouseId === sample.warehouseId)
          );
          if (idx === -1) {
            idx = updatedProducts.findIndex(
              (p) => (p.name || '').trim().toLowerCase() === retNameClean
            );
          }
          return idx;
        };

        if (deltaQty > 0.0001) {
          // Increased or newly returned product -> deduct from client, add to warehouse
          const pIndex = findClientProdIndex();
          if (pIndex !== -1) {
            const existing = updatedProducts[pIndex];
            const remQty = Math.max(0, Math.round((existing.quantity - deltaQty) * 1000) / 1000);
            const price = existing.unitPrice || sample.unitPrice || 0;
            if (remQty <= 0) {
              updatedProducts.splice(pIndex, 1);
            } else {
              updatedProducts[pIndex] = {
                ...existing,
                quantity: remQty,
                totalPrice: Math.round(remQty * price * 100) / 100,
              };
            }
          }
          this.returnProductToWarehouse({ ...sample, quantity: deltaQty }, author);
          addedLogs.push(`${sample.name} (${deltaQty} ${sample.unit})`);
        } else if (deltaQty < -0.0001) {
          // Removed or reduced return -> restore back to client, deduct back from warehouse
          const restoreQty = Math.abs(deltaQty);
          const unitPrice =
            Number(sample.unitPrice) ||
            (oldQty > 0 ? Math.round((oldVal / oldQty) * 100) / 100 : 0);
          const pIndex = findClientProdIndex();
          if (pIndex !== -1) {
            const existing = updatedProducts[pIndex];
            const nextQty = Math.round(((existing.quantity || 0) + restoreQty) * 1000) / 1000;
            const nextPrice = existing.unitPrice || unitPrice;
            updatedProducts[pIndex] = {
              ...existing,
              quantity: nextQty,
              totalPrice: Math.round(nextQty * nextPrice * 100) / 100,
            };
          } else {
            updatedProducts.push({
              id: sample.productId || `restored_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
              name: sample.name,
              unit: sample.unit || 'dona',
              quantity: restoreQty,
              unitPrice,
              totalPrice: Math.round(restoreQty * unitPrice * 100) / 100,
              warehouseId: sample.warehouseId,
            });
          }

          // Deduct back from warehouse inventory
          const whList = this.getWarehouseProducts();
          let matchedWh = sample.warehouseId
            ? whList.find((w) => w.id === sample.warehouseId)
            : undefined;
          if (!matchedWh) {
            matchedWh = whList.find((w) =>
              isMatchingWarehouseProduct(
                w,
                {
                  id: sample.productId || '',
                  name: sample.name || '',
                  unit: sample.unit || 'dona',
                  quantity: restoreQty,
                  unitPrice,
                  totalPrice: 0,
                  warehouseId: sample.warehouseId,
                },
                whList
              )
            );
          }
          if (matchedWh) {
            this.deductProductFromWarehouse(matchedWh.id, restoreQty, sample.unit || 'dona');
          }
          reversedLogs.push(`${sample.name} (${restoreQty} ${sample.unit})`);
        }

        if (Math.abs(deltaVal) > 0.001) {
          netReturnDebtDelta = Math.round((netReturnDebtDelta + deltaVal) * 100) / 100;
        }
      });

      if (Math.abs(netReturnDebtDelta) > 0.001) {
        currentNetDebt = Math.round((currentNetDebt - netReturnDebtDelta) * 100) / 100;
      }

      if (addedLogs.length > 0) {
        clientLogs.unshift({
          id: 'log_' + Date.now() + '_ret',
          clientId: client.id,
          author,
          timestamp: nowStr,
          type: 'product_added',
          title: 'Mahsulot omborga qaytarildi',
          details: `${author} tomonidan qabul qilindi va omborga qo'shildi: ${addedLogs.join(', ')}.`,
          amountChanged: Math.max(0, netReturnDebtDelta),
        });
      }
      if (reversedLogs.length > 0) {
        clientLogs.unshift({
          id: 'log_' + Date.now() + '_ret_rev',
          clientId: client.id,
          author,
          timestamp: nowStr,
          type: 'visit_action',
          title: "Qaytarilgan mahsulot bekor qilindi (mijozga qaytarildi)",
          details: `${author} tomonidan qaytarish olib tashlandi/kamaytirildi, ombordan ayrilib mijozga qaytarildi: ${reversedLogs.join(', ')}.`,
          amountChanged: Math.abs(Math.min(0, netReturnDebtDelta)),
        });
      }
    } else if (validNewReturns.length > 0) {
      let totalReturnedValue = 0;

      validNewReturns.forEach((retItem) => {
        // Deduct from client's products
        const retNameClean = (retItem.name || '').trim().toLowerCase();
        let pIndex = updatedProducts.findIndex(
          (p) =>
            (p.id && retItem.productId && p.id === retItem.productId) ||
            (p.warehouseId && retItem.warehouseId && p.warehouseId === retItem.warehouseId)
        );
        if (pIndex === -1) {
          pIndex = updatedProducts.findIndex(
            (p) => (p.name || '').trim().toLowerCase() === retNameClean
          );
        }
        if (pIndex !== -1) {
          const existing = updatedProducts[pIndex];
          const newQty = Math.max(0, existing.quantity - retItem.quantity);
          const price = existing.unitPrice || retItem.unitPrice || 0;
          totalReturnedValue += retItem.quantity * price;

          if (newQty <= 0) {
            updatedProducts.splice(pIndex, 1);
          } else {
            updatedProducts[pIndex] = {
              ...existing,
              quantity: newQty,
              totalPrice: Math.round(newQty * price),
            };
          }
        } else {
          const price = retItem.unitPrice || 0;
          totalReturnedValue += retItem.quantity * price;
        }

        // Return back into warehouse inventory
        this.returnProductToWarehouse(retItem, author);
      });

      // Deduct from client debt if applicable
      if (totalReturnedValue > 0) {
        currentNetDebt = Math.round((currentNetDebt - totalReturnedValue) * 100) / 100;
      }

      const returnedStr = validNewReturns
        .map((r) => `${r.name} (${r.quantity} ${r.unit})`)
        .join(', ');

      clientLogs.unshift({
        id: 'log_' + Date.now() + '_ret',
        clientId: client.id,
        author,
        timestamp: nowStr,
        type: 'product_added',
        title: 'Mahsulot omborga qaytarildi',
        details: `${author} tomonidan qabul qilindi va omborga qo'shildi: ${returnedStr}. Qarz ${STORAGE_EN_US_MAX2_FMT.format(totalReturnedValue)} USD kamaytirildi.`,
        amountChanged: totalReturnedValue,
      });
    }

    const newDebt = currentNetDebt >= 0 ? currentNetDebt : 0;
    const newAdvance = currentNetDebt < 0 ? Math.abs(currentNetDebt) : 0;

    // Action done audit log
    clientLogs.unshift({
      id: 'log_' + Date.now() + '_act',
      clientId: client.id,
      author,
      timestamp: nowStr,
      type: 'visit_action',
      title: `Kunlik amal: ${report.actionDone}`,
      details: `${author} kunlik reja doirasida bajardi: ${report.actionDone}. ${report.reportNote ? `Qayd: ${report.reportNote}` : ''}`,
    });

    const updatedClient = this.updateClient(client.id, {
      currentDebt: newDebt,
      currentAdvance: newAdvance,
      products: updatedProducts,
      logs: clientLogs,
      updatedAt: nowStr,
    });

    if (wasClosed) {
      const latestPlans = this.getDailyPlans();
      const idxAfter = latestPlans.findIndex((p) => p.id === plan.id);
      if (idxAfter !== -1) {
        latestPlans[idxAfter] = {
          ...latestPlans[idxAfter],
          closedClientDebt: Math.round(Math.max(0, newDebt) * 100) / 100,
          closedClientAdvance: Math.round(Math.max(0, newAdvance) * 100) / 100,
        };
        this.saveDailyPlans(latestPlans);
      }
    }

    return { success: true, client: updatedClient || undefined };
  }

  // Yopilgan yoki hali yopilmagan rejadagi sotilgan mahsulotlarga va to'lov turiga o'zgartirish kiritish
  public updateSoldProductsOnPlanItem(
    planItemId: string,
    author: string,
    updateData: {
      productsDelivered: ProductItem[];
      deliveryPayment: DeliveryPaymentInfo;
      reportNote?: string;
    },
    targetDate?: string,
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): { success: boolean; error?: string; plan?: DailyPlanItem; client?: Client } {
    if (guardOfflineMutation('Sotilgan mahsulotlarni tahrirlash')) {
      return { success: false, error: "Oflayn rejim: hozir faqat ko'rish mumkin." };
    }
    const plans = this.getDailyPlans();
    const planIndex = plans.findIndex((p) => p.id === planItemId);
    if (planIndex === -1) return { success: false, error: 'Reja topilmadi!' };

    const plan = plans[planIndex];
    const { wasClosed: prodWasClosed, editContext: prodEditContext } = resolvePlanEditContext(plan);
    const prevPlanDateKey = getPlanDateKey(plan);
    const now = new Date();
    const nowStr = now.toISOString();
    const todayLocalKey = toLocalDateKey(now);
    const oldDateKeys = new Set<string>(
      [
        getClosedDateKey(plan),
        getPlanDateKey(plan),
        toLocalDateKey(plan.completedAt),
        toLocalDateKey(plan.actionsHistory?.[0]?.timestamp),
        toLocalDateKey(plan.createdAt),
      ].filter(Boolean)
    );
    const explicitTargetDate =
      targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate.trim()) ? targetDate.trim() : '';
    const effectiveDateKey =
      explicitTargetDate ||
      getClosedDateKey(plan) ||
      (plan as any).lastClosedDateKey ||
      getPlanDateKey(plan) ||
      todayLocalKey;
    const effectiveTimestamp =
      explicitTargetDate || effectiveDateKey !== todayLocalKey
        ? buildDateSyncedIso(effectiveDateKey, now)
        : nowStr;
    const hasDateShift = Boolean(
      explicitTargetDate &&
        (!oldDateKeys.has(explicitTargetDate) ||
          Array.from(oldDateKeys).some((k) => k !== explicitTargetDate))
    );

    const existingSold = getPlanSoldProductsData(plan);
    const oldProducts = existingSold.productsDelivered || [];
    const oldDeliveryPayment = existingSold.deliveryPayment;

    const newProducts = (updateData.productsDelivered || [])
      .filter((p) => p.name.trim() !== '' && (p.quantity || 0) > 0)
      .map((p) => ({
        ...p,
        date: hasDateShift || !(p as any).date ? effectiveTimestamp : (p as any).date,
      }));
    if (newProducts.length === 0 && oldProducts.length === 0) {
      return { success: false, error: 'Mahsulot tanlanmagan!' };
    }

    const validation = this.validatePlanDeliveryAndDate(
      plan,
      plans,
      newProducts,
      oldProducts,
      effectiveDateKey,
      explicitTargetDate,
      hasDateShift
    );
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    // 1. Oldingi sotilgan mahsulotlar miqdorini ombor zaxirasiga qaytarib qo'yamiz
    oldProducts.forEach((op) => {
      if ((op.quantity || 0) > 0) {
        this.restoreProductToWarehouseStockOnly(op.warehouseId, op.quantity, op.unit, op.name);
      }
    });

    // 2. Yangilangan sotilgan mahsulotlar miqdorini ombor zaxirasidan ayiramiz
    newProducts.forEach((np) => {
      const whList = this.getWarehouseProducts();
      const wh = np.warehouseId
        ? whList.find((w) => w.id === np.warehouseId)
        : whList.find((w) => isMatchingWarehouseProduct(w, np, whList));
      if (wh && (np.quantity || 0) > 0) {
        this.deductProductFromWarehouse(wh.id, np.quantity, np.unit);
      }
    });

    // 3. Oldingi va yangi moliyaviy farqni hisoblaymiz
    const oldTotalValue = oldProducts.reduce(
      (sum, p) =>
        sum + (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
      0
    );
    const oldPayType = oldDeliveryPayment?.paymentType || 'qarzga';
    const oldPaidAmt =
      oldDeliveryPayment?.paidAmount !== undefined
        ? oldDeliveryPayment.paidAmount
        : oldPayType === 'qarzga'
        ? 0
        : oldTotalValue;
    const oldNetDebtEffect = oldTotalValue - oldPaidAmt;

    const newTotalValue = newProducts.reduce(
      (sum, p) =>
        sum + (p.totalPrice !== undefined ? p.totalPrice : (p.quantity || 0) * (p.unitPrice || 0)),
      0
    );
    const newDeliveryPayment = updateData.deliveryPayment;
    const newPayType = newDeliveryPayment?.paymentType || 'qarzga';
    const newPaidAmt =
      newProducts.length === 0
        ? 0
        : newDeliveryPayment?.paidAmount !== undefined
        ? newDeliveryPayment.paidAmount
        : newPayType === 'qarzga'
        ? 0
        : newTotalValue;
    const newNetDebtEffect = newTotalValue - newPaidAmt;

    // 4. Reja elementini yangilaymiz (ham ochiq, ham yopilgan holatda ishlaydi)
    if (oldProducts.length > 0) {
      const prevCancelled: any[] = Array.isArray((plan as any).cancelledProducts)
        ? [...(plan as any).cancelledProducts]
        : [];
      oldProducts.forEach((op) => {
        const matchNew = newProducts.find(
          (np) =>
            (np.id && op.id && np.id === op.id) ||
            (np.warehouseId && op.warehouseId && np.warehouseId === op.warehouseId) ||
            np.name.trim().toLowerCase() === op.name.trim().toLowerCase()
        );
        if (!matchNew) {
          prevCancelled.push({
            ...op,
            cancelledAt: effectiveTimestamp,
            cancelledBy: author,
          });
        } else if ((matchNew.quantity || 0) < (op.quantity || 0)) {
          const diffQty = Math.round(((op.quantity || 0) - (matchNew.quantity || 0)) * 100) / 100;
          const uPrice = op.unitPrice || matchNew.unitPrice || 0;
          prevCancelled.push({
            ...op,
            id: `${op.id || op.name}_ret_${Date.now()}`,
            quantity: diffQty,
            totalPrice: Math.round(diffQty * uPrice * 100) / 100,
            cancelledAt: effectiveTimestamp,
            cancelledBy: author,
          });
        }
      });
      (plan as any).cancelledProducts = prevCancelled;
    }

    if (newProducts.length > 0) {
      plan.productsDelivered = newProducts;
      plan.deliveryPayment = newDeliveryPayment;
    } else {
      delete plan.productsDelivered;
      delete plan.deliveryPayment;
    }
    plan.lastExecutedBy = author;
    plan.lastExecutedAt = nowStr;
    if (updateData.reportNote !== undefined && updateData.reportNote.trim() !== '') {
      plan.reportNote = updateData.reportNote.trim();
    }

    if (plan.actionsHistory && plan.actionsHistory.length > 0) {
      const historyCopy = [...plan.actionsHistory];
      const targetIdx = existingSold.historyIndex !== -1 ? existingSold.historyIndex : 0;
      for (let i = 0; i < historyCopy.length; i++) {
        if (i === targetIdx) {
          historyCopy[i] = {
            ...historyCopy[i],
            timestamp:
              hasDateShift || !historyCopy[i].timestamp
                ? effectiveTimestamp
                : historyCopy[i].timestamp,
            productsDelivered: newProducts.length > 0 ? newProducts : undefined,
            deliveryPayment: newProducts.length > 0 ? newDeliveryPayment : undefined,
            reportNote:
              updateData.reportNote && updateData.reportNote.trim() !== ''
                ? updateData.reportNote.trim()
                : historyCopy[i].reportNote,
          };
          if (newProducts.length === 0) {
            delete historyCopy[i].productsDelivered;
            delete historyCopy[i].deliveryPayment;
          }
        } else if (historyCopy[i].productsDelivered || historyCopy[i].deliveryPayment) {
          historyCopy[i] = {
            ...historyCopy[i],
            productsDelivered: undefined,
            deliveryPayment: undefined,
          };
          delete historyCopy[i].productsDelivered;
          delete historyCopy[i].deliveryPayment;
        }
      }
      plan.actionsHistory = historyCopy;
    } else if (newProducts.length > 0) {
      plan.actionsHistory = [
        {
          timestamp: effectiveTimestamp,
          author,
          actionDone: plan.actionDone || 'joyiga borildi',
          productsDelivered: newProducts,
          deliveryPayment: newDeliveryPayment,
          reportNote: updateData.reportNote?.trim() || plan.reportNote,
        },
      ];
      plan.actionsCount = 1;
    }

    const remainingFinAfterProdEdit = getPlanFinancialActionData(plan);
    const hasRemainingOpsAfterProdEdit = Boolean(
      newProducts.length > 0 ||
        (remainingFinAfterProdEdit.financialAction &&
          remainingFinAfterProdEdit.totalFinancialAmount > 0) ||
        (plan.productsReturned && plan.productsReturned.length > 0)
    );
    if (!plan.isClosed && plan.status !== 'yopildi') {
      if (hasRemainingOpsAfterProdEdit) {
        plan.status = 'bajarildi';
        if (!plan.completedAt || hasDateShift) plan.completedAt = effectiveTimestamp;
        if (!plan.actionDone) plan.actionDone = plan.plannedAction || 'joyiga borildi';
      } else {
        plan.status = 'rejalashtirilgan';
        plan.actionsHistory = [];
        plan.actionsCount = 0;
        delete plan.completedAt;
        delete plan.actionDone;
      }
    } else if (hasDateShift && plan.completedAt) {
      plan.completedAt = effectiveTimestamp;
    }
    if (hasDateShift && effectiveDateKey) {
      plan.planDate = effectiveDateKey;
    }
    plan.closedWithoutAction = false;

    const oldProdDesc =
      oldProducts.length > 0
        ? oldProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
        : "Yo'q";
    const newProdDesc =
      newProducts.length > 0
        ? newProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
        : 'Bekor qilindi (omborga qaytarildi)';
    const oldPayDesc =
      oldProducts.length > 0
        ? `${oldDeliveryPayment?.paymentLabel || oldDeliveryPayment?.paymentType || 'Qarzga'} (${oldTotalValue} USD)`
        : "Yo'q";
    const newPayDesc =
      newProducts.length > 0
        ? `${newDeliveryPayment?.paymentLabel || newDeliveryPayment?.paymentType || 'Qarzga'} (${newTotalValue} USD)`
        : '0 USD';
    const prodChanges: DailyPlanChangeDetail[] = [
      { field: 'Sotilgan mahsulotlar', before: oldProdDesc, after: newProdDesc },
      { field: "Mahsulot to'lovi va summa", before: oldPayDesc, after: newPayDesc },
    ];
    if (hasDateShift && prevPlanDateKey !== effectiveDateKey) {
      prodChanges.push({ field: 'Sana', before: prevPlanDateKey, after: effectiveDateKey });
    }
    const chgList = [...(plan.changeHistory || [])];
    chgList.unshift({
      id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      timestamp: nowStr,
      planDate: effectiveDateKey || prevPlanDateKey,
      actionKind: 'products_updated',
      changedBy: author,
      originalAuthor: plan.createdBy || plan.agentUsername,
      summary:
        newProducts.length > 0
          ? `Sotilgan mahsulotlar va to'lov turi tahrirlandi`
          : `Sotilgan mahsulotlar bekor qilinib omborga qaytarildi`,
      changes: prodChanges,
      reason: updateData.reportNote?.trim() || undefined,
      ipAddress: deviceMeta?.ipAddress,
      macAddress: deviceMeta?.macAddress,
      deviceInfo: deviceMeta?.deviceInfo,
      wasClosed: prodWasClosed,
      editContext: prodEditContext,
    });
    plan.changeHistory = chgList;

    plans[planIndex] = plan;
    this.saveDailyPlans(plans);

    // 5. Mijozning mahsulotlar ro'yxati va qarz/haqdorlik balansini yangilaymiz (faqat farq - delta ta'sir qiladi)
    const client = this.getClients().find((c) => c.id === plan.clientId);
    if (!client) return { success: true, plan };

    const remainingClientProducts = [...(client.products || [])];
    oldProducts.forEach((op) => {
      let removeIdx = remainingClientProducts.findIndex((cp) => cp.id && op.id && cp.id === op.id);
      if (removeIdx === -1) {
        removeIdx = remainingClientProducts.findIndex(
          (cp) => cp.name === op.name && cp.unit === op.unit && cp.quantity === op.quantity
        );
      }
      if (removeIdx === -1) {
        removeIdx = remainingClientProducts.findIndex((cp) => cp.name === op.name);
      }
      if (removeIdx !== -1) {
        remainingClientProducts.splice(removeIdx, 1);
      }
    });

    const newProductIds = new Set(newProducts.map((np) => np.id).filter(Boolean));
    const deduplicatedRemaining = remainingClientProducts.filter(
      (cp) => !cp.id || !newProductIds.has(cp.id)
    );
    const updatedClientProducts = [...newProducts, ...deduplicatedRemaining];

    const currentNetDebt = (client.currentDebt || 0) - (client.currentAdvance || 0);
    const debtDelta = Math.round((newNetDebtEffect - oldNetDebtEffect) * 100) / 100;
    const updatedNetDebt = Math.round((currentNetDebt + debtDelta) * 100) / 100;

    const newDebt = updatedNetDebt >= 0 ? updatedNetDebt : 0;
    const newAdvance = updatedNetDebt < 0 ? Math.abs(updatedNetDebt) : 0;

    const oldProdSumStr =
      oldProducts.length > 0
        ? oldProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
        : "Yo'q";
    const prodSumStr =
      newProducts.length > 0
        ? newProducts.map((p) => `${p.name} (${p.quantity} ${p.unit})`).join(', ')
        : "Mahsulotlar bekor qilindi";
    const debtAdded = Math.max(0, Math.round((newTotalValue - newPaidAmt) * 100) / 100);
    const payDesc =
      newTotalValue <= 0 && newPaidAmt <= 0 && debtAdded <= 0
        ? "100% chegirma (0 USD — to'lov va qarz yozilmadi)"
        : newPayType === 'qarzga'
        ? `Nasiyaga (Qarzga: +${STORAGE_EN_US_MAX2_FMT.format(debtAdded)} USD)`
        : `To'lov turi: ${newDeliveryPayment.paymentLabel || newPayType} (To'landi: ${STORAGE_EN_US_MAX2_FMT.format(newPaidAmt)} USD${debtAdded > 0 ? `, Qarzga: +${STORAGE_EN_US_MAX2_FMT.format(debtAdded)} USD` : ''})`;

    // Remove any legacy duplicate _prod_edit logs that had type === 'product_added' so they aren't double-counted
    const clientLogs = (client.logs || []).filter(
      (l) => !(l.id?.endsWith('_prod_edit') && l.type === 'product_added')
    );
    const planDatePrefix = effectiveDateKey || (plan.planDate || plan.createdAt || '').slice(0, 10);

    // Mavjud mahsulot topshirish (_prod) logini topib yangilaymiz (ikkilanib hisoblanmasligi uchun)
    let prodLogIdx = clientLogs.findIndex(
      (l) =>
        l.type === 'product_added' &&
        (l.id.endsWith('_prod') || l.purpose === 'product') &&
        (l as any).planId === plan.id
    );
    if (prodLogIdx === -1) {
      prodLogIdx = clientLogs.findIndex((l) => {
        if (l.type !== 'product_added' || (!l.id.endsWith('_prod') && l.purpose !== 'product')) {
          return false;
        }
        if ((l as any).planId && (l as any).planId !== plan.id) return false;
        const lDate = toLocalDateKey(l.timestamp);
        return (planDatePrefix && lDate === planDatePrefix) || oldDateKeys.has(lDate);
      });
    }
    if (prodLogIdx === -1 && oldProducts.length > 0) {
      const oldExpectedDebtAdded = Math.max(0, Math.round(oldNetDebtEffect * 100) / 100);
      prodLogIdx = clientLogs.findIndex(
        (l) =>
          l.type === 'product_added' &&
          (l.id.endsWith('_prod') || l.purpose === 'product') &&
          !(l as any).planId &&
          Math.abs((Number(l.amountChanged) || 0) - oldExpectedDebtAdded) < 0.05
      );
    }

    if (newProducts.length > 0) {
      const updatedProdDetails = `${author} tomonidan topshirildi: ${prodSumStr}. Qiymati: ${STORAGE_EN_US_MAX2_FMT.format(newTotalValue)} USD. ${payDesc}`;
      if (prodLogIdx !== -1) {
        clientLogs[prodLogIdx] = {
          ...clientLogs[prodLogIdx],
          id: clientLogs[prodLogIdx].id.endsWith('_prod')
            ? clientLogs[prodLogIdx].id
            : 'log_' + Date.now() + '_prod',
          author,
          timestamp:
            hasDateShift || !clientLogs[prodLogIdx].timestamp
              ? effectiveTimestamp
              : clientLogs[prodLogIdx].timestamp,
          title: 'Yangi mahsulotlar topshirildi',
          details: updatedProdDetails,
          amountChanged: debtAdded,
          amountUzs: newDeliveryPayment.paidAmountUzs,
          exchangeRate: newDeliveryPayment.exchangeRate,
          purpose: 'product',
          paymentMethodLabel: newDeliveryPayment.paymentLabel,
          planId: plan.id,
        } as any;
      } else {
        clientLogs.unshift({
          id: 'log_' + Date.now() + '_prod',
          clientId: client.id,
          author,
          timestamp: effectiveTimestamp,
          type: 'product_added',
          title: 'Yangi mahsulotlar topshirildi',
          details: updatedProdDetails,
          amountChanged: debtAdded,
          amountUzs: newDeliveryPayment.paidAmountUzs,
          exchangeRate: newDeliveryPayment.exchangeRate,
          purpose: 'product',
          paymentMethodLabel: newDeliveryPayment.paymentLabel,
          planId: plan.id,
        } as any);
      }
    } else if (prodLogIdx !== -1) {
      clientLogs.splice(prodLogIdx, 1);
    }

    // Ortiqcha to'lov (avans) logini upsert yoki tozalash
    const overpaidAmtEdit =
      newProducts.length > 0
        ? Math.max(0, Math.round((newPaidAmt - newTotalValue) * 100) / 100)
        : 0;
    let overpayEditIdx = clientLogs.findIndex(
      (l) =>
        l.type === 'payment' &&
        String(l.id || '').endsWith('_prod_overpay') &&
        (l as any).planId === plan.id
    );
    if (overpayEditIdx === -1) {
      overpayEditIdx = clientLogs.findIndex((l) => {
        if (l.type !== 'payment' || !String(l.id || '').endsWith('_prod_overpay')) return false;
        if ((l as any).planId && (l as any).planId !== plan.id) return false;
        const lDate = toLocalDateKey(l.timestamp);
        return (planDatePrefix && lDate === planDatePrefix) || oldDateKeys.has(lDate);
      });
    }
    if (overpaidAmtEdit > 0) {
      const fmtOverEdit = STORAGE_EN_US_MAX2_FMT.format(
        overpaidAmtEdit
      );
      const overEditData: any = {
        id:
          overpayEditIdx !== -1
            ? clientLogs[overpayEditIdx].id
            : 'log_' + Date.now() + '_prod_overpay',
        clientId: client.id,
        author,
        timestamp: effectiveTimestamp,
        type: 'payment',
        title: "Mahsulot to'lovidan ortiqcha avans",
        details: `${author} tomonidan mahsulot uchun ortiqcha to'lov (avans): +${fmtOverEdit} USD (${newDeliveryPayment.paymentLabel || newPayType})`,
        amountChanged: overpaidAmtEdit,
        purpose: 'payment',
        paymentMethodLabel: newDeliveryPayment.paymentLabel,
        planId: plan.id,
      };
      if (overpayEditIdx !== -1) {
        clientLogs[overpayEditIdx] = { ...clientLogs[overpayEditIdx], ...overEditData };
      } else {
        clientLogs.unshift(overEditData);
      }
    } else if (overpayEditIdx !== -1) {
      clientLogs.splice(overpayEditIdx, 1);
    }

    // Tahrirlanganlik haqida audit logi (type: 'visit_action' bo'lgani uchun mahsulot/qarz summasiga 2 marta qo'shilmaydi)
    clientLogs.unshift({
      id: 'log_' + Date.now() + '_prod_edit',
      clientId: client.id,
      author,
      timestamp: nowStr,
      type: 'visit_action',
      title: "Sotilgan mahsulotlar / to'lov turi o'zgartirildi",
      details: `${author} tomonidan sotilgan mahsulotlar va to'lov turi tahrirlandi. Oldin: ${oldProdSumStr} (${STORAGE_EN_US_MAX2_FMT.format(oldTotalValue)} USD) -> Yangi: ${prodSumStr} (${STORAGE_EN_US_MAX2_FMT.format(newTotalValue)} USD). ${payDesc}. Balans o'zgarishi (farq): ${debtDelta >= 0 ? '+' : ''}${STORAGE_EN_US_MAX2_FMT.format(debtDelta)} USD.`,
      amountChanged: Math.abs(debtDelta),
    });

    const updatedClient = this.updateClient(client.id, {
      currentDebt: newDebt,
      currentAdvance: newAdvance,
      products: updatedClientProducts,
      logs: clientLogs,
      updatedAt: nowStr,
    });

    if (prodWasClosed) {
      plan.closedClientDebt = Math.round(Math.max(0, newDebt) * 100) / 100;
      plan.closedClientAdvance = Math.round(Math.max(0, newAdvance) * 100) / 100;
      const latestPlans = this.getDailyPlans();
      const idxAfter = latestPlans.findIndex((p) => p.id === plan.id);
      if (idxAfter !== -1) {
        latestPlans[idxAfter] = {
          ...latestPlans[idxAfter],
          closedClientDebt: plan.closedClientDebt,
          closedClientAdvance: plan.closedClientAdvance,
        };
        this.saveDailyPlans(latestPlans);
      }
    }

    return { success: true, plan, client: updatedClient || undefined };
  }

  // Rejadagi mijozga qilingan moliyaviy amaliyot (to'lov)ga o'zgartirish kiritish (ochiq yoki yopilgan rejada)
  public updateFinancialActionOnPlanItem(
    planItemId: string,
    author: string,
    updateData: {
      financialAction: NonNullable<DailyPlanItem['financialAction']>;
      reportNote?: string;
    },
    targetDate?: string,
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): { success: boolean; error?: string; plan?: DailyPlanItem; client?: Client } {
    if (guardOfflineMutation("To'lov amalini tahrirlash")) {
      return { success: false, error: "Oflayn rejim: hozir faqat ko'rish mumkin." };
    }
    const plans = this.getDailyPlans();
    const planIndex = plans.findIndex((p) => p.id === planItemId);
    if (planIndex === -1) return { success: false, error: 'Reja topilmadi!' };

    const plan = { ...plans[planIndex] };
    const { wasClosed: finWasClosed, editContext: finEditContext } = resolvePlanEditContext(plan);
    const prevPlanDateKey = getPlanDateKey(plan);
    const now = new Date();
    const nowStr = now.toISOString();
    const todayLocalKey = toLocalDateKey(now);
    const oldDateKeys = new Set<string>(
      [
        getClosedDateKey(plan),
        getPlanDateKey(plan),
        toLocalDateKey(plan.completedAt),
        toLocalDateKey(plan.actionsHistory?.[0]?.timestamp),
        toLocalDateKey(plan.createdAt),
      ].filter(Boolean)
    );
    const explicitTargetDate =
      targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate.trim()) ? targetDate.trim() : '';
    const effectiveDateKey =
      explicitTargetDate ||
      getClosedDateKey(plan) ||
      (plan as any).lastClosedDateKey ||
      getPlanDateKey(plan) ||
      todayLocalKey;
    const effectiveTimestamp =
      explicitTargetDate || effectiveDateKey !== todayLocalKey
        ? buildDateSyncedIso(effectiveDateKey, now)
        : nowStr;
    const hasDateShift = Boolean(
      explicitTargetDate &&
        (!oldDateKeys.has(explicitTargetDate) ||
          Array.from(oldDateKeys).some((k) => k !== explicitTargetDate))
    );

    const finDateCheck = this.validatePlanDeliveryAndDate(
      plan,
      plans,
      [],
      [],
      effectiveDateKey,
      explicitTargetDate,
      hasDateShift
    );
    if (!finDateCheck.valid) {
      return { success: false, error: finDateCheck.error };
    }

    // 1. Oldingi moliyaviy to'lov summasini aniqlaymiz
    const existingFin = getPlanFinancialActionData(plan);
    const oldTotalAmount = existingFin.totalFinancialAmount || 0;

    // 2. Yangi moliyaviy to'lov ma'lumotlari
    const newAmount = Math.max(
      0,
      Math.round((updateData.financialAction.amount || 0) * 100) / 100
    );
    const updatedFinAction: DailyPlanItem['financialAction'] =
      newAmount > 0
        ? {
            ...updateData.financialAction,
            amount: newAmount,
            currency: updateData.financialAction.currency || 'USD',
          }
        : undefined;

    // 3. Plan ma'lumotlarini va actionsHistory'ni yangilaymiz (ikkilanib qolmasligi uchun yagona yozuvga keltiramiz)
    if (updatedFinAction) {
      plan.financialAction = updatedFinAction;
    } else {
      delete plan.financialAction;
    }
    if (updateData.reportNote !== undefined && updateData.reportNote.trim()) {
      plan.reportNote = updateData.reportNote.trim();
    }
    plan.lastExecutedBy = author;
    plan.lastExecutedAt = nowStr;

    if (plan.actionsHistory && plan.actionsHistory.length > 0) {
      const historyCopy = [...plan.actionsHistory];
      const targetIdx = existingFin.historyIndex !== -1 ? existingFin.historyIndex : 0;
      for (let i = 0; i < historyCopy.length; i++) {
        if (i === targetIdx) {
          historyCopy[i] = {
            ...historyCopy[i],
            timestamp:
              hasDateShift || !historyCopy[i].timestamp
                ? effectiveTimestamp
                : historyCopy[i].timestamp,
            author,
            financialAction: updatedFinAction,
            reportNote: updateData.reportNote?.trim() || historyCopy[i].reportNote,
          };
          if (!updatedFinAction) {
            delete historyCopy[i].financialAction;
          }
        } else if (historyCopy[i].financialAction) {
          historyCopy[i] = {
            ...historyCopy[i],
            financialAction: undefined,
          };
          delete historyCopy[i].financialAction;
        }
      }
      plan.actionsHistory = historyCopy;
    } else if (updatedFinAction) {
      plan.actionsHistory = [
        {
          timestamp: hasDateShift || !plan.completedAt ? effectiveTimestamp : plan.completedAt,
          author,
          actionDone: plan.actionDone || plan.plannedAction || 'joyiga borildi',
          financialAction: updatedFinAction,
          reportNote: updateData.reportNote?.trim() || plan.reportNote,
        },
      ];
      plan.actionsCount = 1;
    }

    const remainingSoldAfterFinEdit = getPlanSoldProductsData(plan);
    const hasRemainingOpsAfterFinEdit = Boolean(
      updatedFinAction ||
        remainingSoldAfterFinEdit.productsDelivered.length > 0 ||
        (plan.productsReturned && plan.productsReturned.length > 0)
    );
    if (!plan.isClosed && plan.status !== 'yopildi') {
      if (hasRemainingOpsAfterFinEdit) {
        plan.status = 'bajarildi';
        if (!plan.completedAt || hasDateShift) plan.completedAt = effectiveTimestamp;
        if (!plan.actionDone) plan.actionDone = plan.plannedAction || 'joyiga borildi';
      } else {
        plan.status = 'rejalashtirilgan';
        plan.actionsHistory = [];
        plan.actionsCount = 0;
        delete plan.completedAt;
        delete plan.actionDone;
      }
    } else {
      plan.closedWithoutAction = !hasRemainingOpsAfterFinEdit && !plan.actionDone;
      (plan as any).unperformedClose = plan.closedWithoutAction;
      (plan as any).closedUpdatedAt = nowStr;
      if (hasDateShift && plan.completedAt) plan.completedAt = effectiveTimestamp;
    }
    if (hasDateShift && effectiveDateKey) {
      plan.planDate = effectiveDateKey;
    }

    const oldFinDesc =
      existingFin.totalFinancialAmount > 0
        ? `${existingFin.totalFinancialAmount} USD (${existingFin.financialAction?.methodLabel || "To'lov"})`
        : "Yo'q";
    const newFinDesc =
      newAmount > 0 && updatedFinAction
        ? `${newAmount} USD (${updatedFinAction.methodLabel})`
        : "Bekor qilindi (0 USD)";
    const finChanges: DailyPlanChangeDetail[] = [
      { field: "Moliyaviy amaliyot (to'lov)", before: oldFinDesc, after: newFinDesc },
    ];
    if (hasDateShift && prevPlanDateKey !== effectiveDateKey) {
      finChanges.push({ field: 'Sana', before: prevPlanDateKey, after: effectiveDateKey });
    }
    const finHistory = [...(plan.changeHistory || [])];
    finHistory.unshift({
      id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      timestamp: nowStr,
      planDate: effectiveDateKey || prevPlanDateKey,
      actionKind: 'financial_updated',
      changedBy: author,
      originalAuthor: plan.createdBy || plan.agentUsername,
      summary:
        newAmount > 0
          ? `Moliyaviy to'lov tahrirlandi (${oldFinDesc} → ${newFinDesc})`
          : `Moliyaviy to'lov olib tashlandi`,
      changes: finChanges,
      reason: updateData.reportNote?.trim() || undefined,
      ipAddress: deviceMeta?.ipAddress,
      macAddress: deviceMeta?.macAddress,
      deviceInfo: deviceMeta?.deviceInfo,
      wasClosed: finWasClosed,
      editContext: finEditContext,
    });
    plan.changeHistory = finHistory;

    plans[planIndex] = plan;
    this.saveDailyPlans(plans);

    // 4. Mijozning qarz/haqdorlik balansini va tarix (logs) yozuvini yangilaymiz
    const client = this.getClients().find((c) => c.id === plan.clientId);
    if (!client) return { success: true, plan };

    // Oldin oldTotalAmount mijoz qarzini kamaytirgan edi (-oldTotalAmount), endi newAmount kamaytiradi (-newAmount)
    const currentNetDebt = (client.currentDebt || 0) - (client.currentAdvance || 0);
    const debtDelta = Math.round((oldTotalAmount - newAmount) * 100) / 100;
    const updatedNetDebt = Math.round((currentNetDebt + debtDelta) * 100) / 100;

    const newDebt = updatedNetDebt >= 0 ? updatedNetDebt : 0;
    const newAdvance = updatedNetDebt < 0 ? Math.abs(updatedNetDebt) : 0;

    const clientLogs = [...(client.logs || [])];
    const planDatePrefix = effectiveDateKey || (plan.planDate || plan.createdAt || '').slice(0, 10);

    // Mavjud to'lov logini topib yangilaymiz (ikkilanib hisoblanmasligi uchun)
    let paymentLogIdx = clientLogs.findIndex(
      (l) =>
        l.type === 'payment' &&
        (l.id.endsWith('_fin') || l.purpose === 'payment') &&
        (l as any).planId === plan.id
    );
    if (paymentLogIdx === -1) {
      paymentLogIdx = clientLogs.findIndex((l) => {
        if (l.type !== 'payment' || (!l.id.endsWith('_fin') && l.purpose !== 'payment')) return false;
        if ((l as any).planId && (l as any).planId !== plan.id) return false;
        const lDate = toLocalDateKey(l.timestamp);
        return (planDatePrefix && lDate === planDatePrefix) || oldDateKeys.has(lDate);
      });
    }
    if (paymentLogIdx === -1 && oldTotalAmount > 0) {
      paymentLogIdx = clientLogs.findIndex(
        (l) =>
          l.type === 'payment' &&
          (l.id.endsWith('_fin') || l.purpose === 'payment') &&
          !(l as any).planId &&
          Math.abs((Number(l.amountChanged) || 0) - oldTotalAmount) < 0.05
      );
    }

    const formattedNewAmt = STORAGE_EN_US_MAX2_FMT.format(
      newAmount
    );
    const formattedOldAmt = STORAGE_EN_US_MAX2_FMT.format(
      oldTotalAmount
    );

    if (newAmount > 0 && updatedFinAction) {
      const updatedLogDetails = `${author} tomonidan qabul qilindi: ${formattedNewAmt} USD (${updatedFinAction.methodLabel}). ${updatedFinAction.note || ''}`.trim();
      if (paymentLogIdx !== -1) {
        clientLogs[paymentLogIdx] = {
          ...clientLogs[paymentLogIdx],
          author,
          timestamp:
            hasDateShift || !clientLogs[paymentLogIdx].timestamp
              ? effectiveTimestamp
              : clientLogs[paymentLogIdx].timestamp,
          title: `To'lov qabul qilindi (${updatedFinAction.methodLabel})`,
          details: updatedLogDetails,
          amountChanged: newAmount,
          amountUzs: updatedFinAction.amountUzs,
          exchangeRate: updatedFinAction.exchangeRate,
          purpose: 'payment',
          paymentMethodLabel: updatedFinAction.methodLabel,
          planId: plan.id,
        } as any;
      } else {
        clientLogs.unshift({
          id: 'log_' + Date.now() + '_fin',
          clientId: client.id,
          author,
          timestamp: effectiveTimestamp,
          type: 'payment',
          title: `To'lov qabul qilindi (${updatedFinAction.methodLabel})`,
          details: updatedLogDetails,
          amountChanged: newAmount,
          amountUzs: updatedFinAction.amountUzs,
          exchangeRate: updatedFinAction.exchangeRate,
          purpose: 'payment',
          paymentMethodLabel: updatedFinAction.methodLabel,
          planId: plan.id,
        } as any);
      }
    } else if (paymentLogIdx !== -1) {
      clientLogs.splice(paymentLogIdx, 1);
    }

    // Tahrirlanganlik haqida ma'lumot logi (visit_action bo'lgani uchun tushumlar summasiga 2 marta qo'shilmaydi)
    clientLogs.unshift({
      id: 'log_' + Date.now() + '_fin_edit',
      clientId: client.id,
      author,
      timestamp: nowStr,
      type: 'visit_action',
      title: "Moliyaviy amaliyot (to'lov) tahrirlandi",
      details: `${author} tomonidan moliyaviy amaliyot o'zgartirildi: Oldingi to'lov: ${formattedOldAmt} USD -> Yangi to'lov: ${formattedNewAmt} USD (${updatedFinAction?.methodLabel || "To'lov bekor qilindi"}).${updatedFinAction?.note ? ' ' + updatedFinAction.note : ''}`,
      amountChanged: newAmount,
    });

    const updatedClient = this.updateClient(client.id, {
      currentDebt: newDebt,
      currentAdvance: newAdvance,
      logs: clientLogs,
      updatedAt: nowStr,
    });

    if (finWasClosed) {
      plan.closedClientDebt = Math.round(Math.max(0, newDebt) * 100) / 100;
      plan.closedClientAdvance = Math.round(Math.max(0, newAdvance) * 100) / 100;
      const latestPlans = this.getDailyPlans();
      const idxAfter = latestPlans.findIndex((p) => p.id === plan.id);
      if (idxAfter !== -1) {
        latestPlans[idxAfter] = {
          ...latestPlans[idxAfter],
          closedClientDebt: plan.closedClientDebt,
          closedClientAdvance: plan.closedClientAdvance,
        };
        this.saveDailyPlans(latestPlans);
      }
    }

    return { success: true, plan, client: updatedClient || undefined };
  }

  // Rejadagi mijoz bo'yicha amallarni to'liq yakunlash (Oxirgi marta yopish: bajarib yoki bajarilmasdan yopish, ixtiyoriy sana bilan)
  public closeDailyPlanItem(
    planItemId: string,
    author: string,
    closeReason?: string,
    closedWithoutActionOverride?: boolean,
    customCloseDate?: string,
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string },
    actionDoneOverride?: PlanActionType | null
  ): boolean {
    if (guardOfflineMutation('Rejani yopish')) return false;
    const plans = this.getDailyPlans();
    const planIndex = plans.findIndex((p) => p.id === planItemId);
    if (planIndex === -1) return false;

    const targetPlan = plans[planIndex];
    const targetClientId = targetPlan.clientId;
    const targetPlanDateKey = getPlanDateKey(targetPlan);
    const targetRawDateSlice =
      targetPlan.planDate || (targetPlan.createdAt ? targetPlan.createdAt.slice(0, 10) : '');
    const oldPlanDates = new Set<string>(
      [
        targetPlanDateKey,
        getClosedDateKey(targetPlan),
        toLocalDateKey(targetPlan.completedAt),
        toLocalDateKey(targetPlan.actionsHistory?.[0]?.timestamp),
        toLocalDateKey(targetPlan.createdAt),
      ].filter(Boolean)
    );

    const now = new Date();
    const realWallNowStr = now.toISOString();
    let effectiveClosedAt = realWallNowStr;

    const fallbackPlanDate =
      getClosedDateKey(targetPlan) ||
      (targetPlan as any).lastClosedDateKey ||
      getPlanDateKey(targetPlan);
    const effectiveCustomDate =
      customCloseDate && customCloseDate.trim() ? customCloseDate.trim() : fallbackPlanDate;

    if (effectiveCustomDate) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(effectiveCustomDate)) {
        const [y, m, d] = effectiveCustomDate.split('-').map(Number);
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
          // Use 12:00 local time so both UTC .slice(0, 10) and local date formatting match YYYY-MM-DD
          const dt = new Date(y, m - 1, d, 12, now.getMinutes(), now.getSeconds());
          effectiveClosedAt = dt.toISOString();
        }
      } else if (effectiveCustomDate.includes('T')) {
        effectiveClosedAt = effectiveCustomDate;
      }
    }
    const nowStr = effectiveClosedAt;
    const closedDateKey = getClosedDateKey({ closedAt: effectiveClosedAt } as DailyPlanItem);
    const hasValidClosedDateKey = Boolean(closedDateKey && /^\d{4}-\d{2}-\d{2}$/.test(closedDateKey));
    const isDateChanged =
      hasValidClosedDateKey && Array.from(oldPlanDates).some((d) => d !== closedDateKey);

    const todayLocalKey = toLocalDateKey(now);
    if (hasValidClosedDateKey && todayLocalKey && closedDateKey > todayLocalKey) {
      return false;
    }
    if (isDateChanged && hasValidClosedDateKey) {
      const hasClosedCollision = plans.some(
        (p) =>
          p.id !== planItemId &&
          p.clientId === targetClientId &&
          (p.isClosed || p.status === 'yopildi') &&
          (getClosedDateKey(p) === closedDateKey || getPlanDateKey(p) === closedDateKey)
      );
      if (hasClosedCollision) {
        return false;
      }
    }

    unmarkPlanAsDeleted(`plan_rec_${targetClientId}_${targetPlanDateKey}`);
    if (closedDateKey) {
      unmarkPlanAsDeleted(`plan_rec_${targetClientId}_${closedDateKey}`);
    }

    const hasCompletedAction = Boolean(
      targetPlan.actionDone ||
        targetPlan.status === 'bajarildi' ||
        (targetPlan.actionsHistory && targetPlan.actionsHistory.length > 0) ||
        (targetPlan.actionsCount && targetPlan.actionsCount > 0)
    );
    const isUnperformedClose =
      closedWithoutActionOverride !== undefined
        ? closedWithoutActionOverride
        : !hasCompletedAction;

    const finalReason =
      closeReason?.trim() ||
      (isUnperformedClose ? 'Bajarilmasdan yopildi' : 'Amallar yakunlandi');

    const clientForSnap = this.getClients().find((c) => c.id === targetClientId);
    const snapDebt = clientForSnap
      ? Math.round(Math.max(0, Number(clientForSnap.currentDebt) || 0) * 100) / 100
      : undefined;
    const snapAdvance = clientForSnap
      ? Math.round(Math.max(0, Number(clientForSnap.currentAdvance) || 0) * 100) / 100
      : undefined;

    for (let i = 0; i < plans.length; i++) {
      const p = plans[i];
      const pDateKey = getPlanDateKey(p);
      const pRawDateSlice = p.planDate || (p.createdAt ? p.createdAt.slice(0, 10) : '');
      if (
        p.id === planItemId ||
        (p.clientId === targetClientId &&
          (pDateKey === targetPlanDateKey ||
            (targetRawDateSlice && pRawDateSlice === targetRawDateSlice)))
      ) {
        const { wasClosed: closeWasClosedBefore, editContext: closeEditContext } =
          resolvePlanEditContext(p);
        const prevReopenMs = p.reopenedAt ? new Date(p.reopenedAt).getTime() : 0;
        const safeCloseWallMs = Math.max(
          Date.now(),
          !isNaN(prevReopenMs) && prevReopenMs > 0 ? prevReopenMs + 1000 : 0
        );
        const safeCloseWallIso = new Date(safeCloseWallMs).toISOString();
        p.isClosed = true;
        p.closedWithoutAction = isUnperformedClose;
        p.status = 'yopildi';
        p.closedAt = effectiveClosedAt;
        (p as any).closedDisplayDate = effectiveClosedAt;
        (p as any).closedUpdatedAt = safeCloseWallIso;
        (p as any).updatedAt = safeCloseWallIso;
        delete p.reopenedAt;
        delete p.reopenedBy;
        delete p.reopenReason;
        if (hasValidClosedDateKey) {
          p.planDate = closedDateKey;
          (p as any).lastClosedDateKey = closedDateKey;
          if (getPlanDateKey({ createdAt: p.createdAt } as DailyPlanItem) !== closedDateKey) {
            p.createdAt = effectiveClosedAt;
          }
          // Keep internal completedAt, actionsHistory timestamps, and product delivery dates synchronized with closedDateKey
          if (p.completedAt && toLocalDateKey(p.completedAt) !== closedDateKey) {
            p.completedAt = effectiveClosedAt;
          }
          if (Array.isArray(p.actionsHistory) && p.actionsHistory.length > 0) {
            p.actionsHistory = p.actionsHistory.map((act) => ({
              ...act,
              timestamp:
                !act.timestamp ||
                oldPlanDates.has(toLocalDateKey(act.timestamp)) ||
                isDateChanged
                  ? effectiveClosedAt
                  : act.timestamp,
              productsDelivered: Array.isArray(act.productsDelivered)
                ? act.productsDelivered.map((prod) => ({
                    ...prod,
                    date:
                      !(prod as any).date ||
                      oldPlanDates.has(toLocalDateKey((prod as any).date)) ||
                      isDateChanged
                        ? effectiveClosedAt
                        : (prod as any).date,
                  }))
                : act.productsDelivered,
            }));
          }
          if (Array.isArray(p.productsDelivered) && p.productsDelivered.length > 0) {
            p.productsDelivered = p.productsDelivered.map((prod) => ({
              ...prod,
              date:
                !(prod as any).date ||
                oldPlanDates.has(toLocalDateKey((prod as any).date)) ||
                isDateChanged
                  ? effectiveClosedAt
                  : (prod as any).date,
            }));
          }
        }
        p.closedBy = author;
        p.closeReason = finalReason;
        if (actionDoneOverride !== undefined) {
          if (actionDoneOverride === null) {
            delete p.actionDone;
          } else {
            p.actionDone = actionDoneOverride;
          }
          if (isUnperformedClose && finalReason && !p.reportNote) {
            p.reportNote = finalReason;
          }
        }
        if (snapDebt !== undefined && snapAdvance !== undefined) {
          p.closedClientDebt = snapDebt;
          p.closedClientAdvance = snapAdvance;
        }
        const origAuthor = p.createdBy || p.agentUsername;
        if (
          closeWasClosedBefore ||
          closeEditContext === 'reopened_after_close' ||
          isDateChanged ||
          origAuthor !== author ||
          (p.reopenHistory && p.reopenHistory.length > 0)
        ) {
          const closeChanges: DailyPlanChangeDetail[] = [
            {
              field: 'Reja yopildi',
              before: closeWasClosedBefore
                ? 'Yopilgan'
                : closeEditContext === 'reopened_after_close'
                ? 'Qayta ochilgan'
                : 'Ochiq reja',
              after: isUnperformedClose ? 'Bajarilmasdan yopildi' : 'Bajarib yopildi',
            },
          ];
          if (isDateChanged) {
            closeChanges.push({
              field: 'Reja sanasi',
              before: targetPlanDateKey,
              after: closedDateKey,
            });
          }
          const chgArr = [...(p.changeHistory || [])];
          chgArr.unshift({
            id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            timestamp: realWallNowStr,
            planDate: closedDateKey || targetPlanDateKey,
            actionKind: 'closed',
            changedBy: author,
            originalAuthor: origAuthor,
            summary: isDateChanged
              ? `Reja yopildi va sana o'zgartirildi (${targetPlanDateKey} → ${closedDateKey})`
              : `Reja yopildi (${isUnperformedClose ? 'bajarilmasdan' : 'bajarib'})`,
            changes: closeChanges,
            reason: finalReason,
            ipAddress: deviceMeta?.ipAddress,
            macAddress: deviceMeta?.macAddress,
            deviceInfo: deviceMeta?.deviceInfo,
            wasClosed: closeWasClosedBefore,
            editContext: closeEditContext,
          });
          p.changeHistory = chgArr;
        }
        delete p.reopenedAt;
        delete p.reopenedBy;
        delete p.reopenReason;
        plans[i] = p;
      }
    }
    this.saveDailyPlans(plans);

    // Audit logga yozish va bog'liq _fin / _prod loglar sanasini sinxronlashtirish
    const client = this.getClients().find((c) => c.id === targetClientId);
    if (client) {
      const clientLogs = [...(client.logs || [])];
      if (hasValidClosedDateKey && isDateChanged) {
        for (let idx = 0; idx < clientLogs.length; idx++) {
          const logItem = clientLogs[idx];
          const logId = String(logItem?.id || '');
          const logDate = toLocalDateKey(logItem?.timestamp);
          if (
            (logId.endsWith('_fin') || logId.endsWith('_prod')) &&
            oldPlanDates.has(logDate) &&
            logDate !== closedDateKey
          ) {
            clientLogs[idx] = {
              ...logItem,
              timestamp: effectiveClosedAt,
            };
          }
        }
      }
      clientLogs.unshift({
        id: 'log_' + Date.now() + '_close',
        clientId: client.id,
        author,
        timestamp: nowStr,
        type: 'visit_action',
        title: isUnperformedClose
          ? 'Reja bajarilmasdan yopildi'
          : 'Reja yakunlandi va yopildi',
        details: `${author} tomonidan ushbu mijoz bo'yicha reja ${
          isUnperformedClose
            ? 'amal bajarilmasdan'
            : `amallar yakunlanib (Amal: ${targetPlan.actionDone || 'joyiga borildi'})`
        } yopildi. Yopilish sababi: ${finalReason}`,
      });
      this.updateClient(client.id, {
        logs: clientLogs,
        lastPlanClosedAt: nowStr,
        lastPlanCloseReason: finalReason,
        lastPlanClosedBy: author,
        updatedAt: nowStr,
      });
    }

    return true;
  }

  // Yopilgan rejadagi mijozlarni bittalab yoki ko'plab (bulk) qayta ochish (majburiy izoh bilan)
  // Qayta ochilganda mijoz aynan o'zi yopilgan sanasiga (planDate = closedDate) ochiladi, bugun yoki boshqa kunga emas!
  public reopenDailyPlanItems(
    planItemIds: string[],
    author: string,
    reopenReason: string,
    deviceMeta?: { ipAddress?: string; macAddress?: string; deviceInfo?: string }
  ): DailyPlanItem[] {
    if (guardOfflineMutation('Rejani qayta ochish')) return [];
    if (!Array.isArray(planItemIds) || planItemIds.length === 0) return [];
    const finalReason = reopenReason.trim();
    if (!finalReason) return [];

    const idSet = new Set(planItemIds);
    const plans = this.getDailyPlans();
    const nowStr = new Date().toISOString();
    const reopenedItems: DailyPlanItem[] = [];

    const resolveClosedDateForReopen = (p: DailyPlanItem): string => {
      const displayRaw = (
        (p as any).closedDisplayDate ||
        (p as any).lastClosedDateKey ||
        ''
      ).trim();
      if (displayRaw) {
        const k = getClosedDateKey({ closedAt: displayRaw } as DailyPlanItem);
        if (k && /^\d{4}-\d{2}-\d{2}$/.test(k)) return k;
      }
      const recMatch = p.id?.match(/_(\d{4}-\d{2}-\d{2})$/);
      if (recMatch && recMatch[1]) return recMatch[1];
      const closedKey = getClosedDateKey(p);
      if (closedKey && /^\d{4}-\d{2}-\d{2}$/.test(closedKey)) return closedKey;
      if (p.completedAt) {
        const compKey = getPlanDateKey({ createdAt: p.completedAt } as DailyPlanItem);
        if (compKey && /^\d{4}-\d{2}-\d{2}$/.test(compKey)) return compKey;
      }
      return getPlanDateKey(p);
    };

    // Maqsadli mijozlarning aynan shu sanadagi dublikat reja yozuvlari ham to'liq ochiladi
    const targetedClientDateKeys = new Set<string>();
    for (const p of plans) {
      if (idSet.has(p.id) && p.clientId) {
        const cKey = resolveClosedDateForReopen(p);
        const dKey = getPlanDateKey(p);
        if (cKey) targetedClientDateKeys.add(`${p.clientId}_${cKey}`);
        if (dKey) targetedClientDateKeys.add(`${p.clientId}_${dKey}`);
      }
    }

    for (let i = 0; i < plans.length; i++) {
      const plan = plans[i];
      const planDateKey = getPlanDateKey(plan);
      const planClosedKey = resolveClosedDateForReopen(plan);
      if (
        !idSet.has(plan.id) &&
        (!plan.clientId ||
          (!targetedClientDateKeys.has(`${plan.clientId}_${planDateKey}`) &&
            !targetedClientDateKeys.has(`${plan.clientId}_${planClosedKey}`)))
      ) {
        continue;
      }

      const prevClosedBy = plan.closedBy;
      const prevCloseReason = plan.closeReason;

      // Yopilgan sanani saqlab qolib, aynan shu yopilgan sanaga qayta ochamiz!
      const closedDateYmd = planClosedKey || planDateKey;
      if (closedDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(closedDateYmd)) {
        plan.planDate = closedDateYmd;
        (plan as any).lastClosedDateKey = closedDateYmd;
        if (getPlanDateKey({ createdAt: plan.createdAt } as DailyPlanItem) !== closedDateYmd) {
          const [y, m, d] = closedDateYmd.split('-').map(Number);
          if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
            const dt = new Date(y, m - 1, d, 12, 0, 0);
            plan.createdAt = dt.toISOString();
          }
        }
      }

      // Ensure reopenedAt & updatedAt are strictly newer than any prior close/exec timestamp
      const prevCloseUpdatedMs = (plan as any).closedUpdatedAt
        ? new Date((plan as any).closedUpdatedAt).getTime()
        : 0;
      const prevClosedAtMs = plan.closedAt ? new Date(plan.closedAt).getTime() : 0;
      const prevDisplayMs = (plan as any).closedDisplayDate
        ? new Date((plan as any).closedDisplayDate).getTime()
        : 0;
      const prevExecMs = plan.lastExecutedAt ? new Date(plan.lastExecutedAt).getTime() : 0;
      const prevMaxMs = Math.max(
        isNaN(prevCloseUpdatedMs) ? 0 : prevCloseUpdatedMs,
        isNaN(prevClosedAtMs) ? 0 : prevClosedAtMs,
        isNaN(prevDisplayMs) ? 0 : prevDisplayMs,
        isNaN(prevExecMs) ? 0 : prevExecMs
      );
      const reopenWallMs = Math.max(Date.now(), prevMaxMs > 0 ? prevMaxMs + 1000 : 0);
      const reopenIso = new Date(reopenWallMs).toISOString();

      plan.isClosed = false;
      plan.closedWithoutAction = false;
      plan.status = 'rejalashtirilgan';
      plan.reopenedAt = reopenIso;
      plan.reopenedBy = author;
      plan.reopenReason = finalReason;
      (plan as any).updatedAt = reopenIso;
      delete plan.closedAt;
      delete (plan as any).closedDisplayDate;
      delete (plan as any).unperformedClose;
      delete (plan as any).closedUpdatedAt;
      delete plan.closedBy;
      delete plan.closeReason;
      delete plan.closedClientDebt;
      delete plan.closedClientAdvance;

      if (!Array.isArray(plan.reopenHistory)) {
        plan.reopenHistory = [];
      }
      plan.reopenHistory.unshift({
        reopenedAt: plan.reopenedAt || nowStr,
        reopenedBy: author,
        reopenReason: finalReason,
      });

      const chgArr = [...(plan.changeHistory || [])];
      chgArr.unshift({
        id: 'chg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: plan.reopenedAt || nowStr,
        planDate: closedDateYmd || planDateKey,
        actionKind: 'reopened',
        changedBy: author,
        originalAuthor: plan.createdBy || plan.agentUsername,
        summary: `Yopilgan reja qayta ochildi`,
        changes: [
          {
            field: 'Reja holati',
            before: `Yopilgan${prevClosedBy ? ` (@${prevClosedBy})` : ''}${prevCloseReason ? `: ${prevCloseReason}` : ''}`,
            after: `Qayta ochildi (${closedDateYmd || planDateKey})`,
          },
        ],
        reason: finalReason,
        ipAddress: deviceMeta?.ipAddress,
        macAddress: deviceMeta?.macAddress,
        deviceInfo: deviceMeta?.deviceInfo,
        wasClosed: true,
        editContext: 'reopened_after_close',
      });
      plan.changeHistory = chgArr;

      plans[i] = plan;
      reopenedItems.push(plan);
    }

    if (reopenedItems.length > 0) {
      // Save reopened plans FIRST so subscribers immediately see the open state before client log notifications fire
      this.saveDailyPlans(plans);

      for (const plan of reopenedItems) {
        const closedDateYmd = getPlanDateKey(plan);
        const client = this.getClients().find((c) => c.id === plan.clientId);
        if (client) {
          const reopenLogMs = new Date(plan.reopenedAt || nowStr).getTime() || Date.now();
          const clientLogs = client.logs || [];
          clientLogs.unshift({
            id: `log_${reopenLogMs}_reopen`,
            clientId: client.id,
            author,
            timestamp: plan.reopenedAt || nowStr,
            type: 'visit_action',
            title: 'Reja qayta ochildi',
            details: `${author} tomonidan mijoz rejasi (${closedDateYmd || ''}) sanasiga qayta ochildi. Izoh: ${finalReason}`,
          });
          this.updateClient(client.id, {
            logs: clientLogs,
            lastPlanClosedAt: undefined,
            lastPlanCloseReason: undefined,
            lastPlanClosedBy: undefined,
            updatedAt: plan.reopenedAt || nowStr,
          });
        }
      }
    }

    return reopenedItems;
  }

  // Rejadagi mijozlarni (faollarini yoki yopilganini) bittalab yoki bir nechtasini tanlab rejadan olib tashlash (majburiy izoh bilan)
  public removeDailyPlanItems(
    planItemIds: string[],
    author: string,
    reason: string
  ): { success: boolean; removedPlans: DailyPlanItem[] } {
    if (guardOfflineMutation("Rejadan o'chirish")) {
      return { success: false, removedPlans: [] };
    }
    if (!Array.isArray(planItemIds) || planItemIds.length === 0) {
      return { success: false, removedPlans: [] };
    }
    const finalReason = reason.trim();
    if (!finalReason) {
      return { success: false, removedPlans: [] };
    }

    const idSet = new Set(planItemIds);
    const plans = this.getDailyPlans();
    const removedPlans: DailyPlanItem[] = [];
    const remainingPlans = plans.filter((p) => {
      if (idSet.has(p.id)) {
        removedPlans.push(p);
        markPlanAsDeleted(p.id);
        const dKey = getPlanDateKey(p);
        if (p.clientId && dKey) {
          markPlanAsDeleted(`plan_rec_${p.clientId}_${dKey}`);
        }
        const cKey = getClosedDateKey(p);
        if (p.clientId && cKey) {
          markPlanAsDeleted(`plan_rec_${p.clientId}_${cKey}`);
        }
        return false;
      }
      return true;
    });

    if (removedPlans.length > 0) {
      this.saveDailyPlans(remainingPlans);

      // Audit logga yozish
      const nowStr = new Date().toISOString();
      removedPlans.forEach((rp) => {
        const client = this.getClients().find((c) => c.id === rp.clientId);
        if (client) {
          const clientLogs = client.logs || [];
          clientLogs.unshift({
            id: 'log_' + Date.now() + '_plan_rem_' + Math.random().toString(36).substring(2, 5),
            clientId: client.id,
            author,
            timestamp: nowStr,
            type: 'visit_action',
            title: "Rejadan olib tashlandi",
            details: `${author} tomonidan mijoz rejadan olib tashlandi. Izoh: ${finalReason}`,
          });
          this.updateClient(client.id, {
            logs: clientLogs,
            updatedAt: nowStr,
          });
        }
      });
    }

    return { success: true, removedPlans };
  }

  // --- Offline Sync Queue ---
  public getSyncQueue(): Array<{ action: string; client?: Client; clientId?: string; timestamp: string }> {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(SYNC_QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private addToSyncQueue(item: { action: string; client?: Client; clientId?: string }) {
    if (typeof window === 'undefined' || isOfflineNow()) return;
    const queue = this.getSyncQueue();
    queue.push({
      ...item,
      timestamp: new Date().toISOString(),
    });
    localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
  }

  public clearSyncQueue() {
    if (typeof window === 'undefined' || isOfflineNow()) return;
    localStorage.removeItem(SYNC_QUEUE_KEY);
    localStorage.setItem(SYNC_TIMESTAMP_KEY, new Date().toISOString());
    const clients = this.getClients().map((c) => ({ ...c, syncStatus: 'synced' as const }));
    this.saveClients(clients);
  }

  public getLastSyncedTime(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(SYNC_TIMESTAMP_KEY);
  }

  public getFirebaseConfig() {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(FIREBASE_CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  }

  public saveFirebaseConfig(config: { projectId: string; collectionName: string; autoSync: boolean }) {
    if (typeof window === 'undefined') return;
    if (guardOfflineMutation('Firebase sozlamalarini saqlash')) return;
    localStorage.setItem(FIREBASE_CONFIG_KEY, JSON.stringify(config));
    this.notify();
  }

  private cloudSyncRunner:
    | (() => Promise<{ success: boolean; message: string; count: number }>)
    | null = null;

  public registerCloudSyncRunner(
    runner: () => Promise<{ success: boolean; message: string; count: number }>
  ): void {
    this.cloudSyncRunner = runner;
  }

  public async syncWithCloud(): Promise<{ success: boolean; message: string; count: number }> {
    const queue = this.getSyncQueue();
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        success: false,
        message: "Hozir oflayn rejimdasiz. Internetga ulanganda avtomatik sinxronlanadi.",
        count: queue.length,
      };
    }

    if (this.cloudSyncRunner) {
      try {
        const res = await this.cloudSyncRunner();
        if (res.success && queue.length > 0) {
          this.clearSyncQueue();
        }
        return res;
      } catch (err: any) {
        return {
          success: false,
          message: err?.message || "Bulut bilan sinxronlashda xatolik yuz berdi.",
          count: queue.length,
        };
      }
    }

    const count = queue.length;
    this.clearSyncQueue();
    return {
      success: true,
      message: `${count > 0 ? count + " ta o'zgarish bulut bilan muvaffaqiyatli sinxronlandi." : "Barcha ma'lumotlar dolzarb, sinxronlash yakunlandi."}`,
      count,
    };
  }

  public exportToCSV(): void {
    const clients = this.getClients();
    const rows: string[] = [];

    rows.push(['ID', 'Ismi', 'Telefon', 'Manzil', 'Mahsulotlar soni', 'Mahsulotlar umumiy summasi', 'Joriy qarzdorlik', 'Joriy haqdorlik', 'Qo\'shgan login', 'Yaratilgan sana'].join(';'));

    clients.forEach((c) => {
      const totalProdVal = c.products.reduce((acc, p) => acc + (p.totalPrice || p.quantity * p.unitPrice), 0);

      const row = [
        `"${c.id}"`,
        `"${c.name.replace(/"/g, '""')}"`,
        `"${c.phone}"`,
        `"${(c.address || '').replace(/"/g, '""')}"`,
        c.products.length,
        totalProdVal,
        c.currentDebt,
        c.currentAdvance,
        `"${c.createdBy || 'adminc'}"`,
        `"${c.createdAt}"`,
      ];
      rows.push(row.join(';'));
    });

    const csvContent = '\uFEFF' + rows.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mijozlar_hisobi_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  public exportToJSON(): void {
    const clients = this.getClients();
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(clients, null, 2));
    const dlAnchorElem = document.createElement('a');
    dlAnchorElem.setAttribute('href', dataStr);
    dlAnchorElem.setAttribute('download', `mijozlar_zaxira_${new Date().toISOString().slice(0, 10)}.json`);
    dlAnchorElem.click();
  }

  public importFromJSON(jsonString: string): { success: boolean; count: number; error?: string } {
    if (guardOfflineMutation('JSON zaxirani tiklash')) {
      return { success: false, count: 0, error: "Oflayn rejim: hozir faqat ko'rish mumkin." };
    }
    try {
      const parsed = JSON.parse(jsonString);
      if (!Array.isArray(parsed)) {
        return { success: false, count: 0, error: "Fayl formati noto'g'ri (massiv emas)" };
      }
      this.saveClients(parsed);
      return { success: true, count: parsed.length };
    } catch (e: any) {
      return { success: false, count: 0, error: e?.message || "JSON faylni o'qishda xatolik" };
    }
  }

  // ==========================================
  // WAREHOUSE MANAGEMENT (Ombor zaxirasi)
  // ==========================================
  public getWarehouseProducts(): WarehouseProduct[] {
    if (this.warehouseCache) return this.warehouseCache;
    const ensureInitialMetadata = (p: WarehouseProduct): WarehouseProduct => {
      const calcIntakePieces =
        p.intakeUnitType === 'package' && p.packageUnitName && (p.piecesPerPackage || 1) > 1
          ? (p.intakeQuantity ?? 0) * (p.piecesPerPackage || 1)
          : p.intakeQuantity !== undefined
          ? p.intakeQuantity
          : p.totalPieces ?? 0;
      const initPieces =
        p.initialTotalPieces !== undefined && p.initialTotalPieces >= 0
          ? p.initialTotalPieces
          : Math.max(calcIntakePieces, p.totalPieces || 0);
      const initVol =
        p.initialTotalVolume !== undefined && p.initialTotalVolume >= 0
          ? p.initialTotalVolume
          : initPieces * (p.volumePerPiece || 1);
      const initDate =
        p.initialIntakeDate ||
        p.intakeDate ||
        (p.createdAt ? p.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10));
      const initUnitType = p.initialIntakeUnitType || p.intakeUnitType || 'piece';
      const initQty =
        p.initialIntakeQuantity !== undefined && p.initialIntakeQuantity >= 0
          ? p.initialIntakeQuantity
          : initUnitType === 'package' && (p.piecesPerPackage || 1) > 1
          ? Math.round((initPieces / (p.piecesPerPackage || 1)) * 100) / 100
          : initPieces;

      const existingHistory = Array.isArray(p.stockHistory) ? [...p.stockHistory] : [];
      const hasInitialEntry = existingHistory.some((h) => h && h.changeType === 'initial_intake');
      if (!hasInitialEntry) {
        existingHistory.push({
          id: `whlog_init_${p.id}`,
          timestamp: p.createdAt || `${initDate}T09:00:00.000Z`,
          dateStr: initDate,
          author: p.createdBy || 'adminc',
          changeType: 'initial_intake',
          previousPieces: 0,
          newPieces: initPieces,
          deltaPieces: initPieces,
          previousInitialPieces: 0,
          newInitialPieces: initPieces,
          unit:
            initUnitType === 'package' && p.packageUnitName
              ? p.packageUnitName
              : p.pieceUnitName || 'dona',
          quantityInUnit: initQty,
          note: "Baza yaratilganda / omborga dastlabki kiritilgan qoldiq",
        });
      }

      const { yukXatiName: _dropLegacy, ...cleanP } = p as WarehouseProduct & {
        yukXatiName?: unknown;
      };
      return {
        ...cleanP,
        currency: 'USD',
        minSellingPricingUnitType: p.minSellingPricingUnitType || p.pricingUnitType || 'piece',
        minSellingPrice: p.minSellingPrice !== undefined ? p.minSellingPrice : p.price || 0,
        initialIntakeDate: initDate,
        initialIntakeUnitType: initUnitType,
        initialIntakeQuantity: initQty,
        initialTotalPieces: initPieces,
        initialTotalVolume: initVol,
        initialEditCount:
          p.initialEditCount !== undefined
            ? p.initialEditCount
            : existingHistory.filter(
                (h) => h && (h.changeType === 'initial_edit' || h.changeType === 'manual_adjustment')
              ).length,
        stockHistory: existingHistory,
      };
    };

    try {
      const deletedIds = getDeletedWarehouseIds();
      const data = localStorage.getItem(WAREHOUSE_KEY);
      if (!data) {
        const initialFiltered = INITIAL_WAREHOUSE_PRODUCTS.filter(
          (p) => !deletedIds.has(p.id)
        ).map(ensureInitialMetadata);
        if (!isOfflineNow()) {
          localStorage.setItem(WAREHOUSE_KEY, JSON.stringify(initialFiltered));
        }
        this.warehouseCache = initialFiltered;
        return initialFiltered;
      }
      const parsed: WarehouseProduct[] = JSON.parse(data);
      const hadLegacyYukXati = parsed.some((p: any) => p && 'yukXatiName' in p);
      const cleanedBase = parsed
        .filter((p) => p && p.id && !deletedIds.has(p.id) && !isLegacyWipedRecord(p.id))
        .map(ensureInitialMetadata);
      if (!isOfflineNow() && (cleanedBase.length !== parsed.length || hadLegacyYukXati)) {
        localStorage.setItem(WAREHOUSE_KEY, JSON.stringify(cleanedBase));
      }
      this.warehouseCache = cleanedBase;
      return cleanedBase;
    } catch {
      const deletedIds = getDeletedWarehouseIds();
      const fallback = INITIAL_WAREHOUSE_PRODUCTS.filter(
        (p) => !deletedIds.has(p.id)
      ).map(ensureInitialMetadata);
      this.warehouseCache = fallback;
      return fallback;
    }
  }

  public saveWarehouseProducts(items: WarehouseProduct[]): void {
    if (isOfflineNow()) return;
    try {
      const deletedIds = getDeletedWarehouseIds();
      const cleanItems = items
        .filter((p) => p && p.id && !deletedIds.has(p.id) && !isLegacyWipedRecord(p.id))
        .map((p) => sanitizeWarehouseProductRecord(p));
      this.warehouseCache = cleanItems;
      this.safeSetLocalStorageItem(WAREHOUSE_KEY, JSON.stringify(cleanItems));
      this.notify();
    } catch (e) {
      console.error('Failed to save warehouse products to localStorage:', e);
    }
  }

  public addWarehouseProduct(
    productData: Omit<WarehouseProduct, 'id' | 'createdAt'>
  ): WarehouseProduct {
    if (guardOfflineMutation("Omborga mahsulot qo'shish")) {
      return { ...productData, id: '', createdAt: new Date().toISOString() };
    }
    const products = [...this.getWarehouseProducts()];
    const nowIso = new Date().toISOString();
    const id = `wh_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const initDate = productData.intakeDate || nowIso.slice(0, 10);
    const initPieces = productData.totalPieces || 0;
    const initLog: WarehouseStockChangeLog = {
      id: `whlog_init_${id}`,
      timestamp: nowIso,
      dateStr: initDate,
      author: productData.createdBy || 'adminc',
      changeType: 'initial_intake',
      previousPieces: 0,
      newPieces: initPieces,
      deltaPieces: initPieces,
      previousInitialPieces: 0,
      newInitialPieces: initPieces,
      unit:
        productData.intakeUnitType === 'package' && productData.packageUnitName
          ? productData.packageUnitName
          : productData.pieceUnitName || 'dona',
      quantityInUnit: productData.intakeQuantity,
      note: productData.notes || "Baza yaratilganda / omborga dastlabki kiritilgan qoldiq",
    };

    const newProduct: WarehouseProduct = {
      ...productData,
      id,
      createdAt: nowIso,
      initialIntakeDate: initDate,
      initialIntakeUnitType: productData.intakeUnitType,
      initialIntakeQuantity: productData.intakeQuantity,
      initialTotalPieces: initPieces,
      initialTotalVolume: productData.totalVolume,
      initialEditCount: 0,
      stockHistory: [initLog],
    };
    products.unshift(newProduct);
    this.saveWarehouseProducts(products);
    return this.getWarehouseProducts().find((p) => p.id === id) || newProduct;
  }

  public addWarehouseProductsBulk(
    productsData: Array<Omit<WarehouseProduct, 'id' | 'createdAt'>>
  ): WarehouseProduct[] {
    if (guardOfflineMutation('Ombor mahsulotlarini import qilish')) return [];
    if (!productsData || productsData.length === 0) return [];
    const existing = [...this.getWarehouseProducts()];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const created: WarehouseProduct[] = productsData.map((data, idx) => {
      const id = `wh_${nowMs}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
      const initDate = data.intakeDate || nowIso.slice(0, 10);
      const initPieces = data.totalPieces || 0;
      const initLog: WarehouseStockChangeLog = {
        id: `whlog_init_${id}`,
        timestamp: nowIso,
        dateStr: initDate,
        author: data.createdBy || 'adminc',
        changeType: 'initial_intake',
        previousPieces: 0,
        newPieces: initPieces,
        deltaPieces: initPieces,
        previousInitialPieces: 0,
        newInitialPieces: initPieces,
        unit:
          data.intakeUnitType === 'package' && data.packageUnitName
            ? data.packageUnitName
            : data.pieceUnitName || 'dona',
        quantityInUnit: data.intakeQuantity,
        note: data.notes || "Excel (.xlsx) orqali bazaga dastlabki kiritilgan qoldiq",
      };
      return {
        ...data,
        currency: 'USD',
        id,
        createdAt: nowIso,
        initialIntakeDate: initDate,
        initialIntakeUnitType: data.intakeUnitType,
        initialIntakeQuantity: data.intakeQuantity,
        initialTotalPieces: initPieces,
        initialTotalVolume: data.totalVolume,
        initialEditCount: 0,
        stockHistory: [initLog],
      };
    });

    const combined = [...created, ...existing];
    this.saveWarehouseProducts(combined);
    const createdIds = new Set(created.map((c) => c.id));
    return this.getWarehouseProducts().filter((p) => createdIds.has(p.id));
  }

  public updateWarehouseProduct(
    id: string,
    productData: Omit<WarehouseProduct, 'id' | 'createdAt'>,
    author: string = 'adminc'
  ): WarehouseProduct | null {
    if (guardOfflineMutation('Ombor mahsulotini tahrirlash')) return null;
    const products = [...this.getWarehouseProducts()];
    const index = products.findIndex((p) => p.id === id);
    if (index === -1) return null;

    const existing = products[index];
    const nowIso = new Date().toISOString();

    const oldIntakePieces =
      existing.intakeUnitType === 'package' &&
      existing.packageUnitName &&
      (existing.piecesPerPackage || 1) > 1
        ? (existing.intakeQuantity ?? 0) * (existing.piecesPerPackage || 1)
        : existing.intakeQuantity !== undefined
        ? existing.intakeQuantity
        : existing.totalPieces ?? 0;

    const oldInitialPieces =
      existing.initialTotalPieces !== undefined && existing.initialTotalPieces >= 0
        ? existing.initialTotalPieces
        : oldIntakePieces;

    const newIntakePieces =
      productData.intakeUnitType === 'package' &&
      productData.packageUnitName &&
      (productData.piecesPerPackage || 1) > 1
        ? (productData.intakeQuantity || 0) * (productData.piecesPerPackage || 1)
        : productData.intakeQuantity || 0;

    const nextInitialPieces = newIntakePieces;
    const nextInitialVolume =
      Math.round(
        nextInitialPieces * (productData.volumePerPiece || existing.volumePerPiece || 1) * 100
      ) / 100;
    const nextInitialDate =
      productData.intakeDate ||
      existing.initialIntakeDate ||
      existing.intakeDate ||
      (existing.createdAt ? existing.createdAt.slice(0, 10) : nowIso.slice(0, 10));
    const nextInitialUnitType = productData.intakeUnitType || 'piece';
    const nextInitialQty = productData.intakeQuantity;

    const nextHistory: WarehouseStockChangeLog[] = Array.isArray(existing.stockHistory)
      ? [...existing.stockHistory]
      : [];
    let nextEditCount = existing.initialEditCount || 0;

    const isIntakeChanged = oldInitialPieces !== nextInitialPieces;
    const isRemainingPiecesChanged = (existing.totalPieces || 0) !== (productData.totalPieces || 0);

    if (isIntakeChanged || isRemainingPiecesChanged) {
      nextEditCount += 1;
      const deltaInitial = Math.round((nextInitialPieces - oldInitialPieces) * 100) / 100;
      const deltaRemaining = Math.round(((productData.totalPieces || 0) - (existing.totalPieces || 0)) * 100) / 100;
      const changeLog: WarehouseStockChangeLog = {
        id: `whlog_edit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        dateStr: nowIso.slice(0, 10),
        author: author || productData.createdBy || 'adminc',
        changeType: isIntakeChanged ? 'initial_edit' : 'manual_adjustment',
        previousPieces: isIntakeChanged ? oldInitialPieces : existing.totalPieces || 0,
        newPieces: isIntakeChanged ? nextInitialPieces : productData.totalPieces || 0,
        deltaPieces: isIntakeChanged ? deltaInitial : deltaRemaining,
        previousInitialPieces: oldInitialPieces,
        newInitialPieces: nextInitialPieces,
        unit:
          productData.intakeUnitType === 'package' && productData.packageUnitName
            ? productData.packageUnitName
            : productData.pieceUnitName || 'dona',
        quantityInUnit: productData.intakeQuantity,
        note: isIntakeChanged
          ? `Bazaga kiritilgandagi dastlabki soni (bosh qoldiq) o'zgartirildi: ${oldInitialPieces} donadan ${nextInitialPieces} donaga (${deltaInitial >= 0 ? '+' : ''}${deltaInitial} dona). Hozirgi qoldiq: ${existing.totalPieces} -> ${productData.totalPieces} dona${productData.notes && productData.notes !== existing.notes ? `. Izoh: ${productData.notes}` : ''}`
          : `Ombordagi qoldiq bevosita tahrirlandi: ${existing.totalPieces} donadan ${productData.totalPieces} donaga (${deltaRemaining >= 0 ? '+' : ''}${deltaRemaining} dona)${productData.notes && productData.notes !== existing.notes ? `. Izoh: ${productData.notes}` : ''}`,
      };
      nextHistory.unshift(changeLog);
    }

    const updatedProduct: WarehouseProduct = {
      ...existing,
      ...productData,
      id: existing.id,
      createdAt: existing.createdAt,
      currency: 'USD',
      productGroup:
        productData.productGroup !== undefined
          ? productData.productGroup.trim() || undefined
          : existing.productGroup,
      secondaryName:
        productData.secondaryName !== undefined
          ? productData.secondaryName.trim() || undefined
          : existing.secondaryName,
      initialIntakeDate: nextInitialDate,
      initialIntakeUnitType: nextInitialUnitType,
      initialIntakeQuantity: nextInitialQty,
      initialTotalPieces: nextInitialPieces,
      initialTotalVolume: nextInitialVolume,
      initialEditCount: nextEditCount,
      stockHistory: nextHistory,
    };
    (updatedProduct as any).updatedAt = nowIso;
    products[index] = updatedProduct;
    this.saveWarehouseProducts(products);
    return this.getWarehouseProducts().find((p) => p.id === existing.id) || updatedProduct;
  }

  public updateWarehouseSecondaryNames(
    updates: Array<{ id: string; secondaryName: string }>
  ): WarehouseProduct[] {
    if (guardOfflineMutation('Ikkilamchi nomlarni saqlash')) return [];
    if (!Array.isArray(updates) || updates.length === 0) return [];
    const products = [...this.getWarehouseProducts()];
    const updateMap = new Map<string, string>();
    updates.forEach((u) => {
      if (u && u.id) {
        updateMap.set(u.id, (u.secondaryName || '').replace(/\s+/g, ' ').trim());
      }
    });
    const nowIso = new Date().toISOString();
    const changedProducts: WarehouseProduct[] = [];

    const nextProducts = products.map((p) => {
      if (!updateMap.has(p.id)) return p;
      const nextSec = updateMap.get(p.id) || '';
      const prevSec = (p.secondaryName || '').replace(/\s+/g, ' ').trim();
      if (nextSec === prevSec) return p;
      const updated: WarehouseProduct = {
        ...p,
        secondaryName: nextSec || undefined,
      };
      (updated as any).updatedAt = nowIso;
      changedProducts.push(updated);
      return updated;
    });

    if (changedProducts.length > 0) {
      this.saveWarehouseProducts(nextProducts);
    }
    return changedProducts;
  }

  public bulkUpdateWarehouseProducts(
    ids: string[],
    patch: { productGroup?: string; brand?: string }
  ): WarehouseProduct[] {
    if (guardOfflineMutation('Mahsulotlarni guruhlab tahrirlash')) return [];
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const hasGroup = patch.productGroup !== undefined;
    const hasBrand = patch.brand !== undefined;
    if (!hasGroup && !hasBrand) return [];

    const idSet = new Set(ids);
    const products = [...this.getWarehouseProducts()];
    const nowIso = new Date().toISOString();
    const changedProducts: WarehouseProduct[] = [];

    const nextProducts = products.map((p) => {
      if (!idSet.has(p.id)) return p;
      const nextGroup = hasGroup ? (patch.productGroup || '').replace(/\s+/g, ' ').trim() : p.productGroup;
      const nextBrand = hasBrand ? (patch.brand || '').replace(/\s+/g, ' ').trim() : p.brand;
      const groupChanged = hasGroup && (nextGroup || '') !== (p.productGroup || '').trim();
      const brandChanged = hasBrand && Boolean(nextBrand) && nextBrand !== (p.brand || '').trim();
      if (!groupChanged && !brandChanged) return p;

      const updated: WarehouseProduct = {
        ...p,
        ...(hasGroup ? { productGroup: nextGroup || undefined } : {}),
        ...(brandChanged && nextBrand ? { brand: nextBrand } : {}),
      };
      (updated as any).updatedAt = nowIso;
      changedProducts.push(updated);
      return updated;
    });

    if (changedProducts.length > 0) {
      this.saveWarehouseProducts(nextProducts);
    }
    return changedProducts;
  }

  public bulkUpdateClients(
    ids: string[],
    patch: {
      assignedAgent?: string;
      businessType?: string;
      region?: string;
      district?: string;
    },
    author: string = 'adminc'
  ): Client[] {
    if (guardOfflineMutation('Mijozlarni guruhlab tahrirlash')) return [];
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const changedClients: Client[] = [];
    const nowIso = new Date().toISOString();

    for (const id of ids) {
      const existing = this.getClientById(id);
      if (!existing) continue;
      const updates: Partial<Omit<Client, 'id'>> = {};
      if (patch.assignedAgent !== undefined && patch.assignedAgent.trim()) {
        updates.assignedAgent = patch.assignedAgent.trim();
      }
      if (patch.businessType !== undefined) {
        updates.businessType = patch.businessType.trim();
      }
      if (patch.region !== undefined) {
        updates.region = patch.region.trim();
      }
      if (patch.district !== undefined) {
        updates.district = patch.district.trim();
      }
      if (Object.keys(updates).length === 0) continue;

      if (updates.region !== undefined || updates.district !== undefined) {
        const nextReg = updates.region !== undefined ? updates.region : existing.region || '';
        const nextDist = updates.district !== undefined ? updates.district : existing.district || '';
        const nextLandmark = existing.landmark || '';
        updates.address = [nextReg, nextDist, nextLandmark].filter(Boolean).join(', ') || existing.address;
      }
      updates.updatedAt = nowIso;
      const updated = this.updateClient(id, updates);
      if (updated) {
        changedClients.push(updated);
      }
    }
    void author;
    return changedClients;
  }

  public updateWarehouseInitialStock(
    id: string,
    params: {
      newInitialQuantity: number;
      newInitialUnitType: 'package' | 'piece';
      newInitialDate?: string;
      note?: string;
      oldInitialPiecesOverride?: number;
      netSoldPiecesUpToToday?: number;
    },
    author: string = 'adminc'
  ): WarehouseProduct | null {
    if (guardOfflineMutation('Bosh qoldiqni tahrirlash')) return null;
    const products = [...this.getWarehouseProducts()];
    const index = products.findIndex((p) => p.id === id);
    if (index === -1) return null;

    const existing = products[index];
    const nowIso = new Date().toISOString();
    const hasPkg = Boolean(
      existing.packageUnitName &&
        existing.packageUnitName.trim() &&
        (existing.piecesPerPackage || 1) > 1
    );
    const piecesPerPkg = hasPkg ? existing.piecesPerPackage || 1 : 1;
    const unitType: 'package' | 'piece' = hasPkg ? params.newInitialUnitType : 'piece';
    const cleanQty = Math.max(0, Math.round((Number(params.newInitialQuantity) || 0) * 100) / 100);
    const newInitialPieces =
      unitType === 'package'
        ? Math.max(0, Math.round(cleanQty * piecesPerPkg * 100) / 100)
        : cleanQty;
    const volPerPiece = existing.volumePerPiece || 1;
    const newInitialVolume = Math.round(newInitialPieces * volPerPiece * 100) / 100;

    const oldIntakePieces =
      existing.intakeUnitType === 'package' && hasPkg
        ? (existing.intakeQuantity ?? 0) * piecesPerPkg
        : existing.intakeQuantity !== undefined
        ? existing.intakeQuantity
        : existing.totalPieces ?? 0;

    const oldInitialPieces =
      params.oldInitialPiecesOverride !== undefined && params.oldInitialPiecesOverride >= 0
        ? params.oldInitialPiecesOverride
        : existing.initialTotalPieces !== undefined && existing.initialTotalPieces >= 0
        ? existing.initialTotalPieces
        : Math.max(oldIntakePieces, existing.totalPieces || 0);

    const deltaInitialPieces = Math.round((newInitialPieces - oldInitialPieces) * 100) / 100;

    const existingRestockedPieces = Array.isArray(existing.stockHistory)
      ? Math.round(
          existing.stockHistory
            .filter((h) => h && h.changeType === 'restock_intake')
            .reduce((sum, h) => sum + Math.max(0, Number(h.deltaPieces) || 0), 0) * 100
        ) / 100
      : 0;

    // Bugungi kungacha bo'lgan amallar (sotilgan - qaytarilgan) va yangi kirimlar shu bosh qoldiqqa asosan bo'ladi:
    // Hozirgi qoldiq = Yangi bosh qoldiq + Yangi kelganlar - (bugungi kungacha sof sotilganlar)
    const netSoldUpToToday =
      params.netSoldPiecesUpToToday !== undefined
        ? params.netSoldPiecesUpToToday
        : Math.max(
            0,
            Math.round((oldInitialPieces + existingRestockedPieces - (existing.totalPieces || 0)) * 100) / 100
          );

    const newCurrentPieces = Math.max(
      0,
      Math.round((newInitialPieces + existingRestockedPieces - netSoldUpToToday) * 100) / 100
    );
    const newCurrentVolume = Math.round(newCurrentPieces * volPerPiece * 100) / 100;

    const costPerPiece =
      (existing.price || 0) > 0
        ? existing.pricingUnitType === 'package' && hasPkg
          ? (existing.price || 0) / piecesPerPkg
          : existing.price || 0
        : 0;
    const newTotalSum = Math.round(newCurrentPieces * costPerPiece * 100) / 100;

    const nextHistory: WarehouseStockChangeLog[] = Array.isArray(existing.stockHistory)
      ? [...existing.stockHistory]
      : [];

    const unitLabel =
      unitType === 'package' && existing.packageUnitName
        ? existing.packageUnitName
        : existing.pieceUnitName || 'dona';

    const changeLog: WarehouseStockChangeLog = {
      id: `whlog_edit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      dateStr: nowIso.slice(0, 10),
      author: author || existing.createdBy || 'adminc',
      changeType: 'initial_edit',
      previousPieces: oldInitialPieces,
      newPieces: newInitialPieces,
      deltaPieces: deltaInitialPieces,
      previousInitialPieces: oldInitialPieces,
      newInitialPieces: newInitialPieces,
      unit: unitLabel,
      quantityInUnit: cleanQty,
      note: `Bazaga kiritilgandagi dastlabki soni (bosh qoldiq) o'zgartirildi: ${oldInitialPieces} donadan ${newInitialPieces} donaga (${deltaInitialPieces >= 0 ? '+' : ''}${deltaInitialPieces} dona).${existingRestockedPieces > 0 ? ` Yangi kelganlar: +${existingRestockedPieces} dona.` : ''} Bugungi kungacha amallar: -${netSoldUpToToday} dona -> Hozirgi qoldiq: ${existing.totalPieces} donadan ${newCurrentPieces} donaga o'zgardi.${params.note ? ` Izoh: ${params.note}` : ''}`,
    };

    nextHistory.unshift(changeLog);

    const effectiveInitDate =
      params.newInitialDate ||
      existing.initialIntakeDate ||
      existing.intakeDate ||
      (existing.createdAt ? existing.createdAt.slice(0, 10) : nowIso.slice(0, 10));

    const updatedProduct: WarehouseProduct = {
      ...existing,
      intakeDate: effectiveInitDate,
      intakeUnitType: unitType,
      intakeQuantity: cleanQty,
      initialIntakeDate: effectiveInitDate,
      initialIntakeUnitType: unitType,
      initialIntakeQuantity: cleanQty,
      initialTotalPieces: newInitialPieces,
      initialTotalVolume: newInitialVolume,
      totalPieces: newCurrentPieces,
      totalVolume: newCurrentVolume,
      totalSum: costPerPiece > 0 || newCurrentPieces === 0 ? newTotalSum : existing.totalSum,
      initialEditCount: (existing.initialEditCount || 0) + 1,
      stockHistory: nextHistory,
    };
    (updatedProduct as any).updatedAt = nowIso;

    products[index] = updatedProduct;
    this.saveWarehouseProducts(products);
    return updatedProduct;
  }

  public addWarehouseProductRestock(
    id: string,
    params: {
      quantity: number;
      unitType: 'package' | 'piece';
      intakeDate?: string;
      note?: string;
      baseInitialPiecesOverride?: number;
      currentPiecesOverride?: number;
    },
    author: string = 'adminc'
  ): WarehouseProduct | null {
    if (guardOfflineMutation("Omborga kirim qo'shish")) return null;
    const products = [...this.getWarehouseProducts()];
    const index = products.findIndex((p) => p.id === id);
    if (index === -1) return null;

    const existing = products[index];
    const parsedNum = Number(params.quantity);
    if (isNaN(parsedNum) || parsedNum < 0) return null;
    const cleanQty = Math.round(parsedNum * 100) / 100;

    const now = new Date();
    const nowIso = now.toISOString();
    const localTodayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const effectiveDate =
      params.intakeDate && /^\d{4}-\d{2}-\d{2}$/.test(params.intakeDate.trim())
        ? params.intakeDate.trim()
        : localTodayYmd;
    const eventTimestamp =
      effectiveDate === localTodayYmd ? nowIso : `${effectiveDate}T12:00:00.000Z`;

    const hasPkg = Boolean(
      existing.packageUnitName &&
        existing.packageUnitName.trim() &&
        (existing.piecesPerPackage || 1) > 1
    );
    const piecesPerPkg = hasPkg ? existing.piecesPerPackage || 1 : 1;
    const unitType: 'package' | 'piece' = hasPkg ? params.unitType : 'piece';

    const addedPieces =
      unitType === 'package'
        ? Math.round(cleanQty * piecesPerPkg * 100) / 100
        : cleanQty;
    if (addedPieces < 0) return null;

    const volPerPiece = existing.volumePerPiece || 1;
    const prevCurrentPieces =
      params.currentPiecesOverride !== undefined && params.currentPiecesOverride >= 0
        ? Math.round(params.currentPiecesOverride * 100) / 100
        : Math.max(0, Math.round((Number(existing.totalPieces) || 0) * 100) / 100);
    const newCurrentPieces = Math.round((prevCurrentPieces + addedPieces) * 100) / 100;
    const newCurrentVolume = Math.round(newCurrentPieces * volPerPiece * 100) / 100;

    // Preserve initialTotalPieces before adding restock so historical initial stock never inflates
    const existingInitialPieces =
      params.baseInitialPiecesOverride !== undefined && params.baseInitialPiecesOverride >= 0
        ? params.baseInitialPiecesOverride
        : existing.initialTotalPieces !== undefined && existing.initialTotalPieces >= 0
        ? existing.initialTotalPieces
        : existing.intakeUnitType === 'package' && hasPkg
        ? Math.max(prevCurrentPieces, (existing.intakeQuantity || 0) * piecesPerPkg)
        : Math.max(prevCurrentPieces, existing.intakeQuantity || 0);

    const costPerPiece =
      (existing.price || 0) > 0
        ? existing.pricingUnitType === 'package' && hasPkg
          ? (existing.price || 0) / piecesPerPkg
          : existing.price || 0
        : 0;
    const newTotalSum =
      costPerPiece > 0
        ? Math.round(newCurrentPieces * costPerPiece * 100) / 100
        : existing.totalSum || 0;

    const unitLabel =
      unitType === 'package' && existing.packageUnitName
        ? existing.packageUnitName
        : existing.pieceUnitName || 'dona';

    const nextHistory: WarehouseStockChangeLog[] = Array.isArray(existing.stockHistory)
      ? [...existing.stockHistory]
      : [];

    const restockLog: WarehouseStockChangeLog = {
      id: `whlog_restock_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: eventTimestamp,
      dateStr: effectiveDate,
      author: author || 'adminc',
      changeType: 'restock_intake',
      previousPieces: prevCurrentPieces,
      newPieces: newCurrentPieces,
      deltaPieces: addedPieces,
      unit: unitLabel,
      quantityInUnit: cleanQty,
      note: `Omborga yangi keldi (kirim): +${cleanQty} ${unitLabel}${
        unitType === 'package' ? ` (+${addedPieces} ${existing.pieceUnitName || 'dona'})` : ''
      }. Qoldiq: ${prevCurrentPieces} → ${newCurrentPieces} dona.${
        params.note && params.note.trim() ? ` Izoh: ${params.note.trim()}` : ''
      }`,
    };

    nextHistory.unshift(restockLog);

    const updatedProduct: WarehouseProduct = {
      ...existing,
      initialTotalPieces: existingInitialPieces,
      initialTotalVolume: Math.round(existingInitialPieces * volPerPiece * 100) / 100,
      totalPieces: newCurrentPieces,
      totalVolume: newCurrentVolume,
      totalSum: newTotalSum,
      stockHistory: nextHistory,
    };
    (updatedProduct as any).updatedAt = nowIso;

    products[index] = updatedProduct;
    this.saveWarehouseProducts(products);
    return updatedProduct;
  }

  public updateWarehouseProductRestock(
    id: string,
    restockLogId: string,
    params: {
      quantity: number;
      unitType: 'package' | 'piece';
      intakeDate: string;
      note?: string;
      baseInitialPiecesOverride?: number;
      netSoldPiecesUpToToday?: number;
      currentPiecesOverride?: number;
    },
    author: string = 'adminc'
  ): {
    updatedProduct: WarehouseProduct;
    oldPieces: number;
    newPieces: number;
    oldDate: string;
    newDate: string;
  } | null {
    if (guardOfflineMutation('Kirim yozuvini tahrirlash')) return null;
    const products = [...this.getWarehouseProducts()];
    const index = products.findIndex((p) => p.id === id);
    if (index === -1) return null;

    const existing = products[index];
    const parsedNum = Number(params.quantity);
    if (isNaN(parsedNum) || parsedNum < 0) return null;
    const cleanQty = Math.round(parsedNum * 100) / 100;

    const history: WarehouseStockChangeLog[] = Array.isArray(existing.stockHistory)
      ? existing.stockHistory.map((h) => ({ ...h }))
      : [];
    const targetIdx = history.findIndex(
      (h) => h && h.id === restockLogId && h.changeType === 'restock_intake'
    );
    if (targetIdx === -1) return null;

    const targetLog = history[targetIdx];
    const now = new Date();
    const nowIso = now.toISOString();
    const localTodayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const oldDate =
      targetLog.dateStr ||
      (targetLog.timestamp ? targetLog.timestamp.slice(0, 10) : localTodayYmd);
    const effectiveDate =
      params.intakeDate && /^\d{4}-\d{2}-\d{2}$/.test(params.intakeDate.trim())
        ? params.intakeDate.trim()
        : oldDate;

    const timeSuffix =
      effectiveDate === oldDate && targetLog.timestamp && targetLog.timestamp.includes('T')
        ? targetLog.timestamp.slice(10)
        : effectiveDate === localTodayYmd
        ? nowIso.slice(10)
        : 'T12:00:00.000Z';
    const eventTimestamp = `${effectiveDate}${timeSuffix}`;

    const hasPkg = Boolean(
      existing.packageUnitName &&
        existing.packageUnitName.trim() &&
        (existing.piecesPerPackage || 1) > 1
    );
    const piecesPerPkg = hasPkg ? existing.piecesPerPackage || 1 : 1;
    const unitType: 'package' | 'piece' = hasPkg ? params.unitType : 'piece';

    const oldPieces = Math.max(0, Math.round((Number(targetLog.deltaPieces) || 0) * 100) / 100);
    const newPieces =
      unitType === 'package'
        ? Math.round(cleanQty * piecesPerPkg * 100) / 100
        : cleanQty;
    const piecesDeltaDiff = Math.round((newPieces - oldPieces) * 100) / 100;

    const unitLabel =
      unitType === 'package' && existing.packageUnitName
        ? existing.packageUnitName
        : existing.pieceUnitName || 'dona';

    const prevCurrentPieces =
      params.currentPiecesOverride !== undefined && params.currentPiecesOverride >= 0
        ? Math.round(params.currentPiecesOverride * 100) / 100
        : Math.max(0, Math.round((Number(existing.totalPieces) || 0) * 100) / 100);

    const existingInitialPieces =
      params.baseInitialPiecesOverride !== undefined && params.baseInitialPiecesOverride >= 0
        ? params.baseInitialPiecesOverride
        : existing.initialTotalPieces !== undefined && existing.initialTotalPieces >= 0
        ? existing.initialTotalPieces
        : prevCurrentPieces;

    const cleanCustomNote = params.note ? params.note.trim() : '';
    const updatedTargetNewPieces = Math.max(
      0,
      Math.round(((Number(targetLog.previousPieces) || 0) + newPieces) * 100) / 100
    );

    history[targetIdx] = {
      ...targetLog,
      timestamp: eventTimestamp,
      dateStr: effectiveDate,
      deltaPieces: newPieces,
      newPieces: updatedTargetNewPieces,
      unit: unitLabel,
      quantityInUnit: cleanQty,
      author: targetLog.author || author || 'adminc',
      note: `Omborga yangi keldi (kirim): +${cleanQty} ${unitLabel}${
        unitType === 'package' ? ` (+${newPieces} ${existing.pieceUnitName || 'dona'})` : ''
      } [Tahrirlandi: ${oldPieces} → ${newPieces} dona, ${author || 'adminc'}].${
        cleanCustomNote ? ` Izoh: ${cleanCustomNote}` : ''
      }`,
    };

    const totalRestockedAfter = Math.round(
      history
        .filter((h) => h && h.changeType === 'restock_intake')
        .reduce((sum, h) => sum + Math.max(0, Number(h.deltaPieces) || 0), 0) * 100
    ) / 100;

    const newCurrentPieces =
      params.baseInitialPiecesOverride !== undefined &&
      params.netSoldPiecesUpToToday !== undefined
        ? Math.max(
            0,
            Math.round(
              (existingInitialPieces + totalRestockedAfter - params.netSoldPiecesUpToToday) * 100
            ) / 100
          )
        : Math.max(0, Math.round((prevCurrentPieces + piecesDeltaDiff) * 100) / 100);

    const volPerPiece = existing.volumePerPiece || 1;
    const newCurrentVolume = Math.round(newCurrentPieces * volPerPiece * 100) / 100;

    const costPerPiece =
      (existing.price || 0) > 0
        ? existing.pricingUnitType === 'package' && hasPkg
          ? (existing.price || 0) / piecesPerPkg
          : existing.price || 0
        : 0;
    const newTotalSum =
      costPerPiece > 0
        ? Math.round(newCurrentPieces * costPerPiece * 100) / 100
        : existing.totalSum || 0;

    const updatedProduct: WarehouseProduct = {
      ...existing,
      initialTotalPieces: existingInitialPieces,
      initialTotalVolume: Math.round(existingInitialPieces * volPerPiece * 100) / 100,
      totalPieces: newCurrentPieces,
      totalVolume: newCurrentVolume,
      totalSum: newTotalSum,
      stockHistory: history,
    };
    (updatedProduct as any).updatedAt = nowIso;

    products[index] = updatedProduct;
    this.saveWarehouseProducts(products);

    return {
      updatedProduct,
      oldPieces,
      newPieces,
      oldDate,
      newDate: effectiveDate,
    };
  }

  public deleteWarehouseProduct(id: string): void {
    if (guardOfflineMutation("Ombor mahsulotini o'chirish")) return;
    markWarehouseProductAsDeleted(id);
    try {
      const raw = localStorage.getItem(WAREHOUSE_KEY);
      const currentList: WarehouseProduct[] = raw ? JSON.parse(raw) : this.getWarehouseProducts();
      const deletedIds = getDeletedWarehouseIds();
      const updated = currentList.filter((p) => p && p.id !== id && !deletedIds.has(p.id));
      this.warehouseCache = updated;
      localStorage.setItem(WAREHOUSE_KEY, JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to delete warehouse product from localStorage:', e);
    }
    this.notify();
  }

  // ==========================================
  // SEPARATE ZAKUP INTAKES DATABASE (Asosiy ombor zaxirasiga ta'sir qilmaydi)
  // ==========================================
  public getZakupIntakes(): WarehouseZakupIntake[] {
    if (typeof window === 'undefined') return [];
    if (this.zakupIntakesCache) return this.zakupIntakesCache;
    try {
      const raw = localStorage.getItem(ZAKUP_INTAKES_KEY);
      if (!raw) {
        this.zakupIntakesCache = [];
        return [];
      }
      const deletedIds = getDeletedZakupIds();
      const parsed = JSON.parse(raw);
      const list: WarehouseZakupIntake[] = Array.isArray(parsed)
        ? parsed
            .filter(
              (z): z is WarehouseZakupIntake =>
                Boolean(z && typeof z === 'object' && z.id && !deletedIds.has(z.id) && !isLegacyWipedRecord(z.id))
            )
            .map((z) => {
              const qty = Math.max(0, Number(z.quantity) || 0);
              const price = Math.max(0, Number(z.purchasePrice) || 0);
              const totalPieces = Math.max(0, Number(z.totalPieces) || qty);
              const totalSum =
                Number.isFinite(Number(z.totalSum)) && Number(z.totalSum) >= 0
                  ? Math.round(Number(z.totalSum) * 100) / 100
                  : Math.round(qty * price * 100) / 100;
              return {
                ...z,
                unitType: (z.unitType === 'package' ? 'package' : 'piece') as 'package' | 'piece',
                unitLabel: String(z.unitLabel || z.pieceUnitName || 'dona'),
                quantity: qty,
                totalPieces,
                currency: String(z.currency || 'USD'),
                purchasePrice: Math.round(price * 100) / 100,
                totalSum,
                intakeDate: toLocalDateKey(z.intakeDate) || toLocalDateKey(z.createdAt) || toLocalDateKey(new Date()),
                supplierName: z.supplierName ? String(z.supplierName).trim() : undefined,
              };
            })
            .sort((a, b) => {
              if (b.intakeDate !== a.intakeDate) return b.intakeDate.localeCompare(a.intakeDate);
              return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
            })
        : [];
      this.zakupIntakesCache = list;
      return list;
    } catch {
      this.zakupIntakesCache = [];
      return [];
    }
  }

  public saveZakupIntakes(items: WarehouseZakupIntake[]): void {
    if (isOfflineNow()) return;
    const deletedIds = getDeletedZakupIds();
    const cleaned = Array.isArray(items)
      ? items
          .filter(
            (z): z is WarehouseZakupIntake =>
              Boolean(z && typeof z === 'object' && z.id && !deletedIds.has(z.id) && !isLegacyWipedRecord(z.id))
          )
          .sort((a, b) => {
            if (b.intakeDate !== a.intakeDate) return b.intakeDate.localeCompare(a.intakeDate);
            return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
          })
      : [];
    this.zakupIntakesCache = cleaned;
    this.safeSetLocalStorageItem(ZAKUP_INTAKES_KEY, JSON.stringify(cleaned));
    this.notify();
  }

  public addZakupIntake(
    data: {
      product: WarehouseProduct;
      quantity: number;
      unitType: 'package' | 'piece';
      purchasePrice: number;
      intakeDate: string;
      supplierName?: string;
      note?: string;
      restockLogId?: string;
    },
    author: string
  ): WarehouseZakupIntake {
    const nowIso = new Date().toISOString();
    if (guardOfflineMutation("Zakup kirim qo'shish")) {
      return {
        id: '',
        warehouseProductId: data.product.id,
        brand: data.product.brand || 'Umumiy',
        productName: data.product.name,
        mark1: data.product.mark1 || '',
        unitType: data.unitType,
        unitLabel: data.product.pieceUnitName || 'dona',
        pieceUnitName: data.product.pieceUnitName || 'dona',
        piecesPerPackage: data.product.piecesPerPackage || 1,
        quantity: 0,
        totalPieces: 0,
        currency: data.product.currency || 'USD',
        purchasePrice: 0,
        totalSum: 0,
        intakeDate: data.intakeDate,
        createdBy: author || 'adminc',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }
    const hasPkg = Boolean(
      data.product.packageUnitName &&
        data.product.packageUnitName.trim() &&
        (data.product.piecesPerPackage || 1) > 1
    );
    const piecesPerPkg = hasPkg && data.product.piecesPerPackage ? data.product.piecesPerPackage : 1;
    const unitType: 'package' | 'piece' = hasPkg && data.unitType === 'package' ? 'package' : 'piece';
    const unitLabel =
      unitType === 'package' && data.product.packageUnitName
        ? data.product.packageUnitName.trim()
        : data.product.pieceUnitName || 'dona';
    const quantity = Math.max(0, Math.round((Number(data.quantity) || 0) * 100) / 100);
    const totalPieces =
      unitType === 'package'
        ? Math.round(quantity * piecesPerPkg * 100) / 100
        : quantity;
    const purchasePrice = Math.max(0, Math.round((Number(data.purchasePrice) || 0) * 100) / 100);
    const totalSum = Math.round(quantity * purchasePrice * 100) / 100;
    const intakeDate = toLocalDateKey(data.intakeDate) || toLocalDateKey(nowIso);
    const cleanSupplier = data.supplierName ? String(data.supplierName).replace(/\s+/g, ' ').trim() : '';

    const record: WarehouseZakupIntake = {
      id: `zakup_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      warehouseProductId: data.product.id,
      brand: data.product.brand || 'Umumiy',
      productName: data.product.name,
      mark1: data.product.mark1 || '',
      unitType,
      unitLabel,
      pieceUnitName: data.product.pieceUnitName || 'dona',
      piecesPerPackage: piecesPerPkg,
      quantity,
      totalPieces,
      currency: data.product.currency || 'USD',
      purchasePrice,
      totalSum,
      intakeDate,
      ...(cleanSupplier ? { supplierName: cleanSupplier } : {}),
      note: data.note?.trim() || undefined,
      ...(data.restockLogId ? { restockLogId: data.restockLogId } : {}),
      createdBy: author || 'adminc',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const existing = this.getZakupIntakes();
    this.saveZakupIntakes([record, ...existing]);
    return record;
  }

  public updateZakupIntake(
    id: string,
    params: {
      quantity: number;
      unitType: 'package' | 'piece';
      purchasePrice: number;
      intakeDate: string;
      supplierName?: string;
      note?: string;
    },
    author: string = 'adminc',
    options?: { skipWarehouseSync?: boolean }
  ): {
    oldZakup: WarehouseZakupIntake;
    updatedZakup: WarehouseZakupIntake;
    updatedProduct: WarehouseProduct | null;
  } | null {
    if (guardOfflineMutation('Zakup kirimini tahrirlash')) return null;
    if (!id) return null;
    const allZakup = [...this.getZakupIntakes()];
    const idx = allZakup.findIndex((z) => z.id === id);
    if (idx === -1) return null;

    const oldZakup = { ...allZakup[idx] };
    const nowIso = new Date().toISOString();
    const warehouseProduct = this.getWarehouseProducts().find(
      (p) => p.id === oldZakup.warehouseProductId
    );

    const hasPkg = warehouseProduct
      ? Boolean(
          warehouseProduct.packageUnitName &&
            warehouseProduct.packageUnitName.trim() &&
            (warehouseProduct.piecesPerPackage || 1) > 1
        )
      : Boolean((oldZakup.piecesPerPackage || 1) > 1);
    const piecesPerPkg = warehouseProduct
      ? hasPkg && warehouseProduct.piecesPerPackage
        ? warehouseProduct.piecesPerPackage
        : 1
      : hasPkg && oldZakup.piecesPerPackage
      ? oldZakup.piecesPerPackage
      : 1;

    const unitType: 'package' | 'piece' = hasPkg && params.unitType === 'package' ? 'package' : 'piece';
    const unitLabel = warehouseProduct
      ? unitType === 'package' && warehouseProduct.packageUnitName
        ? warehouseProduct.packageUnitName.trim()
        : warehouseProduct.pieceUnitName || 'dona'
      : unitType === 'package'
      ? oldZakup.unitType === 'package'
        ? oldZakup.unitLabel
        : 'korobka'
      : oldZakup.pieceUnitName || 'dona';

    const quantity = Math.max(0, Math.round((Number(params.quantity) || 0) * 100) / 100);
    const totalPieces =
      unitType === 'package' ? Math.round(quantity * piecesPerPkg * 100) / 100 : quantity;
    const purchasePrice = Math.max(0, Math.round((Number(params.purchasePrice) || 0) * 100) / 100);
    const totalSum = Math.round(quantity * purchasePrice * 100) / 100;
    const intakeDate = toLocalDateKey(params.intakeDate) || oldZakup.intakeDate || toLocalDateKey(nowIso);
    const cleanSupplier = params.supplierName ? String(params.supplierName).replace(/\s+/g, ' ').trim() : '';
    const cleanNote = params.note?.trim() || undefined;

    const updatedZakup: WarehouseZakupIntake = {
      ...oldZakup,
      brand: warehouseProduct?.brand || oldZakup.brand,
      productName: warehouseProduct?.name || oldZakup.productName,
      mark1: warehouseProduct?.mark1 ?? oldZakup.mark1,
      pieceUnitName: warehouseProduct?.pieceUnitName || oldZakup.pieceUnitName || 'dona',
      piecesPerPackage: piecesPerPkg,
      unitType,
      unitLabel,
      quantity,
      totalPieces,
      purchasePrice,
      totalSum,
      intakeDate,
      ...(cleanSupplier ? { supplierName: cleanSupplier } : { supplierName: undefined }),
      note: cleanNote,
      updatedAt: nowIso,
    };

    let updatedProduct: WarehouseProduct | null = null;
    if (!options?.skipWarehouseSync && warehouseProduct && Array.isArray(warehouseProduct.stockHistory)) {
      const matchedLog =
        (oldZakup.restockLogId
          ? warehouseProduct.stockHistory.find(
              (h) => h && h.id === oldZakup.restockLogId && h.changeType === 'restock_intake'
            )
          : undefined) ||
        warehouseProduct.stockHistory.find(
          (h) =>
            h &&
            h.changeType === 'restock_intake' &&
            (h.dateStr || (h.timestamp ? h.timestamp.slice(0, 10) : '')) === oldZakup.intakeDate &&
            Math.abs((Number(h.deltaPieces) || 0) - oldZakup.totalPieces) < 0.01 &&
            (h.note || '').includes('[Zakup:')
        );

      if (matchedLog) {
        updatedZakup.restockLogId = matchedLog.id;
        const formattedPrice = `${purchasePrice.toLocaleString('en-US', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        })} USD`;
        const zakupRestockNote = `[Zakup: ${formattedPrice} / ${unitLabel}${
          cleanSupplier ? ` | Yetkazib beruvchi: ${cleanSupplier}` : ''
        }]${cleanNote ? ` ${cleanNote}` : ''}`;

        const res = this.updateWarehouseProductRestock(
          warehouseProduct.id,
          matchedLog.id,
          {
            quantity,
            unitType,
            intakeDate,
            note: zakupRestockNote,
          },
          author
        );
        if (res) {
          updatedProduct = res.updatedProduct;
        }
      }
    }

    allZakup[idx] = updatedZakup;
    this.saveZakupIntakes(allZakup);

    return {
      oldZakup,
      updatedZakup,
      updatedProduct,
    };
  }

  public deleteZakupIntake(id: string): void {
    if (guardOfflineMutation("Zakup kirimini o'chirish")) return;
    if (!id) return;
    markZakupIntakeAsDeleted(id);
    try {
      const current = this.getZakupIntakes();
      const deletedIds = getDeletedZakupIds();
      const updated = current.filter((z) => z && z.id !== id && !deletedIds.has(z.id));
      this.zakupIntakesCache = updated;
      localStorage.setItem(ZAKUP_INTAKES_KEY, JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to delete zakup intake from localStorage:', e);
    }
    this.notify();
  }

  public deductProductFromWarehouse(
    warehouseId: string,
    quantity: number,
    unit: string
  ): void {
    if (guardOfflineMutation('Ombordan mahsulot chiqimi')) return;
    const warehouse = this.getWarehouseProducts();
    const found = warehouse.find((w) => w.id === warehouseId);
    if (!found) return;

    const piecesToDeduct = convertQuantityToPieces(found, Number(quantity) || 0, unit);
    const volToDeduct = piecesToDeduct * (found.volumePerPiece || 0);

    found.totalPieces = Math.max(0, Math.round((found.totalPieces - piecesToDeduct) * 100) / 100);
    found.totalVolume = Math.max(0, Math.round((found.totalVolume - volToDeduct) * 100) / 100);
    (found as any).updatedAt = new Date().toISOString();
    this.saveWarehouseProducts(warehouse);
  }

  public restoreProductToWarehouseStockOnly(
    warehouseId: string | undefined,
    quantity: number,
    unit: string,
    productName?: string
  ): void {
    if (guardOfflineMutation('Omborga mahsulot qaytarish')) return;
    const warehouse = this.getWarehouseProducts();
    let found = warehouseId ? warehouse.find((w) => w.id === warehouseId) : undefined;
    if (!found && productName) {
      found = warehouse.find((w) =>
        isMatchingWarehouseProduct(
          w,
          { id: '', name: productName, unit, quantity, unitPrice: 0, totalPrice: 0, warehouseId },
          warehouse
        )
      );
    }
    if (!found) return;

    const piecesToAdd = convertQuantityToPieces(found, Number(quantity) || 0, unit);
    const volToAdd = piecesToAdd * (found.volumePerPiece || 0);

    found.totalPieces = Math.max(0, Math.round(((found.totalPieces || 0) + piecesToAdd) * 100) / 100);
    found.totalVolume = Math.max(0, Math.round(((found.totalVolume || 0) + volToAdd) * 100) / 100);
    (found as any).updatedAt = new Date().toISOString();
    this.saveWarehouseProducts(warehouse);
  }

  public returnProductToWarehouse(
    item: {
      productId: string;
      name: string;
      unit: string;
      quantity: number;
      unitPrice?: number;
      warehouseId?: string;
    },
    author: string
  ): void {
    if (guardOfflineMutation('Omborga mahsulot qaytarish')) return;
    const warehouse = this.getWarehouseProducts();

    // Try finding warehouse product by warehouseId or strict product matcher
    let found = item.warehouseId ? warehouse.find((w) => w.id === item.warehouseId) : undefined;
    if (!found) {
      found = warehouse.find((w) =>
        isMatchingWarehouseProduct(
          w,
          {
            id: item.productId || '',
            name: item.name || '',
            unit: item.unit,
            quantity: item.quantity,
            unitPrice: item.unitPrice || 0,
            totalPrice: 0,
            warehouseId: item.warehouseId,
          },
          warehouse
        )
      );
    }

    const nowIso = new Date().toISOString();
    if (found) {
      const piecesToAdd = convertQuantityToPieces(found, Number(item.quantity) || 0, item.unit);
      const volToAdd = piecesToAdd * (found.volumePerPiece || 0);

      found.totalPieces = Math.max(0, Math.round(((found.totalPieces || 0) + piecesToAdd) * 100) / 100);
      found.totalVolume = Math.max(0, Math.round(((found.totalVolume || 0) + volToAdd) * 100) / 100);
      (found as any).updatedAt = nowIso;
      found.notes = `${found.notes ? found.notes + '; ' : ''}+${item.quantity} ${item.unit} qaytarildi (${author})`;
    } else {
      // Create new warehouse stock entry for the returned item
      const newWh: WarehouseProduct = {
        id: `wh_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        brand: 'Mijozdan qaytgan',
        name: item.name,
        mark1: 'Qaytarilgan',
        mark2: '',
        baseUnit: item.unit || 'dona',
        pieceUnitName: item.unit || 'dona',
        volumePerPiece: 1,
        packageUnitName: item.unit || 'dona',
        piecesPerPackage: 1,
        pricingUnitType: 'piece',
        currency: 'USD',
        price: item.unitPrice || 0,
        intakeDate: nowIso.slice(0, 10),
        intakeUnitType: 'piece',
        intakeQuantity: item.quantity,
        totalSum: Math.round((item.unitPrice || 0) * item.quantity),
        totalPieces: item.quantity,
        totalVolume: item.quantity,
        minSellingPricingUnitType: 'piece',
        minSellingPrice: item.unitPrice || 0,
        createdBy: author,
        createdAt: nowIso,
        updatedAt: nowIso,
        notes: `${author} tomonidan mijozdan qaytarib olindi`,
      } as any;
      warehouse.unshift(newWh);
    }

    this.saveWarehouseProducts(warehouse);
  }

  // ==========================================
  // MONTHLY DEBT RECOVERY PLANS (1 oylik reja)
  // ==========================================
  private buildDefaultDecadeTargets(totalTarget: number): MonthlyPlanDecadeTargets {
    const t = totalTarget > 0 ? totalTarget : 0;
    const d1 = Math.round((t / 3) * 100) / 100;
    const d2 = Math.round((t / 3) * 100) / 100;
    const d3 = Math.max(0, Math.round((t - d1 - d2) * 100) / 100);
    return {
      decade1: d1,
      decade2: d2,
      decade3: d3,
    };
  }

  private buildDefaultClientPlans(
    clients: Client[],
    initialClientDebts?: Record<string, number>
  ): MonthlyPlanClientItem[] {
    const items: MonthlyPlanClientItem[] = [];
    clients.forEach((c) => {
      const baseDebt =
        initialClientDebts && initialClientDebts[c.id] > 0
          ? initialClientDebts[c.id]
          : c.currentDebt > 0
          ? c.currentDebt
          : 0;
      if (baseDebt > 0) {
        const roundedDebt = Math.round(baseDebt * 100) / 100;
        const dec = this.buildDefaultDecadeTargets(roundedDebt);
        items.push({
          clientId: c.id,
          clientName: c.name,
          clientCode: c.region || '',
          clientPhone: c.phone,
          initialDebt: roundedDebt,
          targetAmount: roundedDebt,
          decade1: dec.decade1,
          decade2: dec.decade2,
          decade3: dec.decade3,
        });
      }
    });
    return items;
  }

  private isValidMonthlyPlanObject(p: any): p is MonthlyPlan {
    if (!p || typeof p !== 'object') return false;
    const id = typeof p.id === 'string' ? p.id : '';
    if (!id) return false;
    if (
      id === 'app_setting_agent_monthly_plan' ||
      id === 'shared_cloud_state_v1' ||
      id === 'sync_snap_v2_meta' ||
      id.startsWith('sync_snap_v2_')
    ) {
      return false;
    }
    if (typeof p.payloadJson === 'string' || p.monthKey === '__sync_snapshot__') {
      return false;
    }
    if (typeof p.startDate !== 'string' || typeof p.endDate !== 'string') {
      return false;
    }
    const sYmd = p.startDate.slice(0, 10);
    const eYmd = p.endDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(eYmd)) {
      return false;
    }
    const sMs = new Date(`${sYmd}T00:00:00`).getTime();
    const eMs = new Date(`${eYmd}T00:00:00`).getTime();
    return Number.isFinite(sMs) && Number.isFinite(eMs);
  }

  private normalizeYmdDate(raw: unknown, fallbackYmd: string): string {
    if (typeof raw === 'string' && raw.length >= 10) {
      const candidate = raw.slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
        const ms = new Date(`${candidate}T00:00:00`).getTime();
        if (Number.isFinite(ms)) return candidate;
      }
      const parsed = new Date(raw);
      if (Number.isFinite(parsed.getTime())) {
        return parsed.toISOString().slice(0, 10);
      }
    }
    return fallbackYmd;
  }

  private safeIsoDateFromMs(ms: number, fallbackYmd: string): string {
    if (!Number.isFinite(ms)) return fallbackYmd;
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return fallbackYmd;
    return d.toISOString().slice(0, 10);
  }

  public getMonthlyPlans(): MonthlyPlan[] {
    if (this.monthlyPlansCache) return this.monthlyPlansCache;
    try {
      const existingClients = this.getClients();
      const data = localStorage.getItem(MONTHLY_PLANS_KEY);
      if (!data) {
        this.monthlyPlansCache = [];
        return [];
      }
      const parsedRaw = JSON.parse(data);
      const deletedIds = getDeletedPlanIds();
      const parsed: MonthlyPlan[] = Array.isArray(parsedRaw)
        ? parsedRaw.filter((p) => this.isValidMonthlyPlanObject(p) && !deletedIds.has(p.id))
        : [];
      const normalized = parsed.map((p) => {
        const isProductPlan = p.planType === 'product_delivery';
        const targetAmt = p.targets?.[0]?.targetAmount || p.initialTotalDebt || 0;
        const hasClientPlans = Array.isArray(p.clientPlans) && p.clientPlans.length > 0;
        const safeStart = p.startDate.slice(0, 10);
        const safeEnd = p.endDate.slice(0, 10);
        return {
          ...p,
          startDate: safeStart,
          endDate: safeEnd,
          planType: isProductPlan ? ('product_delivery' as const) : ('debt_collection' as const),
          targets: (p.targets || []).map((t) => ({ ...t, currency: 'USD' })),
          decadeTargets:
            p.decadeTargets &&
            (p.decadeTargets.decade1 > 0 ||
              p.decadeTargets.decade2 > 0 ||
              p.decadeTargets.decade3 > 0)
              ? p.decadeTargets
              : this.buildDefaultDecadeTargets(targetAmt),
          clientPlans: isProductPlan
            ? p.clientPlans || []
            : hasClientPlans
            ? p.clientPlans
            : this.buildDefaultClientPlans(existingClients, p.initialClientDebts),
          productClientPlans: Array.isArray(p.productClientPlans) ? p.productClientPlans : [],
          editHistory: Array.isArray(p.editHistory) ? p.editHistory : [],
        };
      });
      this.monthlyPlansCache = normalized;
      return normalized;
    } catch {
      return [];
    }
  }

  public saveMonthlyPlans(plans: MonthlyPlan[]): void {
    if (isOfflineNow()) return;
    const deletedIds = getDeletedPlanIds();
    const sanitized = Array.isArray(plans)
      ? plans
          .filter((p) => this.isValidMonthlyPlanObject(p) && !deletedIds.has(p.id))
          .map((p) => sanitizeMonthlyPlanRecord(p))
      : [];
    this.monthlyPlansCache = sanitized;
    const serialized = JSON.stringify(sanitized);
    this.safeSetLocalStorageItem(MONTHLY_PLANS_KEY, serialized);
    this.notify();
  }

  // Permanently delete a 1-month debt collection or product delivery plan.
  // Monthly plans are pure indicators — deleting one NEVER affects clients, debts, payments, or warehouse data.
  public deleteMonthlyPlan(planId: string): MonthlyPlan | null {
    if (guardOfflineMutation("Oylik rejani o'chirish")) return null;
    if (!planId) return null;
    const current = this.getMonthlyPlans();
    const target = current.find((p) => p.id === planId) || null;
    markPlanAsDeleted(planId);
    const remaining = current.filter((p) => p.id !== planId);
    this.saveMonthlyPlans(remaining);
    return target;
  }

  public getAgentMonthlyPlanPermission(): AgentMonthlyPlanPermission {
    if (this.agentMonthlyPlanPermissionCache) return this.agentMonthlyPlanPermissionCache;
    try {
      const raw = localStorage.getItem(AGENT_MONTHLY_PLAN_PERMISSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized: AgentMonthlyPlanPermission = {
          enabled: Boolean(parsed?.enabled),
          updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : '',
          updatedBy: typeof parsed?.updatedBy === 'string' ? parsed.updatedBy : '',
        };
        this.agentMonthlyPlanPermissionCache = normalized;
        return normalized;
      }
    } catch {
      // ignore parse errors
    }
    const fallback: AgentMonthlyPlanPermission = { enabled: false, updatedAt: '', updatedBy: '' };
    this.agentMonthlyPlanPermissionCache = fallback;
    return fallback;
  }

  public saveAgentMonthlyPlanPermission(permission: AgentMonthlyPlanPermission): void {
    if (isOfflineNow()) return;
    try {
      const normalized: AgentMonthlyPlanPermission = {
        enabled: Boolean(permission?.enabled),
        updatedAt: permission?.updatedAt || new Date().toISOString(),
        updatedBy: permission?.updatedBy || '',
      };
      this.agentMonthlyPlanPermissionCache = normalized;
      localStorage.setItem(AGENT_MONTHLY_PLAN_PERMISSION_KEY, JSON.stringify(normalized));
      this.notify();
    } catch (e) {
      console.error('Failed to save agent monthly plan permission:', e);
    }
  }

  public getManagedProfiles(): ManagedUserProfile[] {
    if (this.managedProfilesCache) {
      const check = finalizeExpiredProfileDeletions(this.managedProfilesCache);
      if (check.finalized.length > 0) {
        this.saveManagedProfiles(check.profiles);
      }
      return check.profiles;
    }
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem(MANAGED_PROFILES_KEY) : null;
      let parsedList: ManagedUserProfile[] = [];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsedList = parsed
            .map((p) => normalizeManagedProfile(p))
            .filter((p): p is ManagedUserProfile => Boolean(p));
        }
      }
      const seeded = ensureBuiltInProfilesSeeded(
        parsedList.length > 0 ? parsedList : buildDefaultBuiltInProfiles()
      );
      const { profiles: finalizedList, finalized } = finalizeExpiredProfileDeletions(seeded);
      this.managedProfilesCache = finalizedList;
      if (typeof window !== 'undefined' && !isOfflineNow() && (!raw || finalized.length > 0)) {
        try {
          localStorage.setItem(MANAGED_PROFILES_KEY, JSON.stringify(finalizedList));
        } catch {
          // ignore quota error
        }
      }
      return finalizedList;
    } catch {
      const defaults = buildDefaultBuiltInProfiles();
      this.managedProfilesCache = defaults;
      return defaults;
    }
  }

  public saveManagedProfiles(profiles: ManagedUserProfile[]): ManagedUserProfile[] {
    if (isOfflineNow()) return this.managedProfilesCache || this.getManagedProfiles();
    try {
      const normalized = Array.isArray(profiles)
        ? profiles
            .map((p) => normalizeManagedProfile(p))
            .filter((p): p is ManagedUserProfile => Boolean(p))
        : [];
      const seeded = ensureBuiltInProfilesSeeded(normalized);
      const { profiles: finalList } = finalizeExpiredProfileDeletions(seeded);
      this.managedProfilesCache = finalList;
      if (typeof window !== 'undefined') {
        localStorage.setItem(MANAGED_PROFILES_KEY, JSON.stringify(finalList));
        window.dispatchEvent(new CustomEvent('savdo-profiles-updated'));
      }
      this.notify();
      return finalList;
    } catch (e) {
      console.error('Failed to save managed profiles:', e);
      return this.managedProfilesCache || buildDefaultBuiltInProfiles();
    }
  }

  public invalidateManagedProfilesCache(): void {
    this.managedProfilesCache = null;
  }

  public getManagedProfileByUsername(username?: string | null): ManagedUserProfile | null {
    const clean = normalizeUsernameKey(username);
    if (!clean) return null;
    return this.getManagedProfiles().find((p) => p.username === clean) || null;
  }

  public finalizeExpiredManagedProfiles(): {
    profiles: ManagedUserProfile[];
    finalized: ManagedUserProfile[];
  } {
    const current = this.getManagedProfiles();
    if (isOfflineNow()) {
      return { profiles: current, finalized: [] };
    }
    const res = finalizeExpiredProfileDeletions(current);
    if (res.finalized.length > 0) {
      this.saveManagedProfiles(res.profiles);
    }
    return res;
  }

  public getDeviceSessions(): UserDeviceSession[] {
    if (this.deviceSessionsCache) {
      return this.deviceSessionsCache;
    }
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem(DEVICE_SESSIONS_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const merged = mergeDeviceSessionsLists([parsed]);
          this.deviceSessionsCache = merged;
          return merged;
        }
      }
    } catch {
      // ignore parse errors
    }
    this.deviceSessionsCache = [];
    return [];
  }

  public saveDeviceSessions(sessions: UserDeviceSession[]): UserDeviceSession[] {
    if (isOfflineNow()) return this.deviceSessionsCache || this.getDeviceSessions();
    try {
      const merged = mergeDeviceSessionsLists([sessions]);
      this.deviceSessionsCache = merged;
      if (typeof window !== 'undefined') {
        localStorage.setItem(DEVICE_SESSIONS_KEY, JSON.stringify(merged));
        window.dispatchEvent(new CustomEvent('savdo-devices-updated'));
      }
      this.notify();
      return merged;
    } catch (e) {
      console.error('Failed to save device sessions:', e);
      return this.deviceSessionsCache || [];
    }
  }

  public upsertDeviceSession(session: UserDeviceSession): UserDeviceSession[] {
    if (isOfflineNow()) return this.getDeviceSessions();
    const normalized = normalizeDeviceSessionRecord(session);
    if (!normalized) return this.getDeviceSessions();
    const current = this.getDeviceSessions();
    const merged = mergeDeviceSessionsLists([current, [normalized]]);
    return this.saveDeviceSessions(merged);
  }

  public invalidateDeviceSessionsCache(): void {
    this.deviceSessionsCache = null;
  }

  public addMonthlyPlan(
    planData: Omit<MonthlyPlan, 'id' | 'createdAt'>
  ): MonthlyPlan {
    const nowIso = new Date().toISOString();
    if (guardOfflineMutation('Oylik reja tuzish')) {
      return { ...planData, id: '', createdAt: nowIso };
    }
    const plans = this.getMonthlyPlans();
    const updatedPlans = plans.map((p) => {
      if (p.status === 'active' && p.planType !== 'product_delivery') {
        return { ...p, status: 'completed' as const, updatedAt: nowIso };
      }
      return p;
    });

    // Snapshot existing clients and their current debts at the moment this plan is created
    const existingClients = this.getClients();
    const initialClientDebts: Record<string, number> = planData.initialClientDebts || {};
    let initialTotalDebt = planData.initialTotalDebt || 0;

    if (Object.keys(initialClientDebts).length === 0) {
      initialTotalDebt = 0;
      existingClients.forEach((c) => {
        if (c.currentDebt && c.currentDebt > 0) {
          initialClientDebts[c.id] = c.currentDebt;
          initialTotalDebt += c.currentDebt;
        }
      });
    }

    const normalizedTargets = (planData.targets || []).map((t) => ({
      currency: 'USD',
      targetAmount: t.targetAmount > 0 ? t.targetAmount : initialTotalDebt,
    }));
    const finalTargetAmt = normalizedTargets[0]?.targetAmount || initialTotalDebt;

    const cleanClientPlans: MonthlyPlanClientItem[] = Array.isArray(planData.clientPlans)
      ? planData.clientPlans
      : [];

    cleanClientPlans.forEach((cp) => {
      if (cp.clientId && cp.initialDebt > 0) {
        initialClientDebts[cp.clientId] = Math.max(
          initialClientDebts[cp.clientId] || 0,
          cp.initialDebt
        );
      }
    });

    const newPlan: MonthlyPlan = {
      ...planData,
      targets: normalizedTargets,
      decadeTargets:
        planData.decadeTargets || this.buildDefaultDecadeTargets(finalTargetAmt),
      clientPlans: cleanClientPlans,
      initialClientDebts,
      initialTotalDebt,
      editHistory: Array.isArray(planData.editHistory) ? planData.editHistory : [],
      id: `mp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
    };
    updatedPlans.unshift(newPlan);
    this.saveMonthlyPlans(updatedPlans);
    return newPlan;
  }

  public updateMonthlyPlan(
    planId: string,
    updates: {
      targets: MonthlyPlanTarget[];
      decadeTargets: MonthlyPlanDecadeTargets;
      clientPlans?: MonthlyPlanClientItem[];
      startDate: string;
      endDate: string;
      notes?: string;
      editedBy: string;
      editReason: string;
    }
  ): MonthlyPlan | null {
    if (guardOfflineMutation('Oylik rejani tahrirlash')) return null;
    const plans = [...this.getMonthlyPlans()];
    const idx = plans.findIndex((p) => p.id === planId);
    if (idx === -1) return null;

    const existing = plans[idx];
    const nowIso = new Date().toISOString();

    const oldTarget = existing.targets?.[0]?.targetAmount || 0;
    const newTarget = updates.targets?.[0]?.targetAmount || oldTarget;

    const summaryParts: string[] = [];
    if (Math.round(oldTarget) !== Math.round(newTarget)) {
      summaryParts.push(
        `Umumiy reja: ${oldTarget.toLocaleString('uz-UZ')} USD -> ${newTarget.toLocaleString('uz-UZ')} USD`
      );
    }
    if (existing.startDate !== updates.startDate || existing.endDate !== updates.endDate) {
      summaryParts.push(
        `Muddat: ${existing.startDate} — ${existing.endDate} -> ${updates.startDate} — ${updates.endDate}`
      );
    }
    summaryParts.push(
      `10 kunliklar: 1-o'n kunlik: ${updates.decadeTargets.decade1.toLocaleString('uz-UZ')} USD, 2-o'n kunlik: ${updates.decadeTargets.decade2.toLocaleString('uz-UZ')} USD, 3-o'n kunlik: ${updates.decadeTargets.decade3.toLocaleString('uz-UZ')} USD`
    );
    if (updates.clientPlans) {
      summaryParts.push(`Mijozlar rejasi: ${updates.clientPlans.length} ta mijoz`);
    }

    const newEditEntry: MonthlyPlanEditLog = {
      id: `mplog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      editedBy: updates.editedBy,
      editedAt: nowIso,
      reason: updates.editReason.trim(),
      changesSummary: summaryParts.join(' | '),
    };

    const existingHistory = Array.isArray(existing.editHistory) ? existing.editHistory : [];
    const updatedInitialDebts: Record<string, number> = {
      ...(existing.initialClientDebts || {}),
    };
    if (updates.clientPlans) {
      updates.clientPlans.forEach((cp) => {
        if (cp.clientId && cp.initialDebt > 0) {
          updatedInitialDebts[cp.clientId] = Math.max(
            updatedInitialDebts[cp.clientId] || 0,
            cp.initialDebt
          );
        }
      });
    }

    const updatedPlan: MonthlyPlan = {
      ...existing,
      targets: updates.targets.map((t) => ({ ...t, currency: 'USD' })),
      decadeTargets: updates.decadeTargets,
      clientPlans:
        updates.clientPlans !== undefined ? updates.clientPlans : existing.clientPlans || [],
      initialClientDebts: updatedInitialDebts,
      startDate: updates.startDate,
      endDate: updates.endDate,
      notes: updates.notes !== undefined ? updates.notes : existing.notes,
      updatedAt: nowIso,
      updatedBy: updates.editedBy,
      editHistory: [newEditEntry, ...existingHistory],
    };

    plans[idx] = updatedPlan;
    this.saveMonthlyPlans(plans);
    return updatedPlan;
  }

  public getActiveMonthlyPlan(_agentUsername?: string): MonthlyPlan | null {
    const plans = this.getMonthlyPlans().filter((p) => p.planType !== 'product_delivery');
    const active = plans.find((p) => p.status === 'active');
    return active || (plans.length > 0 ? plans[0] : null);
  }

  // =========================================================================
  // 1-MONTH PRODUCT DELIVERY PLAN (1 oylik mahsulot berish rejasi)
  // =========================================================================

  public getActiveMonthlyProductPlan(_agentUsername?: string): MonthlyPlan | null {
    const plans = this.getMonthlyPlans().filter((p) => p.planType === 'product_delivery');
    const active = plans.find((p) => p.status === 'active');
    return active || (plans.length > 0 ? plans[0] : null);
  }

  public addMonthlyProductPlan(planData: {
    agentUsername: string;
    targets: MonthlyPlanTarget[];
    decadeTargets?: MonthlyPlanDecadeTargets;
    productClientPlans: MonthlyProductPlanClientItem[];
    startDate: string;
    endDate: string;
    createdBy: string;
    notes?: string;
  }): MonthlyPlan {
    const nowIso = new Date().toISOString();
    if (guardOfflineMutation('Oylik mahsulot rejasini tuzish')) {
      return {
        id: '',
        planType: 'product_delivery',
        status: 'active',
        agentUsername: planData.agentUsername,
        targets: planData.targets,
        decadeTargets: planData.decadeTargets || { decade1: 0, decade2: 0, decade3: 0 },
        productClientPlans: planData.productClientPlans,
        startDate: planData.startDate,
        endDate: planData.endDate,
        createdBy: planData.createdBy,
        createdAt: nowIso,
        notes: planData.notes,
      };
    }
    const plans = this.getMonthlyPlans();
    const updatedPlans = plans.map((p) => {
      if (p.status === 'active' && p.planType === 'product_delivery') {
        return { ...p, status: 'completed' as const, updatedAt: nowIso };
      }
      return p;
    });

    const autoTotalFromClients = (planData.productClientPlans || []).reduce(
      (sum, cp) => sum + (Number(cp.targetAmount) || 0),
      0
    );
    const finalTargetAmount =
      Math.round(
        ((planData.targets?.[0]?.targetAmount ?? autoTotalFromClients) || autoTotalFromClients) *
          100
      ) / 100;

    const newPlan: MonthlyPlan = {
      id: `mpp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      planType: 'product_delivery',
      agentUsername: planData.agentUsername,
      targets: [{ currency: 'USD', targetAmount: finalTargetAmount }],
      decadeTargets: planData.decadeTargets || {
        decade1: finalTargetAmount,
        decade2: 0,
        decade3: 0,
      },
      productClientPlans: Array.isArray(planData.productClientPlans)
        ? planData.productClientPlans
        : [],
      startDate: planData.startDate,
      endDate: planData.endDate,
      createdAt: new Date().toISOString(),
      createdBy: planData.createdBy,
      notes: planData.notes,
      editHistory: [],
      status: 'active',
    };

    updatedPlans.unshift(newPlan);
    this.saveMonthlyPlans(updatedPlans);
    return newPlan;
  }

  public updateMonthlyProductPlan(
    planId: string,
    updates: {
      targets: MonthlyPlanTarget[];
      decadeTargets?: MonthlyPlanDecadeTargets;
      productClientPlans: MonthlyProductPlanClientItem[];
      startDate: string;
      endDate: string;
      notes?: string;
      editedBy: string;
      editReason: string;
    }
  ): MonthlyPlan | null {
    if (guardOfflineMutation('Oylik mahsulot rejasini tahrirlash')) return null;
    const plans = [...this.getMonthlyPlans()];
    const idx = plans.findIndex((p) => p.id === planId);
    if (idx === -1) return null;

    const existing = plans[idx];
    const nowIso = new Date().toISOString();

    const autoTotalFromClients = (updates.productClientPlans || []).reduce(
      (sum, cp) => sum + (Number(cp.targetAmount) || 0),
      0
    );
    const oldTarget = existing.targets?.[0]?.targetAmount || 0;
    const newTarget =
      Math.round(
        ((updates.targets?.[0]?.targetAmount ?? autoTotalFromClients) || autoTotalFromClients) * 100
      ) / 100;

    const summaryParts: string[] = [];
    if (Math.round(oldTarget) !== Math.round(newTarget)) {
      summaryParts.push(
        `30 kunlik mahsulot rejasi: ${oldTarget.toLocaleString('uz-UZ')} -> ${newTarget.toLocaleString('uz-UZ')}`
      );
    }
    if (existing.startDate !== updates.startDate || existing.endDate !== updates.endDate) {
      summaryParts.push(
        `Muddat: ${existing.startDate} — ${existing.endDate} -> ${updates.startDate} — ${updates.endDate}`
      );
    }
    summaryParts.push(`Mijozlar: ${updates.productClientPlans.length} ta tanlangan`);

    const newEditEntry: MonthlyPlanEditLog = {
      id: `mpplog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      editedBy: updates.editedBy,
      editedAt: nowIso,
      reason: updates.editReason.trim(),
      changesSummary: summaryParts.join(' | '),
    };

    const existingHistory = Array.isArray(existing.editHistory) ? existing.editHistory : [];

    const updatedPlan: MonthlyPlan = {
      ...existing,
      planType: 'product_delivery',
      targets: [{ currency: 'USD', targetAmount: newTarget }],
      decadeTargets: updates.decadeTargets || {
        decade1: newTarget,
        decade2: 0,
        decade3: 0,
      },
      productClientPlans: updates.productClientPlans,
      startDate: updates.startDate,
      endDate: updates.endDate,
      notes: updates.notes !== undefined ? updates.notes : existing.notes,
      updatedAt: nowIso,
      updatedBy: updates.editedBy,
      editHistory: [newEditEntry, ...existingHistory],
    };

    plans[idx] = updatedPlan;
    this.saveMonthlyPlans(plans);
    return updatedPlan;
  }

  public calculateMonthlyProductPlanProgress(
    plan: MonthlyPlan,
    dateRange?: { startDate?: string; endDate?: string }
  ) {
    const DAY_MS = 24 * 3600 * 1000;
    const todayYmd = new Date().toISOString().slice(0, 10);
    const defaultEndYmd = new Date(Date.now() + 30 * DAY_MS).toISOString().slice(0, 10);
    const safePlanStartYmd = this.normalizeYmdDate(plan?.startDate, todayYmd);
    const rawPlanEndYmd = this.normalizeYmdDate(plan?.endDate, defaultEndYmd);
    const safePlanEndYmd = rawPlanEndYmd >= safePlanStartYmd ? rawPlanEndYmd : safePlanStartYmd;

    const filterStartYmd = dateRange?.startDate
      ? this.normalizeYmdDate(dateRange.startDate, safePlanStartYmd)
      : safePlanStartYmd;
    const rawFilterEndYmd = dateRange?.endDate
      ? this.normalizeYmdDate(dateRange.endDate, safePlanEndYmd)
      : safePlanEndYmd;
    const filterEndYmd = rawFilterEndYmd >= filterStartYmd ? rawFilterEndYmd : filterStartYmd;

    const planStartDateObj = new Date(safePlanStartYmd + 'T00:00:00');
    const planEndDateObj = new Date(safePlanEndYmd + 'T23:59:59');
    const startDateObj = new Date(filterStartYmd + 'T00:00:00');
    const endDateObj = new Date(filterEndYmd + 'T23:59:59');
    const planStartMs = Number.isFinite(planStartDateObj.getTime())
      ? planStartDateObj.getTime()
      : Date.now();
    const planEndMs = Number.isFinite(planEndDateObj.getTime())
      ? planEndDateObj.getTime()
      : planStartMs + 30 * DAY_MS;

    const normProdName = (s: string) =>
      String(s || '')
        .toLowerCase()
        .replace(/[`'’‘ʻʼ]/g, "'")
        .replace(/[\[\]().,/-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const clients = this.getClients();
    const clientsMap = this.clientsMapCache || new Map(clients.map((c) => [c.id, c]));
    const deletedIds = getDeletedClientIds();
    const dailyPlans = this.getDailyPlans();

    // Strictly track ONLY clients included in this product plan (ignore non-plan clients)
    const activeProductClientPlans = (plan.productClientPlans || []).filter(
      (cp) => cp.clientId && !deletedIds.has(cp.clientId)
    );
    const plannedClientIdSet = new Set(activeProductClientPlans.map((cp) => cp.clientId));
    const restrictToPlannedClients = plannedClientIdSet.size > 0;

    const perClientDeliveredMap = new Map<
      string,
      {
        totalDelivered: number;
        totalDeliveredQty: number;
        deliveriesCount: number;
        lastDeliveryDate: string;
        byPaymentMethod: Record<string, number>;
      }
    >();
    const deliveredLineItems: Array<{
      clientId: string;
      clientName: string;
      warehouseId: string;
      productName: string;
      unit: string;
      quantity: number;
      totalPrice: number;
      dateYmd: string;
      timestamp: string;
      paymentMethod: string;
    }> = [];

    let totalDeliveredOverall = 0;
    let totalDeliveredQtyOverall = 0;
    let totalDeliveriesCount = 0;

    const recordDelivery = (
      clientId: string,
      val: number,
      qty: number,
      dt: Date,
      paymentMethod?: string,
      items?: Array<{
        warehouseId?: string;
        name: string;
        unit?: string;
        quantity: number;
        totalPrice: number;
      }>
    ) => {
      if ((val <= 0 && qty <= 0) || deletedIds.has(clientId)) return;
      if (restrictToPlannedClients && !plannedClientIdSet.has(clientId)) return;
      const safeVal = Math.max(0, val);
      const safeQty = Math.max(0, qty);
      const dateYmd = this.safeIsoDateFromMs(dt.getTime(), filterStartYmd);
      const isoTs = Number.isFinite(dt.getTime()) ? dt.toISOString() : `${dateYmd}T12:00:00.000Z`;
      totalDeliveredOverall = Math.round((totalDeliveredOverall + safeVal) * 100) / 100;
      totalDeliveredQtyOverall = Math.round((totalDeliveredQtyOverall + safeQty) * 100) / 100;
      totalDeliveriesCount++;

      const cur = perClientDeliveredMap.get(clientId) || {
        totalDelivered: 0,
        totalDeliveredQty: 0,
        deliveriesCount: 0,
        lastDeliveryDate: '',
        byPaymentMethod: {},
      };
      cur.totalDelivered = Math.round((cur.totalDelivered + safeVal) * 100) / 100;
      cur.totalDeliveredQty = Math.round((cur.totalDeliveredQty + safeQty) * 100) / 100;
      cur.deliveriesCount += 1;
      if (!cur.lastDeliveryDate || dateYmd > cur.lastDeliveryDate) {
        cur.lastDeliveryDate = dateYmd;
      }
      const methodKey = paymentMethod || 'qarzga';
      cur.byPaymentMethod[methodKey] =
        Math.round(((cur.byPaymentMethod[methodKey] || 0) + safeVal) * 100) / 100;
      perClientDeliveredMap.set(clientId, cur);

      if (items && items.length > 0) {
        const cName = clientsMap.get(clientId)?.name || 'Mijoz';
        items.forEach((it) => {
          const itQty = Math.max(0, Number(it.quantity) || 0);
          const itPrice = Math.max(0, Number(it.totalPrice) || 0);
          if (itQty <= 0 && itPrice <= 0) return;
          deliveredLineItems.push({
            clientId,
            clientName: cName,
            warehouseId: (it.warehouseId || '').trim(),
            productName: (it.name || 'Mahsulot').trim(),
            unit: (it.unit || 'dona').trim(),
            quantity: itQty,
            totalPrice: Math.round(itPrice * 100) / 100,
            dateYmd,
            timestamp: isoTs,
            paymentMethod: methodKey,
          });
        });
      }
    };

    // 1. Track product deliveries from daily plans within [startDateObj, endDateObj] (only for planned clients)
    dailyPlans.forEach((dp) => {
      if (!dp.clientId || deletedIds.has(dp.clientId)) return;
      if (restrictToPlannedClients && !plannedClientIdSet.has(dp.clientId)) return;
      if (dp.actionsHistory && dp.actionsHistory.length > 0) {
        dp.actionsHistory.forEach((act) => {
          const actTime = new Date(act.timestamp || dp.completedAt || dp.createdAt);
          if (!Number.isFinite(actTime.getTime())) return;
          if (actTime >= startDateObj && actTime <= endDateObj) {
            if (act.productsDelivered && act.productsDelivered.length > 0) {
              const delivVal = act.productsDelivered.reduce(
                (s, p) => s + (p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0)),
                0
              );
              const delivQty = act.productsDelivered.reduce(
                (s, p) => s + (Number(p.quantity) || 0),
                0
              );
              if (delivVal > 0 || delivQty > 0) {
                recordDelivery(
                  dp.clientId,
                  delivVal,
                  delivQty,
                  actTime,
                  act.deliveryPayment?.paymentType || dp.deliveryPayment?.paymentType || 'qarzga',
                  act.productsDelivered.map((p) => ({
                    warehouseId: p.warehouseId,
                    name: p.name,
                    unit: p.unit,
                    quantity: Number(p.quantity) || 0,
                    totalPrice: p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0),
                  }))
                );
              }
            }
          }
        });
      } else if (dp.completedAt && dp.productsDelivered && dp.productsDelivered.length > 0) {
        const compTime = new Date(dp.completedAt);
        if (Number.isFinite(compTime.getTime()) && compTime >= startDateObj && compTime <= endDateObj) {
          const delivVal = dp.productsDelivered.reduce(
            (s, p) => s + (p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0)),
            0
          );
          const delivQty = dp.productsDelivered.reduce(
            (s, p) => s + (Number(p.quantity) || 0),
            0
          );
          if (delivVal > 0 || delivQty > 0) {
            recordDelivery(
              dp.clientId,
              delivVal,
              delivQty,
              compTime,
              dp.deliveryPayment?.paymentType || 'qarzga',
              dp.productsDelivered.map((p) => ({
                warehouseId: p.warehouseId,
                name: p.name,
                unit: p.unit,
                quantity: Number(p.quantity) || 0,
                totalPrice: p.totalPrice || (p.quantity || 0) * (p.unitPrice || 0),
              }))
            );
          }
        }
      }
    });

    // 2. Track direct product additions on planned clients not originating from executeDailyPlanItem (_prod suffix),
    // excluding returns (_ret), warehouse debts (_whdebt), product edits (_prod_edit), and overpay (_prod_overpay)
    clients.forEach((client) => {
      if (!client.id || deletedIds.has(client.id) || !Array.isArray(client.logs)) return;
      if (restrictToPlannedClients && !plannedClientIdSet.has(client.id)) return;
      client.logs.forEach((log) => {
        const logId = String(log.id || '');
        const titleLower = String(log.title || '').toLowerCase();
        const isExcludedSpecialLog =
          logId.endsWith('_prod') ||
          logId.endsWith('_ret') ||
          logId.endsWith('_whdebt') ||
          logId.endsWith('_prod_edit') ||
          logId.endsWith('_prod_overpay') ||
          titleLower.includes('qaytarildi') ||
          titleLower.includes("qarzdorlik qo'shildi");
        if (log.type === 'product_added' && !isExcludedSpecialLog) {
          const logTime = new Date(log.timestamp);
          if (Number.isFinite(logTime.getTime()) && logTime >= startDateObj && logTime <= endDateObj) {
            const val = Number(log.amountChanged) || 0;
            const qtyMatch = String(log.details || '').match(
              /(\d+(?:\.\d+)?)\s*(dona|ta|sht|qop|kg|litr|metr|upakovka|karobka|kanistr|bochka|korobka)/i
            );
            const parsedQty = qtyMatch ? Number(qtyMatch[1]) || 0 : 0;
            const parsedUnit = qtyMatch ? qtyMatch[2] : 'dona';
            if (val > 0 || parsedQty > 0) {
              recordDelivery(client.id, val, parsedQty, logTime, 'qarzga', [
                {
                  name: log.title || 'Mahsulot',
                  unit: parsedUnit,
                  quantity: parsedQty > 0 ? parsedQty : 1,
                  totalPrice: val,
                },
              ]);
            }
          }
        }
      });
    });

    const calcPct = (delivered: number, target: number) =>
      target > 0 ? Math.min(100, Math.round(((delivered / target) * 100) * 10) / 10) : 0;

    // 3. Build unified planned product catalog (matching both warehouseId and normalized name)
    const plannedAggMap = new Map<
      string,
      {
        key: string;
        warehouseId: string;
        productName: string;
        unit: string;
        plannedQty: number;
        plannedAmount: number;
        deliveredQty: number;
        deliveredAmount: number;
        nameNorm: string;
      }
    >();

    const getMergedPlannedProductsForClient = (cp: (typeof activeProductClientPlans)[number]) => {
      const hasNonEmptyDecades =
        (Array.isArray(cp.decade1Products) && cp.decade1Products.length > 0) ||
        (Array.isArray(cp.decade2Products) && cp.decade2Products.length > 0) ||
        (Array.isArray(cp.decade3Products) && cp.decade3Products.length > 0);
      return hasNonEmptyDecades
        ? [...(cp.decade1Products || []), ...(cp.decade2Products || []), ...(cp.decade3Products || [])]
        : Array.isArray(cp.plannedProducts)
          ? cp.plannedProducts
          : [];
    };

    activeProductClientPlans.forEach((cp) => {
      const merged = getMergedPlannedProductsForClient(cp);
      merged.forEach((pp) => {
        const wId = (pp.warehouseId || '').trim();
        const nNorm = normProdName(pp.productName);
        const key = wId ? `wh:${wId}` : `name:${nNorm}`;
        const existing = plannedAggMap.get(key);
        const qty = Math.max(0, Number(pp.quantity) || 0);
        const amt = Math.max(0, Number(pp.totalPrice) || 0);
        if (existing) {
          existing.plannedQty = Math.round((existing.plannedQty + qty) * 100) / 100;
          existing.plannedAmount = Math.round((existing.plannedAmount + amt) * 100) / 100;
        } else {
          plannedAggMap.set(key, {
            key,
            warehouseId: wId,
            productName: pp.productName,
            unit: pp.unit || 'dona',
            plannedQty: qty,
            plannedAmount: amt,
            deliveredQty: 0,
            deliveredAmount: 0,
            nameNorm: nNorm,
          });
        }
      });
    });

    const plannedEntries = Array.from(plannedAggMap.values());
    const plannedByWhId = new Map<string, (typeof plannedEntries)[number]>();
    const plannedByNameNorm = new Map<string, (typeof plannedEntries)[number]>();
    for (let i = 0; i < plannedEntries.length; i++) {
      const pe = plannedEntries[i];
      if (pe.warehouseId && !plannedByWhId.has(pe.warehouseId)) {
        plannedByWhId.set(pe.warehouseId, pe);
      }
      if (pe.nameNorm && !plannedByNameNorm.has(pe.nameNorm)) {
        plannedByNameNorm.set(pe.nameNorm, pe);
      }
    }
    const findMatchedPlannedEntry = (warehouseId: string, nameNorm: string) => {
      if (warehouseId) {
        const byWh = plannedByWhId.get(warehouseId);
        if (byWh) return byWh;
      }
      if (nameNorm) {
        const byExact = plannedByNameNorm.get(nameNorm);
        if (byExact) return byExact;
        return plannedEntries.find(
          (pe) =>
            (pe.nameNorm.length >= 4 && nameNorm.includes(pe.nameNorm)) ||
            (nameNorm.length >= 4 && pe.nameNorm.includes(nameNorm))
        );
      }
      return undefined;
    };

    // Match delivered line items against planned products (both globally and per client)
    const perClientDeliveredByProdKey = new Map<
      string,
      Record<string, { qty: number; amount: number }>
    >();
    const unplannedAggMap = new Map<
      string,
      {
        key: string;
        productName: string;
        unit: string;
        quantity: number;
        totalPrice: number;
        deliveriesCount: number;
        clientNamesSet: Set<string>;
      }
    >();

    // Also build detailed deliveredClientsInPeriod map
    const deliveredClientsDetailMap = new Map<
      string,
      {
        clientId: string;
        clientName: string;
        clientCode: string;
        clientPhone: string;
        inPlan: boolean;
        totalDeliveredQty: number;
        totalDeliveredAmount: number;
        deliveriesCount: number;
        lastDeliveryDate: string;
        items: Array<{
          key: string;
          productName: string;
          unit: string;
          quantity: number;
          totalPrice: number;
          dateYmd: string;
          isPlannedProduct: boolean;
          paymentMethod: string;
        }>;
      }
    >();

    deliveredLineItems.forEach((dl) => {
      const dlNorm = normProdName(dl.productName);
      const matchedPlanned = findMatchedPlannedEntry(dl.warehouseId, dlNorm);

      const resolvedKey = matchedPlanned
        ? matchedPlanned.key
        : dl.warehouseId
          ? `wh:${dl.warehouseId}`
          : `name:${dlNorm || dl.productName}`;

      if (matchedPlanned) {
        matchedPlanned.deliveredQty =
          Math.round((matchedPlanned.deliveredQty + dl.quantity) * 100) / 100;
        matchedPlanned.deliveredAmount =
          Math.round((matchedPlanned.deliveredAmount + dl.totalPrice) * 100) / 100;

        const cProdMap = perClientDeliveredByProdKey.get(dl.clientId) || {};
        const prev = cProdMap[matchedPlanned.key] || { qty: 0, amount: 0 };
        prev.qty = Math.round((prev.qty + dl.quantity) * 100) / 100;
        prev.amount = Math.round((prev.amount + dl.totalPrice) * 100) / 100;
        cProdMap[matchedPlanned.key] = prev;
        perClientDeliveredByProdKey.set(dl.clientId, cProdMap);
      } else {
        const existingU = unplannedAggMap.get(resolvedKey);
        if (existingU) {
          existingU.quantity = Math.round((existingU.quantity + dl.quantity) * 100) / 100;
          existingU.totalPrice = Math.round((existingU.totalPrice + dl.totalPrice) * 100) / 100;
          existingU.deliveriesCount += 1;
          existingU.clientNamesSet.add(dl.clientName);
        } else {
          unplannedAggMap.set(resolvedKey, {
            key: resolvedKey,
            productName: dl.productName,
            unit: dl.unit || 'dona',
            quantity: dl.quantity,
            totalPrice: dl.totalPrice,
            deliveriesCount: 1,
            clientNamesSet: new Set([dl.clientName]),
          });
        }
      }

      // Record into deliveredClientsDetailMap
      const cObj = clientsMap.get(dl.clientId);
      const existingClient = deliveredClientsDetailMap.get(dl.clientId) || {
        clientId: dl.clientId,
        clientName: cObj?.name || dl.clientName,
        clientCode: cObj?.clientCode || cObj?.region || '',
        clientPhone: cObj?.phone || '',
        inPlan: plannedClientIdSet.has(dl.clientId),
        totalDeliveredQty: 0,
        totalDeliveredAmount: 0,
        deliveriesCount: 0,
        lastDeliveryDate: dl.dateYmd,
        items: [],
      };
      existingClient.totalDeliveredQty =
        Math.round((existingClient.totalDeliveredQty + dl.quantity) * 100) / 100;
      existingClient.totalDeliveredAmount =
        Math.round((existingClient.totalDeliveredAmount + dl.totalPrice) * 100) / 100;
      existingClient.deliveriesCount += 1;
      if (!existingClient.lastDeliveryDate || dl.dateYmd > existingClient.lastDeliveryDate) {
        existingClient.lastDeliveryDate = dl.dateYmd;
      }
      existingClient.items.push({
        key: resolvedKey,
        productName: matchedPlanned ? matchedPlanned.productName : dl.productName,
        unit: dl.unit || 'dona',
        quantity: dl.quantity,
        totalPrice: dl.totalPrice,
        dateYmd: dl.dateYmd,
        isPlannedProduct: Boolean(matchedPlanned),
        paymentMethod: dl.paymentMethod,
      });
      deliveredClientsDetailMap.set(dl.clientId, existingClient);
    });

    // 3b. Subtract product returns occurring in [startDateObj, endDateObj] so net delivered counts match reality
    const returnedLineItems: Array<{
      clientId: string;
      warehouseId: string;
      productName: string;
      quantity: number;
      totalPrice: number;
    }> = [];
    dailyPlans.forEach((dp) => {
      if (!dp.clientId || deletedIds.has(dp.clientId)) return;
      if (restrictToPlannedClients && !plannedClientIdSet.has(dp.clientId)) return;
      const collectReturns = (rets: any[], fallbackTs?: string) => {
        rets.forEach((r) => {
          const rQty = Math.max(0, Number(r?.quantity) || 0);
          if (rQty <= 0) return;
          const rTime = new Date(r.returnedAt || fallbackTs || dp.completedAt || dp.createdAt);
          if (!Number.isFinite(rTime.getTime()) || rTime < startDateObj || rTime > endDateObj) return;
          const rPrice = Math.max(0, Number(r.totalPrice) || rQty * (Number(r.unitPrice) || 0));
          returnedLineItems.push({
            clientId: dp.clientId,
            warehouseId: (r.warehouseId || '').trim(),
            productName: (r.name || '').trim(),
            quantity: rQty,
            totalPrice: Math.round(rPrice * 100) / 100,
          });
        });
      };
      if (dp.actionsHistory && dp.actionsHistory.length > 0) {
        dp.actionsHistory.forEach((act) => {
          if (Array.isArray(act.productsReturned) && act.productsReturned.length > 0) {
            collectReturns(act.productsReturned, act.timestamp);
          }
        });
      } else if (Array.isArray(dp.productsReturned) && dp.productsReturned.length > 0) {
        collectReturns(dp.productsReturned, dp.completedAt);
      }
    });

    returnedLineItems.forEach((rl) => {
      totalDeliveredOverall = Math.max(0, Math.round((totalDeliveredOverall - rl.totalPrice) * 100) / 100);
      totalDeliveredQtyOverall = Math.max(0, Math.round((totalDeliveredQtyOverall - rl.quantity) * 100) / 100);

      const curClientProg = perClientDeliveredMap.get(rl.clientId);
      if (curClientProg) {
        curClientProg.totalDelivered = Math.max(
          0,
          Math.round((curClientProg.totalDelivered - rl.totalPrice) * 100) / 100
        );
        curClientProg.totalDeliveredQty = Math.max(
          0,
          Math.round((curClientProg.totalDeliveredQty - rl.quantity) * 100) / 100
        );
      }

      const detailClient = deliveredClientsDetailMap.get(rl.clientId);
      if (detailClient) {
        detailClient.totalDeliveredQty = Math.max(
          0,
          Math.round((detailClient.totalDeliveredQty - rl.quantity) * 100) / 100
        );
        detailClient.totalDeliveredAmount = Math.max(
          0,
          Math.round((detailClient.totalDeliveredAmount - rl.totalPrice) * 100) / 100
        );
      }

      const rlNorm = normProdName(rl.productName);
      const matchedPlanned = findMatchedPlannedEntry(rl.warehouseId, rlNorm);
      if (matchedPlanned) {
        matchedPlanned.deliveredQty = Math.max(
          0,
          Math.round((matchedPlanned.deliveredQty - rl.quantity) * 100) / 100
        );
        matchedPlanned.deliveredAmount = Math.max(
          0,
          Math.round((matchedPlanned.deliveredAmount - rl.totalPrice) * 100) / 100
        );
        const cProdMap = perClientDeliveredByProdKey.get(rl.clientId);
        if (cProdMap && cProdMap[matchedPlanned.key]) {
          cProdMap[matchedPlanned.key] = {
            qty: Math.max(0, Math.round((cProdMap[matchedPlanned.key].qty - rl.quantity) * 100) / 100),
            amount: Math.max(
              0,
              Math.round((cProdMap[matchedPlanned.key].amount - rl.totalPrice) * 100) / 100
            ),
          };
        }
      }
    });

    // 4. Build per-client plan progress strictly based on planned products when defined
    const clientPlanResults = activeProductClientPlans.map((cp) => {
      const cObj = clientsMap.get(cp.clientId);
      const prog = perClientDeliveredMap.get(cp.clientId) || {
        totalDelivered: 0,
        totalDeliveredQty: 0,
        deliveriesCount: 0,
        lastDeliveryDate: '',
        byPaymentMethod: {},
      };
      const mergedPlannedProducts = getMergedPlannedProductsForClient(cp);
      const clientProdDelivMap = perClientDeliveredByProdKey.get(cp.clientId) || {};

      // Aggregate planned products per key for this client
      const clientPlannedByKey = new Map<string, { qty: number; amount: number }>();
      mergedPlannedProducts.forEach((pp) => {
        const wId = (pp.warehouseId || '').trim();
        const key = wId ? `wh:${wId}` : `name:${normProdName(pp.productName)}`;
        const prev = clientPlannedByKey.get(key) || { qty: 0, amount: 0 };
        prev.qty = Math.round((prev.qty + (Number(pp.quantity) || 0)) * 100) / 100;
        prev.amount = Math.round((prev.amount + (Number(pp.totalPrice) || 0)) * 100) / 100;
        clientPlannedByKey.set(key, prev);
      });

      const mergedSum =
        Math.round(
          mergedPlannedProducts.reduce((s, p) => s + (Number(p.totalPrice) || 0), 0) * 100
        ) / 100;
      const mergedQty =
        Math.round(
          mergedPlannedProducts.reduce((s, p) => s + (Number(p.quantity) || 0), 0) * 100
        ) / 100;

      let matchedQtyForClient = 0;
      let plannedProductsDeliveredQtyForClient = 0;
      let plannedProductsDeliveredAmtForClient = 0;

      clientPlannedByKey.forEach((plannedVal, key) => {
        const deliv = clientProdDelivMap[key];
        const delivQty = deliv ? deliv.qty : 0;
        const delivAmt = deliv ? deliv.amount : 0;
        matchedQtyForClient =
          Math.round((matchedQtyForClient + Math.min(plannedVal.qty, delivQty)) * 100) / 100;
        plannedProductsDeliveredQtyForClient =
          Math.round((plannedProductsDeliveredQtyForClient + delivQty) * 100) / 100;
        plannedProductsDeliveredAmtForClient =
          Math.round((plannedProductsDeliveredAmtForClient + delivAmt) * 100) / 100;
      });

      const tTotal =
        Math.round((mergedSum > 0 ? mergedSum : Number(cp.targetAmount) || 0) * 100) / 100;
      const tTotalQty = mergedQty;
      const hasProductTargets = tTotalQty > 0;
      const dTotal = hasProductTargets
        ? plannedProductsDeliveredAmtForClient
        : prog.totalDelivered;
      const dTotalQty = hasProductTargets
        ? plannedProductsDeliveredQtyForClient
        : prog.totalDeliveredQty;
      const pctTotal = hasProductTargets
        ? calcPct(matchedQtyForClient, tTotalQty)
        : calcPct(prog.totalDelivered, tTotal);

      return {
        clientId: cp.clientId,
        clientName: cObj?.name || cp.clientName,
        clientCode: cp.clientCode || cObj?.clientCode || cObj?.region || '',
        clientPhone: cObj?.phone || cp.clientPhone,
        targetAmount: tTotal,
        deliveredAmount: dTotal,
        allDeliveredAmount: prog.totalDelivered,
        remainingAmount: Math.max(0, Math.round((tTotal - dTotal) * 100) / 100),
        targetQuantity: tTotalQty,
        deliveredQuantity: dTotalQty,
        matchedQuantity: matchedQtyForClient,
        allDeliveredQuantity: prog.totalDeliveredQty,
        remainingQuantity: Math.max(0, Math.round((tTotalQty - matchedQtyForClient) * 100) / 100),
        percentage: pctTotal,
        deliveriesCount: prog.deliveriesCount,
        lastDeliveryDate: prog.lastDeliveryDate,
        byPaymentMethod: prog.byPaymentMethod,
        plannedProducts: mergedPlannedProducts,
        deliveredByProductKey: clientProdDelivMap,
      };
    });

    const plannedProductsMatchSummary = plannedEntries
      .map((pe) => {
        const matchedQty = Math.round(Math.min(pe.plannedQty, pe.deliveredQty) * 100) / 100;
        const extraQty = Math.round(Math.max(0, pe.deliveredQty - pe.plannedQty) * 100) / 100;
        const remainingQty = Math.round(Math.max(0, pe.plannedQty - pe.deliveredQty) * 100) / 100;
        const matchPct =
          pe.plannedQty > 0
            ? Math.min(100, Math.round(((matchedQty / pe.plannedQty) * 100) * 10) / 10)
            : 0;
        return {
          key: pe.key,
          warehouseId: pe.warehouseId,
          productName: pe.productName,
          unit: pe.unit,
          plannedQty: pe.plannedQty,
          plannedAmount: pe.plannedAmount,
          deliveredQty: pe.deliveredQty,
          deliveredAmount: pe.deliveredAmount,
          matchedQty,
          remainingQty,
          extraQty,
          matchPercentage: matchPct,
        };
      })
      .sort((a, b) => b.plannedQty - a.plannedQty);

    const totalPlannedMatchQty =
      Math.round(plannedProductsMatchSummary.reduce((s, p) => s + p.plannedQty, 0) * 100) / 100;
    const totalMatchedQty =
      Math.round(plannedProductsMatchSummary.reduce((s, p) => s + p.matchedQty, 0) * 100) / 100;
    const totalPlannedDeliveredQty =
      Math.round(plannedProductsMatchSummary.reduce((s, p) => s + p.deliveredQty, 0) * 100) / 100;
    const totalMatchedDeliveredAmount =
      Math.round(plannedProductsMatchSummary.reduce((s, p) => s + p.deliveredAmount, 0) * 100) / 100;
    const plannedMatchPercentage =
      totalPlannedMatchQty > 0
        ? Math.min(100, Math.round(((totalMatchedQty / totalPlannedMatchQty) * 100) * 10) / 10)
        : 0;

    const sumClientTargets = clientPlanResults.reduce((s, c) => s + c.targetAmount, 0);
    const rawTarget =
      sumClientTargets > 0 ? sumClientTargets : plan.targets?.[0]?.targetAmount || 0;
    const targetRounded = Math.round(rawTarget * 100) / 100;

    const hasPlannedProducts = totalPlannedMatchQty > 0;
    const deliveredRounded = hasPlannedProducts
      ? totalMatchedDeliveredAmount
      : Math.round(totalDeliveredOverall * 100) / 100;
    const deliveredQtyRounded = hasPlannedProducts
      ? totalPlannedDeliveredQty
      : Math.round(totalDeliveredQtyOverall * 100) / 100;
    const remainingQtyRounded = hasPlannedProducts
      ? Math.max(0, Math.round((totalPlannedMatchQty - totalMatchedQty) * 100) / 100)
      : 0;
    const percentage = hasPlannedProducts
      ? plannedMatchPercentage
      : calcPct(deliveredRounded, targetRounded);
    const remainingAmount = Math.max(0, Math.round((targetRounded - deliveredRounded) * 100) / 100);

    const targetResults = [
      {
        currency: 'USD',
        targetAmount: targetRounded,
        deliveredAmount: deliveredRounded,
        percentage,
        remainingAmount,
        targetQuantity: totalPlannedMatchQty,
        deliveredQuantity: deliveredQtyRounded,
        matchedQuantity: totalMatchedQty,
        remainingQuantity: remainingQtyRounded,
      },
    ];

    const nowMs = Date.now();
    const totalDays = Math.max(1, Math.round((planEndMs - planStartMs) / DAY_MS) + 1);
    const daysLeft = Math.max(0, Math.ceil((planEndMs - nowMs) / DAY_MS));
    const isExpired = planEndMs < nowMs;

    const unplannedDeliveredProducts = Array.from(unplannedAggMap.values())
      .map((u) => ({
        key: u.key,
        productName: u.productName,
        unit: u.unit,
        quantity: u.quantity,
        totalPrice: u.totalPrice,
        deliveriesCount: u.deliveriesCount,
        clientNames: Array.from(u.clientNamesSet),
      }))
      .sort((a, b) => b.quantity - a.quantity);

    const totalUnplannedQty =
      Math.round(unplannedDeliveredProducts.reduce((s, u) => s + u.quantity, 0) * 100) / 100;
    const totalUnplannedAmount =
      Math.round(unplannedDeliveredProducts.reduce((s, u) => s + u.totalPrice, 0) * 100) / 100;

    const deliveredClientsInPeriod = Array.from(deliveredClientsDetailMap.values()).sort(
      (a, b) =>
        b.totalDeliveredQty - a.totalDeliveredQty ||
        b.totalDeliveredAmount - a.totalDeliveredAmount
    );

    return {
      targetResults,
      clientPlanResults,
      overallPercentage: percentage,
      totalDays,
      daysLeft,
      isExpired,
      totalDeliveriesCount,
      filterStartDate: filterStartYmd,
      filterEndDate: filterEndYmd,
      plannedProductsMatchSummary,
      plannedMatchStats: {
        totalPlannedQty: totalPlannedMatchQty,
        totalMatchedQty,
        totalPlannedDeliveredQty,
        totalMatchedDeliveredAmount,
        matchPercentage: plannedMatchPercentage,
      },
      unplannedDeliveredProducts,
      totalUnplannedQty,
      totalUnplannedAmount,
      deliveredClientsInPeriod,
    };
  }

  // Calculate progress strictly from client debts for the selected plan period [startDate, endDate]
  // (supporting past, current, and future date ranges), including 1st, 2nd, and 3rd decade progress.
  public calculateMonthlyPlanProgress(plan: MonthlyPlan) {
    const DAY_MS = 24 * 3600 * 1000;
    const todayYmd = new Date().toISOString().slice(0, 10);
    const defaultEndYmd = new Date(Date.now() + 29 * DAY_MS).toISOString().slice(0, 10);
    const safeStartYmd = this.normalizeYmdDate(plan?.startDate, todayYmd);
    const rawEndYmd = this.normalizeYmdDate(plan?.endDate, defaultEndYmd);
    const safeEndYmd = rawEndYmd >= safeStartYmd ? rawEndYmd : safeStartYmd;

    const startDateObj = new Date(safeStartYmd + 'T00:00:00');
    const endDateObj = new Date(safeEndYmd + 'T23:59:59');

    // Compute inclusive duration and the 3 decade date boundaries safely for any duration
    const startMs = Number.isFinite(startDateObj.getTime()) ? startDateObj.getTime() : Date.now();
    const endDayStartMs = new Date(safeEndYmd + 'T00:00:00').getTime();
    const inclusiveDays = Math.max(
      1,
      Math.round((endDayStartMs - startMs) / DAY_MS) + 1
    );

    let d1EndDateStr: string;
    let d2StartDateStr: string;
    let d2EndDateStr: string;
    let d3StartDateStr: string;

    if (inclusiveDays >= 21) {
      d1EndDateStr = this.safeIsoDateFromMs(startMs + 9 * DAY_MS, safeStartYmd);
      d2StartDateStr = this.safeIsoDateFromMs(startMs + 10 * DAY_MS, safeStartYmd);
      d2EndDateStr = this.safeIsoDateFromMs(startMs + 19 * DAY_MS, safeEndYmd);
      d3StartDateStr = this.safeIsoDateFromMs(startMs + 20 * DAY_MS, safeEndYmd);
    } else {
      const seg1EndOffset = Math.max(0, Math.floor(inclusiveDays / 3) - 1);
      const seg2StartOffset = Math.min(inclusiveDays - 1, seg1EndOffset + 1);
      const seg2EndOffset = Math.min(
        inclusiveDays - 1,
        Math.max(seg2StartOffset, Math.floor((inclusiveDays * 2) / 3) - 1)
      );
      const seg3StartOffset = Math.min(inclusiveDays - 1, seg2EndOffset + 1);
      d1EndDateStr = this.safeIsoDateFromMs(startMs + seg1EndOffset * DAY_MS, safeStartYmd);
      d2StartDateStr = this.safeIsoDateFromMs(startMs + seg2StartOffset * DAY_MS, safeStartYmd);
      d2EndDateStr = this.safeIsoDateFromMs(startMs + seg2EndOffset * DAY_MS, safeEndYmd);
      d3StartDateStr = this.safeIsoDateFromMs(startMs + seg3StartOffset * DAY_MS, safeEndYmd);
    }

    const d1EndMs = new Date(d1EndDateStr + 'T23:59:59').getTime();
    const d2EndMs = new Date(d2EndDateStr + 'T23:59:59').getTime();

    const getDecadeIndexForDate = (dt: Date): 0 | 1 | 2 => {
      const ms = dt.getTime();
      if (ms <= d1EndMs) return 0;
      if (ms <= d2EndMs) return 1;
      return 2;
    };

    const clients = this.getClients();
    const clientsMap = this.clientsMapCache || new Map(clients.map((c) => [c.id, c]));
    const deletedIds = getDeletedClientIds();
    // getDailyPlans() already returns deduplicated uniquePlans cached by clientId+dateKey
    const dailyPlans = this.getDailyPlans();

    // Index dailyPlans by clientId in O(M)
    const plansByClient = new Map<string, DailyPlanItem[]>();
    for (let i = 0; i < dailyPlans.length; i++) {
      const dp = dailyPlans[i];
      const existing = plansByClient.get(dp.clientId);
      if (existing) {
        existing.push(dp);
      } else {
        plansByClient.set(dp.clientId, [dp]);
      }
    }

    const clientPlanTargetMap = new Map<string, number>();
    if (Array.isArray(plan.clientPlans)) {
      plan.clientPlans.forEach((cp) => {
        if (cp.clientId) {
          clientPlanTargetMap.set(cp.clientId, Math.max(0, cp.targetAmount || 0));
        }
      });
    }

    const baselineTotalOldDebt =
      plan.initialTotalDebt && plan.initialTotalDebt > 0
        ? plan.initialTotalDebt
        : plan.initialClientDebts && Object.keys(plan.initialClientDebts).length > 0
          ? Object.entries(plan.initialClientDebts).reduce(
              (s, [cId, debt]) =>
                debt > 0 && !deletedIds.has(cId) && clientsMap.has(cId) ? s + debt : s,
              0
            )
          : clients.reduce((s, c) => (!deletedIds.has(c.id) && c.currentDebt > 0 ? s + c.currentDebt : s), 0);

    // 1. Single authoritative pass collecting ALL real debt payments (tushum) inside [startDate, endDate]
    //    (No phantom directOldDebtReduction, no returned-product inflation, and exact deduplication between dailyPlans and client.logs)
    const formatMethodLabel = (m?: string) => {
      const k = String(m || '').toLowerCase();
      if (k === 'cash' || k === 'naqd') return 'Naqd';
      if (k === 'card' || k === 'karta') return 'Karta';
      if (k === 'bank' || k === 'transfer') return 'Bank';
      if (k === 'qr') return 'QR';
      return "To'lov";
    };

    const paidClientsMap = new Map<
      string,
      {
        clientId: string;
        clientName: string;
        clientCode: string;
        clientPhone: string;
        inPlan: boolean;
        planTarget: number;
        totalPaid: number;
        decade1Paid: number;
        decade2Paid: number;
        decade3Paid: number;
        paymentsCount: number;
        decade1Count: number;
        decade2Count: number;
        decade3Count: number;
        lastPaymentDate: string;
        payments: Array<{
          dateYmd: string;
          amount: number;
          decadeIdx: 0 | 1 | 2;
          methodLabel: string;
        }>;
      }
    >();

    let totalPaymentsCount = 0;
    const decadeCollectedTotals: [number, number, number] = [0, 0, 0];

    const recordPeriodPayment = (
      clientId: string,
      amount: number,
      dt: Date,
      methodLabel: string
    ) => {
      const roundedAmt = Math.round(Number(amount || 0) * 100) / 100;
      if (roundedAmt <= 0 || deletedIds.has(clientId)) return;
      const cObj = clientsMap.get(clientId);
      if (!cObj) return;
      const dIdx = getDecadeIndexForDate(dt);
      const dateYmd = this.safeIsoDateFromMs(dt.getTime(), safeStartYmd);

      totalPaymentsCount += 1;
      decadeCollectedTotals[dIdx] = Math.round((decadeCollectedTotals[dIdx] + roundedAmt) * 100) / 100;

      const entry = paidClientsMap.get(clientId) || {
        clientId,
        clientName: cObj.name || 'Mijoz',
        clientCode: cObj.clientCode || cObj.region || '',
        clientPhone: cObj.phone || '',
        inPlan: clientPlanTargetMap.has(clientId),
        planTarget: clientPlanTargetMap.get(clientId) || 0,
        totalPaid: 0,
        decade1Paid: 0,
        decade2Paid: 0,
        decade3Paid: 0,
        paymentsCount: 0,
        decade1Count: 0,
        decade2Count: 0,
        decade3Count: 0,
        lastPaymentDate: dateYmd,
        payments: [],
      };

      entry.totalPaid = Math.round((entry.totalPaid + roundedAmt) * 100) / 100;
      entry.paymentsCount += 1;
      if (dIdx === 0) {
        entry.decade1Paid = Math.round((entry.decade1Paid + roundedAmt) * 100) / 100;
        entry.decade1Count += 1;
      } else if (dIdx === 1) {
        entry.decade2Paid = Math.round((entry.decade2Paid + roundedAmt) * 100) / 100;
        entry.decade2Count += 1;
      } else {
        entry.decade3Paid = Math.round((entry.decade3Paid + roundedAmt) * 100) / 100;
        entry.decade3Count += 1;
      }
      if (!entry.lastPaymentDate || dateYmd > entry.lastPaymentDate) {
        entry.lastPaymentDate = dateYmd;
      }
      entry.payments.push({
        dateYmd,
        amount: roundedAmt,
        decadeIdx: dIdx,
        methodLabel,
      });
      paidClientsMap.set(clientId, entry);
    };

    clients.forEach((client) => {
      if (!client.id || deletedIds.has(client.id)) return;
      // Track dailyPlan payment signatures with timestamps & recovered-plan flags so mirrored logs never double-count
      // while legitimate separate same-day QuickPayments of identical amounts are preserved
      const recoveredSigCounts = new Map<string, number>();
      const planPaymentTimestamps = new Map<string, number[]>();
      const registerPlanSig = (dt: Date, amt: number, isRecoveredPlan: boolean) => {
        const ymd = this.safeIsoDateFromMs(dt.getTime(), safeStartYmd);
        const key = `${ymd}|${Math.round(amt * 100)}`;
        if (isRecoveredPlan) {
          recoveredSigCounts.set(key, (recoveredSigCounts.get(key) || 0) + 1);
        } else {
          const arr = planPaymentTimestamps.get(key) || [];
          arr.push(dt.getTime());
          planPaymentTimestamps.set(key, arr);
        }
      };

      const clientDailyPlans = plansByClient.get(client.id) || [];
      clientDailyPlans.forEach((dp) => {
        const isRecovered = String(dp.id || '').startsWith('plan_rec_');
        if (dp.actionsHistory && dp.actionsHistory.length > 0) {
          dp.actionsHistory.forEach((act) => {
            const actTime = new Date(act.timestamp || dp.completedAt || dp.createdAt);
            if (!Number.isFinite(actTime.getTime())) return;
            if (actTime < startDateObj || actTime > endDateObj) return;
            if (act.financialAction && act.financialAction.amount > 0) {
              registerPlanSig(actTime, act.financialAction.amount, isRecovered);
              recordPeriodPayment(
                client.id,
                act.financialAction.amount,
                actTime,
                formatMethodLabel(act.financialAction.method)
              );
            }
            if (act.deliveryPayment) {
              const overpaid = Math.max(
                0,
                (act.deliveryPayment.paidAmount || 0) - (act.deliveryPayment.totalAmount || 0)
              );
              if (overpaid > 0) {
                registerPlanSig(actTime, overpaid, isRecovered);
                recordPeriodPayment(
                  client.id,
                  overpaid,
                  actTime,
                  formatMethodLabel(act.deliveryPayment.paymentType)
                );
              }
            }
          });
        } else if (dp.completedAt || dp.financialAction || dp.deliveryPayment) {
          const compTime = new Date(dp.completedAt || dp.lastExecutedAt || dp.createdAt);
          if (!Number.isFinite(compTime.getTime())) return;
          if (compTime < startDateObj || compTime > endDateObj) return;
          if (dp.financialAction && dp.financialAction.amount > 0) {
            registerPlanSig(compTime, dp.financialAction.amount, isRecovered);
            recordPeriodPayment(
              client.id,
              dp.financialAction.amount,
              compTime,
              formatMethodLabel(dp.financialAction.method)
            );
          }
          if (dp.deliveryPayment) {
            const overpaid = Math.max(
              0,
              (dp.deliveryPayment.paidAmount || 0) - (dp.deliveryPayment.totalAmount || 0)
            );
            if (overpaid > 0) {
              registerPlanSig(compTime, overpaid, isRecovered);
              recordPeriodPayment(
                client.id,
                overpaid,
                compTime,
                formatMethodLabel(dp.deliveryPayment.paymentType)
              );
            }
          }
        }
      });

      if (Array.isArray(client.logs)) {
        client.logs.forEach((l) => {
          const logTime = new Date(l.timestamp);
          if (!Number.isFinite(logTime.getTime())) return;
          if (logTime < startDateObj || logTime > endDateObj) return;
          const logId = String(l.id || '');
          const titleLower = String(l.title || '').toLowerCase();
          const text = `${l.title || ''} ${l.details || ''}`.toLowerCase();
          const isDebtAddition =
            text.includes("qarz qo'shildi") ||
            text.includes("qarzdorlik qo'shildi") ||
            logId.endsWith('_whdebt');
          if (
            l.type === 'payment' &&
            l.purpose !== 'product' &&
            l.amountChanged &&
            l.amountChanged > 0 &&
            !logId.endsWith('_fin') &&
            !logId.endsWith('_fin_edit') &&
            !logId.endsWith('_prod_overpay') &&
            !titleLower.startsWith('moliyaviy amaliyot') &&
            !isDebtAddition
          ) {
            const ymd = this.safeIsoDateFromMs(logTime.getTime(), safeStartYmd);
            const sigKey = `${ymd}|${Math.round(l.amountChanged * 100)}`;
            const recCount = recoveredSigCounts.get(sigKey) || 0;
            if (recCount > 0) {
              recoveredSigCounts.set(sigKey, recCount - 1);
              return;
            }
            const tsList = planPaymentTimestamps.get(sigKey);
            if (tsList && tsList.length > 0) {
              const logMs = logTime.getTime();
              const closeIdx = tsList.findIndex((ts) => Math.abs(logMs - ts) <= 15000);
              if (closeIdx !== -1) {
                tsList.splice(closeIdx, 1);
                return;
              }
            }

            const logMethod = text.includes('naqd')
              ? 'naqd'
              : text.includes('karta')
                ? 'karta'
                : text.includes('bank') || text.includes('hisob')
                  ? 'bank'
                  : text.includes('qr')
                    ? 'qr'
                    : '';
            recordPeriodPayment(
              client.id,
              l.amountChanged,
              logTime,
              formatMethodLabel(logMethod)
            );
          }
        });
      }
    });

    const paidClientsInPeriod = Array.from(paidClientsMap.values()).sort(
      (a, b) => b.totalPaid - a.totalPaid
    );

    const totalCollectedAll =
      Math.round(paidClientsInPeriod.reduce((s, c) => s + c.totalPaid, 0) * 100) / 100;

    const rawTarget = plan.targets?.[0]?.targetAmount || 0;
    const effectiveTarget =
      plan.id === 'month_plan_seed_1' && baselineTotalOldDebt > 0 && (!plan.editHistory || plan.editHistory.length === 0)
        ? baselineTotalOldDebt
        : rawTarget > 0
          ? rawTarget
          : baselineTotalOldDebt;

    const collectedRounded = totalCollectedAll;
    const targetRounded = Math.round(effectiveTarget * 100) / 100;
    const percentage =
      targetRounded > 0
        ? Math.min(100, Math.round(((collectedRounded / targetRounded) * 100) * 10) / 10)
        : 0;
    const remainingAmount = Math.max(0, Math.round((targetRounded - collectedRounded) * 100) / 100);

    const targetResults = [
      {
        currency: 'USD',
        targetAmount: targetRounded,
        collectedAmount: collectedRounded,
        percentage,
        remainingAmount,
      },
    ];

    const decTargets =
      plan.decadeTargets &&
      (plan.decadeTargets.decade1 > 0 ||
        plan.decadeTargets.decade2 > 0 ||
        plan.decadeTargets.decade3 > 0)
        ? plan.decadeTargets
        : this.buildDefaultDecadeTargets(targetRounded);

    const buildDecadeStat = (
      index: 1 | 2 | 3,
      label: string,
      sDate: string,
      eDate: string,
      tAmount: number,
      cAmount: number
    ) => {
      const tRound = Math.round(tAmount * 100) / 100;
      const cRound = Math.round(cAmount * 100) / 100;
      const pct =
        tRound > 0 ? Math.min(100, Math.round(((cRound / tRound) * 100) * 10) / 10) : 0;
      const sMs = new Date(`${sDate}T00:00:00`).getTime();
      const eMs = new Date(`${eDate}T23:59:59`).getTime();
      const nowTime = Date.now();
      const isCurrent = nowTime >= sMs && nowTime <= eMs;
      return {
        index,
        decadeNumber: index,
        label,
        startDate: sDate,
        endDate: eDate,
        targetAmount: tRound,
        collectedAmount: cRound,
        remainingAmount: Math.max(0, Math.round((tRound - cRound) * 100) / 100),
        percentage: pct,
        isCurrent,
      };
    };

    const decadeResults = [
      buildDecadeStat(
        1,
        '1-chi 10 kunlik (1–10 kunlar)',
        safeStartYmd,
        d1EndDateStr,
        decTargets.decade1,
        decadeCollectedTotals[0]
      ),
      buildDecadeStat(
        2,
        '2-chi 10 kunlik (11–20 kunlar)',
        d2StartDateStr,
        d2EndDateStr,
        decTargets.decade2,
        decadeCollectedTotals[1]
      ),
      buildDecadeStat(
        3,
        '3-chi 10 kunlik (21-kundan yakunigacha)',
        d3StartDateStr,
        safeEndYmd,
        decTargets.decade3,
        decadeCollectedTotals[2]
      ),
    ];

    const clientPlanResults = (plan.clientPlans || [])
      .filter((cp) => cp.clientId && !deletedIds.has(cp.clientId))
      .map((cp) => {
        const cObj = clientsMap.get(cp.clientId);
        const paidRec = paidClientsMap.get(cp.clientId);
        const tTotal = Math.round((cp.targetAmount || 0) * 100) / 100;
        const cTotal = paidRec ? paidRec.totalPaid : 0;
        const pctTotal =
          tTotal > 0 ? Math.min(100, Math.round(((cTotal / tTotal) * 100) * 10) / 10) : 0;

        const d1Target = Math.round((cp.decade1 || 0) * 100) / 100;
        const d1Coll = paidRec ? paidRec.decade1Paid : 0;
        const d1Pct =
          d1Target > 0 ? Math.min(100, Math.round(((d1Coll / d1Target) * 100) * 10) / 10) : 0;

        const d2Target = Math.round((cp.decade2 || 0) * 100) / 100;
        const d2Coll = paidRec ? paidRec.decade2Paid : 0;
        const d2Pct =
          d2Target > 0 ? Math.min(100, Math.round(((d2Coll / d2Target) * 100) * 10) / 10) : 0;

        const d3Target = Math.round((cp.decade3 || 0) * 100) / 100;
        const d3Coll = paidRec ? paidRec.decade3Paid : 0;
        const d3Pct =
          d3Target > 0 ? Math.min(100, Math.round(((d3Coll / d3Target) * 100) * 10) / 10) : 0;

        return {
          clientId: cp.clientId,
          clientName: cObj?.name || cp.clientName,
          clientCode: cp.clientCode || cObj?.region || '',
          clientPhone: cObj?.phone || cp.clientPhone,
          currentDebt: cObj ? cObj.currentDebt : cp.initialDebt,
          initialDebt: cp.initialDebt,
          targetAmount: tTotal,
          collectedAmount: cTotal,
          remainingAmount: Math.max(0, Math.round((tTotal - cTotal) * 100) / 100),
          percentage: pctTotal,
          decade1: {
            target: d1Target,
            collected: d1Coll,
            percentage: d1Pct,
          },
          decade2: {
            target: d2Target,
            collected: d2Coll,
            percentage: d2Pct,
          },
          decade3: {
            target: d3Target,
            collected: d3Coll,
            percentage: d3Pct,
          },
        };
      });

    const nowMs = Date.now();
    const endMs = endDateObj.getTime();
    const totalDays = inclusiveDays;
    const daysLeft = Math.max(0, Math.ceil((endMs - nowMs) / (1000 * 3600 * 24)));
    const isExpired = endMs < nowMs;

    return {
      targetResults,
      decadeResults,
      clientPlanResults,
      paidClientsInPeriod,
      overallPercentage: percentage,
      initialTotalDebt: Math.round(baselineTotalOldDebt * 100) / 100,
      totalDays,
      daysLeft,
      isExpired,
      totalPaymentsCount,
    };
  }

  // =========================================================================
  // CLIENT REMINDERS (Mijozlar bo'yicha eslatmalar — Kalendar va Jadval uchun)
  // =========================================================================

  public getReminders(): ClientReminder[] {
    const clients = this.getClients();
    const map = new Map<string, ClientReminder>();

    clients.forEach((c) => {
      if (Array.isArray(c.reminders)) {
        c.reminders.forEach((r) => {
          if (r && r.id && r.reminderDate) {
            map.set(r.id, {
              ...r,
              clientId: c.id,
              clientName: c.name,
              clientPhone: c.phone,
              clientAddress: c.address,
            });
          }
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.reminderDate !== b.reminderDate) {
        return a.reminderDate.localeCompare(b.reminderDate);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  public addReminder(data: {
    clientId: string;
    planId?: string;
    reminderDate: string;
    note: string;
    createdBy: string;
  }): { reminder: ClientReminder; updatedClient: Client | null } | null {
    if (guardOfflineMutation("Eslatma qo'shish")) return null;
    const client = this.getClientById(data.clientId);
    if (!client) return null;

    const nowStr = new Date().toISOString();
    const reminder: ClientReminder = {
      id: 'rem_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      clientId: client.id,
      clientName: client.name,
      clientPhone: client.phone,
      clientAddress: client.address,
      planItemId: data.planId,
      agentUsername: data.createdBy,
      reminderDate: data.reminderDate,
      note: data.note.trim(),
      createdAt: nowStr,
      status: 'kutilmoqda',
    };

    const existingReminders = Array.isArray(client.reminders) ? [...client.reminders] : [];
    existingReminders.unshift(reminder);

    const currentLogs = client.logs ? [...client.logs] : [];
    currentLogs.unshift({
      id: 'log_' + Date.now() + '_rem',
      clientId: client.id,
      author: data.createdBy,
      timestamp: nowStr,
      type: 'visit_action',
      title: `Eslatma belgilandi (${data.reminderDate})`,
      details: `${data.createdBy} tomonidan ${data.reminderDate} sanasiga eslatma qo'yildi: "${data.note.trim()}"`,
    });

    const updatedClient = this.updateClient(client.id, {
      reminders: existingReminders,
      logs: currentLogs,
    });

    return { reminder, updatedClient };
  }

  public toggleReminderStatus(
    reminderId: string,
    clientId: string,
    author: string
  ): Client | null {
    if (guardOfflineMutation("Eslatma holatini o'zgartirish")) return null;
    const client = this.getClientById(clientId);
    if (!client || !Array.isArray(client.reminders)) return null;

    const nowStr = new Date().toISOString();
    let toggledNote = '';
    let toggledDate = '';
    let finalStatus: 'kutilmoqda' | 'bajarildi' = 'bajarildi';

    const updatedReminders = client.reminders.map((r) => {
      if (r.id !== reminderId) return r;
      const nextStatus: 'kutilmoqda' | 'bajarildi' =
        r.status === 'bajarildi' ? 'kutilmoqda' : 'bajarildi';
      finalStatus = nextStatus;
      toggledNote = r.note;
      toggledDate = r.reminderDate;
      return {
        ...r,
        status: nextStatus,
        completedAt: nextStatus === 'bajarildi' ? nowStr : undefined,
        completedBy: nextStatus === 'bajarildi' ? author : undefined,
      };
    });

    const currentLogs = client.logs ? [...client.logs] : [];
    if (toggledNote) {
      currentLogs.unshift({
        id: 'log_' + Date.now() + '_rem_tick',
        clientId: client.id,
        author,
        timestamp: nowStr,
        type: 'visit_action',
        title:
          finalStatus === 'bajarildi'
            ? `Eslatma bajarildi (✓) — @${author}`
            : `Eslatma qayta kutilmoqda holatiga o'tkazildi — @${author}`,
        details: `Eslatma (${toggledDate}): "${toggledNote}". Holatni o'zgartirdi: @${author}`,
      });
    }

    return this.updateClient(client.id, {
      reminders: updatedReminders,
      logs: currentLogs,
    });
  }

  public deleteReminder(reminderId: string, clientId: string): Client | null {
    if (guardOfflineMutation("Eslatmani o'chirish")) return null;
    const client = this.getClientById(clientId);
    if (!client || !Array.isArray(client.reminders)) return null;

    const updatedReminders = client.reminders.filter((r) => r.id !== reminderId);
    return this.updateClient(client.id, {
      reminders: updatedReminders,
    });
  }
}

export const storageService = new StorageService();
