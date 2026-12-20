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
  status: 'green' | 'yellow' | 'red' | 'not_enough_info';
  reason: string;
  missingInfoNote?: string;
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
    setBusyLabel('Analyzing search findings and evaluating visibility...');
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

      // Helper to check if a finding mentions keywords
      const hasKeyword = (kw: string) => findings.some((f) => f.claim.toLowerCase().includes(kw) || f.quote.toLowerCase().includes(kw));

      // Build budget-filtered free-first next steps
      const getNextStepsForStatus = (st: 'green' | 'yellow' | 'red' | 'not_enough_info', areaType: number) => {
        const steps: Array<{ text: string; tier: 'Free' | 'Low cost' | 'Paid'; time: string }> = [];
        if (st === 'green') {
          steps.push({ text: 'Maintain current content updates and monitor monthly brand citations.', tier: 'Free', time: '15 minutes' });
        } else if (st === 'yellow' || st === 'red') {
          if (areaType === 1) {
            steps.push({ text: 'Publish structured FAQ and comparison pages so LLMs can cite your product features directly.', tier: 'Free', time: '30 minutes' });
            if (budget !== 'Nothing' && budget !== 'Under $50') {
              steps.push({ text: 'Sponsor targeted newsletter mentions or community directories.', tier: 'Paid', time: '1 hour' });
            }
          } else if (areaType === 2) {
            steps.push({ text: 'Audit pricing and feature pages to match actual terms precisely.', tier: 'Free', time: '15 minutes' });
            steps.push({ text: 'Add Schema.org JSON-LD markup to help crawlers verify factual recency.', tier: 'Free', time: '40 minutes' });
          } else if (areaType === 3) {
            steps.push({ text: 'Create dedicated help articles addressing common customer questions.', tier: 'Free', time: '45 minutes' });
          } else if (areaType === 4) {
            steps.push({ text: 'Include clear contact details and Organization schema in site footers.', tier: 'Free', time: '15 minutes' });
          } else {
            steps.push({ text: 'Add an "About Us" page with founder background and customer testimonials.', tier: 'Free', time: '30 minutes' });
            if (budget === 'More than $500') {
              steps.push({ text: 'Invest in verified customer case study production.', tier: 'Paid', time: '3 hours' });
            }
          }
        } else {
          // not_enough_info
          steps.push({ text: 'Provide a valid public website URL and detailed product description to enable full verification.', tier: 'Free', time: '5 minutes' });
        }
        return steps;
      };

      // 1. AI assistant & search engine mentions
      const area1Status = findings.length >= 2 ? 'green' : findings.length === 1 ? 'yellow' : website ? 'red' : 'not_enough_info';
      const area1Reason = findings.length >= 2
        ? `Found ${findings.length} direct web citations indicating active presence in search indexes.`
        : findings.length === 1
          ? `Found 1 web citation ("${findings[0].claim.slice(0, 60)}..."), suggesting limited AI search coverage.`
          : website
            ? 'No significant third-party search citations were found matching this exact offering.'
            : 'Not enough information provided (no website domain given) to verify AI assistant mentions.';

      // 2. Information accuracy & recency
      const area2Status = findings.length > 0 ? (hasKeyword('price') || hasKeyword('pricing') || hasKeyword('start') ? 'yellow' : 'green') : 'not_enough_info';
      const area2Reason = findings.length > 0
        ? `Evaluated ${findings.length} sources for factual recency. Pricing or feature claims require periodic alignment.`
        : 'Not enough information to verify information accuracy across external sources.';

      // 3. Answering common customer questions
      const area3Status = topQuestions ? (findings.length > 0 ? 'yellow' : 'red') : 'not_enough_info';
      const area3Reason = topQuestions
        ? `Customer questions were provided, but external search results show sparse direct Q&A matching.`
        : 'Not enough information: no common customer questions were entered in step 4 of the audit wizard.';

      // 4. Listings, contact details & structured data
      const area4Status = website ? (findings.length > 0 ? 'yellow' : 'red') : 'not_enough_info';
      const area4Reason = website
        ? `Website domain ${website} was provided, but structured schema verification requires live inspection.`
        : 'Not enough information: website address was left blank.';

      // 5. Trust-building content (reviews, case studies, About)
      const area5Status = hasKeyword('review') || hasKeyword('case') || hasKeyword('about') ? 'yellow' : findings.length > 0 ? 'red' : 'not_enough_info';
      const area5Reason = hasKeyword('review') || hasKeyword('case')
        ? 'Some trust signals were detected, but third-party reviews or case studies remain limited.'
        : findings.length > 0
          ? 'Few or no trust-building signals (testimonials, case studies, About page) were indexed.'
          : 'Not enough information in search findings to assess trust-building content.';

      const areas: VisibilityAreaResult[] = [
        {
          id: 1,
          title: 'AI assistant & search engine mentions',
          status: area1Status,
          reason: area1Reason,
          nextSteps: getNextStepsForStatus(area1Status, 1),
          sources: findings.slice(0, 2).map((f) => ({ url: f.source_url, claim: f.claim })),
        },
        {
          id: 2,
          title: 'Information accuracy & recency',
          status: area2Status,
          reason: area2Reason,
          nextSteps: getNextStepsForStatus(area2Status, 2),
          sources: findings.slice(0, 1).map((f) => ({ url: f.source_url, claim: f.claim })),
        },
        {
          id: 3,
          title: 'Answering common customer questions',
          status: area3Status,
          reason: area3Reason,
          nextSteps: getNextStepsForStatus(area3Status, 3),
          sources: findings.slice(0, 1).map((f) => ({ url: f.source_url, claim: f.claim })),
        },
        {
          id: 4,
          title: 'Listings, contact details & structured data',
          status: area4Status,
          reason: area4Reason,
          nextSteps: getNextStepsForStatus(area4Status, 4),
          sources: findings.slice(0, 1).map((f) => ({ url: f.source_url, claim: f.claim })),
        },
        {
          id: 5,
          title: 'Trust-building content (reviews, case studies, About)',
          status: area5Status,
          reason: area5Reason,
          nextSteps: getNextStepsForStatus(area5Status, 5),
          sources: findings.slice(0, 2).map((f) => ({ url: f.source_url, claim: f.claim })),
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
        summary: searchReport?.summary || 'Completed dynamic AI visibility audit based on search findings.',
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
              Analyzing real search findings, checking source citations, and tailoring recommendations to your {budget} monthly budget.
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
              Note: All ratings are estimated heuristics derived directly from live Search agent findings and source citations.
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
                      Tip: Provide a valid website address and customer questions in Step 2 to check this area.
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
                      <span className="font-semibold text-stone-500">Sources cited by Search Agent:</span>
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
