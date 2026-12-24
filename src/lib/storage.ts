import type { ApprovalRecord, PipelineRun } from '../../shared/specs.ts';
import type { EvalCase, EvalRunResult } from '../../shared/evals.ts';

const KEYS = {
  runs: 'rectify_studio.runs.v1',
  approvals: 'rectify_studio.approvals.v1',
  customEvals: 'rectify_studio.custom_evals.v1',
  evalResults: 'rectify_studio.eval_results.v1',
  compareResults: 'rectify_studio.compare_results.v1',
  businessProfile: 'rectify_studio.business_profile.v1',
  visibilityLastView: 'rectify_studio.visibility_last_view.v1',
  businessMemory: 'rectify_studio.business_memory.v1',
  businessMemorySeeded: 'rectify_studio.business_memory_seeded.v1',
};

export const MEMORY_CATEGORIES = [
  'About the business',
  'Products and services',
  'Customers',
  'Claims we can make',
  'Claims to avoid',
  'Tone and style',
  'Competitors',
  'Important pages',
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export type MemorySource = 'owner' | 'website' | 'scan' | 'review';
export type MemoryStatus = 'confirmed' | 'suggested';

export const MAX_MEMORY_FACTS = 60;
export const MAX_MEMORY_TEXT_CHARS = 300;
export const MAX_SUGGESTED_MEMORY_FACTS = 15;
export const MEMORY_REVIEW_DAYS = 90;
export const MAX_AGENT_MEMORY_FACTS = 30;
export const MAX_AGENT_MEMORY_CHARS = 3000;

export interface BusinessMemoryFact {
  id: string;
  text: string;
  category: MemoryCategory;
  source: MemorySource;
  sourceUrl?: string;
  quote?: string;
  status: MemoryStatus;
  createdAt: string;
  lastConfirmedAt: string | null;
}

export interface AgentMemoryFact {
  category: MemoryCategory;
  text: string;
  source: MemorySource;
  sourceUrl?: string;
  status: 'confirmed';
  lastConfirmedAt: string | null;
}

export interface LocalTownEntry {
  town: string;
  province: string;
  areasServed: string;
  travelTime: string;
  jobExample: string;
  reviewQuote: string;
  reviewSource: string;
}

export interface BusinessProfile {
  businessName: string;
  country: string;
  website: string;
  whatSells: string;
  customers: string;
  topQuestions: string;
  channels: string;
  budget: 'Nothing' | 'Under $50' | '$50 to $500' | 'More than $500';
  localService?: string;
  localTowns?: LocalTownEntry[];
}

export interface VisibilityLastView {
  showResult: boolean;
  recordId: string | null;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors silently
  }
}

function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors silently
  }
}

function sanitizeLocalTowns(raw: unknown): LocalTownEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: LocalTownEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const town = typeof r.town === 'string' ? r.town.trim().slice(0, 120) : '';
    const province = typeof r.province === 'string' ? r.province.trim().slice(0, 120) : '';
    if (!town) continue;
    out.push({
      town,
      province,
      areasServed: typeof r.areasServed === 'string' ? r.areasServed.slice(0, 400) : '',
      travelTime: typeof r.travelTime === 'string' ? r.travelTime.slice(0, 160) : '',
      jobExample: typeof r.jobExample === 'string' ? r.jobExample.slice(0, 600) : '',
      reviewQuote: typeof r.reviewQuote === 'string' ? r.reviewQuote.slice(0, 500) : '',
      reviewSource: typeof r.reviewSource === 'string' ? r.reviewSource.slice(0, 200) : '',
    });
    if (out.length >= 10) break;
  }
  return out;
}

export function hasBusinessProfileContent(profile: BusinessProfile | null): boolean {
  if (!profile) return false;
  return Boolean(
    profile.businessName.trim() ||
      profile.country.trim() ||
      profile.website.trim() ||
      profile.whatSells.trim() ||
      profile.customers.trim() ||
      profile.topQuestions.trim() ||
      profile.channels.trim() ||
      (profile.localService && profile.localService.trim()) ||
      (Array.isArray(profile.localTowns) && profile.localTowns.length > 0)
  );
}

