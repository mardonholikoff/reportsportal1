import type { ManagedUserProfile } from '../types/index.ts';

export const PROFILE_DELETE_GRACE_MS = 12 * 60 * 60 * 1000; // 12 soat

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const textEncoder = new TextEncoder();

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  const l = data.length;
  const bitLenHi = Math.floor((l * 8) / 0x100000000);
  const bitLenLo = (l * 8) >>> 0;
  const paddedLen = Math.ceil((l + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[l] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function hmacSha256Bytes(keyBytes: Uint8Array, messageBytes: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = keyBytes.length > blockSize ? sha256Bytes(keyBytes) : keyBytes;
  const oPad = new Uint8Array(blockSize);
  const iPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    const b = i < k.length ? k[i] : 0;
    oPad[i] = b ^ 0x5c;
    iPad[i] = b ^ 0x36;
  }
  const innerInput = new Uint8Array(blockSize + messageBytes.length);
  innerInput.set(iPad, 0);
  innerInput.set(messageBytes, blockSize);
  const innerHash = sha256Bytes(innerInput);

  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(oPad, 0);
  outerInput.set(innerHash, blockSize);
  return sha256Bytes(outerInput);
}

function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, '0');
  }
  return s;
}

export function generateSaltHex(byteLength = 16): string {
  const arr = new Uint8Array(byteLength);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteLength; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(arr);
}

