import type { AiProvider } from '../../shared/specs.ts';

// Single constant for the Puter chat model so it is easy to swap later.
export const PUTER_MODEL = 'gpt-4.1-mini';

const AI_PROVIDER_STORAGE_KEY = 'rectify_ai_provider';

export interface PuterChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface PuterTextBlock {
  type?: string;
  text?: string;
}

interface PuterChatResponse {
  message?: {
    content?: string | PuterTextBlock[] | null;
  };
  text?: string;
  toString?: () => string;
}

interface PuterGlobal {
  auth?: {
    isSignedIn?: () => boolean;
    signIn?: () => Promise<unknown>;
    signOut?: () => void | Promise<unknown>;
  };
  ai?: {
    chat?: (
      messages: PuterChatMessage[],
      options?: { model?: string }
    ) => Promise<string | PuterChatResponse>;
  };
}

declare global {
  interface Window {
    puter?: PuterGlobal;
  }
}

export function loadAiProvider(): AiProvider {
  try {
    const saved = localStorage.getItem(AI_PROVIDER_STORAGE_KEY);
    if (
      saved === 'puter' ||
      saved === 'openai' ||
      saved === 'anthropic' ||
      saved === 'gemini_byok' ||
      saved === 'custom' ||
      saved === 'gemini'
    ) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'puter';
}

export function saveAiProvider(provider: AiProvider): void {
  try {
    localStorage.setItem(AI_PROVIDER_STORAGE_KEY, provider);
  } catch {
    // Ignore storage errors
  }
}

export function isPuterAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.puter?.ai?.chat) &&
    typeof window.puter?.ai?.chat === 'function'
  );
}

export function isPuterSignedIn(): boolean {
  if (!isPuterAvailable()) return false;
  const auth = window.puter?.auth;
  if (!auth || typeof auth.isSignedIn !== 'function') return false;
  try {
    return Boolean(auth.isSignedIn());
  } catch {
    return false;
  }
}

export async function connectPuter(): Promise<boolean> {
  if (!isPuterAvailable()) return false;
  const auth = window.puter?.auth;
  if (!auth || typeof auth.signIn !== 'function') return false;
  try {
    await auth.signIn();
    return isPuterSignedIn();
  } catch {
    return false;
  }
}

export async function disconnectPuter(): Promise<void> {
  if (!isPuterAvailable()) return;
  const auth = window.puter?.auth;
  if (!auth || typeof auth.signOut !== 'function') return;
  try {
    await auth.signOut();
  } catch {
    // Ignore sign-out errors
  }
}

export async function ensurePuterSignedIn(): Promise<boolean> {
  return isPuterSignedIn();
}

function extractPuterText(response: string | PuterChatResponse | null | undefined): string {
  if (typeof response === 'string') {
    return response;
  }
  if (!response || typeof response !== 'object') {
    return '';
  }
  const content = response.message?.content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((block) => (block && typeof block === 'object' && typeof block.text === 'string' ? block.text : ''))
      .join('');
  }
  if (typeof response.text === 'string') {
    return response.text;
  }
  return '';
}

export async function callPuterChat(messages: PuterChatMessage[]): Promise<string> {
  if (!isPuterAvailable() || !window.puter?.ai?.chat) {
    throw new Error('Puter is not available.');
  }
  const response = await window.puter.ai.chat(messages, { model: PUTER_MODEL });
  const text = extractPuterText(response);
  if (!text.trim()) {
    throw new Error('Puter returned an empty response.');
  }
  return text;
}