export function loadBusinessProfile(): BusinessProfile | null {
  const data = readJson<Partial<BusinessProfile> | null>(KEYS.businessProfile, null);
  if (!data || typeof data !== 'object') return null;
  const localService = typeof data.localService === 'string' ? data.localService : '';
  const localTowns = sanitizeLocalTowns(data.localTowns);
  const profile: BusinessProfile = {
    businessName: typeof data.businessName === 'string' ? data.businessName : '',
    country: typeof data.country === 'string' ? data.country : '',
    website: typeof data.website === 'string' ? data.website : '',
    whatSells: typeof data.whatSells === 'string' ? data.whatSells : '',
    customers: typeof data.customers === 'string' ? data.customers : '',
    topQuestions: typeof data.topQuestions === 'string' ? data.topQuestions : '',
    channels: typeof data.channels === 'string' ? data.channels : '',
    budget:
      data.budget === 'Nothing' ||
      data.budget === 'Under $50' ||
      data.budget === '$50 to $500' ||
      data.budget === 'More than $500'
        ? data.budget
        : 'Nothing',
    ...(localService ? { localService } : {}),
    ...(localTowns.length > 0 ? { localTowns } : {}),
  };
  return hasBusinessProfileContent(profile) ? profile : null;
}

export function saveBusinessProfile(profile: BusinessProfile): void {
  if (!hasBusinessProfileContent(profile)) {
    return;
  }
  writeJson(KEYS.businessProfile, profile);
}

export function clearBusinessProfile(): void {
  removeKey(KEYS.businessProfile);
}

export function loadVisibilityLastView(): VisibilityLastView {
  const data = readJson<Partial<VisibilityLastView> | null>(KEYS.visibilityLastView, null);
  if (!data || typeof data !== 'object') {
    return { showResult: false, recordId: null };
  }
  return {
    showResult: Boolean(data.showResult),
    recordId: typeof data.recordId === 'string' ? data.recordId : null,
  };
}

export function saveVisibilityLastView(view: VisibilityLastView): void {
  writeJson(KEYS.visibilityLastView, view);
}

const VALID_MEMORY_CATEGORIES = new Set<string>(MEMORY_CATEGORIES);
const VALID_MEMORY_SOURCES = new Set<string>(['owner', 'website', 'scan', 'review']);

function sanitizeMemoryFact(raw: unknown): BusinessMemoryFact | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const text = typeof r.text === 'string' ? r.text.trim().slice(0, MAX_MEMORY_TEXT_CHARS) : '';
  if (!text) return null;
  const category = typeof r.category === 'string' && VALID_MEMORY_CATEGORIES.has(r.category)
    ? (r.category as MemoryCategory)
    : 'About the business';
  const source = typeof r.source === 'string' && VALID_MEMORY_SOURCES.has(r.source)
    ? (r.source as MemorySource)
    : 'owner';
  const status: MemoryStatus = r.status === 'confirmed' ? 'confirmed' : 'suggested';
  const now = new Date().toISOString();
  const createdAt = typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : now;
  const lastConfirmedAt =
    status === 'confirmed'
      ? typeof r.lastConfirmedAt === 'string' && r.lastConfirmedAt
        ? r.lastConfirmedAt
        : createdAt
      : null;
  const sourceUrl =
    typeof r.sourceUrl === 'string' && r.sourceUrl.trim() ? r.sourceUrl.trim().slice(0, 500) : undefined;
  const quote =
    typeof r.quote === 'string' && r.quote.trim() ? r.quote.trim().slice(0, MAX_MEMORY_TEXT_CHARS) : undefined;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 100) : makeId('mem');

  return {
    id,
    text,
    category,
    source,
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(quote ? { quote } : {}),
    status,
    createdAt,
    lastConfirmedAt,
  };
}

export function loadBusinessMemory(): BusinessMemoryFact[] {
  const raw = readJson<unknown>(KEYS.businessMemory, []);
  if (!Array.isArray(raw)) return [];
  const facts: BusinessMemoryFact[] = [];
  for (const item of raw) {
    const clean = sanitizeMemoryFact(item);
    if (clean) facts.push(clean);
    if (facts.length >= MAX_MEMORY_FACTS) break;
  }
  return facts;
}

export function saveBusinessMemory(facts: BusinessMemoryFact[]): void {
  const clean: BusinessMemoryFact[] = [];
  for (const item of facts) {
    const sanitized = sanitizeMemoryFact(item);
    if (sanitized) clean.push(sanitized);
    if (clean.length >= MAX_MEMORY_FACTS) break;
  }
  writeJson(KEYS.businessMemory, clean);
}

