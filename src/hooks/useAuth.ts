import { useState, useEffect, useCallback } from 'react';
import { AuthUser, ManagedUserProfile } from '../types';
import {
  storageService,
  MANAGED_PROFILES_KEY,
  DEVICE_SESSIONS_KEY,
} from '../services/storage';
import { getClientDeviceMacAndInfo } from '../services/firebase';
import { buildDeviceSessionId } from '../utils/deviceSessions';
import {
  mergeManagedProfilesLists,
  normalizeUsernameKey,
  verifyProfileCredentials,
} from '../utils/authCrypto';

const AUTH_STORAGE_KEY = 'savdo_auth_session_v1';

export interface LoginAttemptResult {
  ok: boolean;
  user?: AuthUser;
  error?: string;
}

export function useAuth() {
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [user, setUser] = useState<AuthUser | null>(() => {
    if (typeof window === 'undefined') return null;
    const session = localStorage.getItem(AUTH_STORAGE_KEY);
    if (session) {
      try {
        const parsed = JSON.parse(session) as AuthUser;
        if (!parsed || !parsed.username) return null;
        const cleanU = normalizeUsernameKey(parsed.username);
        const profile = storageService.getManagedProfileByUsername(cleanU);
        if (cleanU !== 'adminc1') {
          if (!profile || profile.status === 'deleted' || profile.isFrozen) {
            localStorage.removeItem(AUTH_STORAGE_KEY);
            return null;
          }
        }
        return {
          ...parsed,
          username: profile?.username || cleanU,
          name: profile?.name || parsed.name,
          role: profile?.role || parsed.role,
        };
      } catch {
        return null;
      }
    }
    return null;
  });

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  }, [user]);

  const enforceActiveSessionWithProfiles = useCallback(
    (profilesInput?: ManagedUserProfile[]) => {
      if (!user) return;
      const cleanU = normalizeUsernameKey(user.username);
      if (cleanU === 'adminc1') return;

      const list = Array.isArray(profilesInput)
        ? profilesInput
        : storageService.getManagedProfiles();
      const profile = list.find((p) => p.username === cleanU);

      if (!profile || profile.status === 'deleted') {
        localStorage.removeItem(AUTH_STORAGE_KEY);
        setUser(null);
        setAuthNotice(
          "Ushbu profil tizimdan o'chirilgan! Tizimdan chiqarildingiz. Barcha eski yozuvlaringiz bazada saqlanib qoladi."
        );
        return;
      }

      if (profile.isFrozen) {
        localStorage.removeItem(AUTH_STORAGE_KEY);
        setUser(null);
        setAuthNotice(
          "Sizning profilingiz administrator (adminc1) tomonidan muzlatildi! Tizimdan foydalanish va kirish vaqtincha bloklangan."
        );
        return;
      }

      if (profile.name !== user.name || profile.role !== user.role) {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                name: profile.name,
                role: profile.role,
              }
            : null
        );
      }
    },
    [user]
  );

  // Enforce immediately on profile updates across tabs or sync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleProfileUpdate = () => {
      storageService.invalidateManagedProfilesCache();
      enforceActiveSessionWithProfiles(storageService.getManagedProfiles());
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === MANAGED_PROFILES_KEY) {
        handleProfileUpdate();
      }
    };
    window.addEventListener('savdo-profiles-updated', handleProfileUpdate);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('savdo-profiles-updated', handleProfileUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [enforceActiveSessionWithProfiles]);

  // Enforce remote device session termination ("Qurilmalar" -> Tugatish)
  useEffect(() => {
    if (typeof window === 'undefined' || !user) return;
    const checkCurrentDeviceRevoked = () => {
      const { macAddress } = getClientDeviceMacAndInfo();
      const mySessionId = buildDeviceSessionId(user.username, macAddress);
      const sessions = storageService.getDeviceSessions();
      const mySession = sessions.find((s) => s.id === mySessionId);
      if (mySession?.revokedAt) {
        const revMs = new Date(mySession.revokedAt).getTime();
        const sessionStartMs = user.sessionStartedAt
          ? new Date(user.sessionStartedAt).getTime()
          : new Date(mySession.loginAt || 0).getTime();
        if (!Number.isNaN(revMs) && revMs >= sessionStartMs) {
          localStorage.removeItem(AUTH_STORAGE_KEY);
          setUser(null);
          setAuthNotice(
            "Ushbu qurilmadagi seans boshqa qurilmadan tugatildi! Qaytadan tizimga kirishingiz mumkin."
          );
        }
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === DEVICE_SESSIONS_KEY) {
        storageService.invalidateDeviceSessionsCache();
        checkCurrentDeviceRevoked();
      }
    };
    window.addEventListener('savdo-devices-updated', checkCurrentDeviceRevoked);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('savdo-devices-updated', checkCurrentDeviceRevoked);
      window.removeEventListener('storage', handleStorage);
    };
  }, [user]);

  const login = async (
    usernameInput: string,
    passwordInput: string
  ): Promise<LoginAttemptResult> => {
    setIsLoading(true);
    setError(null);
    setAuthNotice(null);

    await new Promise((r) => setTimeout(r, 150));

    // Refresh managed profiles from relay if online so newly created/frozen/deleted profiles reflect immediately on login
    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        const controller =
          typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
        const res = await fetch('/api/sync-state', {
          cache: 'no-store',
          signal: controller?.signal,
        });
        if (timer) clearTimeout(timer);
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const payload = await res.json();
            if (Array.isArray(payload?.managedProfiles)) {
              const merged = mergeManagedProfilesLists([
                storageService.getManagedProfiles(),
                payload.managedProfiles,
              ]);
              storageService.saveManagedProfiles(merged);
            }
          }
        }
      } catch {
        // Offline or relay unavailable: fall back to cached localStorage profiles
      }
    }

    storageService.finalizeExpiredManagedProfiles();

    const cleanUsername = normalizeUsernameKey(usernameInput);
    const p = passwordInput.trim();

    if (!cleanUsername || !p) {
      const msg = "Login va parolni to'liq kiriting.";
      setError(msg);
      setIsLoading(false);
      return { ok: false, error: msg };
    }

    const profile = storageService.getManagedProfileByUsername(cleanUsername);
    if (!profile) {
      const msg = "Login yoki parol noto'g'ri kiritildi! Iltimos, qaytadan tekshirib ko'ring.";
      setError(msg);
      setIsLoading(false);
      return { ok: false, error: msg };
    }

    if (profile.status === 'deleted') {
      const msg =
        "Ushbu profil tizimdan o'chirilgan! Tizimga kirish mumkin emas.";
      setError(msg);
      setIsLoading(false);
      return { ok: false, error: msg };
    }

    if (profile.isFrozen) {
      const msg =
        "Sizning profilingiz muzlatilgan! Tizimga kirish vaqtincha bloklangan. Administrator (adminc1) bilan bog'laning.";
      setError(msg);
      setIsLoading(false);
      return { ok: false, error: msg };
    }

    const valid = verifyProfileCredentials(profile, p);
    if (!valid) {
      const msg =
        cleanUsername === 'adminc1'
          ? "adminc1 uchun parol noto'g'ri kiritildi! Iltimos, qaytadan tekshirib ko'ring."
          : "Login yoki parol noto'g'ri kiritildi! Iltimos, qaytadan tekshirib ko'ring.";
      setError(msg);
      setIsLoading(false);
      return { ok: false, error: msg };
    }

    const authUser: AuthUser = {
      username: profile.username,
      name: profile.name,
      role: profile.role,
      token: 'auth_' + Date.now(),
      sessionStartedAt: new Date().toISOString(),
    };
    setUser(authUser);
    setIsLoading(false);
    return { ok: true, user: authUser };
  };

  const logout = useCallback((notice?: string | null) => {
    setUser(null);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    if (notice) {
      setAuthNotice(notice);
    } else {
      setAuthNotice(null);
    }
  }, []);

  const clearAuthNotice = useCallback(() => setAuthNotice(null), []);

  return {
    user,
    isAuthenticated: !!user,
    isLoading,
    error,
    authNotice,
    clearAuthNotice,
    enforceActiveSessionWithProfiles,
    login,
    logout,
  };
}
