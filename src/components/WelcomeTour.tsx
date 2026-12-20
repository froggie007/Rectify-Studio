import { useState } from 'react';
import { Sparkles, ArrowRight, X } from 'lucide-react';

const TOUR_STEPS = [
  {
    title: 'Welcome to Rectify Studio!',
    desc: 'Get recommended by AI search tools without paying for expensive marketing software. Let us show you around in 1 minute.',
  },
  {
    title: '1. AI Visibility Check',
    desc: 'Answer 6 easy questions about your business to get a budget-aware scorecard of your online presence.',
  },
  {
    title: '2. Create Content Pipeline',
    desc: 'Our three AI agents research AI search engines and write authoritative answers and corrections for your website.',
  },
  {
    title: '3. Human Approval Gate',
    desc: 'Nothing is ever published or changed without your explicit approval. You review everything first!',
  },
];

export function WelcomeTour({
  onComplete,
}: {
  onComplete: () => void;
}) {
  const [currentStep, setCurrentStep] = useState(0);

  const step = TOUR_STEPS[currentStep];
  const isLast = currentStep === TOUR_STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Welcome Tour">
      <div className="card-rounded max-w-lg w-full bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 p-6 sm:p-8 space-y-6 shadow-2xl relative">
        <button
          type="button"
          onClick={onComplete}
          aria-label="Skip tour"
          className="absolute top-4 right-4 p-2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-lg"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 text-xs font-semibold">
          <Sparkles className="w-3.5 h-3.5" />
          <span>Quick Tour ({currentStep + 1} of {TOUR_STEPS.length})</span>
        </div>

        <div className="space-y-2">
          <h2 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100">
            {step.title}
          </h2>
          <p className="text-stone-600 dark:text-stone-300 text-base leading-relaxed">
            {step.desc}
          </p>
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-stone-200 dark:border-stone-800">
          <button
            type="button"
            onClick={onComplete}
            className="text-xs font-semibold text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 underline"
          >
            Skip tour
          </button>

          <button
            type="button"
            onClick={() => {
              if (isLast) {
                onComplete();
              } else {
                setCurrentStep(currentStep + 1);
              }
            }}
            className="btn-accent"
          >
            <span>{isLast ? "Let's begin!" : 'Next'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
