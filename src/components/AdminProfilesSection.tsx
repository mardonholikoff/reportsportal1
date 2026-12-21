import React, { useState, useEffect, useMemo } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_READ_ONLY_MESSAGE, guardOfflineMutation } from '../utils/offlineGuard';
import {
  UserPlus,
  Pencil,
  Snowflake,
  Play,
  Trash2,
  RotateCcw,
  ShieldCheck,
  Eye,
  EyeOff,
  X,
  AlertTriangle,
  Clock,
  Lock,
} from 'lucide-react';
import { ManagedUserProfile } from '../types';
import {
  PROFILE_DELETE_GRACE_MS,
  generateSaltHex,
  hashPasswordWithSalt,
  normalizeUsernameKey,
} from '../utils/authCrypto';
import { formatDate } from '../utils/format';

interface Props {
  profiles: ManagedUserProfile[];
  currentUsername: string;
  onSaveProfiles: (
    nextProfiles: ManagedUserProfile[],
    auditEntry: {
      actionType: string;
      actionTitle: string;
      details: string;
      metadata?: Record<string, any>;
    },
    toastText: string
  ) => void;
  onFinalizeExpiredNow?: () => void;
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export const AdminProfilesSection: React.FC<Props> = ({
  profiles,
  currentUsername,
  onSaveProfiles,
  onFinalizeExpiredNow,
}) => {
  const isOnline = useOnlineStatus();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showDeletedList, setShowDeletedList] = useState(false);

