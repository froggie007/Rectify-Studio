import { useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Play, Plus, Trash2 } from 'lucide-react';
import {
  AGENT_ORDER,
  AGENT_SPECS,
  DEFAULT_MODEL,
  SUPPORTED_MODELS,
} from '../../shared/specs.ts';
import type { AgentId, ModelId } from '../../shared/specs.ts';
import { BUILT_IN_EVALS } from '../../shared/evals.ts';
import type { EvalCase, EvalExpectation, EvalRunResult } from '../../shared/evals.ts';
import { apiCompareModels, apiRunEvals } from '../lib/api.ts';
import { makeId } from '../lib/storage.ts';
import { JsonViewer, formatDuration } from './JsonViewer.tsx';

export function EvalsView({
  customEvals,
  evalResults,
  compareResults,
  onAddCustomEval,
  onDeleteCustomEval,
  onSaveEvalResults,
  onSaveCompareResult,
  runSuiteTrigger,
}: {
  customEvals: EvalCase[];
  evalResults: Record<string, EvalRunResult>;
  compareResults: Record<string, Record<string, EvalRunResult>>;
  onAddCustomEval: (ev: EvalCase) => void;
  onDeleteCustomEval: (id: string) => void;
  onSaveEvalResults: (results: EvalRunResult[]) => void;
  onSaveCompareResult: (evalId: string, outcomes: EvalRunResult[]) => void;
  runSuiteTrigger?: number;
}) {
  const [mode, setMode] = useState<'suite' | 'compare'>('suite');
  const [agentFilter, setAgentFilter] = useState<'all' | AgentId>('all');
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  const [suiteRunning, setSuiteRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Compare state
  const [compareModels, setCompareModels] = useState<ModelId[]>([
    'gemini-helium',
    'gemini-3.5-flash-lite',
  ]);
  const [compareRunning, setCompareRunning] = useState(false);
  const [compareProgress, setCompareProgress] = useState('');
  const [selectedCompareEvalId, setSelectedCompareEvalId] = useState<string | null>(null);

  // Keep runSuiteTrigger referenced cleanly
  void runSuiteTrigger;

  const allEvals = [...BUILT_IN_EVALS, ...customEvals];
  const visibleEvals =
    agentFilter === 'all' ? allEvals : allEvals.filter((e) => e.agentId === agentFilter);

  const runSingle = async (ev: EvalCase) => {
    setError(null);
    setRunningIds((prev) => new Set(prev).add(ev.id));
    try {
      const res = await apiRunEvals({ model, cases: [ev] });
      onSaveEvalResults(res.results);
      setExpandedId(ev.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eval execution failed.');
    } finally {
      setRunningIds((prev) => {
        const next = new Set(prev);
        next.delete(ev.id);
        return next;
      });
    }
  };

  const runVisibleSuite = async () => {
    if (visibleEvals.length === 0) return;
    setError(null);
    setSuiteRunning(true);
    try {
      // Run in chunks of 3 so the user sees incremental progress and avoids proxy timeouts
      for (const ev of visibleEvals) {
        setRunningIds((prev) => new Set(prev).add(ev.id));
        try {
          const res = await apiRunEvals({ model, cases: [ev] });
          onSaveEvalResults(res.results);
        } finally {
          setRunningIds((prev) => {
            const next = new Set(prev);
            next.delete(ev.id);
            return next;
          });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suite run stopped due to an error.');
    } finally {
      setSuiteRunning(false);
    }
  };

  const toggleCompareModel = (id: ModelId) => {
    setCompareModels((prev) => {
      if (prev.includes(id)) {
        return prev.length > 2 ? prev.filter((m) => m !== id) : prev;
      }
      return [...prev, id].slice(0, 3);
    });
  };

  const runCompare = async (cases: EvalCase[]) => {
    if (compareModels.length < 2) {
      setError('Select at least 2 models to compare.');
      return;
    }
    const builtInCases = cases.filter((c) => c.builtIn);
    if (builtInCases.length === 0) {
      setError('Model compare supports built-in eval cases.');
      return;
    }
    setError(null);
    setCompareRunning(true);
    try {
      for (let i = 0; i < builtInCases.length; i += 1) {
        const ev = builtInCases[i];
        setCompareProgress(`Comparing ${i + 1} of ${builtInCases.length}: ${ev.name}`);
        const res = await apiCompareModels({ models: compareModels, evalId: ev.id });
        onSaveCompareResult(res.evalId, res.outcomes);
      }
      if (builtInCases.length === 1) {
        setSelectedCompareEvalId(builtInCases[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed.');
    } finally {
      setCompareRunning(false);
      setCompareProgress('');
    }
  };

  // Summary metrics (only from actually executed runs)
  const executed = visibleEvals.map((e) => evalResults[e.id]).filter(Boolean);
  const passedCount = executed.filter((r) => r.passed).length;
  const schemaValidCount = executed.filter((r) => r.schemaValid).length;

  return (
    <div className="space-y-6">
      {/* Mode switcher & filters */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setMode('suite')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                mode === 'suite' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Eval Suite ({allEvals.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('compare')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                mode === 'compare' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Compare Models
            </button>
          </div>

          <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setAgentFilter('all')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                agentFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All
            </button>
            {AGENT_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setAgentFilter(id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  agentFilter === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {AGENT_SPECS[id].shortName}
              </button>
            ))}
          </div>
        </div>

        {mode === 'suite' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Eval target model"
              value={model}
              onChange={(e) => setModel(e.target.value as ModelId)}
              className="px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
            >
              {SUPPORTED_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Eval</span>
            </button>
            <button
              type="button"
              disabled={suiteRunning || visibleEvals.length === 0}
              onClick={runVisibleSuite}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {suiteRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{suiteRunning ? 'Running Suite...' : `Run Visible (${visibleEvals.length})`}</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 border border-red-200 bg-red-50 rounded-md text-xs text-red-800">
          {error}
        </div>
      )}

      {mode === 'suite' ? (
        <div className="space-y-4">
          {/* Quiet summary strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-white border border-slate-200 rounded-lg p-4 text-sm tabular-nums">
            <div>
              <p className="text-xs text-slate-500">Visible cases</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">{visibleEvals.length}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Executed</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {executed.length} / {visibleEvals.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Passed assertions</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {executed.length === 0 ? '—' : `${passedCount} / ${executed.length}`}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Schema valid</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {executed.length === 0 ? '—' : `${schemaValidCount} / ${executed.length}`}
              </p>
            </div>
          </div>

          {showAddForm && (
            <AddEvalForm
              onCancel={() => setShowAddForm(false)}
              onCreate={(ev) => {
                onAddCustomEval(ev);
                setShowAddForm(false);
              }}
            />
          )}

          {/* High-density eval table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-2.5 pl-4 pr-3 w-8" />
                    <th className="py-2.5 px-3">Eval case</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Agent</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Tools</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Result</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Schema</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Duration</th>
                    <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {visibleEvals.map((ev) => {
                    const res = evalResults[ev.id];
                    const isRunning = runningIds.has(ev.id);
                    const isExpanded = expandedId === ev.id;
                    const passAssertions = res ? res.assertions.filter((a) => a.passed).length : 0;

                    return (
                      <EvalTableRow
                        key={ev.id}
                        ev={ev}
                        res={res}
                        isRunning={isRunning}
                        isExpanded={isExpanded}
                        passAssertions={passAssertions}
                        onToggle={() => setExpandedId(isExpanded ? null : ev.id)}
                        onRun={() => runSingle(ev)}
                        onDelete={ev.builtIn ? undefined : () => onDeleteCustomEval(ev.id)}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <ComparePanel
          cases={visibleEvals.filter((e) => e.builtIn)}
          selectedModels={compareModels}
          onToggleModel={toggleCompareModel}
          compareResults={compareResults}
          running={compareRunning}
          progress={compareProgress}
          onRunAll={() => runCompare(visibleEvals)}
          onRunOne={(ev) => runCompare([ev])}
          selectedEvalId={selectedCompareEvalId}
          onSelectEvalId={setSelectedCompareEvalId}
        />
      )}
    </div>
  );
}

function EvalTableRow({
  ev,
  res,
  isRunning,
  isExpanded,
  passAssertions,
  onToggle,
  onRun,
  onDelete,
}: {
  ev: EvalCase;
  res?: EvalRunResult;
  isRunning: boolean;
  isExpanded: boolean;
  passAssertions: number;
  onToggle: () => void;
  onRun: () => void;
  onDelete?: () => void;
}) {
  return (
    <>
      <tr className="hover:bg-slate-50/80 transition-colors">
        <td className="py-2.5 pl-4 pr-2 align-middle">
          <button
            type="button"
            onClick={onToggle}
            aria-label={isExpanded ? 'Collapse eval details' : 'Expand eval details'}
            className="text-slate-400 hover:text-slate-800 p-1"
          >
            {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        </td>
        <td className="py-2.5 px-3 align-middle">
          <button type="button" onClick={onToggle} className="text-left group">
            <p className="font-medium text-slate-900 group-hover:text-blue-700 transition-colors">
              {ev.name}
            </p>
            <p className="text-slate-500 line-clamp-1">{ev.description}</p>
          </button>
        </td>
        <td className="py-2.5 px-3 align-middle whitespace-nowrap text-slate-700">
          {AGENT_SPECS[ev.agentId].shortName}
        </td>
        <td className="py-2.5 px-3 align-middle whitespace-nowrap text-slate-500">
          {ev.agentId === 'search_process' ? (ev.toolMode === 'fixture' ? 'Fixture' : 'Live') : 'None'}
        </td>
        <td className="py-2.5 px-3 align-middle whitespace-nowrap tabular-nums">
          {isRunning ? (
            <span className="inline-flex items-center gap-1.5 text-blue-700">
              <Loader2 className="w-3 h-3 animate-spin" />
              Running
            </span>
          ) : !res ? (
            <span className="text-slate-400">Not run</span>
          ) : res.passed ? (
            <span className="font-medium text-emerald-700">
              Pass ({passAssertions}/{res.assertions.length})
            </span>
          ) : (
            <span className="font-medium text-red-700">
              Fail ({passAssertions}/{res.assertions.length})
            </span>
          )}
        </td>
        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
          {!res ? (
            <span className="text-slate-400">—</span>
          ) : (
            <span className={res.schemaValid ? 'text-emerald-700' : 'text-red-700'}>
              {res.schemaValid ? 'Valid' : 'Invalid'}
            </span>
          )}
        </td>
        <td className="py-2.5 px-3 align-middle text-right whitespace-nowrap font-mono tabular-nums text-slate-600">
          {res ? formatDuration(res.runResult.durationMs) : '—'}
        </td>
        <td className="py-2.5 pl-3 pr-4 align-middle text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-2">
            <button
              type="button"
              disabled={isRunning}
              onClick={onRun}
              className="text-blue-700 hover:text-blue-900 font-medium disabled:text-slate-400"
            >
              Run
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                title="Delete custom eval"
                className="text-slate-400 hover:text-red-700 p-0.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </td>
      </tr>

      {isExpanded && (
        <tr className="bg-slate-50/70">
          <td colSpan={8} className="px-6 py-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-4">
                <div>
                  <p className="text-xs font-semibold text-slate-800 mb-2">
                    Assertions ({res ? `${passAssertions}/${res.assertions.length}` : `${ev.expectations.length + 1} defined`})
                  </p>
                  <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
                    {res ? (
                      res.assertions.map((a, idx) => (
                        <div key={idx} className="px-3.5 py-2 flex items-baseline justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900">{a.label}</p>
                            <p className="text-slate-500 mt-0.5 break-words">{a.detail}</p>
                          </div>
                          <span className={`font-medium shrink-0 ${a.passed ? 'text-emerald-700' : 'text-red-700'}`}>
                            {a.passed ? 'Pass' : 'Fail'}
                          </span>
                        </div>
                      ))
                    ) : (
                      <>
                        <div className="px-3.5 py-2 text-slate-700">Output matches JSON schema</div>
                        {ev.expectations.map((ex, idx) => (
                          <div key={idx} className="px-3.5 py-2 text-slate-700">
                            {ex.label}
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>

                <JsonViewer data={ev.input} title="Input user message JSON" maxHeight="max-h-56" />
                {ev.fixture && (
                  <JsonViewer data={ev.fixture} title="Fixture tool bundle" maxHeight="max-h-48" />
                )}
              </div>

              <div className="space-y-4">
                {res ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                      <span>Model: {res.model}</span>
                      <span aria-hidden="true">·</span>
                      <span>{res.runResult.attempts} attempt(s)</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDuration(res.runResult.durationMs)}</span>
                    </div>
                    {res.runResult.error && (
                      <div className="p-3 border border-red-200 bg-red-50 rounded-md text-red-800">
                        {res.runResult.error}
                      </div>
                    )}
                    <JsonViewer
                      data={res.runResult.parsed ?? res.runResult.rawText ?? '(empty)'}
                      title="Model output JSON"
                      maxHeight="max-h-80"
                    />
                    {res.runResult.toolTrace.length > 0 && (
                      <JsonViewer
                        data={res.runResult.toolTrace}
                        title={`Tool calls (${res.runResult.toolTrace.length})`}
                        maxHeight="max-h-48"
                      />
                    )}
                  </>
                ) : (
                  <div className="bg-white border border-slate-200 rounded-md p-6 text-slate-500">
                    Run this eval case to inspect the validated output JSON and assertion breakdown.
                  </div>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function ComparePanel({
  cases,
  selectedModels,
  onToggleModel,
  compareResults,
  running,
  progress,
  onRunAll,
  onRunOne,
  selectedEvalId,
  onSelectEvalId,
}: {
  cases: EvalCase[];
  selectedModels: ModelId[];
  onToggleModel: (id: ModelId) => void;
  compareResults: Record<string, Record<string, EvalRunResult>>;
  running: boolean;
  progress: string;
  onRunAll: () => void;
  onRunOne: (ev: EvalCase) => void;
  selectedEvalId: string | null;
  onSelectEvalId: (id: string | null) => void;
}) {
  const inspectedCase = cases.find((c) => c.id === selectedEvalId) ?? null;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-700">Models to compare (pick 2–3)</p>
          <div className="flex flex-wrap items-center gap-4">
            {SUPPORTED_MODELS.map((m) => {
              const checked = selectedModels.includes(m.id);
              return (
                <label key={m.id} className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleModel(m.id)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                  />
                  <span className="font-medium">{m.label}</span>
                </label>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={running || cases.length === 0}
          onClick={onRunAll}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          <span>{running ? 'Comparing...' : `Compare Visible (${cases.length})`}</span>
        </button>
      </div>

      {running && progress && (
        <div className="p-3.5 bg-white border border-slate-200 rounded-md flex items-center gap-2.5 text-xs text-slate-700">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
          <span>{progress}</span>
        </div>
      )}

      {/* Aggregate summary row per selected model */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {selectedModels.map((modelId) => {
          const rows = cases
            .map((c) => compareResults[c.id]?.[modelId])
            .filter((r): r is EvalRunResult => Boolean(r));
          const pass = rows.filter((r) => r.passed).length;
          const valid = rows.filter((r) => r.schemaValid).length;
          const avgMs =
            rows.length > 0
              ? Math.round(rows.reduce((sum, r) => sum + r.runResult.durationMs, 0) / rows.length)
              : null;
          const meta = SUPPORTED_MODELS.find((m) => m.id === modelId);

          return (
            <div key={modelId} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 tabular-nums">
              <p className="text-sm font-semibold text-slate-900">{meta?.label ?? modelId}</p>
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <span>Pass: {rows.length === 0 ? '—' : `${pass}/${rows.length}`}</span>
                <span aria-hidden="true">·</span>
                <span>Schema: {rows.length === 0 ? '—' : `${valid}/${rows.length}`}</span>
                <span aria-hidden="true">·</span>
                <span>Avg: {avgMs === null ? '—' : formatDuration(avgMs)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Comparison matrix */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                <th className="py-2.5 px-4">Eval case</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Agent</th>
                {selectedModels.map((m) => (
                  <th key={m} className="py-2.5 px-3 whitespace-nowrap font-mono">
                    {m}
                  </th>
                ))}
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {cases.map((ev) => {
                const rowMap = compareResults[ev.id] ?? {};
                const selected = ev.id === selectedEvalId;
                return (
                  <tr key={ev.id} className={selected ? 'bg-slate-50' : 'hover:bg-slate-50/70'}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      <button
                        type="button"
                        onClick={() => onSelectEvalId(selected ? null : ev.id)}
                        className="text-left hover:text-blue-700"
                      >
                        {ev.name}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {AGENT_SPECS[ev.agentId].shortName}
                    </td>
                    {selectedModels.map((m) => {
                      const cell = rowMap[m];
                      return (
                        <td key={m} className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                          {!cell ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectEvalId(ev.id)}
                              className="text-left hover:underline"
                            >
                              <span className={`font-medium ${cell.passed ? 'text-emerald-700' : 'text-red-700'}`}>
                                {cell.passed ? 'Pass' : 'Fail'}
                              </span>
                              <span className="text-slate-400 ml-1.5 font-mono">
                                {formatDuration(cell.runResult.durationMs)}
                              </span>
                            </button>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => onRunOne(ev)}
                        className="text-blue-700 hover:text-blue-900 font-medium disabled:text-slate-400"
                      >
                        Compare
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Side-by-side output inspector */}
      {inspectedCase && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-baseline justify-between gap-4 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{inspectedCase.name}</h3>
              <p className="text-xs text-slate-500">{inspectedCase.description}</p>
            </div>
            <button
              type="button"
              onClick={() => onSelectEvalId(null)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Close
            </button>
          </div>

          <div
            className={`grid grid-cols-1 gap-4 ${
              selectedModels.length === 3 ? 'xl:grid-cols-3' : 'lg:grid-cols-2'
            }`}
          >
            {selectedModels.map((m) => {
              const out = compareResults[inspectedCase.id]?.[m];
              return (
                <div key={m} className="space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                    <span className="font-mono font-medium text-slate-900">{m}</span>
                    {out ? (
                      <span className={out.passed ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                        {out.passed ? 'Pass' : 'Fail'} · {formatDuration(out.runResult.durationMs)}
                      </span>
                    ) : (
                      <span className="text-slate-400">Not compared</span>
                    )}
                  </div>
                  {out ? (
                    <>
                      <ul className="space-y-1 text-xs">
                        {out.assertions.map((a, idx) => (
                          <li key={idx} className="flex items-baseline justify-between gap-2">
                            <span className="text-slate-700 truncate">{a.label}</span>
                            <span className={a.passed ? 'text-emerald-700 shrink-0' : 'text-red-700 shrink-0'}>
                              {a.passed ? 'Pass' : 'Fail'}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <JsonViewer
                        data={out.runResult.parsed ?? out.runResult.rawText ?? '(empty)'}
                        maxHeight="max-h-72"
                      />
                    </>
                  ) : (
                    <p className="text-xs text-slate-500 py-4 border border-slate-200 rounded-md px-3">
                      Click Compare on this row to generate output.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function AddEvalForm({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (ev: EvalCase) => void;
}) {
  const [agentId, setAgentId] = useState<AgentId>('orchestrator');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [expectedField, setExpectedField] = useState('clarify');
  const [inputText, setInputText] = useState(
    JSON.stringify(
      {
        user_request: 'Write a post about something.',
        credential_mode: 'server_key',
        prior_result: null,
        target_domain: null,
      },
      null,
      2
    )
  );
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Enter an eval name.');
      return;
    }
    let parsedInput: Record<string, unknown>;
    try {
      const p = JSON.parse(inputText);
      if (!p || typeof p !== 'object' || Array.isArray(p)) {
        setFormError('Input must be a JSON object.');
        return;
      }
      parsedInput = p as Record<string, unknown>;
    } catch {
      setFormError('Input is not valid JSON.');
      return;
    }

    const expectations: EvalExpectation[] = [];
    if (agentId === 'orchestrator' && expectedField) {
      expectations.push({
        type: 'decision_equals',
        label: `Decision is ${expectedField}`,
        value: expectedField,
      });
    } else if (expectedField) {
      expectations.push({
        type: 'status_equals',
        label: `Status is ${expectedField}`,
        value: expectedField,
      });
    }

    onCreate({
      id: makeId('eval'),
      agentId,
      name: name.trim(),
      description: description.trim() || 'Custom eval case.',
      builtIn: false,
      toolMode: 'live',
      input: parsedInput,
      expectations,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <h3 className="text-sm font-semibold text-slate-900">New custom eval case</h3>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">Agent</label>
          <select
            value={agentId}
            onChange={(e) => {
              const next = e.target.value as AgentId;
              setAgentId(next);
              setExpectedField(next === 'orchestrator' ? 'clarify' : 'ok');
            }}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
          >
            {AGENT_ORDER.map((id) => (
              <option key={id} value={id}>
                {AGENT_SPECS[id].name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Vague request -> clarify"
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">
            Expected {agentId === 'orchestrator' ? 'decision' : 'status'}
          </label>
          <input
            type="text"
            value={expectedField}
            onChange={(e) => setExpectedField(e.target.value)}
            placeholder={agentId === 'orchestrator' ? 'clarify' : 'ok'}
            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium text-slate-700">Description</label>
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What behavior this case verifies..."
          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
        />
      </div>

      <div className="space-y-1">
        <label className="block text-xs font-medium text-slate-700">Runtime input JSON</label>
        <textarea
          rows={6}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          spellCheck={false}
          className="w-full p-2.5 text-xs font-mono border border-slate-300 rounded-md bg-slate-50"
        />
      </div>

      {formError && <p className="text-xs text-red-700">{formError}</p>}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
        >
          Save Eval
        </button>
      </div>
    </form>
  );
}
