import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  buildDefaultBuiltInProfiles,
  ensureBuiltInProfilesSeeded,
  finalizeExpiredProfileDeletions,
  mergeManagedProfilesLists,
} from './src/utils/authCrypto.ts';
import { mergeDeviceSessionsLists } from './src/utils/deviceSessions.ts';

const PORT = 3000;
const DATA_DIR = path.join(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'shared_state.json');
const DB_WIPE_CUTOFF_TS = 1794400000000;
const SHARED_CLOUD_DOC_ID = 'shared_cloud_state_v1';

let firebaseCfg: any = null;
try {
  firebaseCfg = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  );
} catch {
  // ignore if missing
}

interface SharedStateStore {
  clients: Record<string, any>;
  dailyPlans: Record<string, any>;
  warehouseProducts: Record<string, any>;
  zakupIntakes: Record<string, any>;
  monthlyPlans: Record<string, any>;
  systemLogs: Record<string, any>;
  agentMonthlyPlanPermission?: {
    enabled: boolean;
    updatedAt: string;
    updatedBy: string;
  };
  managedProfiles?: Record<string, any>;
  deviceSessions?: any[];
  deletedClientIds: string[];
  deletedWarehouseIds: string[];
  deletedZakupIds: string[];
  deletedPlanIds: string[];
  updatedAt: number;
}

function isLegacyWipedRecord(id?: string | null): boolean {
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

function createEmptyState(): SharedStateStore {
  const defaultProfiles: Record<string, any> = {};
  for (const p of buildDefaultBuiltInProfiles()) {
    defaultProfiles[p.username] = p;
  }
  return {
    clients: {},
    dailyPlans: {},
    warehouseProducts: {},
    zakupIntakes: {},
    monthlyPlans: {},
    systemLogs: {},
    managedProfiles: defaultProfiles,
    deviceSessions: [],
    deletedClientIds: [],
    deletedWarehouseIds: [],
    deletedZakupIds: [],
    deletedPlanIds: [],
    updatedAt: Date.now(),
  };
}

function loadState(): SharedStateStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const rawProfiles = Array.isArray(parsed.managedProfiles)
        ? parsed.managedProfiles
        : parsed.managedProfiles && typeof parsed.managedProfiles === 'object'
        ? Object.values(parsed.managedProfiles)
        : [];
      const normalizedProfiles = mergeManagedProfilesLists([rawProfiles]);
      const profilesMap: Record<string, any> = {};
      for (const p of normalizedProfiles) {
        profilesMap[p.username] = p;
      }
      const cleanedWhMap: Record<string, any> = {};
      if (parsed.warehouseProducts && typeof parsed.warehouseProducts === 'object') {
        for (const [k, v] of Object.entries(parsed.warehouseProducts)) {
          if (v && typeof v === 'object') {
            const { yukXatiName: _drop, ...rest } = v as any;
            cleanedWhMap[k] = rest;
          }
        }
      }
      return {
        clients: parsed.clients || {},
        dailyPlans: parsed.dailyPlans || {},
        warehouseProducts: cleanedWhMap,
        zakupIntakes: parsed.zakupIntakes || {},
        monthlyPlans: parsed.monthlyPlans || {},
        systemLogs: parsed.systemLogs || {},
        agentMonthlyPlanPermission:
          parsed.agentMonthlyPlanPermission && typeof parsed.agentMonthlyPlanPermission === 'object'
            ? {
                enabled: Boolean(parsed.agentMonthlyPlanPermission.enabled),
                updatedAt: String(parsed.agentMonthlyPlanPermission.updatedAt || ''),
                updatedBy: String(parsed.agentMonthlyPlanPermission.updatedBy || ''),
              }
            : undefined,
        managedProfiles: profilesMap,
        deviceSessions: mergeDeviceSessionsLists([parsed.deviceSessions]),
        deletedClientIds: Array.isArray(parsed.deletedClientIds) ? parsed.deletedClientIds : [],
        deletedWarehouseIds: Array.isArray(parsed.deletedWarehouseIds)
          ? parsed.deletedWarehouseIds
          : [],
        deletedZakupIds: Array.isArray(parsed.deletedZakupIds) ? parsed.deletedZakupIds : [],
        deletedPlanIds: Array.isArray(parsed.deletedPlanIds) ? parsed.deletedPlanIds : [],
        updatedAt: parsed.updatedAt || Date.now(),
      };
    }
  } catch (err) {
    console.error('Failed to load shared_state.json:', err);
  }
  return createEmptyState();
}

function finalizeExpiredServerProfiles(): boolean {
  const currentList = sharedState.managedProfiles
    ? Object.values(sharedState.managedProfiles)
    : buildDefaultBuiltInProfiles();
  const seeded = ensureBuiltInProfilesSeeded(currentList);
  const { profiles: nextList, finalized } = finalizeExpiredProfileDeletions(seeded);
  if (finalized.length > 0) {
    const nextMap: Record<string, any> = {};
    for (const p of nextList) {
      nextMap[p.username] = p;
    }
    sharedState.managedProfiles = nextMap;
    for (const fp of finalized) {
      const logId = `log_del_final_${fp.username}_${Date.now()}`;
      sharedState.systemLogs[logId] = {
        id: logId,
        timestamp: new Date().toISOString(),
        userId: fp.deleteRequestedBy || 'adminc1',
        userRole: 'admin',
        actionType: 'profil_ochirildi',
        actionTitle: `Profil 12 soatlik muddat tugagach o'chirildi (@${fp.username})`,
        details: `${fp.name} (@${fp.username}, ${fp.role}) profili 12 soatlik kutish muddati tugagani sababli avtomatik o'chirildi. Barcha eski yozuvlari tizimda saqlanib qoldi.`,
        ipAddress: 'server',
      };
    }
    scheduleSaveState(true);
    return true;
  }
  return false;
}

