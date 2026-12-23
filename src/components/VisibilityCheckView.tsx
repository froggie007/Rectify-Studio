import { useState, useEffect } from 'react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  HelpCircle,
  Loader2,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { DEFAULT_MODEL } from '../../shared/specs.ts';
import type { AiProvider, SearchProcessOutput } from '../../shared/specs.ts';
import { apiEvaluateVisibility, apiRunAgent } from '../lib/api.ts';
import type { VisibilityMentionReport } from '../lib/api.ts';
import { makeId } from '../lib/storage.ts';

export type BudgetChoice = 'Nothing' | 'Under $50' | '$50 to $500' | 'More than $500';

export interface VisibilityCheckInput {
  businessName?: string;
  country?: string;
  whatSells: string;
  customers: string;
  website: string;
  topQuestions: string;
  channels: string;
  budget: BudgetChoice;
}

export interface VisibilityAreaResult {
  id: number;
  title: string;
  status: 'green' | 'yellow' | 'red' | 'not_enough_info';
  reason: string;
  nextSteps: Array<{
    text: string;
    tier: 'Free' | 'Low cost' | 'Paid';
    time: string;
  }>;
  sources: Array<{ url: string; claim: string }>;
}

export interface VisibilityCheckRecord {
  id: string;
  createdAt: string;
  input: VisibilityCheckInput;
  overallScore: number;
  areas: VisibilityAreaResult[];
  summary: string;
  provider?: AiProvider;
  mentionReport?: VisibilityMentionReport;
}

const STORAGE_KEY = 'rectify_visibility_history';

export function loadVisibilityHistory(): VisibilityCheckRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveVisibilityHistory(records: VisibilityCheckRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {}
}

