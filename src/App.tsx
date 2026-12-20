import { useEffect, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileCode2,
  FlaskConical,
  GitBranch,
  Menu,
  TerminalSquare,
  X,
} from 'lucide-react';
import type {
  ApprovalRecord,
  ContentRectifyOutput,
  PipelineRun,
} from '../shared/specs.ts';
import type { EvalCase, EvalRunResult } from '../shared/evals.ts';
import {
  createSampleApprovalRecords,
  loadApprovals,
  loadCompareResults,
  loadCustomEvals,
  loadEvalResults,
  loadRuns,
  makeId,
  saveApprovals,
  saveCompareResults,
  saveCustomEvals,
  saveEvalResults,
  saveRuns,
} from './lib/storage.ts';
import { PipelineView } from './components/PipelineView.tsx';
import { ApprovalsView } from './components/ApprovalsView.tsx';
import { AgentsView } from './components/AgentsView.tsx';
import { EvalsView } from './components/EvalsView.tsx';
import { SpecsView, exportSpecsBundle } from './components/SpecsView.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';

type NavView = 'pipeline' | 'approvals' | 'agents' | 'evals' | 'specs';

const NAV_ITEMS: Array<{ id: NavView; label: string; icon: typeof GitBranch }> = [
  { id: 'pipeline', label: 'Pipeline', icon: GitBranch },
  { id: 'approvals', label: 'Approvals', icon: CheckSquare },
  { id: 'agents', label: 'Agents', icon: TerminalSquare },
  { id: 'evals', label: 'Evals', icon: FlaskConical },
  { id: 'specs', label: 'Specs', icon: FileCode2 },
];

export default function App() {
  const [view, setView] = useState<NavView>('pipeline');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [runs, setRuns] = useState<PipelineRun[]>(() => loadRuns());
  const [approvals, setApprovals] = useState<ApprovalRecord[]>(() => loadApprovals());
  const [customEvals, setCustomEvals] = useState<EvalCase[]>(() => loadCustomEvals());
  const [evalResults, setEvalResults] = useState<Record<string, EvalRunResult>>(() => loadEvalResults());
  const [compareResults, setCompareResults] = useState<Record<string, Record<string, EvalRunResult>>>(
    () => loadCompareResults()
  );

  useEffect(() => saveRuns(runs), [runs]);
  useEffect(() => saveApprovals(approvals), [approvals]);
  useEffect(() => saveCustomEvals(customEvals), [customEvals]);
  useEffect(() => saveEvalResults(evalResults), [evalResults]);
  useEffect(() => saveCompareResults(compareResults), [compareResults]);

  const handleSaveRun = (updated: PipelineRun) => {
    setRuns((prev) => {
      const exists = prev.some((r) => r.id === updated.id);
      if (exists) {
        return prev.map((r) => (r.id === updated.id ? updated : r));
      }
      return [updated, ...prev];
    });
  };

  const handleQueueActions = (run: PipelineRun, plan: ContentRectifyOutput) => {
    const now = new Date().toISOString();
    const records: ApprovalRecord[] = plan.actions.map((action) => ({
      id: makeId('apr'),
      createdAt: now,
      runLabel: run.userRequest.slice(0, 90) || 'Pipeline run',
      handoffId: run.lastHandoff?.handoff_id ?? 'unknown',
      targetDomain: run.targetDomain || null,
      action,
      searchReport: run.lastSearchReport,
      state: 'pending',
      reviewerNote: '',
      reviewedAt: null,
      lastVerification: null,
    }));
    setApprovals((prev) => [...records, ...prev]);
    handleSaveRun({ ...run, actionsQueued: true });
  };

  const handleUpdateApproval = (record: ApprovalRecord) => {
    setApprovals((prev) => prev.map((a) => (a.id === record.id ? record : a)));
  };

  const handleDeleteApproval = (id: string) => {
    setApprovals((prev) => prev.filter((a) => a.id !== id));
  };

  const handleLoadSampleApprovals = () => {
    setApprovals((prev) => [...createSampleApprovalRecords(), ...prev]);
  };

  const handleSaveEvalResults = (results: EvalRunResult[]) => {
    setEvalResults((prev) => {
      const next = { ...prev };
      for (const r of results) {
        next[r.evalId] = r;
      }
      return next;
    });
  };

  const handleSaveCompareResult = (evalId: string, outcomes: EvalRunResult[]) => {
    setCompareResults((prev) => {
      const existing = { ...(prev[evalId] ?? {}) };
      for (const out of outcomes) {
        existing[out.model] = out;
      }
      return { ...prev, [evalId]: existing };
    });
  };

  const pendingApprovals = approvals.filter((a) => a.state === 'pending').length;

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === view)?.label ?? 'Pipeline';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-white border-r border-slate-200 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Rectify Studio
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setView(item.id);
                  setMobileNavOpen(false);
                }}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-100 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'approvals' && pendingApprovals > 0 && (
                  <span className="text-xs font-mono tabular-nums text-amber-700">
                    {pendingApprovals}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-slate-200 text-xs text-slate-500 space-y-3">
          <PWAInstallButton />
          <div className="space-y-1">
            <p className="font-medium text-slate-700">Three-agent contract</p>
            <p className="leading-relaxed">
              Orchestrator → Search / Process → Content-Rectify
            </p>
          </div>
        </div>
      </aside>

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <p className="text-sm text-slate-500 truncate whitespace-nowrap">
              <span>Workspace</span>
              <span aria-hidden="true" className="mx-2 text-slate-300">/</span>
              <span className="font-medium text-slate-900">{activeNavLabel}</span>
            </p>
          </div>

          <div className="flex items-center shrink-0">
            {view === 'specs' ? (
              <button
                type="button"
                onClick={exportSpecsBundle}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Bundle</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={exportSpecsBundle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export JSON</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {view === 'pipeline' && (
            <PipelineView
              runs={runs}
              onSaveRun={handleSaveRun}
              onQueueActions={handleQueueActions}
              onOpenApprovals={() => setView('approvals')}
            />
          )}
          {view === 'approvals' && (
            <ApprovalsView
              approvals={approvals}
              onUpdateApproval={handleUpdateApproval}
              onDeleteApproval={handleDeleteApproval}
              onLoadSample={handleLoadSampleApprovals}
              onGoToPipeline={() => setView('pipeline')}
            />
          )}
          {view === 'agents' && <AgentsView />}
          {view === 'evals' && (
            <EvalsView
              customEvals={customEvals}
              evalResults={evalResults}
              compareResults={compareResults}
              onAddCustomEval={(ev) => setCustomEvals((prev) => [...prev, ev])}
              onDeleteCustomEval={(id) => setCustomEvals((prev) => prev.filter((e) => e.id !== id))}
              onSaveEvalResults={handleSaveEvalResults}
              onSaveCompareResult={handleSaveCompareResult}
            />
          )}
          {view === 'specs' && <SpecsView />}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