const sharedState: SharedStateStore = loadState();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let cloudPushInFlight = false;
let cloudPushQueued = false;
let serverFirestoreCooldownUntil = 0;
let serverFirestoreConsecutive429s = 0;
const SNAP_META_DOC_ID = 'sync_snap_v2_meta';
const MONTHLY_PLANS_INDEX_DOC_ID = 'sync_snap_v2_monthly_plans_index';
const MANAGED_PROFILES_DOC_ID = 'sync_snap_v2_managed_profiles';
const DEVICE_SESSIONS_DOC_ID = 'sync_snap_v2_device_sessions';
const ZAKUP_INTAKES_DOC_ID = 'sync_snap_v2_zakup_intakes';
const MONTHLY_PLAN_DOC_MONTH_KEY = '__monthly_plan_doc__';

function chunkServerItemsAsWrappedJsonStrings<T>(items: T[], maxBytes = 320_000): string[] {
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

const lastServerDocJsonById = new Map<string, string>();

async function patchServerFirestoreDoc(
  docId: string,
  jsonStr: string,
  monthKey = '__sync_snapshot__',
  skipIfSameJson = false
): Promise<'ok' | 'quota' | 'error'> {
  if (skipIfSameJson && lastServerDocJsonById.get(docId) === jsonStr) {
    return 'ok';
  }
  if (Date.now() < serverFirestoreCooldownUntil) return 'quota';
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseCfg.projectId}/databases/${firebaseCfg.firestoreDatabaseId}/documents/monthlyPlans/${docId}?key=${firebaseCfg.apiKey}`;
    const r = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          id: { stringValue: docId },
          monthKey: { stringValue: monthKey },
          payloadJson: { stringValue: jsonStr },
          updatedAt: { stringValue: new Date().toISOString() },
        },
      }),
    });
    if (r.status === 200) {
      serverFirestoreCooldownUntil = 0;
      serverFirestoreConsecutive429s = 0;
      lastServerDocJsonById.set(docId, jsonStr);
      return 'ok';
    }
    if (r.status === 429) {
      serverFirestoreConsecutive429s += 1;
      serverFirestoreCooldownUntil = Date.now() + Math.min(300_000, 60_000 * serverFirestoreConsecutive429s);
      return 'quota';
    }
    return 'error';
  } catch {
    return 'error';
  }
}

async function patchServerDocsWithConcurrency(
  tasks: Array<{ docId: string; jsonStr: string; monthKey?: string; skipIfSame?: boolean }>,
  concurrency = 6
): Promise<'ok' | 'quota'> {
  if (tasks.length === 0) return 'ok';
  for (let i = 0; i < tasks.length; i += concurrency) {
    const batch = tasks.slice(i, i + concurrency);
    const statuses = await Promise.all(
      batch.map((t) =>
        patchServerFirestoreDoc(t.docId, t.jsonStr, t.monthKey || '__sync_snapshot__', Boolean(t.skipIfSame))
      )
    );
    if (statuses.includes('quota')) {
      return 'quota';
    }
  }
  return 'ok';
}

async function readServerFirestoreDoc(docId: string): Promise<any | null> {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseCfg.projectId}/databases/${firebaseCfg.firestoreDatabaseId}/documents/monthlyPlans/${docId}?key=${firebaseCfg.apiKey}`;
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return null;
    const docData: any = await r.json();
    const rawJson = docData?.fields?.payloadJson?.stringValue;
    if (rawJson && typeof rawJson === 'string') {
      lastServerDocJsonById.set(docId, rawJson);
      return JSON.parse(rawJson);
    }
  } catch {
    // ignore
  }
  return null;
}

let serverHasPulledCloudOnce = false;
let lastPulledCloudMetaUpdatedAt = '';
let lastPulledMonthlyIndexUpdatedAt = '';
let lastPulledProfilesUpdatedAt = '';
let lastPulledDevicesUpdatedAt = '';
let lastPulledZakupUpdatedAt = '';
let cachedSerializedJson = '';
let cachedSerializedAt = -1;

