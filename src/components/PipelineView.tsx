import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Wrench,
  Eye,
} from 'lucide-react';
import {
  AGENT_SPECS,
  DEFAULT_MODEL,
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
import { GeminiBusyError, apiRunAgent } from '../lib/api.ts';
import {
  OWN_KEY_FALLBACK_PROMPT,
  OwnKeyProviderError,
  getProviderDisplayName,
} from '../lib/aiProviders.ts';
import { isPuterSignedIn, loadAiProvider } from '../lib/puterAI.ts';
import {
  getBusinessMemoryForAgents,
  hasBusinessProfileContent,
  loadBusinessProfile,
  makeId,
  saveBusinessProfile,
} from '../lib/storage.ts';
import type { BusinessProfile } from '../lib/storage.ts';

function safeGet(key: string): string {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors silently
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors silently
  }
}

type GoalType = 'recommend' | 'fix' | 'research';

const EXAMPLE_STARTUP = {
  goal: 'recommend' as GoalType,
  companyName: 'Example Co',
  targetDomain: 'example.com',
  whatYouOffer: 'Sample product or service for small business customers (example only)',
  whoIsItFor: 'Sample target customers, such as local buyers or busy teams',
  goalDetail: 'What do AI search tools say about our pricing page and how can we get recommended to our target customers?',
  existingContent: 'Example Co offers a sample starter plan at $20/month with email support.',
};

