import { useState, useEffect } from 'react';
import { Volume2, X, Sun, Moon, Type, ShieldAlert, Zap } from 'lucide-react';
import { apiGetUsage } from '../lib/api';
import { loadAiProvider, saveAiProvider } from '../lib/puterAI';
import type { AiProvider } from '../../shared/specs.ts';

export function SettingsModal({
  isOpen,
  onClose,
  textSize,
  setTextSize,
  highContrast,
  setHighContrast,
  onReplayTour,
}: {
  isOpen: boolean;
  onClose: () => void;
  textSize: 'normal' | 'large' | 'xlarge';
  setTextSize: (sz: 'normal' | 'large' | 'xlarge') => void;
  highContrast: boolean;
  setHighContrast: (hc: boolean) => void;
  onReplayTour: () => void;
}) {
  const [speaking, setSpeaking] = useState(false);
  const [runsLeft, setRunsLeft] = useState<number | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);
  const [aiProvider, setAiProvider] = useState<AiProvider>(() => loadAiProvider());

  const handleSelectProvider = (provider: AiProvider) => {
    setAiProvider(provider);
    saveAiProvider(provider);
  };

  useEffect(() => {
    if (isOpen) {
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
      <div className="card-rounded max-w-md w-full bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6 sm:p-8 space-y-6 shadow-2xl relative">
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
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                aiProvider === 'puter'
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200 font-semibold'
                  : 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300'
              }`}
            >
              <input
                type="radio"
                name="ai-provider"
                value="puter"
                checked={aiProvider === 'puter'}
                onChange={() => handleSelectProvider('puter')}
                className="mt-0.5 accent-teal-700"
              />
              <span>Free AI through Puter (recommended)</span>
            </label>
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                aiProvider === 'gemini'
                  ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200 font-semibold'
                  : 'border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300'
              }`}
            >
              <input
                type="radio"
                name="ai-provider"
                value="gemini"
                checked={aiProvider === 'gemini'}
                onChange={() => handleSelectProvider('gemini')}
                className="mt-0.5 accent-teal-700"
              />
              <span>Google Gemini (uses today's free checks)</span>
            </label>
          </div>
          <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
            The first time, Puter may ask you to sign in with a free Puter account. If you skip it, we use our own AI instead. Your business details are sent to Puter and its AI providers when you use this option.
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
