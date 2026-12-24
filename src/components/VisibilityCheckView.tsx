import { useState, useEffect } from 'react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Globe,
  HelpCircle,
  Loader2,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { DEFAULT_MODEL, isSafeHttpUrl } from '../../shared/specs.ts';
import type { AiProvider, SearchProcessOutput } from '../../shared/specs.ts';
import { GeminiBusyError, apiEvaluateVisibility, apiRunAgent, apiScanBusinessProfile } from '../lib/api.ts';
import type { VisibilityMentionReport } from '../lib/api.ts';
import {
  OWN_KEY_FALLBACK_PROMPT,
  OwnKeyProviderError,
  getProviderDisplayName,
} from '../lib/aiProviders.ts';
import { isPuterSignedIn, loadAiProvider } from '../lib/puterAI.ts';
import {
  addConfirmedMemoryFacts,
  addSuggestedMemoryFacts,
  clearBusinessProfile,
  getBusinessMemoryForAgents,
  hasBusinessProfileContent,
  loadBusinessProfile,
  loadVisibilityLastView,
  makeId,
  saveBusinessProfile,
  saveVisibilityLastView,
} from '../lib/storage.ts';
import type { AgentMemoryFact, BusinessProfile, MemoryCategory, SuggestedFactCandidate } from '../lib/storage.ts';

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
  memoryFactsUsed?: number;
  sourcesCount?: number;
  findingsCount?: number;
  noSearchResults?: boolean;
  searchDiagnostics?: {
    valid: boolean;
    error?: string;
    validationErrors: Array<{ path: string; message: string }>;
    rawTextPreview: string;
  };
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
  onOpenMemory,
  onOpenSettings,
  providerVersion = 0,
}: {
  onFixForMe: (request: string, domain: string) => void;
  onOpenMemory?: () => void;
  onOpenSettings?: () => void;
  providerVersion?: number;
}) {
  const [savedProfile, setSavedProfile] = useState<BusinessProfile | null>(() => loadBusinessProfile());
  const puterNotConnected = providerVersion >= 0 && loadAiProvider() === 'puter' && !isPuterSignedIn();
  const [history, setHistory] = useState<VisibilityCheckRecord[]>(() => loadVisibilityHistory());
  const [activeRecord, setActiveRecord] = useState<VisibilityCheckRecord | null>(() => {
    const lastView = loadVisibilityLastView();
    if (lastView.showResult) {
      const savedHistory = loadVisibilityHistory();
      if (savedHistory.length > 0) {
        return savedHistory.find((r) => r.id === lastView.recordId) ?? savedHistory[0];
      }
    }
    return null;
  });
  const [step, setStep] = useState<number>(() => {
    const lastView = loadVisibilityLastView();
    const savedHistory = loadVisibilityHistory();
    return lastView.showResult && savedHistory.length > 0 ? 4 : 1;
  });

  const [businessName, setBusinessName] = useState(() => loadBusinessProfile()?.businessName ?? '');
  const [country, setCountry] = useState(() => loadBusinessProfile()?.country ?? '');
  const [whatSells, setWhatSells] = useState(() => loadBusinessProfile()?.whatSells ?? '');
  const [customers, setCustomers] = useState(() => loadBusinessProfile()?.customers ?? '');
  const [website, setWebsite] = useState(() => loadBusinessProfile()?.website ?? '');
  const [topQuestions, setTopQuestions] = useState(() => loadBusinessProfile()?.topQuestions ?? '');
  const [channels, setChannels] = useState(() => loadBusinessProfile()?.channels ?? '');
  const [budget, setBudget] = useState<BudgetChoice>(() => loadBusinessProfile()?.budget ?? 'Nothing');

  const [showProfileDetails, setShowProfileDetails] = useState<boolean>(() => !loadBusinessProfile());
  const [showManualDetails, setShowManualDetails] = useState<boolean>(false);
  const [confirmClearSaved, setConfirmClearSaved] = useState(false);

  const [scanningWebsite, setScanningWebsite] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [hasSavedFromScan, setHasSavedFromScan] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [reviewData, setReviewData] = useState<{
    whatSells: string;
    customers: string;
    questions: Array<{ id: string; text: string; keep: boolean }>;
    channels: Array<{ id: string; text: string; keep: boolean }>;
    competitors: Array<{ id: string; text: string; keep: boolean }>;
    keyFacts: Array<{
      id: string;
      text: string;
      category: MemoryCategory;
      sourceUrl: string;
      quote: string;
      keep: boolean;
    }>;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorTechnicalDetails, setErrorTechnicalDetails] = useState<string | null>(null);
  const [pendingSharedFallback, setPendingSharedFallback] = useState<{
    checkInput: VisibilityCheckInput;
    combinedFindings: Array<Record<string, unknown>>;
    businessMemory: AgentMemoryFact[];
    searchReport: SearchProcessOutput | null;
    rawFindingsCount: number;
    groundedSourcesCount: number;
    searchDiagnostics: VisibilityCheckRecord['searchDiagnostics'];
    errorDetail: string;
  } | null>(null);
  const [scanBusyLabel, setScanBusyLabel] = useState('');
  const [scanTechnicalDetails, setScanTechnicalDetails] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const [isExample, setIsExample] = useState(false);
  const [exampleBanner, setExampleBanner] = useState<string | null>(null);

  useEffect(() => {
    saveVisibilityHistory(history);
  }, [history]);

  // Guard against ever getting stuck on a missing screen or results step without data
  useEffect(() => {
    if ((step === 4 && !activeRecord) || (step !== 1 && step !== 3 && step !== 4)) {
      setStep(1);
      saveVisibilityLastView({ showResult: false, recordId: null });
    }
  }, [step, activeRecord]);

  const effectiveStep = step === 3 ? 3 : step === 4 && activeRecord ? 4 : 1;

  const persistProfileIfNotExample = (patch: Partial<BusinessProfile>) => {
    if (isExample) return;
    const next: BusinessProfile = {
      businessName,
      country,
      website,
      whatSells,
      customers,
      topQuestions,
      channels,
      budget,
      ...patch,
    };
    if (hasBusinessProfileContent(next)) {
      saveBusinessProfile(next);
      setSavedProfile(next);
    }
  };

  const handleFieldChange = (field: keyof BusinessProfile, value: string) => {
    switch (field) {
      case 'businessName':
        setBusinessName(value);
        break;
      case 'country':
        setCountry(value);
        break;
      case 'whatSells':
        setWhatSells(value);
        break;
      case 'customers':
        setCustomers(value);
        break;
      case 'website':
        setWebsite(value);
        break;
      case 'topQuestions':
        setTopQuestions(value);
        break;
      case 'channels':
        setChannels(value);
        break;
      case 'budget':
        setBudget(value as BudgetChoice);
        break;
    }
    persistProfileIfNotExample({ [field]: value } as Partial<BusinessProfile>);
  };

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
    setScanError(null);
    setReviewData(null);
    setHasSavedFromScan(false);
    setSaveNotice(null);
    setIsExample(true);
    setExampleBanner('Example filled in. You can change anything before you start.');
    setShowProfileDetails(true);
    setShowManualDetails(true);
    setConfirmClearSaved(false);
    setStep(1);
    saveVisibilityLastView({ showResult: false, recordId: null });
  };

  const handleBackToSavedDetails = () => {
    const profile = savedProfile ?? loadBusinessProfile();
    if (!profile) return;
    setSavedProfile(profile);
    setBusinessName(profile.businessName);
    setCountry(profile.country);
    setWhatSells(profile.whatSells);
    setCustomers(profile.customers);
    setWebsite(profile.website);
    setTopQuestions(profile.topQuestions);
    setChannels(profile.channels);
    setBudget(profile.budget);
    setError(null);
    setScanError(null);
    setReviewData(null);
    setHasSavedFromScan(false);
    setSaveNotice(null);
    setIsExample(false);
    setExampleBanner(null);
    setConfirmClearSaved(false);
    setShowProfileDetails(false);
    setShowManualDetails(false);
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
    setScanError(null);
    setReviewData(null);
    setHasSavedFromScan(false);
    setSaveNotice(null);
    setIsExample(false);
    setExampleBanner(null);
    setConfirmClearSaved(false);
    setShowProfileDetails(true);
    setShowManualDetails(false);
  };

  const handleConfirmClearSaved = () => {
    clearBusinessProfile();
    setSavedProfile(null);
    handleClearForm();
  };

  const handleScanWebsite = async () => {
    const cleanName = businessName.trim();
    const cleanSite = website.trim();
    const cleanCountry = country.trim();

    if (!cleanName || !cleanSite || !cleanCountry) {
      setScanError('Please enter your business name, website, and country first.');
      setShowProfileDetails(true);
      return;
    }

    setScanningWebsite(true);
    setScanBusyLabel('Scanning website...');
    setScanError(null);
    setScanTechnicalDetails(null);
    setError(null);
    setErrorTechnicalDetails(null);
    setHasSavedFromScan(false);
    setSaveNotice(null);

    try {
      const data = await apiScanBusinessProfile({
        businessName: cleanName,
        website: cleanSite,
        country: cleanCountry,
        onBusyWait: (waiting) =>
          setScanBusyLabel(
            waiting ? 'Waiting a few seconds because the AI is busy...' : 'Scanning website...'
          ),
      });

      setReviewData({
        whatSells: data.whatSells || '',
        customers: data.customers || '',
        questions: (data.topQuestions || []).map((text) => ({
          id: makeId('q'),
          text,
          keep: true,
        })),
        channels: (data.channels || []).map((text) => ({
          id: makeId('ch'),
          text,
          keep: true,
        })),
        competitors: (data.competitors || []).map((text) => ({
          id: makeId('comp'),
          text,
          keep: true,
        })),
        keyFacts: (data.keyFacts || []).map((fact) => ({
          id: makeId('kf'),
          text: fact.text,
          category: fact.category,
          sourceUrl: fact.sourceUrl,
          quote: fact.quote,
          keep: true,
        })),
      });
      setIsExample(false);
      setExampleBanner(null);
    } catch (err) {
      if (err instanceof GeminiBusyError) {
        setScanError(err.message);
        setScanTechnicalDetails(err.technicalError ?? null);
      } else {
        const rawMessage = err instanceof Error ? err.message : '';
        const lower = rawMessage.toLowerCase();
        if (lower.includes('free checks') || lower.includes('daily limit')) {
          setScanError(rawMessage || "You have used today's free checks. Come back tomorrow.");
        } else {
          setScanError('We could not read your website. It may block automated reading. You can type your details instead.');
        }
        setScanTechnicalDetails(null);
      }
      setShowManualDetails(true);
    } finally {
      setScanningWebsite(false);
      setScanBusyLabel('');
    }
  };

  const handleSaveReviewToBusiness = () => {
    if (!reviewData) return;

    const keptQuestions = reviewData.questions
      .filter((q) => q.keep && q.text.trim())
      .map((q) => q.text.trim());
    const keptChannels = reviewData.channels
      .filter((c) => c.keep && c.text.trim())
      .map((c) => c.text.trim());
    const keptCompetitors = reviewData.competitors
      .filter((c) => c.keep && c.text.trim())
      .map((c) => c.text.trim());
    const keptFacts = reviewData.keyFacts
      .filter((f) => f.keep && f.text.trim());

    const nextProfile: BusinessProfile = {
      businessName: businessName.trim(),
      country: country.trim(),
      website: website.trim(),
      whatSells: reviewData.whatSells.trim(),
      customers: reviewData.customers.trim(),
      topQuestions: keptQuestions.slice(0, 5).join('\n'),
      channels: keptChannels.join(', '),
      budget,
    };

    setWhatSells(nextProfile.whatSells);
    setCustomers(nextProfile.customers);
    setTopQuestions(nextProfile.topQuestions);
    setChannels(nextProfile.channels);

    if (hasBusinessProfileContent(nextProfile)) {
      saveBusinessProfile(nextProfile);
      setSavedProfile(nextProfile);
    }

    const candidates: SuggestedFactCandidate[] = keptFacts.map((f) => ({
      text: f.text.trim(),
      category: f.category,
      source: 'website',
      sourceUrl: isSafeHttpUrl(f.sourceUrl) ? f.sourceUrl : undefined,
      quote: f.quote.trim() || undefined,
    }));

    for (const domain of keptCompetitors) {
      candidates.push({
        text: `Competitor found in search: ${domain}`,
        category: 'Competitors',
        source: 'website',
        sourceUrl: `https://${domain}`,
      });
    }

    const added = candidates.length > 0 ? addConfirmedMemoryFacts(candidates) : { addedCount: 0 };

    setReviewData(null);
    setIsExample(false);
    setExampleBanner(null);
    setShowProfileDetails(false);
    setShowManualDetails(false);
    setHasSavedFromScan(true);
    setSaveNotice(
      `Saved to your business profile${added.addedCount > 0 ? ` and confirmed ${added.addedCount} ${added.addedCount === 1 ? 'fact' : 'facts'} in Business memory` : ''}.`
    );
  };

  const handleRunCheck = async () => {
    if (!businessName.trim()) {
      setError('Please enter your business name.');
      setShowProfileDetails(true);
      setStep(1);
      return;
    }
    if (!website.trim()) {
      setError('Please enter your website address.');
      setShowProfileDetails(true);
      setStep(1);
      return;
    }
    if (!country.trim()) {
      setError('Please enter your country or region.');
      setShowProfileDetails(true);
      setStep(1);
      return;
    }

    const questionQueries = parseCustomerQuestions(topQuestions, country);
    const brandQuery = website.trim()
      ? `${businessName.trim()} ${website.trim()}`
      : businessName.trim();
    const searchQueries =
      questionQueries.length > 0
        ? [...questionQueries, brandQuery]
        : whatSells.trim()
          ? [
              country.trim()
                ? `best ${whatSells.trim()} in ${country.trim()}`
                : `best ${whatSells.trim()}`,
              brandQuery,
            ]
          : [brandQuery];

    setStep(3); // Working on it
    setBusy(true);
    setBusyLabel('Searching AI search engines & evaluating visibility...');
    setError(null);
    setErrorTechnicalDetails(null);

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
            ...(country.trim() ? [`Country or region: ${country.trim()}`] : []),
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
        onBusyWait: (waiting) =>
          setBusyLabel(
            waiting
              ? 'Waiting a few seconds because the AI is busy...'
              : 'Searching AI search engines & evaluating visibility...'
          ),
      });

      const searchReport = spResult.valid ? spResult.parsed : null;
      const rawFindings = Array.isArray(searchReport?.findings) ? searchReport.findings : [];
      const groundedSources = Array.isArray(spResult.groundedSources) ? spResult.groundedSources : [];
      const groundedBackupFindings = groundedSources
        .filter((s) => typeof s?.url === 'string' && s.url.trim())
        .map((s) => ({
          url: s.url.trim(),
          source_url: s.url.trim(),
          title: typeof s.title === 'string' ? s.title : '',
          claim: typeof s.title === 'string' ? s.title : '',
          quote: '',
        }));
      const combinedFindings = [...rawFindings, ...groundedBackupFindings];

      const searchDiagnostics =
        !spResult.valid || rawFindings.length === 0
          ? {
              valid: Boolean(spResult.valid),
              ...(spResult.error ? { error: spResult.error } : {}),
              validationErrors: Array.isArray(spResult.validationErrors)
                ? spResult.validationErrors
                : [],
              rawTextPreview: (spResult.rawText || '').slice(0, 500),
            }
          : undefined;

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

      if (rawFindings.length === 0 && groundedSources.length === 0) {
        const emptyRecord: VisibilityCheckRecord = {
          id: makeId('vis'),
          createdAt: new Date().toISOString(),
          input: checkInput,
          overallScore: 0,
          areas: [],
          summary: 'The search did not return any results.',
          sourcesCount: 0,
          findingsCount: 0,
          noSearchResults: true,
          searchDiagnostics,
          mentionReport: {
            mentioned: false,
            mentionCount: 0,
            mentionedUrls: [],
            ownSiteOnly: false,
            totalFindings: 0,
            competitorsRecommended: [],
            questionResults: questionQueries.map((q) => ({
              question: q,
              appeared: false,
              outcome: 'no_results',
              hasCitedSource: false,
              recommendedInstead: [],
            })),
            area1Status: 'not_enough_info',
          },
        };
        setActiveRecord(emptyRecord);
        setConfirmationMessage(null);
        setStep(4);
        return;
      }

      setBusyLabel('Evaluating the 5 visibility areas...');
      setPendingSharedFallback(null);

      // Rate findings with the chosen provider (Puter falls back quietly; own-key prompts before falling back).
      const businessMemory = getBusinessMemoryForAgents();
      const payload = {
        checkInput,
        combinedFindings: combinedFindings as Array<Record<string, unknown>>,
        businessMemory,
        searchReport,
        rawFindingsCount: rawFindings.length,
        groundedSourcesCount: groundedSources.length,
        searchDiagnostics,
      };
      await finishVisibilityEvaluation(payload, false);
    } catch (err) {
      if (err instanceof GeminiBusyError) {
        setError(err.message);
        setErrorTechnicalDetails(err.technicalError ?? null);
      } else {
        const rawMessage = err instanceof Error ? err.message : '';
        const lower = rawMessage.toLowerCase();
        let msg: string;
        if (lower.includes('free checks') || lower.includes('daily limit') || lower.includes('limit reached')) {
          msg = rawMessage.toLowerCase().includes('free checks')
            ? rawMessage
            : 'You have reached today’s daily limit for free checks. Your details are still saved—please try again tomorrow.';
        } else if (
          lower.includes('returned nothing') ||
          lower.includes('no results') ||
          lower.includes('no findings') ||
          lower.includes('empty search')
        ) {
          msg = 'The search returned nothing for those questions. Your details are still saved—try adjusting your questions and try again.';
        } else {
          msg = 'Something went wrong with the search. Your details are still saved. Try again in a minute.';
        }
        setError(msg);
        setErrorTechnicalDetails(null);
      }
      setStep(1);
      saveVisibilityLastView({ showResult: false, recordId: null });
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const finishVisibilityEvaluation = async (
    payload: {
      checkInput: VisibilityCheckInput;
      combinedFindings: Array<Record<string, unknown>>;
      businessMemory: AgentMemoryFact[];
      searchReport: SearchProcessOutput | null;
      rawFindingsCount: number;
      groundedSourcesCount: number;
      searchDiagnostics: VisibilityCheckRecord['searchDiagnostics'];
    },
    forceSharedGemini: boolean
  ) => {
    try {
      setStep(3);
      setBusy(true);
      setBusyLabel('Evaluating the 5 visibility areas...');
      setError(null);
      setErrorTechnicalDetails(null);

      const evalData = await apiEvaluateVisibility<VisibilityAreaResult>(
        payload.checkInput as unknown as Record<string, unknown>,
        payload.combinedFindings,
        payload.businessMemory,
        (waiting) =>
          setBusyLabel(
            waiting
              ? 'Waiting a few seconds because the AI is busy...'
              : 'Evaluating the 5 visibility areas...'
          ),
        forceSharedGemini
      );
      const areas: VisibilityAreaResult[] = Array.isArray(evalData.areas) ? evalData.areas : [];

      const greenCount = areas.filter((a) => a.status === 'green').length;
      const yellowCount = areas.filter((a) => a.status === 'yellow').length;
      const overallScore = Math.round(((greenCount * 100 + yellowCount * 60) / (areas.length || 5)));

      const newRecord: VisibilityCheckRecord = {
        id: makeId('vis'),
        createdAt: new Date().toISOString(),
        input: payload.checkInput,
        overallScore,
        areas,
        summary: payload.searchReport?.summary || 'Completed AI visibility audit.',
        provider: evalData.provider,
        mentionReport: evalData.mentionReport,
        memoryFactsUsed: payload.businessMemory.length,
        sourcesCount: payload.groundedSourcesCount,
        findingsCount: payload.rawFindingsCount,
        searchDiagnostics: payload.searchDiagnostics,
      };

      const suggestedCandidates: SuggestedFactCandidate[] = [];
      if (evalData.mentionReport) {
        for (const qr of evalData.mentionReport.questionResults) {
          if (qr.outcome === 'not_found') {
            suggestedCandidates.push({
              text: `Customers ask "${qr.question}", and our business did not appear in search results.`,
              category: 'Customers',
              source: 'scan',
            });
          }
          for (const comp of qr.recommendedInstead) {
            suggestedCandidates.push({
              text: `Competitor cited for "${qr.question}": ${comp}`,
              category: 'Competitors',
              source: 'scan',
            });
          }
        }
      }
      for (const area of areas) {
        if (area.status === 'red' || area.status === 'yellow') {
          suggestedCandidates.push({
            text: `Gap to fix in ${area.title}: ${area.reason}`,
            category: 'About the business',
            source: 'scan',
          });
        }
      }
      const learned =
        suggestedCandidates.length > 0 ? addSuggestedMemoryFacts(suggestedCandidates) : null;
      const learnedNotice =
        learned && learned.addedCount > 0
          ? ` Added ${learned.addedCount} ${learned.addedCount === 1 ? 'suggestion' : 'suggestions'} to Business memory.`
          : '';

      setPendingSharedFallback(null);
      setHistory((prev) => [newRecord, ...prev]);
      setActiveRecord(newRecord);
      saveVisibilityLastView({ showResult: true, recordId: newRecord.id });
      setConfirmationMessage(`Done! Visibility check completed successfully.${learnedNotice}`);
      setTimeout(() => setConfirmationMessage(null), 4500);
      setStep(4);
    } catch (err) {
      if (err instanceof OwnKeyProviderError) {
        setPendingSharedFallback({
          ...payload,
          errorDetail: err.message,
        });
        setStep(1);
        saveVisibilityLastView({ showResult: false, recordId: null });
      } else {
        throw err;
      }
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleUseSharedAiFallback = async () => {
    if (!pendingSharedFallback) return;
    const saved = pendingSharedFallback;
    setPendingSharedFallback(null);
    try {
      await finishVisibilityEvaluation(saved, true);
    } catch (err) {
      if (err instanceof GeminiBusyError) {
        setError(err.message);
        setErrorTechnicalDetails(err.technicalError ?? null);
      } else {
        setError('Something went wrong with the rating step. Your details are still saved. Try again in a minute.');
        setErrorTechnicalDetails(null);
      }
      setStep(1);
      saveVisibilityLastView({ showResult: false, recordId: null });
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

          {effectiveStep === 1 && (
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
        {history.length > 0 && effectiveStep === 1 && (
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
                    saveVisibilityLastView({ showResult: true, recordId: rec.id });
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

      {/* Step 1: Set up from website & simplified form */}
      {effectiveStep === 1 && (
        <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
          {puterNotConnected && (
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

          {pendingSharedFallback && (
            <div
              role="alertdialog"
              aria-modal="false"
              aria-label="Chosen AI provider did not respond"
              className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 space-y-3 text-sm text-amber-950 dark:text-amber-100"
            >
              <p className="font-semibold">{OWN_KEY_FALLBACK_PROMPT}</p>
              <p className="text-xs text-amber-900 dark:text-amber-200">
                {pendingSharedFallback.errorDetail}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleUseSharedAiFallback}
                  className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
                >
                  Use shared AI
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSharedFallback(null)}
                  className="px-4 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-4 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-800 dark:text-red-300 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{error}</span>
                <button
                  type="button"
                  aria-label="Try running the visibility check again"
                  onClick={handleRunCheck}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold transition-colors shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Try again</span>
                </button>
              </div>
              {errorTechnicalDetails && (
                <details className="text-xs text-red-700 dark:text-red-300">
                  <summary className="cursor-pointer font-semibold">Technical details</summary>
                  <pre className="mt-1 p-2 rounded-lg bg-white/80 dark:bg-stone-900 border border-red-200 dark:border-red-800 font-mono text-[11px] whitespace-pre-wrap break-words">
                    {errorTechnicalDetails}
                  </pre>
                </details>
              )}
            </div>
          )}

          {hasSavedFromScan && saveNotice && (
            <div
              role="status"
              aria-live="polite"
              className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 text-sm font-medium text-teal-900 dark:text-teal-200">
                <CheckCircle2 className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
                <span>{saveNotice}</span>
              </div>
              <button
                type="button"
                aria-label="Run my first AI visibility check"
                onClick={handleRunCheck}
                className="btn-accent text-xs px-4 py-2.5 shrink-0"
              >
                <span>Run my first check</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
                Set up from your website
              </h2>
              {isExample && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                  Example only
                </span>
              )}
            </div>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Enter your business name, website, and country. We can read your site and suggest the rest for your review.
            </p>
          </div>

          {exampleBanner && (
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

          {savedProfile && !isExample && (
            <div className="p-4 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-teal-950 dark:text-teal-100">
                    Your saved business: {savedProfile.businessName || 'Unnamed business'}
                    {savedProfile.website ? `, ${savedProfile.website}` : ''}
                  </p>
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Saved only in this browser on this device.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-label={showProfileDetails ? 'Hide saved business details' : 'Edit saved business details'}
                    aria-expanded={showProfileDetails}
                    onClick={() => setShowProfileDetails((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-teal-300 dark:border-teal-700 bg-white dark:bg-stone-900 text-teal-900 dark:text-teal-200 hover:bg-teal-100/60 dark:hover:bg-teal-900/40 transition-colors"
                  >
                    <span>Edit details</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Clear saved business details"
                    onClick={() => setConfirmClearSaved(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
                  >
                    <span>Clear saved details</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Run check with saved business details"
                    onClick={handleRunCheck}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 text-white transition-colors"
                  >
                    <span>Run check</span>
                  </button>
                </div>
              </div>

              {confirmClearSaved && (
                <div
                  role="alertdialog"
                  aria-label="Confirm clearing saved business details"
                  className="p-3 rounded-lg bg-white dark:bg-stone-900 border border-red-200 dark:border-red-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="text-stone-800 dark:text-stone-200 font-medium">
                    Remove your saved business details from this browser and empty the form?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Confirm removing saved details"
                      onClick={handleConfirmClearSaved}
                      className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold transition-colors"
                    >
                      Yes, clear saved details
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel removing saved details"
                      onClick={() => setConfirmClearSaved(false)}
                      className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {scanError && (
            <div
              role="alert"
              className="p-4 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-800 dark:text-red-300 space-y-2"
            >
              <span>{scanError}</span>
              {scanTechnicalDetails && (
                <details className="text-xs text-red-700 dark:text-red-300">
                  <summary className="cursor-pointer font-semibold">Technical details</summary>
                  <pre className="mt-1 p-2 rounded-lg bg-white/80 dark:bg-stone-900 border border-red-200 dark:border-red-800 font-mono text-[11px] whitespace-pre-wrap break-words">
                    {scanTechnicalDetails}
                  </pre>
                </details>
              )}
            </div>
          )}

          <div className="space-y-5">
            {(!savedProfile || isExample || showProfileDetails) && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="vis-business-name" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Business name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="vis-business-name"
                      type="text"
                      required
                      value={businessName}
                      onChange={(e) => handleFieldChange('businessName', e.target.value)}
                      placeholder="e.g. TaskPulse"
                      className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="vis-website" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Website <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="vis-website"
                      type="text"
                      required
                      value={website}
                      onChange={(e) => handleFieldChange('website', e.target.value)}
                      placeholder="e.g. taskpulse.io"
                      className="w-full px-4 py-3 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="vis-country" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Country <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="vis-country"
                      type="text"
                      required
                      value={country}
                      onChange={(e) => handleFieldChange('country', e.target.value)}
                      placeholder="e.g. Canada"
                      className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700">
                  <div className="space-y-0.5 text-xs text-stone-600 dark:text-stone-400">
                    <p className="font-semibold text-stone-900 dark:text-stone-100">
                      Let Rectify Studio fill in your details automatically
                    </p>
                    <p>Uses 1 daily run. Results are cached for 24 hours. Nothing is saved until you review it.</p>
                  </div>
                  <button
                    type="button"
                    disabled={scanningWebsite}
                    aria-label="Scan my website to fill business details"
                    onClick={handleScanWebsite}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors shrink-0"
                  >
                    {scanningWebsite ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>{scanBusyLabel || 'Scanning website...'}</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-4 h-4" aria-hidden="true" />
                        <span>Scan my website</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                    What is your monthly marketing budget?
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(['Nothing', 'Under $50', '$50 to $500', 'More than $500'] as BudgetChoice[]).map((b) => (
                      <button
                        key={b}
                        type="button"
                        aria-label={`Set monthly marketing budget to ${b}`}
                        aria-pressed={budget === b}
                        onClick={() => handleFieldChange('budget', b)}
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
              </>
            )}

            {/* Review what we found screen after website scan */}
            {reviewData && (
              <div className="p-5 sm:p-6 rounded-2xl border-2 border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/25 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
                      Review what we found
                    </h3>
                    <p className="text-xs text-stone-600 dark:text-stone-400">
                      Edit, remove, or keep each item before saving. Website text is treated as plain data for your review.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Discard scanned suggestions"
                    onClick={() => setReviewData(null)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 transition-colors"
                  >
                    Discard
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="rev-what-sells" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      What you sell
                    </label>
                    <input
                      id="rev-what-sells"
                      type="text"
                      value={reviewData.whatSells}
                      onChange={(e) => setReviewData((prev) => (prev ? { ...prev, whatSells: e.target.value } : prev))}
                      placeholder="Not clearly stated on the site — type it here"
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="rev-customers" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Customers
                    </label>
                    <input
                      id="rev-customers"
                      type="text"
                      value={reviewData.customers}
                      onChange={(e) => setReviewData((prev) => (prev ? { ...prev, customers: e.target.value } : prev))}
                      placeholder="Not clearly stated on the site — type it here"
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                    />
                  </div>
                </div>

                {/* Suggested customer questions */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                      Questions customers ask
                    </span>
                    <button
                      type="button"
                      aria-label="Add a customer question"
                      onClick={() =>
                        setReviewData((prev) =>
                          prev && prev.questions.length < 5
                            ? { ...prev, questions: [...prev.questions, { id: makeId('q'), text: '', keep: true }] }
                            : prev
                        )
                      }
                      className="text-xs font-semibold text-teal-800 dark:text-teal-300 hover:underline"
                    >
                      + Add question
                    </button>
                  </div>
                  {reviewData.questions.length === 0 ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400 italic">No questions suggested yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {reviewData.questions.map((q) => (
                        <div
                          key={q.id}
                          className={`flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-xl border bg-white dark:bg-stone-900 ${
                            q.keep ? 'border-stone-200 dark:border-stone-700' : 'border-stone-200/70 opacity-60'
                          }`}
                        >
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 shrink-0">
                            Suggested
                          </span>
                          <input
                            type="text"
                            aria-label="Suggested customer question"
                            value={q.text}
                            onChange={(e) =>
                              setReviewData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      questions: prev.questions.map((item) =>
                                        item.id === q.id ? { ...item, text: e.target.value } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="flex-1 min-w-[180px] px-2.5 py-1.5 text-sm rounded-lg border border-stone-200 dark:border-stone-700 bg-transparent text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                          />
                          <button
                            type="button"
                            aria-label={q.keep ? 'Remove this question' : 'Keep this question'}
                            onClick={() =>
                              setReviewData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      questions: prev.questions.map((item) =>
                                        item.id === q.id ? { ...item, keep: !item.keep } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className={`px-2.5 py-1 text-xs font-semibold rounded-lg border shrink-0 transition-colors ${
                              q.keep
                                ? 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50'
                                : 'border-teal-300 bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                            }`}
                          >
                            {q.keep ? 'Remove' : 'Keep'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Channels found */}
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                    Where you promote (social links found on your site)
                  </span>
                  {reviewData.channels.length === 0 ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400 italic">No social links were found on the site.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {reviewData.channels.map((ch) => (
                        <div
                          key={ch.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-white dark:bg-stone-900 text-xs ${
                            ch.keep ? 'border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-200' : 'border-stone-200 opacity-50 line-through'
                          }`}
                        >
                          <input
                            type="text"
                            aria-label="Channel name"
                            value={ch.text}
                            onChange={(e) =>
                              setReviewData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      channels: prev.channels.map((item) =>
                                        item.id === ch.id ? { ...item, text: e.target.value } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="w-28 bg-transparent focus:outline-none"
                          />
                          <button
                            type="button"
                            aria-label={ch.keep ? `Remove channel ${ch.text}` : `Keep channel ${ch.text}`}
                            onClick={() =>
                              setReviewData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      channels: prev.channels.map((item) =>
                                        item.id === ch.id ? { ...item, keep: !item.keep } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="font-semibold text-teal-800 dark:text-teal-300 hover:underline"
                          >
                            {ch.keep ? 'Remove' : 'Keep'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Competitors found */}
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                    Competitors found in search results (up to 5)
                  </span>
                  {reviewData.competitors.length === 0 ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400 italic">No competitor domains found.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {reviewData.competitors.map((comp) => (
                        <div
                          key={comp.id}
                          className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border bg-white dark:bg-stone-900 text-xs font-mono ${
                            comp.keep ? 'border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-200' : 'border-stone-200 opacity-50 line-through'
                          }`}
                        >
                          <span>{comp.text}</span>
                          <button
                            type="button"
                            aria-label={comp.keep ? `Remove competitor ${comp.text}` : `Keep competitor ${comp.text}`}
                            onClick={() =>
                              setReviewData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      competitors: prev.competitors.map((item) =>
                                        item.id === comp.id ? { ...item, keep: !item.keep } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="font-sans font-semibold text-teal-800 dark:text-teal-300 hover:underline"
                          >
                            {comp.keep ? 'Remove' : 'Keep'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Key facts with quote and source URL */}
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                    Key facts to confirm in Business memory ({reviewData.keyFacts.filter((f) => f.keep).length} kept)
                  </span>
                  {reviewData.keyFacts.length === 0 ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400 italic">No verifiable facts with quotes were extracted.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {reviewData.keyFacts.map((fact) => (
                        <div
                          key={fact.id}
                          className={`p-3.5 rounded-xl border bg-white dark:bg-stone-900 space-y-2 ${
                            fact.keep ? 'border-stone-200 dark:border-stone-700' : 'border-stone-200/60 opacity-55'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                              {fact.category}
                            </span>
                            <button
                              type="button"
                              aria-label={fact.keep ? 'Remove this fact' : 'Keep this fact'}
                              onClick={() =>
                                setReviewData((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        keyFacts: prev.keyFacts.map((item) =>
                                          item.id === fact.id ? { ...item, keep: !item.keep } : item
                                        ),
                                      }
                                    : prev
                                )
                              }
                              className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                                fact.keep
                                  ? 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50'
                                  : 'border-teal-300 bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                              }`}
                            >
                              {fact.keep ? 'Remove' : 'Keep'}
                            </button>
                          </div>
                          <input
                            type="text"
                            aria-label="Key fact text"
                            value={fact.text}
                            onChange={(e) =>
                              setReviewData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      keyFacts: prev.keyFacts.map((item) =>
                                        item.id === fact.id ? { ...item, text: e.target.value } : item
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="w-full px-3 py-1.5 text-sm rounded-lg border border-stone-200 dark:border-stone-700 bg-transparent text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                          />
                          {fact.quote && (
                            <blockquote className="pl-3 border-l-2 border-stone-300 dark:border-stone-600 text-xs italic text-stone-600 dark:text-stone-400">
                              "{fact.quote}"
                            </blockquote>
                          )}
                          {isSafeHttpUrl(fact.sourceUrl) && (
                            <a
                              href={fact.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-mono text-teal-700 dark:text-teal-400 hover:underline break-all"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>{fact.sourceUrl}</span>
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    aria-label="Save reviewed details to my business"
                    onClick={handleSaveReviewToBusiness}
                    className="btn-accent"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>Save to my business</span>
                  </button>
                </div>
              </div>
            )}

            {/* Customer questions always visible and editable */}
            {!reviewData && (
              <div className="space-y-1.5">
                <label htmlFor="vis-questions" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  Questions customers ask (one per line, optional — auto-filled when you scan)
                </label>
                <textarea
                  id="vis-questions"
                  rows={3}
                  value={topQuestions}
                  onChange={(e) => handleFieldChange('topQuestions', e.target.value)}
                  placeholder={'where can I buy nano silver\nbest nano silver brand in Canada\nis nano silver safe for skin care'}
                  className="w-full px-4 py-3 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 resize-y"
                />
              </div>
            )}

            {/* Optional manual details toggle (always open when editing, after failed scan, or when viewing example) */}
            {!reviewData && (!savedProfile || isExample || showProfileDetails) && (
              <div className="space-y-4">
                <button
                  type="button"
                  aria-expanded={showManualDetails}
                  aria-label={showManualDetails ? 'Hide manual business details' : 'Edit or type business details manually'}
                  onClick={() => setShowManualDetails((prev) => !prev)}
                  className="text-xs font-semibold text-teal-800 dark:text-teal-300 hover:underline"
                >
                  {showManualDetails ? 'Hide manual details' : 'Type or edit details manually (optional)'}
                </button>

                {showManualDetails && (
                  <div className="space-y-4 pt-1">
                    <div className="space-y-1.5">
                      <label htmlFor="vis-sells" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                        What you sell
                      </label>
                      <input
                        id="vis-sells"
                        type="text"
                        value={whatSells}
                        onChange={(e) => handleFieldChange('whatSells', e.target.value)}
                        placeholder="e.g. Simple Kanban project management software"
                        className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="vis-customers" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                        Customers
                      </label>
                      <input
                        id="vis-customers"
                        type="text"
                        value={customers}
                        onChange={(e) => handleFieldChange('customers', e.target.value)}
                        placeholder="e.g. Early-stage founders and remote engineering leads"
                        className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="vis-channels" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                        Where you promote
                      </label>
                      <input
                        id="vis-channels"
                        type="text"
                        value={channels}
                        onChange={(e) => handleFieldChange('channels', e.target.value)}
                        placeholder="e.g. Product Hunt, Twitter/X, GitHub"
                        className="w-full px-4 py-3 text-base rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                      />
                    </div>
                  </div>
                )}

                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Saved only in this browser on this device.
                </p>
              </div>
            )}
          </div>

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
      {effectiveStep === 3 && (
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
      {effectiveStep === 4 && activeRecord && (
        <div className="space-y-6">
          {confirmationMessage && (
            <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/80 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-sm font-semibold">
              {confirmationMessage}
            </div>
          )}

          <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
            {typeof activeRecord.sourcesCount === 'number' && typeof activeRecord.findingsCount === 'number' && (
              <p className="text-xs font-medium text-stone-600 dark:text-stone-400">
                Search returned {activeRecord.sourcesCount} sources and {activeRecord.findingsCount} findings.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              {activeRecord.noSearchResults ? (
                <div className="space-y-2 max-w-xl">
                  <span className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                    Not enough data to score
                  </span>
                  <h2 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100">
                    Not enough data to score
                  </h2>
                  <p className="text-sm text-stone-600 dark:text-stone-400">
                    The search did not return any results. Try again, or check your business name and website.
                  </p>
                </div>
              ) : (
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
                        Answered with {getProviderDisplayName(activeRecord.provider)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {activeRecord.noSearchResults ? (
                  <button
                    type="button"
                    aria-label="Try running the visibility check again"
                    onClick={handleRunCheck}
                    className="btn-accent text-xs px-4 py-2.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="Download AI visibility report as JSON"
                    onClick={handleDownloadReport}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download report</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Start a new visibility check"
                  onClick={() => {
                    setStep(1);
                    saveVisibilityLastView({ showResult: false, recordId: null });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl bg-teal-700 hover:bg-teal-800 text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Start a new check</span>
                </button>
              </div>
            </div>

            {!activeRecord.noSearchResults && (
              <div className="space-y-1 text-xs text-stone-500 dark:text-stone-400">
                <p className="italic">
                  Note: This result is an estimate based on public search results, not a full inspection of the website.
                </p>
                <p>
                  Used {activeRecord.memoryFactsUsed ?? 0} facts from your{' '}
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
            )}
          </div>

          {/* Technical details when search failed validation or returned zero findings */}
          {activeRecord.searchDiagnostics && (
            <div className="card-rounded p-6 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
              <h2 className="font-display font-bold text-stone-900 dark:text-stone-100 text-base">
                Technical details
              </h2>
              <p className="text-xs text-stone-600 dark:text-stone-400">
                Search response valid: <strong className="text-stone-900 dark:text-stone-100">{activeRecord.searchDiagnostics.valid ? 'Yes' : 'No'}</strong>
              </p>
              {activeRecord.searchDiagnostics.error && (
                <p className="text-xs text-red-700 dark:text-red-400">
                  Error: {activeRecord.searchDiagnostics.error}
                </p>
              )}
              {activeRecord.searchDiagnostics.validationErrors.length > 0 && (
                <div className="space-y-1">
                  <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                    Validation errors:
                  </span>
                  <ul className="list-disc list-inside text-xs text-stone-600 dark:text-stone-400 space-y-0.5 font-mono">
                    {activeRecord.searchDiagnostics.validationErrors.map((ve, idx) => (
                      <li key={idx}>{ve.path}: {ve.message}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  First 500 characters of raw search text:
                </span>
                <pre className="p-3 rounded-xl bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 text-[11px] font-mono text-stone-700 dark:text-stone-300 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                  {activeRecord.searchDiagnostics.rawTextPreview || '(empty response)'}
                </pre>
              </div>
            </div>
          )}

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
                            : outcome === 'no_results'
                              ? 'No search results'
                              : 'You do not appear';
                      const statusColor =
                        outcome === 'appeared'
                          ? 'text-green-700 dark:text-green-400'
                          : outcome === 'own_site_only'
                            ? 'text-amber-700 dark:text-amber-400'
                            : outcome === 'no_results'
                              ? 'text-stone-500 dark:text-stone-400'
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
          {!activeRecord.noSearchResults && (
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
          )}
        </div>
      )}
    </div>
  );
}
