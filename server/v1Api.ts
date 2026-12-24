import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { DEFAULT_MODEL } from '../shared/specs.ts';
import type {
  ContentRectifyOutput,
  LocalPageMeta,
  OrchestratorOutput,
  SearchProcessOutput,
} from '../shared/specs.ts';
import {
  buildLocalBusinessJsonLd,
  chunkTowns,
  findTooSimilarDrafts,
} from '../src/lib/localPages.ts';

const VALID_BUDGETS = new Set(['Nothing', 'Under $50', '$50 to $500', 'More than $500']);
const VALID_MEMORY_CATEGORIES = new Set([
  'About the business',
  'Products and services',
  'Customers',
  'Claims we can make',
  'Claims to avoid',
  'Tone and style',
  'Competitors',
  'Important pages',
]);

const MAX_MEMORY_FACTS = 30;
const MAX_TOWNS = 10;
const SYNC_WAIT_MS = 60_000;
const JOB_TTL_MS = 60 * 60 * 1000;
const MAX_JOBS = 200;

export interface V1ApiDependencies {
  getTodayString: () => string;
  getCachedResult: (key: string) => any | null;
  setCachedResult: (key: string, data: any) => void;
  isGeminiRateLimitError: (err: unknown) => boolean;
  scanBusinessProfile: (params: {
    businessName: string;
    websiteUrl: string;
    country: string;
  }) => Promise<{
    ok: boolean;
    parsed: Record<string, any> | null;
    groundedSources: Array<{ url: string; title?: string }>;
    rateLimited?: boolean;
  }>;
  runAgent: (options: {
    agentId: 'orchestrator' | 'search_process' | 'content_rectify';
    model: typeof DEFAULT_MODEL;
    runtimeInput: Record<string, unknown>;
    toolMode: 'live';
  }) => Promise<{
    valid: boolean;
    parsed: unknown;
    rawText: string;
    groundedSources: Array<{ url: string; title?: string }>;
    rateLimited?: boolean;
    error?: string;
  }>;
  analyzeVisibilityMentions: (input: Record<string, unknown>, findings: any[]) => any;
  buildVisibilityPrompt: (
    input: Record<string, unknown>,
    findings: any[],
    mentionReport: any,
    businessMemory: Array<Record<string, unknown>>
  ) => { systemInstruction: string; userMessage: string };
  sanitizeVisibilityAreas: (rawText: string, mentionReport?: any) => any[];
  sanitizeWebsiteInputUrl: (raw: string) => URL | null;
  sanitizePublicHttpUrl: (raw: unknown) => string | null;
  normalizeWebsiteDomain: (value: unknown) => string;
}

interface V1ErrorBody {
  error: {
    code: string;
    message: string;
  };
}

interface BusinessProfileV1 {
  schemaVersion: 1;
  business: {
    name: string;
    website: string;
    country: string;
    whatSells: string;
    customers: string;
    channels: string;
    budget: string;
  };
  memory: Array<{
    text: string;
    category: string;
    sourceUrl?: string;
    source: 'owner';
    status: 'confirmed';
  }>;
  towns: string[];
}

interface V1JobRecord {
  id: string;
  keyHash: string;
  status: 'running' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
  expiresAt: number;
  result?: Record<string, unknown>;
  error?: V1ErrorBody['error'];
}

class V1ApiError extends Error {
  status: number;
  code: string;
  refundUsage: boolean;

  constructor(status: number, code: string, message: string, refundUsage = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.refundUsage = refundUsage;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function sendError(res: Response, status: number, code: string, message: string): void {
  const body: V1ErrorBody = { error: { code, message } };
  res.status(status).json(body);
}

function getDailyLimit(): number {
  const raw = process.env.RECTIFY_API_DAILY_LIMIT?.trim();
  if (!raw) return 50;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 50;
  return Math.min(parsed, 10_000);
}

function getAllowedOrigins(): Set<string> {
  const raw = process.env.RECTIFY_API_ALLOWED_ORIGINS?.trim();
  if (!raw) return new Set();
  const out = new Set<string>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '*') continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return out;
}

function parseBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const parts = authHeader.split(' ');
  if (parts.length !== 2) return null;
  if (parts[0].toLowerCase() !== 'bearer') return null;
  const token = parts[1].trim();
  return token.length > 0 ? token : null;
}

