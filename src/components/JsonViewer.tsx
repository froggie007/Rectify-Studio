import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { isSafeHttpUrl } from '../../shared/specs.ts';

export function CopyButton({
  text,
  label = 'Copy',
  className = '',
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Fallback textarea copy
      const el = document.createElement('textarea');
      el.value = text;
      el.setAttribute('readonly', 'true');
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${className}`}
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function CodeBlock({
  code,
  maxHeight = 'max-h-96',
  title,
}: {
  code: string;
  maxHeight?: string;
  title?: string;
}) {
  return (
    <div className="border border-slate-200 rounded-md bg-slate-50 overflow-hidden">
      {title !== undefined && (
        <div className="flex items-center justify-between gap-4 px-3.5 py-2 border-b border-slate-200 bg-white">
          <span className="text-xs font-medium text-slate-600 truncate">{title}</span>
          <CopyButton text={code} />
        </div>
      )}
      <div className="relative">
        {title === undefined && (
          <div className="absolute top-2.5 right-3 z-10">
            <CopyButton text={code} className="bg-slate-50/90 px-1.5 py-0.5 rounded" />
          </div>
        )}
        <pre
          className={`p-3.5 text-xs font-mono leading-relaxed text-slate-800 overflow-auto whitespace-pre-wrap break-words ${maxHeight}`}
        >
          {code}
        </pre>
      </div>
    </div>
  );
}

export function JsonViewer({
  data,
  maxHeight = 'max-h-96',
  title,
}: {
  data: unknown;
  maxHeight?: string;
  title?: string;
}) {
  const formatted = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return <CodeBlock code={formatted} maxHeight={maxHeight} title={title} />;
}

export function SafeLink({
  url,
  label,
  className = '',
}: {
  url: string;
  label?: string;
  className?: string;
}) {
  if (!isSafeHttpUrl(url)) {
    return (
      <span className="font-mono text-xs text-red-700 break-all" title="Blocked non-HTTP URL">
        {url} (unsafe URL blocked)
      </span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 hover:underline break-all ${className}`}
    >
      <span>{label || url}</span>
      <ExternalLink className="w-3 h-3 shrink-0" />
    </a>
  );
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function statusTone(status: string): string {
  switch (status) {
    case 'ok':
    case 'complete':
    case 'approved':
    case 'high':
    case 'pass':
    case 'valid':
      return 'text-emerald-700';
    case 'partial':
    case 'clarify':
    case 'needs_input':
    case 'needs_clarification':
    case 'needs_approval':
    case 'pending':
    case 'medium':
    case 'awaiting_dispatch':
    case 'dispatch_search_process':
    case 'dispatch_content_rectify':
      return 'text-amber-700';
    case 'blocked':
    case 'rejected':
    case 'error':
    case 'fail':
    case 'invalid':
    case 'low':
      return 'text-red-700';
    default:
      return 'text-slate-600';
  }
}
