import type {
  AgentId,
  AgentRunResult,
  AiProvider,
  FixtureBundle,
  ModelId,
  PublishVerificationResult,
  RectificationAction,
  SearchProcessOutput,
  ThinkingLevel,
  ToolMode,
} from '../../shared/specs.ts';
import type { EvalCase, EvalRunResult } from '../../shared/evals.ts';
import {
  callPuterChat,
  ensurePuterSignedIn,
  isPuterAvailable,
  loadAiProvider,
} from './puterAI.ts';

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function apiHealth(): Promise<{ ok: boolean; serverKeyConfigured: boolean }> {
  const res = await fetch('/api/health');
  return parseResponse(res);
}

async function runAgentViaPuter<T>(params: {
  agentId: AgentId;
  model: ModelId;
  thinkingLevel?: ThinkingLevel;
  runtimeInput: Record<string, unknown>;
  toolMode?: ToolMode;
  maxRetries?: number;
}): Promise<AgentRunResult<T> | null> {
  const startedAt = Date.now();
  const maxRetries = Math.min(Math.max(params.maxRetries ?? 2, 0), 3);

  try {
    const prepRes = await fetch('/api/agents/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: params.agentId,
        runtimeInput: params.runtimeInput,
        toolMode: params.toolMode ?? 'live',
      }),
    });
    if (!prepRes.ok) return null;

    const prepared = (await prepRes.json()) as {
      systemInstruction: string;
      userMessage: string;
      schema: unknown;
    };
    if (!prepared?.systemInstruction || !prepared?.userMessage) {
      return null;
    }

    let lastErrors: Array<{ path: string; message: string }> = [];

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      const userPrompt =
        attempt === 1
          ? prepared.userMessage
          : `${prepared.userMessage}\n\n[VALIDATION_RETRY_NOTICE]\nYour previous JSON response failed strict schema validation with these errors:\n${lastErrors
              .map((e) => `- ${e.path}: ${e.message}`)
              .join('\n')}\nReturn ONLY a corrected JSON object matching the exact schema. No prose outside JSON.`;

      const rawText = await callPuterChat([
        { role: 'system', content: prepared.systemInstruction },
        { role: 'user', content: userPrompt },
      ]);

      const valRes = await fetch('/api/agents/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: params.agentId,
          rawText,
          runtimeInput: params.runtimeInput,
          model: params.model,
          thinkingLevel: params.thinkingLevel,
          toolMode: params.toolMode ?? 'live',
          attempts: attempt,
          durationMs: Date.now() - startedAt,
        }),
      });
      if (!valRes.ok) return null;

      const validated = (await valRes.json()) as AgentRunResult<T>;
      if (validated.valid) {
        return { ...validated, provider: 'puter' };
      }
      lastErrors = Array.isArray(validated.validationErrors) ? validated.validationErrors : [];
    }

    return null;
  } catch {
    return null;
  }
}

