import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Clock,
  Download,
  Globe,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_MODEL } from '../../shared/specs.ts';
import type { SearchProcessOutput } from '../../shared/specs.ts';
import { apiRunAgent } from '../lib/api.ts';
import {
  MAX_MEMORY_FACTS,
  MAX_MEMORY_TEXT_CHARS,
  MAX_SUGGESTED_MEMORY_FACTS,
  MEMORY_CATEGORIES,
  MEMORY_REVIEW_DAYS,
  addSuggestedMemoryFacts,
  isMemoryFactOlderThanDays,
  loadBusinessMemory,
  loadBusinessProfile,
  makeId,
  parseImportedBusinessMemory,
  saveBusinessMemory,
  seedMemoryFromProfileOnce,
} from '../lib/storage.ts';
import type {
  BusinessMemoryFact,
  MemoryCategory,
  MemorySource,
  SuggestedFactCandidate,
} from '../lib/storage.ts';

function classifyWebsiteFactCategory(claim: string, quote: string): MemoryCategory {
  const text = `${claim} ${quote}`.toLowerCase();
  if (/\b(avoid|never|not intended|disclaimer|not a substitute)\b/.test(text)) {
    return 'Claims to avoid';
  }
  if (/\b(competitor|alternative|compared to|versus|vs\.)\b/.test(text)) {
    return 'Competitors';
  }
  if (/\b(tone|voice|writing style|friendly|formal|casual)\b/.test(text)) {
    return 'Tone and style';
  }
  if (/\b(pricing page|faq page|contact page|about page|important page|official website)\b/.test(text)) {
    return 'Important pages';
  }
  if (/\b(customer|audience|built for|designed for|helps teams|small businesses|founders|buyers)\b/.test(text)) {
    return 'Customers';
  }
  if (/\b(product|service|plan|price|pricing|feature|offer|sell|ship|delivery|subscription)\b/.test(text)) {
    return 'Products and services';
  }
  return 'About the business';
}

const CATEGORY_TIPS: Record<MemoryCategory, string> = {
  'About the business': 'Your name, location, story, or what makes your business different.',
  'Products and services': 'What you sell, key features, plans, or service areas.',
  'Customers': 'Who buys from you and the problems they are trying to solve.',
  'Claims we can make': 'Facts you stand behind that AI tools can mention as owner-provided context.',
  'Claims to avoid': 'Promises, medical claims, outdated prices, or wording the AI must never use.',
  'Tone and style': 'How you want to sound—for example, warm and plain, friendly, or professional.',
  'Competitors': 'Other businesses or alternatives customers compare you against.',
  'Important pages': 'Key web addresses like your homepage, pricing page, FAQ, or contact page.',
};

const SOURCE_LABELS: Record<MemorySource, string> = {
  owner: 'Added by you',
  website: 'From your website',
  scan: 'From a scan',
  review: 'From a review',
};

