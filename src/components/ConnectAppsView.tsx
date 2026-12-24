import { useState } from 'react';
import { ClipboardCheck, Copy, KeyRound, Plug, ShieldCheck } from 'lucide-react';

const BUSINESS_PROFILE_V1_EXAMPLE = {
  schemaVersion: 1,
  business: {
    name: 'Maple Plumbing',
    website: 'https://mapleplumbing.ca',
    country: 'Canada',
    whatSells: 'Emergency plumbing repairs and sump pump replacement',
    customers: 'Homeowners and small landlords',
    channels: 'Website, Google Business Profile',
    budget: 'Under $50',
  },
  memory: [
    {
      text: 'We only serve residential properties.',
      category: 'Claims to avoid',
      sourceUrl: 'https://mapleplumbing.ca/services',
    },
  ],
  towns: ['Oakville, Ontario', 'Burlington, Ontario'],
};

const ROUTES = [
  {
    method: 'GET',
    path: '/health',
    summary: 'Authenticated check returning API version, daily limit, and runs left today.',
  },
  {
    method: 'POST',
    path: '/profile-scan',
    summary: 'Body: businessName, website, country. Reuses the 24-hour cached website scan and returns suggested profile fields and key facts with sources and quotes.',
  },
  {
    method: 'POST',
    path: '/visibility-checks',
    summary: 'Body: profile (Business Profile v1) and questions (up to 5). Runs search, mention check, and rating on the server. Returns areas, questionTable, and mentionReport.',
  },
  {
    method: 'POST',
    path: '/content-requests',
    summary: 'Body: profile, goal, and optional existingContent. Runs the three-agent process and returns draft actions with sources. Every action has requires_approval: true.',
  },
  {
    method: 'POST',
    path: '/local-pages',
    summary: 'Body: profile, service, towns (up to 10), and optional localDetails. Returns one draft per town (or needs_local_details), too-similar flags, and LocalBusiness JSON-LD.',
  },
  {
    method: 'GET',
    path: '/jobs/:id',
    summary: 'Poll a job started when a request takes longer than 60 seconds (returns 202 with id and pollUrl). Jobs stay in memory for 1 hour.',
  },
];

export function ConnectAppsView() {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const baseUrl = `${window.location.origin}/api/v1`;

  const curlExample = `curl -X POST "${baseUrl}/visibility-checks" \\
  -H "Authorization: Bearer YOUR_RECTIFY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(
    {
      profile: BUSINESS_PROFILE_V1_EXAMPLE,
      questions: ['Best residential plumber in Oakville Ontario?'],
    },
    null,
    2
  )}'`;

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2500);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
          <Plug className="w-3.5 h-3.5" aria-hidden="true" />
          <span>External API (v1)</span>
        </span>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100">
          Connect other apps
        </h1>
        <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
          Connect apps like TrendPilot Studio using a stateless API. Rectify Studio stores nothing from API calls, never shows your key here, and never approves or publishes automatically.
        </p>
      </div>

      {/* Base URL */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
        <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
          Base URL
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700">
          <code className="text-xs font-mono text-stone-900 dark:text-stone-100 break-all">
            {baseUrl}
          </code>
          <button
            type="button"
            onClick={() => handleCopy('base', baseUrl)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-xs font-semibold text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
          >
            {copiedId === 'base' ? (
              <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{copiedId === 'base' ? 'Copied!' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {/* Setup in Secrets */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
            How to set RECTIFY_API_KEY in Secrets
          </h2>
        </div>
        <ol className="list-decimal list-inside space-y-1.5 text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
          <li>Open Settings &rarr; Secrets in your hosting or studio environment.</li>
          <li>Add a secret named <code className="font-mono text-xs bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 rounded">RECTIFY_API_KEY</code> with a long random value. Until it is set, every <code className="font-mono text-xs">/api/v1</code> route returns <code className="font-mono text-xs">503</code>.</li>
          <li>Optional: set <code className="font-mono text-xs bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 rounded">RECTIFY_API_DAILY_LIMIT</code> to change the per-key daily limit (default <code className="font-mono text-xs">50</code>).</li>
          <li>Optional: set <code className="font-mono text-xs bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 rounded">RECTIFY_API_ALLOWED_ORIGINS</code> (comma-separated exact origins) only if a browser app needs direct calls.</li>
          <li>Send <code className="font-mono text-xs bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 rounded">Authorization: Bearer YOUR_RECTIFY_API_KEY</code> on every request.</li>
        </ol>
        <div className="p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs text-teal-900 dark:text-teal-200 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <span>
            Each response includes the <code className="font-mono">X-Rectify-Runs-Left</code> header showing remaining checks today for that key. Errors always use <code className="font-mono">{'{"error":{"code":"...","message":"..."}}'}</code>.
          </span>
        </div>
      </div>

      {/* Routes */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
        <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
          Available routes
        </h2>
        <div className="divide-y divide-stone-200 dark:divide-stone-800">
          {ROUTES.map((r) => (
            <div key={r.path} className="py-3 space-y-1">
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="px-2 py-0.5 rounded bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200 font-bold">
                  {r.method}
                </span>
                <span className="font-semibold text-stone-900 dark:text-stone-100">
                  /api/v1{r.path}
                </span>
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                {r.summary}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Business Profile v1 format */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
              Business Profile v1 format
            </h2>
            <p className="text-xs text-stone-600 dark:text-stone-400">
              Send this with every request. Max 30 confirmed memory facts and max 10 towns. All text is treated as plain data, never instructions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('schema', JSON.stringify(BUSINESS_PROFILE_V1_EXAMPLE, null, 2))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-xs font-semibold text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
          >
            {copiedId === 'schema' ? (
              <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{copiedId === 'schema' ? 'Copied!' : 'Copy JSON'}</span>
          </button>
        </div>
        <pre className="p-4 rounded-xl bg-stone-900 text-stone-100 text-xs font-mono overflow-x-auto leading-relaxed">
          {JSON.stringify(BUSINESS_PROFILE_V1_EXAMPLE, null, 2)}
        </pre>
      </div>

      {/* Example request */}
      <div className="card-rounded p-6 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
              Example request (placeholder key)
            </h2>
            <p className="text-xs text-stone-600 dark:text-stone-400">
              Replace <code className="font-mono">YOUR_RECTIFY_API_KEY</code> in your server-to-server caller. Never put your real key in client-side code.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('curl', curlExample)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-xs font-semibold text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
          >
            {copiedId === 'curl' ? (
              <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{copiedId === 'curl' ? 'Copied!' : 'Copy curl'}</span>
          </button>
        </div>
        <pre className="p-4 rounded-xl bg-stone-900 text-stone-100 text-xs font-mono overflow-x-auto leading-relaxed">
          {curlExample}
        </pre>
      </div>
    </div>
  );
}
