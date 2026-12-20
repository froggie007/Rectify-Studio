import { useState } from 'react';
import { Loader2, Search, ShieldCheck, Trash2 } from 'lucide-react';
import type { ApprovalRecord, ApprovalState } from '../../shared/specs.ts';
import { apiVerifyPublish } from '../lib/api.ts';
import { JsonViewer, SafeLink, formatTimestamp, statusTone } from './JsonViewer.tsx';

export function ApprovalsView({
  approvals,
  onUpdateApproval,
  onDeleteApproval,
  onLoadSample,
  onGoToPipeline,
}: {
  approvals: ApprovalRecord[];
  onUpdateApproval: (record: ApprovalRecord) => void;
  onDeleteApproval: (id: string) => void;
  onLoadSample: () => void;
  onGoToPipeline: () => void;
}) {
  const [filter, setFilter] = useState<'all' | ApprovalState>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(approvals[0]?.id ?? null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const filtered = approvals.filter((item) => {
    if (filter !== 'all' && item.state !== filter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      const hay = `${item.action.title ?? ''} ${item.action.action} ${item.targetDomain ?? ''} ${item.runLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const selected =
    filtered.find((a) => a.id === selectedId) ??
    approvals.find((a) => a.id === selectedId) ??
    filtered[0] ??
    null;

  const counts = {
    all: approvals.length,
    pending: approvals.filter((a) => a.state === 'pending').length,
    approved: approvals.filter((a) => a.state === 'approved').length,
    rejected: approvals.filter((a) => a.state === 'rejected').length,
  };

  const handleDecision = (record: ApprovalRecord, state: ApprovalState) => {
    onUpdateApproval({
      ...record,
      state,
      reviewedAt: new Date().toISOString(),
      lastVerification: null,
    });
  };

  const handleVerifyGate = async (record: ApprovalRecord) => {
    setVerifying(true);
    setVerifyError(null);
    try {
      const result = await apiVerifyPublish({
        action: record.action,
        approved: record.state === 'approved',
        searchReport: record.searchReport,
      });
      onUpdateApproval({
        ...record,
        lastVerification: result,
      });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verification request failed.');
    } finally {
      setVerifying(false);
    }
  };

  if (approvals.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 max-w-2xl space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Approval queue is empty</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          Content-Rectify never writes to a domain directly. Because <code className="font-mono text-xs">requires_approval</code> is
          advisory inside the prompt, every emitted action is queued here and verified server-side
          at <code className="font-mono text-xs">/api/publish/verify</code> for human approval, target URL safety,
          and exact citation provenance before any publish path can proceed.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onGoToPipeline}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
          >
            Run a Pipeline
          </button>
          <button
            type="button"
            onClick={onLoadSample}
            className="px-4 py-2 text-sm font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
          >
            Load Sample Gate Tests
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                filter === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.charAt(0).toUpperCase() + tab.slice(1)} ({counts[tab]})
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter actions..."
            className="w-full pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
          />
        </div>
      </div>

      {/* Master-detail split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          {filtered.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No actions match the current filter.</p>
          ) : (
            <div className="divide-y divide-slate-200">
              {filtered.map((item) => {
                const active = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setVerifyError(null);
                    }}
                    className={`w-full text-left px-5 py-4 transition-colors space-y-1 ${
                      active ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <p className="text-sm font-medium text-slate-900 line-clamp-1">
                      {item.action.title || item.action.action}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                      <span className={`font-medium ${statusTone(item.state)}`}>{item.state}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{item.action.action}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.action.citations.length} {item.action.citations.length === 1 ? 'citation' : 'citations'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTimestamp(item.createdAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          {!selected ? (
            <p className="text-sm text-slate-500">Select an action from the list to inspect and review.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className={`font-medium ${statusTone(selected.state)}`}>{selected.state}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{selected.action.action}</span>
                    <span aria-hidden="true">·</span>
                    <span className={selected.action.requires_approval ? 'text-amber-700' : 'text-red-700 font-medium'}>
                      requires_approval: {String(selected.action.requires_approval)}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {selected.action.title || selected.action.action}
                  </h2>
                  <p className="text-xs text-slate-500 truncate">{selected.runLabel}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteApproval(selected.id)}
                  title="Remove from queue"
                  className="p-2 text-slate-400 hover:text-red-700 rounded-md transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {selected.action.target_url && (
                <div className="text-xs space-y-0.5">
                  <p className="text-slate-500 font-medium">Target URL</p>
                  <SafeLink url={selected.action.target_url} />
                </div>
              )}

              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-500">Rationale</p>
                <p className="text-sm text-slate-800 leading-relaxed">{selected.action.rationale}</p>
              </div>

              {selected.action.content && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-500">Proposed content</p>
                  <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed max-h-72 overflow-auto">
                    {selected.action.content}
                  </pre>
                </div>
              )}

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-500">
                  Citations ({selected.action.citations.length})
                </p>
                {selected.action.citations.length === 0 ? (
                  <p className="text-xs text-slate-500">None attached.</p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {selected.action.citations.map((cite, idx) => {
                      const matched = selected.searchReport
                        ? selected.searchReport.findings.some((f) => f.source_url.trim() === cite.trim())
                        : null;
                      return (
                        <li key={idx} className="flex flex-wrap items-center gap-2">
                          <SafeLink url={cite} />
                          {matched !== null && (
                            <span className={`font-medium ${matched ? 'text-emerald-700' : 'text-red-700'}`}>
                              {matched ? 'matches search_report' : 'not in search_report'}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="space-y-1.5 pt-3 border-t border-slate-200">
                <label htmlFor="reviewer-note" className="block text-xs font-medium text-slate-700">
                  Reviewer note
                </label>
                <input
                  id="reviewer-note"
                  type="text"
                  value={selected.reviewerNote}
                  onChange={(e) =>
                    onUpdateApproval({
                      ...selected,
                      reviewerNote: e.target.value,
                    })
                  }
                  placeholder="Optional audit note for approval or rejection..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleDecision(selected, 'approved')}
                  className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selected.state === 'approved'
                      ? 'bg-emerald-700 text-white'
                      : 'border border-emerald-700 text-emerald-700 hover:bg-emerald-50'
                  }`}
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => handleDecision(selected, 'rejected')}
                  className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selected.state === 'rejected'
                      ? 'bg-red-700 text-white'
                      : 'border border-red-700 text-red-700 hover:bg-red-50'
                  }`}
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => handleVerifyGate(selected)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 ml-auto"
                >
                  {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  <span>Test Publish Gate</span>
                </button>
              </div>

              {verifyError && (
                <div className="p-3 border border-red-200 bg-red-50 rounded-md text-xs text-red-800">
                  {verifyError}
                </div>
              )}

              {selected.lastVerification && (
                <div
                  className={`p-4 border rounded-md space-y-3 ${
                    selected.lastVerification.allowed
                      ? 'border-emerald-200 bg-emerald-50/50'
                      : 'border-red-200 bg-red-50/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                    <span
                      className={`font-semibold ${
                        selected.lastVerification.allowed ? 'text-emerald-800' : 'text-red-800'
                      }`}
                    >
                      {selected.lastVerification.allowed
                        ? 'Publish gate passed (dry run — not published externally)'
                        : 'Publish gate blocked'}
                    </span>
                    <span className="font-mono text-slate-600">
                      HTTP {selected.lastVerification.statusCode}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-200/80 border-t border-slate-200/80 text-xs">
                    {selected.lastVerification.checks.map((chk, idx) => (
                      <div key={idx} className="py-2 flex items-baseline justify-between gap-4">
                        <div className="min-w-0">
                          <span className="font-medium text-slate-900">{chk.label}</span>
                          <p className="text-slate-600 mt-0.5 break-words">{chk.detail}</p>
                        </div>
                        <span className={`font-medium shrink-0 ${chk.passed ? 'text-emerald-700' : 'text-red-700'}`}>
                          {chk.passed ? 'Pass' : 'Fail'}
                        </span>
                      </div>
                    ))}
                  </div>

                  {selected.lastVerification.dryRunPayload && (
                    <JsonViewer
                      data={selected.lastVerification.dryRunPayload}
                      title="Verified dry-run publish payload"
                      maxHeight="max-h-40"
                    />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