function validateStringField(
  value: unknown,
  fieldName: string,
  maxLen: number,
  required = false
): string {
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new V1ApiError(400, 'invalid_input', `${fieldName} is required.`);
    }
    return '';
  }
  if (typeof value !== 'string') {
    throw new V1ApiError(400, 'invalid_input', `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new V1ApiError(400, 'invalid_input', `${fieldName} is required.`);
  }
  if (trimmed.length > maxLen) {
    throw new V1ApiError(400, 'invalid_input', `${fieldName} must be ${maxLen} characters or fewer.`);
  }
  return trimmed;
}

function validateBusinessProfileV1(
  raw: unknown,
  deps: V1ApiDependencies
): BusinessProfileV1 {
  if (!isPlainObject(raw)) {
    throw new V1ApiError(400, 'invalid_profile', 'profile must be a JSON object.');
  }
  if (raw.schemaVersion !== 1) {
    throw new V1ApiError(400, 'invalid_schema_version', 'profile.schemaVersion must be 1.');
  }
  if (!isPlainObject(raw.business)) {
    throw new V1ApiError(400, 'invalid_profile', 'profile.business must be a JSON object.');
  }

  const name = validateStringField(raw.business.name, 'profile.business.name', 120, true);
  const rawWebsite = validateStringField(raw.business.website, 'profile.business.website', 300, false);
  let website = '';
  if (rawWebsite) {
    const parsedUrl = deps.sanitizeWebsiteInputUrl(rawWebsite);
    if (!parsedUrl) {
      throw new V1ApiError(400, 'invalid_website', 'profile.business.website must be a valid public http/https website.');
    }
    website = parsedUrl.toString();
  }
  const country = validateStringField(raw.business.country, 'profile.business.country', 100, false);
  const whatSells = validateStringField(raw.business.whatSells, 'profile.business.whatSells', 500, false);
  const customers = validateStringField(raw.business.customers, 'profile.business.customers', 500, false);

  let channels = '';
  if (Array.isArray(raw.business.channels)) {
    if (raw.business.channels.length > 10) {
      throw new V1ApiError(400, 'invalid_profile', 'profile.business.channels can have at most 10 items.');
    }
    const cleanChannels: string[] = [];
    for (const ch of raw.business.channels) {
      cleanChannels.push(validateStringField(ch, 'profile.business.channels[]', 80, false));
    }
    channels = cleanChannels.filter(Boolean).join(', ');
  } else {
    channels = validateStringField(raw.business.channels, 'profile.business.channels', 500, false);
  }

  const rawBudget = validateStringField(raw.business.budget, 'profile.business.budget', 40, false);
  const budget = rawBudget && VALID_BUDGETS.has(rawBudget) ? rawBudget : 'Nothing';

  const memory: BusinessProfileV1['memory'] = [];
  if (raw.memory !== undefined) {
    if (!Array.isArray(raw.memory)) {
      throw new V1ApiError(400, 'invalid_memory', 'profile.memory must be an array.');
    }
    if (raw.memory.length > MAX_MEMORY_FACTS) {
      throw new V1ApiError(400, 'invalid_memory', `profile.memory can have at most ${MAX_MEMORY_FACTS} facts.`);
    }
    for (const item of raw.memory) {
      if (!isPlainObject(item)) {
        throw new V1ApiError(400, 'invalid_memory', 'Each memory fact must be a JSON object.');
      }
      const text = validateStringField(item.text, 'profile.memory[].text', 300, true);
      const rawCat = validateStringField(item.category, 'profile.memory[].category', 60, true);
      if (!VALID_MEMORY_CATEGORIES.has(rawCat)) {
        throw new V1ApiError(400, 'invalid_memory', 'Each memory fact must use a valid category.');
      }
      let sourceUrl: string | undefined;
      if (item.sourceUrl !== undefined && item.sourceUrl !== null && item.sourceUrl !== '') {
        const rawUrl = validateStringField(item.sourceUrl, 'profile.memory[].sourceUrl', 500, false);
        const safe = deps.sanitizePublicHttpUrl(rawUrl);
        if (!safe) {
          throw new V1ApiError(400, 'invalid_memory', 'profile.memory[].sourceUrl must be a public http/https URL.');
        }
        sourceUrl = safe;
      }
      memory.push({
        text,
        category: rawCat,
        ...(sourceUrl ? { sourceUrl } : {}),
        source: 'owner',
        status: 'confirmed',
      });
    }
  }

  const towns: string[] = [];
  if (raw.towns !== undefined) {
    if (!Array.isArray(raw.towns)) {
      throw new V1ApiError(400, 'invalid_towns', 'profile.towns must be an array of town names.');
    }
    if (raw.towns.length > MAX_TOWNS) {
      throw new V1ApiError(400, 'invalid_towns', `profile.towns can have at most ${MAX_TOWNS} towns.`);
    }
    for (const town of raw.towns) {
      const clean = validateStringField(town, 'profile.towns[]', 120, true);
      towns.push(clean);
    }
  }

  return {
    schemaVersion: 1,
    business: {
      name,
      website,
      country,
      whatSells,
      customers,
      channels,
      budget,
    },
    memory,
    towns,
  };
}

function parseTownInput(rawTown: string): { town: string; province: string } {
  const commaIdx = rawTown.indexOf(',');
  if (commaIdx === -1) {
    return { town: rawTown.trim(), province: '' };
  }
  return {
    town: rawTown.slice(0, commaIdx).trim(),
    province: rawTown.slice(commaIdx + 1).trim(),
  };
}

export function registerV1ApiRoutes(app: Express, deps: V1ApiDependencies): void {
  const keyUsageStore = new Map<string, { date: string; count: number }>();
  const jobStore = new Map<string, V1JobRecord>();

  const cleanupExpiredJobs = () => {
    const now = Date.now();
    for (const [id, job] of jobStore.entries()) {
      if (job.expiresAt <= now) {
        jobStore.delete(id);
      }
    }
  };

  const cleanupTimer = setInterval(cleanupExpiredJobs, 10 * 60 * 1000);
  cleanupTimer.unref?.();

  function getKeyUsage(keyHash: string): { used: number; limit: number; left: number } {
    const limit = getDailyLimit();
    const today = deps.getTodayString();
    const entry = keyUsageStore.get(keyHash);
    if (!entry || entry.date !== today) {
      return { used: 0, limit, left: limit };
    }
    const used = Math.min(entry.count, limit);
    return { used, limit, left: Math.max(0, limit - used) };
  }

  function consumeKeyUsage(keyHash: string): { allowed: boolean; left: number; limit: number } {
    const limit = getDailyLimit();
    const today = deps.getTodayString();
    let entry = keyUsageStore.get(keyHash);
    if (!entry || entry.date !== today) {
      entry = { date: today, count: 0 };
      keyUsageStore.set(keyHash, entry);
    }
    if (entry.count >= limit) {
      return { allowed: false, left: 0, limit };
    }
    entry.count += 1;
    return { allowed: true, left: Math.max(0, limit - entry.count), limit };
  }

  function refundKeyUsage(keyHash: string): void {
    const today = deps.getTodayString();
    const entry = keyUsageStore.get(keyHash);
    if (!entry || entry.date !== today) return;
    if (entry.count > 0) {
      entry.count -= 1;
    }
  }

  function enforceCorsAndAuth(req: Request, res: Response, next: NextFunction): void {
    const allowedOrigins = getAllowedOrigins();
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';

    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'X-Rectify-Runs-Left');
    }

    if (req.method === 'OPTIONS') {
      if (origin && allowedOrigins.has(origin)) {
        res.status(204).end();
        return;
      }
      sendError(res, 403, 'cors_forbidden', 'Origin is not allowed.');
      return;
    }

    const configuredKey = process.env.RECTIFY_API_KEY?.trim() || '';
    if (!configuredKey) {
      sendError(res, 503, 'api_disabled', 'The API is not configured.');
      return;
    }

    const token = parseBearerToken(req.headers.authorization);
    if (!token) {
      sendError(res, 401, 'unauthorized', 'Missing or invalid Bearer authorization header.');
      return;
    }

    const expectedDigest = sha256Buffer(configuredKey);
    const providedDigest = sha256Buffer(token);
    if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
      sendError(res, 401, 'unauthorized', 'Invalid API key.');
      return;
    }

    const keyHash = sha256Hex(configuredKey);
    res.locals.v1KeyHash = keyHash;
    res.setHeader('X-Rectify-Runs-Left', String(getKeyUsage(keyHash).left));
    next();
  }

  async function runWithAsyncJobFallback(
    req: Request,
    res: Response,
    keyHash: string,
    work: () => Promise<Record<string, unknown>>,
    options?: { consumesUsage?: boolean; cacheKey?: string }
  ): Promise<void> {
    if (options?.cacheKey) {
      const cached = deps.getCachedResult(options.cacheKey);
      if (cached) {
        res.setHeader('X-Rectify-Runs-Left', String(getKeyUsage(keyHash).left));
        res.json({ ...cached, cached: true });
        return;
      }
    }

    let consumed = false;
    if (options?.consumesUsage !== false) {
      const usage = consumeKeyUsage(keyHash);
      res.setHeader('X-Rectify-Runs-Left', String(usage.left));
      if (!usage.allowed) {
        sendError(res, 429, 'rate_limit_exceeded', 'Daily API limit reached for this key. Try again tomorrow.');
        return;
      }
      consumed = true;
    }

    cleanupExpiredJobs();
    if (jobStore.size >= MAX_JOBS) {
      const oldestKey = jobStore.keys().next().value;
      if (oldestKey) jobStore.delete(oldestKey);
    }

    const jobId = `job_${crypto.randomBytes(12).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const jobRecord: V1JobRecord = {
      id: jobId,
      keyHash,
      status: 'running',
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: Date.now() + JOB_TTL_MS,
    };

    let responseSent = false;
    const workPromise = (async () => {
      try {
        const result = await work();
        if (options?.cacheKey) {
          deps.setCachedResult(options.cacheKey, result);
        }
        jobRecord.status = 'completed';
        jobRecord.result = result;
        jobRecord.updatedAt = new Date().toISOString();
        jobRecord.expiresAt = Date.now() + JOB_TTL_MS;
        return { ok: true as const, result };
      } catch (err) {
        if (err instanceof V1ApiError) {
          if (consumed && err.refundUsage) {
            refundKeyUsage(keyHash);
          }
          jobRecord.status = 'failed';
          jobRecord.error = { code: err.code, message: err.message };
          jobRecord.updatedAt = new Date().toISOString();
          jobRecord.expiresAt = Date.now() + JOB_TTL_MS;
          return { ok: false as const, status: err.status, code: err.code, message: err.message };
        }
        if (deps.isGeminiRateLimitError(err)) {
          if (consumed) refundKeyUsage(keyHash);
          jobRecord.status = 'failed';
          jobRecord.error = {
            code: 'ai_busy',
            message: 'The AI is busy right now. Please try again in a minute.',
          };
          jobRecord.updatedAt = new Date().toISOString();
          jobRecord.expiresAt = Date.now() + JOB_TTL_MS;
          return {
            ok: false as const,
            status: 429,
            code: 'ai_busy',
            message: 'The AI is busy right now. Please try again in a minute.',
          };
        }
        jobRecord.status = 'failed';
        jobRecord.error = {
          code: 'internal_error',
          message: 'The request could not be completed. Please try again.',
        };
        jobRecord.updatedAt = new Date().toISOString();
        jobRecord.expiresAt = Date.now() + JOB_TTL_MS;
        return {
          ok: false as const,
          status: 500,
          code: 'internal_error',
          message: 'The request could not be completed. Please try again.',
        };
      }
    })();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), SYNC_WAIT_MS);
    });

    const outcome = await Promise.race([workPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);

    if (outcome === 'timeout') {
      jobStore.set(jobId, jobRecord);
      responseSent = true;
      res.setHeader('X-Rectify-Runs-Left', String(getKeyUsage(keyHash).left));
      res.status(202).json({
        id: jobId,
        status: 'running',
        pollUrl: `/api/v1/jobs/${jobId}`,
      });
      // Keep error handled silently in background
      void workPromise.then(() => {
        jobStore.set(jobId, jobRecord);
      });
      return;
    }

    if (responseSent || res.headersSent || req.destroyed) {
      jobStore.set(jobId, jobRecord);
      return;
    }

    res.setHeader('X-Rectify-Runs-Left', String(getKeyUsage(keyHash).left));
    if (outcome.ok) {
      res.status(200).json(outcome.result);
    } else {
      sendError(res, outcome.status, outcome.code, outcome.message);
    }
  }

  app.use('/api/v1', enforceCorsAndAuth);

  // GET /api/v1/health
  app.get('/api/v1/health', (_req, res) => {
    const keyHash = String(res.locals.v1KeyHash || '');
    const usage = getKeyUsage(keyHash);
    res.setHeader('X-Rectify-Runs-Left', String(usage.left));
    res.json({
      ok: true,
      apiVersion: 'v1',
      dailyLimit: usage.limit,
      runsLeftToday: usage.left,
      stateless: true,
      manualApprovalRequired: true,
    });
  });

  // GET /api/v1/jobs/:id
  app.get('/api/v1/jobs/:id', (req, res) => {
    cleanupExpiredJobs();
    const keyHash = String(res.locals.v1KeyHash || '');
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!/^job_[a-f0-9]{24}$/.test(id)) {
      sendError(res, 400, 'invalid_job_id', 'Invalid job id format.');
      return;
    }
    const job = jobStore.get(id);
    if (!job || job.keyHash !== keyHash) {
      sendError(res, 404, 'job_not_found', 'Job not found or expired.');
      return;
    }
    res.setHeader('X-Rectify-Runs-Left', String(getKeyUsage(keyHash).left));
    res.json({
      id: job.id,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      ...(job.status === 'completed' ? { result: job.result } : {}),
      ...(job.status === 'failed' ? { error: job.error } : {}),
    });
  });

  // POST /api/v1/profile-scan
  app.post('/api/v1/profile-scan', async (req, res) => {
    const keyHash = String(res.locals.v1KeyHash || '');
    if (!isPlainObject(req.body)) {
      sendError(res, 400, 'invalid_body', 'Request body must be a JSON object.');
      return;
    }

    let businessName = '';
    let websiteUrl: URL | null = null;
    let country = '';
    try {
      businessName = validateStringField(req.body.businessName ?? req.body.name, 'businessName', 120, true);
      const rawWebsite = validateStringField(req.body.website, 'website', 300, true);
      websiteUrl = deps.sanitizeWebsiteInputUrl(rawWebsite);
      if (!websiteUrl) {
        throw new V1ApiError(400, 'invalid_website', 'website must be a valid public http/https website.');
      }
      country = validateStringField(req.body.country, 'country', 100, true);
    } catch (err) {
      if (err instanceof V1ApiError) {
        sendError(res, err.status, err.code, err.message);
        return;
      }
      sendError(res, 400, 'invalid_input', 'Invalid request input.');
      return;
    }

    const normalizedPath = websiteUrl.pathname.replace(/\/+$/, '').toLowerCase();
    const cacheKey = `profile_scan:${businessName.toLowerCase()}:${websiteUrl.origin.toLowerCase()}${normalizedPath}:${country.toLowerCase()}`;

    await runWithAsyncJobFallback(
      req,
      res,
      keyHash,
      async () => {
        const scanRes = await deps.scanBusinessProfile({
          businessName,
          websiteUrl: websiteUrl!.toString(),
          country,
        });

        if (!scanRes.ok || !scanRes.parsed) {
          if (scanRes.rateLimited) {
            throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
          }
          throw new V1ApiError(
            422,
            'website_unreadable',
            'We could not read the website. It may block automated reading.'
          );
        }

        const raw = scanRes.parsed;
        const ownDomain = deps.normalizeWebsiteDomain(websiteUrl!.hostname);
        const whatSells = typeof raw.whatSells === 'string' ? raw.whatSells.trim().slice(0, 300) : '';
        const customers = typeof raw.customers === 'string' ? raw.customers.trim().slice(0, 300) : '';

        const topQuestions: string[] = [];
        const seenQ = new Set<string>();
        if (Array.isArray(raw.topQuestions)) {
          for (const item of raw.topQuestions) {
            if (typeof item !== 'string') continue;
            const clean = item.trim().slice(0, 180);
            if (!clean || seenQ.has(clean.toLowerCase())) continue;
            seenQ.add(clean.toLowerCase());
            topQuestions.push(clean);
            if (topQuestions.length >= 5) break;
          }
        }

        const channels: string[] = [];
        const seenC = new Set<string>();
        if (Array.isArray(raw.channels)) {
          for (const item of raw.channels) {
            if (typeof item !== 'string') continue;
            const clean = item.trim().slice(0, 80);
            if (!clean || seenC.has(clean.toLowerCase())) continue;
            seenC.add(clean.toLowerCase());
            channels.push(clean);
            if (channels.length >= 10) break;
          }
        }

        const competitors: string[] = [];
        const seenComp = new Set<string>();
        if (Array.isArray(raw.competitors)) {
          for (const item of raw.competitors) {
            if (competitors.length >= 5) break;
            const domain = deps.normalizeWebsiteDomain(item);
            if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) continue;
            if (ownDomain && (domain === ownDomain || domain.endsWith(`.${ownDomain}`))) continue;
            if (seenComp.has(domain)) continue;
            seenComp.add(domain);
            competitors.push(domain);
          }
        }

        const groundedSources: Array<{ url: string; title?: string }> = [];
        const seenSources = new Set<string>();
        for (const s of scanRes.groundedSources) {
          const safeUrl = deps.sanitizePublicHttpUrl(s?.url);
          if (!safeUrl || seenSources.has(safeUrl)) continue;
          seenSources.add(safeUrl);
          groundedSources.push({
            url: safeUrl,
            ...(typeof s.title === 'string' && s.title.trim() ? { title: s.title.trim().slice(0, 200) } : {}),
          });
          if (groundedSources.length >= 20) break;
        }

        const keyFacts: Array<{ text: string; category: string; sourceUrl: string; quote: string }> = [];
        const seenFacts = new Set<string>();
        if (Array.isArray(raw.keyFacts)) {
          for (const item of raw.keyFacts) {
            if (!isPlainObject(item)) continue;
            const text = typeof item.text === 'string' ? item.text.trim().slice(0, 300) : '';
            const safeUrl = deps.sanitizePublicHttpUrl(item.sourceUrl);
            if (!text || !safeUrl || seenFacts.has(text.toLowerCase())) continue;
            const category =
              typeof item.category === 'string' && VALID_MEMORY_CATEGORIES.has(item.category)
                ? item.category
                : 'About the business';
            const quote = typeof item.quote === 'string' ? item.quote.trim().slice(0, 240) : '';
            seenFacts.add(text.toLowerCase());
            keyFacts.push({ text, category, sourceUrl: safeUrl, quote });
            if (keyFacts.length >= 12) break;
          }
        }

        if (!whatSells && !customers && channels.length === 0 && keyFacts.length === 0 && groundedSources.length === 0) {
          throw new V1ApiError(
            422,
            'website_unreadable',
            'We could not read the website. It may block automated reading.'
          );
        }

        return {
          status: 'draft',
          requiresApproval: true,
          whatSells,
          customers,
          topQuestions,
          channels,
          competitors,
          keyFacts,
          groundedSources,
        };
      },
      { cacheKey }
    );
  });

  // POST /api/v1/visibility-checks
  app.post('/api/v1/visibility-checks', async (req, res) => {
    const keyHash = String(res.locals.v1KeyHash || '');
    if (!isPlainObject(req.body)) {
      sendError(res, 400, 'invalid_body', 'Request body must be a JSON object.');
      return;
    }

    let profile: BusinessProfileV1;
    let questions: string[] = [];
    try {
      profile = validateBusinessProfileV1(req.body.profile, deps);
      if (!Array.isArray(req.body.questions) || req.body.questions.length === 0) {
        throw new V1ApiError(400, 'invalid_questions', 'questions must be a non-empty array of strings.');
      }
      if (req.body.questions.length > 5) {
        throw new V1ApiError(400, 'invalid_questions', 'questions can have at most 5 items.');
      }
      questions = req.body.questions.map((q) => validateStringField(q, 'questions[]', 240, true));
    } catch (err) {
      if (err instanceof V1ApiError) {
        sendError(res, err.status, err.code, err.message);
        return;
      }
      sendError(res, 400, 'invalid_input', 'Invalid request input.');
      return;
    }

    const cacheKey = `v1_visibility:${sha256Hex(JSON.stringify({ profile, questions }))}`;

    await runWithAsyncJobFallback(
      req,
      res,
      keyHash,
      async () => {
        const handoffId = `ho_${crypto.randomBytes(6).toString('hex')}`;
        const queryTask = `Test whether "${profile.business.name}"${profile.business.website ? ` (${profile.business.website})` : ''} appears when customers ask these real questions${profile.business.country ? ` in ${profile.business.country}` : ''}: ${questions.join(' | ')}. For each customer question, list which businesses or websites are recommended or cited in the findings.`;

        const spResult = await deps.runAgent({
          agentId: 'search_process',
          model: DEFAULT_MODEL,
          toolMode: 'live',
          runtimeInput: {
            handoff: {
              handoff_id: handoffId,
              from_agent: 'orchestrator',
              to_agent: 'search_process',
              task: queryTask,
              context: {
                target_domain: profile.business.website || null,
                queries: questions,
                constraints: [
                  ...(profile.business.country ? [`Country or region: ${profile.business.country}`] : []),
                  'For each customer question, include which businesses or websites are recommended or cited, and note exact URLs and verbatim quotes.',
                ],
              },
              expected_output: 'search_report',
              requires_approval: false,
            },
          },
        });

        if (spResult.rateLimited) {
          throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
        }

        const searchReport = spResult.valid && isPlainObject(spResult.parsed) ? (spResult.parsed as unknown as SearchProcessOutput) : null;
        const rawFindings = Array.isArray(searchReport?.findings) ? searchReport!.findings : [];
        const groundedSources = Array.isArray(spResult.groundedSources) ? spResult.groundedSources : [];
        const backupFindings = groundedSources
          .filter((s) => typeof s?.url === 'string' && s.url.trim())
          .map((s) => ({
            url: s.url.trim(),
            source_url: s.url.trim(),
            title: typeof s.title === 'string' ? s.title : '',
            claim: typeof s.title === 'string' ? s.title : '',
            quote: '',
          }));
        const combinedFindings = [...rawFindings, ...backupFindings];

        const evalInput: Record<string, unknown> = {
          businessName: profile.business.name,
          website: profile.business.website,
          country: profile.business.country,
          whatSells: profile.business.whatSells,
          customers: profile.business.customers,
          topQuestions: questions.join('\n'),
          channels: profile.business.channels,
          budget: profile.business.budget,
        };

        const mentionReport = deps.analyzeVisibilityMentions(evalInput, combinedFindings);

        if (combinedFindings.length === 0) {
          return {
            status: 'not_enough_data',
            requiresApproval: true,
            areas: [],
            questionTable: mentionReport.questionResults,
            mentionReport,
            sourcesCount: 0,
            findingsCount: 0,
          };
        }

        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (!apiKey) {
          throw new V1ApiError(503, 'ai_unavailable', 'AI service is not configured.', true);
        }

        const ai = new GoogleGenAI({ apiKey });
        const { systemInstruction, userMessage } = deps.buildVisibilityPrompt(
          evalInput,
          combinedFindings,
          mentionReport,
          profile.memory
        );

        const response = await ai.models.generateContent({
          model: DEFAULT_MODEL,
          contents: `${systemInstruction}\n\n${userMessage}`,
          config: { responseMimeType: 'application/json' },
        });

        const areas = deps.sanitizeVisibilityAreas(response.text || '{}', mentionReport);

        return {
          status: 'draft',
          requiresApproval: true,
          areas,
          questionTable: mentionReport.questionResults,
          mentionReport,
          sourcesCount: groundedSources.length,
          findingsCount: rawFindings.length,
        };
      },
      { cacheKey }
    );
  });

  // POST /api/v1/content-requests
  app.post('/api/v1/content-requests', async (req, res) => {
    const keyHash = String(res.locals.v1KeyHash || '');
    if (!isPlainObject(req.body)) {
      sendError(res, 400, 'invalid_body', 'Request body must be a JSON object.');
      return;
    }

    let profile: BusinessProfileV1;
    let goal = '';
    let existingContent = '';
    try {
      profile = validateBusinessProfileV1(req.body.profile, deps);
      goal = validateStringField(req.body.goal, 'goal', 800, true);
      existingContent = validateStringField(req.body.existingContent, 'existingContent', 4000, false);
    } catch (err) {
      if (err instanceof V1ApiError) {
        sendError(res, err.status, err.code, err.message);
        return;
      }
      sendError(res, 400, 'invalid_input', 'Invalid request input.');
      return;
    }

    const cacheKey = `v1_content:${sha256Hex(JSON.stringify({ profile, goal, existingContent }))}`;

    await runWithAsyncJobFallback(
      req,
      res,
      keyHash,
      async () => {
        const userRequest = `Company: ${profile.business.name}. Offering: ${profile.business.whatSells}. Audience: ${profile.business.customers}. Request: ${goal}`;

        const orchResult = await deps.runAgent({
          agentId: 'orchestrator',
          model: DEFAULT_MODEL,
          toolMode: 'live',
          runtimeInput: {
            user_request: userRequest,
            credential_mode: 'server_key',
            prior_result: null,
            target_domain: profile.business.website || null,
            ...(profile.memory.length > 0 ? { business_memory: profile.memory } : {}),
          },
        });

        if (orchResult.rateLimited) {
          throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
        }

        const orch = orchResult.valid && isPlainObject(orchResult.parsed) ? (orchResult.parsed as unknown as OrchestratorOutput) : null;
        if (!orch) {
          throw new V1ApiError(422, 'orchestrator_failed', 'Could not plan this content request.');
        }

        if (orch.decision !== 'dispatch_search_process' || !orch.handoff) {
          return {
            status: 'needs_input',
            requiresApproval: true,
            summary: orch.summary,
            clarifyingQuestions: orch.clarifying_questions ?? [],
            actions: [],
          };
        }

        const spResult = await deps.runAgent({
          agentId: 'search_process',
          model: DEFAULT_MODEL,
          toolMode: 'live',
          runtimeInput: { handoff: orch.handoff },
        });

        if (spResult.rateLimited) {
          throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
        }

        const searchReport = spResult.valid && isPlainObject(spResult.parsed) ? (spResult.parsed as unknown as SearchProcessOutput) : null;
        if (!searchReport || !Array.isArray(searchReport.findings) || searchReport.findings.length === 0) {
          return {
            status: 'not_enough_data',
            requiresApproval: true,
            summary: searchReport?.summary || 'No verified search findings were returned.',
            actions: [],
          };
        }

        const crResult = await deps.runAgent({
          agentId: 'content_rectify',
          model: DEFAULT_MODEL,
          toolMode: 'live',
          runtimeInput: {
            handoff: orch.handoff,
            search_report: searchReport,
            existing_content: existingContent || null,
            ...(profile.memory.length > 0 ? { business_memory: profile.memory } : {}),
          },
        });

        if (crResult.rateLimited) {
          throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
        }

        const plan = crResult.valid && isPlainObject(crResult.parsed) ? (crResult.parsed as unknown as ContentRectifyOutput) : null;
        if (!plan) {
          throw new V1ApiError(422, 'content_failed', 'Could not generate draft actions.');
        }

        const enforcedActions = plan.actions.map((act) => ({
          ...act,
          requires_approval: true,
        }));

        return {
          status: 'draft',
          requiresApproval: true,
          summary: plan.summary,
          actions: enforcedActions,
          sources: searchReport.findings.map((f) => ({
            claim: f.claim,
            sourceUrl: f.source_url,
            quote: f.quote,
          })),
        };
      },
      { cacheKey }
    );
  });

  // POST /api/v1/local-pages
  app.post('/api/v1/local-pages', async (req, res) => {
    const keyHash = String(res.locals.v1KeyHash || '');
    if (!isPlainObject(req.body)) {
      sendError(res, 400, 'invalid_body', 'Request body must be a JSON object.');
      return;
    }

    let profile: BusinessProfileV1;
    let service = '';
    let towns: Array<{
      town: string;
      province: string;
      areasServed: string;
      travelTime: string;
      jobExample: string;
      reviewQuote: string;
      reviewSource: string;
    }> = [];

    try {
      profile = validateBusinessProfileV1(req.body.profile, deps);
      service = validateStringField(req.body.service, 'service', 120, true);

      const rawTowns = req.body.towns !== undefined ? req.body.towns : profile.towns;
      if (!Array.isArray(rawTowns) || rawTowns.length === 0) {
        throw new V1ApiError(400, 'invalid_towns', 'towns must be a non-empty array (max 10).');
      }
      if (rawTowns.length > MAX_TOWNS) {
        throw new V1ApiError(400, 'invalid_towns', `At most ${MAX_TOWNS} towns are allowed per request.`);
      }

      const detailsByTown = isPlainObject(req.body.localDetails) ? req.body.localDetails : {};

      towns = rawTowns.map((entry) => {
        if (typeof entry === 'string') {
          const clean = validateStringField(entry, 'towns[]', 120, true);
          const parsed = parseTownInput(clean);
          const d = isPlainObject(detailsByTown[clean])
            ? (detailsByTown[clean] as Record<string, unknown>)
            : isPlainObject(detailsByTown[parsed.town])
              ? (detailsByTown[parsed.town] as Record<string, unknown>)
              : {};
          return {
            town: parsed.town,
            province: parsed.province,
            areasServed: validateStringField(d.areasServed, 'localDetails.areasServed', 400, false),
            travelTime: validateStringField(d.travelTime, 'localDetails.travelTime', 160, false),
            jobExample: validateStringField(d.jobExample, 'localDetails.jobExample', 600, false),
            reviewQuote: validateStringField(d.reviewQuote, 'localDetails.reviewQuote', 500, false),
            reviewSource: validateStringField(d.reviewSource, 'localDetails.reviewSource', 200, false),
          };
        }
        if (!isPlainObject(entry)) {
          throw new V1ApiError(400, 'invalid_towns', 'Each town must be a string or object.');
        }
        return {
          town: validateStringField(entry.town, 'towns[].town', 120, true),
          province: validateStringField(entry.province, 'towns[].province', 120, false),
          areasServed: validateStringField(entry.areasServed, 'towns[].areasServed', 400, false),
          travelTime: validateStringField(entry.travelTime, 'towns[].travelTime', 160, false),
          jobExample: validateStringField(entry.jobExample, 'towns[].jobExample', 600, false),
          reviewQuote: validateStringField(entry.reviewQuote, 'towns[].reviewQuote', 500, false),
          reviewSource: validateStringField(entry.reviewSource, 'towns[].reviewSource', 200, false),
        };
      });
    } catch (err) {
      if (err instanceof V1ApiError) {
        sendError(res, err.status, err.code, err.message);
        return;
      }
      sendError(res, 400, 'invalid_input', 'Invalid request input.');
      return;
    }

    const cacheKey = `v1_local_pages:${sha256Hex(JSON.stringify({ profile, service, towns }))}`;

    await runWithAsyncJobFallback(
      req,
      res,
      keyHash,
      async () => {
        const batches = chunkTowns(towns, 5);
        const mergedFindings: SearchProcessOutput['findings'] = [];
        const summaries: string[] = [];
        const handoffId = `ho_${crypto.randomBytes(6).toString('hex')}`;

        for (const batch of batches) {
          const queries = batch.map((t) => `${service} ${t.town} ${t.province}`.trim());
          const spResult = await deps.runAgent({
            agentId: 'search_process',
            model: DEFAULT_MODEL,
            toolMode: 'live',
            runtimeInput: {
              handoff: {
                handoff_id: handoffId,
                from_agent: 'orchestrator',
                to_agent: 'search_process',
                task: `Find real local facts, relevant neighbourhood/area context, and official local references for ${service} in: ${batch.map((t) => `${t.town}, ${t.province}`).join('; ')}.`,
                context: {
                  target_domain: profile.business.website || null,
                  queries,
                  constraints: [
                    ...(profile.business.country ? [`Country: ${profile.business.country}`] : []),
                    'Return exact source URLs and short verbatim quotes only.',
                  ],
                },
                expected_output: 'search_report',
                requires_approval: false,
              },
            },
          });

          if (spResult.rateLimited) {
            throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
          }

          if (spResult.valid && isPlainObject(spResult.parsed)) {
            const parsed = spResult.parsed as unknown as SearchProcessOutput;
            if (Array.isArray(parsed.findings)) mergedFindings.push(...parsed.findings);
            if (parsed.summary) summaries.push(parsed.summary);
          }
        }

        const searchReport: SearchProcessOutput = {
          status: mergedFindings.length > 0 ? 'ok' : 'partial',
          findings: mergedFindings,
          summary: summaries.join(' ') || `Searched ${towns.length} town(s).`,
          recommended_next: 'dispatch_content_rectify',
        };

        const crResult = await deps.runAgent({
          agentId: 'content_rectify',
          model: DEFAULT_MODEL,
          toolMode: 'live',
          runtimeInput: {
            handoff: {
              handoff_id: handoffId,
              from_agent: 'orchestrator',
              to_agent: 'content_rectify',
              task: `Draft one useful local service page per town for ${profile.business.name} (${service}).`,
              context: {
                target_domain: profile.business.website || null,
                queries: towns.map((t) => `${service} ${t.town} ${t.province}`.trim()),
                constraints: ['Follow LOCAL PAGES RULES strictly.'],
              },
              expected_output: 'rectification_plan',
              requires_approval: true,
            },
            search_report: searchReport,
            existing_content: null,
            ...(profile.memory.length > 0 ? { business_memory: profile.memory } : {}),
            local_pages_request: {
              business_name: profile.business.name,
              website: profile.business.website,
              country: profile.business.country,
              main_service: service,
              towns: towns.map((t) => ({
                town: t.town,
                province: t.province,
                local_details_owner_provided: {
                  areas_or_neighbourhoods_served: t.areasServed || null,
                  travel_time: t.travelTime || null,
                  local_job_example_no_private_details: t.jobExample || null,
                  customer_review_quote: t.reviewQuote || null,
                  customer_review_source: t.reviewSource || null,
                },
              })),
            },
          },
        });

        if (crResult.rateLimited) {
          throw new V1ApiError(429, 'ai_busy', 'The AI is busy right now. Please try again in a minute.', true);
        }

        const plan = crResult.valid && isPlainObject(crResult.parsed) ? (crResult.parsed as unknown as ContentRectifyOutput) : null;
        if (!plan) {
          throw new V1ApiError(422, 'local_pages_failed', 'Could not generate local page drafts.');
        }

        const rawDrafts = plan.actions.map((act, idx) => {
          const matched =
            towns.find((t) => (act.title || act.content || '').toLowerCase().includes(t.town.toLowerCase())) ??
            towns[idx] ??
            towns[0];
          const content = act.content || '';
          const meta: LocalPageMeta = {
            town: matched.town,
            province: matched.province,
            service,
            businessName: profile.business.name,
            website: profile.business.website,
            country: profile.business.country,
            areasServed: matched.areasServed || undefined,
            travelTime: matched.travelTime || undefined,
            jobExample: matched.jobExample || undefined,
            reviewQuote: matched.reviewQuote || undefined,
            reviewSource: matched.reviewSource || undefined,
          };
          return {
            id: `lp_${idx}`,
            town: matched.town,
            province: matched.province,
            title: act.title || `${service} in ${matched.town}`,
            content,
            rationale: act.rationale || '',
            citations: Array.isArray(act.citations) ? act.citations : [],
            needsLocalDetails: content.toLowerCase().includes('needs your local details'),
            requires_approval: true,
            structuredData: buildLocalBusinessJsonLd(meta),
          };
        });

        const similarityMap = findTooSimilarDrafts(
          rawDrafts.map((d) => ({ id: d.id, town: d.town, province: d.province, content: d.content })),
          profile.business.name
        );

        const pages = rawDrafts.map((d) => {
          const matches = similarityMap[d.id] ?? [];
          return {
            town: d.town,
            province: d.province,
            status: d.needsLocalDetails ? 'needs_local_details' : 'draft',
            title: d.title,
            content: d.content,
            rationale: d.rationale,
            citations: d.citations,
            requires_approval: true,
            tooSimilar: matches.length > 0,
            similarTo: matches.map((m) => ({
              town: m.otherTown,
              similarity: Number(m.score.toFixed(2)),
            })),
            structuredData: d.structuredData,
          };
        });

        return {
          status: 'draft',
          requiresApproval: true,
          pages,
        };
      },
      { cacheKey }
    );
  });

  // Reject unknown /api/v1 routes in v1 error format
  app.use('/api/v1', (_req, res) => {
    sendError(res, 404, 'not_found', 'API route not found.');
  });
}
