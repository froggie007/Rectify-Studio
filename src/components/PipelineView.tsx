import { useState } from 'react';
import { ArrowRight, Loader2, Play, RotateCcw } from 'lucide-react';
import {
  AGENT_SPECS,
  DEFAULT_MODEL,
  PIPELINE_PRESETS,
  SUPPORTED_MODELS,
} from '../../shared/specs.ts';
import type {
  ContentRectifyOutput,
  CredentialMode,
  ModelId,
  OrchestratorOutput,
  PipelineRun,
  PipelineStep,
  SearchProcessOutput,
} from '../../shared/specs.ts';
import { apiRunAgent } from '../lib/api.ts';
import { makeId } from '../lib/storage.ts';
import { AgentOutputView } from './AgentOutputView.tsx';
import { formatTimestamp, statusTone } from './JsonViewer.tsx';

export function PipelineView({
  runs,
  onSaveRun,
  onQueueActions,
  onOpenApprovals,
}: {
  runs: PipelineRun[];
  onSaveRun: (run: PipelineRun) => void;
  onQueueActions: (run: PipelineRun, plan: ContentRectifyOutput) => void;
  onOpenApprovals: () => void;
}) {
  const [userRequest, setUserRequest] = useState(PIPELINE_PRESETS[0].userRequest);
  const [targetDomain, setTargetDomain] = useState(PIPELINE_PRESETS[0].targetDomain);
  const [credentialMode, setCredentialMode] = useState<CredentialMode>(PIPELINE_PRESETS[0].credentialMode);
  const [existingContent, setExistingContent] = useState(PIPELINE_PRESETS[0].existingContent);
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL);

  const [activeRunId, setActiveRunId] = useState<string | null>(runs[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [clarifyReply, setClarifyReply] = useState('');

  const activeRun = runs.find((r) => r.id === activeRunId) ?? null;

  const applyPreset = (presetId: string) => {
    const preset = PIPELINE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setUserRequest(preset.userRequest);
    setTargetDomain(preset.targetDomain);
    setCredentialMode(preset.credentialMode);
    setExistingContent(preset.existingContent);
    setError(null);
  };

  const handleStartNewRun = async () => {
    setBusy(true);
    setBusyLabel('Running Orchestrator');
    setError(null);

    const runId = makeId('run');
    const runtimeInput = {
      user_request: userRequest,
      credential_mode: credentialMode,
      prior_result: null,
      target_domain: targetDomain.trim() || null,
    };

    try {
      const result = await apiRunAgent<OrchestratorOutput>({
        agentId: 'orchestrator',
        model,
        runtimeInput,
      });

      const step: PipelineStep = {
        id: makeId('step'),
        turn: 1,
        timestamp: new Date().toISOString(),
        agentId: 'orchestrator',
        input: runtimeInput,
        result,
      };

      const nextRun = applyOrchestratorOutcome(
        {
          id: runId,
          createdAt: new Date().toISOString(),
          userRequest,
          targetDomain: targetDomain.trim(),
          credentialMode,
          existingContent,
          model,
          steps: [step],
          status: 'running',
          lastHandoff: null,
          lastSearchReport: null,
          lastRectificationPlan: null,
          pendingDispatch: null,
          actionsQueued: false,
        },
        result.valid ? result.parsed : null,
        result.error
      );

      onSaveRun(nextRun);
      setActiveRunId(nextRun.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run Orchestrator.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleDispatchNext = async (run: PipelineRun) => {
    if (!run.pendingDispatch) return;
    setBusy(true);
    setError(null);

    const target = run.pendingDispatch;
    setBusyLabel(
      target === 'search_process'
        ? 'Running Search / Process (google_search + url_context)'
        : 'Running Content-Rectify'
    );

    try {
      if (target === 'search_process') {
        const handoff = run.lastHandoff;
        const runtimeInput = { handoff };
        const spResult = await apiRunAgent<SearchProcessOutput>({
          agentId: 'search_process',
          model: run.model,
          runtimeInput,
          toolMode: 'live',
        });

        const spStep: PipelineStep = {
          id: makeId('step'),
          turn: run.steps.length + 1,
          timestamp: new Date().toISOString(),
          agentId: 'search_process',
          input: runtimeInput,
          result: spResult,
        };

        const searchReport = spResult.valid ? spResult.parsed : null;
        const updatedAfterSp: PipelineRun = {
          ...run,
          steps: [...run.steps, spStep],
          lastSearchReport: searchReport ?? run.lastSearchReport,
          pendingDispatch: null,
          status: searchReport ? 'running' : 'error',
        };
        onSaveRun(updatedAfterSp);

        if (!searchReport) {
          setBusy(false);
          setBusyLabel('');
          return;
        }

        // Return control to Orchestrator for next one-dispatch-per-turn decision
        setBusyLabel('Returning search_report to Orchestrator');
        const orchInput = {
          user_request: run.userRequest,
          credential_mode: run.credentialMode,
          prior_result: searchReport,
          target_domain: run.targetDomain || null,
        };
        const orchResult = await apiRunAgent<OrchestratorOutput>({
          agentId: 'orchestrator',
          model: run.model,
          runtimeInput: orchInput,
        });

        const orchStep: PipelineStep = {
          id: makeId('step'),
          turn: updatedAfterSp.steps.length + 1,
          timestamp: new Date().toISOString(),
          agentId: 'orchestrator',
          input: orchInput,
          result: orchResult,
        };

        const finalRun = applyOrchestratorOutcome(
          {
            ...updatedAfterSp,
            steps: [...updatedAfterSp.steps, orchStep],
          },
          orchResult.valid ? orchResult.parsed : null,
          orchResult.error
        );
        onSaveRun(finalRun);
      } else {
        // Code-enforced rule 6: never dispatch content_rectify without at least one finding
        if (!run.lastSearchReport || run.lastSearchReport.findings.length === 0) {
          setError('Blocked in code: Orchestrator rule 6 forbids dispatching content_rectify without at least one search_report finding.');
          onSaveRun({ ...run, pendingDispatch: null, status: 'blocked' });
          setBusy(false);
          setBusyLabel('');
          return;
        }

        const runtimeInput = {
          handoff: run.lastHandoff,
          search_report: run.lastSearchReport,
          existing_content: run.existingContent.trim() || null,
        };

        const crResult = await apiRunAgent<ContentRectifyOutput>({
          agentId: 'content_rectify',
          model: run.model,
          runtimeInput,
        });

        const crStep: PipelineStep = {
          id: makeId('step'),
          turn: run.steps.length + 1,
          timestamp: new Date().toISOString(),
          agentId: 'content_rectify',
          input: runtimeInput,
          result: crResult,
        };

        const plan = crResult.valid ? crResult.parsed : null;
        const nextStatus = !plan
          ? 'error'
          : plan.status === 'ok' && plan.actions.length > 0
            ? 'needs_approval'
            : plan.status === 'needs_input'
              ? 'clarify'
              : 'blocked';

        onSaveRun({
          ...run,
          steps: [...run.steps, crStep],
          lastRectificationPlan: plan,
          pendingDispatch: null,
          status: nextStatus,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Specialist dispatch failed.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleResumeClarify = async (run: PipelineRun) => {
    if (!clarifyReply.trim()) return;
    setBusy(true);
    setBusyLabel('Re-running Orchestrator with clarification');
    setError(null);

    const combinedRequest = run.userRequest
      ? `${run.userRequest}\n\nClarification: ${clarifyReply.trim()}`
      : clarifyReply.trim();

    const runtimeInput = {
      user_request: combinedRequest,
      credential_mode: run.credentialMode,
      prior_result: run.lastSearchReport,
      target_domain: run.targetDomain || null,
    };

    try {
      const orchResult = await apiRunAgent<OrchestratorOutput>({
        agentId: 'orchestrator',
        model: run.model,
        runtimeInput,
      });

      const step: PipelineStep = {
        id: makeId('step'),
        turn: run.steps.length + 1,
        timestamp: new Date().toISOString(),
        agentId: 'orchestrator',
        input: runtimeInput,
        result: orchResult,
      };

      const nextRun = applyOrchestratorOutcome(
        {
          ...run,
          userRequest: combinedRequest,
          steps: [...run.steps, step],
        },
        orchResult.valid ? orchResult.parsed : null,
        orchResult.error
      );
      onSaveRun(nextRun);
      setClarifyReply('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to continue run.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleRunBoundedLoop = async () => {
    setBusy(true);
    setBusyLabel('Running bounded loop (POST /api/turn, max 6 turns)');
    setError(null);

    try {
      const response = await fetch('/api/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: 'studio-operator',
          user_request: userRequest,
          credential_mode: credentialMode,
          target_domain: targetDomain.trim() || null,
          prior_result: null,
          model,
          existing_content: existingContent.trim() || null,
        }),
      });
      const data = await response.json();
      if (!response.ok && !Array.isArray(data?.steps)) {
        throw new Error(data?.error || data?.summary || `Bounded loop failed (${response.status})`);
      }

      const steps: PipelineStep[] = Array.isArray(data.steps)
        ? data.steps.map((s: { turn: number; agentId: PipelineStep['agentId']; input: Record<string, unknown>; result: PipelineStep['result'] }) => ({
            id: makeId('step'),
            turn: s.turn,
            timestamp: new Date().toISOString(),
            agentId: s.agentId,
            input: s.input,
            result: s.result,
          }))
        : [];

      const searchReport = (data.search_report ?? null) as SearchProcessOutput | null;
      const pendingActions = Array.isArray(data.actions) ? data.actions : [];
      const plan: ContentRectifyOutput | null =
        data.decision === 'pending_approval'
          ? {
              status: 'ok',
              actions: pendingActions,
              summary: data.summary ?? '',
            }
          : null;

      const status: PipelineRun['status'] =
        data.decision === 'pending_approval'
          ? 'needs_approval'
          : data.decision === 'clarify'
            ? 'clarify'
            : data.decision === 'complete'
              ? 'complete'
              : 'blocked';

      const nextRun: PipelineRun = {
        id: makeId('run'),
        createdAt: new Date().toISOString(),
        userRequest,
        targetDomain: targetDomain.trim(),
        credentialMode,
        existingContent,
        model,
        steps,
        status,
        lastHandoff: null,
        lastSearchReport: searchReport,
        lastRectificationPlan: plan,
        pendingDispatch: null,
        actionsQueued: false,
      };

      onSaveRun(nextRun);
      setActiveRunId(nextRun.id);

      if (plan && plan.actions.length > 0) {
        onQueueActions(nextRun, plan);
      }
      if (!response.ok && data?.summary) {
        setError(data.summary);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bounded loop failed.');
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left column: Run configuration & recent runs */}
      <div className="xl:col-span-4 space-y-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">Runtime input</h2>
            <p className="text-xs text-slate-500">
              Sent as user message JSON so each agent system instruction stays static.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-600">Load example</span>
            <div className="flex flex-wrap gap-1.5">
              {PIPELINE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className="px-2.5 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pipeline-request" className="block text-xs font-medium text-slate-700">
              user_request
            </label>
            <textarea
              id="pipeline-request"
              rows={4}
              value={userRequest}
              onChange={(e) => setUserRequest(e.target.value)}
              placeholder="Describe the research goal or domain content change..."
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700 resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="pipeline-domain" className="block text-xs font-medium text-slate-700">
                target_domain
              </label>
              <input
                id="pipeline-domain"
                type="text"
                value={targetDomain}
                onChange={(e) => setTargetDomain(e.target.value)}
                placeholder="docs.example.com"
                className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pipeline-model" className="block text-xs font-medium text-slate-700">
                Model
              </label>
              <select
                id="pipeline-model"
                value={model}
                onChange={(e) => setModel(e.target.value as ModelId)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
              >
                {SUPPORTED_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">
              credential_mode <span className="font-normal text-slate-500">(routing input)</span>
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
              {(['server_key', 'byok', 'none'] as CredentialMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setCredentialMode(mode)}
                  className={`px-2 py-1.5 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                    credentialMode === mode
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pipeline-existing" className="block text-xs font-medium text-slate-700">
              existing_content <span className="font-normal text-slate-500">(optional, passed to Content-Rectify)</span>
            </label>
            <textarea
              id="pipeline-existing"
              rows={3}
              value={existingContent}
              onChange={(e) => setExistingContent(e.target.value)}
              placeholder="Paste existing page URL and snippet to check for contradictions..."
              className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700 resize-y"
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleStartNewRun}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            <span>{busy ? 'Running...' : 'Start Orchestrator Turn'}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleRunBoundedLoop}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 disabled:text-slate-400 rounded-md transition-colors whitespace-nowrap"
          >
            <span>Run Bounded Loop (max 6)</span>
          </button>
        </section>

        {/* Run history */}
        {runs.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Recent runs</h3>
              <span className="text-xs text-slate-500 tabular-nums">{runs.length}</span>
            </div>
            <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto">
              {runs.map((run) => {
                const selected = run.id === activeRunId;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setActiveRunId(run.id)}
                    className={`w-full text-left px-5 py-3 transition-colors space-y-1 ${
                      selected ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <p className="text-xs font-medium text-slate-900 line-clamp-1">
                      {run.userRequest || '(empty request)'}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <span className={`font-medium ${statusTone(run.status)}`}>{run.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>{run.steps.length} {run.steps.length === 1 ? 'step' : 'steps'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTimestamp(run.createdAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Right column: Active pipeline trace */}
      <div className="xl:col-span-8 space-y-4">
        {error && (
          <div className="p-4 border border-red-200 bg-red-50 rounded-lg text-sm text-red-800">
            {error}
          </div>
        )}

        {busy && (
          <div className="p-4 bg-white border border-slate-200 rounded-lg flex items-center gap-3 text-sm text-slate-700">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" />
            <span>{busyLabel || 'Executing agent turn...'}</span>
          </div>
        )}

        {!activeRun ? (
          <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-6">
            <div className="space-y-2 max-w-2xl">
              <h2 className="text-lg font-semibold text-slate-900">
                One-dispatch-per-turn execution
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Start a run on the left to watch the Orchestrator route your request through a shared
                handoff envelope. Every output is validated strictly against its JSON schema on the
                server before the next specialist can run.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 border-t border-slate-200">
              {(['orchestrator', 'search_process', 'content_rectify'] as const).map((id) => {
                const spec = AGENT_SPECS[id];
                return (
                  <div key={id} className="space-y-1.5">
                    <p className="text-xs font-mono text-slate-500">
                      {spec.index}. {spec.id}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900">{spec.name}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{spec.role}</p>
                    <p className="text-xs text-slate-500 pt-1">
                      Tools: {spec.buildTools.length > 0 ? spec.buildTools.join(', ') : 'None'}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {/* Run header */}
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <span className={`font-medium ${statusTone(activeRun.status)}`}>{activeRun.status}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeRun.model}</span>
                  <span aria-hidden="true">·</span>
                  <span>credential_mode: {activeRun.credentialMode}</span>
                  {activeRun.targetDomain && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{activeRun.targetDomain}</span>
                    </>
                  )}
                </div>
                <h2 className="text-base font-semibold text-slate-900 break-words">
                  {activeRun.userRequest || '(empty request)'}
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeRun.pendingDispatch && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDispatchNext(activeRun)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>
                      Dispatch{' '}
                      {activeRun.pendingDispatch === 'search_process'
                        ? 'Search / Process'
                        : 'Content-Rectify'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
                {activeRun.actionsQueued && (
                  <button
                    type="button"
                    onClick={onOpenApprovals}
                    className="px-3.5 py-2 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    Review in Approvals
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveRunId(null);
                    setError(null);
                  }}
                  title="Clear selection"
                  className="p-2 text-slate-500 hover:text-slate-800 rounded-md transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Clarification reply prompt when status is clarify */}
            {activeRun.status === 'clarify' && activeRun.credentialMode !== 'none' && (
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 space-y-2.5">
                <label htmlFor="clarify-input" className="block text-xs font-medium text-slate-700">
                  Provide clarification to continue this run
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="clarify-input"
                    type="text"
                    value={clarifyReply}
                    onChange={(e) => setClarifyReply(e.target.value)}
                    placeholder="Add target domain, scope, or answer the clarifying questions..."
                    className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                  />
                  <button
                    type="button"
                    disabled={busy || !clarifyReply.trim()}
                    onClick={() => handleResumeClarify(activeRun)}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    Continue Run
                  </button>
                </div>
              </div>
            )}

            {/* Trace steps */}
            <div className="divide-y divide-slate-200">
              {activeRun.steps.map((step) => {
                const spec = AGENT_SPECS[step.agentId];
                return (
                  <div key={step.id} className="p-6 space-y-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {String(step.turn).padStart(2, '0')}. {spec.name}
                      </h3>
                      <span className="text-xs font-mono text-slate-500 tabular-nums">
                        {formatTimestamp(step.timestamp)}
                      </span>
                    </div>

                    <AgentOutputView
                      result={step.result}
                      actionsQueued={activeRun.actionsQueued}
                      onQueueActions={
                        step.agentId === 'content_rectify'
                          ? (plan) => onQueueActions(activeRun, plan)
                          : undefined
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function applyOrchestratorOutcome(
  run: PipelineRun,
  output: OrchestratorOutput | null,
  error?: string
): PipelineRun {
  if (!output || error) {
    return { ...run, status: 'error', pendingDispatch: null };
  }
  const handoff = output.handoff ?? run.lastHandoff;
  switch (output.decision) {
    case 'dispatch_search_process':
      return {
        ...run,
        status: 'awaiting_dispatch',
        lastHandoff: handoff,
        pendingDispatch: 'search_process',
      };
    case 'dispatch_content_rectify': {
      // Enforce rule 6 in code
      if (!run.lastSearchReport || run.lastSearchReport.findings.length === 0) {
        return {
          ...run,
          status: 'blocked',
          lastHandoff: handoff,
          pendingDispatch: null,
        };
      }
      return {
        ...run,
        status: 'awaiting_dispatch',
        lastHandoff: handoff,
        pendingDispatch: 'content_rectify',
      };
    }
    case 'clarify':
      return {
        ...run,
        status: 'clarify',
        lastHandoff: handoff,
        pendingDispatch: null,
      };
    case 'complete':
      return {
        ...run,
        status: 'complete',
        lastHandoff: handoff,
        pendingDispatch: null,
      };
  }
}
