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
};

export interface BusinessProfile {
  businessName: string;
  country: string;
  website: string;
  whatSells: string;
  customers: string;
  topQuestions: string;
  channels: string;
  budget: 'Nothing' | 'Under $50' | '$50 to $500' | 'More than $500';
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

export function hasBusinessProfileContent(profile: BusinessProfile | null): boolean {
  if (!profile) return false;
  return Boolean(
    profile.businessName.trim() ||
      profile.country.trim() ||
      profile.website.trim() ||
      profile.whatSells.trim() ||
      profile.customers.trim() ||
      profile.topQuestions.trim() ||
      profile.channels.trim()
  );
}

export function loadBusinessProfile(): BusinessProfile | null {
  const data = readJson<Partial<BusinessProfile> | null>(KEYS.businessProfile, null);
  if (!data || typeof data !== 'object') return null;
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
