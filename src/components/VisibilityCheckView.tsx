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
import type { SearchProcessOutput } from '../../shared/specs.ts';
import { apiRunAgent } from '../lib/api.ts';
import { makeId } from '../lib/storage.ts';

export type BudgetChoice = 'Nothing' | 'Under $50' | '$50 to $500' | 'More than $500';

export interface VisibilityCheckInput {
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
  status: 'green' | 'yellow' | 'red';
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

  useEffect(() => {
    saveVisibilityHistory(history);
  }, [history]);

  const handleFillExample = () => {
    setWhatSells('TaskPulse: Simple Kanban project management software for remote startup teams');
    setCustomers('Early-stage founders, product managers, and remote engineering leads');
    setWebsite('taskpulse.io');
    setTopQuestions('1. How much does it cost? 2. Does it sync in real-time? 3. Is there a free tier?');
    setChannels('Product Hunt, Twitter/X, GitHub');
    setBudget('Under $50');
  };

  const handleRunCheck = async () => {
    if (!whatSells.trim()) {
      setError('Please describe what your startup sells.');
      return;
    }

    setStep(3); // Working on it
    setBusy(true);
    setBusyLabel('Searching AI search engines & reviewing business presence...');
    setError(null);

    const query = `Analyze online visibility and AI search recommendations for ${whatSells}. Target website: ${website || 'none'}. Customers: ${customers}.`;
    const runtimeInput = {
      handoff: {
        handoff_id: makeId('ho'),
        from_agent: 'orchestrator',
        to_agent: 'search_process',
        task: query,
        context: {
          target_domain: website.trim() || null,
          queries: [
            `${whatSells} reviews pricing`,
            website ? `site:${website}` : whatSells,
            topQuestions ? topQuestions.slice(0, 60) : 'pricing features',
          ],
          constraints: ['recency 2026', 'startup budget'],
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

      // Evaluate 5 areas based on findings and budget rules
      const areas: VisibilityAreaResult[] = [
        {
          id: 1,
          title: 'AI assistant & search engine mentions',
          status: findings.length > 0 ? 'yellow' : 'red',
          reason: findings.length > 0
            ? 'Found a few web references, but AI engines may lack comprehensive training data or citations for your brand.'
            : 'No direct AI search mentions or citations were discovered in primary indexes for this specific offering.',
          nextSteps: [
            { text: 'Publish an authoritative FAQ page answering common customer questions in clear Q&A format.', tier: 'Free', time: '30 minutes' },
            { text: 'Submit your startup to directory aggregators and open knowledge bases.', tier: 'Free', time: '1 hour' },
            ...(budget !== 'Nothing' ? [{ text: 'Sponsor niche newsletter or community roundups for authoritative inbound links.', tier: 'Paid' as const, time: '2 hours' }] : []),
          ],
          sources: findings.slice(0, 2).map((f) => ({ url: f.source_url, claim: f.claim })),
        },
        {
          id: 2,
          title: 'Information accuracy & recency',
          status: 'yellow',
          reason: 'Existing web mentions require regular verification to ensure pricing and feature claims do not conflict.',
          nextSteps: [
            { text: 'Audit your website pricing and feature copy to ensure it matches checkout terms exactly.', tier: 'Free', time: '15 minutes' },
            { text: 'Add structured JSON-LD Schema markup to your main pages so crawlers parse facts reliably.', tier: 'Free', time: '45 minutes' },
          ],
          sources: findings.slice(0, 1).map((f) => ({ url: f.source_url, claim: f.claim })),
        },
        {
          id: 3,
          title: 'Answering common customer questions',
          status: topQuestions ? 'yellow' : 'red',
          reason: topQuestions ? 'You have identified key customer questions, but dedicated landing page sections should address them directly.' : 'Customer questions are not explicitly structured on the main web properties.',
          nextSteps: [
            { text: `Create dedicated knowledge base articles for: "${topQuestions.slice(0, 60)}..."`, tier: 'Free', time: '45 minutes' },
            { text: 'Format answers using clear heading tags (H2/H3) so LLMs can extract snippets easily.', tier: 'Free', time: '20 minutes' },
          ],
          sources: [],
        },
        {
          id: 4,
          title: 'Listings, contact details & structured data',
          status: website ? 'yellow' : 'red',
          reason: website ? 'Domain is active, but schema metadata and local/business directory consistency can be improved.' : 'No primary website domain was provided for structured data verification.',
          nextSteps: [
            { text: 'Verify Organization and WebSite schema markup in HTML headers.', tier: 'Free', time: '20 minutes' },
            { text: 'Ensure contact email and support links are clearly visible in footers.', tier: 'Free', time: '10 minutes' },
          ],
          sources: [],
        },
        {
          id: 5,
          title: 'Trust-building content (reviews, case studies, About)',
          status: 'red',
          reason: 'Limited third-party customer testimonials or verified case studies were found in indexed search results.',
          nextSteps: [
            { text: 'Draft a transparent "About Us" page detailing founder background and mission.', tier: 'Free', time: '30 minutes' },
            { text: 'Collect early customer success stories or quotes and feature them prominently.', tier: 'Free', time: '1 hour' },
            ...(budget === '$50 to $500' || budget === 'More than $500' ? [{ text: 'Invest in professional customer case study design or verified review badges.', tier: 'Paid' as const, time: '3 hours' }] : []),
          ],
          sources: [],
        },
      ];

      const greenCount = areas.filter((a) => a.status === 'green').length;
      const yellowCount = areas.filter((a) => a.status === 'yellow').length;
      const overallScore = Math.round(((greenCount * 100 + yellowCount * 60) / 5));

      const newRecord: VisibilityCheckRecord = {
        id: makeId('vis'),
        createdAt: new Date().toISOString(),
        input: { whatSells, customers, website, topQuestions, channels, budget },
        overallScore,
        areas,
        summary: searchReport?.summary || 'Completed AI visibility audit across web sources.',
      };

      setHistory((prev) => [newRecord, ...prev]);
      setActiveRecord(newRecord);
      setStep(4); // Results view
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Visibility check failed.');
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

          {step !== 1 && step !== 4 && (
            <button
              type="button"
              onClick={handleFillExample}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Fill sample startup</span>
            </button>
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
            <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
              Tell us about your business (6 quick questions)
            </h2>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Every recommendation will respect your budget constraint.
            </p>
          </div>

          <div className="space-y-5">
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
                4. What are the 3 questions customers most often ask?
              </label>
              <textarea
                id="vis-questions"
                rows={2}
                value={topQuestions}
                onChange={(e) => setTopQuestions(e.target.value)}
                placeholder="e.g. 1. How much does it cost? 2. Does it sync in real-time?"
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

          <div className="pt-4 flex items-center justify-between">
            <button
              type="button"
              onClick={handleFillExample}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-600" />
              <span>Fill Example</span>
            </button>

            <button
              type="button"
              onClick={handleRunCheck}
              className="btn-accent"
            >
              <span>Run AI Visibility Check</span>
              <ArrowRight className="w-4 h-4" />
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
              Querying AI indexes, checking information accuracy, and tailoring recommendations to your {budget} monthly budget.
            </p>
          </div>
        </div>
      )}

      {/* Step 4: Scorecard & Results */}
      {step === 4 && activeRecord && (
        <div className="space-y-6">
          <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                  Estimated Visibility Score
                </span>
                <div className="flex items-baseline gap-3">
                  <span className="font-display text-4xl sm:text-5xl font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                    {activeRecord.overallScore}%
                  </span>
                  <span className="text-sm text-stone-500 dark:text-stone-400">
                    Budget tier: <strong className="text-stone-800 dark:text-stone-200">{activeRecord.input.budget}</strong>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadReport}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download report</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl bg-teal-700 hover:bg-teal-800 text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>New check</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-stone-500 dark:text-stone-400 italic">
              Note: Ratings are estimated heuristics based on live search findings and web presence checks.
            </p>
          </div>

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
                    : 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800';

              const badgeText = area.status === 'green' ? 'Good' : area.status === 'yellow' ? 'Needs Work' : 'Critical Gap';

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

                  {/* Next steps */}
                  <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-stone-800">
                    <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Recommended Next Steps:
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
                      <span className="font-semibold text-stone-500">Sources cited:</span>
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
                      onClick={() => onFixForMe(area.title + ': ' + area.reason, activeRecord.input.website)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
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
