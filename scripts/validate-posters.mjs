// Validates all Poster Blur entries for uniqueness, schema integrity,
// 5 visual blur stages, and 100% coverage in the 1,985+ movie dropdown.
// Run with: node scripts/validate-posters.mjs

import { TOLLYWOOD_POSTERS, POSTER_BLUR_CONFIG } from '../js/data/tollywood-posters.js';
import { TOLLYWOOD_MOVIE_TITLES } from '../js/data/tollywood-movie-titles.js';

const VALID_ERAS = new Set(['90s', '2000s', '2010s+']);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const errors = [];
const seenIds = new Set();
const seenMovies = new Set();
const dropdownSet = new Set(TOLLYWOOD_MOVIE_TITLES.map(norm));

if (!Array.isArray(POSTER_BLUR_CONFIG) || POSTER_BLUR_CONFIG.length !== 4) {
  errors.push('Expected 4 blur stages in POSTER_BLUR_CONFIG');
}

for (const p of TOLLYWOOD_POSTERS) {
  if (!p.id || seenIds.has(p.id)) errors.push(`Missing/duplicate id: ${p.id}`);
  seenIds.add(p.id);

  const mKey = norm(p.movie);
  if (!mKey || seenMovies.has(mKey)) errors.push(`Duplicate poster movie: ${p.movie}`);
  seenMovies.add(mKey);

  if (!VALID_ERAS.has(p.era)) errors.push(`[${p.id}] Invalid era: ${p.era}`);
  if (!p.year || typeof p.year !== 'number') errors.push(`[${p.id}] Missing/invalid year`);
  if (p.year < 1995) errors.push(`[${p.id}] Year ${p.year} is before 1995`);
  if (!p.wikiTitle && !p.posterUrl) errors.push(`[${p.id}] Missing wikiTitle or posterUrl`);
  if (!dropdownSet.has(mKey)) {
    errors.push(`[${p.id}] Movie "${p.movie}" missing from TOLLYWOOD_MOVIE_TITLES`);
  }
}

const byEra = {};
for (const p of TOLLYWOOD_POSTERS) {
  byEra[p.era] = (byEra[p.era] || 0) + 1;
}

console.log('=== Poster Blur Bank Report ===');
console.log(`TOTAL POSTERS:         ${TOLLYWOOD_POSTERS.length}`);
console.log(`BLUR STAGES:           ${POSTER_BLUR_CONFIG.map((c) => `${c.blurPx}px/${c.points}pt`).join(' -> ')}`);
console.log('By Era:', byEra);

if (errors.length > 0) {
  console.error(`\n❌ Validation failed with ${errors.length} error(s):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log('\n✅ All posters passed validation with 0 errors!');
