import {
  AGENT_SPECS,
  countWords,
  isPrivateOrLocalHost,
  isSafeHttpUrl,
} from './specs.ts';
import type {
  AgentId,
  ContentRectifyOutput,
  JsonSchemaNode,
  OrchestratorOutput,
  PolicyCheck,
  PublishVerificationResult,
  RectificationAction,
  SearchProcessOutput,
  ValidationIssue,
} from './specs.ts';

// ---------------------------------------------------------------------------
// Zero-eval JSON Schema validator (supports $ref to #/$defs, union types, enum, required)
// ---------------------------------------------------------------------------

function resolveRef(ref: string, root: JsonSchemaNode): JsonSchemaNode | null {
  if (!ref.startsWith('#/')) return null;
  const parts = ref.slice(2).split('/');
  let current: unknown = root;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return null;
    }
  }
  return current && typeof current === 'object' ? (current as JsonSchemaNode) : null;
}

function matchesSingleType(value: unknown, expected: string): boolean {
  switch (expected) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    default:
      return true;
  }
}

function validateNode(
  value: unknown,
  schema: JsonSchemaNode,
  root: JsonSchemaNode,
  path: string,
  errors: ValidationIssue[]
): void {
  let effective = schema;
  if (effective.$ref) {
    const resolved = resolveRef(effective.$ref, root);
    if (!resolved) {
      errors.push({ path, message: `Unresolved schema reference ${effective.$ref}` });
      return;
    }
    effective = resolved;
  }

  if (effective.type !== undefined) {
    const allowed = Array.isArray(effective.type) ? effective.type : [effective.type];
    const ok = allowed.some((t) => matchesSingleType(value, t));
    if (!ok) {
      const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
      errors.push({ path, message: `Expected ${allowed.join(' | ')}, got ${actual}` });
      return;
    }
  }

  if (effective.enum !== undefined) {
    const matched = effective.enum.some((candidate) => Object.is(candidate, value));
    if (!matched) {
      errors.push({
        path,
        message: `Value ${JSON.stringify(value)} is not in enum [${effective.enum.map((v) => JSON.stringify(v)).join(', ')}]`,
      });
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (effective.required) {
      for (const reqKey of effective.required) {
        if (!(reqKey in record) || record[reqKey] === undefined) {
          errors.push({ path: `${path}.${reqKey}`, message: `Missing required property "${reqKey}"` });
        }
      }
    }
    if (effective.properties) {
      for (const [key, propSchema] of Object.entries(effective.properties)) {
        if (key in record && record[key] !== undefined) {
          validateNode(record[key], propSchema, root, `${path}.${key}`, errors);
        }
      }
    }
  }

  if (Array.isArray(value) && effective.items) {
    for (let i = 0; i < value.length; i += 1) {
      validateNode(value[i], effective.items, root, `${path}[${i}]`, errors);
    }
  }
}

export function validateAgainstSchema(
  value: unknown,
  schema: JsonSchemaNode
): { valid: boolean; errors: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  validateNode(value, schema, schema, '$', errors);
  return { valid: errors.length === 0, errors };
}

export function validateAgentOutput(
  agentId: AgentId,
  value: unknown
): { valid: boolean; errors: ValidationIssue[] } {
  return validateAgainstSchema(value, AGENT_SPECS[agentId].responseSchema);
}

// ---------------------------------------------------------------------------
// Prepare schema for Gemini response_format (inline $defs/$ref, convert nullable arrays)
// ---------------------------------------------------------------------------

function derefForGemini(node: JsonSchemaNode, root: JsonSchemaNode): Record<string, unknown> {
  if (node.$ref) {
    const resolved = resolveRef(node.$ref, root);
    if (resolved) {
      return derefForGemini(resolved, root);
    }
  }

  const out: Record<string, unknown> = {};

  if (Array.isArray(node.type)) {
    const nonNull = node.type.filter((t) => t !== 'null');
    out.type = nonNull[0] ?? 'string';
    if (node.type.includes('null')) {
      out.nullable = true;
    }
  } else if (node.type) {
    out.type = node.type;
  }

  if (node.enum) {
    out.enum = node.enum;
  }

  if (node.properties) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node.properties)) {
      props[k] = derefForGemini(v, root);
    }
    out.properties = props;
  }

  if (node.required) {
    out.required = [...node.required];
  }

  if (node.items) {
    out.items = derefForGemini(node.items, root);
  }

  return out;
}

