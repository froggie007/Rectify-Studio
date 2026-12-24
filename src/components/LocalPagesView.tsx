import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  HelpCircle,
  Loader2,
  MapPin,
  Play,
  Share2,
  Send,
} from 'lucide-react';
import { DEFAULT_MODEL } from '../../shared/specs.ts';
import type {
  AiProvider,
  ApprovalRecord,
  ContentRectifyOutput,
  LocalPageMeta,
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
import type { BusinessProfile, LocalTownEntry } from '../lib/storage.ts';
import {
  LOCAL_PAGES_PUBLISHING_TIP,
  LOCAL_PAGES_TRACKING_TIP,
  MAX_LOCAL_TOWNS,
  buildFullHtmlDocument,
  buildPlainPageText,
  buildWordPressHtmlSnippet,
  checkVoiceReadiness,
  chunkTowns,
  countRequiredSearchRuns,
  downloadHtmlFile,
  findTooSimilarDrafts,
  formatTownLines,
  parseTownLines,
  shareOrCopyText,
  slugifyFilename,
  townKey,
} from '../lib/localPages.ts';

interface LocalPageDraft {
  id: string;
  title: string;
  content: string;
  rationale: string;
  citations: string[];
  meta: LocalPageMeta;
  provider?: AiProvider;
  keepAnyway: boolean;
  sentToReview: boolean;
  handoffId: string;
  searchReport: SearchProcessOutput | null;
}

function HelpTip({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center align-middle ml-1.5">
      <button
        type="button"
        aria-label={label}
        onClick={() => setOpen((prev) => !prev)}
        className="p-0.5 rounded-full text-stone-400 hover:text-teal-700 dark:hover:text-teal-300 transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      {open && (
        <span
          role="note"
          className="absolute left-0 top-full mt-1.5 z-30 w-64 p-2.5 rounded-xl bg-stone-900 text-stone-100 text-[11px] font-normal normal-case leading-relaxed shadow-xl border border-stone-700"
        >
          {text}
        </span>
      )}
    </span>
  );
}