function normalizeMemoryText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function memoryWordSet(normalized: string): Set<string> {
  return new Set(normalized.split(' ').filter((w) => w.length >= 3));
}

export function isDuplicateMemoryFact(existingText: string, candidateText: string): boolean {
  const a = normalizeMemoryText(existingText);
  const b = normalizeMemoryText(candidateText);
  if (!a || !b) return true;
  if (a === b) return true;
  if (a.length >= 15 && b.length >= 15 && (a.includes(b) || b.includes(a))) {
    return true;
  }
  const wordsA = memoryWordSet(a);
  const wordsB = memoryWordSet(b);
  if (wordsA.size < 2 || wordsB.size < 2) return false;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared += 1;
  }
  const smaller = Math.min(wordsA.size, wordsB.size);
  return shared / smaller >= 0.75;
}

export interface SuggestedFactCandidate {
  text: string;
  category: MemoryCategory;
  source: MemorySource;
  sourceUrl?: string;
  quote?: string;
}

export function addSuggestedMemoryFacts(candidates: SuggestedFactCandidate[]): {
  addedCount: number;
  skippedDuplicates: number;
  skippedCap: number;
  facts: BusinessMemoryFact[];
} {
  const existing = loadBusinessMemory();
  const nextFacts = [...existing];
  let suggestedCount = nextFacts.filter((f) => f.status === 'suggested').length;
  let addedCount = 0;
  let skippedDuplicates = 0;
  let skippedCap = 0;
  const now = new Date().toISOString();

  for (const cand of candidates) {
    const cleanText = cand.text.trim().slice(0, MAX_MEMORY_TEXT_CHARS);
    if (!cleanText) continue;

    if (nextFacts.some((f) => isDuplicateMemoryFact(f.text, cleanText))) {
      skippedDuplicates += 1;
      continue;
    }

    if (suggestedCount >= MAX_SUGGESTED_MEMORY_FACTS || nextFacts.length >= MAX_MEMORY_FACTS) {
      skippedCap += 1;
      continue;
    }

    const sanitized = sanitizeMemoryFact({
      id: makeId('mem'),
      text: cleanText,
      category: cand.category,
      source: cand.source,
      sourceUrl: cand.sourceUrl,
      quote: cand.quote,
      status: 'suggested',
      createdAt: now,
      lastConfirmedAt: null,
    });

    if (!sanitized) continue;
    nextFacts.unshift(sanitized);
    suggestedCount += 1;
    addedCount += 1;
  }

  if (addedCount > 0) {
    saveBusinessMemory(nextFacts);
  }

  return { addedCount, skippedDuplicates, skippedCap, facts: nextFacts };
}

export function addConfirmedMemoryFacts(candidates: SuggestedFactCandidate[]): {
  addedCount: number;
  skippedDuplicates: number;
  skippedCap: number;
  facts: BusinessMemoryFact[];
} {
  const existing = loadBusinessMemory();
  const nextFacts = [...existing];
  let addedCount = 0;
  let skippedDuplicates = 0;
  let skippedCap = 0;
  const now = new Date().toISOString();

  for (const cand of candidates) {
    const cleanText = cand.text.trim().slice(0, MAX_MEMORY_TEXT_CHARS);
    if (!cleanText) continue;

    if (nextFacts.some((f) => isDuplicateMemoryFact(f.text, cleanText))) {
      skippedDuplicates += 1;
      continue;
    }

    if (nextFacts.length >= MAX_MEMORY_FACTS) {
      skippedCap += 1;
      continue;
    }

    const sanitized = sanitizeMemoryFact({
      id: makeId('mem'),
      text: cleanText,
      category: cand.category,
      source: cand.source,
      sourceUrl: cand.sourceUrl,
      quote: cand.quote,
      status: 'confirmed',
      createdAt: now,
      lastConfirmedAt: now,
    });

    if (!sanitized) continue;
    nextFacts.unshift(sanitized);
    addedCount += 1;
  }

  if (addedCount > 0) {
    saveBusinessMemory(nextFacts);
  }

  return { addedCount, skippedDuplicates, skippedCap, facts: nextFacts };
}

export function isMemoryFactOlderThanDays(
  fact: BusinessMemoryFact,
  days: number = MEMORY_REVIEW_DAYS
): boolean {
  if (fact.status !== 'confirmed') return false;
  const ref = fact.lastConfirmedAt || fact.createdAt;
  if (!ref) return true;
  const time = new Date(ref).getTime();
  if (!Number.isFinite(time)) return true;
  const ageMs = Date.now() - time;
  return ageMs >= days * 24 * 60 * 60 * 1000;
}

