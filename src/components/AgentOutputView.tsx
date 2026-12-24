import { useState } from 'react';
import { countWords } from '../../shared/specs.ts';
import type {
  AgentRunResult,
  ContentRectifyOutput,
  OrchestratorOutput,
  SearchProcessOutput,
} from '../../shared/specs.ts';
import { getProviderDisplayName } from '../lib/aiProviders.ts';
import { CodeBlock, JsonViewer, SafeLink, formatDuration, statusTone } from './JsonViewer.tsx';

export function AgentOutputView({
  result,
  onQueueActions,
  actionsQueued,
}: {
  result: AgentRunResult;
  onQueueActions?: (plan: ContentRectifyOutput) => void;
  actionsQueued?: boolean;
}) {
  const [tab, setTab] = useState<'formatted' | 'json' | 'checks'>('formatted');

  const failedChecks = result.policyChecks.filter((c) => !c.passed).length;

  return (
    <div className="space-y-4">
      {/* Quiet metadata bar + view switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 tabular-nums">
          <span className={`font-medium ${result.valid ? 'text-emerald-700' : 'text-red-700'}`}>
            {result.valid ? 'Schema valid' : 'Schema invalid'}
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>{result.model}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>{formatDuration(result.durationMs)}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>
            {result.attempts} {result.attempts === 1 ? 'attempt' : 'attempts'}
          </span>
          {result.agentId === 'search_process' && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>{result.toolMode === 'fixture' ? 'Fixture tools' : 'Live google_search + url_context'}</span>
            </>
          )}
          {result.schemaMode === 'json_only' && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>JSON mode + server validator</span>
            </>
          )}
          {result.provider && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-medium text-slate-700">
                Answered with {getProviderDisplayName(result.provider)}
              </span>
            </>
          )}
        </div>

        <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setTab('formatted')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              tab === 'formatted' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Formatted
          </button>
          <button
            type="button"
            onClick={() => setTab('json')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              tab === 'json' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            JSON
          </button>
          <button
            type="button"
            onClick={() => setTab('checks')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              tab === 'checks' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Checks ({result.policyChecks.length - failedChecks}/{result.policyChecks.length})
          </button>
        </div>
      </div>

      {/* Error or schema validation failure */}
      {result.error && (
        <div className="p-3.5 border border-red-200 bg-red-50/70 rounded-md text-sm text-red-800 space-y-1.5">
          <p className="font-medium">Execution error</p>
          <p className="text-xs leading-relaxed text-red-700">{result.error}</p>
        </div>
      )}

      {result.validationErrors.length > 0 && (
        <div className="p-3.5 border border-red-200 bg-red-50/70 rounded-md space-y-2">
          <p className="text-xs font-semibold text-red-800">
            Schema validation failures ({result.validationErrors.length})
          </p>
          <ul className="space-y-1 text-xs font-mono text-red-700">
            {result.validationErrors.map((err, i) => (
              <li key={i}>
                {err.path}: {err.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'json' && (
        <div className="space-y-3">
          <JsonViewer
            data={result.parsed ?? result.rawText ?? '(empty)'}
            title={result.parsed ? 'Validated response JSON' : 'Raw unvalidated output'}
          />
          {result.toolTrace.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700">
                Tool call trace ({result.toolTrace.length})
              </p>
              <JsonViewer data={result.toolTrace} maxHeight="max-h-60" />
            </div>
          )}
        </div>
      )}

      {tab === 'checks' && (
        <div className="border border-slate-200 rounded-md divide-y divide-slate-200 bg-white">
          <div className="px-4 py-2.5 flex items-baseline justify-between gap-4 text-xs">
            <div>
              <span className="font-medium text-slate-900">JSON Schema contract</span>
              <p className="text-slate-600 mt-0.5">
                {result.valid
                  ? `Parsed and validated strictly against the ${result.agentId} response schema.`
                  : `${result.validationErrors.length} error(s) found.`}
              </p>
            </div>
            <span className={`font-medium shrink-0 ${result.valid ? 'text-emerald-700' : 'text-red-700'}`}>
              {result.valid ? 'Pass' : 'Fail'}
            </span>
          </div>
          {result.policyChecks.map((check) => (
            <div key={check.id} className="px-4 py-2.5 flex items-baseline justify-between gap-4 text-xs">
              <div className="min-w-0">
                <span className="font-medium text-slate-900">{check.label}</span>
                <p className="text-slate-600 mt-0.5 break-words">{check.detail}</p>
              </div>
              <span className={`font-medium shrink-0 ${check.passed ? 'text-emerald-700' : 'text-red-700'}`}>
                {check.passed ? 'Pass' : 'Fail'}
              </span>
            </div>
          ))}
        </div>
      )}

      {tab === 'formatted' && result.parsed !== null && (
        <div>
          {result.agentId === 'orchestrator' && (
            <OrchestratorFormatted output={result.parsed as OrchestratorOutput} />
          )}
          {result.agentId === 'search_process' && (
            <SearchProcessFormatted output={result.parsed as SearchProcessOutput} result={result} />
          )}
          {result.agentId === 'content_rectify' && (
            <ContentRectifyFormatted
              output={result.parsed as ContentRectifyOutput}
              onQueueActions={onQueueActions}
              actionsQueued={actionsQueued}
            />
          )}
        </div>
      )}

      {tab === 'formatted' && result.parsed === null && !result.error && (
        <CodeBlock code={result.rawText || '(empty response)'} title="Raw model output" />
      )}
    </div>
  );
}

function OrchestratorFormatted({ output }: { output: OrchestratorOutput }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-3 border-y border-slate-200 text-sm">
        <div>
          <p className="text-xs text-slate-500">Decision</p>
          <p className={`font-mono text-sm font-medium mt-0.5 ${statusTone(output.decision)}`}>
            {output.decision}
          </p>
        </div>
        <div className="md:col-span-2">
          <p className="text-xs text-slate-500">Summary</p>
          <p className="text-sm text-slate-900 mt-0.5 leading-relaxed">{output.summary}</p>
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-slate-500">Rationale</p>
        <p className="text-sm text-slate-700 mt-1 leading-relaxed">{output.rationale}</p>
      </div>

      {output.clarifying_questions && output.clarifying_questions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-700">Clarifying questions</p>
          <ol className="list-decimal list-inside space-y-1 text-sm text-slate-800">
            {output.clarifying_questions.map((q, idx) => (
              <li key={idx}>{q}</li>
            ))}
          </ol>
        </div>
      )}

      {output.handoff && (
        <div className="space-y-2.5 pt-2 border-t border-slate-200">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-medium text-slate-900">Handoff packet</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-mono">{output.handoff.from_agent} → {output.handoff.to_agent}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-mono">{output.handoff.expected_output}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className={output.handoff.requires_approval ? 'text-amber-700 font-medium' : 'text-slate-600'}>
              requires_approval: {String(output.handoff.requires_approval)}
            </span>
          </div>
          <p className="text-sm text-slate-800">{output.handoff.task}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-slate-500 font-medium mb-1">
                Queries ({output.handoff.context.queries.length})
              </p>
              {output.handoff.context.queries.length === 0 ? (
                <p className="text-slate-500">None</p>
              ) : (
                <ul className="space-y-1 font-mono text-slate-800">
                  {output.handoff.context.queries.map((q, idx) => (
                    <li key={idx}>{q}</li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="text-slate-500 font-medium mb-1">
                Constraints ({output.handoff.context.constraints.length})
              </p>
              {output.handoff.context.constraints.length === 0 ? (
                <p className="text-slate-500">None</p>
              ) : (
                <ul className="space-y-1 text-slate-800">
                  {output.handoff.context.constraints.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <p className="text-xs font-mono text-slate-500">
            handoff_id: {output.handoff.handoff_id}
            {output.handoff.context.target_domain ? ` · domain: ${output.handoff.context.target_domain}` : ''}
          </p>
        </div>
      )}
    </div>
  );
}

function SearchProcessFormatted({
  output,
  result,
}: {
  output: SearchProcessOutput;
  result: AgentRunResult;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 py-3 border-y border-slate-200 text-sm">
        <div>
          <p className="text-xs text-slate-500">Status</p>
          <p className={`font-mono font-medium mt-0.5 ${statusTone(output.status)}`}>{output.status}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Recommended next</p>
          <p className="font-mono text-slate-800 mt-0.5">{output.recommended_next}</p>
        </div>
        <div className="md:col-span-2">
          <p className="text-xs text-slate-500">Summary</p>
          <p className="text-sm text-slate-900 mt-0.5 leading-relaxed">{output.summary}</p>
        </div>
      </div>

      {output.notes && (
        <p className="text-xs text-slate-600 leading-relaxed">
          <span className="font-medium text-slate-700">Notes: </span>
          {output.notes}
        </p>
      )}

      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-700 tabular-nums">
          Findings ({output.findings.length})
        </p>
        {output.findings.length === 0 ? (
          <p className="text-sm text-slate-500 py-3">No verified findings were returned.</p>
        ) : (
          <div className="border-t border-slate-200 divide-y divide-slate-200">
            {output.findings.map((finding, idx) => {
              const words = countWords(finding.quote);
              return (
                <div key={idx} className="py-3 space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900">{finding.claim}</p>
                    <div className="flex items-center gap-2 text-xs tabular-nums shrink-0">
                      <span className={`font-medium ${statusTone(finding.confidence)}`}>
                        {finding.confidence} confidence
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className={words > 40 ? 'text-red-700 font-medium' : 'text-slate-500'}>
                        {words} words
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 italic leading-relaxed">
                    “{finding.quote}”
                  </p>
                  <div className="text-xs">
                    <SafeLink url={finding.source_url} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {result.groundedSources.length > 0 && (
        <div className="pt-3 border-t border-slate-200 space-y-1.5">
          <p className="text-xs font-medium text-slate-700">
            Grounded citations from Search ({result.groundedSources.length})
          </p>
          <ul className="space-y-1 text-xs">
            {result.groundedSources.map((src, idx) => (
              <li key={idx}>
                <SafeLink url={src.url} label={src.title || src.url} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.toolTrace.length > 0 && (
        <div className="pt-3 border-t border-slate-200 space-y-1.5">
          <p className="text-xs font-medium text-slate-700 tabular-nums">
            Fixture tool calls ({result.toolTrace.length})
          </p>
          <div className="divide-y divide-slate-200 border-t border-slate-200 text-xs font-mono">
            {result.toolTrace.map((t, idx) => (
              <div key={idx} className="py-2 space-y-1">
                <p className="text-slate-900">
                  {t.tool}({JSON.stringify(t.arguments)})
                </p>
                <p className="text-slate-500 break-all">{t.resultPreview}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ContentRectifyFormatted({
  output,
  onQueueActions,
  actionsQueued,
}: {
  output: ContentRectifyOutput;
  onQueueActions?: (plan: ContentRectifyOutput) => void;
  actionsQueued?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-3 border-y border-slate-200 text-sm">
        <div>
          <p className="text-xs text-slate-500">Status</p>
          <p className={`font-mono font-medium mt-0.5 ${statusTone(output.status)}`}>{output.status}</p>
        </div>
        <div className="md:col-span-2">
          <p className="text-xs text-slate-500">Summary</p>
          <p className="text-sm text-slate-900 mt-0.5 leading-relaxed">{output.summary}</p>
        </div>
      </div>

      {output.recommended_search_queries && output.recommended_search_queries.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-700">Recommended follow-up queries</p>
          <ul className="space-y-1 font-mono text-xs text-slate-800">
            {output.recommended_search_queries.map((q, idx) => (
              <li key={idx}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs font-medium text-slate-700 tabular-nums">
            Proposed actions ({output.actions.length})
          </p>
          {onQueueActions && output.actions.length > 0 && (
            <button
              type="button"
              disabled={actionsQueued}
              onClick={() => onQueueActions(output)}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-blue-700 text-white hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 transition-colors whitespace-nowrap shrink-0"
            >
              {actionsQueued ? 'Queued in Approvals' : 'Send to Approval Queue'}
            </button>
          )}
        </div>

        {output.actions.length === 0 ? (
          <p className="text-sm text-slate-500 py-2">No actions emitted.</p>
        ) : (
          <div className="border-t border-slate-200 divide-y divide-slate-200">
            {output.actions.map((action, idx) => (
              <div key={idx} className="py-3.5 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {action.title || action.action}
                  </p>
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className="font-mono text-slate-700">{action.action}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className={action.requires_approval ? 'text-amber-700 font-medium' : 'text-red-700 font-medium'}>
                      {action.requires_approval ? 'Approval required' : 'Missing approval flag'}
                    </span>
                  </div>
                </div>

                {action.target_url && (
                  <div className="text-xs text-slate-600">
                    <span className="text-slate-500">Target: </span>
                    <SafeLink url={action.target_url} />
                  </div>
                )}

                <p className="text-xs text-slate-700 leading-relaxed">{action.rationale}</p>

                {action.content && (
                  <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed max-h-64 overflow-auto">
                    {action.content}
                  </pre>
                )}

                {action.citations.length > 0 && (
                  <div className="space-y-0.5 text-xs">
                    <p className="text-slate-500">Citations</p>
                    {action.citations.map((c, cIdx) => (
                      <div key={cIdx}>
                        <SafeLink url={c} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
