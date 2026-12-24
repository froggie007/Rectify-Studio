import { useEffect, useState } from 'react';
import {
  BarChart3,
  CheckSquare,
  Compass,
  Download,
  FileCode2,
  FlaskConical,
  GitBranch,
  Moon,
  Sun,
  TerminalSquare,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  TrendingUp,
  HelpCircle,
  Sliders,
  ChevronDown,
  ChevronUp,
  Eye,
  BookOpen,
  MapPin,
  Plug,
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
import { PreviewView } from './components/PreviewView.tsx';
import { AgentsView } from './components/AgentsView.tsx';
import { EvalsView } from './components/EvalsView.tsx';
import { SpecsView, exportSpecsBundle } from './components/SpecsView.tsx';
import { VisibilityCheckView } from './components/VisibilityCheckView.tsx';
import { RectifyGuide } from './components/RectifyGuide.tsx';
import { WelcomeTour } from './components/WelcomeTour.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { HelpView } from './components/HelpView.tsx';
import { BusinessMemoryView } from './components/BusinessMemoryView.tsx';
import { LocalPagesView } from './components/LocalPagesView.tsx';
import { ConnectAppsView } from './components/ConnectAppsView.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';

type NavView = 'home' | 'pipeline' | 'local_pages' | 'visibility' | 'memory' | 'approvals' | 'preview' | 'agents' | 'evals' | 'specs' | 'connect_apps' | 'help';

const PRIMARY_NAV: Array<{ id: NavView; label: string; icon: typeof GitBranch }> = [
  { id: 'pipeline', label: 'Create content', icon: GitBranch },
  { id: 'local_pages', label: 'Local pages', icon: MapPin },
  { id: 'visibility', label: 'AI Visibility Check', icon: TrendingUp },
  { id: 'memory', label: 'Business memory', icon: BookOpen },
  { id: 'approvals', label: 'Review and approve', icon: CheckSquare },
  { id: 'preview', label: 'Preview', icon: Eye },
];

const ADVANCED_NAV: Array<{ id: NavView; label: string; icon: typeof GitBranch }> = [
  { id: 'connect_apps', label: 'Connect other apps', icon: Plug },
  { id: 'agents', label: 'How the AI works', icon: TerminalSquare },
  { id: 'evals', label: 'Quality checks', icon: FlaskConical },
  { id: 'specs', label: 'Technical details', icon: FileCode2 },
];

export default function App() {
  const [view, setView] = useState<NavView>('home');
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Accessibility state
  const [showWelcomeTour, setShowWelcomeTour] = useState<boolean>(() => {
    return !localStorage.getItem('rectify_tour_completed');
  });
  const [showSettings, setShowSettings] = useState(false);
  const [providerVersion, setProviderVersion] = useState(0);
  const [textSize, setTextSize] = useState<'normal' | 'large' | 'xlarge'>('normal');
  const [highContrast, setHighContrast] = useState(false);

  const [runs, setRuns] = useState<PipelineRun[]>(() => loadRuns());
  const [approvals, setApprovals] = useState<ApprovalRecord[]>(() => loadApprovals());
  const [customEvals, setCustomEvals] = useState<EvalCase[]>(() => loadCustomEvals());
  const [evalResults, setEvalResults] = useState<Record<string, EvalRunResult>>(() => loadEvalResults());
  const [compareResults, setCompareResults] = useState<Record<string, Record<string, EvalRunResult>>>(
    () => loadCompareResults()
  );

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    if (highContrast) {
      document.documentElement.classList.add('contrast-more');
    } else {
      document.documentElement.classList.remove('contrast-more');
    }
  }, [highContrast]);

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

  const handleQueueLocalPages = (records: ApprovalRecord[]) => {
    setApprovals((prev) => [...records, ...prev]);
  };

  const handleUpdateApproval = (record: ApprovalRecord) => {
    setApprovals((prev) => prev.map((a) => (a.id === record.id ? record : a)));
  };

  const handleDeleteApproval = (id: string) => {
    if (window.confirm('Delete this? You cannot get it back.')) {
      setApprovals((prev) => prev.filter((a) => a.id !== id));
    }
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

  return (
    <div className={`min-h-screen flex flex-col bg-[#fafaf9] dark:bg-slate-950 text-stone-900 dark:text-stone-100 transition-colors ${highContrast ? 'contrast-125' : ''}`}>
      {/* Top Navigation / Header */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-stone-200 dark:border-stone-800 h-16 px-4 sm:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setView('home')}
            className="flex items-center gap-2.5 text-left group"
            aria-label="Rectify Studio Home"
          >
            <div className="w-9 h-9 rounded-xl bg-teal-700 dark:bg-teal-600 flex items-center justify-center text-white shadow-md group-hover:scale-105 transition-transform">
              <Compass className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <span className="font-display text-lg font-bold tracking-tight text-teal-800 dark:text-teal-400 block leading-tight">
                Rectify Studio
              </span>
              <span className="text-[11px] text-stone-500 dark:text-stone-400 block">AI Search Optimization</span>
            </div>
          </button>
        </div>

        {/* Desktop Nav Items */}
        <nav aria-label="Desktop workspace navigation" className="hidden lg:flex items-center gap-1 bg-stone-100 dark:bg-stone-800/60 p-1 rounded-xl">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-all ${
                  active
                    ? 'bg-white dark:bg-stone-700 text-teal-800 dark:text-teal-300 shadow-xs font-semibold'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.id === 'approvals' && pendingApprovals > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-xs font-mono font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 rounded-full">
                    {pendingApprovals}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setView('help')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-all ${
              view === 'help'
                ? 'bg-white dark:bg-stone-700 text-teal-800 dark:text-teal-300 shadow-xs font-semibold'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
            }`}
          >
            <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Help</span>
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              aria-expanded={advancedOpen}
              aria-haspopup="menu"
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-all ${
                ADVANCED_NAV.some((item) => item.id === view)
                  ? 'bg-white dark:bg-stone-700 text-teal-800 dark:text-teal-300 shadow-xs font-semibold'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              <span>Advanced</span>
              {advancedOpen ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
            {advancedOpen && (
              <div
                role="menu"
                aria-label="Advanced pages"
                className="absolute right-0 top-full mt-2 w-52 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 shadow-xl p-1.5 z-50"
              >
                {ADVANCED_NAV.map((adv) => {
                  const Icon = adv.icon;
                  const active = view === adv.id;
                  return (
                    <button
                      key={adv.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setView(adv.id);
                        setAdvancedOpen(false);
                      }}
                      className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors text-left ${
                        active
                          ? 'bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 font-semibold'
                          : 'text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{adv.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </nav>

        {/* Right actions: Settings, Dark mode toggle & export */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            aria-label="Open accessibility settings"
            className="p-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
            title="Accessibility Settings"
          >
            <Sliders className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            aria-label="Toggle dark mode"
            className="p-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-stone-600" />}
          </button>

          <button
            type="button"
            onClick={exportSpecsBundle}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 pb-24 lg:pb-12 max-w-[1440px] w-full mx-auto px-4 sm:px-8 pt-6">
        {view === 'home' && (
          <div className="max-w-4xl mx-auto py-16 sm:py-28 text-center space-y-8">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-xs font-semibold">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Autonomous Multi-Agent AEO Workbench</span>
            </div>

            <h1 className="font-display text-4xl sm:text-6xl font-bold tracking-tight text-stone-900 dark:text-stone-100 max-w-3xl mx-auto leading-tight">
              Get recommended by AI search tools, without paying for expensive marketing software.
            </h1>

            <div className="pt-6 flex justify-center">
              <button
                type="button"
                onClick={() => setView('pipeline')}
                aria-label="Get started with Rectify Studio"
                className="btn-accent text-lg px-12 py-4 shadow-xl shadow-orange-500/25"
              >
                <span>Get started</span>
                <ArrowRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="pt-16 grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
              <div className="card-rounded p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300 flex items-center justify-center font-bold">
                  01
                </div>
                <h3 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">AI Visibility Check</h3>
                <p className="text-stone-600 dark:text-stone-400 text-sm leading-relaxed">
                  Answer 6 easy questions and instantly get a budget-aware scorecard across 5 critical AI search areas.
                </p>
              </div>

              <div className="card-rounded p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300 flex items-center justify-center font-bold">
                  02
                </div>
                <h3 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">Search &amp; Process</h3>
                <p className="text-stone-600 dark:text-stone-400 text-sm leading-relaxed">
                  Queries self-hosted search and safely fetches web pages using SSRF-guarded Chromium headless tools.
                </p>
              </div>

              <div className="card-rounded p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300 flex items-center justify-center font-bold">
                  03
                </div>
                <h3 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">Content Rectify</h3>
                <p className="text-stone-600 dark:text-stone-400 text-sm leading-relaxed">
                  Synthesizes factual citations and produces verified correction tasks for your human approval gate.
                </p>
              </div>
            </div>
          </div>
        )}

        {view === 'pipeline' && (
          <PipelineView
            runs={runs}
            onSaveRun={handleSaveRun}
            onQueueActions={handleQueueActions}
            onOpenApprovals={() => setView('approvals')}
            onOpenPreview={(id) => {
              setPreviewItemId(id);
              setView('preview');
            }}
            onOpenMemory={() => setView('memory')}
            onOpenSettings={() => setShowSettings(true)}
            providerVersion={providerVersion}
          />
        )}
        {view === 'local_pages' && (
          <LocalPagesView
            onQueueLocalPages={handleQueueLocalPages}
            onOpenApprovals={() => setView('approvals')}
            onOpenSettings={() => setShowSettings(true)}
            providerVersion={providerVersion}
          />
        )}
        {view === 'visibility' && (
          <VisibilityCheckView
            onFixForMe={() => {
              setView('pipeline');
            }}
            onOpenMemory={() => setView('memory')}
            onOpenSettings={() => setShowSettings(true)}
            providerVersion={providerVersion}
          />
        )}
        {view === 'memory' && <BusinessMemoryView />}
        {view === 'approvals' && (
          <ApprovalsView
            approvals={approvals}
            onUpdateApproval={handleUpdateApproval}
            onDeleteApproval={handleDeleteApproval}
            onLoadSample={handleLoadSampleApprovals}
            onGoToPipeline={() => setView('pipeline')}
            onOpenPreview={(id) => {
              setPreviewItemId(id);
              setView('preview');
            }}
          />
        )}
        {view === 'preview' && (
          <PreviewView
            approvals={approvals}
            runs={runs}
            initialItemId={previewItemId}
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
        {view === 'connect_apps' && <ConnectAppsView />}
        {view === 'help' && <HelpView />}
      </main>

      {/* Mobile / Compact Bottom Tab Bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 lg:hidden px-2 py-2 flex items-center justify-around" role="navigation" aria-label="Mobile Navigation">
        <button
          type="button"
          onClick={() => setView('home')}
          className={`flex flex-col items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-xl transition-colors ${
            view === 'home' ? 'text-teal-700 dark:text-teal-400 font-bold' : 'text-stone-500 dark:text-stone-400'
          }`}
          aria-label="Home"
        >
          <Compass className="w-5 h-5" aria-hidden="true" />
          <span>Home</span>
        </button>
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={`relative flex flex-col items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-xl transition-colors ${
                active ? 'text-teal-700 dark:text-teal-400 font-bold' : 'text-stone-500 dark:text-stone-400'
              }`}
              aria-label={item.label}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span className="truncate max-w-[64px]">
                {item.id === 'pipeline'
                  ? 'Create'
                  : item.id === 'local_pages'
                  ? 'Local'
                  : item.id === 'visibility'
                  ? 'Visibility'
                  : item.id === 'memory'
                  ? 'Memory'
                  : item.id === 'approvals'
                  ? 'Review'
                  : item.id === 'preview'
                  ? 'Preview'
                  : item.label}
              </span>
              {item.id === 'approvals' && pendingApprovals > 0 && (
                <span className="absolute top-0.5 right-2 w-4 h-4 text-[10px] font-mono font-bold bg-amber-500 text-white rounded-full flex items-center justify-center">
                  {pendingApprovals}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <OfflineIndicator />
      <RectifyGuide
        currentView={view}
        onNavigate={(v) => setView(v as NavView)}
        onAutofillForm={(fields) => {
          if (fields.view) setView(fields.view as NavView);
        }}
      />

      {/* Desktop Sidebar / Advanced Accordion (Optional or Specs / Agents / Evals) */}
      <div className="hidden">
        {ADVANCED_NAV.map((adv) => {
          if (view === adv.id) {
            // keep accessible
          }
          return null;
        })}
      </div>

      {showWelcomeTour && (
        <WelcomeTour
          onComplete={() => {
            localStorage.setItem('rectify_tour_completed', 'true');
            setShowWelcomeTour(false);
          }}
        />
      )}

      <SettingsModal
        isOpen={showSettings}
        onClose={() => {
          setShowSettings(false);
          setProviderVersion((v) => v + 1);
        }}
        textSize={textSize}
        setTextSize={setTextSize}
        highContrast={highContrast}
        setHighContrast={setHighContrast}
        onReplayTour={() => setShowWelcomeTour(true)}
        onProviderChange={() => setProviderVersion((v) => v + 1)}
      />
    </div>
  );
}
