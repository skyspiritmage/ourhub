// Marquee Arcade — Internal Developer Data Studio
// Audit quiz questions, songs, and 1,985+ movie titles; verify live audio clips;
// manually enter new questions/songs/movies with local playtesting; export clean JS files.

import {
  CORE_CURATED_QUESTIONS,
  GENERATED_QUESTIONS,
  ERA_LABELS,
  CATEGORY_LABELS,
} from './data/tollywood-questions.js';
import { EXTRA_CURATED_QUESTIONS } from './data/tollywood-curated-extra.js';
import { TOLLYWOOD_SONGS, SONG_CLUE_CONFIG } from './data/tollywood-songs.js';
import { TOLLYWOOD_POSTERS, POSTER_BLUR_CONFIG } from './data/tollywood-posters.js';
import { TOLLYWOOD_MOVIES } from './data/tollywood-movies.js';
import { TOLLYWOOD_MOVIE_TITLES } from './data/tollywood-movie-titles.js';
import { resolvePreviewUrl, clearPreviewCache } from './audio-resolver.js';
import { resolvePosterUrl, clearPosterCache } from './poster-resolver.js';
import { loadDevDrafts, saveDevDrafts } from './dev-drafts.js';

const REPO_EDIT_BASE = 'https://github.com/skyspiritmage/ourhub/edit/main/';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function norm(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const rootEl = document.getElementById('dev-root');

let drafts = loadDevDrafts();
let activeTab = 'audit'; // audit | browse | add | export
let browseSub = 'questions'; // questions | songs | posters | movies
let addSub = 'question'; // question | song | poster | movie

// Browse filters
const browseFilter = {
  query: '',
  era: 'all',
  category: 'all',
  difficulty: 'all',
  limit: 50,
};

// Audio & poster verifier state
const audioResults = new Map();
const posterResults = new Map();
let audioFilter = 'all';
let audioSearch = '';
let batchRunning = false;
let batchAbort = false;
let previewAudio = null;
let playingSongId = null;

// Form feedback messages
let formBanner = null;
let formAudioTest = null;
let formPosterTest = null;

function stopPreviewAudio() {
  if (previewAudio) {
    try {
      previewAudio.pause();
      previewAudio.currentTime = 0;
    } catch {
      // Ignore
    }
  }
  playingSongId = null;
}

function playPreviewClip(url, id, maxSec = 10) {
  if (!url) return;
  if (!previewAudio) {
    previewAudio = new Audio();
    previewAudio.addEventListener('ended', () => {
      playingSongId = null;
      render();
    });
  }
  if (playingSongId === id && !previewAudio.paused) {
    stopPreviewAudio();
    render();
    return;
  }
  stopPreviewAudio();
  playingSongId = id;
  previewAudio.src = url;
  previewAudio.ontimeupdate = () => {
    if (previewAudio.currentTime >= maxSec) {
      stopPreviewAudio();
      render();
    }
  };
  previewAudio.play().catch(() => {
    playingSongId = null;
    render();
  });
  render();
}

function getAllQuestions() {
  return [
    ...CORE_CURATED_QUESTIONS.map((q) => ({ ...q, _source: 'core' })),
    ...EXTRA_CURATED_QUESTIONS.map((q) => ({ ...q, _source: 'curated' })),
    ...GENERATED_QUESTIONS.map((q) => ({ ...q, _source: 'generated' })),
    ...drafts.questions.map((q) => ({ ...q, _source: 'draft' })),
  ];
}

function getAllSongs() {
  return [
    ...TOLLYWOOD_SONGS.map((s) => ({ ...s, _source: 'repo' })),
    ...drafts.songs.map((s) => ({ ...s, _source: 'draft' })),
  ];
}

function getAllPosters() {
  return [
    ...TOLLYWOOD_POSTERS.map((p) => ({ ...p, _source: 'repo' })),
    ...(drafts.posters || []).map((p) => ({ ...p, _source: 'draft' })),
  ];
}

function getAllMovieTitles() {
  const map = new Map();
  for (const s of getAllSongs()) {
    const k = norm(s.movie);
    if (k && !map.has(k)) map.set(k, s.movie.trim());
  }
  for (const p of getAllPosters()) {
    const k = norm(p.movie);
    if (k && !map.has(k)) map.set(k, p.movie.trim());
  }
  for (const m of TOLLYWOOD_MOVIES) {
    const k = norm(m.title);
    if (k && !map.has(k)) map.set(k, m.title.trim());
  }
  for (const dm of drafts.movies) {
    const t = typeof dm === 'string' ? dm : dm && dm.title;
    const k = norm(t);
    if (k && !map.has(k)) map.set(k, t.trim());
  }
  for (const t of TOLLYWOOD_MOVIE_TITLES) {
    const k = norm(t);
    if (k && !map.has(k)) map.set(k, t.trim());
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function runIntegrityAudit() {
  const questions = getAllQuestions();
  const songs = getAllSongs();
  const posters = getAllPosters();
  const movies = getAllMovieTitles();
  const movieNormSet = new Set(movies.map(norm));

  // 1. Audit Questions
  const qIssues = [];
  const seenQIds = new Set();
  const seenPrompts = new Set();
  for (const q of questions) {
    if (!q.id) qIssues.push('Question missing id');
    else if (seenQIds.has(q.id)) qIssues.push(`Duplicate question ID: ${q.id}`);
    seenQIds.add(q.id);

    const pKey = norm(q.prompt);
    if (!pKey) qIssues.push(`${q.id}: empty prompt`);
    else if (seenPrompts.has(pKey)) qIssues.push(`Duplicate prompt: "${q.prompt.slice(0, 60)}..."`);
    seenPrompts.add(pKey);

    if (!Array.isArray(q.options) || q.options.length !== 4) {
      qIssues.push(`${q.id}: must have exactly 4 options`);
    } else {
      const optSet = new Set(q.options.map((o) => norm(o)));
      if (optSet.size !== 4) qIssues.push(`${q.id}: duplicate or blank options`);
    }
    if (typeof q.answer !== 'number' || q.answer < 0 || q.answer > 3) {
      qIssues.push(`${q.id}: invalid answer index (${q.answer})`);
    }
    if (!q.fact || !q.fact.trim()) qIssues.push(`${q.id}: missing fact/explanation`);
  }

  // 2. Audit Songs
  const sIssues = [];
  const seenSIds = new Set();
  for (const s of songs) {
    if (!s.id) sIssues.push('Song missing id');
    else if (seenSIds.has(s.id)) sIssues.push(`Duplicate song ID: ${s.id}`);
    seenSIds.add(s.id);

    for (const f of ['songTitle', 'movie', 'era', 'composer', 'lead', 'lyricHook']) {
      if (!s[f] || !String(s[f]).trim()) sIssues.push(`${s.id}: missing ${f}`);
    }
    const mNorm = norm(s.movie);
    if (mNorm && !movieNormSet.has(mNorm)) {
      sIssues.push(`${s.id}: movie "${s.movie}" missing from dropdown list`);
    }
    if (s.lyricHook && s.movie) {
      const escapedMovie = s.movie.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (s.movie.length >= 4 && new RegExp(`\\b${escapedMovie}\\b`, 'i').test(s.lyricHook)) {
        sIssues.push(`${s.id}: lyricHook leaks movie title "${s.movie}"`);
      }
    }
  }

  // 3. Audit Posters
  const pIssues = [];
  const seenPIds = new Set();
  for (const p of posters) {
    if (!p.id) pIssues.push('Poster missing id');
    else if (seenPIds.has(p.id)) pIssues.push(`Duplicate poster ID: ${p.id}`);
    seenPIds.add(p.id);
    if (!p.movie || !movieNormSet.has(norm(p.movie))) {
      pIssues.push(`${p.id}: movie "${p.movie}" missing from dropdown`);
    }
    if (!p.wikiTitle && !p.posterUrl) {
      pIssues.push(`${p.id}: missing wikiTitle or posterUrl`);
    }
  }

  // 4. Audit Movies
  const mIssues = [];
  const seenRawMovies = new Set();
  for (const t of TOLLYWOOD_MOVIE_TITLES) {
    const k = norm(t);
    if (seenRawMovies.has(k)) mIssues.push(`Duplicate movie in base list: ${t}`);
    seenRawMovies.add(k);
  }
  if (movies.length < 1000) {
    mIssues.push(`Expected 1,000+ movies, found ${movies.length}`);
  }

  return {
    questions: { count: questions.length, issues: qIssues },
    songs: { count: songs.length, issues: sIssues },
    posters: { count: posters.length, issues: pIssues },
    movies: { count: movies.length, issues: mIssues },
  };
}

async function testSingleSongAudio(song, bypassCache = false) {
  audioResults.set(song.id, { status: 'testing' });
  render();

  if (bypassCache) clearPreviewCache(song.id);
  const res = await resolvePreviewUrl(song, { bypassCache });

  if (res.url) {
    audioResults.set(song.id, {
      status: 'ok',
      provider: res.provider,
      trackName: res.trackName,
      collectionName: res.collectionName,
      url: res.url,
      reason: null,
    });
  } else {
    audioResults.set(song.id, {
      status: 'fail',
      provider: null,
      trackName: '',
      collectionName: '',
      url: null,
      reason: res.reason || 'No match',
    });
  }
  render();
  return res;
}

async function runBatchAudioAudit() {
  if (batchRunning) return;
  batchRunning = true;
  batchAbort = false;
  render();

  const songs = getAllSongs();
  for (let i = 0; i < songs.length; i += 1) {
    if (batchAbort) break;
    const s = songs[i];
    const existing = audioResults.get(s.id);
    if (existing && existing.status === 'ok') continue;
    await testSingleSongAudio(s, false);
    if (batchAbort) break;
    // Gentle 1.5s pacing to stay well below Apple's ~20 req/min rate limit
    await new Promise((r) => setTimeout(r, 1500));
  }

  batchRunning = false;
  batchAbort = false;
  render();
}

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyToClipboard(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => {
        btn.textContent = orig;
      }, 1400);
    }
  } catch {
    // Fallback prompt
    window.prompt('Copy code snippet:', text);
  }
}

