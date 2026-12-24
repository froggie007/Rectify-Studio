import { isSafeHttpUrl } from '../../shared/specs.ts';
import type { LocalPageMeta } from '../../shared/specs.ts';
import type { LocalTownEntry } from './storage.ts';

export const MAX_LOCAL_TOWNS = 10;
export const TOWNS_PER_SEARCH_RUN = 5;
export const SIMILARITY_THRESHOLD = 0.6;

export const LOCAL_PAGES_PUBLISHING_TIP =
  'Publish a few pages at a time, add a real photo and your phone number to each page, link them from your main site, and add each town to your Google Business Profile.';

export const LOCAL_PAGES_TRACKING_TIP =
  'Add your site to Google Search Console, watch the queries and pages for each town, and keep the Google Business Profile for each town up to date.';

export interface QaPair {
  question: string;
  answer: string;
}

export interface VoiceReadyCheckResult {
  question: string;
  openingWords: number;
  startsDirectly: boolean;
  shortEnough: boolean;
  namesTown: boolean | null;
  tips: string[];
}

const INDIRECT_OPENERS = [
  /^it depends\b/i,
  /^well[,.\s]/i,
  /^there are (many|several|lots of|a few)\b/i,
  /^in general[,.\s]/i,
  /^before (we |i )?(answer|can answer)/i,
  /^that's a great question\b/i,
  /^this is a common question\b/i,
  /^when it comes to\b/i,
];

function stripMarkdownPlain(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/^[-*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getFirstTwoSentences(text: string): string {
  const clean = stripMarkdownPlain(text);
  if (!clean) return '';
  const parts = clean.match(/[^.!?]+[.!?]*/g) ?? [clean];
  return parts.slice(0, 2).join(' ').trim();
}

export function extractQaPairs(content: string, fallbackQuestion = ''): QaPair[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const pairs: QaPair[] = [];
  let currentQuestion = '';
  let answerLines: string[] = [];

  const flush = () => {
    const q = currentQuestion.trim();
    const a = answerLines.join('\n').trim();
    if (q && a) {
      pairs.push({ question: q, answer: a });
    }
    currentQuestion = '';
    answerLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('### ')) {
      flush();
      const heading = line.slice(4).trim();
      if (heading.includes('?') || /^(who|what|when|where|why|how|do|does|can|will|is|are)\b/i.test(heading)) {
        currentQuestion = heading;
      }
      continue;
    }
    if (line.startsWith('## ') || line.startsWith('# ')) {
      flush();
      continue;
    }
    if (currentQuestion) {
      answerLines.push(rawLine);
    }
  }
  flush();

  if (pairs.length === 0 && fallbackQuestion.trim() && content.trim()) {
    pairs.push({
      question: fallbackQuestion.trim(),
      answer: content.trim(),
    });
  }

  return pairs;
}

export function checkVoiceReadiness(
  content: string,
  options?: { town?: string; fallbackQuestion?: string }
): VoiceReadyCheckResult[] {
  const pairs = extractQaPairs(content, options?.fallbackQuestion);
  const townLower = options?.town?.trim().toLowerCase() || '';

  return pairs.map(({ question, answer }) => {
    const opening = getFirstTwoSentences(answer);
    const openingWords = opening ? opening.split(/\s+/).filter(Boolean).length : 0;
    const startsDirectly =
      opening.length > 0 && !INDIRECT_OPENERS.some((pattern) => pattern.test(opening));
    const shortEnough = openingWords > 0 && openingWords <= 40;
    const namesTown = townLower
      ? question.toLowerCase().includes(townLower) || opening.toLowerCase().includes(townLower)
      : null;

    const tips: string[] = [];
    if (!startsDirectly) {
      tips.push('Try opening with the plain answer first (avoid starting with "It depends" or long lead-ins).');
    }
    if (!shortEnough) {
      tips.push(
        openingWords === 0
          ? 'Add a short spoken answer in one or two plain sentences.'
          : `The opening is ${openingWords} words. Try tightening the first 1–2 sentences to about 40 words or less.`
      );
    }
    if (namesTown === false && options?.town) {
      tips.push(`Include "${options.town}" in the question or the opening sentence so local listeners know it applies to them.`);
    }

    return {
      question,
      openingWords,
      startsDirectly,
      shortEnough,
      namesTown,
      tips,
    };
  });
}

export function buildFaqPageJsonLd(
  qaPairs: QaPair[],
  targetDomain?: string | null
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: qaPairs.map((pair) => ({
      '@type': 'Question',
      name: pair.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: stripMarkdownPlain(pair.answer),
      },
    })),
    ...(targetDomain?.trim()
      ? {
          publisher: {
            '@type': 'Organization',
            name: targetDomain.trim(),
          },
        }
      : {}),
  };
}

