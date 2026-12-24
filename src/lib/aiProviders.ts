import type { AiProvider } from '../../shared/specs.ts';

export type OwnKeyProviderId = 'openai' | 'anthropic' | 'gemini_byok' | 'custom';

/**
 * Single constants map for all own-key default model names.
 * Update these values here to change defaults everywhere in the app.
 */
export const DEFAULT_PROVIDER_MODELS: Record<OwnKeyProviderId, string> = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini_byok: 'gemini-3.5-flash-lite',
  custom: '',
};

export const AI_PROVIDER_OPTIONS: Array<{
  id: AiProvider;
  label: string;
}> = [
  { id: 'puter', label: 'Free AI through Puter (recommended)' },
  { id: 'openai', label: 'OpenAI (use my own key)' },
  { id: 'anthropic', label: 'Anthropic Claude (use my own key)' },
  { id: 'gemini_byok', label: 'Google Gemini (use my own key)' },
  { id: 'custom', label: 'Custom OpenAI-compatible (my own web address and key)' },
  { id: 'gemini', label: "Rectify's shared AI (Gemini, limited free checks)" },
];

export const BROWSER_CALL_BLOCKED_MESSAGE =
  'This provider does not allow calls from a web page. Try another choice.';

export const OWN_KEY_FALLBACK_PROMPT =
  "Your chosen AI did not respond. Use Rectify's shared AI instead? Your business details would be sent to Google.";

const SETTINGS_STORAGE_KEY = 'rectify_provider_settings.v1';
const KEY_STORAGE_PREFIX = 'rectify_provider_key.v1.';

interface PublicProviderSettings {
  model?: string;
  baseUrl?: string;
  remember?: boolean;
}

export interface OwnKeyProviderConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  remember: boolean;
}

export class OwnKeyProviderError extends Error {
  provider: OwnKeyProviderId;
  blockedFromBrowser: boolean;
  constructor(provider: OwnKeyProviderId, message: string, blockedFromBrowser = false) {
    super(message);
    this.name = 'OwnKeyProviderError';
    this.provider = provider;
    this.blockedFromBrowser = blockedFromBrowser;
  }
}

export function isOwnKeyProvider(provider: AiProvider): provider is OwnKeyProviderId {
  return (
    provider === 'openai' ||
    provider === 'anthropic' ||
    provider === 'gemini_byok' ||
    provider === 'custom'
  );
}

export function getProviderDisplayName(provider?: AiProvider): string {
  switch (provider) {
    case 'puter':
      return 'Puter';
    case 'openai':
      return 'OpenAI';
    case 'anthropic':
      return 'Anthropic Claude';
    case 'gemini_byok':
      return 'Google Gemini (your key)';
    case 'custom':
      return 'Custom AI';
    case 'gemini':
    default:
      return 'Gemini';
  }
}

