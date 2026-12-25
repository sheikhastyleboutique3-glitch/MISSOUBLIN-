import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, resume, session } from '../api';
import { isLang, useI18n } from '../i18n';

/** Sign-in for one kind of account (customer, merchant or driver). Another kind of account is refused here and sent to its own app. */
export interface PartyProfile { id: string; fullName: string; phone: string | null; email: string | null; language: string; type: string }
interface PartyAuth { profile: PartyProfile | null; ready: boolean; login: (identifier: string, password: string) => Promise<void>; logout: () => Promise<void>; reload: () => Promise<void> }
const Ctx = createContext<PartyAuth | null>(null);

export function PartyAuthProvider({ type, children }: { type: 'customer' | 'merchant' | 'driver'; children: ReactNode }) {
  const { setLang } = useI18n(); const [profile, setProfile] = useState<PartyProfile | null>(null); const [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    const p = await api<PartyProfile>('GET', '/me/profile');
    if (p.type !== type) { session.clear(); throw new ApiError(0, `wrong_app_${type}`, ''); }
    if (isLang(p.language)) setLang(p.language);
    setProfile(p);
  }, [setLang, type]);
  useEffect(() => {
    session.onEnded(() => setProfile(null));
    (async () => { try { if (await resume()) await load(); } catch { session.clear(); } finally { setReady(true); } })();
  }, [load]);
  const login = useCallback(async (identifier: string, password: string) => {
    const r = await api<any>('POST', '/auth/login', { identifier, password });
    if (r.mfaRequired) throw new ApiError(0, `wrong_app_${type}`, ''); // two-step sign-in exists only for staff accounts
    session.setTokens(r); await load();
  }, [load, type]);
  const logout = useCallback(async () => {
    const rt = session.refreshToken();
    try { if (rt) await api('POST', '/auth/logout', { refreshToken: rt }); } catch { /* signing out on this device is what matters */ }
    session.clear(); setProfile(null);
  }, []);
  const value = useMemo(() => ({ profile, ready, login, logout, reload: load }), [profile, ready, login, logout, load]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useParty() { const c = useContext(Ctx); if (!c) throw new Error('PartyAuthProvider missing'); return c; }