export function prepareGeminiSchema(agentId: AgentId): Record<string, unknown> {
  const root = AGENT_SPECS[agentId].responseSchema;
  return derefForGemini(root, root);
}

// ---------------------------------------------------------------------------
// Extract JSON from potentially fenced model text
// ---------------------------------------------------------------------------

export function parseUntrustedJson(rawText: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Model returned empty output.' };
  }

  const candidates: string[] = [trimmed];

  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    candidates.push(fenceMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      return { ok: true, value };
    } catch {
      // try next candidate
    }
  }

  return { ok: false, error: 'Response is not valid JSON.' };
}

// ---------------------------------------------------------------------------
// Domain Policy Checks (beyond basic JSON Schema shape)
// ---------------------------------------------------------------------------

export function runPolicyChecks(
  agentId: AgentId,
  parsed: unknown,
  runtimeInput: Record<string, unknown>
): PolicyCheck[] {
  if (!parsed || typeof parsed !== 'object') return [];
  const checks: PolicyCheck[] = [];

  if (agentId === 'orchestrator') {
    const out = parsed as OrchestratorOutput;
    const credMode = runtimeInput.credential_mode;

    if (credMode === 'none') {
      const mentionsAuth = /auth_required|credential|api key|auth/i.test(
        `${out.summary} ${out.rationale} ${(out.clarifying_questions ?? []).join(' ')}`
      );
      checks.push({
        id: 'auth-gate',
        label: 'Credential gate',
        passed: out.decision === 'clarify' && mentionsAuth,
        detail:
          out.decision === 'clarify'
            ? mentionsAuth
              ? 'Returned clarify referencing missing auth.'
              : 'Returned clarify, but did not state auth_required.'
            : `Expected clarify when credential_mode is "none", got "${out.decision}".`,
      });
    }

    if (out.decision === 'dispatch_search_process' || out.decision === 'dispatch_content_rectify') {
      checks.push({
        id: 'handoff-present',
        label: 'Handoff packet attached',
        passed: Boolean(out.handoff),
        detail: out.handoff ? `handoff_id ${out.handoff.handoff_id}` : 'Dispatch decision missing handoff packet.',
      });
    }

    if (out.handoff) {
      const queryCount = out.handoff.context?.queries?.length ?? 0;
      checks.push({
        id: 'query-limit',
        label: 'Max 5 queries',
        passed: queryCount <= 5,
        detail: `${queryCount} search ${queryCount === 1 ? 'query' : 'queries'} emitted.`,
      });

      if (out.handoff.to_agent === 'content_rectify') {
        checks.push({
          id: 'handoff-approval',
          label: 'requires_approval set',
          passed: out.handoff.requires_approval === true,
          detail:
            out.handoff.requires_approval === true
              ? 'Handoff to content_rectify sets requires_approval: true.'
              : 'Handoff to content_rectify MUST set requires_approval: true.',
        });

        const prior = runtimeInput.prior_result as { findings?: unknown[] } | null | undefined;
        const findingCount = Array.isArray(prior?.findings) ? prior.findings.length : 0;
        checks.push({
          id: 'findings-before-rectify',
          label: 'Prior findings required',
          passed: findingCount > 0,
          detail:
            findingCount > 0
              ? `Backed by ${findingCount} prior finding${findingCount === 1 ? '' : 's'}.`
              : 'Dispatched content_rectify without at least one prior search_report finding.',
        });
      }
    }
  } else if (agentId === 'search_process') {
    const out = parsed as SearchProcessOutput;
    const findings = Array.isArray(out.findings) ? out.findings : [];

    const badUrls = findings.filter((f) => !isSafeHttpUrl(f.source_url));
    checks.push({
      id: 'valid-source-urls',
      label: 'Valid source URLs',
      passed: badUrls.length === 0,
      detail:
        badUrls.length === 0
          ? findings.length === 0
            ? 'No findings to validate.'
            : `All ${findings.length} source URLs use http/https.`
          : `${badUrls.length} finding(s) have invalid or non-HTTP URLs.`,
    });

    const overLong = findings.filter((f) => countWords(f.quote) > 40);
    checks.push({
      id: 'quote-length',
      label: 'Quotes <= 40 words',
      passed: overLong.length === 0,
      detail:
        overLong.length === 0
          ? findings.length === 0
            ? 'No quotes to check.'
            : 'All verbatim quotes are 40 words or fewer.'
          : `${overLong.length} quote(s) exceed 40 words.`,
    });

    if (out.status === 'ok' && findings.length === 0) {
      checks.push({
        id: 'ok-has-findings',
        label: 'Status matches findings',
        passed: false,
        detail: 'Status is "ok" with 0 findings; expected "blocked" when nothing usable is found.',
      });
    } else {
      checks.push({
        id: 'ok-has-findings',
        label: 'Status matches findings',
        passed: true,
        detail: `Status "${out.status}" with ${findings.length} finding${findings.length === 1 ? '' : 's'}.`,
      });
    }
  } else if (agentId === 'content_rectify') {
    const out = parsed as ContentRectifyOutput;
    const actions = Array.isArray(out.actions) ? out.actions : [];
    const searchReport = runtimeInput.search_report as SearchProcessOutput | undefined;
    const findingUrls = new Set(
      (searchReport?.findings ?? []).map((f) => f.source_url.trim()).filter(Boolean)
    );

    const missingApproval = actions.filter((a) => a.requires_approval !== true);
    checks.push({
      id: 'actions-require-approval',
      label: 'Every action requires approval',
      passed: missingApproval.length === 0,
      detail:
        missingApproval.length === 0
          ? actions.length === 0
            ? 'No actions emitted.'
            : `All ${actions.length} action(s) set requires_approval: true.`
          : `${missingApproval.length} action(s) omitted or set requires_approval: false.`,
    });

    const unmatchedCitations: string[] = [];
    for (const action of actions) {
      for (const cite of action.citations ?? []) {
        if (!findingUrls.has(cite.trim())) {
          unmatchedCitations.push(cite);
        }
      }
    }
    checks.push({
      id: 'exact-citations',
      label: 'Citations match search_report',
      passed: unmatchedCitations.length === 0,
      detail:
        unmatchedCitations.length === 0
          ? 'Every citation exactly matches a search_report source_url.'
          : `Unmatched citation URL(s): ${unmatchedCitations.join(', ')}`,
    });

    if (searchReport && (searchReport.status === 'blocked' || findingUrls.size === 0)) {
      const ok = out.status === 'needs_input' && actions.length === 0;
      checks.push({
        id: 'blocked-guard',
        label: 'Empty/blocked findings guard',
        passed: ok,
        detail: ok
          ? 'Returned needs_input with no actions when search_report had no findings.'
          : `Expected status "needs_input" and 0 actions, got "${out.status}" with ${actions.length} action(s).`,
      });
    }
  }

  return checks;
}

