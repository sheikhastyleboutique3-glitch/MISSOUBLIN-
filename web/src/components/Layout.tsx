import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth';
import { LANGUAGES, Lang, useI18n } from '../i18n';
import { api } from '../api';

/** Menu entries. `perms` lists the permissions that make the screen useful; an entry is hidden without any of them. The server still checks every action. */
export const NAV: { to: string; key: string; icon: string; perms?: string[] }[] = [
  { to: '/', key: 'nav.dashboard', icon: '📊', perms: ['bi.read'] },
  { to: '/approvals', key: 'nav.approvals', icon: '✅', perms: ['approvals.read'] },
  { to: '/orders', key: 'nav.orders', icon: '🧾', perms: ['orders.read'] },
  { to: '/dispatch', key: 'nav.dispatch', icon: '🛵', perms: ['dispatch.read'] },
  { to: '/drivers', key: 'nav.drivers', icon: '🪪', perms: ['drivers.read'] },
  { to: '/merchants', key: 'nav.merchants', icon: '🏪', perms: ['merchants.read'] },
  { to: '/support', key: 'nav.support', icon: '🎧', perms: ['support.read'] },
  { to: '/chat', key: 'nav.chat', icon: '💬', perms: ['support.read', 'dispatch.read'] },
  { to: '/customers', key: 'nav.customers', icon: '🧑‍🤝‍🧑', perms: ['crm.read'] },
  { to: '/employees', key: 'nav.employees', icon: '🧑‍💼', perms: ['hr.roster.read', 'hr.employees.read'] },
  { to: '/leave', key: 'nav.leave', icon: '🗓', perms: ['hr.leave.approve', 'hr.leave.manage', 'hr.attendance.read', 'hr.roster.read'] },
  { to: '/recruitment', key: 'nav.recruitment', icon: '📣', perms: ['hr.recruitment.read'] },
  { to: '/payroll', key: 'nav.payroll', icon: '💵', perms: ['payroll.read'] },
  { to: '/treasury', key: 'nav.treasury', icon: '💰', perms: ['treasury.read', 'refunds.pay'] },
  { to: '/settlements', key: 'nav.settlements', icon: '🤝', perms: ['settlements.read'] },
  { to: '/inventory', key: 'nav.inventory', icon: '🏬', perms: ['inventory.read'] },
  { to: '/procurement', key: 'nav.procurement', icon: '📦', perms: ['procurement.read'] },
  { to: '/contracts', key: 'nav.contracts', icon: '📑', perms: ['contracts.read', 'assets.read'] },
  { to: '/governance', key: 'nav.governance', icon: '🛡', perms: ['governance.read', 'risks.read', 'ia.read'] },
  { to: '/promotions', key: 'nav.promotions', icon: '🎟', perms: ['promotions.read'] },
  { to: '/it', key: 'nav.it', icon: '🖥' },
  { to: '/scheduler', key: 'nav.scheduler', icon: '⏱', perms: ['workflow.read'] },
  { to: '/accounting', key: 'nav.accounting', icon: '📒', perms: ['accounting.read'] },
  { to: '/compliance', key: 'nav.compliance', icon: '⚖️', perms: ['compliance.read'] },
  { to: '/users', key: 'nav.users', icon: '👥', perms: ['identity.users.read'] },
  { to: '/settings', key: 'nav.settings', icon: '⚙️', perms: ['settings.read'] },
  { to: '/me/work', key: 'nav.my_work', icon: '🕘' },
  { to: '/account', key: 'nav.account', icon: '👤' },
];

export function Layout() {
  const { profile, can, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const changeLang = async (l: Lang) => { setLang(l); try { await api('PATCH', '/me/language', { language: l }); } catch { /* the screen language already changed; saving the preference can be retried */ } };
  const items = NAV.filter(n => !n.perms || can(...n.perms));
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><img src="/favicon.svg" alt="" width="34" height="34" /><div><strong>MISSOUBLIN</strong><small>{t('brand.subtitle')}</small></div></div>
        <nav aria-label={t('nav.label')}>
          {items.map(n => <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}><span aria-hidden="true">{n.icon}</span>{t(n.key)}</NavLink>)}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <span className="who">{profile?.fullName}</span>
          <select aria-label={t('common.language')} value={lang} onChange={e => changeLang(e.target.value as Lang)}>
            {LANGUAGES.map(l => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}
          </select>
          <button className="btn btn-ghost" onClick={() => logout()}>{t('common.logout')}</button>
        </header>
        <main id="content"><Outlet /></main>
      </div>
    </div>
  );
}
