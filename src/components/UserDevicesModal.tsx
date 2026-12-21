import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clock,
  Copy,
  Laptop,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import { AuthUser, SystemLog, UserDeviceSession } from '../types';
import {
  getClientDeviceMacAndInfo,
  getClientIpAddress,
  getCachedClientIpAddress,
} from '../services/firebase';
import {
  buildDeviceSessionId,
  normalizeDeviceSessionUsername,
  normalizeMacKey,
} from '../utils/deviceSessions';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser;
  deviceSessions: UserDeviceSession[];
  systemLogs: SystemLog[];
  onRefreshDevices: () => Promise<void> | void;
  onTerminateSession: (sessionId: string) => Promise<void> | void;
  onTerminateOtherSessions: (sessionIds: string[]) => Promise<void> | void;
}

const ONLINE_THRESHOLD_MS = 120_000; // 2 minutes heartbeat window

function isDeviceCurrentlyOnline(session: UserDeviceSession, nowMs: number): boolean {
  if (!session.isLoggedIn) return false;
  const lastMs = new Date(session.lastActiveAt || session.loginAt || 0).getTime();
  if (!Number.isFinite(lastMs)) return false;
  return nowMs - lastMs <= ONLINE_THRESHOLD_MS;
}

function formatDateTimeUz(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy}, ${hh}:${min}:${sec}`;
}

function formatRelativeSeen(iso: string | undefined, nowMs: number): string {
  if (!iso) return "Noma'lum";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "Noma'lum";
  const diffSec = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (diffSec < 60) return 'Hozirgina';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} daqiqa oldin`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} soat oldin`;
  const days = Math.floor(hrs / 24);
  return `${days} kun oldin`;
}

function renderDeviceIcon(deviceInfo: string, className = 'w-5 h-5') {
  const lower = (deviceInfo || '').toLowerCase();
  if (lower.includes('android') || lower.includes('iphone') || lower.includes('ipad')) {
    return <Smartphone className={className} />;
  }
  if (lower.includes('mac') || lower.includes('linux')) {
    return <Laptop className={className} />;
  }
  return <Monitor className={className} />;
}

export const UserDevicesModal: React.FC<Props> = ({
  isOpen,
  onClose,
  user,
  deviceSessions,
  systemLogs,
  onRefreshDevices,
  onTerminateSession,
  onTerminateOtherSessions,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [liveIp, setLiveIp] = useState<string>(() => getCachedClientIpAddress());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [terminatingId, setTerminatingId] = useState<string | null>(null);

  const currentMeta = useMemo(() => getClientDeviceMacAndInfo(), []);
  const cleanUsername = normalizeDeviceSessionUsername(user.username);
  const currentSessionId = buildDeviceSessionId(cleanUsername, currentMeta.macAddress);

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    getClientIpAddress()
      .then((ip) => setLiveIp(ip))
      .catch(() => {});
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  const { currentDevice, otherActiveDevices, pastDevices } = useMemo(() => {
    const userSessionsMap = new Map<string, UserDeviceSession>();

    // 1. Add tracked device sessions for this profile owner
    deviceSessions.forEach((s) => {
      if (normalizeDeviceSessionUsername(s.username) !== cleanUsername) return;
      userSessionsMap.set(s.id, s);
    });

    // 2. Ensure current device always appears cleanly even on initial render
    if (!userSessionsMap.has(currentSessionId)) {
      const nowIso = user.sessionStartedAt || new Date().toISOString();
      userSessionsMap.set(currentSessionId, {
        id: currentSessionId,
        username: cleanUsername,
        userName: user.name || cleanUsername,
        userRole: user.role,
        deviceInfo: currentMeta.deviceInfo,
        ipAddress: liveIp,
        macAddress: currentMeta.macAddress,
        loginAt: nowIso,
        lastActiveAt: new Date().toISOString(),
        isLoggedIn: true,
      });
    }

    // 3. Fallback enrichment from historical login/logout audit logs for older devices
    const logDevices = new Map<string, UserDeviceSession>();
    systemLogs.forEach((log) => {
      if (!log || normalizeDeviceSessionUsername(log.userId) !== cleanUsername) return;
      if (log.actionType !== 'kirish' && log.actionType !== 'chiqish') return;
      const mac = normalizeMacKey(log.macAddress);
      if (!mac) return;
      const sid = buildDeviceSessionId(cleanUsername, mac);
      if (userSessionsMap.has(sid)) return;

      const existing = logDevices.get(sid);
      const logTs = log.timestamp || new Date().toISOString();
      const logMs = new Date(logTs).getTime();
      if (!existing) {
        logDevices.set(sid, {
          id: sid,
          username: cleanUsername,
          userName: user.name || cleanUsername,
          userRole: user.role,
          deviceInfo: log.deviceInfo || 'Qurilma [Web]',
          ipAddress: log.ipAddress || "Noma'lum",
          macAddress: mac,
          loginAt: logTs,
          lastActiveAt: logTs,
          isLoggedIn: false,
          logoutAt: log.actionType === 'chiqish' ? logTs : undefined,
        });
      } else {
        const exMs = new Date(existing.lastActiveAt).getTime();
        if (logMs > exMs) {
          logDevices.set(sid, {
            ...existing,
            deviceInfo: log.deviceInfo || existing.deviceInfo,
            ipAddress: log.ipAddress || existing.ipAddress,
            lastActiveAt: logTs,
            logoutAt: log.actionType === 'chiqish' ? logTs : existing.logoutAt,
          });
        } else if (log.actionType === 'kirish' && logMs < new Date(existing.loginAt).getTime()) {
          logDevices.set(sid, { ...existing, loginAt: logTs });
        }
      }
    });

    logDevices.forEach((v, k) => {
      if (!userSessionsMap.has(k)) {
        userSessionsMap.set(k, v);
      }
    });

    const all = Array.from(userSessionsMap.values()).sort(
      (a, b) =>
        new Date(b.lastActiveAt || b.loginAt).getTime() -
        new Date(a.lastActiveAt || a.loginAt).getTime()
    );

    const curr = all.find((d) => d.id === currentSessionId) || all[0];
    const others = all.filter((d) => d.id !== curr?.id);
    const activeOthers = others.filter((d) => d.isLoggedIn);
    const past = others.filter((d) => !d.isLoggedIn);

    return {
      currentDevice: curr,
      otherActiveDevices: activeOthers,
      pastDevices: past,
    };
  }, [deviceSessions, systemLogs, cleanUsername, currentSessionId, currentMeta, liveIp, user]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleCopy = async (val: string, key: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(val);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const isOnline = useOnlineStatus();

  const handleRefresh = async () => {
    if (guardOfflineMutation('Qurilmalarni yangilash')) return;
    setIsRefreshing(true);
    try {
      await onRefreshDevices();
      setNowMs(Date.now());
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleTerminateSingle = async (sessionId: string) => {
    if (guardOfflineMutation('Seansni tugatish')) return;
    setTerminatingId(sessionId);
    try {
      await onTerminateSession(sessionId);
    } finally {
      setTerminatingId(null);
    }
  };

  const handleTerminateAllOthers = async () => {
    if (guardOfflineMutation('Seanslarni tugatish')) return;
    if (otherActiveDevices.length === 0) return;
    setTerminatingId('__ALL__');
    try {
      await onTerminateOtherSessions(otherActiveDevices.map((d) => d.id));
    } finally {
      setTerminatingId(null);
    }
  };

  const totalOnlineCount =
    1 + otherActiveDevices.filter((d) => isDeviceCurrentlyOnline(d, nowMs)).length;

  const renderDeviceRow = (
    session: UserDeviceSession,
    options: { isCurrent?: boolean; allowTerminate?: boolean }
  ) => {
    const onlineNow = options.isCurrent || isDeviceCurrentlyOnline(session, nowMs);
    const statusText = options.isCurrent
      ? 'Hozir onlayn (Ushbu qurilma)'
      : onlineNow
      ? 'Hozir onlayn'
      : session.isLoggedIn
      ? `Faol • ${formatRelativeSeen(session.lastActiveAt, nowMs)}`
      : session.revokedAt
      ? 'Seans tugatilgan'
      : 'Tizimdan chiqilgan';

    return (
      <div
        key={session.id}
        className={`rounded-2xl border p-3.5 sm:p-4 transition ${
          options.isCurrent
            ? 'border-emerald-300 bg-emerald-50/60 shadow-2xs'
            : onlineNow
            ? 'border-sky-200 bg-sky-50/40'
            : 'border-neutral-200 bg-white'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                options.isCurrent
                  ? 'bg-emerald-600 text-white border-emerald-700'
                  : onlineNow
                  ? 'bg-sky-600 text-white border-sky-700'
                  : 'bg-neutral-100 text-neutral-600 border-neutral-200'
              }`}
            >
              {renderDeviceIcon(session.deviceInfo, 'w-5 h-5')}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-xs sm:text-sm text-neutral-900">
                  {session.deviceInfo}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                    onlineNow
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : session.isLoggedIn
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-neutral-100 text-neutral-600 border-neutral-200'
                  }`}
                >
                  {onlineNow ? (
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
                    </span>
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        session.isLoggedIn ? 'bg-amber-500' : 'bg-neutral-400'
                      }`}
                    />
                  )}
                  <span>{statusText}</span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-[11px] text-neutral-600">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  <span>
                    Kirgan vaqti:{' '}
                    <strong className="font-mono text-neutral-800">
                      {formatDateTimeUz(session.loginAt)}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Wifi className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  <span>
                    {session.isLoggedIn ? 'Oxirgi faollik:' : 'Chiqish vaqti:'}{' '}
                    <strong className="font-mono text-neutral-800">
                      {formatDateTimeUz(
                        session.isLoggedIn
                          ? session.lastActiveAt
                          : session.revokedAt || session.logoutAt || session.lastActiveAt
                      )}
                    </strong>
                  </span>
                </div>
              </div>

              {/* IP & MAC addresses */}
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <button
                  type="button"
                  onClick={() => handleCopy(session.ipAddress, `${session.id}_ip`)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200/80 border border-neutral-200 text-[11px] font-mono text-neutral-800 transition cursor-pointer"
                  title="IP manzilni nusxalash"
                >
                  <span className="text-neutral-500 font-sans font-semibold">IP:</span>
                  <span className="font-bold">{session.ipAddress}</span>
                  {copiedKey === `${session.id}_ip` ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3 text-neutral-400" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleCopy(session.macAddress, `${session.id}_mac`)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200/80 border border-neutral-200 text-[11px] font-mono text-neutral-800 transition cursor-pointer"
                  title="MAC manzilni nusxalash"
                >
                  <span className="text-neutral-500 font-sans font-semibold">MAC:</span>
                  <span className="font-bold">{session.macAddress}</span>
                  {copiedKey === `${session.id}_mac` ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3 text-neutral-400" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {options.allowTerminate && session.isLoggedIn && (
            <button
              type="button"
              disabled={!isOnline || terminatingId !== null}
              onClick={() => handleTerminateSingle(session.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : 'Ushbu qurilmadagi seansni tugatish'}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{terminatingId === session.id ? 'Tugatilmoqda...' : 'Tugatish'}</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/65 flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-2xl max-h-[90vh] rounded-3xl border border-rose-100 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-neutral-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold truncate">Qurilmalar</h2>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[10px] font-bold">
                  {totalOnlineCount} ta onlayn
                </span>
              </div>
              <p className="text-[11px] text-neutral-400 font-mono truncate">
                {user.name} (@{user.username}) • {user.role === 'admin' ? 'Admin' : 'Agent'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={!isOnline || isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-100 text-xs font-semibold border border-neutral-700 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : "Qurilmalar ro'yxatini yangilash"}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Yangilash</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-neutral-800 text-neutral-300 hover:text-white transition cursor-pointer"
              title="Yopish"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 bg-[#FAF7F7]">
          {/* Section 1: Ushbu qurilma */}
          <div className="space-y-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-emerald-800 px-1">
              Ushbu qurilma
            </h3>
            {currentDevice && renderDeviceRow(currentDevice, { isCurrent: true })}
          </div>

          {/* Section 2: Boshqa faol seanslar */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-700">
                Faol seanslar ({otherActiveDevices.length})
              </h3>
              {otherActiveDevices.length > 0 && (
                <button
                  type="button"
                  disabled={!isOnline || terminatingId !== null}
                  title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                  onClick={handleTerminateAllOthers}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>
                    {terminatingId === '__ALL__'
                      ? 'Tugatilmoqda...'
                      : 'Boshqa barcha seanslarni tugatish'}
                  </span>
                </button>
              )}
            </div>

            {otherActiveDevices.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-neutral-300 bg-white p-4 text-center text-xs text-neutral-500">
                Ushbu profilga hozircha boshqa faol qurilmadan kirilmagan.
              </div>
            ) : (
              <div className="space-y-2.5">
                {otherActiveDevices.map((session) =>
                  renderDeviceRow(session, { allowTerminate: true })
                )}
              </div>
            )}
          </div>

          {/* Section 3: Chiqilgan / oldingi qurilmalar */}
          {pastDevices.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-500 px-1">
                Oldingi kirishlar ({pastDevices.length})
              </h3>
              <div className="space-y-2.5">
                {pastDevices.map((session) => renderDeviceRow(session, {}))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