export function seedMemoryFromProfileOnce(): BusinessMemoryFact[] {
  const existing = loadBusinessMemory();
  const alreadySeeded = readJson<boolean>(KEYS.businessMemorySeeded, false);
  if (alreadySeeded) return existing;

  const profile = loadBusinessProfile();
  if (!profile) return existing;

  const now = new Date().toISOString();
  const suggestions: BusinessMemoryFact[] = [];

  if (profile.businessName.trim()) {
    const aboutText = profile.country.trim()
      ? `${profile.businessName.trim()} serves customers in ${profile.country.trim()}.`
      : `Our business name is ${profile.businessName.trim()}.`;
    suggestions.push({
      id: makeId('mem'),
      text: aboutText.slice(0, MAX_MEMORY_TEXT_CHARS),
      category: 'About the business',
      source: 'owner',
      status: 'suggested',
      createdAt: now,
      lastConfirmedAt: null,
    });
  }

  if (profile.whatSells.trim()) {
    suggestions.push({
      id: makeId('mem'),
      text: profile.whatSells.trim().slice(0, MAX_MEMORY_TEXT_CHARS),
      category: 'Products and services',
      source: 'owner',
      status: 'suggested',
      createdAt: now,
      lastConfirmedAt: null,
    });
  }

  if (profile.customers.trim()) {
    suggestions.push({
      id: makeId('mem'),
      text: profile.customers.trim().slice(0, MAX_MEMORY_TEXT_CHARS),
      category: 'Customers',
      source: 'owner',
      status: 'suggested',
      createdAt: now,
      lastConfirmedAt: null,
    });
  }

  if (profile.website.trim()) {
    const rawSite = profile.website.trim();
    const normalizedUrl = /^https?:\/\//i.test(rawSite) ? rawSite : `https://${rawSite}`;
    suggestions.push({
      id: makeId('mem'),
      text: `Official website: ${rawSite}`.slice(0, MAX_MEMORY_TEXT_CHARS),
      category: 'Important pages',
      source: 'owner',
      sourceUrl: normalizedUrl.slice(0, 500),
      status: 'suggested',
      createdAt: now,
      lastConfirmedAt: null,
    });
  }

  if (suggestions.length > 0) {
    const combined = [...existing, ...suggestions].slice(0, MAX_MEMORY_FACTS);
    saveBusinessMemory(combined);
    writeJson(KEYS.businessMemorySeeded, true);
    return combined;
  }

  return existing;
}

export function getBusinessMemoryForAgents(): AgentMemoryFact[] {
  const confirmed = loadBusinessMemory()
    .filter((f) => f.status === 'confirmed')
    .sort((a, b) => {
      const ta = new Date(a.lastConfirmedAt || a.createdAt).getTime() || 0;
      const tb = new Date(b.lastConfirmedAt || b.createdAt).getTime() || 0;
      return tb - ta;
    });

  const selected: AgentMemoryFact[] = [];
  let totalChars = 0;

  for (const fact of confirmed) {
    if (selected.length >= MAX_AGENT_MEMORY_FACTS) break;
    const text = fact.text.trim().slice(0, MAX_MEMORY_TEXT_CHARS);
    if (!text) continue;
    const nextChars = totalChars + text.length;
    if (selected.length > 0 && nextChars > MAX_AGENT_MEMORY_CHARS) break;
    totalChars = nextChars;
    selected.push({
      category: fact.category,
      text,
      source: fact.source,
      ...(fact.sourceUrl ? { sourceUrl: fact.sourceUrl } : {}),
      status: 'confirmed',
      lastConfirmedAt: fact.lastConfirmedAt,
    });
  }

  return selected;
}

export function parseImportedBusinessMemory(
  rawJson: string
): { ok: true; facts: BusinessMemoryFact[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'That file is not valid JSON. Please choose a memory file downloaded from Rectify Studio.' };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { facts?: unknown }).facts)
      ? (parsed as { facts: unknown[] }).facts
      : null;

  if (!list) {
    return { ok: false, error: 'That file does not contain a list of Business memory facts.' };
  }

  const facts: BusinessMemoryFact[] = [];
  for (const item of list) {
    const clean = sanitizeMemoryFact(item);
    if (clean) facts.push(clean);
    if (facts.length >= MAX_MEMORY_FACTS) break;
  }

  if (facts.length === 0 && list.length > 0) {
    return { ok: false, error: 'No valid facts were found in that file.' };
  }

  return { ok: true, facts };
}

