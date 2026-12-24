import { useState, useEffect } from 'react';
import { Volume2, X, Sun, Moon, Type, ShieldAlert, Zap } from 'lucide-react';
import { apiGetUsage } from '../lib/api';
import {
  connectPuter,
  disconnectPuter,
  isPuterSignedIn,
  loadAiProvider,
  saveAiProvider,
} from '../lib/puterAI';
import {
  AI_PROVIDER_OPTIONS,
  DEFAULT_PROVIDER_MODELS,
  isOwnKeyProvider,
  loadProviderPublicSettings,
  removeProviderKey,
  saveProviderSettings,
  testOwnKeyConnection,
} from '../lib/aiProviders';
import type { OwnKeyProviderId } from '../lib/aiProviders';
import type { AiProvider } from '../../shared/specs.ts';

export function SettingsModal({
  isOpen,
  onClose,
  textSize,
  setTextSize,
  highContrast,
  setHighContrast,
  onReplayTour,
  onProviderChange,
}: {
  isOpen: boolean;
  onClose: () => void;
  textSize: 'normal' | 'large' | 'xlarge';
  setTextSize: (sz: 'normal' | 'large' | 'xlarge') => void;
  highContrast: boolean;
  setHighContrast: (hc: boolean) => void;
  onReplayTour: () => void;
  onProviderChange?: () => void;
}) {
  const [speaking, setSpeaking] = useState(false);
  const [runsLeft, setRunsLeft] = useState<number | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);
  const [aiProvider, setAiProvider] = useState<AiProvider>(() => loadAiProvider());
  const [puterConnected, setPuterConnected] = useState<boolean>(() => isPuterSignedIn());
  const [puterBusy, setPuterBusy] = useState(false);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [modelInput, setModelInput] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [rememberOnDevice, setRememberOnDevice] = useState(false);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const syncOwnKeyForm = (provider: AiProvider) => {
    setApiKeyInput('');
    setKeyStatus(null);
    if (isOwnKeyProvider(provider)) {
      const pub = loadProviderPublicSettings(provider);
      setModelInput(pub.model);
      setBaseUrlInput(pub.baseUrl);
      setRememberOnDevice(pub.remember);
      setHasSavedKey(pub.hasKey);
    } else {
      setModelInput('');
      setBaseUrlInput('');
      setRememberOnDevice(false);
      setHasSavedKey(false);
    }
  };

  const handleSelectProvider = (provider: AiProvider) => {
    setAiProvider(provider);
    saveAiProvider(provider);
    syncOwnKeyForm(provider);
    onProviderChange?.();
  };

  const handleSaveOwnKey = (provider: OwnKeyProviderId) => {
    saveProviderSettings(provider, {
      model: modelInput,
      baseUrl: baseUrlInput,
      remember: rememberOnDevice,
      newApiKey: apiKeyInput.trim() || undefined,
    });
    const updated = loadProviderPublicSettings(provider);
    setApiKeyInput('');
    setModelInput(updated.model);
    setBaseUrlInput(updated.baseUrl);
    setRememberOnDevice(updated.remember);
    setHasSavedKey(updated.hasKey);
    setKeyStatus(
      updated.hasKey
        ? { tone: 'ok', message: 'Saved in this browser.' }
        : { tone: 'error', message: 'Enter a key before saving.' }
    );
    onProviderChange?.();
  };

  const handleToggleRemember = (provider: OwnKeyProviderId, checked: boolean) => {
    setRememberOnDevice(checked);
    saveProviderSettings(provider, {
      model: modelInput,
      baseUrl: baseUrlInput,
      remember: checked,
    });
    setHasSavedKey(loadProviderPublicSettings(provider).hasKey);
  };

  const handleTestOwnKey = async (provider: OwnKeyProviderId) => {
    setTestingKey(true);
    setKeyStatus(null);
    try {
      const result = await testOwnKeyConnection(provider, {
        apiKey: apiKeyInput.trim() || undefined,
        model: modelInput.trim() || undefined,
        baseUrl: baseUrlInput.trim() || undefined,
      });
      if (result.ok) {
        setKeyStatus({ tone: 'ok', message: 'Connected' });
      } else {
        setKeyStatus({ tone: 'error', message: result.error });
      }
    } finally {
      setTestingKey(false);
    }
  };

  const handleRemoveOwnKey = (provider: OwnKeyProviderId) => {
    removeProviderKey(provider);
    setApiKeyInput('');
    setHasSavedKey(false);
    setKeyStatus({ tone: 'ok', message: 'Key removed.' });
    onProviderChange?.();
  };

  const handleConnectPuter = async () => {
    setPuterBusy(true);
    try {
      const ok = await connectPuter();
      setPuterConnected(ok);
      onProviderChange?.();
    } finally {
      setPuterBusy(false);
    }
  };

  const handleDisconnectPuter = async () => {
    setPuterBusy(true);
    try {
      await disconnectPuter();
      setPuterConnected(isPuterSignedIn());
      onProviderChange?.();
    } finally {
      setPuterBusy(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      const currentProvider = loadAiProvider();
      setPuterConnected(isPuterSignedIn());
      setAiProvider(currentProvider);
      syncOwnKeyForm(currentProvider);
      apiGetUsage()
        .then((data) => {
          setRunsLeft(data.runsLeft);
        })
        .catch(() => {
          setRunsLeft(10);
        });
    }
  }, [isOpen]);

  useEffect(() => {
    if (textSize === 'large') {
      document.documentElement.style.fontSize = '18px';
    } else if (textSize === 'xlarge') {
      document.documentElement.style.fontSize = '20px';
    } else {
      document.documentElement.style.fontSize = '16px';
    }
  }, [textSize]);

  const handleReadAloud = () => {
    if (!('speechSynthesis' in window)) {
      alert('Speech synthesis is not supported by your browser.');
      return;
    }

    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }

    const textToRead = document.body.innerText.slice(0, 1500);
    const utterance = new SpeechSynthesisUtterance(textToRead);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
  };

  const handleDone = () => {
    setSavedMsg(true);
    setTimeout(() => {
      setSavedMsg(false);
      onClose();
    }, 700);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Accessibility Settings">
      <div className="card-rounded max-w-md w-full max-h-[90vh] overflow-y-auto bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6 sm:p-8 space-y-6 shadow-2xl relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="absolute top-4 right-4 p-2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-lg"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>

        <div className="space-y-1">
          <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
            Accessibility &amp; Settings
          </h2>
          <p className="text-stone-600 dark:text-stone-300 text-sm">
            Customize display settings and check your daily free run allowance.
          </p>
        </div>

        {savedMsg && (
          <div className="p-3 bg-teal-50 dark:bg-teal-950/80 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-xs font-semibold rounded-xl text-center">
            Saved! Settings updated.
          </div>
        )}

        {/* Runs left today badge */}
        <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-teal-900 dark:text-teal-200 font-semibold">
            <Zap className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            <span>Runs left today (Free tier):</span>
          </div>
          <span className="font-mono font-bold text-sm text-teal-800 dark:text-teal-300">
            {runsLeft !== null ? `${runsLeft} / 10` : '10 / 10'}
          </span>
        </div>

        {/* AI Provider choice */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300 uppercase tracking-wider">
            AI provider
          </span>
          <div className="space-y-2" role="radiogroup" aria-label="AI provider">
            {AI_PROVIDER_OPTIONS.map((option) => (
              <div key={option.id} className="space-y-2">
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                    aiProvider === option.id
                      ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200 font-semibold'
                      : 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="ai-provider"
                    value={option.id}
                    checked={aiProvider === option.id}
                    onChange={() => handleSelectProvider(option.id)}
                    className="mt-0.5 accent-teal-700"
                  />
                  <span>{option.label}</span>
                </label>

                {option.id === 'puter' && aiProvider === 'puter' && (
                  <div className="p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/50 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-stone-700 dark:text-stone-300">
                        {puterConnected ? 'Connected to Puter' : 'Not connected'}
                      </span>
                      <div className="flex items-center gap-2">
                        {!puterConnected ? (
                          <button
                            type="button"
                            disabled={puterBusy}
                            aria-label="Connect Puter (free)"
                            onClick={handleConnectPuter}
                            className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold transition-colors"
                          >
                            {puterBusy ? 'Connecting...' : 'Connect Puter (free)'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={puterBusy}
                            aria-label="Disconnect Puter"
                            onClick={handleDisconnectPuter}
                            className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                          >
                            Disconnect
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                      If the sign-in window does not open, allow pop-ups for this site, or try on a computer. The app works without Puter.
                    </p>
                  </div>
                )}

                {isOwnKeyProvider(option.id) && aiProvider === option.id && (
                  <div className="p-3 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/50 space-y-3 text-xs">
                    {option.id === 'custom' && (
                      <div className="space-y-1">
                        <label
                          htmlFor="custom-provider-url"
                          className="block font-semibold text-stone-700 dark:text-stone-300"
                        >
                          Web address
                        </label>
                        <input
                          id="custom-provider-url"
                          type="url"
                          value={baseUrlInput}
                          onChange={(e) => setBaseUrlInput(e.target.value)}
                          placeholder="https://api.example.com/v1"
                          autoComplete="off"
                          className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label
                        htmlFor={`provider-key-${option.id}`}
                        className="block font-semibold text-stone-700 dark:text-stone-300"
                      >
                        API key
                      </label>
                      <input
                        id={`provider-key-${option.id}`}
                        type="password"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder={hasSavedKey ? 'Key saved (enter a new key to replace)' : 'Paste your key'}
                        autoComplete="off"
                        className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor={`provider-model-${option.id}`}
                        className="block font-semibold text-stone-700 dark:text-stone-300"
                      >
                        Model name {option.id === 'custom' ? '(required)' : '(optional)'}
                      </label>
                      <input
                        id={`provider-model-${option.id}`}
                        type="text"
                        value={modelInput}
                        onChange={(e) => setModelInput(e.target.value)}
                        placeholder={DEFAULT_PROVIDER_MODELS[option.id] || 'Enter model name'}
                        autoComplete="off"
                        className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="flex items-start gap-2 cursor-pointer text-stone-700 dark:text-stone-300">
                        <input
                          type="checkbox"
                          checked={rememberOnDevice}
                          onChange={(e) => handleToggleRemember(option.id as OwnKeyProviderId, e.target.checked)}
                          className="mt-0.5 accent-teal-700"
                        />
                        <span>Remember on this device</span>
                      </label>
                      <p className="text-xs text-stone-600 dark:text-stone-400 pl-6">
                        Do not tick this on a shared or public computer.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSaveOwnKey(option.id as OwnKeyProviderId)}
                        className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold transition-colors"
                      >
                        Save key
                      </button>
                      <button
                        type="button"
                        disabled={testingKey}
                        onClick={() => handleTestOwnKey(option.id as OwnKeyProviderId)}
                        className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 font-semibold hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60 transition-colors"
                      >
                        {testingKey ? 'Testing...' : 'Test connection'}
                      </button>
                      {hasSavedKey && (
                        <button
                          type="button"
                          onClick={() => handleRemoveOwnKey(option.id as OwnKeyProviderId)}
                          className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-stone-900 text-red-700 dark:text-red-400 font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                        >
                          Remove key
                        </button>
                      )}
                    </div>

                    {keyStatus && (
                      <p
                        className={`font-semibold ${
                          keyStatus.tone === 'ok'
                            ? 'text-teal-700 dark:text-teal-300'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {keyStatus.message}
                      </p>
                    )}

                    <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                      Stored in this browser only and never sent to Rectify&apos;s server.
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
            Your business details are sent to the AI provider you choose.
          </p>
        </div>

        <div className="space-y-4 pt-2">
          {/* Text Size */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300 uppercase tracking-wider">
              Text Size
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(['normal', 'large', 'xlarge'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setTextSize(sz)}
                  aria-label={`Set text size to ${sz}`}
                  className={`px-3 py-2 text-xs font-bold rounded-xl border transition-all capitalize ${
                    textSize === sz
                      ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                      : 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300'
                  }`}
                >
                  {sz === 'normal' ? 'Normal' : sz === 'large' ? 'Large' : 'Extra Large'}
                </button>
              ))}
            </div>
          </div>

          {/* High Contrast */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300 uppercase tracking-wider">
              High Contrast
            </span>
            <button
              type="button"
              onClick={() => setHighContrast(!highContrast)}
              aria-label="Toggle high contrast mode"
              className={`w-full px-4 py-3 rounded-xl border font-semibold text-xs flex items-center justify-between transition-colors ${
                highContrast
                  ? 'bg-stone-900 text-white border-stone-900 dark:bg-white dark:text-stone-900'
                  : 'bg-stone-100 dark:bg-stone-800 text-stone-800 dark:text-stone-200 border-stone-300 dark:border-stone-700'
              }`}
            >
              <span>High Contrast Mode</span>
              <span>{highContrast ? 'Enabled' : 'Disabled'}</span>
            </button>
          </div>

          {/* Read aloud */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-stone-700 dark:text-stone-300 uppercase tracking-wider">
              Screen Reader
            </span>
            <button
              type="button"
              onClick={handleReadAloud}
              aria-label="Read this page aloud using speech synthesis"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-semibold text-xs transition-colors"
            >
              <Volume2 className="w-4 h-4" aria-hidden="true" />
              <span>{speaking ? 'Stop reading page' : 'Read this page aloud'}</span>
            </button>
          </div>

          {/* Replay tour */}
          <div className="pt-2 border-t border-stone-200 dark:border-stone-800">
            <button
              type="button"
              onClick={() => {
                onClose();
                onReplayTour();
              }}
              className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
            >
              Replay welcome tour
            </button>
          </div>
        </div>

        <div className="pt-4 flex justify-end">
          <button
            type="button"
            onClick={handleDone}
            aria-label="Save settings and close"
            className="btn-accent text-xs px-6 py-2.5"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
