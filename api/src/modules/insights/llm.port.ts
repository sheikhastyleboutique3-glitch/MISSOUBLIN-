export const LLM = Symbol('LLM');

export interface LlmRequest { system: string; user: string; maxTokens?: number }
/**
 * Port for an optional language model. It only ever receives the aggregate facts the reader is already allowed to see
 * (see grounded.ts) and a question; it has no tools and no database access. Its answer is checked before it is shown.
 */
export interface LanguageModel { readonly name: string; readonly configured: boolean; complete(r: LlmRequest): Promise<string> }

/** Used until a provider is configured: asking for a model's answer fails, the rule-based answer is shown instead. */
export class NoLanguageModel implements LanguageModel {
  readonly name = 'none'; readonly configured = false;
  async complete(): Promise<string> { throw new Error('llm_not_configured'); }
}

/** Any service speaking the OpenAI "chat completions" format: OpenAI, Azure OpenAI gateways, Groq, Together, OpenRouter, or a local Ollama / vLLM. */
export class OpenAiCompatibleModel implements LanguageModel {
  readonly configured = true;
  constructor(private readonly base: string, private readonly key: string | null, private readonly model: string, private readonly timeoutMs: number, private readonly fetchImpl: typeof fetch = fetch) {}
  get name() { return `llm:${this.model}`; }
  async complete(r: LlmRequest): Promise<string> {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.base}/chat/completions`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
        body: JSON.stringify({ model: this.model, temperature: 0.2, max_tokens: r.maxTokens ?? 350, messages: [{ role: 'system', content: r.system }, { role: 'user', content: r.user }] }),
      });
      if (!res.ok) throw new Error(`llm_http_${res.status}`);          // the body is not logged: it may echo the prompt
      const j: any = await res.json();
      const text = j?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new Error('llm_empty');
      return text.trim();
    } catch (e: any) {
      throw new Error(e?.name === 'AbortError' ? 'llm_timeout' : String(e?.message ?? 'llm_error').slice(0, 60));
    } finally { clearTimeout(timer); }
  }
}

/**
 * Picks the model from the environment.
 * - LLM_PROVIDER unset or "none": no model; answers come from the rules.
 * - LLM_PROVIDER=openai-compatible: needs LLM_BASE_URL (https, or http only for this machine), LLM_MODEL, and LLM_API_KEY unless the address is this machine.
 * Anything else is refused at start-up rather than silently ignored.
 */
export function llmFromEnv(env: Record<string, string | undefined>, fetchImpl?: typeof fetch): LanguageModel {
  const p = (env.LLM_PROVIDER ?? 'none').trim();
  if (p === '' || p === 'none') return new NoLanguageModel();
  if (p !== 'openai-compatible') throw new Error(`LLM_PROVIDER "${p}" is not supported (use "none" or "openai-compatible")`);
  const base = (env.LLM_BASE_URL ?? '').trim().replace(/\/+$/, '');
  let url: URL; try { url = new URL(base); } catch { throw new Error('LLM_BASE_URL must be an address such as https://api.openai.com/v1'); }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('LLM_BASE_URL must use https (http is allowed only for this machine)');
  if (url.username || url.password) throw new Error('LLM_BASE_URL must not contain a user name or password: use LLM_API_KEY');
  const model = (env.LLM_MODEL ?? '').trim(); if (!model) throw new Error('LLM_MODEL is required (the name of the model to use)');
  const key = (env.LLM_API_KEY ?? '').trim() || null; if (!key && !local) throw new Error('LLM_API_KEY is required for a remote provider');
  const timeout = Number(env.LLM_TIMEOUT_MS ?? 15000); if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 60000) throw new Error('LLM_TIMEOUT_MS must be between 1000 and 60000');
  return new OpenAiCompatibleModel(base, key, model, timeout, fetchImpl);
}