// PBKDF2-HMAC-SHA256 (pure TS so it works consistently on HTTPS, HTTP LAN IPs, and Node)
export function hashPasswordWithSalt(password: string, saltHex: string, iterations = 2000): string {
  const passBytes = textEncoder.encode(password);
  const saltRaw = textEncoder.encode(saltHex);
  const block1Input = new Uint8Array(saltRaw.length + 4);
  block1Input.set(saltRaw, 0);
  block1Input[saltRaw.length] = 0;
  block1Input[saltRaw.length + 1] = 0;
  block1Input[saltRaw.length + 2] = 0;
  block1Input[saltRaw.length + 3] = 1;

  let u = hmacSha256Bytes(passBytes, block1Input);
  const t = new Uint8Array(u);
  for (let i = 1; i < iterations; i++) {
    u = hmacSha256Bytes(passBytes, u);
    for (let j = 0; j < t.length; j++) {
      t[j] ^= u[j];
    }
  }
  return bytesToHex(t);
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function verifyPasswordWithHash(
  password: string,
  saltHex?: string,
  expectedHash?: string
): boolean {
  if (!password || !saltHex || !expectedHash) return false;
  const computed = hashPasswordWithSalt(password, saltHex);
  return constantTimeEquals(computed, expectedHash);
}

// Pre-computed salted digests for default built-in accounts (used only if adminc1 hasn't changed their password)
const BUILT_IN_SALT = 'savdo_builtin_v1_salt';
const BUILT_IN_PASSWORD_DIGESTS: Record<string, string[]> = {
  adminc1: [hashPasswordWithSalt('c1adminc1', BUILT_IN_SALT)],
  adminc: [
    hashPasswordWithSalt('cadmin', BUILT_IN_SALT),
    hashPasswordWithSalt('adminc', BUILT_IN_SALT),
  ],
  agentp1: [
    hashPasswordWithSalt('1pagent', BUILT_IN_SALT),
    hashPasswordWithSalt('agentp1', BUILT_IN_SALT),
  ],
  agentc1: [
    hashPasswordWithSalt('1cagent', BUILT_IN_SALT),
    hashPasswordWithSalt('cagent', BUILT_IN_SALT),
    hashPasswordWithSalt('1pagent', BUILT_IN_SALT),
    hashPasswordWithSalt('agentc1', BUILT_IN_SALT),
  ],
};

export function verifyBuiltInDefaultPassword(username: string, password: string): boolean {
  const key = normalizeUsernameKey(username);
  const validHashes = BUILT_IN_PASSWORD_DIGESTS[key];
  if (!validHashes || !password) return false;
  const candidate = hashPasswordWithSalt(password, BUILT_IN_SALT);
  return validHashes.some((h) => constantTimeEquals(candidate, h));
}

export function verifyProfileCredentials(
  profile: ManagedUserProfile,
  password: string
): boolean {
  if (!profile || profile.status === 'deleted') return false;
  if (profile.passwordHash && profile.passwordSalt) {
    return verifyPasswordWithHash(password, profile.passwordSalt, profile.passwordHash);
  }
  if (profile.isBuiltIn && !profile.hasCustomPassword) {
    return verifyBuiltInDefaultPassword(profile.username, password);
  }
  return false;
}

export function normalizeUsernameKey(username?: string | null): string {
  return String(username || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function buildDefaultBuiltInProfiles(): ManagedUserProfile[] {
  const seedTs = '2026-01-01T00:00:00.000Z';
  return [
    {
      id: 'prof_adminc1',
      username: 'adminc1',
      name: 'Administrator (adminc1)',
      role: 'admin',
      isBuiltIn: true,
      isProtected: true,
      isFrozen: false,
      status: 'active',
      createdAt: seedTs,
      createdBy: 'system',
      updatedAt: seedTs,
      updatedBy: 'system',
    },
    {
      id: 'prof_adminc',
      username: 'adminc',
      name: 'Administrator (adminc)',
      role: 'admin',
      isBuiltIn: true,
      isProtected: false,
      isFrozen: false,
      status: 'active',
      createdAt: seedTs,
      createdBy: 'system',
      updatedAt: seedTs,
      updatedBy: 'system',
    },
    {
      id: 'prof_agentc1',
      username: 'agentc1',
      name: 'Eldorbek',
      role: 'agent',
      isBuiltIn: true,
      isProtected: false,
      isFrozen: false,
      status: 'active',
      createdAt: seedTs,
      createdBy: 'system',
      updatedAt: seedTs,
      updatedBy: 'system',
    },
    {
      id: 'prof_agentp1',
      username: 'agentp1',
      name: 'Mirsaid',
      role: 'agent',
      isBuiltIn: true,
      isProtected: false,
      isFrozen: false,
      status: 'active',
      createdAt: seedTs,
      createdBy: 'system',
      updatedAt: seedTs,
      updatedBy: 'system',
    },
  ];
}

export function normalizeManagedProfile(raw: any): ManagedUserProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const username = normalizeUsernameKey(raw.username);
  if (!username) return null;
  const isAdminC1 = username === 'adminc1';
  const builtInSet = new Set(['adminc1', 'adminc', 'agentc1', 'agentp1']);
  const isBuiltIn = Boolean(raw.isBuiltIn || builtInSet.has(username));
  const rawStatus = raw.status;
  const status: ManagedUserProfile['status'] = isAdminC1
    ? 'active'
    : rawStatus === 'deleted' || rawStatus === 'pending_delete'
    ? rawStatus
    : 'active';

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `prof_${username}`,
    username,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : username === 'agentc1'
        ? 'Eldorbek'
        : username === 'agentp1'
        ? 'Mirsaid'
        : username,
    role: isAdminC1 ? 'admin' : raw.role === 'admin' ? 'admin' : 'agent',
    isBuiltIn,
    isProtected: isAdminC1,
    passwordHash: typeof raw.passwordHash === 'string' ? raw.passwordHash : undefined,
    passwordSalt: typeof raw.passwordSalt === 'string' ? raw.passwordSalt : undefined,
    hasCustomPassword: Boolean(raw.hasCustomPassword && raw.passwordHash && raw.passwordSalt),
    isFrozen: isAdminC1 ? false : Boolean(raw.isFrozen),
    frozenAt: !isAdminC1 && typeof raw.frozenAt === 'string' ? raw.frozenAt : undefined,
    frozenBy: !isAdminC1 && typeof raw.frozenBy === 'string' ? raw.frozenBy : undefined,
    status,
    deleteRequestedAt:
      status === 'pending_delete' && typeof raw.deleteRequestedAt === 'string'
        ? raw.deleteRequestedAt
        : undefined,
    deleteEffectiveAt:
      status === 'pending_delete' && typeof raw.deleteEffectiveAt === 'string'
        ? raw.deleteEffectiveAt
        : undefined,
    deleteRequestedBy:
      status === 'pending_delete' && typeof raw.deleteRequestedBy === 'string'
        ? raw.deleteRequestedBy
        : undefined,
    deletedAt: status === 'deleted' && typeof raw.deletedAt === 'string' ? raw.deletedAt : undefined,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    createdBy: typeof raw.createdBy === 'string' && raw.createdBy ? raw.createdBy : 'adminc1',
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export function finalizeExpiredProfileDeletions(
  profiles: ManagedUserProfile[],
  nowMs: number = Date.now()
): { profiles: ManagedUserProfile[]; finalized: ManagedUserProfile[] } {
  const finalized: ManagedUserProfile[] = [];
  const next = profiles.map((p) => {
    if (p.isProtected || p.username === 'adminc1') return p;
    if (p.status === 'pending_delete' && p.deleteEffectiveAt) {
      const effMs = new Date(p.deleteEffectiveAt).getTime();
      if (Number.isFinite(effMs) && nowMs >= effMs) {
        const finalizedProfile: ManagedUserProfile = {
          ...p,
          status: 'deleted',
          isFrozen: false,
          deletedAt: p.deleteEffectiveAt,
          deleteRequestedAt: undefined,
          deleteEffectiveAt: undefined,
          deleteRequestedBy: undefined,
          passwordHash: undefined,
          passwordSalt: undefined,
          hasCustomPassword: false,
          updatedAt: p.deleteEffectiveAt,
          updatedBy: p.deleteRequestedBy || 'system',
        };
        finalized.push(finalizedProfile);
        return finalizedProfile;
      }
    }
    return p;
  });
  return { profiles: next, finalized };
}

export function ensureBuiltInProfilesSeeded(
  profiles: ManagedUserProfile[]
): ManagedUserProfile[] {
  const byUsername = new Map<string, ManagedUserProfile>();
  for (const raw of profiles) {
    const norm = normalizeManagedProfile(raw);
    if (!norm) continue;
    const ex = byUsername.get(norm.username);
    if (!ex) {
      byUsername.set(norm.username, norm);
    } else {
      const exMs = new Date(ex.updatedAt || 0).getTime();
      const newMs = new Date(norm.updatedAt || 0).getTime();
      if (newMs >= exMs) {
        byUsername.set(norm.username, norm);
      }
    }
  }
  for (const def of buildDefaultBuiltInProfiles()) {
    if (!byUsername.has(def.username)) {
      byUsername.set(def.username, def);
    }
  }
  return Array.from(byUsername.values());
}

export function mergeManagedProfilesLists(
  lists: Array<ManagedUserProfile[] | undefined | null>,
  nowMs: number = Date.now()
): ManagedUserProfile[] {
  const byUsername = new Map<string, ManagedUserProfile>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const norm = normalizeManagedProfile(raw);
      if (!norm) continue;
      const ex = byUsername.get(norm.username);
      if (!ex) {
        byUsername.set(norm.username, norm);
      } else {
        const exMs = new Date(ex.updatedAt || ex.createdAt || 0).getTime();
        const newMs = new Date(norm.updatedAt || norm.createdAt || 0).getTime();
        if (newMs > exMs || (newMs === exMs && norm.status === 'deleted' && ex.status !== 'deleted')) {
          byUsername.set(norm.username, norm);
        }
      }
    }
  }
  const seeded = ensureBuiltInProfilesSeeded(Array.from(byUsername.values()));
  return finalizeExpiredProfileDeletions(seeded, nowMs).profiles;
}