function generateFullQuestionsFile() {
  const combined = [...EXTRA_CURATED_QUESTIONS, ...drafts.questions];
  return `// Additional hand-curated Tollywood quiz questions across 1990s, 2000s, and 2010s–Present
// Exported via Marquee Arcade Internal Data Studio (${combined.length} questions)

export const EXTRA_CURATED_QUESTIONS = ${JSON.stringify(combined, null, 2)};
`;
}

function generateFullSongsFile() {
  const combined = [...TOLLYWOOD_SONGS, ...drafts.songs];
  return `// Verified Tollywood Song Bank for "Guess the Song" (1990s – Present)
// Exported via Marquee Arcade Internal Data Studio (${combined.length} songs)

export const TOLLYWOOD_SONGS = ${JSON.stringify(combined, null, 2)};

export const SONG_CLUE_CONFIG = ${JSON.stringify(SONG_CLUE_CONFIG, null, 2)};
`;
}

function generateFullMoviesFile() {
  const combined = getAllMovieTitles();
  return `// Comprehensive Telugu Cinema Master Title List (${combined.length} unique films, 1950s–2026)
// Exported via Marquee Arcade Internal Data Studio

export const TOLLYWOOD_MOVIE_TITLES = ${JSON.stringify(combined, null, 2)};
`;
}

function generateFullPostersFile() {
  const combined = [...TOLLYWOOD_POSTERS, ...(drafts.posters || [])];
  return `// Verified Telugu Cinema Poster Bank for "Poster Blur" (1990s – Present)
// Exported via Marquee Arcade Internal Data Studio (${combined.length} posters)

export const TOLLYWOOD_POSTERS = ${JSON.stringify(combined, null, 2)};

export const POSTER_BLUR_CONFIG = ${JSON.stringify(POSTER_BLUR_CONFIG, null, 2)};
`;
}

async function testSinglePoster(entry) {
  posterResults.set(entry.id, { status: 'testing' });
  render();
  clearPosterCache(entry.id);
  const res = await resolvePosterUrl(entry, { bypassCache: true });
  if (res.url) {
    posterResults.set(entry.id, {
      status: 'ok',
      url: res.url,
      source: res.source,
      pageTitle: res.pageTitle,
    });
  } else {
    posterResults.set(entry.id, {
      status: 'fail',
      url: null,
      reason: res.reason || 'Poster not found',
    });
  }
  render();
}