export function BusinessMemoryView() {
  const [facts, setFacts] = useState<BusinessMemoryFact[]>(() => {
    seedMemoryFromProfileOnce();
    return loadBusinessMemory();
  });

  const [newText, setNewText] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('About the business');
  const [newSourceUrl, setNewSourceUrl] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('About the business');
  const [editSourceUrl, setEditSourceUrl] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDismissAll, setConfirmDismissAll] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState(() => loadBusinessProfile()?.website ?? '');
  const [learningWebsite, setLearningWebsite] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    saveBusinessMemory(facts);
  }, [facts]);

  const showFeedback = (type: 'ok' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  const suggestedFacts = facts.filter((f) => f.status === 'suggested');
  const confirmedFacts = facts.filter((f) => f.status === 'confirmed');
  const staleConfirmedFacts = confirmedFacts.filter((f) => isMemoryFactOlderThanDays(f, MEMORY_REVIEW_DAYS));
  const atLimit = facts.length >= MAX_MEMORY_FACTS;

  const handleLearnFromWebsite = async () => {
    const rawSite = websiteUrl.trim();
    if (!rawSite) {
      showFeedback('error', 'Please enter your website address first.');
      return;
    }
    const normalizedUrl = /^https?:\/\//i.test(rawSite) ? rawSite : `https://${rawSite}`;
    setLearningWebsite(true);
    setFeedback(null);

    try {
      const spResult = await apiRunAgent<SearchProcessOutput>({
        agentId: 'search_process',
        model: DEFAULT_MODEL,
        toolMode: 'live',
        runtimeInput: {
          handoff: {
            handoff_id: makeId('ho'),
            from_agent: 'orchestrator',
            to_agent: 'search_process',
            task: `Read ${normalizedUrl} and extract up to 10 concrete facts about the business, products/services, customers, tone, competitors, or important pages. Include the exact source_url and a short verbatim quote for each fact.`,
            context: {
              target_domain: rawSite,
              queries: [normalizedUrl, `site:${rawSite.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')}`],
              constraints: [
                'Return up to 10 concrete, factual findings from the website.',
                'Every finding must include the exact source_url and a short verbatim quote (max 40 words).',
              ],
            },
            expected_output: 'search_report',
            requires_approval: false,
          },
        },
      });

      const findings = spResult.valid && Array.isArray(spResult.parsed?.findings) ? spResult.parsed.findings : [];
      if (findings.length === 0) {
        showFeedback('error', spResult.error || 'No facts were found on that website. Check the address and try again.');
        return;
      }

      const candidates: SuggestedFactCandidate[] = findings.slice(0, 10).map((f) => ({
        text: f.claim,
        category: classifyWebsiteFactCategory(f.claim, f.quote),
        source: 'website',
        sourceUrl: f.source_url || normalizedUrl,
        quote: f.quote,
      }));

      const result = addSuggestedMemoryFacts(candidates);
      setFacts(result.facts);

      if (result.addedCount > 0) {
        const extra =
          result.skippedCap > 0
            ? ` Reached the limit of ${MAX_SUGGESTED_MEMORY_FACTS} waiting suggestions.`
            : result.skippedDuplicates > 0
              ? ` Skipped ${result.skippedDuplicates} duplicate ${result.skippedDuplicates === 1 ? 'fact' : 'facts'}.`
              : '';
        showFeedback(
          'ok',
          `Added ${result.addedCount} ${result.addedCount === 1 ? 'suggestion' : 'suggestions'} from your website. Review them in "Waiting for your OK".${extra}`
        );
      } else if (result.skippedCap > 0) {
        showFeedback(
          'error',
          `You already have ${MAX_SUGGESTED_MEMORY_FACTS} suggestions waiting. Keep or dismiss some first.`
        );
      } else {
        showFeedback('ok', 'Those facts are already in your Business memory. No new suggestions added.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('free checks')) {
        showFeedback('error', msg);
      } else {
        showFeedback('error', 'Could not read your website right now. Please try again in a minute.');
      }
    } finally {
      setLearningWebsite(false);
    }
  };

  const handleDismissAllSuggestions = () => {
    setFacts((prev) => prev.filter((f) => f.status !== 'suggested'));
    setConfirmDismissAll(false);
    if (editingId && suggestedFacts.some((f) => f.id === editingId)) {
      setEditingId(null);
    }
    showFeedback('ok', 'Dismissed all waiting suggestions.');
  };

  const handleAddFact = () => {
    const trimmed = newText.trim();
    if (!trimmed) {
      showFeedback('error', 'Please enter a short fact before adding it.');
      return;
    }
    if (atLimit) {
      showFeedback('error', `You have reached the limit of ${MAX_MEMORY_FACTS} facts. Delete one to add another.`);
      return;
    }
    const now = new Date().toISOString();
    const cleanUrl = newSourceUrl.trim();
    const nextFact: BusinessMemoryFact = {
      id: makeId('mem'),
      text: trimmed.slice(0, MAX_MEMORY_TEXT_CHARS),
      category: newCategory,
      source: 'owner',
      ...(cleanUrl ? { sourceUrl: cleanUrl.slice(0, 500) } : {}),
      status: 'confirmed',
      createdAt: now,
      lastConfirmedAt: now,
    };
    setFacts((prev) => [nextFact, ...prev].slice(0, MAX_MEMORY_FACTS));
    setNewText('');
    setNewSourceUrl('');
    showFeedback('ok', 'Added and confirmed in your Business memory.');
  };

  const handleKeepSuggestion = (id: string) => {
    const now = new Date().toISOString();
    setFacts((prev) =>
      prev.map((f) => (f.id === id ? { ...f, status: 'confirmed', lastConfirmedAt: now } : f))
    );
    showFeedback('ok', 'Fact kept and confirmed.');
  };

  const handleDismissSuggestion = (id: string) => {
    setFacts((prev) => prev.filter((f) => f.id !== id));
    if (editingId === id) setEditingId(null);
    if (confirmDeleteId === id) setConfirmDeleteId(null);
    showFeedback('ok', 'Suggestion dismissed.');
  };

  const handleConfirmFact = (id: string) => {
    const now = new Date().toISOString();
    setFacts((prev) =>
      prev.map((f) => (f.id === id ? { ...f, status: 'confirmed', lastConfirmedAt: now } : f))
    );
    showFeedback('ok', 'Fact confirmed.');
  };

  const handleStartEdit = (fact: BusinessMemoryFact) => {
    setEditingId(fact.id);
    setEditText(fact.text);
    setEditCategory(fact.category);
    setEditSourceUrl(fact.sourceUrl ?? '');
    setConfirmDeleteId(null);
  };

  const handleSaveEdit = (id: string) => {
    const trimmed = editText.trim();
    if (!trimmed) {
      showFeedback('error', 'Fact text cannot be empty.');
      return;
    }
    const now = new Date().toISOString();
    const cleanUrl = editSourceUrl.trim();
    setFacts((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        return {
          ...f,
          text: trimmed.slice(0, MAX_MEMORY_TEXT_CHARS),
          category: editCategory,
          sourceUrl: cleanUrl ? cleanUrl.slice(0, 500) : undefined,
          lastConfirmedAt: f.status === 'confirmed' ? now : f.lastConfirmedAt,
        };
      })
    );
    setEditingId(null);
    showFeedback('ok', 'Fact updated.');
  };

  const handleDeleteConfirmed = (id: string) => {
    setFacts((prev) => prev.filter((f) => f.id !== id));
    setConfirmDeleteId(null);
    if (editingId === id) setEditingId(null);
    showFeedback('ok', 'Fact deleted.');
  };

  const handleDownloadMemory = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      facts,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rectify-business-memory.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showFeedback('ok', 'Downloaded your Business memory file.');
  };

  const handleLoadMemoryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseImportedBusinessMemory(text);
      if (result.ok === false) {
        showFeedback('error', result.error);
        return;
      }
      setFacts(result.facts);
      setEditingId(null);
      setConfirmDeleteId(null);
      showFeedback('ok', `Loaded ${result.facts.length} facts from your file.`);
    } catch {
      showFeedback('error', 'Could not read that file. Please try again.');
    }
  };

  const renderEditForm = (fact: BusinessMemoryFact) => (
    <div className="space-y-3 pt-1">
      <div className="space-y-1">
        <label htmlFor={`edit-text-${fact.id}`} className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
          Fact text ({editText.length}/{MAX_MEMORY_TEXT_CHARS})
        </label>
        <textarea
          id={`edit-text-${fact.id}`}
          rows={2}
          maxLength={MAX_MEMORY_TEXT_CHARS}
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          className="w-full px-3 py-2 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 resize-y"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor={`edit-cat-${fact.id}`} className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
            Category
          </label>
          <select
            id={`edit-cat-${fact.id}`}
            value={editCategory}
            onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
            className="w-full px-3 py-2 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
          >
            {MEMORY_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={`edit-url-${fact.id}`} className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
            Source page URL (optional)
          </label>
          <input
            id={`edit-url-${fact.id}`}
            type="text"
            value={editSourceUrl}
            onChange={(e) => setEditSourceUrl(e.target.value)}
            placeholder="https://example.com/about"
            className="w-full px-3 py-2 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono"
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Save changes to fact"
          onClick={() => handleSaveEdit(fact.id)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
        >
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Save</span>
        </button>
        <button
          type="button"
          aria-label="Cancel editing fact"
          onClick={() => setEditingId(null)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Cancel</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 text-xs font-semibold border border-teal-200 dark:border-teal-800">
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Business memory</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100">
              Facts about your business
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 max-w-2xl">
              Confirmed facts help Create content and AI Visibility Check stay accurate, on-brand, and avoid claims you do not want made. Suggestions are never sent to the AI until you approve them.
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400 pt-1">
              Saved only in this browser on this device. ({facts.length} of {MAX_MEMORY_FACTS} facts used)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="Download my memory as JSON"
              onClick={handleDownloadMemory}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download my memory</span>
            </button>
            <button
              type="button"
              aria-label="Load my memory from a JSON file"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-700 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load my memory</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleLoadMemoryFile}
              className="hidden"
              aria-label="Choose a Business memory JSON file"
            />
          </div>
        </div>

        {/* Learn from website */}
        <div className="pt-4 border-t border-stone-200 dark:border-stone-800 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px] space-y-1">
            <label htmlFor="memory-website-url" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              Website address (uses 1 daily run)
            </label>
            <input
              id="memory-website-url"
              type="text"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="e.g. example.com"
              className="w-full px-3.5 py-2 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono"
            />
          </div>
          <button
            type="button"
            disabled={learningWebsite}
            aria-label="Learn facts from my website"
            onClick={handleLearnFromWebsite}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-teal-700 hover:bg-teal-800 text-white transition-colors disabled:opacity-60"
          >
            {learningWebsite ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{learningWebsite ? 'Reading website...' : 'Learn from my website'}</span>
          </button>
        </div>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`p-3 rounded-xl text-sm font-medium border ${
              feedback.type === 'error'
                ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
                : 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300'
            }`}
          >
            {feedback.message}
          </div>
        )}
      </div>

      {/* Add new fact */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
        <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
          Add a fact
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="memory-new-category" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              Category
            </label>
            <select
              id="memory-new-category"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
            >
              {MEMORY_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              {CATEGORY_TIPS[newCategory]}
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="memory-new-url" className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
              Source page URL (optional)
            </label>
            <input
              id="memory-new-url"
              type="text"
              value={newSourceUrl}
              onChange={(e) => setNewSourceUrl(e.target.value)}
              placeholder="https://example.com/pricing"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 font-mono"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="memory-new-text" className="font-semibold text-stone-700 dark:text-stone-300">
              Fact (plain words, max {MAX_MEMORY_TEXT_CHARS} characters)
            </label>
            <span className="text-stone-500 dark:text-stone-400 font-mono">
              {newText.length}/{MAX_MEMORY_TEXT_CHARS}
            </span>
          </div>
          <textarea
            id="memory-new-text"
            rows={2}
            maxLength={MAX_MEMORY_TEXT_CHARS}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="e.g. We ship orders across Canada in 3 to 5 business days."
            className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700 resize-y"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={atLimit}
            aria-label="Add fact to Business memory"
            onClick={handleAddFact}
            className="btn-accent text-sm px-5 py-2.5 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add fact</span>
          </button>
        </div>
      </div>

      {/* Gentle 90-day review reminder */}
      {staleConfirmedFacts.length > 0 && (
        <div
          role="status"
          className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center gap-3 text-sm text-amber-950 dark:text-amber-200"
        >
          <Clock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <span>
            <strong>Review these older facts:</strong> {staleConfirmedFacts.length}{' '}
            {staleConfirmedFacts.length === 1 ? 'fact has' : 'facts have'} not been confirmed in {MEMORY_REVIEW_DAYS} days. Check if anything changed and click <strong>Confirm</strong> to update the date.
          </span>
        </div>
      )}

      {/* Waiting for your OK (suggested facts) */}
      {suggestedFacts.length > 0 && (
        <div className="card-rounded p-6 bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-amber-950 dark:text-amber-200">
                Waiting for your OK ({suggestedFacts.length} of {MAX_SUGGESTED_MEMORY_FACTS})
              </h2>
              <p className="text-xs text-amber-900/80 dark:text-amber-300/80">
                These suggestions are never sent to the AI until you click Keep.
              </p>
            </div>
            <button
              type="button"
              aria-label="Dismiss all waiting suggestions"
              onClick={() => setConfirmDismissAll(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-stone-900 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Dismiss all</span>
            </button>
          </div>

          {confirmDismissAll && (
            <div
              role="alertdialog"
              aria-label="Confirm dismissing all waiting suggestions"
              className="p-3 rounded-lg bg-white dark:bg-stone-900 border border-red-200 dark:border-red-800 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="text-stone-800 dark:text-stone-200 font-medium">
                Dismiss all {suggestedFacts.length} waiting suggestions?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Confirm dismiss all suggestions"
                  onClick={handleDismissAllSuggestions}
                  className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold"
                >
                  Yes, dismiss all
                </button>
                <button
                  type="button"
                  aria-label="Cancel dismiss all suggestions"
                  onClick={() => setConfirmDismissAll(false)}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 font-semibold"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="space-y-3">
            {suggestedFacts.map((fact) => (
              <div
                key={fact.id}
                className="p-4 rounded-xl bg-white dark:bg-stone-900 border border-amber-200 dark:border-amber-800 space-y-3"
              >
                {editingId === fact.id ? (
                  renderEditForm(fact)
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1.5 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                          <span className="text-amber-800 dark:text-amber-300">{fact.category}</span>
                          <span className="text-stone-400">·</span>
                          <span className="text-stone-500 dark:text-stone-400">{SOURCE_LABELS[fact.source]}</span>
                        </div>
                        <p className="text-sm text-stone-900 dark:text-stone-100">{fact.text}</p>
                        {fact.quote && (
                          <blockquote className="pl-3 border-l-2 border-amber-300 dark:border-amber-700 text-xs text-stone-600 dark:text-stone-400 italic">
                            “{fact.quote}”
                          </blockquote>
                        )}
                        {fact.sourceUrl && (
                          <p className="text-xs font-mono text-stone-500 dark:text-stone-400 truncate">
                            {fact.sourceUrl}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          aria-label={`Keep suggested fact: ${fact.text.slice(0, 40)}`}
                          onClick={() => handleKeepSuggestion(fact.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Keep</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit suggested fact: ${fact.text.slice(0, 40)}`}
                          onClick={() => handleStartEdit(fact)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Dismiss suggested fact: ${fact.text.slice(0, 40)}`}
                          onClick={() => handleDismissSuggestion(fact.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Dismiss</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Confirmed facts grouped by category */}
      <div className="space-y-4">
        {MEMORY_CATEGORIES.map((category) => {
          const items = confirmedFacts.filter((f) => f.category === category);
          return (
            <div
              key={category}
              className="card-rounded p-5 sm:p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                    {category} <span className="text-xs font-normal text-stone-500">({items.length})</span>
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    {CATEGORY_TIPS[category]}
                  </p>
                </div>
              </div>

              {items.length === 0 ? (
                <p className="text-xs text-stone-400 dark:text-stone-500 italic pt-1">
                  No confirmed facts in this category yet.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {items.map((fact) => {
                    const isStale = isMemoryFactOlderThanDays(fact, MEMORY_REVIEW_DAYS);
                    const lastConfirmedLabel = fact.lastConfirmedAt
                      ? new Date(fact.lastConfirmedAt).toLocaleDateString()
                      : new Date(fact.createdAt).toLocaleDateString();
                    return (
                    <li
                      key={fact.id}
                      className={`p-3.5 rounded-xl border space-y-2 ${
                        isStale
                          ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800'
                          : 'bg-stone-50 dark:bg-stone-800/60 border-stone-200 dark:border-stone-700'
                      }`}
                    >
                      {editingId === fact.id ? (
                        renderEditForm(fact)
                      ) : (
                        <>
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 flex-1">
                              <p className="text-sm text-stone-900 dark:text-stone-100">{fact.text}</p>
                              {fact.quote && (
                                <blockquote className="pl-3 border-l-2 border-stone-300 dark:border-stone-600 text-xs text-stone-500 dark:text-stone-400 italic">
                                  “{fact.quote}”
                                </blockquote>
                              )}
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-500 dark:text-stone-400">
                                <span>{SOURCE_LABELS[fact.source]}</span>
                                <span>·</span>
                                <span>Last confirmed: {lastConfirmedLabel}</span>
                                {isStale && (
                                  <>
                                    <span>·</span>
                                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                                      Older than {MEMORY_REVIEW_DAYS} days — please check
                                    </span>
                                  </>
                                )}
                                {fact.sourceUrl && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono truncate max-w-[260px]">{fact.sourceUrl}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Confirm fact is still accurate: ${fact.text.slice(0, 40)}`}
                                onClick={() => handleConfirmFact(fact.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-300 dark:border-teal-800 bg-white dark:bg-stone-900 text-teal-800 dark:text-teal-300 text-xs font-semibold hover:bg-teal-50 dark:hover:bg-teal-950/60 transition-colors"
                              >
                                <Check className="w-3 h-3" aria-hidden="true" />
                                <span>Confirm</span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Edit fact: ${fact.text.slice(0, 40)}`}
                                onClick={() => handleStartEdit(fact)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
                              >
                                <Pencil className="w-3 h-3" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete fact: ${fact.text.slice(0, 40)}`}
                                onClick={() => setConfirmDeleteId(fact.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 text-xs font-semibold hover:bg-red-50 hover:text-red-700 hover:border-red-300 dark:hover:bg-red-950/50 dark:hover:text-red-300 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </div>

                          {confirmDeleteId === fact.id && (
                            <div
                              role="alertdialog"
                              aria-label="Confirm deleting fact"
                              className="p-2.5 rounded-lg bg-white dark:bg-stone-900 border border-red-200 dark:border-red-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <span className="text-stone-800 dark:text-stone-200 font-medium">
                                Delete this fact from your Business memory?
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  aria-label="Confirm delete fact"
                                  onClick={() => handleDeleteConfirmed(fact.id)}
                                  className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold"
                                >
                                  Yes, delete
                                </button>
                                <button
                                  type="button"
                                  aria-label="Cancel delete fact"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1 rounded-lg border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 font-semibold"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
