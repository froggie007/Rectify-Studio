import type {
  AgentId,
  AgentRunResult,
  FixtureBundle,
  ModelId,
  PublishVerificationResult,
  RectificationAction,
  SearchProcessOutput,
  ThinkingLevel,
  ToolMode,
} from '../../shared/specs.ts';
import type { EvalCase, EvalRunResult } from '../../shared/evals.ts';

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

export async function apiRunAgent<T = unknown>(params: {
  agentId: AgentId;
  model: ModelId;
  thinkingLevel?: ThinkingLevel;
  runtimeInput: Record<string, unknown>;
  toolMode?: ToolMode;
  fixture?: FixtureBundle;
  maxRetries?: number;
}): Promise<AgentRunResult<T>> {
  const res = await fetch('/api/agents/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseResponse<AgentRunResult<T>>(res);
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