export function LocalPagesView({
  onQueueLocalPages,
  onOpenApprovals,
  onOpenSettings,
  providerVersion = 0,
}: {
  onQueueLocalPages: (records: ApprovalRecord[]) => void;
  onOpenApprovals: () => void;
  onOpenSettings?: () => void;
  providerVersion?: number;
}) {
  const initialProfile = loadBusinessProfile();
  const [businessName, setBusinessName] = useState(() => initialProfile?.businessName ?? '');
  const [website, setWebsite] = useState(() => initialProfile?.website ?? '');
  const [country, setCountry] = useState(() => initialProfile?.country ?? '');
  const [service, setService] = useState(() => initialProfile?.localService ?? '');
  const [towns, setTowns] = useState<LocalTownEntry[]>(() => initialProfile?.localTowns ?? []);
  const [townText, setTownText] = useState(() =>
    initialProfile?.localTowns ? formatTownLines(initialProfile.localTowns) : ''
  );
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({});

  const [drafts, setDrafts] = useState<LocalPageDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [includeFaqMarkup, setIncludeFaqMarkup] = useState(false);

  const [pendingWriteFallback, setPendingWriteFallback] = useState<{
    handoff: Record<string, unknown>;
    searchReport: SearchProcessOutput;
    targetTowns: LocalTownEntry[];
    businessName: string;
    website: string;
    country: string;
    service: string;
    errorDetail: string;
  } | null>(null);

  const puterNotConnected = providerVersion >= 0 && loadAiProvider() === 'puter' && !isPuterSignedIn();

  const parsedInfo = useMemo(
    () => parseTownLines(townText, towns),
    [townText, towns]
  );

  // Save profile + town list in the browser whenever fields change
  useEffect(() => {
    const existing = loadBusinessProfile();
    const next: BusinessProfile = {
      businessName,
      country,
      website,
      whatSells: existing?.whatSells ?? '',
      customers: existing?.customers ?? '',
      topQuestions: existing?.topQuestions ?? '',
      channels: existing?.channels ?? '',
      budget: existing?.budget ?? 'Nothing',
      localService: service,
      localTowns: towns,
    };
    if (hasBusinessProfileContent(next)) {
      saveBusinessProfile(next);
    }
  }, [businessName, country, website, service, towns]);

  const handleTownTextChange = (value: string) => {
    setTownText(value);
    const parsed = parseTownLines(value, towns);
    setTowns(parsed.towns);
  };

  const handleUpdateTownDetail = (
    key: string,
    field: keyof Omit<LocalTownEntry, 'town' | 'province'>,
    value: string
  ) => {
    setTowns((prev) =>
      prev.map((item) =>
        townKey(item.town, item.province) === key ? { ...item, [field]: value } : item
      )
    );
  };

  const similarityMap = useMemo(
    () =>
      findTooSimilarDrafts(
        drafts.map((d) => ({
          id: d.id,
          town: d.meta.town,
          province: d.meta.province,
          content: d.content,
        })),
        businessName
      ),
    [drafts, businessName]
  );

  const requiredChecks = countRequiredSearchRuns(towns.length);

  const runWritingStep = async (
    payload: {
      handoff: Record<string, unknown>;
      searchReport: SearchProcessOutput;
      targetTowns: LocalTownEntry[];
      businessName: string;
      website: string;
      country: string;
      service: string;
    },
    forceSharedGemini: boolean
  ) => {
    setBusy(true);
    setBusyLabel('Writing your local page drafts...');
    setError(null);
    setPendingWriteFallback(null);

    const businessMemory = getBusinessMemoryForAgents();
    const crInput = {
      handoff: payload.handoff,
      search_report: payload.searchReport,
      existing_content: null,
      ...(businessMemory.length > 0 ? { business_memory: businessMemory } : {}),
      local_pages_request: {
        business_name: payload.businessName,
        website: payload.website,
        country: payload.country,
        main_service: payload.service,
        towns: payload.targetTowns.map((t) => ({
          town: t.town,
          province: t.province,
          local_details_owner_provided: {
            areas_or_neighbourhoods_served: t.areasServed.trim() || null,
            travel_time: t.travelTime.trim() || null,
            local_job_example_no_private_details: t.jobExample.trim() || null,
            customer_review_quote: t.reviewQuote.trim() || null,
            customer_review_source: t.reviewSource.trim() || null,
          },
        })),
      },
    };

    try {
      const crResult = await apiRunAgent<ContentRectifyOutput>({
        agentId: 'content_rectify',
        model: DEFAULT_MODEL,
        runtimeInput: crInput,
        forceSharedGemini,
        onBusyWait: (waiting) =>
          setBusyLabel(
            waiting
              ? 'Waiting a few seconds because the AI is busy...'
              : 'Writing your local page drafts...'
          ),
      });

      const plan = crResult.valid ? crResult.parsed : null;
      if (!plan || plan.actions.length === 0) {
        setError(
          plan?.summary ||
            'No drafts were returned. Try adding more local details for each town and run again.'
        );
        return;
      }

      const handoffId =
        typeof payload.handoff.handoff_id === 'string'
          ? payload.handoff.handoff_id
          : makeId('ho');

      const nextDrafts: LocalPageDraft[] = plan.actions.map((act, idx) => {
        const matchedTown =
          payload.targetTowns.find((t) =>
            (act.title || act.content || '').toLowerCase().includes(t.town.toLowerCase())
          ) ?? payload.targetTowns[idx] ?? payload.targetTowns[0];

        const contentText = act.content || '';
        const needsLocalDetails = contentText.toLowerCase().includes('needs your local details');
        const meta: LocalPageMeta = {
          town: matchedTown.town,
          province: matchedTown.province,
          service: payload.service,
          businessName: payload.businessName,
          website: payload.website,
          country: payload.country,
          areasServed: matchedTown.areasServed.trim() || undefined,
          travelTime: matchedTown.travelTime.trim() || undefined,
          jobExample: matchedTown.jobExample.trim() || undefined,
          reviewQuote: matchedTown.reviewQuote.trim() || undefined,
          reviewSource: matchedTown.reviewSource.trim() || undefined,
          needsLocalDetails,
        };

        return {
          id: makeId('lp'),
          title: act.title || `${payload.service} in ${matchedTown.town}`,
          content: contentText,
          rationale: act.rationale || '',
          citations: Array.isArray(act.citations) ? act.citations : [],
          meta,
          provider: crResult.provider,
          keepAnyway: false,
          sentToReview: false,
          handoffId,
          searchReport: payload.searchReport,
        };
      });

      setDrafts(nextDrafts);
      setNotice(
        `Created ${nextDrafts.length} ${nextDrafts.length === 1 ? 'draft' : 'drafts'}. Every draft needs your review before you publish it yourself.`
      );
    } catch (err) {
      if (err instanceof OwnKeyProviderError) {
        setPendingWriteFallback({
          ...payload,
          errorDetail: err.message,
        });
      } else if (err instanceof GeminiBusyError) {
        setError(err.message);
      } else {
        setError(
          err instanceof Error && err.message.toLowerCase().includes('free checks')
            ? err.message
            : 'We could not write the drafts right now. Please try again in a minute.'
        );
      }
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleGenerate = async () => {
    setError(null);
    setNotice(null);
    setPendingWriteFallback(null);

    const cleanName = businessName.trim();
    const cleanService = service.trim();
    const cleanWebsite = website.trim();
    const cleanCountry = country.trim();

    if (!cleanName) {
      setError('Please enter your business name.');
      return;
    }
    if (!cleanService) {
      setError('Please enter your main service (for example "plumber").');
      return;
    }
    if (towns.length === 0) {
      setError('Please enter at least one town, with the province or state.');
      return;
    }
    if (parsedInfo.tooMany) {
      setError(`Please enter up to ${MAX_LOCAL_TOWNS} towns at a time.`);
      return;
    }
    if (parsedInfo.missingProvinceLines.length > 0) {
      setError(
        `Please include the province or state after a comma for: ${parsedInfo.missingProvinceLines.join(', ')}.`
      );
      return;
    }

    const batches = chunkTowns(towns);
    const mergedFindings: SearchProcessOutput['findings'] = [];
    const summaries: string[] = [];
    const lastHandoffId = makeId('ho');

    setBusy(true);
    try {
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const queries = batch.map((t) =>
          `${cleanService} ${t.town} ${t.province}`.trim()
        );
        const batchLabel =
          batches.length > 1
            ? `Searching towns (group ${i + 1} of ${batches.length})...`
            : 'Searching local details for your towns...';
        setBusyLabel(batchLabel);

        const spResult = await apiRunAgent<SearchProcessOutput>({
          agentId: 'search_process',
          model: DEFAULT_MODEL,
          toolMode: 'live',
          runtimeInput: {
            handoff: {
              handoff_id: lastHandoffId,
              from_agent: 'orchestrator',
              to_agent: 'search_process',
              task: `Find real local facts, relevant neighbourhood/area context, and official local references for ${cleanService} in these towns${cleanCountry ? ` (${cleanCountry})` : ''}: ${batch.map((t) => `${t.town}, ${t.province}`).join('; ')}.`,
              context: {
                target_domain: cleanWebsite || null,
                queries,
                constraints: [
                  ...(cleanCountry ? [`Country: ${cleanCountry}`] : []),
                  'Return exact source URLs and short verbatim quotes only.',
                ],
              },
              expected_output: 'search_report',
              requires_approval: false,
            },
          },
          onBusyWait: (waiting) =>
            setBusyLabel(
              waiting ? 'Waiting a few seconds because the AI is busy...' : batchLabel
            ),
        });

        if (spResult.valid && spResult.parsed) {
          if (Array.isArray(spResult.parsed.findings)) {
            mergedFindings.push(...spResult.parsed.findings);
          }
          if (spResult.parsed.summary) {
            summaries.push(spResult.parsed.summary);
          }
        }
      }

      const combinedSearchReport: SearchProcessOutput = {
        status: mergedFindings.length > 0 ? 'ok' : 'partial',
        findings: mergedFindings,
        summary:
          summaries.join(' ') ||
          `Completed ${batches.length} search ${batches.length === 1 ? 'run' : 'runs'} for ${towns.length} ${towns.length === 1 ? 'town' : 'towns'}.`,
        recommended_next: 'dispatch_content_rectify',
      };

      const handoff = {
        handoff_id: lastHandoffId,
        from_agent: 'orchestrator',
        to_agent: 'content_rectify',
        task: `Draft one useful local service page per town for ${cleanName} (${cleanService}).`,
        context: {
          target_domain: cleanWebsite || null,
          queries: towns.map((t) => `${cleanService} ${t.town} ${t.province}`.trim()),
          constraints: [
            'Follow LOCAL PAGES RULES strictly.',
            'Never invent reviews, ratings, prices, years in business, or licences.',
          ],
        },
        expected_output: 'rectification_plan',
        requires_approval: true,
      };

      await runWritingStep(
        {
          handoff,
          searchReport: combinedSearchReport,
          targetTowns: towns,
          businessName: cleanName,
          website: cleanWebsite,
          country: cleanCountry,
          service: cleanService,
        },
        false
      );
    } catch (err) {
      setError(
        err instanceof GeminiBusyError
          ? err.message
          : err instanceof Error && err.message.toLowerCase().includes('free checks')
            ? err.message
            : 'The local search could not finish. Please try again in a minute.'
      );
      setBusy(false);
      setBusyLabel('');
    }
  };

  const handleUseSharedAiFallback = async () => {
    if (!pendingWriteFallback) return;
    const saved = pendingWriteFallback;
    await runWritingStep(saved, true);
  };

  const handleSendToReview = (draft: LocalPageDraft) => {
    const matches = similarityMap[draft.id] ?? [];
    if (matches.length > 0 && !draft.keepAnyway) return;
    const record: ApprovalRecord = {
      id: makeId('apr'),
      createdAt: new Date().toISOString(),
      runLabel: `Local page: ${draft.meta.town}, ${draft.meta.province}`,
      handoffId: draft.handoffId,
      targetDomain: draft.meta.website || null,
      action: {
        action: 'create_post',
        target_url: null,
        title: draft.title,
        content: draft.content,
        rationale:
          draft.rationale ||
          `Local page draft for ${draft.meta.service} in ${draft.meta.town}, ${draft.meta.province}.`,
        citations: draft.citations,
        requires_approval: true,
      },
      searchReport: draft.searchReport,
      state: 'pending',
      reviewerNote: '',
      reviewedAt: null,
      lastVerification: null,
      localPage: draft.meta,
    };
    onQueueLocalPages([record]);
    setDrafts((prev) =>
      prev.map((d) => (d.id === draft.id ? { ...d, sentToReview: true } : d))
    );
    setNotice(`Sent "${draft.meta.town}" draft to Review and approve.`);
  };

  const flashCopied = (key: string, msg?: string) => {
    setCopiedKey(key);
    if (msg) setNotice(msg);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
  };

  const handleCopyPlain = async (draft: LocalPageDraft) => {
    const text = buildPlainPageText({
      title: draft.title,
      content: draft.content,
      citations: draft.citations,
    });
    await navigator.clipboard.writeText(text);
    flashCopied(`plain-${draft.id}`);
  };

  const handleCopyWordPressHtml = async (draft: LocalPageDraft) => {
    const html = buildWordPressHtmlSnippet({
      title: draft.title,
      content: draft.content,
      citations: draft.citations,
      meta: draft.meta,
      includeFaqMarkup,
    });
    await navigator.clipboard.writeText(html);
    flashCopied(`wp-${draft.id}`);
  };

  const handleDownloadHtml = (draft: LocalPageDraft) => {
    const fullHtml = buildFullHtmlDocument({
      title: draft.title,
      content: draft.content,
      citations: draft.citations,
      meta: draft.meta,
      includeFaqMarkup,
    });
    const filename = slugifyFilename(`${draft.meta.service}-${draft.meta.town}-${draft.meta.province}`);
    downloadHtmlFile(filename, fullHtml);
    flashCopied(`dl-${draft.id}`, `Downloaded ${filename}.html`);
  };

  const handleShare = async (draft: LocalPageDraft) => {
    const text = buildPlainPageText({
      title: draft.title,
      content: draft.content,
      citations: draft.citations,
    });
    const mode = await shareOrCopyText({ title: draft.title, text });
    flashCopied(
      `share-${draft.id}`,
      mode === 'shared' ? 'Shared draft.' : 'Sharing is not supported here, so the text was copied.'
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
        <div className="space-y-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Local search pages</span>
          </span>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100">
            Local pages
            <HelpTip
              label="Help about Local pages"
              text="Create one useful, honest page draft for each town your business actually serves. You review, copy, and publish every page yourself."
            />
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
            Make one honest page per town you serve to help local customers find you. Nothing is published automatically.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs text-teal-900 dark:text-teal-200 leading-relaxed">
            <strong>Tip:</strong> {LOCAL_PAGES_PUBLISHING_TIP}
          </div>
          <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 text-xs text-stone-700 dark:text-stone-300 leading-relaxed">
            <strong>How to track it:</strong> {LOCAL_PAGES_TRACKING_TIP}
          </div>
        </div>

        {puterNotConnected && (
          <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
            Free AI (Puter) is not connected, so writing uses today&apos;s shared allowance.{' '}
            <button
              type="button"
              onClick={() => onOpenSettings?.()}
              className="font-semibold underline hover:opacity-80"
            >
              Connect Puter in Settings.
            </button>
          </div>
        )}

        {/* Profile & Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label htmlFor="lp-business-name" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              Business name
            </label>
            <input
              id="lp-business-name"
              type="text"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g. Maple Plumbing"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="lp-website" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              Website
            </label>
            <input
              id="lp-website"
              type="text"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="e.g. mapleplumbing.ca"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="lp-country" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              Country
            </label>
            <input
              id="lp-country"
              type="text"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder="e.g. Canada"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="lp-service" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
            Main service
            <HelpTip
              label="Help about main service"
              text="The main thing customers search for, such as plumber, roof repair, electrician, or physiotherapist."
            />
          </label>
          <input
            id="lp-service"
            type="text"
            value={service}
            onChange={(e) => setService(e.target.value)}
            placeholder="e.g. plumber"
            className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="lp-towns" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
            Towns you serve (one per line, maximum {MAX_LOCAL_TOWNS}, with province or state)
            <HelpTip
              label="Help about town list"
              text="Write one town per line with a comma and province or state, like: Oakville, Ontario. Your list is saved in this browser."
            />
          </label>
          <textarea
            id="lp-towns"
            rows={4}
            value={townText}
            onChange={(e) => handleTownTextChange(e.target.value)}
            placeholder={'Oakville, Ontario\nBurlington, Ontario'}
            className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 font-mono"
          />
          {parsedInfo.tooMany && (
            <p className="text-xs font-semibold text-red-700 dark:text-red-400">
              Only the first {MAX_LOCAL_TOWNS} towns are used at a time. You entered {parsedInfo.totalNonEmpty}.
            </p>
          )}
          {parsedInfo.missingProvinceLines.length > 0 && (
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
              Add a comma and province or state for: {parsedInfo.missingProvinceLines.join(', ')}
            </p>
          )}
        </div>

        {/* Optional local details per town */}
        {towns.length > 0 && (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">
              Real local details (optional, recommended)
              <HelpTip
                label="Help about local details"
                text="Everything you enter here counts as owner-provided. Real local facts stop your town pages from looking identical."
              />
            </p>
            <div className="space-y-2">
              {towns.map((t) => {
                const key = townKey(t.town, t.province);
                const isOpen = Boolean(openDetails[key]);
                const hasDetails = Boolean(
                  t.areasServed.trim() ||
                    t.travelTime.trim() ||
                    t.jobExample.trim() ||
                    t.reviewQuote.trim()
                );
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-stone-800/40"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setOpenDetails((prev) => ({ ...prev, [key]: !isOpen }))
                      }
                      className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left text-xs font-semibold text-stone-800 dark:text-stone-200"
                    >
                      <span>
                        {t.town}
                        {t.province ? `, ${t.province}` : ''} — Add local details (recommended)
                        {hasDetails && (
                          <span className="ml-2 text-teal-700 dark:text-teal-300">
                            (added)
                          </span>
                        )}
                      </span>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-4 pb-4 space-y-3 text-xs border-t border-stone-200 dark:border-stone-700 pt-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor={`areas-${key}`} className="block font-semibold text-stone-700 dark:text-stone-300">
                              Areas or neighbourhoods served
                            </label>
                            <input
                              id={`areas-${key}`}
                              type="text"
                              value={t.areasServed}
                              onChange={(e) => handleUpdateTownDetail(key, 'areasServed', e.target.value)}
                              placeholder="e.g. Bronte, Glen Abbey, Old Oakville"
                              className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor={`travel-${key}`} className="block font-semibold text-stone-700 dark:text-stone-300">
                              Travel time
                            </label>
                            <input
                              id={`travel-${key}`}
                              type="text"
                              value={t.travelTime}
                              onChange={(e) => handleUpdateTownDetail(key, 'travelTime', e.target.value)}
                              placeholder="e.g. About 20 minutes from our shop"
                              className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label htmlFor={`job-${key}`} className="block font-semibold text-stone-700 dark:text-stone-300">
                            Local job example (no private customer details)
                          </label>
                          <textarea
                            id={`job-${key}`}
                            rows={2}
                            value={t.jobExample}
                            onChange={(e) => handleUpdateTownDetail(key, 'jobExample', e.target.value)}
                            placeholder="e.g. Replaced a basement sump pump in a 1970s bungalow after spring thaw."
                            className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor={`quote-${key}`} className="block font-semibold text-stone-700 dark:text-stone-300">
                              Real customer review quote (with permission)
                            </label>
                            <textarea
                              id={`quote-${key}`}
                              rows={2}
                              value={t.reviewQuote}
                              onChange={(e) => handleUpdateTownDetail(key, 'reviewQuote', e.target.value)}
                              placeholder="Only paste a real quote you have permission to share."
                              className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor={`source-${key}`} className="block font-semibold text-stone-700 dark:text-stone-300">
                              Review source (e.g. Google Review, Jane D.)
                            </label>
                            <input
                              id={`source-${key}`}
                              type="text"
                              value={t.reviewSource}
                              onChange={(e) => handleUpdateTownDetail(key, 'reviewSource', e.target.value)}
                              placeholder="Required for search engine review markup"
                              className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Daily check notice + Start button */}
        <div className="pt-2 flex flex-wrap items-center justify-between gap-4 border-t border-stone-200 dark:border-stone-800">
          <p className="text-xs text-stone-600 dark:text-stone-400">
            {towns.length > 0 ? (
              <>
                This will use{' '}
                <strong className="text-stone-900 dark:text-stone-100">
                  {requiredChecks} daily search {requiredChecks === 1 ? 'check' : 'checks'}
                </strong>{' '}
                (1 per group of up to 5 towns). Writing uses your chosen AI provider.
              </>
            ) : (
              'Add at least 1 town to see how many daily checks will be used.'
            )}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={handleGenerate}
            className="btn-accent"
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{busy ? busyLabel || 'Working...' : 'Create local page drafts'}</span>
          </button>
        </div>

        {pendingWriteFallback && (
          <div
            role="alertdialog"
            aria-modal="false"
            aria-label="Chosen AI provider did not respond"
            className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 space-y-3 text-sm text-amber-950 dark:text-amber-100"
          >
            <p className="font-semibold">{OWN_KEY_FALLBACK_PROMPT}</p>
            <p className="text-xs text-amber-900 dark:text-amber-200">
              {pendingWriteFallback.errorDetail}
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
                onClick={() => setPendingWriteFallback(null)}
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
            className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-sm text-red-800 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {notice && (
          <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-xs font-semibold text-teal-900 dark:text-teal-200 flex flex-wrap items-center justify-between gap-2">
            <span>{notice}</span>
            {drafts.some((d) => d.sentToReview) && (
              <button
                type="button"
                onClick={onOpenApprovals}
                className="underline font-bold"
              >
                Open Review and approve
              </button>
            )}
          </div>
        )}
      </div>

      {/* Draft Cards */}
      {drafts.length > 0 && (
        <div className="space-y-5">
          {drafts.map((draft) => {
            const simMatches = similarityMap[draft.id] ?? [];
            const isTooSimilar = simMatches.length > 0;
            const blockedFromReview = isTooSimilar && !draft.keepAnyway;
            const needsDetails = draft.content.toLowerCase().includes('needs your local details');

            return (
              <div
                key={draft.id}
                className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 flex-1 min-w-[220px]">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-200 font-bold">
                        Draft: needs your approval
                      </span>
                      {needsDetails && (
                        <span className="px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-900 dark:bg-orange-950/80 dark:text-orange-200 font-bold">
                          Needs your local details
                        </span>
                      )}
                      {draft.provider && (
                        <span className="font-medium text-teal-800 dark:text-teal-300">
                          Answered with {getProviderDisplayName(draft.provider)}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      aria-label={`Title for ${draft.meta.town}`}
                      value={draft.title}
                      onChange={(e) =>
                        setDrafts((prev) =>
                          prev.map((d) =>
                            d.id === draft.id ? { ...d, title: e.target.value } : d
                          )
                        )
                      }
                      className="w-full font-display font-bold text-lg text-stone-900 dark:text-stone-100 bg-transparent border-b border-transparent focus:border-teal-700 focus:outline-none py-0.5"
                    />
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {draft.meta.town}
                      {draft.meta.province ? `, ${draft.meta.province}` : ''}
                    </p>
                  </div>
                </div>

                {isTooSimilar && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <p className="font-bold">Too similar. Add more local details</p>
                        <p className="text-amber-900 dark:text-amber-200 mt-0.5">
                          Matches{' '}
                          {simMatches
                            .map((m) => `${m.otherTown} (${Math.round(m.score * 100)}%)`)
                            .join(', ')}{' '}
                          after removing town and business names.
                        </p>
                      </div>
                    </div>
                    {!draft.keepAnyway && (
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((prev) =>
                            prev.map((d) =>
                              d.id === draft.id ? { ...d, keepAnyway: true } : d
                            )
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-amber-700 bg-white dark:bg-stone-900 text-amber-900 dark:text-amber-200 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
                      >
                        Keep anyway
                      </button>
                    )}
                  </div>
                )}

                <textarea
                  aria-label={`Draft text for ${draft.meta.town}`}
                  rows={12}
                  value={draft.content}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((d) =>
                        d.id === draft.id
                          ? { ...d, content: e.target.value, keepAnyway: false }
                          : d
                      )
                    )
                  }
                  className="w-full p-4 rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/60 text-xs font-mono text-stone-800 dark:text-stone-200 leading-relaxed"
                />

                {(() => {
                  const voiceChecks = checkVoiceReadiness(draft.content, { town: draft.meta.town });
                  if (voiceChecks.length === 0) return null;
                  return (
                    <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-700 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-stone-900 dark:text-stone-100">
                          Voice-ready check
                        </span>
                        <span className="text-[11px] text-stone-600 dark:text-stone-400">
                          A good habit for spoken answers
                        </span>
                      </div>
                      <div className="space-y-2">
                        {voiceChecks.map((check, idx) => (
                          <div key={idx} className="p-2.5 rounded-lg bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 space-y-1.5">
                            <p className="font-semibold text-stone-800 dark:text-stone-200">{check.question}</p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                              <span className={check.startsDirectly ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-amber-700 dark:text-amber-300 font-semibold'}>
                                {check.startsDirectly ? 'Yes' : 'Needs tweak'}: Starts directly
                              </span>
                              <span className={check.shortEnough ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-amber-700 dark:text-amber-300 font-semibold'}>
                                {check.shortEnough ? 'Yes' : 'Needs tweak'}: Short enough ({check.openingWords} words)
                              </span>
                              {check.namesTown !== null && (
                                <span className={check.namesTown ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-amber-700 dark:text-amber-300 font-semibold'}>
                                  {check.namesTown ? 'Yes' : 'Needs tweak'}: Names {draft.meta.town}
                                </span>
                              )}
                            </div>
                            {check.tips.length > 0 && (
                              <ul className="list-disc list-inside text-[11px] text-stone-600 dark:text-stone-400 space-y-0.5">
                                {check.tips.map((tip, tIdx) => (
                                  <li key={tIdx}>{tip}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <label className="flex items-start gap-2 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeFaqMarkup}
                    onChange={(e) => setIncludeFaqMarkup(e.target.checked)}
                    className="mt-0.5 accent-teal-700"
                  />
                  <span>Include FAQ markup (does not show in Google results anymore, harmless)</span>
                </label>

                {draft.citations.length > 0 && (
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Sources used: {draft.citations.length}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={blockedFromReview || draft.sentToReview}
                    onClick={() => handleSendToReview(draft)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-stone-300 dark:disabled:bg-stone-700 disabled:text-stone-500 text-white text-xs font-semibold transition-colors"
                  >
                    {draft.sentToReview ? (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{draft.sentToReview ? 'Sent to review' : 'Send to review'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyPlain(draft)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                  >
                    {copiedKey === `plain-${draft.id}` ? (
                      <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedKey === `plain-${draft.id}` ? 'Copied!' : 'Copy page text'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyWordPressHtml(draft)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                  >
                    {copiedKey === `wp-${draft.id}` ? (
                      <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {copiedKey === `wp-${draft.id}` ? 'Copied HTML!' : 'Copy as HTML for WordPress'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadHtml(draft)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download as HTML file</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShare(draft)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Share</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
