import { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { I18nProvider, useI18n } from './i18n';
import { Layout } from './components/Layout';
import { Loading, Notice, Page } from './components/ui';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AccountPage } from './pages/AccountPage';

function Signed({ children }: { children: ReactNode }) {
  const { profile, ready } = useAuth();
  if (!ready) return <div className="center"><Loading /></div>;
  return profile ? <>{children}</> : <Navigate to="/login" replace />;
}
/** Hides a screen the reader has no permission for. It is a courtesy: the server refuses the data anyway. */
function Need({ perms, children }: { perms: string[]; children: ReactNode }) {
  const { can } = useAuth(); const { t } = useI18n();
  return can(...perms) ? <>{children}</> : <Page title={t('common.forbidden_title')}><Notice kind="warn">{t('common.forbidden')}</Notice></Page>;
}
function Home() {
  const { can } = useAuth();
  return can('bi.read') ? <DashboardPage /> : <Navigate to="/account" replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<Signed><Layout /></Signed>}>
        <Route index element={<Home />} />
        <Route path="approvals" element={<Need perms={['approvals.read']}><ApprovalsPage /></Need>} />
        <Route path="settings" element={<Need perms={['settings.read']}><SettingsPage /></Need>} />
        <Route path="account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return <I18nProvider><AuthProvider><BrowserRouter><AppRoutes /></BrowserRouter></AuthProvider></I18nProvider>;
}
