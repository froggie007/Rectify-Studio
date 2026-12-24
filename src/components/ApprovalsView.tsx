import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Share2,
  ShieldCheck,
  Trash2,
  Eye,
} from 'lucide-react';
import type { ApprovalRecord, ApprovalState } from '../../shared/specs.ts';
import { addSuggestedMemoryFacts } from '../lib/storage.ts';
import type { MemoryCategory } from '../lib/storage.ts';
import {
  buildFullHtmlDocument,
  buildPlainPageText,
  buildWordPressHtmlSnippet,
  downloadHtmlFile,
  shareOrCopyText,
  slugifyFilename,
} from '../lib/localPages.ts';
import { SafeLink } from './JsonViewer.tsx';

export function ApprovalsView({
  approvals,
  onUpdateApproval,
  onDeleteApproval,
  onLoadSample,
  onGoToPipeline,
  onOpenPreview,
}: {
  approvals: ApprovalRecord[];
  onUpdateApproval: (record: ApprovalRecord) => void;
  onDeleteApproval: (id: string) => void;
  onLoadSample: () => void;
  onGoToPipeline: () => void;
  onOpenPreview?: (id: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | ApprovalState>('pending');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showTechMap, setShowTechMap] = useState<Record<string, boolean>>({});
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});

  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);

  const filtered = approvals.filter((item) => {
    if (filter !== 'all' && item.state !== filter) return false;
    return true;
  });

  const pendingCount = approvals.filter((a) => a.state === 'pending').length;

  const handleDecision = (record: ApprovalRecord, state: ApprovalState) => {
    const note = (notesMap[record.id] ?? record.reviewerNote).trim();
    onUpdateApproval({
      ...record,
      state,
      reviewerNote: notesMap[record.id] ?? record.reviewerNote,
      reviewedAt: new Date().toISOString(),
      lastVerification: null,
    });
    const label = state === 'approved' ? 'Item approved' : state === 'rejected' ? 'Item rejected' : 'Marked as needs changes';

    let memoryNotice = '';
    if ((state === 'rejected' || state === 'pending') && note.length > 0) {
      const lower = note.toLowerCase();
      const avoidPattern = /\b(avoid|never|don't|dont|do not|wrong|incorrect|medical|cure|treat|promise|guarantee|price|pricing|false|stop|ban|claim|claims)\b/;
      const category: MemoryCategory = avoidPattern.test(lower) ? 'Claims to avoid' : 'Tone and style';
      const actionLabel = state === 'rejected' ? 'rejected' : 'needs changes';
      const factText =
        category === 'Claims to avoid'
          ? `Avoid (from review, ${actionLabel}): "${note}"`
          : `Style note (from review, ${actionLabel}): "${note}"`;
      const result = addSuggestedMemoryFacts([
        {
          text: factText,
          category,
          source: 'review',
          sourceUrl: record.action.target_url || undefined,
          quote: note,
        },
      ]);
      if (result.addedCount > 0) {
        memoryNotice = ` Added 1 suggestion to Business memory (${category}).`;
      }
    }

    setConfirmationMessage(`Done! ${label}.${memoryNotice}`);
    setTimeout(() => setConfirmationMessage(null), 4500);
  };

  const handleCopyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  if (approvals.length === 0 || (filter === 'pending' && pendingCount === 0 && approvals.length > 0)) {
    return (
      <div className="card-rounded p-10 sm:p-16 max-w-xl mx-auto text-center space-y-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
        <div className="w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center mx-auto shadow-sm">
          <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h2 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100">
            All caught up!
          </h2>
          <p className="text-stone-600 dark:text-stone-400 text-sm leading-relaxed max-w-md mx-auto">
            There are no pending items waiting for review. Nothing is ever treated as approved until a person explicitly clicks Approve.
          </p>
        </div>

        <div className="pt-4 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onGoToPipeline}
            className="btn-accent"
          >
            <span>Create more content</span>
          </button>
          <button
            type="button"
            onClick={onLoadSample}
            className="px-5 py-3 text-sm font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
          >
            <span>Show me an example</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {confirmationMessage && (
        <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/80 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-sm font-semibold">
          {confirmationMessage}
        </div>
      )}

      {/* Top Banner & Counter */}
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Human Approval Gate
          </span>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100 mt-1">
            {pendingCount} {pendingCount === 1 ? 'item waiting for you' : 'items waiting for you'}
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400 mt-0.5">
            Nothing is ever treated as approved until you click Approve.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
            {(['pending', 'approved', 'rejected', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                aria-label={`Filter by ${tab}`}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors capitalize ${
                  filter === tab
                    ? 'bg-white dark:bg-stone-700 text-teal-800 dark:text-teal-300 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onLoadSample}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
          >
            <span>Show me an example</span>
          </button>
        </div>
      </div>

      {/* Approval Cards */}
      <div className="space-y-6">
        {filtered.map((item) => {
          const isCorrection = item.action.action === 'rectify_claim';
          const plainTitle = isCorrection
            ? `Correct this wrong statement on your page: ${item.action.title || 'Claim rectification'}`
            : `New blog post: ${item.action.title || 'AEO Answer Post'}`;

          const techOpen = showTechMap[item.id] ?? false;
          const currentNote = notesMap[item.id] ?? item.reviewerNote;
          const isCopied = copiedId === item.id;

          return (
            <div
              key={item.id}
              className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-6"
            >
              {/* Card Header & Status */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-3 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                        item.state === 'approved'
                          ? 'bg-green-100 text-green-800 dark:bg-green-950/80 dark:text-green-300'
                          : item.state === 'rejected'
                            ? 'bg-red-100 text-red-800 dark:bg-red-950/80 dark:text-red-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300'
                      }`}
                    >
                      {item.localPage && item.state === 'pending'
                        ? 'Draft: needs your approval'
                        : item.state}
                    </span>
                    {item.localPage && item.action.content?.toLowerCase().includes('needs your local details') && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-100 text-orange-900 dark:bg-orange-950/80 dark:text-orange-200">
                        Needs your local details
                      </span>
                    )}
                    <span className="text-xs text-stone-500 font-mono">{item.targetDomain || 'General'}</span>
                  </div>

                  <h2 className="font-display font-bold text-stone-900 dark:text-stone-100 text-xl">
                    {item.localPage
                      ? `Local page: ${item.action.title || `${item.localPage.service} in ${item.localPage.town}`}`
                      : plainTitle}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteApproval(item.id)}
                  aria-label="Remove item"
                  title="Remove item"
                  className="p-2 text-stone-400 hover:text-red-600 rounded-lg transition-colors"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Explanation of why AI suggests it */}
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-stone-500 uppercase tracking-wider">
                  Why the AI suggests this
                </span>
                <p className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
                  {item.action.rationale}
                </p>
              </div>

              {/* Before and After Preview for Corrections */}
              {isCorrection && item.action.content && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="p-4 rounded-xl bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 space-y-2">
                    <span className="block text-xs font-bold text-red-800 dark:text-red-400 uppercase tracking-wider">
                      Current statement (Before)
                    </span>
                    <p className="text-xs font-mono text-red-900 dark:text-red-200 leading-relaxed">
                      {item.runLabel || 'Outdated claim found on website'}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-green-50/60 dark:bg-green-950/20 border border-green-200 dark:border-green-900/50 space-y-2">
                    <span className="block text-xs font-bold text-green-800 dark:text-green-400 uppercase tracking-wider">
                      Proposed correction (After)
                    </span>
                    <p className="text-xs font-mono text-green-900 dark:text-green-200 leading-relaxed">
                      {item.action.content}
                    </p>
                  </div>
                </div>
              )}

              {/* Content preview for posts */}
              {!isCorrection && item.action.content && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
                      Proposed Content
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText(item.id, item.action.content ?? '')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
                    >
                      {isCopied ? <ClipboardCheck className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{isCopied ? 'Copied!' : 'Copy text'}</span>
                    </button>
                  </div>
                  <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 font-mono text-xs text-stone-800 dark:text-stone-200 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                    {item.action.content}
                  </div>
                  {item.localPage && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const txt = buildPlainPageText({
                            title: item.action.title || '',
                            content: item.action.content || '',
                            citations: item.action.citations,
                          });
                          handleCopyText(`lp-plain-${item.id}`, txt);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{copiedId === `lp-plain-${item.id}` ? 'Copied!' : 'Copy page text'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const html = buildWordPressHtmlSnippet({
                            title: item.action.title || '',
                            content: item.action.content || '',
                            citations: item.action.citations,
                            meta: item.localPage!,
                          });
                          handleCopyText(`lp-wp-${item.id}`, html);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{copiedId === `lp-wp-${item.id}` ? 'Copied HTML!' : 'Copy as HTML for WordPress'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const html = buildFullHtmlDocument({
                            title: item.action.title || '',
                            content: item.action.content || '',
                            citations: item.action.citations,
                            meta: item.localPage!,
                          });
                          const file = slugifyFilename(
                            `${item.localPage!.service}-${item.localPage!.town}-${item.localPage!.province}`
                          );
                          downloadHtmlFile(file, html);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Download as HTML file</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const txt = buildPlainPageText({
                            title: item.action.title || '',
                            content: item.action.content || '',
                            citations: item.action.citations,
                          });
                          const mode = await shareOrCopyText({
                            title: item.action.title || 'Local page draft',
                            text: txt,
                          });
                          setConfirmationMessage(
                            mode === 'shared'
                              ? 'Shared draft.'
                              : 'Sharing is not supported here, so the text was copied.'
                          );
                          setTimeout(() => setConfirmationMessage(null), 3500);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
                      >
                        <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Share</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Where this came from (Clickable links) */}
              {item.action.citations.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-stone-800">
                  <span className="block text-xs font-semibold text-stone-500 uppercase tracking-wider">
                    Where this came from (Sources)
                  </span>
                  <ul className="space-y-1.5 text-xs">
                    {item.action.citations.map((cite, i) => (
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

              {/* Reviewer Note Box */}
              <div className="space-y-2 pt-2">
                <label htmlFor={`note-${item.id}`} className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
                  Notes for changes or feedback (optional)
                </label>
                <input
                  id={`note-${item.id}`}
                  type="text"
                  value={currentNote}
                  onChange={(e) => setNotesMap({ ...notesMap, [item.id]: e.target.value })}
                  placeholder="e.g. Please adjust pricing to reflect our annual plan..."
                  className="w-full px-4 py-3 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
                />
              </div>

              {/* Three Big Buttons */}
              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleDecision(item, 'approved')}
                  className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-bold rounded-xl transition-all min-h-[48px] ${
                    item.state === 'approved'
                      ? 'bg-green-600 text-white shadow-md'
                      : 'bg-teal-700 hover:bg-teal-800 text-white shadow-md'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Approve</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDecision(item, 'rejected')}
                  className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold rounded-xl border transition-all min-h-[48px] ${
                    item.state === 'rejected'
                      ? 'bg-red-700 text-white border-red-700'
                      : 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800'
                  }`}
                >
                  <span>Reject</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDecision(item, 'pending')}
                  className="px-4 py-3 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors min-h-[48px]"
                >
                  Needs changes
                </button>

                <button
                  type="button"
                  onClick={() => onOpenPreview?.(item.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-3 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors min-h-[48px]"
                >
                  <Eye className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>Preview</span>
                </button>
              </div>

              {/* Show technical details toggle */}
              <div className="pt-2 border-t border-stone-200 dark:border-stone-800">
                <button
                  type="button"
                  onClick={() => setShowTechMap({ ...showTechMap, [item.id]: !techOpen })}
                  className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1.5"
                >
                  <span>{techOpen ? 'Hide technical details' : 'Show technical details'}</span>
                  {techOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {techOpen && (
                  <div className="mt-4 p-4 rounded-xl bg-stone-50 dark:bg-stone-800/50 space-y-2 text-xs font-mono text-stone-700 dark:text-stone-300">
                    <p><strong>Action Type:</strong> {item.action.action}</p>
                    <p><strong>Handoff ID:</strong> {item.handoffId}</p>
                    <p><strong>Created At:</strong> {item.createdAt}</p>
                    {item.targetDomain && <p><strong>Target Domain:</strong> {item.targetDomain}</p>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