function readAllPublicSettings(): Partial<Record<OwnKeyProviderId, PublicProviderSettings>> {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAllPublicSettings(settings: Partial<Record<OwnKeyProviderId, PublicProviderSettings>>): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

function keyStorageName(provider: OwnKeyProviderId): string {
  return `${KEY_STORAGE_PREFIX}${provider}`;
}

function readStoredKey(provider: OwnKeyProviderId): string {
  const name = keyStorageName(provider);
  try {
    const sessionVal = window.sessionStorage.getItem(name);
    if (sessionVal) return sessionVal;
  } catch {
    // Ignore storage errors
  }
  try {
    const localVal = window.localStorage.getItem(name);
    if (localVal) return localVal;
  } catch {
    // Ignore storage errors
  }
  return '';
}

export function hasSavedProviderKey(provider: OwnKeyProviderId): boolean {
  return Boolean(readStoredKey(provider).trim());
}

export function loadProviderPublicSettings(provider: OwnKeyProviderId): {
  model: string;
  baseUrl: string;
  remember: boolean;
  hasKey: boolean;
} {
  const all = readAllPublicSettings();
  const entry = all[provider];
  return {
    model: typeof entry?.model === 'string' && entry.model.trim() ? entry.model.trim() : DEFAULT_PROVIDER_MODELS[provider],
    baseUrl: typeof entry?.baseUrl === 'string' ? entry.baseUrl.trim() : '',
    remember: Boolean(entry?.remember),
    hasKey: hasSavedProviderKey(provider),
  };
}

export function saveProviderSettings(
  provider: OwnKeyProviderId,
  update: { model?: string; baseUrl?: string; remember?: boolean; newApiKey?: string }
): void {
  const all = readAllPublicSettings();
  const existing = all[provider] ?? {};
  const remember = update.remember !== undefined ? update.remember : Boolean(existing.remember);
  const model = update.model !== undefined ? update.model.trim() : existing.model ?? '';
  const baseUrl = update.baseUrl !== undefined ? update.baseUrl.trim() : existing.baseUrl ?? '';

  all[provider] = { model, baseUrl, remember };
  writeAllPublicSettings(all);

  const name = keyStorageName(provider);
  const keyToPersist =
    update.newApiKey !== undefined && update.newApiKey.trim()
      ? update.newApiKey.trim()
      : readStoredKey(provider).trim();

  try {
    if (keyToPersist) {
      if (remember) {
        window.localStorage.setItem(name, keyToPersist);
        window.sessionStorage.removeItem(name);
      } else {
        window.sessionStorage.setItem(name, keyToPersist);
        window.localStorage.removeItem(name);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function removeProviderKey(provider: OwnKeyProviderId): void {
  const name = keyStorageName(provider);
  try {
    window.sessionStorage.removeItem(name);
  } catch {
    // Ignore storage errors
  }
  try {
    window.localStorage.removeItem(name);
  } catch {
    // Ignore storage errors
  }
}

export function loadOwnKeyProviderConfig(provider: OwnKeyProviderId): OwnKeyProviderConfig {
  const pub = loadProviderPublicSettings(provider);
  return {
    apiKey: readStoredKey(provider).trim(),
    model: pub.model || DEFAULT_PROVIDER_MODELS[provider],
    baseUrl: pub.baseUrl,
    remember: pub.remember,
  };
}

function redactSecret(text: string, secret: string): string {
  if (!text) return '';
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[hidden]');
}

function normalizeCustomChatUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith('/chat/completions')) {
    parsed.pathname = cleanPath;
  } else if (cleanPath === '' || cleanPath === '/') {
    parsed.pathname = '/v1/chat/completions';
  } else {
    parsed.pathname = `${cleanPath}/chat/completions`;
  }
  return parsed.toString();
}

function friendlyHttpError(status: number, provider: OwnKeyProviderId): string {
  const label = getProviderDisplayName(provider);
  if (status === 401 || status === 403) {
    return `${label} rejected your key. Please check your key in Settings.`;
  }
  if (status === 404) {
    return `${label} could not find that model or web address. Please check your Settings.`;
  }
  if (status === 429) {
    return `${label} is busy or out of quota right now. Please try again in a minute.`;
  }
  return `${label} did not respond properly. Please check your Settings or try again.`;
}

function extractErrorSnippet(rawText: string, secret: string): string {
  const safe = redactSecret(rawText, secret).trim();
  if (!safe) return '';
  try {
    const parsed = JSON.parse(safe) as { error?: { message?: unknown } | string; message?: unknown };
    if (typeof parsed?.error === 'string') return parsed.error.slice(0, 180);
    if (parsed?.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
      return parsed.error.message.slice(0, 180);
    }
    if (typeof parsed?.message === 'string') return parsed.message.slice(0, 180);
  } catch {
    // Plain text fallback omitted intentionally if verbose HTML
  }
  return '';
}

export async function callOwnKeyProvider(params: {
  provider: OwnKeyProviderId;
  systemInstruction: string;
  userMessage: string;
  overrideConfig?: Partial<OwnKeyProviderConfig>;
}): Promise<string> {
  const stored = loadOwnKeyProviderConfig(params.provider);
  const apiKey = (params.overrideConfig?.apiKey?.trim() || stored.apiKey).trim();
  const model = (params.overrideConfig?.model?.trim() || stored.model || DEFAULT_PROVIDER_MODELS[params.provider]).trim();
  const baseUrl = (params.overrideConfig?.baseUrl?.trim() ?? stored.baseUrl).trim();

  if (!apiKey) {
    throw new OwnKeyProviderError(
      params.provider,
      `No key is saved for ${getProviderDisplayName(params.provider)}. Please add your key in Settings.`
    );
  }

  let url = '';
  let headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let body: Record<string, unknown> = {};

  if (params.provider === 'openai') {
    url = 'https://api.openai.com/v1/chat/completions';
    headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model: model || DEFAULT_PROVIDER_MODELS.openai,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.userMessage },
      ],
    };
  } else if (params.provider === 'anthropic') {
    url = 'https://api.anthropic.com/v1/messages';
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    body = {
      model: model || DEFAULT_PROVIDER_MODELS.anthropic,
      max_tokens: 2048,
      system: params.systemInstruction,
      messages: [{ role: 'user', content: params.userMessage }],
    };
  } else if (params.provider === 'gemini_byok') {
    const safeModel = encodeURIComponent(model || DEFAULT_PROVIDER_MODELS.gemini_byok);
    url = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent`;
    headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    };
    body = {
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: params.userMessage }],
        },
      ],
    };
  } else {
    const normalized = normalizeCustomChatUrl(baseUrl);
    if (!normalized) {
      throw new OwnKeyProviderError(
        params.provider,
        'Please enter a valid http:// or https:// web address for your custom provider in Settings.'
      );
    }
    if (!model) {
      throw new OwnKeyProviderError(
        params.provider,
        'Please enter a model name for your custom provider in Settings.'
      );
    }
    url = normalized;
    headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.userMessage },
      ],
    };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new OwnKeyProviderError(params.provider, BROWSER_CALL_BLOCKED_MESSAGE, true);
  }

  const rawText = await res.text();
  if (!res.ok) {
    const snippet = extractErrorSnippet(rawText, apiKey);
    const baseMsg = friendlyHttpError(res.status, params.provider);
    throw new OwnKeyProviderError(
      params.provider,
      snippet ? `${baseMsg} (${redactSecret(snippet, apiKey)})` : baseMsg
    );
  }

  let parsed: any = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new OwnKeyProviderError(
      params.provider,
      `${getProviderDisplayName(params.provider)} returned an unreadable response.`
    );
  }

  let text = '';
  if (params.provider === 'anthropic') {
    const blocks = Array.isArray(parsed?.content) ? parsed.content : [];
    text = blocks
      .map((b: any) => (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : ''))
      .join('');
  } else if (params.provider === 'gemini_byok') {
    const parts = Array.isArray(parsed?.candidates?.[0]?.content?.parts)
      ? parsed.candidates[0].content.parts
      : [];
    text = parts
      .map((p: any) => (p && typeof p === 'object' && typeof p.text === 'string' ? p.text : ''))
      .join('');
  } else {
    const content = parsed?.choices?.[0]?.message?.content;
    if (typeof content === 'string') {
      text = content;
    } else if (Array.isArray(content)) {
      text = content
        .map((p: any) => (p && typeof p === 'object' && typeof p.text === 'string' ? p.text : ''))
        .join('');
    }
  }

  if (!text.trim()) {
    throw new OwnKeyProviderError(
      params.provider,
      `${getProviderDisplayName(params.provider)} returned an empty response.`
    );
  }

  return text;
}

export async function testOwnKeyConnection(
  provider: OwnKeyProviderId,
  overrideConfig?: Partial<OwnKeyProviderConfig>
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await callOwnKeyProvider({
      provider,
      systemInstruction: 'Reply concisely.',
      userMessage: 'Reply with the single word OK.',
      overrideConfig,
    });
    return { ok: true };
  } catch (err) {
    const secret = overrideConfig?.apiKey?.trim() || readStoredKey(provider).trim();
    const raw = err instanceof Error ? err.message : 'Connection failed.';
    return { ok: false, error: redactSecret(raw, secret) };
  }
}