export function townKey(town: string, province: string): string {
  return `${town.trim().toLowerCase()}|${province.trim().toLowerCase()}`;
}

export function parseTownLines(
  rawText: string,
  existing: LocalTownEntry[] = []
): {
  towns: LocalTownEntry[];
  missingProvinceLines: string[];
  tooMany: boolean;
  totalNonEmpty: number;
} {
  const existingMap = new Map<string, LocalTownEntry>();
  for (const item of existing) {
    existingMap.set(townKey(item.town, item.province), item);
    if (!existingMap.has(item.town.trim().toLowerCase())) {
      existingMap.set(item.town.trim().toLowerCase(), item);
    }
  }

  const rawLines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const tooMany = rawLines.length > MAX_LOCAL_TOWNS;
  const limitedLines = rawLines.slice(0, MAX_LOCAL_TOWNS);
  const seen = new Set<string>();
  const towns: LocalTownEntry[] = [];
  const missingProvinceLines: string[] = [];

  for (const line of limitedLines) {
    const commaIdx = line.indexOf(',');
    let town = line;
    let province = '';
    if (commaIdx !== -1) {
      town = line.slice(0, commaIdx).trim();
      province = line.slice(commaIdx + 1).trim();
    }
    if (!town) continue;
    if (!province) {
      missingProvinceLines.push(town);
    }
    const key = townKey(town, province);
    if (seen.has(key)) continue;
    seen.add(key);

    const prev = existingMap.get(key) ?? existingMap.get(town.toLowerCase());
    towns.push({
      town,
      province,
      areasServed: prev?.areasServed ?? '',
      travelTime: prev?.travelTime ?? '',
      jobExample: prev?.jobExample ?? '',
      reviewQuote: prev?.reviewQuote ?? '',
      reviewSource: prev?.reviewSource ?? '',
    });
  }

  return { towns, missingProvinceLines, tooMany, totalNonEmpty: rawLines.length };
}

export function formatTownLines(towns: LocalTownEntry[]): string {
  return towns
    .map((t) => (t.province.trim() ? `${t.town.trim()}, ${t.province.trim()}` : t.town.trim()))
    .join('\n');
}

export function chunkTowns<T>(items: T[], chunkSize = TOWNS_PER_SEARCH_RUN): T[][] {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    groups.push(items.slice(i, i + chunkSize));
  }
  return groups;
}