async function pushServerStateToFirestoreCloud(): Promise<void> {
  if (!firebaseCfg || !firebaseCfg.projectId || !firebaseCfg.apiKey) return;
  if (Date.now() < serverFirestoreCooldownUntil) return;
  if (cloudPushInFlight) {
    cloudPushQueued = true;
    return;
  }
  cloudPushInFlight = true;
  try {
    do {
      cloudPushQueued = false;
      if (Date.now() < serverFirestoreCooldownUntil) break;
      await pullServerStateFromFirestoreCloud();
      const snapshot = serializeStateResponse();
      if (
        snapshot.clients.length === 0 &&
        snapshot.warehouseProducts.length === 0 &&
        snapshot.zakupIntakes.length === 0 &&
        snapshot.dailyPlans.length === 0 &&
        snapshot.monthlyPlans.length === 0 &&
        snapshot.deletedClientIds.length === 0 &&
        snapshot.deletedWarehouseIds.length === 0 &&
        snapshot.deletedZakupIds.length === 0 &&
        snapshot.deletedPlanIds.length === 0
      ) {
        break;
      }
      const compactClients = (snapshot.clients || []).map((c: any) => ({
        ...c,
        logs:
          Array.isArray(c.logs) && c.logs.length > 60
            ? c.logs.filter(
                (l: any, idx: number) =>
                  idx < 60 ||
                  l?.type === 'created' ||
                  l?.type === 'payment' ||
                  l?.type === 'product_added'
              )
            : c.logs || [],
      }));
      const compactWh = (snapshot.warehouseProducts || []).map((w: any) => ({
        ...w,
        stockHistory:
          Array.isArray(w.stockHistory) && w.stockHistory.length > 35
            ? w.stockHistory.slice(0, 35)
            : w.stockHistory || [],
      }));
      const compactPlans = snapshot.dailyPlans || [];
      const compactLogs = (snapshot.systemLogs || []).slice(0, 2500);
      const cleanMonthlyPlans = snapshot.monthlyPlans || [];
      const deletedMonthlyPlanIds = (snapshot.deletedPlanIds || []).filter(
        (id: string) => typeof id === 'string' && (id.startsWith('mp_') || id.startsWith('mpp_'))
      );

      const mpTasks = cleanMonthlyPlans
        .filter((mp: any) => mp && mp.id)
        .map((mp: any) => ({
          docId: mp.id,
          jsonStr: JSON.stringify(mp),
          monthKey: MONTHLY_PLAN_DOC_MONTH_KEY,
          skipIfSame: true,
        }));
      if ((await patchServerDocsWithConcurrency(mpTasks, 6)) === 'quota') break;

      const idxPlanIds = cleanMonthlyPlans.map((m: any) => m.id);
      let needPatchIdx = true;
      const prevIdxJson = lastServerDocJsonById.get(MONTHLY_PLANS_INDEX_DOC_ID);
      if (prevIdxJson) {
        try {
          const prevIdx = JSON.parse(prevIdxJson);
          if (
            JSON.stringify(prevIdx?.planIds || []) === JSON.stringify(idxPlanIds) &&
            JSON.stringify(prevIdx?.deletedMonthlyPlanIds || []) === JSON.stringify(deletedMonthlyPlanIds)
          ) {
            needPatchIdx = false;
          }
        } catch {
          needPatchIdx = true;
        }
      }
      if (needPatchIdx) {
        const idxUpdatedAt = new Date().toISOString();
        const idxRes = await patchServerFirestoreDoc(
          MONTHLY_PLANS_INDEX_DOC_ID,
          JSON.stringify({
            planIds: idxPlanIds,
            deletedMonthlyPlanIds,
            updatedAt: idxUpdatedAt,
          })
        );
        if (idxRes === 'quota') break;
        if (idxRes === 'ok') {
          lastPulledMonthlyIndexUpdatedAt = idxUpdatedAt;
        }
      }

      const clientChunkJsons = chunkServerItemsAsWrappedJsonStrings(compactClients, 320_000);
      const warehouseChunkJsons = chunkServerItemsAsWrappedJsonStrings(compactWh, 320_000);
      const planChunkJsons = chunkServerItemsAsWrappedJsonStrings(compactPlans, 320_000);
      const logChunkJsons = chunkServerItemsAsWrappedJsonStrings(compactLogs, 300_000);

      const chunkTasks: Array<{ docId: string; jsonStr: string; skipIfSame?: boolean }> = [];
      for (let i = 0; i < clientChunkJsons.length; i++) {
        chunkTasks.push({ docId: `sync_snap_v2_clients_${i}`, jsonStr: clientChunkJsons[i], skipIfSame: true });
      }
      for (let i = 0; i < warehouseChunkJsons.length; i++) {
        chunkTasks.push({ docId: `sync_snap_v2_warehouse_${i}`, jsonStr: warehouseChunkJsons[i], skipIfSame: true });
      }
      for (let i = 0; i < planChunkJsons.length; i++) {
        chunkTasks.push({ docId: `sync_snap_v2_plans_${i}`, jsonStr: planChunkJsons[i], skipIfSame: true });
      }
      for (let i = 0; i < logChunkJsons.length; i++) {
        chunkTasks.push({ docId: `sync_snap_v2_logs_${i}`, jsonStr: logChunkJsons[i], skipIfSame: true });
      }
      if ((await patchServerDocsWithConcurrency(chunkTasks, 6)) === 'quota') break;

      const pushedAt = new Date().toISOString();
      if (Array.isArray(snapshot.managedProfiles) && snapshot.managedProfiles.length > 0) {
        const profRes = await patchServerFirestoreDoc(
          MANAGED_PROFILES_DOC_ID,
          JSON.stringify({ profiles: snapshot.managedProfiles, updatedAt: pushedAt })
        );
        if (profRes === 'quota') break;
      }
      if (Array.isArray(snapshot.deviceSessions) && snapshot.deviceSessions.length > 0) {
        const devRes = await patchServerFirestoreDoc(
          DEVICE_SESSIONS_DOC_ID,
          JSON.stringify({ sessions: snapshot.deviceSessions, updatedAt: pushedAt })
        );
        if (devRes === 'quota') break;
      }
      if (snapshot.zakupIntakes.length > 0 || snapshot.deletedZakupIds.length > 0) {
        const zakupRes = await patchServerFirestoreDoc(
          ZAKUP_INTAKES_DOC_ID,
          JSON.stringify({
            items: snapshot.zakupIntakes,
            deletedIds: snapshot.deletedZakupIds,
            updatedAt: pushedAt,
          })
        );
        if (zakupRes === 'quota') break;
      }

      const metaPayloadObj: Record<string, any> = {
        clientChunksCount: clientChunkJsons.length,
        warehouseChunksCount: warehouseChunkJsons.length,
        planChunksCount: planChunkJsons.length,
        logChunksCount: logChunkJsons.length,
        systemLogs: compactLogs.slice(0, 80),
        monthlyPlanIds: cleanMonthlyPlans.map((m: any) => m.id),
        monthlyPlans: cleanMonthlyPlans,
        agentMonthlyPlanPermission: snapshot.agentMonthlyPlanPermission || null,
        managedProfiles: snapshot.managedProfiles || null,
        deviceSessions: snapshot.deviceSessions || null,
        deletedClientIds: snapshot.deletedClientIds || [],
        deletedWarehouseIds: snapshot.deletedWarehouseIds || [],
        deletedZakupIds: snapshot.deletedZakupIds || [],
        deletedPlanIds: snapshot.deletedPlanIds || [],
        updatedAt: pushedAt,
      };
      let metaStr = JSON.stringify(metaPayloadObj);
      if (metaStr.length > 720_000) {
        delete metaPayloadObj.monthlyPlans;
        metaPayloadObj.systemLogs = compactLogs.slice(0, 40);
        metaStr = JSON.stringify(metaPayloadObj);
      }

      const metaRes = await patchServerFirestoreDoc(SNAP_META_DOC_ID, metaStr);
      if (metaRes === 'ok') {
        lastPulledCloudMetaUpdatedAt = pushedAt;
      }
    } while (cloudPushQueued);
  } finally {
    cloudPushInFlight = false;
  }
}

