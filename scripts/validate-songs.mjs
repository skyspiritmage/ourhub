// Validates all Guess the Song entries for uniqueness, schema integrity,
// and ensures lyric hooks don't accidentally spoil the movie title.
// Run with: node scripts/validate-songs.mjs

import { TOLLYWOOD_SONGS } from '../js/data/tollywood-songs.js';

const VALID_ERAS = new Set(['90s', '2000s', '2010s+']);
const errors = [];
const seenIds = new Set();
const seenSongs = new Set();

for (const s of TOLLYWOOD_SONGS) {
  if (!s.id || seenIds.has(s.id)) errors.push(`Missing/duplicate id: ${s.id}`);
  seenIds.add(s.id);

  const key = `${s.songTitle}::${s.movie}`.toLowerCase();
  if (seenSongs.has(key)) errors.push(`Duplicate song entry: ${key}`);
  seenSongs.add(key);

  if (!VALID_ERAS.has(s.era)) errors.push(`[${s.id}] Invalid era: ${s.era}`);
  if (!s.songTitle || !s.movie || !s.composer || !s.lead || !s.year) {
    errors.push(`[${s.id}] Missing required metadata`);
  }
  if (!s.lyricHook || s.lyricHook.trim().length < 12) {
    errors.push(`[${s.id}] Missing or too-short lyricHook`);
  } else if (s.lyricHook.toLowerCase().includes(s.movie.toLowerCase())) {
    errors.push(`[${s.id}] lyricHook contains movie title "${s.movie}"`);
  }
  if (!s.itunesQuery) {
    errors.push(`[${s.id}] Missing itunesQuery`);
  }
}

const byEra = {};
for (const s of TOLLYWOOD_SONGS) {
  byEra[s.era] = (byEra[s.era] || 0) + 1;
}

console.log('=== Guess the Song Bank Report ===');
console.log(`TOTAL SONGS: ${TOLLYWOOD_SONGS.length}`);
console.log('By Era:', byEra);

if (errors.length > 0) {
  console.error(`\n❌ Validation failed with ${errors.length} error(s):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log('\n✅ All songs passed validation with 0 errors!');