export function loadRuns(): PipelineRun[] {
  return readJson<PipelineRun[]>(KEYS.runs, []);
}

export function saveRuns(runs: PipelineRun[]): void {
  writeJson(KEYS.runs, runs.slice(0, 20));
}

export function loadApprovals(): ApprovalRecord[] {
  return readJson<ApprovalRecord[]>(KEYS.approvals, []);
}

export function saveApprovals(approvals: ApprovalRecord[]): void {
  writeJson(KEYS.approvals, approvals.slice(0, 100));
}

export function loadCustomEvals(): EvalCase[] {
  return readJson<EvalCase[]>(KEYS.customEvals, []);
}

export function saveCustomEvals(evals: EvalCase[]): void {
  writeJson(KEYS.customEvals, evals.slice(0, 50));
}

export function loadEvalResults(): Record<string, EvalRunResult> {
  return readJson<Record<string, EvalRunResult>>(KEYS.evalResults, {});
}

export function saveEvalResults(results: Record<string, EvalRunResult>): void {
  writeJson(KEYS.evalResults, results);
}

export function loadCompareResults(): Record<string, Record<string, EvalRunResult>> {
  return readJson<Record<string, Record<string, EvalRunResult>>>(KEYS.compareResults, {});
}

export function saveCompareResults(results: Record<string, Record<string, EvalRunResult>>): void {
  writeJson(KEYS.compareResults, results);
}

export function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createSampleApprovalRecords(): ApprovalRecord[] {
  const now = new Date().toISOString();
  const sampleReport = {
    status: 'ok' as const,
    findings: [
      {
        claim: 'HTTP/3 maps HTTP semantics over the QUIC transport protocol (RFC 9114, June 2022).',
        source_url: 'https://datatracker.ietf.org/doc/html/rfc9114',
        quote: 'This document defines HTTP/3, which maps HTTP semantics over the QUIC transport protocol.',
        confidence: 'high' as const,
      },
    ],
    summary: 'HTTP/3 is standardized as RFC 9114 and runs over QUIC.',
    recommended_next: 'dispatch_content_rectify' as const,
  };

  return [
    {
      id: makeId('apr'),
      createdAt: now,
      runLabel: 'Sample gate test — HTTP/3 networking guide',
      handoffId: 'sample-9114-4000-8000-000000000001',
      targetDomain: 'engineering.example.com',
      action: {
        action: 'rectify_claim',
        target_url: 'https://engineering.example.com/networking-guide',
        title: 'Correct HTTP/3 transport and standardization status',
        content:
          'Question: What transport protocol does HTTP/3 use?\n\n' +
          'Direct answer: HTTP/3 is standardized as RFC 9114 (June 2022) and runs over QUIC rather than TCP.\n\n' +
          'Replace the outdated sentence claiming HTTP/3 is an unratified draft running over TCP.\n\n' +
          'Source: https://datatracker.ietf.org/doc/html/rfc9114',
        rationale: 'Existing guide contradicts RFC 9114 by describing HTTP/3 as an unratified TCP draft.',
        citations: ['https://datatracker.ietf.org/doc/html/rfc9114'],
        requires_approval: true,
      },
      searchReport: sampleReport,
      state: 'pending',
      reviewerNote: '',
      reviewedAt: null,
      lastVerification: null,
    },
    {
      id: makeId('apr'),
      createdAt: now,
      runLabel: 'Sample gate test — Unverified citation rejection',
      handoffId: 'sample-9114-4000-8000-000000000002',
      targetDomain: 'engineering.example.com',
      action: {
        action: 'create_post',
        target_url: 'https://engineering.example.com/blog/http3-faq',
        title: 'Draft post with mismatched citation URL (negative gate test)',
        content:
          'This sample demonstrates the server-side publish guard blocking an action even after approval when its citation URL does not exist in search_report.findings.',
        rationale: 'Negative test verifying citation provenance enforcement in /api/publish/verify.',
        citations: ['https://unverified-blog.example.net/made-up-source'],
        requires_approval: true,
      },
      searchReport: sampleReport,
      state: 'pending',
      reviewerNote: '',
      reviewedAt: null,
      lastVerification: null,
    },
  ];
}
