import { ReactNode, useState } from 'react';

/** Accessible tabs: arrow keys move between tabs, only the chosen panel is rendered. Tabs without permission are simply not passed in. */
export function Tabs({ tabs, label }: { label: string; tabs: { key: string; title: string; body: () => ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0]?.key);
  const cur = tabs.find(t => t.key === active) ?? tabs[0];
  if (!cur) return null;
  const move = (dir: number) => { const i = tabs.findIndex(t => t.key === cur.key); setActive(tabs[(i + dir + tabs.length) % tabs.length].key); };
  return (
    <div>
      <div role="tablist" aria-label={label} className="tabs" onKeyDown={e => { if (e.key === 'ArrowRight') move(document.dir === 'rtl' ? -1 : 1); if (e.key === 'ArrowLeft') move(document.dir === 'rtl' ? 1 : -1); }}>
        {tabs.map(t => <button key={t.key} role="tab" id={`tab-${t.key}`} aria-selected={t.key === cur.key} aria-controls={`panel-${t.key}`} tabIndex={t.key === cur.key ? 0 : -1} className={t.key === cur.key ? 'tab active' : 'tab'} onClick={() => setActive(t.key)}>{t.title}</button>)}
      </div>
      <div role="tabpanel" id={`panel-${cur.key}`} aria-labelledby={`tab-${cur.key}`} className="tabpanel">{cur.body()}</div>
    </div>
  );
}
