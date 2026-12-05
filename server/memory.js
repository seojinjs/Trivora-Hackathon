import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changeState, readState } from './state-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const storePath = () => process.env.ECHO_STORAGE_PATH || path.join(root, 'storage', 'memory.json');
const empty = () => ({ sources: [], decisions: [], discoveries: [] });

export async function readMemory() {
  const data = await readState('memory', empty, storePath());
  return {
    sources: Array.isArray(data.sources) ? data.sources : [],
    decisions: Array.isArray(data.decisions) ? data.decisions : [],
    discoveries: Array.isArray(data.discoveries) ? data.discoveries : []
  };
}

export async function mutateMemory(change) {
  return changeState('memory', empty, storePath(), data => {
    if (!Array.isArray(data.sources)) data.sources = [];
    if (!Array.isArray(data.decisions)) data.decisions = [];
    if (!Array.isArray(data.discoveries)) data.discoveries = [];
    return change(data);
  });
}

export function splitText(text, maxLength = 1100, overlap = 150) {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!cleaned) return [];
  const chunks = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(start + maxLength, cleaned.length);
    if (end < cleaned.length) {
      const boundary = Math.max(cleaned.lastIndexOf('\n', end), cleaned.lastIndexOf('. ', end));
      if (boundary > start + maxLength * 0.55) end = boundary + 1;
    }
    chunks.push(cleaned.slice(start, end).trim());
    if (end === cleaned.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

const stopWords = new Set('the and for with from this that have were about into which their there after before when what where why how your ours they them then than also could would should been being does did are was can has had not but its new old use used using'.split(' '));
function terms(text) { return [...new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(word => !stopWords.has(word)))]; }

export function retrieve(question, sources, options = {}) {
  const query = terms(question);
  if (!query.length) return [];
  const corpus = sources.flatMap(source => (source.chunks || splitText(source.text)).map((text, index) => ({ source, text, index })));
  const documentFrequency = new Map();
  for (const item of corpus) for (const term of terms(item.text)) documentFrequency.set(term, (documentFrequency.get(term) || 0) + 1);
  const ranked = corpus.map(item => {
    const text = item.text.toLowerCase();
    const title = item.source.title.toLowerCase();
    let score = 0;
    for (const term of query) {
      if (!text.includes(term) && !title.includes(term)) continue;
      const idf = Math.log(1 + (corpus.length + 1) / (1 + (documentFrequency.get(term) || 0)));
      score += idf * (text.includes(term) ? 1 : 0) + idf * (title.includes(term) ? 0.7 : 0);
    }
    return { ...item, score };
  }).filter(item => item.score > 0 && (!options.excludeSourceId || item.source.id !== options.excludeSourceId));
  ranked.sort((a, b) => b.score - a.score);
  const perSource = new Map();
  return ranked.filter(item => {
    const count = perSource.get(item.source.id) || 0;
    if (count >= 2) return false;
    perSource.set(item.source.id, count + 1);
    return true;
  }).slice(0, options.limit || 7);
}