export function countRequiredSearchRuns(townCount: number): number {
  if (townCount <= 0) return 0;
  return Math.ceil(townCount / TOWNS_PER_SEARCH_RUN);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripIdentityTerms(text: string, terms: string[]): string {
  let cleaned = text.toLowerCase();
  const uniqueTerms = Array.from(
    new Set(
      terms
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2)
    )
  ).sort((a, b) => b.length - a.length);

  for (const term of uniqueTerms) {
    const pattern = new RegExp(`\\b${escapeRegex(term)}\\b`, 'gi');
    cleaned = cleaned.replace(pattern, ' ');
  }
  return cleaned
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toWordCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of text.split(' ')) {
    if (word.length < 3) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

export function computeDraftSimilarity(
  textA: string,
  textB: string,
  stripTerms: string[]
): number {
  const cleanA = stripIdentityTerms(textA, stripTerms);
  const cleanB = stripIdentityTerms(textB, stripTerms);
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 1;

  const countsA = toWordCounts(cleanA);
  const countsB = toWordCounts(cleanB);
  let totalA = 0;
  let totalB = 0;
  let overlap = 0;

  for (const [w, c] of countsA.entries()) {
    totalA += c;
    const other = countsB.get(w) ?? 0;
    if (other > 0) overlap += Math.min(c, other);
  }
  for (const c of countsB.values()) {
    totalB += c;
  }

  if (totalA === 0 || totalB === 0) return 0;
  return (2 * overlap) / (totalA + totalB);
}

export interface SimilarityMatch {
  otherId: string;
  otherTown: string;
  score: number;
}

export function findTooSimilarDrafts(
  drafts: Array<{ id: string; town: string; province: string; content: string }>,
  businessName: string
): Record<string, SimilarityMatch[]> {
  const stripTerms = [
    businessName,
    ...drafts.flatMap((d) => [d.town, d.province]),
  ].filter(Boolean);

  const matches: Record<string, SimilarityMatch[]> = {};
  for (const d of drafts) {
    matches[d.id] = [];
  }

  for (let i = 0; i < drafts.length; i++) {
    for (let j = i + 1; j < drafts.length; j++) {
      const a = drafts[i];
      const b = drafts[j];
      const score = computeDraftSimilarity(a.content, b.content, stripTerms);
      if (score > SIMILARITY_THRESHOLD) {
        matches[a.id].push({ otherId: b.id, otherTown: b.town, score });
        matches[b.id].push({ otherId: a.id, otherTown: a.town, score });
      }
    }
  }

  return matches;
}

function normalizeWebsiteUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (isSafeHttpUrl(trimmed)) return trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    const candidate = `https://${trimmed}`;
    if (isSafeHttpUrl(candidate)) return candidate;
  }
  return null;
}

export function buildLocalBusinessJsonLd(meta: LocalPageMeta): Record<string, unknown> {
  const areaName = meta.province.trim()
    ? `${meta.town.trim()}, ${meta.province.trim()}`
    : meta.town.trim();

  const areaServed: Record<string, unknown> = {
    '@type': 'City',
    name: areaName,
  };
  if (meta.province.trim() || meta.country.trim()) {
    areaServed.containedInPlace = {
      '@type': 'AdministrativeArea',
      name: [meta.province.trim(), meta.country.trim()].filter(Boolean).join(', '),
    };
  }

  const schema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: meta.businessName.trim() || 'Local Business',
    areaServed,
  };

  const safeUrl = normalizeWebsiteUrl(meta.website);
  if (safeUrl) {
    schema.url = safeUrl;
  }
  if (meta.service.trim()) {
    schema.knowsAbout = meta.service.trim();
  }

  // Only include review markup when the owner supplied BOTH a real quote and a source.
  const quote = meta.reviewQuote?.trim() ?? '';
  const source = meta.reviewSource?.trim() ?? '';
  if (quote && source) {
    schema.review = {
      '@type': 'Review',
      reviewBody: quote,
      author: {
        '@type': 'Person',
        name: source,
      },
    };
  }

  return schema;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsonLdForScript(jsonString: string): string {
  return jsonString.replace(/</g, '\\u003c');
}

