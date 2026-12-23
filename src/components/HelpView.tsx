import { useState } from 'react';
import { HelpCircle, Mail, ChevronDown, ChevronUp } from 'lucide-react';

const FAQS = [
  {
    q: 'How does Rectify Studio help my startup?',
    a: 'It audits how AI search engines like ChatGPT and Perplexity perceive your startup, then generates clear recommendations and content updates to help you get recommended without expensive marketing software.',
  },
  {
    q: 'Do I need technical skills to use this?',
    a: 'Not at all! The guided steps use plain everyday language, and our Rectify Guide assistant is available in the bottom corner to answer questions at any time.',
  },
  {
    q: 'Is anything published automatically?',
    a: 'Never. Nothing is ever treated as approved or published until a human reviewer explicitly clicks the Approve button.',
  },
  {
    q: 'How do I check my AI search visibility?',
    a: 'Click on "AI Visibility Check" in the menu, answer 6 quick questions about your business, and get an instant budget-aware scorecard.',
  },
  {
    q: 'Can I use this on my phone?',
    a: 'Yes! Rectify Studio works seamlessly on mobile phones and tablets using the bottom navigation bar.',
  },
  {
    q: 'How do I export my data?',
    a: 'You can export complete JSON reference bundles and audit reports at any time using the Export buttons in the header and specs views.',
  },
  {
    q: 'What should I do if an AI check fails?',
    a: 'Check your internet connection and try running the step again. If problems persist, reach out to support below.',
  },
];

export function HelpView() {
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [copiedEmail, setCopiedEmail] = useState(false);

  return (
    <div className="max-w-3xl mx-auto space-y-8 py-4">
      {/* Header */}
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 text-xs font-semibold border border-teal-200 dark:border-teal-800">
          <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Help &amp; Support Center</span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100">
          Frequently Asked Questions
        </h1>
        <p className="text-stone-600 dark:text-stone-300 text-sm">
          Everything you need to know about optimizing your startup for AI search tools.
        </p>
      </div>

      {/* Accordion FAQ */}
      <div className="space-y-4">
        {FAQS.map((faq, i) => {
          const isOpen = openIdx === i;
          return (
            <div
              key={i}
              className="card-rounded bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setOpenIdx(isOpen ? null : i)}
                aria-label={`Toggle FAQ: ${faq.q}`}
                className="w-full text-left p-5 sm:p-6 flex items-center justify-between gap-4 font-display font-bold text-stone-900 dark:text-stone-100 text-base"
              >
                <span>{faq.q}</span>
                {isOpen ? <ChevronUp className="w-5 h-5 text-teal-700 shrink-0" aria-hidden="true" /> : <ChevronDown className="w-5 h-5 text-stone-400 shrink-0" aria-hidden="true" />}
              </button>

              {isOpen && (
                <div className="px-5 sm:px-6 pb-6 pt-0 text-sm text-stone-600 dark:text-stone-300 leading-relaxed border-t border-stone-100 dark:border-stone-800/60">
                  <p className="pt-4">{faq.a}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Contact Support Section */}
      <div className="card-rounded p-6 sm:p-8 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
        <div className="space-y-2">
          <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
            Contact Support
          </h2>
          <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">
            Need help? Email us at <span className="font-mono font-bold text-teal-700 dark:text-teal-400">Bdougall23@gmail.com</span>
          </p>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText('Bdougall23@gmail.com');
              setCopiedEmail(true);
              setTimeout(() => setCopiedEmail(false), 2500);
            }}
            aria-label="Copy email address"
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 transition-colors"
          >
            <Mail className="w-4 h-4" aria-hidden="true" />
            <span>{copiedEmail ? 'Saved! Email copied.' : 'Copy email address'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
