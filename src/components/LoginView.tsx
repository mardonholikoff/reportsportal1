import React, { useState } from 'react';
import { Eye, EyeOff, Lock, User, AlertCircle } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  onLogin: (username: string, pass: string) => Promise<boolean | { ok: boolean }>;
  isLoading: boolean;
  error: string | null;
  authNotice?: string | null;
  onClearNotice?: () => void;
}

export const LoginView: React.FC<Props> = ({
  onLogin,
  isLoading,
  error,
  authNotice,
  onClearNotice,
}) => {
  const [username, setUsername] = useState('adminc');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onLogin(username, password);
  };

  const trimmedUser = username.trim().toLowerCase();
  const isManualPasswordAccount =
    trimmedUser === 'adminc' ||
    trimmedUser === 'adminc1' ||
    trimmedUser === 'agentc1' ||
    trimmedUser === 'agentp1';

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#FAF7F7] selection:bg-rose-200">
      {/* Top bar with install button */}
      <div className="max-w-7xl w-full mx-auto px-4 py-4 flex items-center justify-end">
        <PWAInstallButton />
      </div>

      {/* Main Login Card - Clean and minimal */}
      <div className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-sm bg-white rounded-3xl shadow-xl border border-rose-100/90 overflow-hidden p-6 sm:p-8">
          <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
            {authNotice && (
              <div className="flex items-start justify-between gap-2 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span className="font-semibold leading-snug">{authNotice}</span>
                </div>
                {onClearNotice && (
                  <button
                    type="button"
                    onClick={onClearNotice}
                    className="text-[11px] font-bold text-amber-800 hover:text-amber-950 shrink-0 cursor-pointer"
                  >
                    Yopish
                  </button>
                )}
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="font-medium leading-tight">{error}</span>
              </div>
            )}

            {/* Login input */}
            <div>
              <label
                htmlFor="usernameInput"
                className="block text-xs font-bold text-neutral-800 mb-1.5 uppercase tracking-wide"
              >
                Login
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-neutral-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  id="usernameInput"
                  type="text"
                  required
                  autoComplete="off"
                  value={username}
                  onChange={(e) => {
                    const val = e.target.value;
                    setUsername(val);
                    const clean = val.trim().toLowerCase();
                    if (
                      clean === 'adminc1' ||
                      clean === 'adminc' ||
                      clean === 'agentc1' ||
                      clean === 'agentp1'
                    ) {
                      setPassword('');
                    }
                  }}
                  placeholder="Login"
                  className="w-full pl-10 pr-3.5 py-3 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 font-medium placeholder:text-neutral-400 outline-none transition bg-neutral-50/40 focus:bg-white"
                />
              </div>
              {isManualPasswordAccount && (
                <p className="mt-1 text-[11px] text-amber-700 font-medium">
                  {username.trim()} uchun parol avtomatik to'ldirilmaydi (qo'lda kiriting)
                </p>
              )}
            </div>

            {/* Password input */}
            <div>
              <label
                htmlFor="passwordInput"
                className="block text-xs font-bold text-neutral-800 mb-1.5 uppercase tracking-wide"
              >
                Parol
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-neutral-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="passwordInput"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Parol"
                  className="w-full pl-10 pr-10 py-3 rounded-xl border border-neutral-200 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 text-sm text-neutral-900 font-medium placeholder:text-neutral-400 outline-none transition bg-neutral-50/40 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-neutral-400 hover:text-neutral-700 min-h-[44px] min-w-[44px] justify-center"
                  aria-label={showPassword ? "Parolni yashirish" : "Parolni ko'rsatish"}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Submit button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-2 py-3.5 px-4 rounded-xl bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white text-sm font-bold shadow-md shadow-rose-900/15 transition disabled:opacity-60 min-h-[48px] flex items-center justify-center gap-2 cursor-pointer"
            >
              {isLoading ? <span>Tekshirilmoqda...</span> : <span>Kirish</span>}
            </button>

            {/* Quick Login Profiles */}
            <div className="pt-2 border-t border-neutral-100 space-y-1.5 text-center">
              <span className="text-[10px] uppercase font-bold text-neutral-400 tracking-wider block">
                Tezkor kirish (faqat login tanlanadi)
              </span>
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setUsername('agentc1');
                    setPassword(''); // agentc1 uchun parol avtomatik to'ldirilmasin!
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
                >
                  Eldorbek (agentc1)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUsername('agentp1');
                    setPassword(''); // agentp1 uchun parol avtomatik to'ldirilmasin!
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
                >
                  Mirsaid (agentp1)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUsername('adminc');
                    setPassword(''); // adminc uchun parol avtomatik to'ldirilmasin!
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-neutral-100 text-neutral-800 hover:bg-neutral-200 border border-neutral-200 transition cursor-pointer"
                >
                  adminc
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUsername('adminc1');
                    setPassword(''); // adminc1 uchun parol avtomatik to'ldirilmasin!
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-neutral-100 text-neutral-800 hover:bg-neutral-200 border border-neutral-200 transition cursor-pointer"
                >
                  adminc1
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <div className="h-6"></div>
    </div>
  );
};
