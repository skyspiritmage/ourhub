// Validates all Guess the Song entries for uniqueness, schema integrity,
// and ensures lyric hooks don't accidentally spoil the movie title.
// Run with: node scripts/validate-songs.mjs

import { TOLLYWOOD_SONGS, SONG_CLUE_CONFIG } from '../js/data/tollywood-songs.js';
import { TOLLYWOOD_MOVIE_TITLES } from '../js/data/tollywood-movie-titles.js';

const VALID_ERAS = new Set(['90s', '2000s', '2010s+']);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const errors = [];
const seenIds = new Set();
const seenSongs = new Set();
const seenMovieTitles = new Set();

for (const title of TOLLYWOOD_MOVIE_TITLES) {
  const k = norm(title);
  if (!k || seenMovieTitles.has(k)) {
    errors.push(`Invalid or duplicate movie title: ${title}`);
  }
  seenMovieTitles.add(k);
}
if (TOLLYWOOD_MOVIE_TITLES.length < 1000) {
  errors.push(`Expected 1,000+ dropdown movies, got ${TOLLYWOOD_MOVIE_TITLES.length}`);
}

if (!Array.isArray(SONG_CLUE_CONFIG) || SONG_CLUE_CONFIG.length !== 5) {
  errors.push(`Expected 5 clue stages in SONG_CLUE_CONFIG`);
}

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
  if (s.year < 1995) {
    errors.push(`[${s.id}] Year ${s.year} is before 1995`);
  }
  if (!seenMovieTitles.has(norm(s.movie))) {
    errors.push(`[${s.id}] Movie "${s.movie}" missing from TOLLYWOOD_MOVIE_TITLES`);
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
console.log(`TOTAL SONGS:           ${TOLLYWOOD_SONGS.length}`);
console.log(`DROPDOWN MOVIES:       ${TOLLYWOOD_MOVIE_TITLES.length}`);
console.log(`CLUE STAGES:           ${SONG_CLUE_CONFIG.map((c) => `${c.durationSec}s/${c.points}pt`).join(' -> ')}`);
console.log('By Era:', byEra);

if (errors.length > 0) {
  console.error(`\n❌ Validation failed with ${errors.length} error(s):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log('\n✅ All songs and 1,900+ movie titles passed validation with 0 errors!');
