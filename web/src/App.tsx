import { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { I18nProvider, useI18n } from './i18n';
import { Layout } from './components/Layout';
import { Loading, Notice, Page } from './components/ui';
import { LoginPage } from './pages/LoginPage';
import { ResetLinkPage } from './components/PasswordReset';
import { DashboardPage } from './pages/DashboardPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AccountPage } from './pages/AccountPage';
import { AccountingPage } from './pages/AccountingPage';
import { CompliancePage } from './pages/CompliancePage';
import { UsersPage } from './pages/UsersPage';
import { EmployeesPage, LeavePage, RecruitmentPage } from './pages/hr';
import { PayrollPage } from './pages/payroll';
import { SettlementsPage, TreasuryPage } from './pages/finance';
import { ProcurementPage } from './pages/procurement';
import { InventoryPage } from './pages/inventory';
import { ContractsAssetsPage, GovernancePage } from './pages/corporate';
import { ItPage, PromotionsPage, SchedulerPage } from './pages/services';
import { MyWorkPage } from './pages/selfservice';
import { CustomersPage, DispatchPage, DriversPage, MerchantsPage, OrdersPage, TicketsPage } from './pages/ops';
import { ChatPage } from './pages/chat';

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
      <Route path="/reset" element={<ResetLinkPage />} />
      <Route element={<Signed><Layout /></Signed>}>
        <Route index element={<Home />} />
        <Route path="approvals" element={<Need perms={['approvals.read']}><ApprovalsPage /></Need>} />
        <Route path="orders" element={<Need perms={['orders.read']}><OrdersPage /></Need>} />
        <Route path="dispatch" element={<Need perms={['dispatch.read']}><DispatchPage /></Need>} />
        <Route path="drivers" element={<Need perms={['drivers.read']}><DriversPage /></Need>} />
        <Route path="merchants" element={<Need perms={['merchants.read']}><MerchantsPage /></Need>} />
        <Route path="support" element={<Need perms={['support.read']}><TicketsPage /></Need>} />
        <Route path="chat" element={<Need perms={['support.read', 'dispatch.read']}><ChatPage /></Need>} />
        <Route path="customers" element={<Need perms={['crm.read']}><CustomersPage /></Need>} />
        <Route path="employees" element={<Need perms={['hr.roster.read', 'hr.employees.read']}><EmployeesPage /></Need>} />
        <Route path="leave" element={<Need perms={['hr.leave.approve', 'hr.leave.manage', 'hr.attendance.read', 'hr.roster.read']}><LeavePage /></Need>} />
        <Route path="recruitment" element={<Need perms={['hr.recruitment.read']}><RecruitmentPage /></Need>} />
        <Route path="payroll" element={<Need perms={['payroll.read']}><PayrollPage /></Need>} />
        <Route path="treasury" element={<Need perms={['treasury.read', 'refunds.pay']}><TreasuryPage /></Need>} />
        <Route path="settlements" element={<Need perms={['settlements.read']}><SettlementsPage /></Need>} />
        <Route path="inventory" element={<Need perms={['inventory.read']}><InventoryPage /></Need>} />
        <Route path="procurement" element={<Need perms={['procurement.read']}><ProcurementPage /></Need>} />
        <Route path="contracts" element={<Need perms={['contracts.read', 'assets.read']}><ContractsAssetsPage /></Need>} />
        <Route path="governance" element={<Need perms={['governance.read', 'risks.read', 'ia.read']}><GovernancePage /></Need>} />
        <Route path="promotions" element={<Need perms={['promotions.read']}><PromotionsPage /></Need>} />
        <Route path="it" element={<ItPage />} />
        <Route path="scheduler" element={<Need perms={['workflow.read']}><SchedulerPage /></Need>} />
        <Route path="accounting" element={<Need perms={['accounting.read']}><AccountingPage /></Need>} />
        <Route path="compliance" element={<Need perms={['compliance.read']}><CompliancePage /></Need>} />
        <Route path="users" element={<Need perms={['identity.users.read']}><UsersPage /></Need>} />
        <Route path="settings" element={<Need perms={['settings.read']}><SettingsPage /></Need>} />
        <Route path="me/work" element={<MyWorkPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return <I18nProvider><AuthProvider><BrowserRouter><AppRoutes /></BrowserRouter></AuthProvider></I18nProvider>;
}
