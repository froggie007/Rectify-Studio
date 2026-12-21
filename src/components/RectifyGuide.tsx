import { useState, useEffect, useRef } from 'react';
import {
  Bot,
  Mic,
  MicOff,
  Send,
  Sparkles,
  X,
  HelpCircle,
  ArrowRight,
  Check,
} from 'lucide-react';

export interface ChatMessage {
  id: string;
  sender: 'guide' | 'user';
  text: string;
  suggestions?: string[];
  actionType?: 'navigate' | 'fill_form';
  actionPayload?: any;
}

export function RectifyGuide({
  currentView,
  onNavigate,
  onAutofillForm,
}: {
  currentView: string;
  onNavigate: (view: string) => void;
  onAutofillForm: (fields: Record<string, string>) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'm1',
      sender: 'guide',
      text: 'Hi there! I am your Rectify Guide. What would you like to do today?',
      suggestions: [
        'Check my AI visibility',
        'Create content for AI search',
        'Review pending items',
        'What does this mean?',
      ],
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Speech recognition setup
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.interimResults = false;
      recognitionRef.current.onresult = (e: any) => {
        const transcript = e.results[0][0].transcript;
        setInput(transcript);
        setIsListening(false);
      };
      recognitionRef.current.onerror = () => setIsListening(false);
      recognitionRef.current.onend = () => setIsListening(false);
    }
  }, []);

  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert('Speech recognition is not supported in this browser.');
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      setIsListening(true);
      recognitionRef.current.start();
    }
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  const handleSendMessage = async (textToSend?: string) => {
    const txt = textToSend || input;
    if (!txt.trim()) return;

    const userMsg: ChatMessage = {
      id: 'u_' + Date.now(),
      sender: 'user',
      text: txt.trim(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: txt.trim(),
          currentView,
          history: messages.slice(-6).map((m) => ({ sender: m.sender, text: m.text })),
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        let errMsg = 'Guide server error';
        try {
          const errJson = JSON.parse(errText);
          if (errJson && typeof errJson.error === 'string') errMsg = errJson.error;
        } catch {
          if (errText) errMsg = errText;
        }
        throw new Error(errMsg);
      }

      const data = await res.json();
      const guideMsg: ChatMessage = {
        id: 'g_' + Date.now(),
        sender: 'guide',
        text: data.reply || 'I am here to help you get recommended by AI search tools.',
        suggestions: data.suggestions || ['Check AI visibility', 'Create content', 'View approvals'],
        actionType: data.actionType,
        actionPayload: data.actionPayload,
      };

      setMessages((prev) => [...prev, guideMsg]);

      // Handle automatic navigation request if requested by guide
      if (data.actionType === 'navigate' && data.actionPayload?.view) {
        onNavigate(data.actionPayload.view);
      }
    } catch {
      const fallbackMsg: ChatMessage = {
        id: 'err_' + Date.now(),
        sender: 'guide',
        text: "I couldn't reach the helper just now. Try again",
        suggestions: ['Check AI visibility', 'Create content'],
      };
      setMessages((prev) => [...prev, fallbackMsg]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-20 right-4 sm:bottom-6 sm:right-6 z-50">
      {!isOpen ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="w-14 h-14 rounded-full bg-teal-700 hover:bg-teal-800 text-white shadow-xl flex items-center justify-center transition-transform hover:scale-105"
          aria-label="Open Rectify Guide"
        >
          <Bot className="w-7 h-7" />
        </button>
      ) : (
        <div className="card-rounded w-[360px] sm:w-[400px] h-[520px] bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 shadow-2xl flex flex-col overflow-hidden">
          {/* Chat header */}
          <div className="h-14 px-4 bg-teal-700 text-white flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center">
                <Bot className="w-5 h-5 text-white" />
              </div>
              <div>
                <h3 className="font-display font-bold text-sm leading-tight">Rectify Guide</h3>
                <span className="text-[10px] text-teal-100 block">Here to help you step by step</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1.5 text-teal-100 hover:text-white rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Chat messages */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-stone-50 dark:bg-stone-950/50">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] p-3.5 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                    m.sender === 'user'
                      ? 'bg-teal-700 text-white rounded-br-none'
                      : 'bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 shadow-xs border border-stone-200 dark:border-stone-700 rounded-bl-none'
                  }`}
                >
                  {m.text}
                </div>

                {/* Form autofill card preview if applicable */}
                {m.actionType === 'fill_form' && m.actionPayload && (
                  <div className="mt-2 p-3 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 space-y-2 text-xs">
                    <p className="font-semibold text-teal-900 dark:text-teal-200">Here is what I entered:</p>
                    <div className="space-y-1 font-mono text-[11px] text-stone-700 dark:text-stone-300 bg-white dark:bg-stone-900 p-2 rounded-lg">
                      {Object.entries(m.actionPayload).map(([k, v]) => (
                        <div key={k} className="truncate">
                          <strong>{k}:</strong> {String(v)}
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => onAutofillForm(m.actionPayload)}
                      className="w-full py-2 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-lg text-center transition-colors flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Looks good (Fill form)</span>
                    </button>
                  </div>
                )}

                {/* Suggestion Chips */}
                {m.suggestions && m.suggestions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {m.suggestions.map((sug, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSendMessage(sug)}
                        className="px-3 py-1.5 text-xs font-medium rounded-full bg-stone-200 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-teal-700 hover:text-white transition-colors"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-xs text-stone-500 italic p-2">
                <Sparkles className="w-3.5 h-3.5 animate-pulse text-teal-600" />
                <span>Guide is thinking...</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Chat input footer */}
          <div className="p-3 bg-white dark:bg-stone-900 border-t border-stone-200 dark:border-stone-800 flex items-center gap-2">
            <button
              type="button"
              onClick={toggleListening}
              className={`p-2.5 rounded-xl border transition-colors ${
                isListening
                  ? 'bg-red-500 text-white border-red-500 animate-pulse'
                  : 'border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800'
              }`}
              title="Speak to type"
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
              placeholder="Ask anything or click a suggestion..."
              className="flex-1 px-3 py-2.5 text-xs sm:text-sm rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-teal-700"
            />

            <button
              type="button"
              disabled={loading || !input.trim()}
              onClick={() => handleSendMessage()}
              className="p-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-stone-300 text-white transition-colors"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