  // Add / Edit Modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<ManagedUserProfile | null>(null);
  const [formName, setFormName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState<'admin' | 'agent'>('agent');
  const [showFormPassword, setShowFormPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirmation modal state
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<ManagedUserProfile | null>(null);

  const hasPendingDeletes = useMemo(
    () => profiles.some((p) => p.status === 'pending_delete'),
    [profiles]
  );

  // 1-second countdown ticker while any pending deletion exists
  useEffect(() => {
    if (!hasPendingDeletes) return;
    const timer = setInterval(() => {
      const currentNow = Date.now();
      setNowMs(currentNow);
      const anyExpired = profiles.some(
        (p) =>
          p.status === 'pending_delete' &&
          p.deleteEffectiveAt &&
          currentNow >= new Date(p.deleteEffectiveAt).getTime()
      );
      if (anyExpired && onFinalizeExpiredNow) {
        onFinalizeExpiredNow();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [hasPendingDeletes, profiles, onFinalizeExpiredNow]);

  const activeAndPending = useMemo(() => {
    const rank = (p: ManagedUserProfile) => {
      if (p.username === 'adminc1') return 0;
      if (p.status === 'pending_delete') return 1;
      if (p.isFrozen) return 2;
      if (p.role === 'admin') return 3;
      return 4;
    };
    return profiles
      .filter((p) => p.status !== 'deleted')
      .slice()
      .sort((a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username));
  }, [profiles]);

  const deletedProfiles = useMemo(
    () =>
      profiles
        .filter((p) => p.status === 'deleted')
        .slice()
        .sort(
          (a, b) =>
            new Date(b.deletedAt || b.updatedAt).getTime() -
            new Date(a.deletedAt || a.updatedAt).getTime()
        ),
    [profiles]
  );

  const stats = useMemo(() => {
    let activeCount = 0;
    let frozenCount = 0;
    let pendingDeleteCount = 0;
    for (const p of profiles) {
      if (p.status === 'deleted') continue;
      if (p.status === 'pending_delete') pendingDeleteCount++;
      if (p.isFrozen) frozenCount++;
      else if (p.status === 'active') activeCount++;
    }
    return { activeCount, frozenCount, pendingDeleteCount, deletedCount: deletedProfiles.length };
  }, [profiles, deletedProfiles.length]);

  const openCreateModal = () => {
    if (guardOfflineMutation("Yangi profil qo'shish")) return;
    setEditingProfile(null);
    setFormName('');
    setFormUsername('');
    setFormPassword('');
    setFormRole('agent');
    setShowFormPassword(false);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (p: ManagedUserProfile) => {
    if (guardOfflineMutation('Profilni tahrirlash')) return;
    setEditingProfile(p);
    setFormName(p.name);
    setFormUsername(p.username);
    setFormPassword('');
    setFormRole(p.role);
    setShowFormPassword(false);
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (guardOfflineMutation('Profil sozlamalarini saqlash')) return;
    setFormError(null);

    const trimmedName = formName.trim();
    const cleanUsername = normalizeUsernameKey(formUsername);
    const trimmedPassword = formPassword.trim();

    if (!trimmedName) {
      setFormError("Foydalanuvchi ismini kiriting.");
      return;
    }

    if (!editingProfile) {
      if (!cleanUsername || cleanUsername.length < 3) {
        setFormError("Login kamida 3 ta belgidan iborat bo'lishi kerak.");
        return;
      }
      if (!/^[a-z0-9._-]+$/.test(cleanUsername)) {
        setFormError("Login faqat lotin harflari, raqamlar va . _ - belgilaridan iborat bo'lishi mumkin.");
        return;
      }
      if (profiles.some((p) => p.username === cleanUsername)) {
        setFormError(`«${cleanUsername}» logini tizimda allaqachon mavjud!`);
        return;
      }
      if (trimmedPassword.length < 4) {
        setFormError("Parol kamida 4 ta belgidan iborat bo'lishi kerak.");
        return;
      }

      const nowIso = new Date().toISOString();
      const salt = generateSaltHex();
      const hash = hashPasswordWithSalt(trimmedPassword, salt);
      const newProfile: ManagedUserProfile = {
        id: `prof_${cleanUsername}_${Date.now()}`,
        username: cleanUsername,
        name: trimmedName,
        role: formRole,
        isBuiltIn: false,
        isProtected: false,
        passwordHash: hash,
        passwordSalt: salt,
        hasCustomPassword: true,
        isFrozen: false,
        status: 'active',
        createdAt: nowIso,
        createdBy: currentUsername,
        updatedAt: nowIso,
        updatedBy: currentUsername,
      };

      onSaveProfiles(
        [...profiles, newProfile],
        {
          actionType: 'profil_yaratish',
          actionTitle: `Yangi profil qo'shildi: ${trimmedName} (@${cleanUsername})`,
          details: `Yaratdi: @${currentUsername}. Vakolat: ${
            formRole === 'admin' ? 'Admin (adminc vakolatlari)' : 'Agent'
          }.`,
          metadata: { targetUsername: cleanUsername, role: formRole },
        },
        `Yangi profil «${trimmedName}» (@${cleanUsername}) yaratildi!`
      );
      setIsFormOpen(false);
      return;
    }

    // Editing existing profile
    if (trimmedPassword && trimmedPassword.length < 4) {
      setFormError("Yangi parol kamida 4 ta belgidan iborat bo'lishi kerak.");
      return;
    }

    const nowIso = new Date().toISOString();
    const isProtected = editingProfile.username === 'adminc1' || editingProfile.isProtected;
    const nextRole = isProtected ? 'admin' : formRole;

    const updatedProfiles = profiles.map((p) => {
      if (p.username !== editingProfile.username) return p;
      let nextHash = p.passwordHash;
      let nextSalt = p.passwordSalt;
      let nextCustomPass = p.hasCustomPassword;
      if (trimmedPassword) {
        nextSalt = generateSaltHex();
        nextHash = hashPasswordWithSalt(trimmedPassword, nextSalt);
        nextCustomPass = true;
      }
      return {
        ...p,
        name: trimmedName,
        role: nextRole,
        passwordHash: nextHash,
        passwordSalt: nextSalt,
        hasCustomPassword: nextCustomPass,
        updatedAt: nowIso,
        updatedBy: currentUsername,
      };
    });

    onSaveProfiles(
      updatedProfiles,
      {
        actionType: 'profil_tahrirlash',
        actionTitle: `Profil tahrirlandi: ${trimmedName} (@${editingProfile.username})`,
        details: `O'zgartirdi: @${currentUsername}. Vakolat: ${
          nextRole === 'admin' ? 'Admin' : 'Agent'
        }${trimmedPassword ? ', parol yangilandi' : ''}.`,
        metadata: {
          targetUsername: editingProfile.username,
          role: nextRole,
          passwordChanged: Boolean(trimmedPassword),
        },
      },
      `«${trimmedName}» (@${editingProfile.username}) profili yangilandi!`
    );
    setIsFormOpen(false);
  };

  const handleToggleFreeze = (target: ManagedUserProfile) => {
    if (guardOfflineMutation('Profil holatini o‘zgartirish')) return;
    if (target.isProtected || target.username === 'adminc1' || target.status === 'deleted') {
      return;
    }
    const nowIso = new Date().toISOString();
    const nextFrozen = !target.isFrozen;
    const updated = profiles.map((p) => {
      if (p.username !== target.username) return p;
      return {
        ...p,
        isFrozen: nextFrozen,
        frozenAt: nextFrozen ? nowIso : undefined,
        frozenBy: nextFrozen ? currentUsername : undefined,
        updatedAt: nowIso,
        updatedBy: currentUsername,
      };
    });

    onSaveProfiles(
      updated,
      {
        actionType: 'profil_muzlatish',
        actionTitle: nextFrozen
          ? `Profil muzlatildi: ${target.name} (@${target.username})`
          : `Profil muzlatishdan chiqarildi: ${target.name} (@${target.username})`,
        details: nextFrozen
          ? `@${currentUsername} tomonidan muzlatildi. Foydalanuvchi tizimga kira olmaydi va ochiq seanslari darhol bloklanadi.`
          : `@${currentUsername} tomonidan qayta faollashtirildi.`,
        metadata: { targetUsername: target.username, isFrozen: nextFrozen },
      },
      nextFrozen
        ? `«${target.name}» (@${target.username}) profili muzlatildi!`
        : `«${target.name}» (@${target.username}) profili faollashtirildi!`
    );
  };

  const handleConfirmScheduleDelete = () => {
    if (!deleteConfirmTarget) return;
    if (guardOfflineMutation("Profilni o'chirish")) return;
    const target = deleteConfirmTarget;
    if (target.isProtected || target.username === 'adminc1') {
      setDeleteConfirmTarget(null);
      return;
    }
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const effectiveIso = new Date(now + PROFILE_DELETE_GRACE_MS).toISOString();

    const updated = profiles.map((p) => {
      if (p.username !== target.username) return p;
      return {
        ...p,
        status: 'pending_delete' as const,
        deleteRequestedAt: nowIso,
        deleteEffectiveAt: effectiveIso,
        deleteRequestedBy: currentUsername,
        updatedAt: nowIso,
        updatedBy: currentUsername,
      };
    });

    onSaveProfiles(
      updated,
      {
        actionType: 'profil_ochirish_rejalashtirildi',
        actionTitle: `Profilni o'chirish tasdiqlandi (12 soat kutish): @${target.username}`,
        details: `${target.name} (@${target.username}) 12 soat ichida bekor qilinmasa ${formatDate(
          effectiveIso
        )} da avtomatik o'chiriladi. Eski yozuvlari saqlanadi.`,
        metadata: { targetUsername: target.username, deleteEffectiveAt: effectiveIso },
      },
      `«${target.name}» (@${target.username}) 12 soatlik o'chirish navbatiga qo'yildi.`
    );
    setDeleteConfirmTarget(null);
  };

  const handleCancelScheduledDelete = (target: ManagedUserProfile) => {
    const nowIso = new Date().toISOString();
    const updated = profiles.map((p) => {
      if (p.username !== target.username) return p;
      return {
        ...p,
        status: 'active' as const,
        deleteRequestedAt: undefined,
        deleteEffectiveAt: undefined,
        deleteRequestedBy: undefined,
        updatedAt: nowIso,
        updatedBy: currentUsername,
      };
    });

    onSaveProfiles(
      updated,
      {
        actionType: 'profil_ochirish_bekor',
        actionTitle: `Profilni o'chirish bekor qilindi: ${target.name} (@${target.username})`,
        details: `@${currentUsername} tomonidan 12 soatlik kutish davrida o'chirish bekor qilindi.`,
        metadata: { targetUsername: target.username },
      },
      `«${target.name}» (@${target.username}) o'chirilishi bekor qilindi!`
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-neutral-200/80">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600 font-medium">
          <span>
            <strong className="text-neutral-900 font-bold tabular-nums">{stats.activeCount}</strong>{' '}
            faol profil
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-sky-800 font-bold tabular-nums">{stats.frozenCount}</strong>{' '}
            muzlatilgan
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-rose-700 font-bold tabular-nums">
              {stats.pendingDeleteCount}
            </strong>{' '}
            12 soatlik navbatda
          </span>
          {stats.deletedCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-neutral-700 font-bold tabular-nums">
                  {stats.deletedCount}
                </strong>{' '}
                o'chirilgan (yozuvlari saqlangan)
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          disabled={!isOnline}
          title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition min-h-[40px] cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <UserPlus className="w-4 h-4" />
          <span>Yangi profil qo&apos;shish</span>
        </button>
      </div>

      {/* Profiles Table */}
      <div className="overflow-x-auto rounded-2xl border border-neutral-200/90 bg-white">
        <table className="w-full text-left border-collapse min-w-[760px]">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50/80 text-[11px] font-bold text-neutral-600 tracking-wide">
              <th className="py-3 px-4">Foydalanuvchi</th>
              <th className="py-3 px-4">Login</th>
              <th className="py-3 px-4">Vakolat</th>
              <th className="py-3 px-4">Holat</th>
              <th className="py-3 px-4 text-right">Boshqaruv amallari</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 text-xs">
            {activeAndPending.map((p) => {
              const isProtected = Boolean(p.isProtected || p.username === 'adminc1');
              const isPendingDelete = p.status === 'pending_delete';
              const effectiveMs = p.deleteEffectiveAt
                ? new Date(p.deleteEffectiveAt).getTime()
                : 0;
              const msLeft = effectiveMs > 0 ? Math.max(0, effectiveMs - nowMs) : 0;

              return (
                <tr
                  key={p.username}
                  className={`transition-colors ${
                    isPendingDelete
                      ? 'bg-rose-50/40'
                      : p.isFrozen
                      ? 'bg-sky-50/35'
                      : 'hover:bg-neutral-50/70'
                  }`}
                >
                  <td className="py-3.5 px-4">
                    <div className="font-bold text-neutral-900 text-sm">{p.name}</div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">
                      {isProtected
                        ? 'Asosiy nazoratchi'
                        : p.isBuiltIn
                        ? 'Tizimdagi asosiy profil'
                        : `Qo'shilgan: ${formatDate(p.createdAt)}`}
                    </div>
                  </td>

                  <td className="py-3.5 px-4 font-mono font-semibold text-neutral-800">
                    @{p.username}
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-neutral-900">
                      {p.role === 'admin'
                        ? isProtected
                          ? "Bosh Nazoratchi (adminc1)"
                          : 'Admin (adminc vakolati)'
                        : 'Agent (agent vakolati)'}
                    </div>
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="space-y-0.5">
                      {isPendingDelete ? (
                        <>
                          <div className="inline-flex items-center gap-1.5 font-bold text-rose-700">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>O&apos;chirish navbatida</span>
                          </div>
                          <div className="font-mono text-[11px] font-bold text-rose-800 tabular-nums">
                            {formatCountdown(msLeft)} qoldi
                          </div>
                          {p.isFrozen && (
                            <div className="text-[11px] font-semibold text-sky-800">
                              Muzlatilgan ham
                            </div>
                          )}
                        </>
                      ) : p.isFrozen ? (
                        <>
                          <div className="inline-flex items-center gap-1.5 font-bold text-sky-800">
                            <Snowflake className="w-3.5 h-3.5 shrink-0" />
                            <span>Muzlatilgan (bloklangan)</span>
                          </div>
                          {p.frozenAt && (
                            <div className="text-[11px] text-neutral-500">
                              {formatDate(p.frozenAt)}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>Faol</span>
                        </div>
                      )}
                    </div>
                  </td>

                  <td className="py-3.5 px-4">
                    <div className="flex items-center justify-end gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => openEditModal(p)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 bg-white hover:bg-neutral-100 text-neutral-800 font-semibold transition min-h-[38px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        title={
                          !isOnline
                            ? OFFLINE_READ_ONLY_MESSAGE
                            : 'Ism, parol yoki vakolatni tahrirlash'
                        }
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Tahrirlash</span>
                      </button>

                      {isProtected ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold text-neutral-500">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Himoyalangan</span>
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={!isOnline}
                            title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                            onClick={() => handleToggleFreeze(p)}
                            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border font-semibold transition min-h-[38px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              p.isFrozen
                                ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                                : 'border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900'
                            }`}
                          >
                            {p.isFrozen ? (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                <span>Faollashtirish</span>
                              </>
                            ) : (
                              <>
                                <Snowflake className="w-3.5 h-3.5" />
                                <span>Muzlatish</span>
                              </>
                            )}
                          </button>

                          {isPendingDelete ? (
                            <button
                              type="button"
                              disabled={!isOnline}
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                              onClick={() => {
                                if (guardOfflineMutation("O'chirishni bekor qilish")) return;
                                handleCancelScheduledDelete(p);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 font-bold transition min-h-[38px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Bekor qilish</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={!isOnline}
                              title={!isOnline ? OFFLINE_READ_ONLY_MESSAGE : undefined}
                              onClick={() => {
                                if (guardOfflineMutation("Profilni o'chirish")) return;
                                setDeleteConfirmTarget(p);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold transition min-h-[38px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>O&apos;chirish</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Deleted Profiles Archive (records preserved) */}
      {deletedProfiles.length > 0 && (
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowDeletedList(!showDeletedList)}
            className="text-xs font-bold text-neutral-600 hover:text-neutral-900 underline underline-offset-4 cursor-pointer"
          >
            {showDeletedList
              ? `O'chirilgan profillarni yashirish (${deletedProfiles.length} ta)`
              : `O'chirilgan profillar arxivini ko'rish (${deletedProfiles.length} ta — eski yozuvlari saqlangan)`}
          </button>

          {showDeletedList && (
            <div className="mt-3 overflow-x-auto rounded-2xl border border-neutral-200 bg-neutral-50/60">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] font-bold text-neutral-500">
                    <th className="py-2.5 px-4">Foydalanuvchi</th>
                    <th className="py-2.5 px-4">Login</th>
                    <th className="py-2.5 px-4">Oldingi vakolati</th>
                    <th className="py-2.5 px-4">O&apos;chirilgan sana</th>
                    <th className="py-2.5 px-4">Tizimdagi yozuvlari</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200/70 text-neutral-600">
                  {deletedProfiles.map((dp) => (
                    <tr key={dp.username}>
                      <td className="py-2.5 px-4 font-semibold text-neutral-800">{dp.name}</td>
                      <td className="py-2.5 px-4 font-mono">@{dp.username}</td>
                      <td className="py-2.5 px-4">
                        {dp.role === 'admin' ? 'Admin' : 'Agent'}
                      </td>
                      <td className="py-2.5 px-4">
                        {dp.deletedAt ? formatDate(dp.deletedAt) : formatDate(dp.updatedAt)}
                      </td>
                      <td className="py-2.5 px-4 text-emerald-800 font-semibold">
                        Saqlab qolingan
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Profile Modal */}
      {isFormOpen && isOnline && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl shadow-2xl border border-neutral-200 w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-900">
                {editingProfile
                  ? `Profilni tahrirlash (@${editingProfile.username})`
                  : "Yangi profil qo'shish"}
              </h3>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-2 rounded-xl text-neutral-500 hover:bg-neutral-100 transition cursor-pointer"
                aria-label="Yopish"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-neutral-800 mb-1.5">
                  Ism (ko&apos;rinadigan nom)
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Masalan: Sardorbek"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 focus:border-slate-900 focus:ring-2 focus:ring-slate-200 text-sm outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-800 mb-1.5">
                  Login (kirish nomi)
                </label>
                <input
                  type="text"
                  required
                  disabled={Boolean(editingProfile)}
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value)}
                  placeholder="Masalan: sardor_agent yoki admin2"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-mono outline-none ${
                    editingProfile
                      ? 'bg-neutral-100 border-neutral-200 text-neutral-500 cursor-not-allowed'
                      : 'border-neutral-300 focus:border-slate-900 focus:ring-2 focus:ring-slate-200'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-800 mb-1.5">
                  {editingProfile
                    ? "Yangi parol (o'zgartirmaslik uchun bo'sh qoldiring)"
                    : 'Parol'}
                </label>
                <div className="relative">
                  <input
                    type={showFormPassword ? 'text' : 'password'}
                    required={!editingProfile}
                    autoComplete="new-password"
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    placeholder={
                      editingProfile ? "Yangi parol kiriting (ixtiyoriy)" : 'Kamida 4 ta belgi'
                    }
                    className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-neutral-300 focus:border-slate-900 focus:ring-2 focus:ring-slate-200 text-sm outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFormPassword(!showFormPassword)}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-neutral-400 hover:text-neutral-700 cursor-pointer"
                    aria-label={showFormPassword ? "Parolni yashirish" : "Parolni ko'rsatish"}
                  >
                    {showFormPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {editingProfile?.username !== 'adminc1' && (
                <div>
                  <span className="block text-xs font-bold text-neutral-800 mb-2">
                    Vakolat darajasi
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setFormRole('agent')}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        formRole === 'agent'
                          ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                          : 'border-neutral-200 hover:bg-neutral-50'
                      }`}
                    >
                      <div className="text-xs font-bold text-neutral-900">Agent vakolati</div>
                      <div className="text-[11px] text-neutral-500 mt-0.5 leading-snug">
                        Kunlik reja, mijozga to&apos;lov va mahsulot berish, eslatmalar
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFormRole('admin')}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        formRole === 'admin'
                          ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                          : 'border-neutral-200 hover:bg-neutral-50'
                      }`}
                    >
                      <div className="text-xs font-bold text-neutral-900">
                        Admin (adminc vakolati)
                      </div>
                      <div className="text-[11px] text-neutral-500 mt-0.5 leading-snug">
                        Mijoz qo&apos;shish/o&apos;chirish, ombor, tahlillar va oylik rejalar
                      </div>
                    </button>
                  </div>
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-xs font-bold text-neutral-700 min-h-[40px] cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-bold text-white min-h-[40px] cursor-pointer"
                >
                  {editingProfile ? 'Saqlash' : 'Profil yaratish'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (with 12-hour grace period explanation) */}
      {deleteConfirmTarget && isOnline && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl shadow-2xl border border-rose-200 w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-rose-100 bg-rose-50/60 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0" />
              <h3 className="text-base font-bold text-neutral-900">
                Profilni o&apos;chirishni tasdiqlash
              </h3>
            </div>

            <div className="p-6 space-y-3 text-xs text-neutral-700 leading-relaxed">
              <p className="text-sm font-bold text-neutral-900">
                «{deleteConfirmTarget.name}» (@{deleteConfirmTarget.username}) profilini
                o&apos;chirmoqchimisiz?
              </p>
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1.5">
                <p>
                  <strong>12 soatlik kutish tartibi:</strong> Tasdiqlaganingizdan so&apos;ng
                  profil 12 soat davomida o&apos;chirish navbatida turadi. Shu 12 soat ichida
                  istalgan vaqt <strong>«Bekor qilish»</strong> tugmasi bilan to&apos;xtatishingiz
                  mumkin.
                </p>
                <p>
                  <strong>Yozuvlar saqlanadi:</strong> 12 soatdan keyin profil butunlay o&apos;chiriladi
                  va tizimga kira olmaydi, lekin ushbu profil egasi kiritgan barcha mijozlar,
                  to&apos;lovlar, rejalar va loglar tizimda to&apos;liq saqlanib qoladi.
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmTarget(null)}
                  className="px-4 py-2.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-xs font-bold text-neutral-700 min-h-[40px] cursor-pointer"
                >
                  Yo&apos;q, ortga
                </button>
                <button
                  type="button"
                  onClick={handleConfirmScheduleDelete}
                  className="px-4 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-xs font-bold text-white min-h-[40px] cursor-pointer"
                >
                  Ha, 12 soatlik o&apos;chirishga yuborish
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
