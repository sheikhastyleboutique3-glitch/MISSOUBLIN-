import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { InsightsPanel } from '../components/InsightsPanel';
import { fakeApi } from './fake-api';
import dz from '../i18n/dz.json';

const data = {
  scope: 'company', generatedAt: '2026-03-01T10:00:00Z', score: 82, band: 'good',
  factors: [{ key: 'completion', value: 80.4, weight: 3 }, { key: 'support', value: 100, weight: 1 }],
  cards: [
    { code: 'cancel_jump', kind: 'alert', category: 'orders', tone: 'high', text: 'الطلبات الملغية وصلو 27.3%', action: 'orders' },
    { code: 'stock_below_min', kind: 'alert', category: 'stock', tone: 'medium', text: '3 صنف تحت الحد الأدنى', action: 'inventory' },
    { code: 'sales_up', kind: 'report', category: 'orders', tone: 'good', text: 'المبيعات طلعو بـ 16.7%' },
  ],
};
const mount = (scope: 'company' | 'merchant', compact = false) => render(<I18nProvider><MemoryRouter><InsightsPanel scope={scope} compact={compact} /></MemoryRouter></I18nProvider>);
beforeEach(() => { localStorage.clear(); sessionStorage.setItem('msb.refresh', 'r'); });

describe('smart assistant panel', () => {
  it('shows the score and band, every card with its tone, and links only to screens that exist', async () => {
    fakeApi({ 'GET /admin/insights': () => ({ body: data }) });
    const { container } = mount('company');
    expect(await screen.findByText('82')).toBeInTheDocument(); expect(screen.getByText(dz['ai.band.good'])).toBeInTheDocument();
    const cards = container.querySelectorAll('.ai-card'); expect(cards).toHaveLength(3);
    expect(container.querySelector('[data-code="cancel_jump"]')!.getAttribute('data-tone')).toBe('high');
    expect(container.querySelector('[data-code="cancel_jump"] a')!.getAttribute('href')).toBe('/orders');
    expect(container.querySelector('[data-code="stock_below_min"] a')).toBeNull();      // there is no stock screen in the back office: no dead link
    expect(container.querySelector('[data-code="sales_up"] a')).toBeNull();
    expect(screen.getAllByText(dz['ai.kind.alert'])).toHaveLength(2);
  });
  it('explains how the score is computed and shows its factors', async () => {
    fakeApi({ 'GET /admin/insights': () => ({ body: data }) });
    const { container } = mount('company'); await screen.findByText('82');
    const d = container.querySelector('.ai-how')!; expect(d).toHaveTextContent('80.4'); expect(d).toHaveTextContent(dz['ai.factor.completion']); expect(d).toHaveTextContent(dz['ai.how_note']);
  });
  it('says there is not enough data instead of showing a score of 0', async () => {
    fakeApi({ 'GET /admin/insights': () => ({ body: { ...data, score: null, band: null, factors: [], cards: [] } }) });
    mount('company');
    expect(await screen.findByText(dz['ai.empty'])).toBeInTheDocument(); expect(screen.getByText('—')).toBeInTheDocument(); expect(screen.getByText(dz['ai.score_none'])).toBeInTheDocument();
  });
  it('asks a question and labels the answer by who wrote it: rules, or the model with its numbers checked', async () => {
    let n = 0;
    const api = fakeApi({ 'GET /admin/insights': () => ({ body: data }),
      'POST /admin/insights/ask': () => ({ body: ++n === 1 ? { answer: '• المبيعات طلعو بـ 16.7%', generatedBy: 'rules', aiStatus: 'off', note: 'بقواعد ثابتة' } : { answer: 'المبيعات 16.7%', generatedBy: 'llm:x', aiStatus: 'used', note: 'نموذج' } }) });
    const { container } = mount('company'); await screen.findByText('82');
    const input = screen.getByLabelText(dz['ai.ask_label'], { selector: 'input' }); const form = screen.getByRole('form', { name: dz['ai.ask_label'] });
    expect(screen.getByRole('button', { name: dz['ai.ask_btn'] })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'كيف المبيعات؟' } }); fireEvent.submit(form);
    await waitFor(() => expect(container.querySelector('.ai-answer')).not.toBeNull());
    expect(container.querySelector('.ai-answer')!.getAttribute('data-by')).toBe('rules'); expect(screen.getByText(dz['ai.by_rules'])).toBeInTheDocument();
    expect(api.calls.find(c => c.path === '/admin/insights/ask')!.body).toEqual({ question: 'كيف المبيعات؟' });
    fireEvent.submit(form);
    await waitFor(() => expect(container.querySelector('.ai-answer')!.getAttribute('data-by')).toBe('llm:x')); expect(screen.getByText(dz['ai.by_model'])).toBeInTheDocument();
  });
  it('tells the reader when the model was not used, and why the answer is the rules one', async () => {
    fakeApi({ 'GET /admin/insights': () => ({ body: data }), 'POST /admin/insights/ask': () => ({ body: { answer: 'x', generatedBy: 'rules', aiStatus: 'fallback', note: 'n' } }) });
    mount('company'); await screen.findByText('82');
    fireEvent.change(screen.getByLabelText(dz['ai.ask_label'], { selector: 'input' }), { target: { value: 'sales please' } }); fireEvent.submit(screen.getByRole('form', { name: dz['ai.ask_label'] }));
    expect(await screen.findByText(dz['ai.fallback'])).toBeInTheDocument();
  });
  it('the merchant version asks the merchant route, links inside the shop app, and starts compact', async () => {
    const api = fakeApi({ 'GET /merchant/insights': () => ({ body: { ...data, scope: 'merchant', cards: [
      { code: 'm_waiting', kind: 'alert', category: 'orders', tone: 'high', text: 'طلب ينتظرك', action: 'orders' }, { code: 'm_stock_low', kind: 'alert', category: 'products', tone: 'medium', text: 'سلعة قاربت تسالي', action: 'products' },
      { code: 'm_rating', kind: 'report', category: 'reviews', tone: 'good', text: 'تقييمك 5 من 5' }] } }) });
    const { container } = mount('merchant', true); await screen.findByText('82');
    expect(container.querySelectorAll('.ai-card')).toHaveLength(2); expect(container.querySelector('.ai-ask')).toBeNull();
    expect(container.querySelector('[data-code="m_waiting"] a')!.getAttribute('href')).toBe('/'); expect(container.querySelector('[data-code="m_stock_low"] a')!.getAttribute('href')).toBe('/products');
    fireEvent.click(screen.getByRole('button', { name: dz['ai.more'].replace('{n}', '1') }));
    expect(container.querySelectorAll('.ai-card')).toHaveLength(3); expect(container.querySelector('.ai-ask')).not.toBeNull();
    expect(api.calls.some(c => c.path === '/merchant/insights')).toBe(true); expect(api.calls.some(c => c.path.startsWith('/admin'))).toBe(false);
  });
  it('a failed load shows one quiet line, not a red error', async () => {
    fakeApi({ 'GET /admin/insights': () => ({ status: 500, body: { code: 'internal', message: 'x' } }) });
    const { container } = mount('company');
    expect(await screen.findByText(dz['ai.unavailable'])).toBeInTheDocument(); expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
