import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider, loadAllLanguages, resetLanguagesForTests, useI18n } from '../i18n';
import dz from '../i18n/dz.json';
import fr from '../i18n/fr.json';

function Probe() {
  const { t, lang, setLang } = useI18n();
  return <div><p data-lang={lang}>{t('common.yes')}</p><button onClick={() => setLang('fr')}>to-fr</button></div>;
}
const real = () => ({ './i18n/dz.json': () => import('../i18n/dz.json'), './i18n/fr.json': () => import('../i18n/fr.json'), './i18n/ar.json': () => import('../i18n/ar.json'), './i18n/en.json': () => import('../i18n/en.json') });
afterEach(async () => { resetLanguagesForTests(); await loadAllLanguages(); });

describe('languages are downloaded one at a time', () => {
  it('only the chosen language is fetched; the screen waits for it instead of showing raw keys', async () => {
    const asked: string[] = []; const r = real() as any;
    resetLanguagesForTests(Object.fromEntries(Object.entries(r).map(([k, f]: any) => [k, () => { asked.push(k); return f(); }])));
    const { container } = render(<I18nProvider><Probe /></I18nProvider>);
    expect(container.textContent).not.toContain('common.yes');
    expect(screen.queryByRole('alert')).toBeNull(); // still loading is not "no connection"
    expect(await screen.findByText(dz['common.yes'])).toBeInTheDocument();
    expect(asked).toEqual(['./i18n/dz.json']);
    fireEvent.click(screen.getByRole('button', { name: 'to-fr' }));
    expect(await screen.findByText(fr['common.yes'])).toBeInTheDocument();
    expect(asked).toEqual(['./i18n/dz.json', './i18n/fr.json']);
    expect(localStorage.getItem('msb.lang')).toBe('fr');
    await waitFor(() => expect(document.documentElement.dir).toBe('ltr'));
  });
  it('without a connection a new language is not applied: the screen stays readable in the current one', async () => {
    const r = real() as any;
    resetLanguagesForTests({ ...r, './i18n/fr.json': () => Promise.reject(new TypeError('Failed to fetch')) });
    render(<I18nProvider><Probe /></I18nProvider>);
    await screen.findByText(dz['common.yes']);
    fireEvent.click(screen.getByRole('button', { name: 'to-fr' }));
    await new Promise(res => setTimeout(res, 20));
    expect(screen.getByText(dz['common.yes'])).toHaveAttribute('data-lang', 'dz');
    expect(localStorage.getItem('msb.lang')).toBeNull();
  });
  it('if even the first language cannot be downloaded, a short message in all four languages is shown', async () => {
    resetLanguagesForTests({});
    render(<I18nProvider><Probe /></I18nProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
  });
});