export function VisibilityCheckView({
  onFixForMe,
}: {
  onFixForMe: (request: string, domain: string) => void;
}) {
  const [step, setStep] = useState<number>(1);
  const [businessName, setBusinessName] = useState('');
  const [country, setCountry] = useState('');
  const [whatSells, setWhatSells] = useState('');
  const [customers, setCustomers] = useState('');
  const [website, setWebsite] = useState('');
  const [topQuestions, setTopQuestions] = useState('');
  const [channels, setChannels] = useState('');
  const [budget, setBudget] = useState<BudgetChoice>('Nothing');

  const [history, setHistory] = useState<VisibilityCheckRecord[]>(() => loadVisibilityHistory());
  const [activeRecord, setActiveRecord] = useState<VisibilityCheckRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const [isExample, setIsExample] = useState(false);
  const [exampleBanner, setExampleBanner] = useState<string | null>(null);

  useEffect(() => {
    saveVisibilityHistory(history);
  }, [history]);

  const parseCustomerQuestions = (raw: string, region: string): string[] => {
    const cleanRegion = region.trim();
    const regionLower = cleanRegion.toLowerCase();
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\d+[\.\)]\s*/, '').replace(/^\s*[-*•]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3)
      .map((q) => {
        if (cleanRegion && !q.toLowerCase().includes(regionLower)) {
          return `${q} in ${cleanRegion}`;
        }
        return q;
      });
  };

  const handleFillExample = () => {
    setBusinessName('Example Co');
    setCountry('Canada');
    setWhatSells('Sample product or service for small business customers (example only)');
    setCustomers('Sample customers looking for reliable service in Canada');
    setWebsite('example.com');
    setTopQuestions(
      'Where can I buy this type of product?\nWhat is the best provider for small businesses?\nHow much does this service usually cost?'
    );
    setChannels('Search engines, directory listings, social media');
    setBudget('Under $50');
    setError(null);
    setIsExample(true);
    setExampleBanner('Example filled in. You can change anything before you start.');
    setStep(1);
  };

  const handleClearForm = () => {
    setBusinessName('');
    setCountry('');
    setWhatSells('');
    setCustomers('');
    setWebsite('');
    setTopQuestions('');
    setChannels('');
    setBudget('Nothing');
    setError(null);
    setIsExample(false);
    setExampleBanner(null);
  };

  const handleRunCheck = async () => {
    if (!businessName.trim()) {
      setError('Please enter your business name.');
      return;
    }
    if (!whatSells.trim()) {
      setError('Please describe what your startup sells.');
      return;
    }

    const questionQueries = parseCustomerQuestions(topQuestions, country);
    const brandQuery = website.trim()
      ? `${businessName.trim()} ${website.trim()}`
      : businessName.trim();
    const searchQueries =
      questionQueries.length > 0
        ? [...questionQueries, brandQuery]
        : [
            country.trim()
              ? `best ${whatSells.trim()} in ${country.trim()}`
              : `best ${whatSells.trim()}`,
            brandQuery,
          ];

    setStep(3); // Working on it
    setBusy(true);
    setBusyLabel('Searching AI search engines & evaluating visibility...');
    setError(null);

    const query = `Test whether "${businessName.trim()}"${website.trim() ? ` (${website.trim()})` : ''} appears when customers ask these real questions${country.trim() ? ` in ${country.trim()}` : ''}: ${searchQueries.join(' | ')}. For each customer question, list which businesses or websites are recommended or cited in the findings.`;
    const runtimeInput = {
      handoff: {
        handoff_id: makeId('ho'),
        from_agent: 'orchestrator',
        to_agent: 'search_process',
        task: query,
        context: {
          target_domain: website.trim() || null,
          queries: searchQueries,
          constraints: [
            'recency 2026',
            'startup budget',
            'For each customer question, include which businesses or websites are recommended or cited, and note exact URLs and verbatim quotes.',
          ],
        },
        expected_output: 'search_report',
        requires_approval: false,
      },
    };

    try {
      const spResult = await apiRunAgent<SearchProcessOutput>({
        agentId: 'search_process',
        model: DEFAULT_MODEL,
        runtimeInput,
        toolMode: 'live',
      });

      const searchReport = spResult.valid ? spResult.parsed : null;
      const findings = searchReport?.findings ?? [];

      setBusyLabel('Evaluating the 5 visibility areas...');

      // Rate findings with Puter first (when enabled/available), falling back to Gemini automatically.
      const checkInput: VisibilityCheckInput = {
        businessName: businessName.trim(),
        country: country.trim(),
        whatSells,
        customers,
        website,
        topQuestions,
        channels,
        budget,
      };
      const evalData = await apiEvaluateVisibility<VisibilityAreaResult>(
        checkInput as unknown as Record<string, unknown>,
        findings
      );
      const areas: VisibilityAreaResult[] = Array.isArray(evalData.areas) ? evalData.areas : [];

      const greenCount = areas.filter((a) => a.status === 'green').length;
      const yellowCount = areas.filter((a) => a.status === 'yellow').length;
      const overallScore = Math.round(((greenCount * 100 + yellowCount * 60) / (areas.length || 5)));

      const newRecord: VisibilityCheckRecord = {
        id: makeId('vis'),
        createdAt: new Date().toISOString(),
        input: checkInput,
        overallScore,
        areas,
        summary: searchReport?.summary || 'Completed AI visibility audit.',
        provider: evalData.provider,
        mentionReport: evalData.mentionReport,
      };

      setHistory((prev) => [newRecord, ...prev]);
      setActiveRecord(newRecord);
      setConfirmationMessage('Done! Visibility check completed successfully.');
      setTimeout(() => setConfirmationMessage(null), 3500);
      setStep(4); // Results view
    } catch (err) {
      const msg = err instanceof Error && err.message.includes('free checks')
        ? err.message
        : 'We couldn’t complete the visibility audit right now. Please check your website address and try again.';
      setError(msg);
      setStep(2);
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleDownloadReport = () => {
    if (!activeRecord) return;
    const blob = new Blob([JSON.stringify(activeRecord, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-visibility-report-${activeRecord.input.website || 'startup'}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 text-xs font-semibold border border-teal-200 dark:border-teal-800">
              <BarChart3 className="w-3.5 h-3.5" />
              <span>AI Visibility Check</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100">
              Find marketing gaps for your small business
            </h1>
            <p className="text-stone-600 dark:text-stone-400 text-sm max-w-2xl">
              Answer 6 easy questions to audit how AI search engines and customers perceive your startup, with recommendations tailored to your monthly budget.
            </p>
          </div>

          {(step === 1 || step === 2) && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleFillExample}
                aria-label="Fill sample startup example into the form"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Fill sample startup</span>
              </button>
              <button
                type="button"
                onClick={handleClearForm}
                aria-label="Clear form fields"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear form</span>
              </button>
            </div>
          )}
        </div>

        {/* Step tabs / history selector */}
        {history.length > 0 && step === 1 && (
          <div className="pt-4 border-t border-stone-200 dark:border-stone-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-stone-700 dark:text-stone-300">Past audits ({history.length}):</span>
            <div className="flex flex-wrap gap-2">
              {history.slice(0, 3).map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  aria-label={`Open past audit for ${rec.input.businessName || rec.input.website || 'Audit'} (${rec.overallScore}%)`}
                  onClick={() => {
                    setActiveRecord(rec);
                    setStep(4);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-teal-50 hover:text-teal-800 transition-colors font-mono"
                >
                  {rec.input.website || 'Audit'} ({rec.overallScore}%)
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Step 1: The 6 Questions Wizard */}
      {step === 1 && (
        <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
                Tell us about your business (6 quick questions)
              </h2>
              {isExample && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                  Example only
                </span>
              )}
            </div>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Every recommendation will respect your budget constraint.
            </p>
          </div>

          {exampleBanner && (
            <div
              role="status"
              aria-live="polite"
              className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-sm font-medium"
            >
              {exampleBanner}
            </div>
          )}

          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="vis-business-name" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  Business name <span className="text-red-600">*</span>
                </label>
                <input
                  id="vis-business-name"
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g. TaskPulse"
                  className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="vis-country" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  Country or region you sell in
                </label>
                <input
                  id="vis-country"
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="e.g. Canada"
                  className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vis-sells" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                1. What does your startup sell?
              </label>
              <input
                id="vis-sells"
                type="text"
                value={whatSells}
                onChange={(e) => setWhatSells(e.target.value)}
                placeholder="e.g. Simple Kanban project management software"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vis-customers" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                2. Who are your customers?
              </label>
              <input
                id="vis-customers"
                type="text"
                value={customers}
                onChange={(e) => setCustomers(e.target.value)}
                placeholder="e.g. Early-stage founders and remote engineering leads"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vis-website" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                3. What is your website address? (optional)
              </label>
              <input
                id="vis-website"
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="e.g. taskpulse.io"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vis-questions" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                4. What questions do customers ask? (one per line, up to 3)
              </label>
              <textarea
                id="vis-questions"
                rows={3}
                value={topQuestions}
                onChange={(e) => setTopQuestions(e.target.value)}
                placeholder={'where can I buy nano silver\nbest nano silver brand in Canada\nis nano silver safe for skin care'}
                className="w-full px-4 py-3 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 resize-y"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="vis-channels" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                5. Where do you promote yourself today?
              </label>
              <input
                id="vis-channels"
                type="text"
                value={channels}
                onChange={(e) => setChannels(e.target.value)}
                placeholder="e.g. Product Hunt, Twitter/X, GitHub"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                6. What is your monthly marketing budget?
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['Nothing', 'Under $50', '$50 to $500', 'More than $500'] as BudgetChoice[]).map((b) => (
                  <button
                    key={b}
                    type="button"
                    aria-label={`Set monthly marketing budget to ${b}`}
                    aria-pressed={budget === b}
                    onClick={() => setBudget(b)}
                    className={`px-4 py-3 text-xs sm:text-sm font-semibold rounded-xl border transition-all ${
                      budget === b
                        ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 shadow-xs'
                        : 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 bg-white dark:bg-stone-800 hover:border-stone-400'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {error && (
            <div className="p-4 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-800 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="pt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-label="Fill Example into the form"
                onClick={handleFillExample}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-teal-600" aria-hidden="true" />
                <span>Fill Example</span>
              </button>
              <button
                type="button"
                aria-label="Clear form fields"
                onClick={handleClearForm}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear form</span>
              </button>
            </div>

            <button
              type="button"
              aria-label="Run AI Visibility Check"
              onClick={handleRunCheck}
              className="btn-accent"
            >
              <span>Run AI Visibility Check</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Working on it */}
      {step === 3 && (
        <div className="card-rounded p-16 text-center space-y-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
          <div className="w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center mx-auto shadow-sm">
            <Loader2 className="w-8 h-8 animate-spin" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
              {busyLabel || 'Checking your AI search footprint...'}
            </h2>
            <p className="text-stone-600 dark:text-stone-400 text-sm max-w-md mx-auto">
              Analyzing real search findings, evaluating citations with Gemini, and tailoring recommendations to your {budget} monthly budget.
            </p>
          </div>
        </div>
      )}

      {/* Step 4: Scorecard & Results */}
      {step === 4 && activeRecord && (
        <div className="space-y-6">
          {confirmationMessage && (
            <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/80 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-sm font-semibold">
              {confirmationMessage}
            </div>
          )}

          <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                  Estimated Visibility Score
                </span>
                <div className="flex flex-wrap items-baseline gap-3">
                  <span className="font-display text-4xl sm:text-5xl font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                    {activeRecord.overallScore}%
                  </span>
                  <span className="text-sm text-stone-500 dark:text-stone-400">
                    Budget tier: <strong className="text-stone-800 dark:text-stone-200">{activeRecord.input.budget}</strong>
                  </span>
                  {activeRecord.provider && (
                    <span className="text-xs font-medium text-teal-800 dark:text-teal-300">
                      {activeRecord.provider === 'puter' ? 'Answered with Puter' : 'Answered with Gemini'}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Download AI visibility report as JSON"
                  onClick={handleDownloadReport}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Download report</span>
                </button>
                <button
                  type="button"
                  aria-label="Start a new visibility check"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl bg-teal-700 hover:bg-teal-800 text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>New check</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-stone-500 dark:text-stone-400 italic">
              Note: This result is an estimate based on public search results, not a full inspection of the website.
            </p>
          </div>

          {/* Customer Question Results Table */}
          {activeRecord.mentionReport && activeRecord.mentionReport.questionResults.length > 0 && (
            <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
              <h2 className="font-display font-bold text-stone-900 dark:text-stone-100 text-lg">
                Customer Question Results
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400">
                      <th className="py-2 pr-4 font-semibold">Customer question</th>
                      <th className="py-2 px-4 font-semibold whitespace-nowrap">Result</th>
                      <th className="py-2 pl-4 font-semibold">Recommended instead</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                    {activeRecord.mentionReport.questionResults.map((qr, idx) => {
                      const outcome = qr.outcome ?? (qr.appeared ? 'appeared' : 'not_found');
                      const statusLabel =
                        outcome === 'appeared'
                          ? 'You appear'
                          : outcome === 'own_site_only'
                            ? 'Only on your own website'
                            : 'You do not appear';
                      const statusColor =
                        outcome === 'appeared'
                          ? 'text-green-700 dark:text-green-400'
                          : outcome === 'own_site_only'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-red-700 dark:text-red-400';

                      return (
                        <tr key={idx}>
                          <td className="py-3 pr-4 text-stone-900 dark:text-stone-100 align-top">
                            {qr.question}
                          </td>
                          <td className="py-3 px-4 align-top whitespace-nowrap">
                            <span className={`inline-block font-semibold ${statusColor}`}>
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-3 pl-4 text-stone-700 dark:text-stone-300 align-top">
                            <span className="font-medium text-stone-500 dark:text-stone-400">Recommended instead: </span>
                            {qr.recommendedInstead.length > 0
                              ? qr.recommendedInstead.join(', ')
                              : 'None noted'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 italic">
                Based on Gemini with Google Search. Google's own AI answers may differ.
              </p>
            </div>
          )}

          {/* 5 Area Results Scorecard */}
          <div className="space-y-4">
            <h2 className="font-display font-bold text-stone-900 dark:text-stone-100 text-lg">
              Audit Breakdown ({activeRecord.areas.length} Areas)
            </h2>

            {activeRecord.areas.map((area) => {
              const statusBg =
                area.status === 'green'
                  ? 'bg-green-50 text-green-800 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800'
                  : area.status === 'yellow'
                    ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                    : area.status === 'red'
                      ? 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
                      : 'bg-stone-100 text-stone-700 border-stone-300 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700';

              const badgeText =
                area.status === 'green'
                  ? 'Good'
                  : area.status === 'yellow'
                    ? 'Needs Work'
                    : area.status === 'red'
                      ? 'Critical Gap'
                      : 'Not enough information';

              return (
                <div key={area.id} className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="w-7 h-7 rounded-xl bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-bold text-xs flex items-center justify-center">
                        0{area.id}
                      </span>
                      <h3 className="font-display font-bold text-stone-900 dark:text-stone-100 text-base">
                        {area.title}
                      </h3>
                    </div>
                    <span className={`px-3 py-1 rounded-full text-xs font-bold border ${statusBg}`}>
                      {badgeText}
                    </span>
                  </div>

                  <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">
                    {area.reason}
                  </p>

                  {area.status === 'not_enough_info' && (
                    <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-800/60 text-xs text-stone-500 italic">
                      Not enough information: provide more details or a valid website URL to evaluate this area.
                    </div>
                  )}

                  {/* Next steps */}
                  <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-stone-800">
                    <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Recommended Next Steps (Estimated):
                    </span>
                    <ul className="space-y-2">
                      {area.nextSteps.map((stepItem, i) => (
                        <li key={i} className="flex flex-wrap items-center justify-between gap-2 text-xs p-3 rounded-xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
                          <span className="text-stone-800 dark:text-stone-200 font-medium flex-1">
                            {stepItem.text}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                              stepItem.tier === 'Free'
                                ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                                : stepItem.tier === 'Low cost'
                                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                                  : 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300'
                            }`}>
                              {stepItem.tier}
                            </span>
                            <span className="inline-flex items-center gap-1 text-stone-500 dark:text-stone-400">
                              <Clock className="w-3 h-3" />
                              <span>{stepItem.time}</span>
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Sources if any */}
                  {area.sources.length > 0 && (
                    <div className="space-y-1.5 pt-1 text-xs">
                      <span className="font-semibold text-stone-500">Sources cited by Gemini:</span>
                      <ul className="space-y-1">
                        {area.sources.map((s, si) => (
                          <li key={si} className="flex items-center gap-1.5 font-mono text-[11px] text-teal-700 dark:text-teal-400">
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <a href={s.url} target="_blank" rel="noreferrer" className="hover:underline truncate">
                              {s.url} — {s.claim}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      aria-label={`Fix ${area.title} for me`}
                      onClick={() => onFixForMe(area.title + ': ' + area.reason, activeRecord.input.website)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Fix this for me</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
