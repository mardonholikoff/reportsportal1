import type { UserDeviceSession } from '../types';

export function normalizeDeviceSessionUsername(username?: string | null): string {
  return String(username || '').trim().toLowerCase();
}

export function normalizeMacKey(mac?: string | null): string {
  return String(mac || '').trim().toUpperCase();
}

export function buildDeviceSessionId(username: string, macAddress: string): string {
  const cleanUser = normalizeDeviceSessionUsername(username);
  const cleanMac = normalizeMacKey(macAddress);
  return `${cleanUser}__${cleanMac}`;
}

function parseMs(iso?: string | null): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : 0;
}

export function normalizeDeviceSessionRecord(raw: any): UserDeviceSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const username = normalizeDeviceSessionUsername(raw.username);
  const macAddress = normalizeMacKey(raw.macAddress);
  if (!username || !macAddress) return null;

  const id =
    typeof raw.id === 'string' && raw.id.includes('__')
      ? `${normalizeDeviceSessionUsername(raw.id.split('__')[0])}__${normalizeMacKey(
          raw.id.split('__')[1]
        )}`
      : buildDeviceSessionId(username, macAddress);

  const nowIso = new Date().toISOString();
  const loginAt = typeof raw.loginAt === 'string' && raw.loginAt ? raw.loginAt : nowIso;
  const lastActiveAt =
    typeof raw.lastActiveAt === 'string' && raw.lastActiveAt ? raw.lastActiveAt : loginAt;

  const loginMs = parseMs(loginAt);
  const revokedMs = parseMs(raw.revokedAt);
  const logoutMs = parseMs(raw.logoutAt);

  // If revoked/logged out AFTER the latest loginAt, session cannot remain logged in
  const isLoggedIn =
    Boolean(raw.isLoggedIn) &&
    !(revokedMs > 0 && revokedMs >= loginMs) &&
    !(logoutMs > 0 && logoutMs >= loginMs);

  return {
    id,
    username,
    userName: String(raw.userName || username).slice(0, 120),
    userRole: raw.userRole === 'admin' ? 'admin' : 'agent',
    deviceInfo: String(raw.deviceInfo || 'Qurilma [Web]').slice(0, 140),
    ipAddress: String(raw.ipAddress || "Noma'lum").slice(0, 100),
    macAddress,
    loginAt,
    lastActiveAt,
    isLoggedIn,
    logoutAt: typeof raw.logoutAt === 'string' && raw.logoutAt ? raw.logoutAt : undefined,
    revokedAt: typeof raw.revokedAt === 'string' && raw.revokedAt ? raw.revokedAt : undefined,
    revokedBy: typeof raw.revokedBy === 'string' && raw.revokedBy ? raw.revokedBy : undefined,
  };
}

export function mergeDeviceSessionsLists(
  lists: Array<UserDeviceSession[] | undefined | null>
): UserDeviceSession[] {
  const byId = new Map<string, UserDeviceSession>();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const item = normalizeDeviceSessionRecord(raw);
      if (!item) continue;

      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, item);
        continue;
      }

      const exStateMs = Math.max(
        parseMs(existing.lastActiveAt),
        parseMs(existing.loginAt),
        parseMs(existing.logoutAt),
        parseMs(existing.revokedAt)
      );
      const inStateMs = Math.max(
        parseMs(item.lastActiveAt),
        parseMs(item.loginAt),
        parseMs(item.logoutAt),
        parseMs(item.revokedAt)
      );

      // Preserve whichever event happened most recently across devices (login vs heartbeat vs logout vs revoke)
      const winner = inStateMs >= exStateMs ? item : existing;
      const loser = winner === item ? existing : item;

      // Ensure revocation isn't silently overwritten by a stale heartbeat from before revocation
      const winnerLoginMs = parseMs(winner.loginAt);
      const loserRevokedMs = parseMs(loser.revokedAt);
      if (loserRevokedMs > winnerLoginMs && (!winner.revokedAt || loserRevokedMs > parseMs(winner.revokedAt))) {
        byId.set(item.id, {
          ...winner,
          isLoggedIn: false,
          revokedAt: loser.revokedAt,
          revokedBy: loser.revokedBy || winner.revokedBy,
          lastActiveAt:
            parseMs(loser.lastActiveAt) > parseMs(winner.lastActiveAt)
              ? loser.lastActiveAt
              : winner.lastActiveAt,
        });
      } else {
        byId.set(item.id, winner);
      }
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => parseMs(b.lastActiveAt) - parseMs(a.lastActiveAt))
    .slice(0, 200);
}
