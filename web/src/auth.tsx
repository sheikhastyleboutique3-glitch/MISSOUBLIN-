import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, resume, session } from './api';
import { isLang, useI18n } from './i18n';

export interface Profile { id: string; email: string | null; fullName: string; language: string; type: string; mfaEnabled: boolean; roles: { code: string; name: string }[]; permissions: string[] }
type LoginResult = { done: true } | { mfaToken: string };
interface Auth {
  profile: Profile | null; ready: boolean;
  can: (...perms: string[]) => boolean;
  login: (identifier: string, password: string) => Promise<LoginResult>;
  completeMfa: (mfaToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
}
const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { setLang } = useI18n();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  const load = useCallback(async () => {
    const p = await api<Profile>('GET', '/me/profile');
    // This panel is for staff. Customer, merchant and driver accounts get their own apps.
    if (p.type !== 'staff') { session.clear(); throw new ApiError(403, 'staff_only', ''); }
    if (isLang(p.language)) setLang(p.language);
    setProfile(p);
  }, [setLang]);

  useEffect(() => {
    session.onEnded(() => setProfile(null));
    (async () => { try { if (await resume()) await load(); } catch { session.clear(); } finally { setReady(true); } })();
  }, [load]);

  const login = useCallback(async (identifier: string, password: string): Promise<LoginResult> => {
    const r = await api<any>('POST', '/auth/login', { identifier, password });
    if (r.mfaRequired) return { mfaToken: r.mfaToken };
    session.setTokens(r); await load(); return { done: true };
  }, [load]);
  const completeMfa = useCallback(async (mfaToken: string, code: string) => {
    session.setTokens(await api<any>('POST', '/auth/mfa', { mfaToken, code })); await load();
  }, [load]);
  const logout = useCallback(async () => {
    const rt = sessionStorage.getItem('msb.refresh');
    try { if (rt) await api('POST', '/auth/logout', { refreshToken: rt }); } catch { /* signing out locally is what matters */ }
    session.clear(); setProfile(null);
  }, []);
  const can = useCallback((...perms: string[]) => !!profile && perms.some(p => profile.permissions.includes(p)), [profile]);

  const value = useMemo(() => ({ profile, ready, can, login, completeMfa, logout, reload: load }), [profile, ready, can, login, completeMfa, logout, load]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() { const c = useContext(Ctx); if (!c) throw new Error('AuthProvider missing'); return c; }