function formatInlineText(text: string): string {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function markdownToSafeHtmlBody(markdown: string, fallbackTitle: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inList = false;
  let sawH1 = false;

  const closeList = () => {
    if (inList) {
      htmlParts.push('</ul>');
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }
    if (line.startsWith('# ')) {
      closeList();
      const heading = line.slice(2).trim();
      if (!sawH1) {
        htmlParts.push(`  <h1>${formatInlineText(heading)}</h1>`);
        sawH1 = true;
      } else {
        htmlParts.push(`  <h2>${formatInlineText(heading)}</h2>`);
      }
    } else if (line.startsWith('## ')) {
      closeList();
      htmlParts.push(`  <h2>${formatInlineText(line.slice(3).trim())}</h2>`);
    } else if (line.startsWith('### ')) {
      closeList();
      htmlParts.push(`  <h3>${formatInlineText(line.slice(4).trim())}</h3>`);
    } else if (/^[-*]\s+/.test(line)) {
      if (!inList) {
        htmlParts.push('  <ul>');
        inList = true;
      }
      htmlParts.push(`    <li>${formatInlineText(line.replace(/^[-*]\s+/, '').trim())}</li>`);
    } else {
      closeList();
      htmlParts.push(`  <p>${formatInlineText(line)}</p>`);
    }
  }
  closeList();

  if (!sawH1 && fallbackTitle.trim()) {
    htmlParts.unshift(`  <h1>${escapeHtml(fallbackTitle.trim())}</h1>`);
  }

  return htmlParts.join('\n');
}

export function buildWordPressHtmlSnippet(params: {
  title: string;
  content: string;
  citations: string[];
  meta: LocalPageMeta;
  includeFaqMarkup?: boolean;
}): string {
  const bodyHtml = markdownToSafeHtmlBody(params.content, params.title);
  const safeCitations = params.citations.filter((c) => isSafeHttpUrl(c));
  const sourcesHtml =
    safeCitations.length > 0
      ? [
          '  <section>',
          '    <h2>Sources</h2>',
          '    <ul>',
          ...safeCitations.map(
            (url) =>
              `      <li><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a></li>`
          ),
          '    </ul>',
          '  </section>',
        ].join('\n')
      : '';

  const localBusinessScript = `<script type="application/ld+json">\n${escapeJsonLdForScript(
    JSON.stringify(buildLocalBusinessJsonLd(params.meta), null, 2)
  )}\n</script>`;

  let faqScript = '';
  if (params.includeFaqMarkup) {
    const qaPairs = extractQaPairs(params.content, params.title);
    if (qaPairs.length > 0) {
      faqScript = `<script type="application/ld+json">\n${escapeJsonLdForScript(
        JSON.stringify(buildFaqPageJsonLd(qaPairs, params.meta.businessName), null, 2)
      )}\n</script>`;
    }
  }

  return [
    '<article>',
    bodyHtml,
    sourcesHtml,
    '</article>',
    localBusinessScript,
    faqScript,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildFullHtmlDocument(params: {
  title: string;
  content: string;
  citations: string[];
  meta: LocalPageMeta;
  includeFaqMarkup?: boolean;
}): string {
  const snippet = buildWordPressHtmlSnippet(params);
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `  <title>${escapeHtml(params.title)}</title>`,
    '  <style>body{font-family:system-ui,-apple-system,sans-serif;max-width:760px;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#1c1917}h1,h2,h3{line-height:1.25}ul{padding-left:1.25rem}a{color:#0f766e}</style>',
    '</head>',
    '<body>',
    snippet,
    '</body>',
    '</html>',
  ].join('\n');
}

export function slugifyFilename(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'local-page'
  );
}

export function downloadHtmlFile(filename: string, html: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.html') ? filename : `${filename}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildPlainPageText(params: {
  title: string;
  content: string;
  citations: string[];
}): string {
  const parts: string[] = [];
  if (params.title.trim()) parts.push(params.title.trim());
  if (params.content.trim()) parts.push(params.content.trim());
  const safeCitations = params.citations.filter((c) => isSafeHttpUrl(c));
  if (safeCitations.length > 0) {
    parts.push(`Sources:\n${safeCitations.join('\n')}`);
  }
  return parts.join('\n\n');
}

export async function shareOrCopyText(params: {
  title: string;
  text: string;
}): Promise<'shared' | 'copied'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: params.title, text: params.text });
      return 'shared';
    } catch {
      // User dismissed or browser declined share; fall back to clipboard copy
    }
  }
  await navigator.clipboard.writeText(params.text);
  return 'copied';
}
