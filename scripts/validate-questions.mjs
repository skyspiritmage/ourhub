// Validates all Tollywood Quiz questions for schema integrity, uniqueness,
// distractor quality, and balanced coverage across eras, categories, and difficulties.
// Run with: node scripts/validate-questions.mjs

import {
  CORE_CURATED_QUESTIONS,
  CURATED_QUESTIONS,
  GENERATED_QUESTIONS,
  TOLLYWOOD_QUESTIONS,
} from '../js/data/tollywood-questions.js';
import { TOLLYWOOD_MOVIES } from '../js/data/tollywood-movies.js';

const VALID_ERAS = new Set(['90s', '2000s', '2010s+']);
const VALID_CATEGORIES = new Set(['movies', 'dialogues', 'music', 'trivia']);
const VALID_DIFFICULTIES = new Set(['casual', 'fan', 'mass']);

const errors = [];
const seenIds = new Set();
const seenPrompts = new Set();

for (const m of TOLLYWOOD_MOVIES) {
  if (!m.year || m.year < 1995) {
    errors.push(`[movie:${m.id}] Release year ${m.year} is before 1995`);
  }
}

for (const q of TOLLYWOOD_QUESTIONS) {
  if (/\b199[0-4]\b/.test(q.prompt || '')) {
    errors.push(`[${q.id}] Prompt references pre-1995 year: "${q.prompt}"`);
  }
  if (!q.id || typeof q.id !== 'string') {
    errors.push(`Missing/invalid id on question: ${JSON.stringify(q)}`);
    continue;
  }
  if (seenIds.has(q.id)) {
    errors.push(`Duplicate question id: ${q.id}`);
  }
  seenIds.add(q.id);

  if (!VALID_ERAS.has(q.era)) {
    errors.push(`[${q.id}] Invalid era: ${q.era}`);
  }
  if (!VALID_CATEGORIES.has(q.category)) {
    errors.push(`[${q.id}] Invalid category: ${q.category}`);
  }
  if (!VALID_DIFFICULTIES.has(q.difficulty)) {
    errors.push(`[${q.id}] Invalid difficulty: ${q.difficulty}`);
  }
  if (!q.prompt || typeof q.prompt !== 'string' || q.prompt.trim().length < 15) {
    errors.push(`[${q.id}] Missing or too-short prompt`);
  } else {
    const normPrompt = q.prompt.trim().toLowerCase();
    if (seenPrompts.has(normPrompt)) {
      errors.push(`[${q.id}] Duplicate prompt: "${q.prompt}"`);
    }
    seenPrompts.add(normPrompt);
  }

  if (!Array.isArray(q.options) || q.options.length !== 4) {
    errors.push(`[${q.id}] Must have exactly 4 options`);
  } else {
    const normOpts = q.options.map((o) => String(o || '').trim().toLowerCase());
    if (normOpts.some((o) => !o)) {
      errors.push(`[${q.id}] Contains empty option`);
    }
    if (new Set(normOpts).size !== 4) {
      errors.push(`[${q.id}] Duplicate options: ${JSON.stringify(q.options)}`);
    }
  }

  if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) {
    errors.push(`[${q.id}] Invalid answer index: ${q.answer}`);
  }

  if (!q.fact || typeof q.fact !== 'string' || q.fact.trim().length < 10) {
    errors.push(`[${q.id}] Missing or too-short fact`);
  }
}

const byEra = {};
const byCategory = {};
const byDifficulty = {};

for (const q of TOLLYWOOD_QUESTIONS) {
  byEra[q.era] = (byEra[q.era] || 0) + 1;
  byCategory[q.category] = (byCategory[q.category] || 0) + 1;
  byDifficulty[q.difficulty] = (byDifficulty[q.difficulty] || 0) + 1;
}

console.log('=== Tollywood Quiz Question Bank Report ===');
console.log(`Movies in catalog:      ${TOLLYWOOD_MOVIES.length}`);
console.log(`Core curated questions: ${CORE_CURATED_QUESTIONS.length}`);
console.log(`Total curated:          ${CURATED_QUESTIONS.length}`);
console.log(`Generated from catalog: ${GENERATED_QUESTIONS.length}`);
console.log(`TOTAL QUESTIONS:        ${TOLLYWOOD_QUESTIONS.length}`);
console.log('By Era:       ', byEra);
console.log('By Category:  ', byCategory);
console.log('By Difficulty:', byDifficulty);

if (errors.length > 0) {
  console.error(`\n❌ Validation failed with ${errors.length} error(s):`);
  for (const err of errors.slice(0, 30)) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('\n✅ All questions passed validation with 0 errors!');