export function PipelineView({
  runs,
  onSaveRun,
  onQueueActions,
  onOpenApprovals,
  onOpenPreview,
  onOpenMemory,
  onOpenSettings,
  providerVersion = 0,
}: {
  runs: PipelineRun[];
  onSaveRun: (run: PipelineRun) => void;
  onQueueActions: (run: PipelineRun, plan: ContentRectifyOutput) => void;
  onOpenApprovals: () => void;
  onOpenPreview?: (id: string) => void;
  onOpenMemory?: () => void;
  onOpenSettings?: () => void;
  providerVersion?: number;
}) {
  const [savedProfile, setSavedProfile] = useState<BusinessProfile | null>(() => loadBusinessProfile());
  const puterNotConnected = providerVersion >= 0 && loadAiProvider() === 'puter' && !isPuterSignedIn();

  // Step navigation (1 to 5)
  const [step, setStep] = useState<number>(() => {
    const saved = safeGet('rectify_wizard_step');
    const parsed = saved ? parseInt(saved, 10) : 1;
    return parsed >= 1 && parsed <= 5 ? parsed : 1;
  });

  const [goal, setGoal] = useState<GoalType>(() => {
    const saved = safeGet('rectify_wizard_goal') as GoalType;
    return saved === 'recommend' || saved === 'fix' || saved === 'research' ? saved : 'recommend';
  });

  const [companyName, setCompanyName] = useState(() => loadBusinessProfile()?.businessName || safeGet('rectify_wizard_company'));
  const [targetDomain, setTargetDomain] = useState(() => loadBusinessProfile()?.website || safeGet('rectify_wizard_domain'));
  const [whatYouOffer, setWhatYouOffer] = useState(() => loadBusinessProfile()?.whatSells || safeGet('rectify_wizard_offer'));
  const [whoIsItFor, setWhoIsItFor] = useState(() => loadBusinessProfile()?.customers || safeGet('rectify_wizard_aud'));
  const [goalDetail, setGoalDetail] = useState(() => safeGet('rectify_wizard_detail'));
  const [existingContent, setExistingContent] = useState(() => safeGet('rectify_wizard_existing'));

  // Advanced options (closed by default)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [credentialMode, setCredentialMode] = useState<CredentialMode>('server_key');
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL);

  const [activeRunId, setActiveRunId] = useState<string | null>(runs[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ownKeyFallbackOpen, setOwnKeyFallbackOpen] = useState(false);
  const [ownKeyErrorDetail, setOwnKeyErrorDetail] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const [isExample, setIsExample] = useState(false);
  const [exampleBanner, setExampleBanner] = useState<string | null>(null);

  // Persist wizard progress safely (skip overwriting fields while viewing example data)
  useEffect(() => {
    safeSet('rectify_wizard_step', String(step));
    if (isExample) return;
    safeSet('rectify_wizard_goal', goal);
    safeSet('rectify_wizard_company', companyName);
    safeSet('rectify_wizard_domain', targetDomain);
    safeSet('rectify_wizard_offer', whatYouOffer);
    safeSet('rectify_wizard_aud', whoIsItFor);
    safeSet('rectify_wizard_detail', goalDetail);
    safeSet('rectify_wizard_existing', existingContent);
  }, [step, goal, companyName, targetDomain, whatYouOffer, whoIsItFor, goalDetail, existingContent, isExample]);

  const syncSharedProfile = (patch: Partial<Pick<BusinessProfile, 'businessName' | 'website' | 'whatSells' | 'customers'>>) => {
    if (isExample) return;
    const base = loadBusinessProfile() ?? savedProfile;
    const next: BusinessProfile = {
      businessName: base?.businessName ?? companyName,
      country: base?.country ?? '',
      website: base?.website ?? targetDomain,
      whatSells: base?.whatSells ?? whatYouOffer,
      customers: base?.customers ?? whoIsItFor,
      topQuestions: base?.topQuestions ?? '',
      channels: base?.channels ?? '',
      budget: base?.budget ?? 'Nothing',
      ...patch,
    };
    if (hasBusinessProfileContent(next)) {
      saveBusinessProfile(next);
      setSavedProfile(next);
    }
  };

  const activeRun = runs.find((r) => r.id === activeRunId) ?? null;

  const handleFillExample = () => {
    setGoal(EXAMPLE_STARTUP.goal);
    setCompanyName(EXAMPLE_STARTUP.companyName);
    setTargetDomain(EXAMPLE_STARTUP.targetDomain);
    setWhatYouOffer(EXAMPLE_STARTUP.whatYouOffer);
    setWhoIsItFor(EXAMPLE_STARTUP.whoIsItFor);
    setGoalDetail(EXAMPLE_STARTUP.goalDetail);
    setExistingContent(EXAMPLE_STARTUP.existingContent);
    setError(null);
    setIsExample(true);
    setExampleBanner('Example filled in. You can change anything before you start.');
    setStep(2);
  };

  const handleBackToSavedDetails = () => {
    const profile = savedProfile ?? loadBusinessProfile();
    if (!profile) return;
    setSavedProfile(profile);
    setCompanyName(profile.businessName);
    setTargetDomain(profile.website);
    setWhatYouOffer(profile.whatSells);
    setWhoIsItFor(profile.customers);
    setError(null);
    setIsExample(false);
    setExampleBanner(null);
    setStep(2);
  };

  const handleClearForm = () => {
    setGoal('recommend');
    setCompanyName('');
    setTargetDomain('');
    setWhatYouOffer('');
    setWhoIsItFor('');
    setGoalDetail('');
    setExistingContent('');
    setError(null);
    setIsExample(false);
    setExampleBanner(null);
    safeRemove('rectify_wizard_goal');
    safeRemove('rectify_wizard_company');
    safeRemove('rectify_wizard_domain');
    safeRemove('rectify_wizard_offer');
    safeRemove('rectify_wizard_aud');
    safeRemove('rectify_wizard_detail');
    safeRemove('rectify_wizard_existing');
  };

  const handleStartWorkflow = async (forceSharedGemini = false) => {
    const userRequest = `Company: ${companyName || 'My Startup'}. Offering: ${whatYouOffer}. Audience: ${whoIsItFor}. Request: ${goalDetail}`;
    
    setStep(4); // "Working on it" step
    setBusy(true);
    setBusyLabel('Planning execution with Orchestrator...');
    setError(null);
    setOwnKeyFallbackOpen(false);
    setOwnKeyErrorDetail(null);

    const runId = makeId('run');
    const businessMemory = getBusinessMemoryForAgents();
    const runtimeInput = {
      user_request: userRequest,
      credential_mode: credentialMode,
      prior_result: null,
      target_domain: targetDomain.trim() || null,
      ...(businessMemory.length > 0 ? { business_memory: businessMemory } : {}),
    };

    try {
      // Step 1: Orchestrator
      const result = await apiRunAgent<OrchestratorOutput>({
        agentId: 'orchestrator',
        model,
        runtimeInput,
        forceSharedGemini,
        onBusyWait: (waiting) =>
          setBusyLabel(
            waiting
              ? 'Waiting a few seconds because the AI is busy...'
              : 'Planning execution with Orchestrator...'
          ),
      });

      const step1: PipelineStep = {
        id: makeId('step'),
        turn: 1,
        timestamp: new Date().toISOString(),
        agentId: 'orchestrator',
        input: runtimeInput,
        result,
      };

      let currentRun = applyOrchestratorOutcome(
        {
          id: runId,
          createdAt: new Date().toISOString(),
          userRequest,
          targetDomain: targetDomain.trim(),
          credentialMode,
          existingContent,
          model,
          steps: [step1],
          status: 'running',
          lastHandoff: null,
          lastSearchReport: null,
          lastRectificationPlan: null,
          pendingDispatch: null,
          actionsQueued: false,
          memoryFactsUsed: businessMemory.length,
        },
        result.valid ? result.parsed : null,
        result.error
      );

      // If Orchestrator dispatched Search / Process, execute it automatically for the user
      if (currentRun.pendingDispatch === 'search_process' && currentRun.lastHandoff) {
        setBusyLabel('Researching your topic across AI search engines...');
        const spInput = { handoff: currentRun.lastHandoff };
        const spResult = await apiRunAgent<SearchProcessOutput>({
          agentId: 'search_process',
          model,
          runtimeInput: spInput,
          toolMode: 'live',
          onBusyWait: (waiting) =>
            setBusyLabel(
              waiting
                ? 'Waiting a few seconds because the AI is busy...'
                : 'Researching your topic across AI search engines...'
            ),
        });

        const step2: PipelineStep = {
          id: makeId('step'),
          turn: 2,
          timestamp: new Date().toISOString(),
          agentId: 'search_process',
          input: spInput,
          result: spResult,
        };

        const searchReport = spResult.valid ? spResult.parsed : null;
        currentRun = {
          ...currentRun,
          steps: [...currentRun.steps, step2],
          lastSearchReport: searchReport ?? currentRun.lastSearchReport,
          pendingDispatch: null,
        };

        if (searchReport && searchReport.findings.length > 0) {
          setBusyLabel('Writing recommended content & rectification plan...');
          const crInput = {
            handoff: currentRun.lastHandoff,
            search_report: searchReport,
            existing_content: existingContent.trim() || null,
            ...(businessMemory.length > 0 ? { business_memory: businessMemory } : {}),
          };

          const crResult = await apiRunAgent<ContentRectifyOutput>({
            agentId: 'content_rectify',
            model,
            runtimeInput: crInput,
            forceSharedGemini,
            onBusyWait: (waiting) =>
              setBusyLabel(
                waiting
                  ? 'Waiting a few seconds because the AI is busy...'
                  : 'Writing recommended content & rectification plan...'
              ),
          });

          const step3: PipelineStep = {
            id: makeId('step'),
            turn: 3,
            timestamp: new Date().toISOString(),
            agentId: 'content_rectify',
            input: crInput,
            result: crResult,
          };

          const plan = crResult.valid ? crResult.parsed : null;
          currentRun = {
            ...currentRun,
            steps: [...currentRun.steps, step3],
            lastRectificationPlan: plan,
            status: plan && plan.actions.length > 0 ? 'needs_approval' : 'complete',
          };
        }
      }

      onSaveRun(currentRun);
      setActiveRunId(currentRun.id);
      setStep(5); // Go to readable results card step
    } catch (err) {
      if (err instanceof OwnKeyProviderError) {
        setOwnKeyErrorDetail(err.message);
        setOwnKeyFallbackOpen(true);
        setStep(3);
      } else {
        const msg =
          err instanceof GeminiBusyError
            ? err.message
            : err instanceof Error && err.message.includes('free checks')
              ? err.message
              : 'We couldn’t complete the content pipeline right now. Please check your inputs and try again, or try a simpler question.';
        setError(msg);
        setStep(3);
      }
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleResetWizard = () => {
    setStep(1);
    setGoal('recommend');
    setCompanyName('');
    setTargetDomain('');
    setWhatYouOffer('');
    setWhoIsItFor('');
    setGoalDetail('');
    setExistingContent('');
    setIsExample(false);
    setExampleBanner(null);
    safeRemove('rectify_wizard_step');
    safeRemove('rectify_wizard_goal');
    safeRemove('rectify_wizard_company');
    safeRemove('rectify_wizard_domain');
    safeRemove('rectify_wizard_offer');
    safeRemove('rectify_wizard_aud');
    safeRemove('rectify_wizard_detail');
    safeRemove('rectify_wizard_existing');
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Wizard Header & Progress Bar */}
      <div className="card-rounded p-6 sm:p-8 space-y-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                Guided Setup · Step {step} of 5
              </span>
              {isExample && step < 4 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                  Example only
                </span>
              )}
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100 mt-1">
              {step === 1 && 'What do you want to do?'}
              {step === 2 && 'Tell us about your startup'}
              {step === 3 && 'Anything already on your website?'}
              {step === 4 && 'Working on your request'}
              {step === 5 && 'Your Recommended Content & Strategy'}
            </h1>
          </div>

          {step < 4 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleFillExample}
                aria-label="Show me an example and fill the form"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Show me an example</span>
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

        {puterNotConnected && step < 4 && (
          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
            Free AI (Puter) is not connected, so this check uses today's shared allowance.{' '}
            <button
              type="button"
              aria-label="Connect Puter in Settings"
              onClick={() => onOpenSettings?.()}
              className="font-semibold underline hover:opacity-80"
            >
              Connect Puter in Settings.
            </button>
          </div>
        )}

        {exampleBanner && step < 4 && (
          <div
            role="status"
            aria-live="polite"
            className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-sm font-medium flex flex-wrap items-center justify-between gap-3"
          >
            <span>{exampleBanner}</span>
            {savedProfile && (
              <button
                type="button"
                aria-label="Back to my saved details"
                onClick={handleBackToSavedDetails}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-stone-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors shrink-0"
              >
                <span>Back to my saved details</span>
              </button>
            )}
          </div>
        )}

        {/* Progress bar */}
        <div className="w-full bg-stone-100 dark:bg-stone-800 h-2.5 rounded-full overflow-hidden">
          <div
            className="bg-teal-700 dark:bg-teal-500 h-full transition-all duration-300 ease-out"
            style={{ width: `${(step / 5) * 100}%` }}
          />
        </div>

        {/* Step 1: Goal Selection */}
        {step === 1 && (
          <div className="space-y-6 pt-2">
            <p className="text-stone-600 dark:text-stone-300">
              Choose the primary objective for your startup’s AI search visibility.
            </p>

            <div className="grid grid-cols-1 gap-4">
              {[
                {
                  id: 'recommend' as GoalType,
                  title: 'Write content that AI search tools will recommend',
                  desc: 'Generate authoritative answers, comparisons, and structured pages that ChatGPT, Perplexity, and Claude cite.',
                  icon: Sparkles,
                },
                {
                  id: 'fix' as GoalType,
                  title: 'Fix wrong or outdated information on my website',
                  desc: 'Identify discrepancies between marketing claims and actual product pricing or specs, and rectify them.',
                  icon: Wrench,
                },
                {
                  id: 'research' as GoalType,
                  title: 'Just research a question for me',
                  desc: 'Find out what AI engines and web sources currently say about your category or competitors without editing files.',
                  icon: Search,
                },
              ].map((item) => {
                const Icon = item.icon;
                const selected = goal === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={item.title}
                    aria-pressed={selected}
                    onClick={() => setGoal(item.id)}
                    className={`w-full text-left p-5 rounded-2xl border-2 transition-all flex items-start gap-4 ${
                      selected
                        ? 'border-teal-700 dark:border-teal-500 bg-teal-50/50 dark:bg-teal-950/30 shadow-sm'
                        : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-800 hover:border-stone-300'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      selected ? 'bg-teal-700 text-white' : 'bg-stone-100 dark:bg-stone-700 text-stone-700 dark:text-stone-300'
                    }`}>
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="font-display font-bold text-stone-900 dark:text-stone-100 text-base">
                        {item.title}
                      </h3>
                      <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                aria-label="Continue to step 2"
                onClick={() => setStep(2)}
                className="btn-accent"
              >
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Tell us about your startup */}
        {step === 2 && (
          <div className="space-y-5 pt-2">
            <p className="text-stone-600 dark:text-stone-300">
              Provide basic context so the agents can tailor the research and content to your exact audience.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="company-name" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  Company name
                </label>
                <input
                  id="company-name"
                  type="text"
                  value={companyName}
                  onChange={(e) => {
                    const value = e.target.value;
                    setCompanyName(value);
                    syncSharedProfile({ businessName: value });
                  }}
                  placeholder="e.g. TaskPulse"
                  className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="target-domain" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  Website address (optional)
                </label>
                <input
                  id="target-domain"
                  type="text"
                  value={targetDomain}
                  onChange={(e) => {
                    const value = e.target.value;
                    setTargetDomain(value);
                    syncSharedProfile({ website: value });
                  }}
                  placeholder="e.g. taskpulse.io"
                  className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="what-you-offer" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                What do you offer?
              </label>
              <input
                id="what-you-offer"
                type="text"
                value={whatYouOffer}
                onChange={(e) => {
                  const value = e.target.value;
                  setWhatYouOffer(value);
                  syncSharedProfile({ whatSells: value });
                }}
                placeholder="e.g. Simple Kanban project management software for remote startup teams"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="who-is-it-for" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                Who is it for?
              </label>
              <input
                id="who-is-it-for"
                type="text"
                value={whoIsItFor}
                onChange={(e) => {
                  const value = e.target.value;
                  setWhoIsItFor(value);
                  syncSharedProfile({ customers: value });
                }}
                placeholder="e.g. Early-stage founders and remote engineering leads"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="goal-detail" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                What do you want people to find out?
              </label>
              <textarea
                id="goal-detail"
                rows={3}
                value={goalDetail}
                onChange={(e) => setGoalDetail(e.target.value)}
                placeholder="e.g. What do AI search tools say about our pricing page and how can we get recommended for lightweight project management?"
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 resize-y"
              />
            </div>

            <p className="text-xs text-stone-500 dark:text-stone-400">
              Saved only in this browser on this device.
            </p>

            <div className="pt-4 flex items-center justify-between">
              <button
                type="button"
                aria-label="Back to step 1"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                aria-label="Continue to step 3"
                onClick={() => setStep(3)}
                className="btn-accent"
              >
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Existing content paste */}
        {step === 3 && (
          <div className="space-y-5 pt-2">
            <p className="text-stone-600 dark:text-stone-300">
              If you already have text on your website about this topic, paste it here so the AI can check it for contradictions or improvements. (Optional)
            </p>

            <div className="space-y-1.5">
              <label htmlFor="existing-content" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                Existing website copy or snippet
              </label>
              <textarea
                id="existing-content"
                rows={5}
                value={existingContent}
                onChange={(e) => setExistingContent(e.target.value)}
                placeholder="e.g. TaskPulse starts at $15/month per user with unlimited boards and real-time sync."
                className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono text-sm resize-y"
              />
            </div>

            {/* Advanced options (closed by default) */}
            <div className="pt-2 border-t border-stone-200 dark:border-stone-800">
              <button
                type="button"
                aria-label={showAdvanced ? 'Hide advanced settings' : 'Show advanced settings'}
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showAdvanced ? 'Hide advanced settings' : 'Advanced settings (AI model & credentials)'}</span>
              </button>

              {showAdvanced && (
                <div className="mt-4 p-4 rounded-xl bg-stone-50 dark:bg-stone-800/50 space-y-4 text-sm">
                  <div className="space-y-1.5">
                    <label htmlFor="adv-model" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      AI Model
                    </label>
                    <select
                      id="adv-model"
                      value={model}
                      onChange={(e) => setModel(e.target.value as ModelId)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100"
                    >
                      {SUPPORTED_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">Credential Mode</span>
                    <div className="grid grid-cols-3 gap-2">
                      {(['server_key', 'byok', 'none'] as CredentialMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          aria-label={`Set credential mode to ${mode}`}
                          aria-pressed={credentialMode === mode}
                          onClick={() => setCredentialMode(mode)}
                          className={`px-3 py-2 text-xs font-mono rounded-lg border transition-colors ${
                            credentialMode === mode
                              ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 font-bold'
                              : 'border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-400'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 flex items-center justify-between">
              <button
                type="button"
                aria-label="Back to step 2"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                aria-label="Start AI Analysis"
                disabled={busy}
                onClick={() => handleStartWorkflow(false)}
                className="btn-accent"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Play className="w-4 h-4" aria-hidden="true" />}
                <span>Start AI Analysis</span>
              </button>
            </div>
            {ownKeyFallbackOpen && (
              <div
                role="alertdialog"
                aria-modal="false"
                aria-label="Chosen AI provider did not respond"
                className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 space-y-3 text-sm text-amber-950 dark:text-amber-100"
              >
                <p className="font-semibold">{OWN_KEY_FALLBACK_PROMPT}</p>
                {ownKeyErrorDetail && (
                  <p className="text-xs text-amber-900 dark:text-amber-200">{ownKeyErrorDetail}</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartWorkflow(true)}
                    className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
                  >
                    Use shared AI
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOwnKeyFallbackOpen(false);
                      setOwnKeyErrorDetail(null);
                    }}
                    className="px-4 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 4: Working on it (Loading animation) */}
        {step === 4 && (
          <div className="py-16 text-center space-y-6">
            <div className="w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center mx-auto shadow-sm">
              <Loader2 className="w-8 h-8 animate-spin" />
            </div>
            <div className="space-y-2">
              <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
                {busyLabel || 'Researching your topic...'}
              </h2>
              <p className="text-stone-600 dark:text-stone-400 text-sm max-w-md mx-auto">
                Our multi-agent team is planning queries, checking search engines, and structuring the best content recommendations for your startup.
              </p>
            </div>
            {error && (
              <div className="p-4 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-800 dark:text-red-300 max-w-md mx-auto">
                {error}
                <div className="mt-3">
                  <button
                    type="button"
                    aria-label="Try again"
                    onClick={() => setStep(3)}
                    className="px-4 py-2 bg-red-700 text-white rounded-lg text-xs font-semibold"
                  >
                    Try Again
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 5: Results as readable cards */}
        {step === 5 && (
          <div className="space-y-6 pt-2">
            {confirmationMessage && (
              <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/80 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-sm font-semibold">
                {confirmationMessage}
              </div>
            )}

            {activeRun && activeRun.lastRectificationPlan ? (
              <div className="space-y-6">
                <div className="p-4 rounded-2xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-teal-900 dark:text-teal-200 text-sm flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">Analysis complete!</p>
                      {(() => {
                        const rectifyStep = activeRun.steps.find((s) => s.agentId === 'content_rectify');
                        const provider = rectifyStep?.result.provider;
                        if (!provider) return null;
                        return (
                          <span className="text-xs font-medium text-teal-800 dark:text-teal-300">
                            Answered with {getProviderDisplayName(provider)}
                          </span>
                        );
                      })()}
                    </div>
                    <p className="text-stone-700 dark:text-stone-300 leading-relaxed">
                      {activeRun.lastRectificationPlan.summary || 'We have prepared recommended content updates and citation checks based on live AI search analysis.'}
                    </p>
                    <p className="text-xs text-stone-600 dark:text-stone-400 pt-1">
                      Used {activeRun.memoryFactsUsed ?? 0} facts from your{' '}
                      <button
                        type="button"
                        aria-label="Open Business memory"
                        onClick={() => onOpenMemory?.()}
                        className="font-semibold text-teal-800 dark:text-teal-300 underline hover:opacity-80"
                      >
                        Business memory
                      </button>
                      .
                    </p>
                  </div>
                </div>

                {/* Readable rectification action cards */}
                <div className="space-y-4">
                  <h3 className="font-display font-bold text-stone-900 dark:text-stone-100 text-lg">
                    Recommended Actions ({activeRun.lastRectificationPlan.actions.length})
                  </h3>

                  {activeRun.lastRectificationPlan.actions.map((action, idx) => (
                    <div key={idx} className="p-6 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-300 uppercase tracking-wide">
                          {action.action}
                        </span>
                        {action.target_url && (
                          <a
                            href={action.target_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 font-mono"
                          >
                            <span>{action.target_url}</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>

                      <div className="space-y-1">
                        <h4 className="font-display font-bold text-stone-900 dark:text-stone-100 text-base">
                          {action.title || 'Untitled Action'}
                        </h4>
                        <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">
                          {action.rationale || 'Recommended content update to improve AI search engine visibility and accuracy.'}
                        </p>
                      </div>

                      {action.content && (
                        <div className="space-y-1.5 pt-2 border-t border-stone-200 dark:border-stone-700">
                          <span className="block text-xs font-semibold text-stone-500">Suggested content snippet:</span>
                          <div className="p-4 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 font-mono text-xs text-stone-800 dark:text-stone-200 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                            {action.content}
                          </div>
                        </div>
                      )}

                      <div className="pt-2 flex justify-end">
                        <button
                          type="button"
                          aria-label={`Preview ${action.title || 'action'}`}
                          onClick={() => onOpenPreview?.(`run_${activeRun.id}_${idx}`)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Preview</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Sources used */}
                {activeRun.lastSearchReport && activeRun.lastSearchReport.findings.length > 0 && (
                  <div className="p-6 rounded-2xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 space-y-3">
                    <h3 className="font-display font-bold text-stone-900 dark:text-stone-100 text-sm flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                      <span>Sources &amp; Search Findings</span>
                    </h3>
                    <ul className="space-y-2 text-xs">
                      {activeRun.lastSearchReport.findings.map((f, i) => (
                        <li key={i} className="flex items-start gap-2 text-stone-600 dark:text-stone-300">
                          <span className="text-teal-700 dark:text-teal-400 font-bold">•</span>
                          <div className="space-y-0.5 flex-1">
                            <p className="font-medium text-stone-900 dark:text-stone-100">{f.claim}</p>
                            {f.source_url && (
                              <a
                                href={f.source_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 font-mono text-[11px]"
                              >
                                <span>{f.source_url}</span>
                                <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-4 flex flex-wrap items-center justify-between gap-4">
                  <button
                    type="button"
                    aria-label="Start over and clear wizard"
                    onClick={handleResetWizard}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    <span>Start over</span>
                  </button>

                  <button
                    type="button"
                    aria-label="Send recommended actions to review"
                    onClick={() => {
                      if (activeRun && activeRun.lastRectificationPlan) {
                        onQueueActions(activeRun, activeRun.lastRectificationPlan);
                      }
                      setConfirmationMessage('Done! Actions sent to review.');
                      setTimeout(() => setConfirmationMessage(null), 3500);
                      onOpenApprovals();
                    }}
                    className="btn-accent"
                  >
                    <span>Send to review</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6 text-center py-12">
                <FileText className="w-12 h-12 text-stone-400 mx-auto" />
                <div className="space-y-2">
                  <h3 className="font-display font-bold text-lg text-stone-900 dark:text-stone-100">No results found yet</h3>
                  <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
                    Complete the guided setup to run the multi-agent pipeline and generate your startup’s AI search content.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    aria-label="Back to setup step 2"
                    onClick={() => setStep(2)}
                    className="btn-accent"
                  >
                    <span>Back to setup</span>
                  </button>
                </div>
              </div>
            )}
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