function renderAuditTab(audit) {
  const songs = getAllSongs();
  const testedOk = [...audioResults.values()].filter((r) => r.status === 'ok').length;
  const testedFail = [...audioResults.values()].filter((r) => r.status === 'fail').length;

  const filteredSongs = songs.filter((s) => {
    const r = audioResults.get(s.id);
    if (audioFilter === 'untested' && r) return false;
    if (audioFilter === 'ok' && (!r || r.status !== 'ok')) return false;
    if (audioFilter === 'fail' && (!r || r.status !== 'fail')) return false;
    if (audioSearch.trim()) {
      const q = audioSearch.toLowerCase();
      return (
        s.songTitle.toLowerCase().includes(q) ||
        s.movie.toLowerCase().includes(q) ||
        s.composer.toLowerCase().includes(q) ||
        s.lead.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return `
    <div class="audit-grid">
      <div class="audit-tile ${audit.questions.issues.length === 0 ? 'pass' : 'fail'}">
        <div class="audit-status ${audit.questions.issues.length === 0 ? 'pass' : 'fail'}">
          ${audit.questions.issues.length === 0 ? '✓ Pass' : `${audit.questions.issues.length} Issues`}
        </div>
        <div class="audit-title">Tollywood Quiz Bank</div>
        <div class="audit-meta">
          ${audit.questions.count} total questions · Checks duplicate IDs, duplicate prompts, 4 unique options, valid answer index, and facts.
        </div>
        ${
          audit.questions.issues.length > 0
            ? `<ul class="audit-issues">${audit.questions.issues.slice(0, 8).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
            : ''
        }
      </div>

      <div class="audit-tile ${audit.songs.issues.length === 0 ? 'pass' : 'fail'}">
        <div class="audit-status ${audit.songs.issues.length === 0 ? 'pass' : 'fail'}">
          ${audit.songs.issues.length === 0 ? '✓ Pass' : `${audit.songs.issues.length} Issues`}
        </div>
        <div class="audit-title">Guess the Song Bank</div>
        <div class="audit-meta">
          ${audit.songs.count} tracks · Checks spoiler-free lyrics, required fields, composer/hero tags, and 100% dropdown match coverage.
        </div>
        ${
          audit.songs.issues.length > 0
            ? `<ul class="audit-issues">${audit.songs.issues.slice(0, 8).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
            : ''
        }
      </div>

      <div class="audit-tile ${audit.movies.issues.length === 0 ? 'pass' : 'fail'}">
        <div class="audit-status ${audit.movies.issues.length === 0 ? 'pass' : 'fail'}">
          ${audit.movies.issues.length === 0 ? '✓ Pass' : `${audit.movies.issues.length} Issues`}
        </div>
        <div class="audit-title">Movie Dropdown Catalog</div>
        <div class="audit-meta">
          ${audit.movies.count.toLocaleString()} unique Telugu films · Verified deduplicated and includes every song & quiz movie title.
        </div>
        ${
          audit.movies.issues.length > 0
            ? `<ul class="audit-issues">${audit.movies.issues.slice(0, 8).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
            : ''
        }
      </div>
    </div>

    <div class="dev-card">
      <div class="dev-card-head">
        <div>
          <h2>Live Song Audio Preview Verifier</h2>
          <p style="font-size:0.82rem; color:var(--text-muted); margin-top:2px;">
            Tests real iTunes / Deezer lookup & playback right in your browser (${testedOk} matched · ${testedFail} failed · ${songs.length - testedOk - testedFail} untested).
          </p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${
            batchRunning
              ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-stop-batch">Stop Batch</button>`
              : `<button type="button" class="btn btn-primary btn-sm" id="btn-run-batch">Batch Verify All (1.5s pace)</button>`
          }
          <button type="button" class="btn btn-secondary btn-sm" id="btn-stop-preview" ${playingSongId ? '' : 'disabled'}>Stop Audio</button>
        </div>
      </div>

      <div class="dev-toolbar">
        <input type="text" class="dev-input grow" id="audio-search-input" value="${esc(audioSearch)}" placeholder="Filter songs by title, movie, composer, hero…" />
        <select class="dev-select" id="audio-filter-select">
          <option value="all" ${audioFilter === 'all' ? 'selected' : ''}>All (${songs.length})</option>
          <option value="untested" ${audioFilter === 'untested' ? 'selected' : ''}>Untested</option>
          <option value="ok" ${audioFilter === 'ok' ? 'selected' : ''}>Matched (${testedOk})</option>
          <option value="fail" ${audioFilter === 'fail' ? 'selected' : ''}>Failed (${testedFail})</option>
        </select>
      </div>

      <div class="dev-table-wrap">
        <table class="dev-table">
          <thead>
            <tr>
              <th>Song & Movie</th>
              <th>Music / Hero</th>
              <th>Audio Status</th>
              <th>Matched Track (Verify Accuracy)</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filteredSongs
              .map((s) => {
                const res = audioResults.get(s.id);
                const isPlaying = playingSongId === s.id;
                return `
                <tr>
                  <td>
                    <strong>${esc(s.songTitle)}</strong>
                    ${s._source === 'draft' ? `<span class="dev-pill info" style="margin-left:6px;">draft</span>` : ''}
                    <div style="font-size:0.78rem; color:var(--text-muted);">${esc(s.movie)} (${s.year}) · ${esc(s.era)}</div>
                  </td>
                  <td>
                    <div>${esc(s.composer)}</div>
                    <div style="font-size:0.78rem; color:var(--text-muted);">${esc(s.lead)}</div>
                  </td>
                  <td>
                    ${
                      !res
                        ? `<span class="dev-pill">Untested</span>`
                        : res.status === 'testing'
                          ? `<span class="dev-pill info">Testing…</span>`
                          : res.status === 'ok'
                            ? `<span class="dev-pill ok">✓ ${esc(res.provider)}</span>`
                            : `<span class="dev-pill err">✕ Failed</span>`
                    }
                  </td>
                  <td>
                    ${
                      res && res.status === 'ok'
                        ? `<div><strong>${esc(res.trackName)}</strong></div><div style="font-size:0.76rem; color:var(--text-muted);">${esc(res.collectionName)}</div>`
                        : res && res.status === 'fail'
                          ? `<span style="font-size:0.77rem; color:#ff9aa3;">${esc(res.reason)}</span>`
                          : `<span style="font-size:0.76rem; color:var(--text-muted);">Query: ${esc(s.itunesQuery || `${s.songTitle} ${s.movie}`)}</span>`
                    }
                  </td>
                  <td style="white-space:nowrap;">
                    <button type="button" class="btn btn-secondary btn-sm" data-test-song="${esc(s.id)}">Test</button>
                    ${
                      res && res.url
                        ? `<button type="button" class="btn btn-primary btn-sm" data-play-song="${esc(s.id)}">${isPlaying ? '■ Stop' : '▶ 10s'}</button>`
                        : ''
                    }
                  </td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderBrowseTab() {
  const questions = getAllQuestions();
  const songs = getAllSongs();
  const movies = getAllMovieTitles();

  let bodyHtml = '';

  if (browseSub === 'questions') {
    const qLower = browseFilter.query.trim().toLowerCase();
    const filtered = questions.filter((q) => {
      if (browseFilter.era !== 'all' && q.era !== browseFilter.era) return false;
      if (browseFilter.category !== 'all' && q.category !== browseFilter.category) return false;
      if (browseFilter.difficulty !== 'all' && q.difficulty !== browseFilter.difficulty) return false;
      if (qLower) {
        const hay = `${q.id} ${q.prompt} ${q.quote || ''} ${q.options.join(' ')} ${q.fact || ''}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const visible = filtered.slice(0, browseFilter.limit);
    bodyHtml = `
      <div class="dev-toolbar">
        <input type="text" class="dev-input grow" id="browse-search" value="${esc(browseFilter.query)}" placeholder="Search prompt, options, dialogue, or fact…" />
        <select class="dev-select" id="browse-era">
          ${Object.entries(ERA_LABELS).map(([k, v]) => `<option value="${k}" ${browseFilter.era === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
        <select class="dev-select" id="browse-cat">
          ${Object.entries(CATEGORY_LABELS).map(([k, v]) => `<option value="${k}" ${browseFilter.category === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
        <select class="dev-select" id="browse-diff">
          <option value="all" ${browseFilter.difficulty === 'all' ? 'selected' : ''}>All Difficulties</option>
          <option value="casual" ${browseFilter.difficulty === 'casual' ? 'selected' : ''}>Casual</option>
          <option value="fan" ${browseFilter.difficulty === 'fan' ? 'selected' : ''}>Fan</option>
          <option value="mass" ${browseFilter.difficulty === 'mass' ? 'selected' : ''}>Mass</option>
        </select>
      </div>
      <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:10px;">
        Showing ${visible.length} of ${filtered.length} matching questions
      </div>
      <div class="dev-table-wrap">
        <table class="dev-table">
          <thead>
            <tr>
              <th>ID / Meta</th>
              <th>Question & Options</th>
            </tr>
          </thead>
          <tbody>
            ${visible
              .map(
                (q) => `
              <tr>
                <td style="width:165px;">
                  <div><strong>${esc(q.id)}</strong></div>
                  <div style="margin-top:4px; display:flex; flex-wrap:wrap; gap:4px;">
                    <span class="dev-pill">${esc(q.era)}</span>
                    <span class="dev-pill">${esc(q.category)}</span>
                    <span class="dev-pill">${esc(q.difficulty)}</span>
                    ${q._source === 'draft' ? `<span class="dev-pill info">draft</span>` : ''}
                  </div>
                </td>
                <td>
                  <div><strong>${esc(q.prompt)}</strong></div>
                  ${q.quote ? `<div style="font-style:italic; color:var(--orange-bright); margin-top:4px;">“${esc(q.quote)}”</div>` : ''}
                  <div class="q-opts-preview">
                    ${q.options
                      .map(
                        (opt, i) => `
                      <div class="q-opt-tag ${i === q.answer ? 'ans' : ''}">
                        ${String.fromCharCode(65 + i)}. ${esc(opt)}${i === q.answer ? ' ✓' : ''}
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                  <div style="font-size:0.78rem; color:var(--text-muted); margin-top:6px;">${esc(q.fact)}</div>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
      ${
        visible.length < filtered.length
          ? `<div style="margin-top:12px; text-align:center;"><button type="button" class="btn btn-secondary btn-sm" id="btn-browse-more">Load 50 More</button></div>`
          : ''
      }
    `;
  } else if (browseSub === 'songs') {
    const qLower = browseFilter.query.trim().toLowerCase();
    const filtered = songs.filter((s) => {
      if (browseFilter.era !== 'all' && s.era !== browseFilter.era) return false;
      if (qLower) {
        const hay = `${s.songTitle} ${s.movie} ${s.composer} ${s.lead} ${s.lyricHook}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    bodyHtml = `
      <div class="dev-toolbar">
        <input type="text" class="dev-input grow" id="browse-search" value="${esc(browseFilter.query)}" placeholder="Search songs by title, movie, composer, hero, or lyric…" />
        <select class="dev-select" id="browse-era">
          ${Object.entries(ERA_LABELS).map(([k, v]) => `<option value="${k}" ${browseFilter.era === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
      </div>
      <div class="dev-table-wrap">
        <table class="dev-table">
          <thead>
            <tr>
              <th>Song & Movie</th>
              <th>Music / Hero</th>
              <th>Lyric Hook</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map(
                (s) => `
              <tr>
                <td>
                  <strong>${esc(s.songTitle)}</strong>
                  ${s._source === 'draft' ? `<span class="dev-pill info" style="margin-left:6px;">draft</span>` : ''}
                  <div style="font-size:0.78rem; color:var(--text-muted);">${esc(s.movie)} (${s.year}) · ${esc(s.era)}</div>
                </td>
                <td>
                  <div>Music: ${esc(s.composer)}</div>
                  <div style="font-size:0.78rem; color:var(--text-muted);">Hero: ${esc(s.lead)}</div>
                </td>
                <td style="font-style:italic;">“${esc(s.lyricHook)}”</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (browseSub === 'posters') {
    const posters = getAllPosters();
    const qLower = browseFilter.query.trim().toLowerCase();
    const filtered = posters.filter((p) => {
      if (browseFilter.era !== 'all' && p.era !== browseFilter.era) return false;
      if (qLower) {
        const hay = `${p.movie} ${p.year} ${p.wikiTitle || ''}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    bodyHtml = `
      <div class="dev-toolbar">
        <input type="text" class="dev-input grow" id="browse-search" value="${esc(browseFilter.query)}" placeholder="Search posters by movie title or year…" />
        <select class="dev-select" id="browse-era">
          ${Object.entries(ERA_LABELS).map(([k, v]) => `<option value="${k}" ${browseFilter.era === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
      </div>
      <div class="dev-table-wrap">
        <table class="dev-table">
          <thead>
            <tr>
              <th>Movie</th>
              <th>Wikipedia Slug / URL</th>
              <th>Preview</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map((p) => {
                const res = posterResults.get(p.id);
                return `
                <tr>
                  <td>
                    <strong>${esc(p.movie)}</strong>
                    ${p._source === 'draft' ? `<span class="dev-pill info" style="margin-left:6px;">draft</span>` : ''}
                    <div style="font-size:0.78rem; color:var(--text-muted);">${p.year} · ${esc(p.era)}</div>
                  </td>
                  <td style="font-family:var(--font-mono); font-size:0.76rem;">${esc(p.posterUrl || p.wikiTitle || '')}</td>
                  <td>
                    ${
                      !res
                        ? `<span class="dev-pill">Untested</span>`
                        : res.status === 'testing'
                          ? `<span class="dev-pill info">Testing…</span>`
                          : res.status === 'ok'
                            ? `<img src="${esc(res.url)}" alt="${esc(p.movie)}" referrerpolicy="no-referrer" style="width:42px; height:60px; object-fit:cover; border-radius:4px; border:1px solid var(--border-mid);" />`
                            : `<span class="dev-pill err">✕ ${esc(res.reason)}</span>`
                    }
                  </td>
                  <td>
                    <button type="button" class="btn btn-secondary btn-sm" data-test-poster="${esc(p.id)}">Test</button>
                  </td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } else {
    const qLower = browseFilter.query.trim().toLowerCase();
    const filtered = qLower
      ? movies.filter((t) => t.toLowerCase().includes(qLower) || norm(t).includes(norm(qLower)))
      : movies;
    const visible = filtered.slice(0, Math.max(120, browseFilter.limit));

    bodyHtml = `
      <div class="dev-toolbar">
        <input type="text" class="dev-input grow" id="browse-search" value="${esc(browseFilter.query)}" placeholder="Search across all ${movies.length.toLocaleString()} Telugu movies…" />
      </div>
      <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:12px;">
        Showing ${visible.length} of ${filtered.length.toLocaleString()} matching movies
      </div>
      <div class="movies-chip-grid">
        ${visible.map((t) => `<span class="movie-tag-chip">${esc(t)}</span>`).join('')}
      </div>
      ${
        visible.length < filtered.length
          ? `<div style="margin-top:16px; text-align:center;"><button type="button" class="btn btn-secondary btn-sm" id="btn-browse-more">Load More Movies</button></div>`
          : ''
      }
    `;
  }

  const postersCount = getAllPosters().length;

  return `
    <div class="dev-subtabs">
      <button type="button" class="dev-subtab ${browseSub === 'questions' ? 'active' : ''}" data-browse-sub="questions">Quiz Questions (${questions.length})</button>
      <button type="button" class="dev-subtab ${browseSub === 'songs' ? 'active' : ''}" data-browse-sub="songs">Songs (${songs.length})</button>
      <button type="button" class="dev-subtab ${browseSub === 'posters' ? 'active' : ''}" data-browse-sub="posters">Posters (${postersCount})</button>
      <button type="button" class="dev-subtab ${browseSub === 'movies' ? 'active' : ''}" data-browse-sub="movies">Dropdown Movies (${movies.length.toLocaleString()})</button>
    </div>
    <div class="dev-card">
      ${bodyHtml}
    </div>
  `;
}

function renderAddTab() {
  const movies = getAllMovieTitles();
  let formHtml = '';

  if (addSub === 'question') {
    formHtml = `
      <form id="form-add-question">
        <div class="dev-form-grid-3" style="margin-bottom:14px;">
          <div class="dev-field">
            <label for="fq-era">Era</label>
            <select id="fq-era" class="dev-select">
              <option value="90s">1995–99</option>
              <option value="2000s">2000s</option>
              <option value="2010s+" selected>2010s–Now</option>
            </select>
          </div>
          <div class="dev-field">
            <label for="fq-cat">Category</label>
            <select id="fq-cat" class="dev-select">
              <option value="movies">Movies</option>
              <option value="dialogues">Dialogues</option>
              <option value="music">Music</option>
              <option value="trivia">Trivia</option>
            </select>
          </div>
          <div class="dev-field">
            <label for="fq-diff">Difficulty</label>
            <select id="fq-diff" class="dev-select">
              <option value="casual">Casual</option>
              <option value="fan" selected>Fan</option>
              <option value="mass">Mass</option>
            </select>
          </div>
        </div>

        <div class="dev-form-grid">
          <div class="dev-field full">
            <label for="fq-prompt">Question Prompt *</label>
            <input type="text" id="fq-prompt" class="dev-input" required placeholder="e.g., Who composed the music for Sita Ramam?" />
          </div>
          <div class="dev-field full">
            <label for="fq-quote">Dialogue Quote (optional)</label>
            <input type="text" id="fq-quote" class="dev-input" placeholder="Only needed for Iconic Dialogue questions" />
          </div>

          ${[0, 1, 2, 3]
            .map(
              (idx) => `
            <div class="dev-field">
              <label for="fq-opt-${idx}">Option ${String.fromCharCode(65 + idx)} * (select radio if correct)</label>
              <div class="option-input-row">
                <input type="radio" name="fq-answer" value="${idx}" ${idx === 0 ? 'checked' : ''} aria-label="Mark Option ${String.fromCharCode(65 + idx)} as correct" />
                <input type="text" id="fq-opt-${idx}" class="dev-input" required placeholder="Option ${String.fromCharCode(65 + idx)}" />
              </div>
            </div>
          `
            )
            .join('')}

          <div class="dev-field full">
            <label for="fq-fact">Explanation / Fun Fact *</label>
            <input type="text" id="fq-fact" class="dev-input" required placeholder="Short verified fact shown in Answer Review" />
          </div>
        </div>

        <div style="margin-top:16px; display:flex; gap:10px; align-items:center;">
          <button type="submit" class="btn btn-primary btn-sm">+ Add Question to Staging</button>
        </div>
      </form>
    `;
  } else if (addSub === 'song') {
    formHtml = `
      <form id="form-add-song">
        <div class="dev-form-grid">
          <div class="dev-field">
            <label for="fs-title">Song Title *</label>
            <input type="text" id="fs-title" class="dev-input" required placeholder="e.g., Samajavaragamana" />
          </div>
          <div class="dev-field">
            <label for="fs-movie">Movie Title * (autocomplete from 1,985+ movies)</label>
            <input type="text" id="fs-movie" class="dev-input" list="dev-movies-datalist" required placeholder="e.g., Ala Vaikunthapurramuloo" />
            <datalist id="dev-movies-datalist">
              ${movies.map((m) => `<option value="${esc(m)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="dev-field">
            <label for="fs-composer">Music Director *</label>
            <input type="text" id="fs-composer" class="dev-input" required placeholder="e.g., Thaman S" />
          </div>
          <div class="dev-field">
            <label for="fs-lead">Hero / Lead *</label>
            <input type="text" id="fs-lead" class="dev-input" required placeholder="e.g., Allu Arjun" />
          </div>
          <div class="dev-field">
            <label for="fs-year">Release Year *</label>
            <input type="number" id="fs-year" class="dev-input" min="1950" max="2030" value="2024" required />
          </div>
          <div class="dev-field">
            <label for="fs-era">Era *</label>
            <select id="fs-era" class="dev-select">
              <option value="90s">1995–99</option>
              <option value="2000s">2000s</option>
              <option value="2010s+" selected>2010s–Now</option>
            </select>
          </div>
          <div class="dev-field full">
            <label for="fs-lyric">Lyric Hook (Romanized, do NOT include movie title) *</label>
            <input type="text" id="fs-lyric" class="dev-input" required placeholder="e.g., Nee kaallani pattukoni vadalannavi choode naa kallu..." />
            <div id="fs-spoiler-warn"></div>
          </div>
          <div class="dev-field full">
            <label for="fs-query">iTunes / Audio Search Query (optional — defaults to Song + Movie)</label>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <input type="text" id="fs-query" class="dev-input grow" placeholder="e.g., Samajavaragamana Ala Vaikunthapurramuloo Thaman" />
              <button type="button" class="btn btn-secondary btn-sm" id="btn-test-form-audio">Test Audio ▶</button>
            </div>
            ${
              formAudioTest
                ? `<div class="dev-alert ${formAudioTest.status === 'ok' ? 'ok' : formAudioTest.status === 'testing' ? 'warn' : 'err'}">
                    ${esc(formAudioTest.text)}
                    ${formAudioTest.url ? ` <button type="button" class="text-action" id="btn-play-form-audio" style="margin-left:8px;">▶ Play 10s</button>` : ''}
                   </div>`
                : ''
            }
          </div>
        </div>

        <div style="margin-top:16px; display:flex; gap:10px; align-items:center;">
          <button type="submit" class="btn btn-primary btn-sm">+ Add Song to Staging</button>
        </div>
      </form>
    `;
  } else if (addSub === 'poster') {
    formHtml = `
      <form id="form-add-poster">
        <div class="dev-form-grid">
          <div class="dev-field">
            <label for="fp-movie">Movie Title * (autocomplete from 1,985+ movies)</label>
            <input type="text" id="fp-movie" class="dev-input" list="dev-movies-datalist-p" required placeholder="e.g., Baahubali: The Beginning" />
            <datalist id="dev-movies-datalist-p">
              ${movies.map((m) => `<option value="${esc(m)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="dev-field">
            <label for="fp-year">Release Year *</label>
            <input type="number" id="fp-year" class="dev-input" min="1950" max="2030" value="2024" required />
          </div>
          <div class="dev-field">
            <label for="fp-era">Era *</label>
            <select id="fp-era" class="dev-select">
              <option value="90s">1995–99</option>
              <option value="2000s">2000s</option>
              <option value="2010s+" selected>2010s–Now</option>
            </select>
          </div>
          <div class="dev-field">
            <label for="fp-wiki">Wikipedia Page Slug (optional)</label>
            <input type="text" id="fp-wiki" class="dev-input" placeholder="e.g., RRR or Kalki_2898_AD" />
          </div>
          <div class="dev-field full">
            <label for="fp-url">Direct Poster Image URL (optional override)</label>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <input type="url" id="fp-url" class="dev-input grow" placeholder="https://… (leave blank to auto-fetch from Wikipedia)" />
              <button type="button" class="btn btn-secondary btn-sm" id="btn-test-form-poster">Test Poster</button>
            </div>
            ${
              formPosterTest
                ? `<div class="dev-alert ${formPosterTest.status === 'ok' ? 'ok' : formPosterTest.status === 'testing' ? 'warn' : 'err'}" style="display:flex; align-items:center; gap:12px;">
                    ${formPosterTest.url ? `<img src="${esc(formPosterTest.url)}" alt="Preview" referrerpolicy="no-referrer" style="width:48px; height:70px; object-fit:cover; border-radius:4px;" />` : ''}
                    <span>${esc(formPosterTest.text)}</span>
                   </div>`
                : ''
            }
          </div>
        </div>
        <div style="margin-top:16px;">
          <button type="submit" class="btn btn-primary btn-sm">+ Add Poster to Staging</button>
        </div>
      </form>
    `;
  } else {
    formHtml = `
      <form id="form-add-movies">
        <div class="dev-field">
          <label for="fm-bulk">Add Telugu Movie Titles (one per line — duplicates are skipped automatically)</label>
          <textarea id="fm-bulk" class="dev-textarea" placeholder="Movie Title 1&#10;Movie Title 2&#10;Movie Title 3" required></textarea>
        </div>
        <div style="margin-top:14px;">
          <button type="submit" class="btn btn-primary btn-sm">+ Add Movie(s) to Staging</button>
        </div>
      </form>
    `;
  }

  const posterDrafts = drafts.posters || [];
  const totalDrafts = drafts.questions.length + drafts.songs.length + posterDrafts.length + drafts.movies.length;

  return `
    <div class="dev-subtabs">
      <button type="button" class="dev-subtab ${addSub === 'question' ? 'active' : ''}" data-add-sub="question">+ Quiz Question</button>
      <button type="button" class="dev-subtab ${addSub === 'song' ? 'active' : ''}" data-add-sub="song">+ Song</button>
      <button type="button" class="dev-subtab ${addSub === 'poster' ? 'active' : ''}" data-add-sub="poster">+ Poster</button>
      <button type="button" class="dev-subtab ${addSub === 'movie' ? 'active' : ''}" data-add-sub="movie">+ Movie Titles</button>
    </div>

    <div class="dev-card">
      ${formHtml}
      ${formBanner ? `<div class="dev-alert ${formBanner.type}">${esc(formBanner.text)}</div>` : ''}
    </div>

    <div class="dev-card">
      <div class="dev-card-head">
        <h2>Local Staging Queue (${totalDrafts})</h2>
        ${
          totalDrafts > 0
            ? `<button type="button" class="text-action muted" id="btn-clear-drafts">Clear All Drafts</button>`
            : ''
        }
      </div>

      <div class="dev-toggle-row">
        <label>
          <input type="checkbox" id="chk-include-drafts" ${drafts.includeInLiveGames ? 'checked' : ''} />
          Playtest staged drafts live in this browser (Quiz, Guess the Song & Poster Blur)
        </label>
        <a href="index.html" class="btn btn-secondary btn-sm" style="text-decoration:none;">Open Game →</a>
      </div>

      ${
        totalDrafts === 0
          ? `<div class="empty-state">No staged entries yet. Add questions, songs, posters, or movies above to test and export them.</div>`
          : `
        ${
          drafts.questions.length > 0
            ? `
          <div style="margin-bottom:14px;">
            <div style="font-size:0.78rem; text-transform:uppercase; letter-spacing:0.08em; color:var(--text-muted); margin-bottom:8px;">Staged Questions (${drafts.questions.length})</div>
            ${drafts.questions
              .map(
                (q, idx) => `
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--border-subtle); border-radius:var(--radius-sm); margin-bottom:6px;">
                <div style="font-size:0.84rem;"><strong>${esc(q.id)}</strong> · ${esc(q.prompt)} <span style="color:#7ee2ae;">(${esc(q.options[q.answer])})</span></div>
                <button type="button" class="text-action muted" data-del-q="${idx}">Remove</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }
        ${
          drafts.songs.length > 0
            ? `
          <div style="margin-bottom:14px;">
            <div style="font-size:0.78rem; text-transform:uppercase; letter-spacing:0.08em; color:var(--text-muted); margin-bottom:8px;">Staged Songs (${drafts.songs.length})</div>
            ${drafts.songs
              .map(
                (s, idx) => `
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--border-subtle); border-radius:var(--radius-sm); margin-bottom:6px;">
                <div style="font-size:0.84rem;"><strong>${esc(s.songTitle)}</strong> — ${esc(s.movie)} (${s.year}) · ${esc(s.composer)}</div>
                <button type="button" class="text-action muted" data-del-s="${idx}">Remove</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }
        ${
          posterDrafts.length > 0
            ? `
          <div style="margin-bottom:14px;">
            <div style="font-size:0.78rem; text-transform:uppercase; letter-spacing:0.08em; color:var(--text-muted); margin-bottom:8px;">Staged Posters (${posterDrafts.length})</div>
            ${posterDrafts
              .map(
                (p, idx) => `
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--border-subtle); border-radius:var(--radius-sm); margin-bottom:6px;">
                <div style="font-size:0.84rem;"><strong>${esc(p.movie)}</strong> (${p.year}) · ${esc(p.posterUrl || p.wikiTitle)}</div>
                <button type="button" class="text-action muted" data-del-p="${idx}">Remove</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }
        ${
          drafts.movies.length > 0
            ? `
          <div>
            <div style="font-size:0.78rem; text-transform:uppercase; letter-spacing:0.08em; color:var(--text-muted); margin-bottom:8px;">Staged Movie Titles (${drafts.movies.length})</div>
            <div class="movies-chip-grid">
              ${drafts.movies
                .map(
                  (m, idx) => `
                <span class="movie-tag-chip">${esc(typeof m === 'string' ? m : m.title)} <button type="button" class="text-action muted" data-del-m="${idx}" style="margin-left:4px;">✕</button></span>
              `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      `
      }
    </div>
  `;
}

function renderExportTab() {
  const posterDrafts = drafts.posters || [];
  const qSnippet =
    drafts.questions.length > 0
      ? drafts.questions.map((q) => `  ${JSON.stringify(q, null, 2).replace(/\n/g, '\n  ')},`).join('\n')
      : '// No staged quiz questions yet — add them in the "Add Manually" tab.';

  const sSnippet =
    drafts.songs.length > 0
      ? drafts.songs.map((s) => `  ${JSON.stringify(s, null, 2).replace(/\n/g, '\n  ')},`).join('\n')
      : '// No staged songs yet — add them in the "Add Manually" tab.';

  const pSnippet =
    posterDrafts.length > 0
      ? posterDrafts.map((p) => `  ${JSON.stringify(p, null, 2).replace(/\n/g, '\n  ')},`).join('\n')
      : '// No staged posters yet — add them in the "Add Manually" tab.';

  const mSnippet =
    drafts.movies.length > 0
      ? drafts.movies.map((m) => `  ${JSON.stringify(typeof m === 'string' ? m : m.title)},`).join('\n')
      : '// No staged movie titles yet — add them in the "Add Manually" tab.';

  return `
    <div class="dev-card">
      <div class="dev-card-head">
        <div>
          <h2>1. Staged Quiz Questions (${drafts.questions.length})</h2>
          <p style="font-size:0.8rem; color:var(--text-muted);">Target file: <code>js/data/tollywood-curated-extra.js</code></p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-q">Copy Snippet</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-dl-q">Download Full File</button>
          <a href="${REPO_EDIT_BASE}js/data/tollywood-curated-extra.js" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">Edit on GitHub ↗</a>
        </div>
      </div>
      <div class="dev-code-box" id="code-q">${esc(qSnippet)}</div>
    </div>

    <div class="dev-card">
      <div class="dev-card-head">
        <div>
          <h2>2. Staged Songs (${drafts.songs.length})</h2>
          <p style="font-size:0.8rem; color:var(--text-muted);">Target file: <code>js/data/tollywood-songs.js</code></p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-s">Copy Snippet</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-dl-s">Download Full File</button>
          <a href="${REPO_EDIT_BASE}js/data/tollywood-songs.js" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">Edit on GitHub ↗</a>
        </div>
      </div>
      <div class="dev-code-box" id="code-s">${esc(sSnippet)}</div>
    </div>

    <div class="dev-card">
      <div class="dev-card-head">
        <div>
          <h2>3. Staged Posters (${posterDrafts.length})</h2>
          <p style="font-size:0.8rem; color:var(--text-muted);">Target file: <code>js/data/tollywood-posters.js</code></p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-p">Copy Snippet</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-dl-p">Download Full File</button>
          <a href="${REPO_EDIT_BASE}js/data/tollywood-posters.js" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">Edit on GitHub ↗</a>
        </div>
      </div>
      <div class="dev-code-box" id="code-p">${esc(pSnippet)}</div>
    </div>

    <div class="dev-card">
      <div class="dev-card-head">
        <div>
          <h2>4. Staged Movie Titles (${drafts.movies.length})</h2>
          <p style="font-size:0.8rem; color:var(--text-muted);">Target file: <code>js/data/tollywood-movie-titles.js</code></p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-m">Copy Snippet</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-dl-m">Download Full File</button>
          <a href="${REPO_EDIT_BASE}js/data/tollywood-movie-titles.js" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" style="text-decoration:none;">Edit on GitHub ↗</a>
        </div>
      </div>
      <div class="dev-code-box" id="code-m">${esc(mSnippet)}</div>
    </div>

    <div class="dev-card">
      <div class="dev-card-head">
        <div>
          <h2>Backup / Restore Local Drafts JSON</h2>
          <p style="font-size:0.8rem; color:var(--text-muted);">Move staged drafts between devices or save a backup snapshot.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-export-json">Export Drafts JSON</button>
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
            Import Drafts JSON
            <input type="file" id="inp-import-json" accept="application/json" hidden />
          </label>
        </div>
      </div>
    </div>
  `;
}

function render() {
  const audit = runIntegrityAudit();
  const totalDrafts =
    drafts.questions.length +
    drafts.songs.length +
    (drafts.posters || []).length +
    drafts.movies.length;

  rootEl.innerHTML = `
    <div class="dev-top-bar">
      <div>
        <h1>Internal Data Studio</h1>
        <p>Verify quiz, song & poster integrity, test live audio/posters, and add new entries manually.</p>
      </div>
    </div>

    <div class="dev-stat-row">
      <div class="stat-tile">
        <div class="stat-label">Questions / Songs / Posters</div>
        <div class="stat-value">${audit.questions.count} · ${audit.songs.count} · ${audit.posters.count}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Dropdown Movies</div>
        <div class="stat-value">${audit.movies.count.toLocaleString()}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Audit Errors</div>
        <div class="stat-value">${audit.questions.issues.length + audit.songs.issues.length + audit.posters.issues.length + audit.movies.issues.length}</div>
      </div>
      <div class="stat-tile highlight">
        <div class="stat-label">Staged Drafts</div>
        <div class="stat-value">${totalDrafts}</div>
      </div>
    </div>

    <nav class="dev-tabs" aria-label="Studio Sections">
      <button type="button" class="dev-tab ${activeTab === 'audit' ? 'active' : ''}" data-tab="audit">Audit & Audio Check</button>
      <button type="button" class="dev-tab ${activeTab === 'browse' ? 'active' : ''}" data-tab="browse">Browse Data</button>
      <button type="button" class="dev-tab ${activeTab === 'add' ? 'active' : ''}" data-tab="add">Add Manually</button>
      <button type="button" class="dev-tab ${activeTab === 'export' ? 'active' : ''}" data-tab="export">Export & Commit${totalDrafts > 0 ? ` (${totalDrafts})` : ''}</button>
    </nav>

    <section>
      ${
        activeTab === 'audit'
          ? renderAuditTab(audit)
          : activeTab === 'browse'
            ? renderBrowseTab()
            : activeTab === 'add'
              ? renderAddTab()
              : renderExportTab()
      }
    </section>
  `;

  bindEvents();
}

function bindEvents() {
  rootEl.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      formBanner = null;
      render();
    });
  });

  // Audit tab events
  const runBatchBtn = rootEl.querySelector('#btn-run-batch');
  if (runBatchBtn) runBatchBtn.addEventListener('click', runBatchAudioAudit);

  const stopBatchBtn = rootEl.querySelector('#btn-stop-batch');
  if (stopBatchBtn) {
    stopBatchBtn.addEventListener('click', () => {
      batchAbort = true;
    });
  }

  const stopPreviewBtn = rootEl.querySelector('#btn-stop-preview');
  if (stopPreviewBtn) {
    stopPreviewBtn.addEventListener('click', () => {
      stopPreviewAudio();
      render();
    });
  }

  const audioSearchEl = rootEl.querySelector('#audio-search-input');
  if (audioSearchEl) {
    audioSearchEl.addEventListener('input', (e) => {
      audioSearch = e.target.value;
      render();
      const el = rootEl.querySelector('#audio-search-input');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  const audioFilterEl = rootEl.querySelector('#audio-filter-select');
  if (audioFilterEl) {
    audioFilterEl.addEventListener('change', (e) => {
      audioFilter = e.target.value;
      render();
    });
  }

  rootEl.querySelectorAll('[data-test-song]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const song = getAllSongs().find((s) => s.id === btn.dataset.testSong);
      if (song) testSingleSongAudio(song, true);
    });
  });

  rootEl.querySelectorAll('[data-play-song]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = audioResults.get(btn.dataset.playSong);
      if (res && res.url) playPreviewClip(res.url, btn.dataset.playSong, 10);
    });
  });

  // Browse tab events
  rootEl.querySelectorAll('[data-browse-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      browseSub = btn.dataset.browseSub;
      browseFilter.limit = 50;
      render();
    });
  });

  const browseSearchEl = rootEl.querySelector('#browse-search');
  if (browseSearchEl) {
    browseSearchEl.addEventListener('input', (e) => {
      browseFilter.query = e.target.value;
      browseFilter.limit = 50;
      render();
      const el = rootEl.querySelector('#browse-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  const browseEraEl = rootEl.querySelector('#browse-era');
  if (browseEraEl) {
    browseEraEl.addEventListener('change', (e) => {
      browseFilter.era = e.target.value;
      browseFilter.limit = 50;
      render();
    });
  }

  const browseCatEl = rootEl.querySelector('#browse-cat');
  if (browseCatEl) {
    browseCatEl.addEventListener('change', (e) => {
      browseFilter.category = e.target.value;
      browseFilter.limit = 50;
      render();
    });
  }

  const browseDiffEl = rootEl.querySelector('#browse-diff');
  if (browseDiffEl) {
    browseDiffEl.addEventListener('change', (e) => {
      browseFilter.difficulty = e.target.value;
      browseFilter.limit = 50;
      render();
    });
  }

  const moreBtn = rootEl.querySelector('#btn-browse-more');
  if (moreBtn) {
    moreBtn.addEventListener('click', () => {
      browseFilter.limit += browseSub === 'movies' ? 150 : 50;
      render();
    });
  }

  // Add tab events
  rootEl.querySelectorAll('[data-add-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      addSub = btn.dataset.addSub;
      formBanner = null;
      formAudioTest = null;
      render();
    });
  });

  const qForm = rootEl.querySelector('#form-add-question');
  if (qForm) {
    qForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const era = rootEl.querySelector('#fq-era').value;
      const category = rootEl.querySelector('#fq-cat').value;
      const difficulty = rootEl.querySelector('#fq-diff').value;
      const prompt = rootEl.querySelector('#fq-prompt').value.trim();
      const quote = rootEl.querySelector('#fq-quote').value.trim();
      const options = [0, 1, 2, 3].map((i) => rootEl.querySelector(`#fq-opt-${i}`).value.trim());
      const answer = Number(qForm.querySelector('input[name="fq-answer"]:checked').value);
      const fact = rootEl.querySelector('#fq-fact').value.trim();

      if (new Set(options.map(norm)).size !== 4) {
        formBanner = { type: 'err', text: 'All 4 options must be non-empty and unique.' };
        render();
        return;
      }
      const existingPrompt = getAllQuestions().find((q) => norm(q.prompt) === norm(prompt));
      if (existingPrompt) {
        formBanner = { type: 'err', text: `Duplicate prompt detected (matches ${existingPrompt.id}).` };
        render();
        return;
      }

      const id = `q_custom_${Date.now().toString(36)}`;
      const entry = { id, era, category, difficulty, prompt, options, answer, fact };
      if (quote) entry.quote = quote;

      drafts.questions.push(entry);
      saveDevDrafts(drafts);
      formBanner = { type: 'ok', text: `Added question ${id} to local staging!` };
      render();
    });
  }

  const sForm = rootEl.querySelector('#form-add-song');
  if (sForm) {
    const checkSpoiler = () => {
      const m = rootEl.querySelector('#fs-movie').value.trim();
      const l = rootEl.querySelector('#fs-lyric').value.trim();
      const warnEl = rootEl.querySelector('#fs-spoiler-warn');
      if (!warnEl) return;
      if (m.length >= 4 && l) {
        const re = new RegExp(`\\b${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (re.test(l)) {
          warnEl.innerHTML = `<div class="dev-alert warn">Spoiler warning: Lyric hook contains the movie title "${esc(m)}".</div>`;
          return;
        }
      }
      warnEl.innerHTML = '';
    };
    rootEl.querySelector('#fs-movie').addEventListener('input', checkSpoiler);
    rootEl.querySelector('#fs-lyric').addEventListener('input', checkSpoiler);

    const testFormAudioBtn = rootEl.querySelector('#btn-test-form-audio');
    if (testFormAudioBtn) {
      testFormAudioBtn.addEventListener('click', async () => {
        const songTitle = rootEl.querySelector('#fs-title').value.trim();
        const movie = rootEl.querySelector('#fs-movie').value.trim();
        const composer = rootEl.querySelector('#fs-composer').value.trim();
        const itunesQuery = rootEl.querySelector('#fs-query').value.trim() || `${songTitle} ${movie} ${composer}`.trim();
        if (!songTitle) {
          formAudioTest = { status: 'fail', text: 'Enter a song title first to test audio.', url: null };
          render();
          return;
        }
        formAudioTest = { status: 'testing', text: `Testing "${itunesQuery}"…`, url: null };
        render();
        const res = await resolvePreviewUrl({ id: `probe_${Date.now()}`, songTitle, movie, composer, itunesQuery }, { bypassCache: true });
        if (res.url) {
          formAudioTest = {
            status: 'ok',
            text: `Matched via ${res.provider}: "${res.trackName}" (${res.collectionName})`,
            url: res.url,
          };
        } else {
          formAudioTest = {
            status: 'fail',
            text: `No audio matched: ${res.reason || 'try simplifying the search query'}`,
            url: null,
          };
        }
        render();
      });
    }

    const playFormAudioBtn = rootEl.querySelector('#btn-play-form-audio');
    if (playFormAudioBtn && formAudioTest && formAudioTest.url) {
      playFormAudioBtn.addEventListener('click', () => {
        playPreviewClip(formAudioTest.url, '__form_probe__', 10);
      });
    }

    sForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const songTitle = rootEl.querySelector('#fs-title').value.trim();
      const movie = rootEl.querySelector('#fs-movie').value.trim();
      const composer = rootEl.querySelector('#fs-composer').value.trim();
      const lead = rootEl.querySelector('#fs-lead').value.trim();
      const year = Number(rootEl.querySelector('#fs-year').value);
      const era = rootEl.querySelector('#fs-era').value;
      const lyricHook = rootEl.querySelector('#fs-lyric').value.trim();
      const itunesQuery = rootEl.querySelector('#fs-query').value.trim() || `${songTitle} ${movie}`;

      const dup = getAllSongs().find(
        (s) => norm(s.songTitle) === norm(songTitle) && norm(s.movie) === norm(movie)
      );
      if (dup) {
        formBanner = { type: 'err', text: `Song "${songTitle}" (${movie}) already exists (${dup.id}).` };
        render();
        return;
      }

      const id = `s_custom_${Date.now().toString(36)}`;
      drafts.songs.push({ id, songTitle, movie, year, era, composer, lead, lyricHook, itunesQuery });

      // Automatically ensure movie is in dropdown catalog if brand new
      const existingMovies = new Set(getAllMovieTitles().map(norm));
      if (!existingMovies.has(norm(movie))) {
        drafts.movies.push(movie);
      }

      saveDevDrafts(drafts);
      formAudioTest = null;
      formBanner = { type: 'ok', text: `Added "${songTitle}" (${movie}) to local staging!` };
      render();
    });
  }

  const mForm = rootEl.querySelector('#form-add-movies');
  if (mForm) {
    mForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const lines = rootEl
        .querySelector('#fm-bulk')
        .value.split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const existing = new Set(getAllMovieTitles().map(norm));
      let added = 0;
      let skipped = 0;
      for (const line of lines) {
        const k = norm(line);
        if (!k || existing.has(k)) {
          skipped += 1;
        } else {
          existing.add(k);
          drafts.movies.push(line);
          added += 1;
        }
      }
      saveDevDrafts(drafts);
      formBanner = {
        type: added > 0 ? 'ok' : 'warn',
        text: `Added ${added} new movie(s) to staging${skipped > 0 ? ` (${skipped} duplicates skipped)` : ''}.`,
      };
      render();
    });
  }

  rootEl.querySelectorAll('[data-test-poster]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = getAllPosters().find((p) => p.id === btn.dataset.testPoster);
      if (entry) testSinglePoster(entry);
    });
  });

  const pForm = rootEl.querySelector('#form-add-poster');
  if (pForm) {
    const testFormPosterBtn = rootEl.querySelector('#btn-test-form-poster');
    if (testFormPosterBtn) {
      testFormPosterBtn.addEventListener('click', async () => {
        const movie = rootEl.querySelector('#fp-movie').value.trim();
        const year = Number(rootEl.querySelector('#fp-year').value) || 2024;
        const wikiTitle = rootEl.querySelector('#fp-wiki').value.trim();
        const posterUrl = rootEl.querySelector('#fp-url').value.trim();
        if (!movie && !wikiTitle && !posterUrl) {
          formPosterTest = { status: 'fail', text: 'Enter a movie title, Wikipedia slug, or URL first.', url: null };
          render();
          return;
        }
        formPosterTest = { status: 'testing', text: 'Resolving poster…', url: null };
        render();
        const res = await resolvePosterUrl(
          { id: `probe_p_${Date.now()}`, movie, year, wikiTitle: wikiTitle || undefined, posterUrl: posterUrl || undefined },
          { bypassCache: true }
        );
        if (res.url) {
          formPosterTest = { status: 'ok', text: `Loaded via ${res.source} (${res.pageTitle})`, url: res.url };
        } else {
          formPosterTest = { status: 'fail', text: `Poster not found: ${res.reason || 'try entering a Wikipedia slug or direct URL'}`, url: null };
        }
        render();
      });
    }

    pForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const movie = rootEl.querySelector('#fp-movie').value.trim();
      const year = Number(rootEl.querySelector('#fp-year').value);
      const era = rootEl.querySelector('#fp-era').value;
      const wikiTitle = rootEl.querySelector('#fp-wiki').value.trim();
      const posterUrl = rootEl.querySelector('#fp-url').value.trim();

      const dup = getAllPosters().find((p) => norm(p.movie) === norm(movie));
      if (dup) {
        formBanner = { type: 'err', text: `Poster for "${movie}" already exists (${dup.id}).` };
        render();
        return;
      }

      const id = `p_custom_${Date.now().toString(36)}`;
      const entry = { id, movie, year, era, wikiTitle: wikiTitle || movie.replace(/\s+/g, '_') };
      if (posterUrl) entry.posterUrl = posterUrl;

      if (!Array.isArray(drafts.posters)) drafts.posters = [];
      drafts.posters.push(entry);

      const existingMovies = new Set(getAllMovieTitles().map(norm));
      if (!existingMovies.has(norm(movie))) {
        drafts.movies.push(movie);
      }

      saveDevDrafts(drafts);
      formPosterTest = null;
      formBanner = { type: 'ok', text: `Added poster for "${movie}" to local staging!` };
      render();
    });
  }

  const chkInclude = rootEl.querySelector('#chk-include-drafts');
  if (chkInclude) {
    chkInclude.addEventListener('change', (e) => {
      drafts.includeInLiveGames = e.target.checked;
      saveDevDrafts(drafts);
    });
  }

  const clearDraftsBtn = rootEl.querySelector('#btn-clear-drafts');
  if (clearDraftsBtn) {
    clearDraftsBtn.addEventListener('click', () => {
      if (!window.confirm('Clear all locally staged questions, songs, posters, and movies?')) return;
      drafts = {
        includeInLiveGames: drafts.includeInLiveGames,
        questions: [],
        songs: [],
        posters: [],
        movies: [],
      };
      saveDevDrafts(drafts);
      formBanner = null;
      render();
    });
  }

  rootEl.querySelectorAll('[data-del-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      drafts.questions.splice(Number(btn.dataset.delQ), 1);
      saveDevDrafts(drafts);
      render();
    });
  });
  rootEl.querySelectorAll('[data-del-s]').forEach((btn) => {
    btn.addEventListener('click', () => {
      drafts.songs.splice(Number(btn.dataset.delS), 1);
      saveDevDrafts(drafts);
      render();
    });
  });
  rootEl.querySelectorAll('[data-del-p]').forEach((btn) => {
    btn.addEventListener('click', () => {
      (drafts.posters || []).splice(Number(btn.dataset.delP), 1);
      saveDevDrafts(drafts);
      render();
    });
  });
  rootEl.querySelectorAll('[data-del-m]').forEach((btn) => {
    btn.addEventListener('click', () => {
      drafts.movies.splice(Number(btn.dataset.delM), 1);
      saveDevDrafts(drafts);
      render();
    });
  });

  // Export tab events
  const copyQ = rootEl.querySelector('#btn-copy-q');
  if (copyQ) copyQ.addEventListener('click', () => copyToClipboard(rootEl.querySelector('#code-q').textContent, copyQ));
  const dlQ = rootEl.querySelector('#btn-dl-q');
  if (dlQ) dlQ.addEventListener('click', () => downloadTextFile('tollywood-curated-extra.js', generateFullQuestionsFile()));

  const copyS = rootEl.querySelector('#btn-copy-s');
  if (copyS) copyS.addEventListener('click', () => copyToClipboard(rootEl.querySelector('#code-s').textContent, copyS));
  const dlS = rootEl.querySelector('#btn-dl-s');
  if (dlS) dlS.addEventListener('click', () => downloadTextFile('tollywood-songs.js', generateFullSongsFile()));

  const copyP = rootEl.querySelector('#btn-copy-p');
  if (copyP) copyP.addEventListener('click', () => copyToClipboard(rootEl.querySelector('#code-p').textContent, copyP));
  const dlP = rootEl.querySelector('#btn-dl-p');
  if (dlP) dlP.addEventListener('click', () => downloadTextFile('tollywood-posters.js', generateFullPostersFile()));

  const copyM = rootEl.querySelector('#btn-copy-m');
  if (copyM) copyM.addEventListener('click', () => copyToClipboard(rootEl.querySelector('#code-m').textContent, copyM));
  const dlM = rootEl.querySelector('#btn-dl-m');
  if (dlM) dlM.addEventListener('click', () => downloadTextFile('tollywood-movie-titles.js', generateFullMoviesFile()));

  const expJson = rootEl.querySelector('#btn-export-json');
  if (expJson) {
    expJson.addEventListener('click', () => {
      downloadTextFile('marquee-arcade-drafts.json', JSON.stringify(drafts, null, 2));
    });
  }

  const impJson = rootEl.querySelector('#inp-import-json');
  if (impJson) {
    impJson.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        drafts = {
          includeInLiveGames: parsed.includeInLiveGames !== false,
          questions: Array.isArray(parsed.questions) ? parsed.questions : [],
          songs: Array.isArray(parsed.songs) ? parsed.songs : [],
          posters: Array.isArray(parsed.posters) ? parsed.posters : [],
          movies: Array.isArray(parsed.movies) ? parsed.movies : [],
        };
        saveDevDrafts(drafts);
        render();
      } catch {
        window.alert('Invalid drafts JSON file.');
      }
    });
  }
}

render();