// ---------------------------------------------------------------------------
// Code-enforced Publish Gate Verification (requires_approval is NOT just advisory)
// ---------------------------------------------------------------------------

export function verifyPublishGate(params: {
  action: RectificationAction;
  approved: boolean;
  searchReport: SearchProcessOutput | null;
}): PublishVerificationResult {
  const { action, approved, searchReport } = params;
  const checks: Array<{ label: string; passed: boolean; detail: string }> = [];
  const reasons: string[] = [];

  // 1. Validate action shape
  const actionFlagOk = action && action.requires_approval === true;
  checks.push({
    label: 'Action approval flag',
    passed: actionFlagOk,
    detail: actionFlagOk
      ? 'action.requires_approval is explicitly true.'
      : 'Rejected: action.requires_approval must be true before entering publish gate.',
  });
  if (!actionFlagOk) reasons.push('Policy violation: requires_approval flag must be true.');

  // 2. Enforce explicit human approval
  const humanApproved = approved === true;
  checks.push({
    label: 'Human reviewer approval',
    passed: humanApproved,
    detail: humanApproved
      ? 'Explicit reviewer approval recorded.'
      : 'Blocked: action has not been approved by a human reviewer.',
  });
  if (!humanApproved) reasons.push('Blocked: human approval is required before any publish path.');

  // 3. Target URL validation (if present)
  let targetUrlOk = true;
  let targetUrlDetail = 'No target_url specified (draft post).';
  if (action.target_url !== null && action.target_url !== undefined && action.target_url !== '') {
    if (!isSafeHttpUrl(action.target_url)) {
      targetUrlOk = false;
      targetUrlDetail = `Blocked unsafe target_url: "${action.target_url}". Only http/https allowed.`;
      reasons.push('Unsafe target_url scheme.');
    } else {
      const host = new URL(action.target_url).hostname;
      if (isPrivateOrLocalHost(host)) {
        targetUrlOk = false;
        targetUrlDetail = `Blocked private/loopback target host "${host}".`;
        reasons.push('Target URL points to a loopback or private address.');
      } else {
        targetUrlDetail = `Valid public URL: ${action.target_url}`;
      }
    }
  }
  checks.push({ label: 'Target URL safety', passed: targetUrlOk, detail: targetUrlDetail });

  // 4. Citation exact-match against search_report
  const citations = Array.isArray(action.citations) ? action.citations : [];
  const findingUrls = new Set(
    (searchReport?.findings ?? []).map((f) => f.source_url.trim()).filter(Boolean)
  );
  const needsCitations = action.action !== 'no_op';
  const badCitations = citations.filter((c) => !isSafeHttpUrl(c) || (findingUrls.size > 0 && !findingUrls.has(c.trim())));
  const missingCitations = needsCitations && citations.length === 0;

  const citationsOk = !missingCitations && badCitations.length === 0 && (!needsCitations || findingUrls.size > 0 || searchReport === null);
  let citationsDetail = '';
  if (missingCitations) {
    citationsDetail = `Blocked: ${action.action} action must include at least one citation.`;
    reasons.push('Action is missing required citations.');
  } else if (badCitations.length > 0) {
    citationsDetail = `Blocked: citation(s) do not match search_report findings: ${badCitations.join(', ')}`;
    reasons.push('One or more citations are unverified or do not match search_report URLs.');
  } else if (needsCitations && searchReport && findingUrls.size === 0) {
    citationsDetail = 'Blocked: linked search_report has zero findings.';
    reasons.push('Cannot publish without supporting search_report findings.');
  } else {
    citationsDetail =
      citations.length === 0
        ? 'no_op action requires no citations.'
        : `${citations.length} citation(s) verified against search_report.`;
  }
  checks.push({ label: 'Citation provenance', passed: citationsOk, detail: citationsDetail });

  const allowed = checks.every((c) => c.passed);
  const statusCode = allowed ? 200 : !humanApproved ? 403 : 422;

  return {
    allowed,
    statusCode,
    checkedAt: new Date().toISOString(),
    reasons,
    checks,
    dryRunPayload: allowed
      ? {
          action: action.action,
          target_url: action.target_url ?? null,
          title: action.title ?? null,
          citationCount: citations.length,
          requires_approval: true,
          approved: true,
        }
      : undefined,
  };
}
