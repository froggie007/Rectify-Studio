import { useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Play } from 'lucide-react';
import {
  AGENT_ORDER,
  AGENT_SAMPLE_INPUTS,
  AGENT_SPECS,
  DEFAULT_MODEL,
  SUPPORTED_MODELS,
  getModelOption,
} from '../../shared/specs.ts';
import type {
  AgentId,
  AgentRunResult,
  FixtureBundle,
  ModelId,
  ThinkingLevel,
  ToolMode,
} from '../../shared/specs.ts';
import { apiRunAgent } from '../lib/api.ts';
import { AgentOutputView } from './AgentOutputView.tsx';
import { CodeBlock, CopyButton, JsonViewer } from './JsonViewer.tsx';

export function AgentsView() {
  const [agentId, setAgentId] = useState<AgentId>('orchestrator');
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>(
    getModelOption(DEFAULT_MODEL).defaultThinkingLevel
  );
  const [toolMode, setToolMode] = useState<ToolMode>('live');
  const [inputText, setInputText] = useState(
    JSON.stringify(AGENT_SAMPLE_INPUTS.orchestrator[0].payload, null, 2)
  );
  const [fixtureText, setFixtureText] = useState(
    JSON.stringify(AGENT_SAMPLE_INPUTS.search_process[1].fixture, null, 2)
  );
  const [showSchema, setShowSchema] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentRunResult | null>(null);

  const spec = AGENT_SPECS[agentId];
  const modelOption = getModelOption(model);

  const handleSelectAgent = (next: AgentId) => {
    setAgentId(next);
    const firstSample = AGENT_SAMPLE_INPUTS[next][0];
    setInputText(JSON.stringify(firstSample.payload, null, 2));
    setToolMode(firstSample.toolMode ?? 'live');
    if (firstSample.fixture) {
      setFixtureText(JSON.stringify(firstSample.fixture, null, 2));
    }
    setError(null);
    setResult(null);
  };

  const handleSelectModel = (next: ModelId) => {
    setModel(next);
    const opt = getModelOption(next);
    if (!opt.supportedThinkingLevels.includes(thinkingLevel)) {
      setThinkingLevel(opt.defaultThinkingLevel);
    }
  };

  const handleRun = async () => {
    setError(null);
    let runtimeInput: Record<string, unknown>;
    try {
      const parsed = JSON.parse(inputText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setError('Runtime input must be a JSON object.');
        return;
      }
      runtimeInput = parsed as Record<string, unknown>;
    } catch (err) {
      setError(`Invalid runtime input JSON: ${err instanceof Error ? err.message : 'parse error'}`);
      return;
    }

    let fixture: FixtureBundle | undefined;
    if (agentId === 'search_process' && toolMode === 'fixture') {
      try {
        fixture = JSON.parse(fixtureText) as FixtureBundle;
      } catch (err) {
        setError(`Invalid fixture JSON: ${err instanceof Error ? err.message : 'parse error'}`);
        return;
      }
    }

    setBusy(true);
    try {
      const res = await apiRunAgent({
        agentId,
        model,
        thinkingLevel,
        runtimeInput,
        toolMode,
        fixture,
        maxRetries: 2,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run agent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Agent selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
          {AGENT_ORDER.map((id) => {
            const s = AGENT_SPECS[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectAgent(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  agentId === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s.index}. {s.name}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span>Target temperature: {spec.temperatureRange}</span>
          <span aria-hidden="true">·</span>
          <span>Tools: {spec.buildTools.length > 0 ? spec.buildTools.join(', ') : 'None'}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Static prompt & schema */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-base font-semibold text-slate-900">
                {spec.name} system instruction
              </h2>
              <p className="text-xs text-slate-500">{spec.role}</p>
            </div>
            <CopyButton text={spec.systemInstruction} />
          </div>

          <CodeBlock code={spec.systemInstruction} maxHeight="max-h-[420px]" />

          <div className="pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setShowSchema((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
            >
              {showSchema ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Response JSON schema</span>
            </button>
            {showSchema && (
              <div className="mt-3">
                <JsonViewer data={spec.responseSchema} maxHeight="max-h-72" />
              </div>
            )}
          </div>
        </div>

        {/* Right: Runtime input & output */}
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">User message JSON</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {AGENT_SAMPLE_INPUTS[agentId].map((sample, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setInputText(JSON.stringify(sample.payload, null, 2));
                      setToolMode(sample.toolMode ?? 'live');
                      if (sample.fixture) {
                        setFixtureText(JSON.stringify(sample.fixture, null, 2));
                      }
                      setError(null);
                    }}
                    className="px-2.5 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="agent-model" className="block text-xs font-medium text-slate-700">
                  Model
                </label>
                <select
                  id="agent-model"
                  value={model}
                  onChange={(e) => handleSelectModel(e.target.value as ModelId)}
                  className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                >
                  {SUPPORTED_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="agent-thinking" className="block text-xs font-medium text-slate-700">
                  Thinking level
                </label>
                <select
                  id="agent-thinking"
                  value={thinkingLevel}
                  onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevel)}
                  className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                >
                  {modelOption.supportedThinkingLevels.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>

              {agentId === 'search_process' ? (
                <div className="space-y-1">
                  <span className="block text-xs font-medium text-slate-700">Tool backend</span>
                  <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() => setToolMode('live')}
                      className={`py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        toolMode === 'live' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Live web
                    </button>
                    <button
                      type="button"
                      onClick={() => setToolMode('fixture')}
                      className={`py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        toolMode === 'fixture' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Fixture
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <span className="block text-xs font-medium text-slate-700">Temperature</span>
                  <p className="py-1.5 text-xs text-slate-500">
                    {modelOption.supportsTemperature
                      ? `${spec.temperatureTarget} applied`
                      : `Omitted (spec target ${spec.temperatureRange})`}
                  </p>
                </div>
              )}
            </div>

            <textarea
              aria-label="Runtime user message JSON"
              rows={11}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              spellCheck={false}
              className="w-full p-3 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:bg-white focus:border-blue-700 resize-y leading-relaxed"
            />

            {agentId === 'search_process' && toolMode === 'fixture' && (
              <div className="space-y-1.5">
                <label htmlFor="fixture-json" className="block text-xs font-medium text-slate-700">
                  Fixture tool payload <span className="font-normal text-slate-500">(served via web_search / fetch_url declarations)</span>
                </label>
                <textarea
                  id="fixture-json"
                  rows={7}
                  value={fixtureText}
                  onChange={(e) => setFixtureText(e.target.value)}
                  spellCheck={false}
                  className="w-full p-3 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:bg-white focus:border-blue-700 resize-y leading-relaxed"
                />
              </div>
            )}

            {error && (
              <div className="p-3 border border-red-200 bg-red-50 rounded-md text-xs text-red-800">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between gap-4">
              <p className="text-xs text-slate-500">
                Invalid JSON or schema mismatches are automatically retried up to 2 times.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>{busy ? 'Running...' : 'Run Agent'}</span>
              </button>
            </div>
          </section>

          {result && (
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <AgentOutputView result={result} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