export async function apiRunAgent<T = unknown>(params: {
  agentId: AgentId;
  model: ModelId;
  thinkingLevel?: ThinkingLevel;
  runtimeInput: Record<string, unknown>;
  toolMode?: ToolMode;
  fixture?: FixtureBundle;
  maxRetries?: number;
}): Promise<AgentRunResult<T>> {
  const canUsePuter =
    (params.agentId === 'orchestrator' || params.agentId === 'content_rectify') &&
    loadAiProvider() === 'puter' &&
    isPuterAvailable();

  if (canUsePuter) {
    const signedIn = await ensurePuterSignedIn();
    if (signedIn) {
      const puterResult = await runAgentViaPuter<T>(params);
      if (puterResult && puterResult.valid) {
        return puterResult;
      }
    }
  }

  const res = await fetch('/api/agents/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const result = await parseResponse<AgentRunResult<T>>(res);
  return { ...result, provider: result.provider ?? 'gemini' };
}

export interface VisibilityMentionReport {
  mentioned: boolean;
  mentionCount: number;
  mentionedUrls: string[];
  ownSiteOnly: boolean;
  totalFindings: number;
  competitorsRecommended: string[];
  questionResults: Array<{
    question: string;
    appeared: boolean;
    outcome?: 'appeared' | 'own_site_only' | 'not_found' | 'no_results';
    hasCitedSource: boolean;
    recommendedInstead: string[];
  }>;
  area1Status: 'green' | 'yellow' | 'red' | 'not_enough_info';
}

export async function apiEvaluateVisibility<T = unknown>(
  input: Record<string, unknown>,
  findings: unknown[],
  businessMemory?: unknown[]
): Promise<{ areas: T[]; provider: AiProvider; mentionReport?: VisibilityMentionReport }> {
  const memoryPayload = Array.isArray(businessMemory) ? businessMemory : [];
  if (loadAiProvider() === 'puter' && isPuterAvailable()) {
    const signedIn = await ensurePuterSignedIn();
    if (signedIn) {
      try {
        const prepRes = await fetch('/api/visibility/prepare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input, findings, business_memory: memoryPayload }),
        });
        if (prepRes.ok) {
          const prepared = (await prepRes.json()) as {
            systemInstruction: string;
            userMessage: string;
          };
          if (prepared?.systemInstruction && prepared?.userMessage) {
            const rawText = await callPuterChat([
              { role: 'system', content: prepared.systemInstruction },
              { role: 'user', content: prepared.userMessage },
            ]);
            const valRes = await fetch('/api/visibility/validate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ rawText, input, findings, business_memory: memoryPayload }),
            });
            if (valRes.ok) {
              const validated = (await valRes.json()) as {
                areas?: T[];
                mentionReport?: VisibilityMentionReport;
              };
              if (Array.isArray(validated.areas) && validated.areas.length > 0) {
                return {
                  areas: validated.areas,
                  provider: 'puter',
                  mentionReport: validated.mentionReport,
                };
              }
            }
          }
        }
      } catch {
        // Silently fall back to Gemini below
      }
    }
  }

  const evalRes = await fetch('/api/visibility/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, findings, business_memory: memoryPayload }),
  });
  const evalData = await parseResponse<{
    areas?: T[];
    provider?: AiProvider;
    mentionReport?: VisibilityMentionReport;
  }>(evalRes);
  return {
    areas: Array.isArray(evalData.areas) ? evalData.areas : [],
    provider: evalData.provider ?? 'gemini',
    mentionReport: evalData.mentionReport,
  };
}

export async function apiRunEvals(params: {
  model: ModelId;
  evalIds?: string[];
  cases?: EvalCase[];
}): Promise<{ model: ModelId; results: EvalRunResult[] }> {
  const res = await fetch('/api/evals/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseResponse(res);
}

export async function apiCompareModels(params: {
  models: ModelId[];
  evalId: string;
}): Promise<{ evalId: string; outcomes: EvalRunResult[] }> {
  const res = await fetch('/api/agents/compare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseResponse(res);
}

export async function apiVerifyPublish(params: {
  action: RectificationAction;
  approved: boolean;
  searchReport: SearchProcessOutput | null;
}): Promise<PublishVerificationResult> {
  const res = await fetch('/api/publish/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const text = await res.text();
  try {
    const data = JSON.parse(text) as PublishVerificationResult;
    if (data && typeof data.allowed === 'boolean') {
      return data;
    }
  } catch {
    // Fall through
  }
  throw new Error(text || `Verification request failed with status ${res.status}`);
}

export interface UsageInfo {
  runsUsed: number;
  runsLimit: number;
  runsLeft: number;
}

export async function apiGetUsage(): Promise<UsageInfo> {
  const res = await fetch('/api/usage');
  return parseResponse<UsageInfo>(res);
}

export interface ProfileScanKeyFact {
  text: string;
  category:
    | 'About the business'
    | 'Products and services'
    | 'Customers'
    | 'Claims we can make'
    | 'Claims to avoid'
    | 'Tone and style'
    | 'Competitors'
    | 'Important pages';
  sourceUrl: string;
  quote: string;
}

export interface ProfileScanResult {
  whatSells: string;
  customers: string;
  topQuestions: string[];
  channels: string[];
  competitors: string[];
  keyFacts: ProfileScanKeyFact[];
  groundedSources: Array<{ url: string; title?: string }>;
  cached?: boolean;
}

export async function apiScanBusinessProfile(params: {
  businessName: string;
  website: string;
  country: string;
}): Promise<ProfileScanResult> {
  const res = await fetch('/api/profile/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseResponse<ProfileScanResult>(res);
}