async function pushServerDeviceSessionsOnlyToFirestoreCloud(): Promise<void> {
  if (!firebaseCfg || !firebaseCfg.projectId || !firebaseCfg.apiKey) return;
  if (Date.now() < serverFirestoreCooldownUntil) return;
  const sessions = mergeDeviceSessionsLists([sharedState.deviceSessions]);
  if (sessions.length === 0) return;
  const nowIso = new Date().toISOString();
  const res = await patchServerFirestoreDoc(
    DEVICE_SESSIONS_DOC_ID,
    JSON.stringify({ sessions, updatedAt: nowIso })
  );
  if (res === 'ok') {
    lastPulledDevicesUpdatedAt = nowIso;
  }
}

async function pullServerStateFromFirestoreCloud(forceFull = false): Promise<void> {
  if (!firebaseCfg || !firebaseCfg.projectId || !firebaseCfg.apiKey) return;
  try {
    const [meta, monthlyIndex, profilesDoc, devicesDoc, zakupDoc] = await Promise.all([
      readServerFirestoreDoc(SNAP_META_DOC_ID),
      readServerFirestoreDoc(MONTHLY_PLANS_INDEX_DOC_ID),
      readServerFirestoreDoc(MANAGED_PROFILES_DOC_ID),
      readServerFirestoreDoc(DEVICE_SESSIONS_DOC_ID),
      readServerFirestoreDoc(ZAKUP_INTAKES_DOC_ID),
    ]);
    const indexUpdatedAt =
      monthlyIndex && typeof monthlyIndex.updatedAt === 'string' ? monthlyIndex.updatedAt : '';
    const profilesUpdatedAt =
      profilesDoc && typeof profilesDoc.updatedAt === 'string' ? profilesDoc.updatedAt : '';
    const devicesUpdatedAt =
      devicesDoc && typeof devicesDoc.updatedAt === 'string' ? devicesDoc.updatedAt : '';
    const zakupUpdatedAt =
      zakupDoc && typeof zakupDoc.updatedAt === 'string' ? zakupDoc.updatedAt : '';
    const standaloneProfiles = Array.isArray(profilesDoc)
      ? profilesDoc
      : Array.isArray(profilesDoc?.profiles)
      ? profilesDoc.profiles
      : undefined;
    const standaloneDeviceSessions = Array.isArray(devicesDoc)
      ? devicesDoc
      : Array.isArray(devicesDoc?.sessions)
      ? devicesDoc.sessions
      : undefined;
    const standaloneZakupIntakes = Array.isArray(zakupDoc)
      ? zakupDoc
      : Array.isArray(zakupDoc?.items)
      ? zakupDoc.items
      : [];
    const standaloneDeletedZakupIds = Array.isArray(zakupDoc?.deletedIds)
      ? zakupDoc.deletedIds
      : [];

    if (meta && typeof meta === 'object') {
      const metaUpdatedAt = typeof meta.updatedAt === 'string' ? meta.updatedAt : '';
      if (
        !forceFull &&
        serverHasPulledCloudOnce &&
        metaUpdatedAt &&
        metaUpdatedAt === lastPulledCloudMetaUpdatedAt &&
        indexUpdatedAt === lastPulledMonthlyIndexUpdatedAt
      ) {
        // Fast incremental merge ONLY for profiles/devices/zakup if any of them updated
        const lightPatch: Record<string, any> = {};
        if (profilesUpdatedAt !== lastPulledProfilesUpdatedAt && standaloneProfiles) {
          lightPatch.managedProfiles = standaloneProfiles;
          lastPulledProfilesUpdatedAt = profilesUpdatedAt;
        }
        if (devicesUpdatedAt !== lastPulledDevicesUpdatedAt && standaloneDeviceSessions) {
          lightPatch.deviceSessions = standaloneDeviceSessions;
          lastPulledDevicesUpdatedAt = devicesUpdatedAt;
        }
        if (zakupUpdatedAt !== lastPulledZakupUpdatedAt) {
          lightPatch.zakupIntakes = standaloneZakupIntakes;
          lightPatch.deletedZakupIds = standaloneDeletedZakupIds;
          lastPulledZakupUpdatedAt = zakupUpdatedAt;
        }
        if (Object.keys(lightPatch).length > 0) {
          mergePayloadIntoState(lightPatch, 'none');
        }
        return;
      }

      const clientChunksCount = Math.max(Number(meta.clientChunksCount) || 0, 1);
      const warehouseChunksCount = Math.max(Number(meta.warehouseChunksCount) || 0, 1);
      const planChunksCount = Math.max(Number(meta.planChunksCount) || 0, 1);
      const logChunksCount = Number(meta.logChunksCount) || 0;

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

      const fetchTasks: Promise<{ kind: string; data: any }>[] = [];
      for (let i = 0; i < clientChunksCount; i++) {
        fetchTasks.push(readServerFirestoreDoc(`sync_snap_v2_clients_${i}`).then((data) => ({ kind: 'clients', data })));
      }
      for (let i = 0; i < warehouseChunksCount; i++) {
        fetchTasks.push(readServerFirestoreDoc(`sync_snap_v2_warehouse_${i}`).then((data) => ({ kind: 'warehouse', data })));
      }
      for (let i = 0; i < planChunksCount; i++) {
        fetchTasks.push(readServerFirestoreDoc(`sync_snap_v2_plans_${i}`).then((data) => ({ kind: 'plans', data })));
      }
      for (let i = 0; i < logChunksCount; i++) {
        fetchTasks.push(readServerFirestoreDoc(`sync_snap_v2_logs_${i}`).then((data) => ({ kind: 'logs', data })));
      }
      for (const pid of standalonePlanIds) {
        fetchTasks.push(readServerFirestoreDoc(pid).then((data) => ({ kind: 'mp', data })));
      }

      const fetched = await Promise.all(fetchTasks);
      const clients: any[] = [];
      const warehouseProducts: any[] = [];
      const dailyPlans: any[] = [];
      const chunkedLogs: any[] = [];
      const standaloneMonthlyPlans: any[] = [];

      for (const f of fetched) {
        if (f.kind === 'clients' && Array.isArray(f.data?.items)) clients.push(...f.data.items);
        else if (f.kind === 'warehouse' && Array.isArray(f.data?.items)) warehouseProducts.push(...f.data.items);
        else if (f.kind === 'plans' && Array.isArray(f.data?.items)) dailyPlans.push(...f.data.items);
        else if (f.kind === 'logs' && Array.isArray(f.data?.items)) chunkedLogs.push(...f.data.items);
        else if (f.kind === 'mp' && f.data && typeof f.data === 'object' && f.data.id) {
          standaloneMonthlyPlans.push(f.data);
        }
      }

      const combinedLogsMap = new Map<string, any>();
      if (Array.isArray(meta.systemLogs)) {
        meta.systemLogs.forEach((l: any) => {
          if (l && l.id) combinedLogsMap.set(l.id, l);
        });
      }
      chunkedLogs.forEach((l: any) => {
        if (l && l.id) combinedLogsMap.set(l.id, l);
      });
      mergePayloadIntoState(
        {
          clients,
          warehouseProducts,
          zakupIntakes: standaloneZakupIntakes,
          dailyPlans,
          monthlyPlans: [
            ...(Array.isArray(meta.monthlyPlans) ? meta.monthlyPlans : []),
            ...standaloneMonthlyPlans,
          ],
          agentMonthlyPlanPermission:
            meta.agentMonthlyPlanPermission && typeof meta.agentMonthlyPlanPermission === 'object'
              ? meta.agentMonthlyPlanPermission
              : undefined,
          managedProfiles: mergeManagedProfilesLists([
            Array.isArray(meta.managedProfiles) ? meta.managedProfiles : undefined,
            standaloneProfiles,
          ]),
          deviceSessions: mergeDeviceSessionsLists([
            Array.isArray(meta.deviceSessions) ? meta.deviceSessions : undefined,
            standaloneDeviceSessions,
          ]),
          systemLogs: Array.from(combinedLogsMap.values()),
          deletedClientIds: Array.isArray(meta.deletedClientIds) ? meta.deletedClientIds : [],
          deletedWarehouseIds: Array.isArray(meta.deletedWarehouseIds) ? meta.deletedWarehouseIds : [],
          deletedZakupIds: Array.from(
            new Set<string>([
              ...(Array.isArray(meta.deletedZakupIds) ? meta.deletedZakupIds : []),
              ...standaloneDeletedZakupIds,
            ])
          ),
          deletedPlanIds: Array.from(deletedPlanIdsSet),
        },
        'none'
      );
      if (metaUpdatedAt) {
        lastPulledCloudMetaUpdatedAt = metaUpdatedAt;
      }
      lastPulledMonthlyIndexUpdatedAt = indexUpdatedAt;
      lastPulledProfilesUpdatedAt = profilesUpdatedAt;
      lastPulledDevicesUpdatedAt = devicesUpdatedAt;
      lastPulledZakupUpdatedAt = zakupUpdatedAt;
      serverHasPulledCloudOnce = true;
      return;
    }
    const legacy = await readServerFirestoreDoc(SHARED_CLOUD_DOC_ID);
    if (legacy && typeof legacy === 'object') {
      mergePayloadIntoState(legacy, 'none');
    }
    serverHasPulledCloudOnce = true;
  } catch {
    // ignore
  }
}

