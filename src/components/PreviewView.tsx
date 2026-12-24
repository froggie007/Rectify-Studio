import { useState } from 'react';
import {
  Eye,
  Smartphone,
  Monitor,
  Copy,
  Download,
  ClipboardCheck,
  ExternalLink,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  FileText,
  Share2,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import type { ApprovalRecord, ApprovalState, LocalPageMeta, PipelineRun, RectificationAction } from '../../shared/specs.ts';
import {
  buildFaqPageJsonLd,
  buildFullHtmlDocument,
  buildLocalBusinessJsonLd,
  buildPlainPageText,
  buildWordPressHtmlSnippet,
  checkVoiceReadiness,
  downloadHtmlFile,
  extractQaPairs,
  shareOrCopyText,
  slugifyFilename,
} from '../lib/localPages.ts';

interface PreviewableItem {
  id: string;
  title: string;
  rationale: string;
  content: string;
  citations: string[];
  targetDomain?: string | null;
  targetUrl?: string | null;
  actionType?: string;
  localPage?: LocalPageMeta;
  state?: ApprovalState;
}

export function PreviewView({
  approvals,
  runs,
  initialItemId,
  onGoToPipeline,
}: {
  approvals: ApprovalRecord[];
  runs: PipelineRun[];
  initialItemId?: string | null;
  onGoToPipeline: () => void;
}) {
  // Flatten all available items from approvals and runs
  const allItems: PreviewableItem[] = [];

  for (const apr of approvals) {
    allItems.push({
      id: apr.id,
      title: apr.action.title || 'Untitled Action',
      rationale: apr.action.rationale || '',
      content: apr.action.content || '',
      citations: apr.action.citations || [],
      targetDomain: apr.targetDomain,
      targetUrl: apr.action.target_url,
      actionType: apr.action.action,
      localPage: apr.localPage,
      state: apr.state,
    });
  }

  for (const r of runs) {
    if (r.lastRectificationPlan?.actions) {
      for (let i = 0; i < r.lastRectificationPlan.actions.length; i++) {
        const act = r.lastRectificationPlan.actions[i];
        const id = `run_${r.id}_${i}`;
        // Avoid duplicate if already in approvals
        if (!allItems.some((item) => item.title === act.title && item.content === act.content)) {
          allItems.push({
            id,
            title: act.title || 'Pipeline Action',
            rationale: act.rationale || '',
            content: act.content || '',
            citations: r.lastSearchReport?.findings.map((f) => f.source_url).filter(Boolean) as string[] || [],
            targetDomain: r.targetDomain,
            targetUrl: act.target_url,
            actionType: act.action,
          });
        }
      }
    }
  }

  const [selectedId, setSelectedId] = useState<string>(() => {
    if (initialItemId && allItems.some((i) => i.id === initialItemId)) {
      return initialItemId;
    }
    return allItems[0]?.id ?? '';
  });

  const [deviceMode, setDeviceMode] = useState<'desktop' | 'phone'>('desktop');
  const [activeTab, setActiveTab] = useState<'web' | 'ai' | 'seo'>('web');
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showHelpTip, setShowHelpTip] = useState<string | null>(null);
  const [includeFaqMarkup, setIncludeFaqMarkup] = useState(false);

  const currentItem = allItems.find((i) => i.id === selectedId) ?? allItems[0] ?? null;

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  if (allItems.length === 0 || !currentItem) {
    return (
      <div className="card-rounded p-10 sm:p-16 max-w-xl mx-auto text-center space-y-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
        <div className="w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center mx-auto shadow-sm">
          <Eye className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h2 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100">
            No content to preview yet
          </h2>
          <p className="text-stone-600 dark:text-stone-400 text-sm leading-relaxed max-w-md mx-auto">
            Create content or run a visibility check first, then use the Preview button to review your content here before approving.
          </p>
        </div>

        <div className="pt-4">
          <button
            type="button"
            onClick={onGoToPipeline}
            className="btn-accent"
          >
            <span>Create content now</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Top Header & Selector */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Content Previewer
          </span>
          <h1 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100 mt-1">
            Preview Created Content
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Read-only preview. Displays existing results without calling AI or using runs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {allItems.length > 1 && (
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="px-3 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100"
              aria-label="Select item to preview"
            >
              {allItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title.length > 45 ? item.title.slice(0, 45) + '...' : item.title}
                </option>
              ))}
            </select>
          )}

          {/* Device width toggle */}
          <div className="inline-flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
            <button
              type="button"
              onClick={() => setDeviceMode('desktop')}
              className={`p-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 ${
                deviceMode === 'desktop'
                  ? 'bg-white dark:bg-stone-700 text-teal-800 dark:text-teal-300 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
              title="Desktop width view"
            >
              <Monitor className="w-4 h-4" />
              <span className="hidden sm:inline">Desktop</span>
            </button>
            <button
              type="button"
              onClick={() => setDeviceMode('phone')}
              className={`p-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 ${
                deviceMode === 'phone'
                  ? 'bg-white dark:bg-stone-700 text-teal-800 dark:text-teal-300 shadow-xs'
                  : 'text-stone-600 dark:text-stone-400'
              }`}
              title="Phone width view"
            >
              <Smartphone className="w-4 h-4" />
              <span className="hidden sm:inline">Phone</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleCopyText(currentItem.content)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
          >
            {copied ? <ClipboardCheck className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied!' : currentItem.localPage ? 'Copy page text' : 'Copy text'}</span>
          </button>

          {currentItem.localPage && (
            <>
              <button
                type="button"
                onClick={() =>
                  handleCopyText(
                    buildWordPressHtmlSnippet({
                      title: currentItem.title,
                      content: currentItem.content,
                      citations: currentItem.citations,
                      meta: currentItem.localPage!,
                      includeFaqMarkup,
                    })
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copy as HTML for WordPress</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const html = buildFullHtmlDocument({
                    title: currentItem.title,
                    content: currentItem.content,
                    citations: currentItem.citations,
                    meta: currentItem.localPage!,
                    includeFaqMarkup,
                  });
                  const file = slugifyFilename(
                    `${currentItem.localPage!.service}-${currentItem.localPage!.town}-${currentItem.localPage!.province}`
                  );
                  downloadHtmlFile(file, html);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download as HTML file</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void shareOrCopyText({
                    title: currentItem.title,
                    text: buildPlainPageText({
                      title: currentItem.title,
                      content: currentItem.content,
                      citations: currentItem.citations,
                    }),
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Share</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="card-rounded bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-2 flex flex-wrap items-center gap-2">
        {[
          {
            id: 'web' as const,
            label: 'As a web page',
            tip: 'This shows how your content looks to visitors reading your blog or FAQ page.',
          },
          {
            id: 'ai' as const,
            label: 'As an AI answer',
            tip: 'This is an example of how AI search engines might summarize your answer with a source link.',
          },
          {
            id: 'seo' as const,
            label: 'For search engines',
            tip: 'This structured data helps search engines and AI parsers understand your content accurately.',
          },
        ].map((tab) => {
          const active = activeTab === tab.id;
          const showingTip = showHelpTip === tab.id;
          return (
            <div key={tab.id} className="relative flex-1 min-w-[140px]">
              <button
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`w-full px-4 py-2.5 text-xs font-semibold rounded-xl transition-all flex items-center justify-between ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-700'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowHelpTip(showingTip ? null : tab.id);
                  }}
                  className="p-1 rounded-full hover:bg-black/10 transition-colors"
                  title="Help tip"
                >
                  <HelpCircle className="w-3.5 h-3.5 opacity-80" />
                </span>
              </button>

              {showingTip && (
                <div className="absolute top-full left-0 right-0 mt-2 z-20 p-3 bg-stone-900 text-stone-100 text-xs rounded-xl shadow-xl border border-stone-700 leading-relaxed">
                  {tab.tip}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Preview Container (Desktop vs Phone width container) */}
      <div className={`transition-all duration-300 mx-auto ${deviceMode === 'phone' ? 'max-w-sm border-8 border-stone-800 rounded-[40px] p-6 bg-white dark:bg-stone-900 shadow-2xl my-6' : 'max-w-4xl'}`}>
        
        {/* TAB 1: As a web page */}
        {activeTab === 'web' && (
          <article className="card-rounded p-6 sm:p-10 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
            <div className="space-y-3 border-b border-stone-200 dark:border-stone-800 pb-6">
              <div className="flex flex-wrap items-center gap-2">
                {currentItem.localPage && currentItem.state !== 'approved' && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                    Draft: needs your approval
                  </span>
                )}
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300">
                  {currentItem.localPage ? 'Local page' : currentItem.actionType || 'Blog Post / FAQ'}
                </span>
                <span className="text-xs text-stone-500 font-mono">{currentItem.targetDomain || 'website.com'}</span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100 leading-snug">
                {currentItem.title}
              </h1>
              <p className="text-sm text-stone-600 dark:text-stone-400 italic">
                {currentItem.rationale}
              </p>
            </div>

            <div className="space-y-4 text-stone-800 dark:text-stone-200 text-sm sm:text-base leading-relaxed whitespace-pre-wrap">
              {currentItem.content || 'No detailed content provided for this item yet.'}
            </div>

            {currentItem.citations.length > 0 && (
              <div className="pt-6 border-t border-stone-200 dark:border-stone-800 space-y-3">
                <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>Sources Used</span>
                </h3>
                <ul className="space-y-1.5 text-xs">
                  {currentItem.citations.map((cite, i) => (
                    <li key={i} className="flex items-center gap-2 text-teal-700 dark:text-teal-400 font-mono">
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <a href={cite} target="_blank" rel="noreferrer" className="hover:underline truncate">
                        {cite}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        )}

        {/* TAB 2: As an AI answer */}
        {activeTab === 'ai' && (
          <div className="card-rounded p-6 sm:p-8 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-2">
              <Sparkles className="w-4 h-4 shrink-0 text-amber-600" />
              <span>Example only. AI tools may show this differently.</span>
            </div>

            <div className="p-6 rounded-2xl bg-white dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700 shadow-xs space-y-4">
              <div className="flex items-center gap-2 text-xs text-stone-500 font-mono">
                <div className="w-5 h-5 rounded-full bg-teal-700 text-white flex items-center justify-center font-bold text-[10px]">
                  AI
                </div>
                <span>Perplexity / ChatGPT / Claude Search Mock-up</span>
              </div>

              <div className="space-y-2">
                <h3 className="font-display font-bold text-stone-900 dark:text-stone-100 text-lg">
                  {currentItem.title}
                </h3>
                <p className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
                  According to recent verified documentation from {currentItem.targetDomain || 'this brand'}, {currentItem.rationale}
                </p>
                <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900 text-xs font-mono text-stone-800 dark:text-stone-200 border border-stone-200 dark:border-stone-700 leading-relaxed line-clamp-4">
                  {currentItem.content}
                </div>
              </div>

              {currentItem.citations.length > 0 && (
                <div className="pt-3 border-t border-stone-200 dark:border-stone-700 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-stone-500 font-semibold">Cited source:</span>
                  <a
                    href={currentItem.citations[0]}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-mono hover:underline"
                  >
                    <span>{currentItem.citations[0]}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>

            {(() => {
              const voiceChecks = checkVoiceReadiness(currentItem.content, {
                town: currentItem.localPage?.town,
                fallbackQuestion: currentItem.title,
              });
              if (voiceChecks.length === 0) return null;
              return (
                <div className="p-4 rounded-xl bg-white dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700 space-y-2.5 text-xs">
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
                      <div key={idx} className="p-2.5 rounded-lg bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 space-y-1.5">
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
                              {check.namesTown ? 'Yes' : 'Needs tweak'}: Names {currentItem.localPage?.town}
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
          </div>
        )}

        {/* TAB 3: For search engines */}
        {activeTab === 'seo' && (
          <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6">
            <div className="space-y-2">
              <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                Schema.org Structured Data Summary
              </span>
              <h3 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
                Search Engine Optimization Metadata
              </h3>
              <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                This markup gives search engines and tools clear machine-readable labels for your business name, area served, and page details. It does not guarantee special listings, and FAQ markup no longer shows expandable FAQ results in Google Search. Keeping clear, visible questions and short direct answers on the page matters most.
              </p>
            </div>

            <label className="flex items-start gap-2 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeFaqMarkup}
                onChange={(e) => setIncludeFaqMarkup(e.target.checked)}
                className="mt-0.5 accent-teal-700"
              />
              <span>Include FAQ markup (does not show in Google results anymore, harmless)</span>
            </label>

            <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 space-y-3 text-xs font-mono">
              <p>
                <strong>Type:</strong>{' '}
                {currentItem.localPage
                  ? includeFaqMarkup
                    ? 'LocalBusiness + FAQPage (optional)'
                    : 'LocalBusiness'
                  : includeFaqMarkup
                    ? 'FAQPage (optional)'
                    : 'Article (FAQ markup off)'}
              </p>
              <p><strong>Headline:</strong> {currentItem.title}</p>
              <p><strong>Publisher:</strong> {currentItem.targetDomain || 'Brand'}</p>
              {currentItem.localPage && (
                <p>
                  <strong>Area served:</strong> {currentItem.localPage.town}
                  {currentItem.localPage.province ? `, ${currentItem.localPage.province}` : ''}
                </p>
              )}
              <p><strong>Source Count:</strong> {currentItem.citations.length} verified citations</p>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowTechDetails(!showTechDetails)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1.5"
              >
                <span>{showTechDetails ? 'Hide technical details' : 'Show technical details'}</span>
                {showTechDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {showTechDetails && (
                <div className="mt-4 p-4 rounded-xl bg-stone-900 text-stone-100 text-xs font-mono overflow-x-auto whitespace-pre leading-relaxed">
                  {JSON.stringify(
                    (() => {
                      const qaPairs = extractQaPairs(currentItem.content, currentItem.title);
                      if (currentItem.localPage) {
                        const localBusiness = buildLocalBusinessJsonLd(currentItem.localPage);
                        return includeFaqMarkup && qaPairs.length > 0
                          ? [localBusiness, buildFaqPageJsonLd(qaPairs, currentItem.localPage.businessName)]
                          : localBusiness;
                      }
                      if (includeFaqMarkup && qaPairs.length > 0) {
                        return buildFaqPageJsonLd(qaPairs, currentItem.targetDomain);
                      }
                      return {
                        '@context': 'https://schema.org',
                        '@type': 'Article',
                        headline: currentItem.title,
                        ...(currentItem.targetDomain
                          ? {
                              publisher: {
                                '@type': 'Organization',
                                name: currentItem.targetDomain,
                              },
                            }
                          : {}),
                      };
                    })(),
                    null,
                    2
                  )}
                </div>
              )}
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