let diskWriteInFlight = false;
let diskWriteQueued = false;

async function flushStateToDiskAsync(): Promise<void> {
  if (diskWriteInFlight) {
    diskWriteQueued = true;
    return;
  }
  diskWriteInFlight = true;
  try {
    do {
      diskWriteQueued = false;
      await fs.promises.mkdir(DATA_DIR, { recursive: true });
      await fs.promises.writeFile(STATE_FILE, JSON.stringify(sharedState), 'utf8');
    } while (diskWriteQueued);
  } catch (err) {
    console.error('Failed to write shared_state.json:', err);
  } finally {
    diskWriteInFlight = false;
  }
}

function scheduleSaveState(triggerMode: boolean | 'full' | 'device_only' | 'none' = 'full'): void {
  const mode: 'full' | 'device_only' | 'none' =
    triggerMode === true
      ? 'full'
      : triggerMode === false
      ? 'none'
      : triggerMode;
  sharedState.updatedAt = Date.now();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void flushStateToDiskAsync();
    if (mode === 'full') {
      pushServerStateToFirestoreCloud();
    } else if (mode === 'device_only') {
      pushServerDeviceSessionsOnlyToFirestoreCloud();
    }
  }, 150);
}

function getRecordTimestamp(item: any): number {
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
    item.timestamp,
  ];
  let maxMs = 0;
  for (const c of candidates) {
    if (!c) continue;
    const ms = new Date(c).getTime();
    if (!isNaN(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

function getPlanCloseMs(item: any): number {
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

function getPlanReopenMs(item: any): number {
  if (!item || typeof item !== 'object' || !item.reopenedAt) return 0;
  const ms = new Date(item.reopenedAt).getTime();
  return isNaN(ms) ? 0 : ms;
}

function shouldIncomingPlanReplaceServer(existing: any, incoming: any): boolean {
  const incClosed = Boolean(incoming.isClosed || incoming.status === 'yopildi');
  const exClosed = Boolean(existing.isClosed || existing.status === 'yopildi');
  const incReopenMs = getPlanReopenMs(incoming);
  const exReopenMs = getPlanReopenMs(existing);
  const incCloseMs = getPlanCloseMs(incoming);
  const exCloseMs = getPlanCloseMs(existing);

  if (!incClosed && incReopenMs > 0 && exClosed) {
    return incReopenMs >= exCloseMs;
  }
  if (incClosed && !exClosed && exReopenMs > 0) {
    return incCloseMs > exReopenMs;
  }
  return getRecordTimestamp(incoming) >= getRecordTimestamp(existing);
}

function mergePayloadIntoState(
  payload: any,
  triggerCloudPush: boolean | 'full' | 'device_only' | 'none' = 'full'
): void {
  if (!payload || typeof payload !== 'object') return;

  const delClientsSet = new Set<string>(sharedState.deletedClientIds);
  const delWhSet = new Set<string>(sharedState.deletedWarehouseIds);
  const delZakupSet = new Set<string>(sharedState.deletedZakupIds || []);
  const delPlansSet = new Set<string>(sharedState.deletedPlanIds);

  if (Array.isArray(payload.deletedClientIds)) {
    for (const id of payload.deletedClientIds) {
      if (id && typeof id === 'string') {
        delClientsSet.add(id);
        delete sharedState.clients[id];
      }
    }
  }

  if (Array.isArray(payload.deletedWarehouseIds)) {
    for (const id of payload.deletedWarehouseIds) {
      if (id && typeof id === 'string') {
        delWhSet.add(id);
        delete sharedState.warehouseProducts[id];
      }
    }
  }

  if (Array.isArray(payload.deletedZakupIds)) {
    for (const id of payload.deletedZakupIds) {
      if (id && typeof id === 'string') {
        delZakupSet.add(id);
        delete sharedState.zakupIntakes[id];
      }
    }
  }

  if (Array.isArray(payload.deletedPlanIds)) {
    for (const id of payload.deletedPlanIds) {
      if (id && typeof id === 'string') {
        delPlansSet.add(id);
        delete sharedState.dailyPlans[id];
        delete sharedState.monthlyPlans[id];
      }
    }
  }

  sharedState.deletedClientIds = Array.from(delClientsSet);
  sharedState.deletedWarehouseIds = Array.from(delWhSet);
  sharedState.deletedZakupIds = Array.from(delZakupSet);
  sharedState.deletedPlanIds = Array.from(delPlansSet);

  // Purge any monthly plans marked as deleted
  for (const mpId of Object.keys(sharedState.monthlyPlans)) {
    if (delPlansSet.has(mpId)) {
      delete sharedState.monthlyPlans[mpId];
    }
  }

  // Purge any plans belonging to deleted clients
  for (const [planId, plan] of Object.entries(sharedState.dailyPlans)) {
    if (!plan || delClientsSet.has(plan.clientId) || delPlansSet.has(planId)) {
      delete sharedState.dailyPlans[planId];
    }
  }

  if (Array.isArray(payload.clients)) {
    for (const c of payload.clients) {
      if (!c || !c.id || delClientsSet.has(c.id) || isLegacyWipedRecord(c.id)) continue;
      const existing = sharedState.clients[c.id];
      if (!existing) {
        sharedState.clients[c.id] = c;
      } else {
        const incomingMs = getRecordTimestamp(c);
        const existingMs = getRecordTimestamp(existing);
        const incomingLogsLen = Array.isArray(c.logs) ? c.logs.length : 0;
        const existingLogsLen = Array.isArray(existing.logs) ? existing.logs.length : 0;
        if (
          incomingMs > existingMs ||
          (incomingMs === existingMs && incomingLogsLen >= existingLogsLen)
        ) {
          sharedState.clients[c.id] = c;
        }
      }
    }
  }

  if (Array.isArray(payload.warehouseProducts)) {
    for (const rawW of payload.warehouseProducts) {
      if (!rawW || !rawW.id || delWhSet.has(rawW.id) || isLegacyWipedRecord(rawW.id)) continue;
      const { yukXatiName: _drop, ...w } = rawW as any;
      const existing = sharedState.warehouseProducts[w.id];
      if (!existing) {
        sharedState.warehouseProducts[w.id] = w;
      } else {
        const incomingMs = getRecordTimestamp(w);
        const existingMs = getRecordTimestamp(existing);
        const incomingEdits = w.initialEditCount || 0;
        const existingEdits = existing.initialEditCount || 0;
        const incomingHist = Array.isArray(w.stockHistory) ? w.stockHistory.length : 0;
        const existingHist = Array.isArray(existing.stockHistory) ? existing.stockHistory.length : 0;
        if (
          incomingMs > existingMs ||
          (incomingMs === existingMs &&
            (incomingEdits > existingEdits || incomingHist >= existingHist))
        ) {
          const resolvedSecondary =
            w.secondaryName !== undefined ? w.secondaryName : existing.secondaryName;
          sharedState.warehouseProducts[w.id] = {
            ...w,
            ...(resolvedSecondary ? { secondaryName: resolvedSecondary } : { secondaryName: undefined }),
          };
        } else if (existing.secondaryName === undefined && w.secondaryName !== undefined) {
          sharedState.warehouseProducts[w.id] = {
            ...existing,
            secondaryName: w.secondaryName,
          };
        }
      }
    }
  }

  if (Array.isArray(payload.dailyPlans)) {
    for (const p of payload.dailyPlans) {
      if (
        !p ||
        !p.id ||
        !p.clientId ||
        delPlansSet.has(p.id) ||
        delClientsSet.has(p.clientId) ||
        isLegacyWipedRecord(p.id) ||
        isLegacyWipedRecord(p.clientId)
      ) {
        continue;
      }
      const existing = sharedState.dailyPlans[p.id];
      if (!existing) {
        sharedState.dailyPlans[p.id] = p;
      } else if (shouldIncomingPlanReplaceServer(existing, p)) {
        sharedState.dailyPlans[p.id] = p;
      }
    }
  }

  if (Array.isArray(payload.zakupIntakes)) {
    if (!sharedState.zakupIntakes) sharedState.zakupIntakes = {};
    for (const z of payload.zakupIntakes) {
      if (!z || !z.id || delZakupSet.has(z.id) || isLegacyWipedRecord(z.id)) continue;
      const existing = sharedState.zakupIntakes[z.id];
      if (!existing || getRecordTimestamp(z) >= getRecordTimestamp(existing)) {
        sharedState.zakupIntakes[z.id] = z;
      }
    }
  }

  if (Array.isArray(payload.monthlyPlans)) {
    for (const mp of payload.monthlyPlans) {
      if (!mp || !mp.id || delPlansSet.has(mp.id) || isLegacyWipedRecord(mp.id)) continue;
      if (mp.id === 'app_setting_agent_monthly_plan') continue;
      const existing = sharedState.monthlyPlans[mp.id];
      if (!existing) {
        sharedState.monthlyPlans[mp.id] = mp;
      } else {
        const incomingMs = getRecordTimestamp(mp);
        const existingMs = getRecordTimestamp(existing);
        const inHist = Array.isArray(mp.editHistory) ? mp.editHistory.length : 0;
        const exHist = Array.isArray(existing.editHistory) ? existing.editHistory.length : 0;
        if (inHist > exHist || (inHist === exHist && incomingMs >= existingMs)) {
          sharedState.monthlyPlans[mp.id] = mp;
        }
      }
    }
  }

  if (
    payload.agentMonthlyPlanPermission &&
    typeof payload.agentMonthlyPlanPermission === 'object'
  ) {
    const incoming = payload.agentMonthlyPlanPermission;
    const incomingMs = incoming.updatedAt ? new Date(incoming.updatedAt).getTime() : 0;
    const existingMs = sharedState.agentMonthlyPlanPermission?.updatedAt
      ? new Date(sharedState.agentMonthlyPlanPermission.updatedAt).getTime()
      : 0;
    if (!sharedState.agentMonthlyPlanPermission || incomingMs >= existingMs) {
      sharedState.agentMonthlyPlanPermission = {
        enabled: Boolean(incoming.enabled),
        updatedAt: typeof incoming.updatedAt === 'string' ? incoming.updatedAt : new Date().toISOString(),
        updatedBy: typeof incoming.updatedBy === 'string' ? incoming.updatedBy : '',
      };
    }
  }

  if (Array.isArray(payload.managedProfiles)) {
    const existingList = sharedState.managedProfiles
      ? Object.values(sharedState.managedProfiles)
      : buildDefaultBuiltInProfiles();
    const mergedList = mergeManagedProfilesLists([existingList, payload.managedProfiles]);
    const nextMap: Record<string, any> = {};
    for (const p of mergedList) {
      nextMap[p.username] = p;
    }
    sharedState.managedProfiles = nextMap;
  }
  finalizeExpiredServerProfiles();

  if (Array.isArray(payload.deviceSessions)) {
    sharedState.deviceSessions = mergeDeviceSessionsLists([
      sharedState.deviceSessions,
      payload.deviceSessions,
    ]);
  }

  if (Array.isArray(payload.systemLogs)) {
    for (const l of payload.systemLogs) {
      if (!l || !l.id || isLegacyWipedRecord(l.id)) continue;
      sharedState.systemLogs[l.id] = l;
    }
    // Retain at least all logs from the last 15 days (min 5+ days guaranteed), up to 3000 entries
    const allLogs: any[] = Object.values(sharedState.systemLogs).sort(
      (a: any, b: any) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
    );
    const cutoff15Days = Date.now() - 15 * 24 * 60 * 60 * 1000;
    const retained = allLogs.filter((item: any, idx: number) => {
      if (idx >= 3000) return false;
      if (idx < 2500) return true;
      const ts = new Date(item?.timestamp || 0).getTime();
      return !isNaN(ts) && ts >= cutoff15Days;
    });
    if (retained.length < allLogs.length) {
      const nextLogs: Record<string, any> = {};
      for (const item of retained) {
        nextLogs[item.id] = item;
      }
      sharedState.systemLogs = nextLogs;
    }
  }

  if (Array.isArray(payload.deletedLogIds) && payload.deletedLogIds.length > 0) {
    for (const id of payload.deletedLogIds) {
      delete sharedState.systemLogs[id];
    }
  }

  scheduleSaveState(triggerCloudPush);
}

function serializeStateResponse() {
  const delClientsSet = new Set<string>(sharedState.deletedClientIds);
  const delWhSet = new Set<string>(sharedState.deletedWarehouseIds);
  const delZakupSet = new Set<string>(sharedState.deletedZakupIds || []);
  const delPlansSet = new Set<string>(sharedState.deletedPlanIds);

  return {
    clients: Object.values(sharedState.clients).filter(
      (c: any) => c && c.id && !delClientsSet.has(c.id) && !isLegacyWipedRecord(c.id)
    ),
    warehouseProducts: Object.values(sharedState.warehouseProducts).filter(
      (w: any) => w && w.id && !delWhSet.has(w.id) && !isLegacyWipedRecord(w.id)
    ),
    zakupIntakes: Object.values(sharedState.zakupIntakes || {})
      .filter((z: any) => z && z.id && !delZakupSet.has(z.id) && !isLegacyWipedRecord(z.id))
      .sort((a: any, b: any) => {
        const da = String(a.intakeDate || '');
        const db = String(b.intakeDate || '');
        if (db !== da) return db.localeCompare(da);
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      }),
    dailyPlans: Object.values(sharedState.dailyPlans).filter(
      (p: any) =>
        p &&
        p.id &&
        p.clientId &&
        !delPlansSet.has(p.id) &&
        !delClientsSet.has(p.clientId) &&
        !isLegacyWipedRecord(p.id) &&
        !isLegacyWipedRecord(p.clientId)
    ),
    monthlyPlans: Object.values(sharedState.monthlyPlans).filter(
      (m: any) =>
        m &&
        m.id &&
        m.id !== 'app_setting_agent_monthly_plan' &&
        !delPlansSet.has(m.id) &&
        !isLegacyWipedRecord(m.id)
    ),
    agentMonthlyPlanPermission: sharedState.agentMonthlyPlanPermission || {
      enabled: false,
      updatedAt: '',
      updatedBy: '',
    },
    managedProfiles: mergeManagedProfilesLists([
      sharedState.managedProfiles ? Object.values(sharedState.managedProfiles) : [],
    ]),
    deviceSessions: mergeDeviceSessionsLists([sharedState.deviceSessions]),
    systemLogs: Object.values(sharedState.systemLogs)
      .filter((l: any) => l && l.id && !isLegacyWipedRecord(l.id))
      .sort(
        (a: any, b: any) =>
          new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
      ),
    deletedClientIds: sharedState.deletedClientIds,
    deletedWarehouseIds: sharedState.deletedWarehouseIds,
    deletedZakupIds: sharedState.deletedZakupIds || [],
    deletedPlanIds: sharedState.deletedPlanIds,
    updatedAt: sharedState.updatedAt,
  };
}

function getCachedSerializedStateJson(): string {
  if (cachedSerializedAt === sharedState.updatedAt && cachedSerializedJson) {
    return cachedSerializedJson;
  }
  cachedSerializedJson = JSON.stringify(serializeStateResponse());
  cachedSerializedAt = sharedState.updatedAt;
  return cachedSerializedJson;
}

async function startServer() {
  // Initial pull from Firestore cloud snapshot on startup
  pullServerStateFromFirestoreCloud(true);
  setInterval(() => {
    finalizeExpiredServerProfiles();
    pullServerStateFromFirestoreCloud(false);
  }, 15000);

  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/sync-state', (req, res) => {
    finalizeExpiredServerProfiles();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const sinceParam = Number(req.query.since || 0);
    if (sinceParam > 0 && sinceParam === sharedState.updatedAt) {
      res.json({ unchanged: true, updatedAt: sharedState.updatedAt });
      return;
    }
    res.type('application/json').send(getCachedSerializedStateJson());
  });

  app.post('/api/sync-state', (req, res) => {
    try {
      const body = req.body || {};
      const isDeviceOnly =
        Array.isArray(body.deviceSessions) &&
        body.deviceSessions.length > 0 &&
        !(Array.isArray(body.clients) && body.clients.length > 0) &&
        !(Array.isArray(body.warehouseProducts) && body.warehouseProducts.length > 0) &&
        !(Array.isArray(body.zakupIntakes) && body.zakupIntakes.length > 0) &&
        !(Array.isArray(body.dailyPlans) && body.dailyPlans.length > 0) &&
        !(Array.isArray(body.monthlyPlans) && body.monthlyPlans.length > 0) &&
        !(Array.isArray(body.systemLogs) && body.systemLogs.length > 0) &&
        !(Array.isArray(body.managedProfiles) && body.managedProfiles.length > 0) &&
        !body.agentMonthlyPlanPermission &&
        !(Array.isArray(body.deletedClientIds) && body.deletedClientIds.length > 0) &&
        !(Array.isArray(body.deletedWarehouseIds) && body.deletedWarehouseIds.length > 0) &&
        !(Array.isArray(body.deletedZakupIds) && body.deletedZakupIds.length > 0) &&
        !(Array.isArray(body.deletedPlanIds) && body.deletedPlanIds.length > 0) &&
        !(Array.isArray(body.deletedLogIds) && body.deletedLogIds.length > 0);

      mergePayloadIntoState(body, isDeviceOnly ? 'device_only' : 'full');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      if (isDeviceOnly) {
        res.json({ ok: true, updatedAt: sharedState.updatedAt });
        return;
      }
      res.type('application/json').send(getCachedSerializedStateJson());
    } catch (err) {
      console.error('Error in POST /api/sync-state:', err);
      res.status(500).json({ error: 'Failed to merge sync state' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
