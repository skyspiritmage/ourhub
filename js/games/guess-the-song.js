// Guess the Song — Audio-First Movie Guessing Game (Non-MCQ Searchable Dropdown)
// Plays progressive 30s audio previews via Apple iTunes Search API (JSONP for reliable
// cross-origin playback in all browsers) with automatic lyric-hook fallback.
// Simple scoring: Clue 1 (6s) = 100 pts · Clue 2 (15s) = 50 pts · Clue 3 (30s) = 10 pts.

import { TOLLYWOOD_SONGS, SONG_CLUE_CONFIG } from '../data/tollywood-songs.js';
import { TOLLYWOOD_MOVIES } from '../data/tollywood-movies.js';
import { ERA_LABELS } from '../data/tollywood-questions.js';
import {
  recordSongGameResult,
  getSeenSongIds,
  markSongsSeen,
} from '../storage.js';
import {
  playClick,
  playCorrect,
  playWrong,
  playFanfare,
} from '../sound.js';

const previewCache = new Map(); // songId -> { url: string | null }
let jsonpCounter = 0;

function shuffleSongs(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeSongHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// Unified sorted list of all Tollywood movies for the searchable dropdown
function buildAllMoviesList() {
  const map = new Map();
  for (const m of TOLLYWOOD_MOVIES) {
    const key = normalizeText(m.title);
    if (!map.has(key)) map.set(key, m.title);
  }
  for (const s of TOLLYWOOD_SONGS) {
    const key = normalizeText(s.movie);
    if (!map.has(key)) map.set(key, s.movie);
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

const ALL_MOVIES = buildAllMoviesList();

function getFilteredSongPool(era) {
  const base = TOLLYWOOD_SONGS.filter((s) => era === 'all' || s.era === era);
  const seenSet = new Set(getSeenSongIds());
  const unseen = shuffleSongs(base.filter((s) => !seenSet.has(s.id)));
  const seen = shuffleSongs(base.filter((s) => seenSet.has(s.id)));
  return {
    pool: [...unseen, ...seen],
    freshCount: unseen.length,
  };
}

function upgradeHttps(url) {
  if (!url) return null;
  return String(url).replace(/^http:\/\//i, 'https://');
}

// 1) Direct fetch() against iTunes Search API (works when CSP blocks external <script> JSONP)
async function queryItunesFetch(term, country = 'IN') {
  try {
    const params = new URLSearchParams({
      term,
      media: 'music',
      entity: 'song',
      limit: '8',
    });
    if (country) params.set('country', country);

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (timer) clearTimeout(timer);
    if (!res.ok) return { results: [], error: `iTunes HTTP ${res.status}` };
    const data = await res.json();
    return {
      results: Array.isArray(data && data.results) ? data.results : [],
      error: null,
    };
  } catch (err) {
    return {
      results: [],
      error: `iTunes fetch blocked (${err && err.name ? err.name : 'network'})`,
    };
  }
}

// 2) JSONP helper (bypasses CORS when fetch is blocked)
function queryJsonp(urlBuilder, extractResults, label) {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve({ results: [], error: `${label}: no DOM` });
      return;
    }

    jsonpCounter += 1;
    const cbName = `__marqueeAudioCb_${Date.now()}_${jsonpCounter}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
      try {
        delete window[cbName];
      } catch {
        window[cbName] = undefined;
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ results: [], error: `${label} timeout` });
    }, 4500);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ results: extractResults(data), error: null });
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ results: [], error: `${label} script blocked` });
    };

    script.src = urlBuilder(cbName);
    document.head.appendChild(script);
  });
}

function queryItunesJsonp(term, country = 'IN') {
  return queryJsonp(
    (cbName) => {
      const params = new URLSearchParams({
        term,
        media: 'music',
        entity: 'song',
        limit: '8',
        callback: cbName,
      });
      if (country) params.set('country', country);
      return `https://itunes.apple.com/search?${params.toString()}`;
    },
    (data) => (Array.isArray(data && data.results) ? data.results : []),
    'iTunes JSONP'
  );
}

// 3) Deezer Search API JSONP fallback (30s MP3 previews)
function queryDeezerJsonp(term) {
  return queryJsonp(
    (cbName) => {
      const params = new URLSearchParams({
        q: term,
        limit: '8',
        output: 'jsonp',
        callback: cbName,
      });
      return `https://api.deezer.com/search/track?${params.toString()}`;
    },
    (data) =>
      Array.isArray(data && data.data)
        ? data.data.map((d) => ({
            trackName: d.title,
            collectionName: d.album && d.album.title,
            previewUrl: d.preview,
          }))
        : [],
    'Deezer JSONP'
  );
}

function pickBestPreview(results, song) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const withAudio = results.filter((r) => r && r.previewUrl);
  if (withAudio.length === 0) return null;

  const songToken = normalizeText(song.songTitle).slice(0, 6);
  const movieToken = normalizeText(song.movie).slice(0, 6);

  const exactBoth = withAudio.find((r) => {
    const t = normalizeText(r.trackName);
    const c = normalizeText(r.collectionName);
    return t.includes(songToken) && c.includes(movieToken);
  });
  if (exactBoth) return upgradeHttps(exactBoth.previewUrl);

  const trackMatch = withAudio.find((r) => normalizeText(r.trackName).includes(songToken));
  if (trackMatch) return upgradeHttps(trackMatch.previewUrl);

  const movieMatch = withAudio.find((r) => normalizeText(r.collectionName).includes(movieToken));
  if (movieMatch) return upgradeHttps(movieMatch.previewUrl);

  return upgradeHttps(withAudio[0].previewUrl);
}

async function resolvePreviewUrl(song) {
  if (previewCache.has(song.id)) {
    return previewCache.get(song.id);
  }

  const errors = [];
  const primaryTerm = song.itunesQuery || `${song.songTitle} ${song.movie}`;

  // Step 1: Try iTunes fetch (fast, works even when <script> JSONP is blocked by CSP)
  const fetchRes = await queryItunesFetch(primaryTerm, 'IN');
  let url = pickBestPreview(fetchRes.results, song);
  if (fetchRes.error) errors.push(fetchRes.error);

  // If fetch worked (no transport error) but primary term had no match, try broader songTitle search
  if (!url && !fetchRes.error) {
    const broadFetch = await queryItunesFetch(song.songTitle, 'IN');
    url = pickBestPreview(broadFetch.results, song);
    if (!url) {
      const usFetch = await queryItunesFetch(`${song.songTitle} ${song.movie}`, 'US');
      url = pickBestPreview(usFetch.results, song);
    }
  }

  // Step 2: If fetch failed (e.g., CORS), try iTunes JSONP
  if (!url && fetchRes.error) {
    const jsonpRes = await queryItunesJsonp(primaryTerm, 'IN');
    url = pickBestPreview(jsonpRes.results, song);
    if (jsonpRes.error) errors.push(jsonpRes.error);

    if (!url && !jsonpRes.error) {
      const broadJsonp = await queryItunesJsonp(song.songTitle, 'IN');
      url = pickBestPreview(broadJsonp.results, song);
      if (!url) {
        const usJsonp = await queryItunesJsonp(`${song.songTitle} ${song.movie}`, 'US');
        url = pickBestPreview(usJsonp.results, song);
      }
    }
  }

  // Step 3: Fallback to Deezer JSONP (independent catalog with 30s MP3 previews)
  if (!url) {
    const deezerRes = await queryDeezerJsonp(`${song.songTitle} ${song.movie}`);
    url = pickBestPreview(deezerRes.results, song);
    if (deezerRes.error) errors.push(deezerRes.error);
    if (!url && !deezerRes.error) {
      const broadDeezer = await queryDeezerJsonp(song.songTitle);
      url = pickBestPreview(broadDeezer.results, song);
    }
  }

  if (url) {
    const resolved = { url, reason: null };
    previewCache.set(song.id, resolved);
    return resolved;
  }

  const reason = errors.length > 0 ? errors.join(' · ') : 'No preview clip found in catalog';
  return { url: null, reason };
}

function getSongVerdict(accuracy) {
  if (accuracy >= 90) {
    return {
      title: 'Golden Ear',
      sub: 'Instant recognition! You know Tollywood soundtracks inside out.',
    };
  }
  if (accuracy >= 75) {
    return {
      title: 'Chartbuster Fan',
      sub: 'Sharp ears across eras — a true Telugu music buff.',
    };
  }
  if (accuracy >= 50) {
    return {
      title: 'Melody Buff',
      sub: 'Solid rhythm! Play another quick burst to nail more Clue 1 hits.',
    };
  }
  return {
    title: 'Soundcheck Warmup',
    sub: 'Nice warm-up — queue up another 5-song burst and build your ear.',
  };
}

export function createGuessTheSong({ container, onBackToHub, onStateChange }) {
  const config = {
    era: 'all',
    length: 5,
    silentMode: false,
  };

  let phase = 'lobby'; // lobby | playing | results
  let showCustomize = false;
  let showReview = false;
  let rounds = [];
  let currentIndex = 0;
  let clueLevel = 1; // 1 | 2 | 3
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let correctCount = 0;
  let firstClueHits = 0;
  let roundDone = false;
  let roundWon = false;
  let wrongGuesses = [];
  let reviewLog = [];
  let lastResult = null;

  // Searchable dropdown state
  let searchQuery = '';
  let dropdownOpen = false;
  let highlightedIdx = 0;

  // Reusable audio element
  let sharedAudio = null;
  let audioStatus = 'idle'; // idle | loading | ready | unavailable | silent
  let audioErrorReason = '';
  let isPlayingAudio = false;
  let autoplayBlocked = false;
  let audioProgressPct = 0;
  let audioLoadToken = 0;
  let lyricManuallyShown = false;

  // Floating +score state
  let activeScorePop = null;
  let scorePopTimer = null;

  function clearScoreFloat() {
    if (scorePopTimer) {
      clearTimeout(scorePopTimer);
      scorePopTimer = null;
    }
    if (activeScorePop && activeScorePop.parentNode) {
      activeScorePop.parentNode.removeChild(activeScorePop);
    }
    activeScorePop = null;
  }

  function showScoreFloat(earned) {
    clearScoreFloat();
    if (!earned || earned <= 0) return;

    const pop = document.createElement('div');
    pop.className = 'score-float-pop correct';
    pop.setAttribute('aria-hidden', 'true');
    const sub = clueLevel === 1 ? `<span class="score-float-sub">Clue 1 Hit</span>` : '';
    pop.innerHTML = `<span class="score-float-value">+${earned} pts</span>${sub}`;

    document.body.appendChild(pop);
    activeScorePop = pop;
    pop.addEventListener('animationend', () => {
      if (activeScorePop === pop) clearScoreFloat();
    });
    scorePopTimer = setTimeout(() => {
      if (activeScorePop === pop) clearScoreFloat();
    }, 1200);
  }

  function getMaxClipSeconds() {
    if (roundDone) return 30;
    const clue = SONG_CLUE_CONFIG[clueLevel - 1] || SONG_CLUE_CONFIG[0];
    return clue.durationSec;
  }

  function ensureAudioElement() {
    if (sharedAudio) return sharedAudio;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.addEventListener('timeupdate', () => {
      const maxSec = getMaxClipSeconds();
      if (audio.currentTime >= maxSec) {
        audio.pause();
        audio.currentTime = 0;
        isPlayingAudio = false;
        audioProgressPct = 100;
        syncAudioUI();
        setTimeout(() => {
          if (!isPlayingAudio) {
            audioProgressPct = 0;
            syncAudioUI();
          }
        }, 300);
        return;
      }
      audioProgressPct = (audio.currentTime / maxSec) * 100;
      syncAudioUI();
    });
    audio.addEventListener('ended', () => {
      isPlayingAudio = false;
      audioProgressPct = 0;
      syncAudioUI();
    });
    audio.addEventListener('error', () => {
      if (audio.src && audioStatus === 'ready') {
        const code = audio.error ? audio.error.code : 0;
        const labels = {
          1: 'aborted',
          2: 'network blocked',
          3: 'decode error',
          4: 'source blocked/unsupported',
        };
        audioErrorReason = `Audio playback error (${labels[code] || `code ${code}`})`;
        audioStatus = 'unavailable';
        isPlayingAudio = false;
        renderPlaying();
      }
    });
    sharedAudio = audio;
    return audio;
  }

  function stopAudio(resetSrc = false) {
    if (sharedAudio) {
      try {
        sharedAudio.pause();
        if (resetSrc) {
          sharedAudio.removeAttribute('src');
          sharedAudio.load();
        }
      } catch {
        // Ignore cleanup errors
      }
    }
    isPlayingAudio = false;
    audioProgressPct = 0;
  }

  function syncAudioUI() {
    const btn = container.querySelector('#btn-audio-play');
    const fill = container.querySelector('#audio-progress-fill');
    const label = container.querySelector('#audio-time-label');
    const eq = container.querySelector('#audio-eq');
    const maxSec = getMaxClipSeconds();

    if (btn) {
      btn.setAttribute('aria-label', isPlayingAudio ? 'Pause song' : 'Play song');
      btn.classList.toggle('playing', isPlayingAudio);
      btn.classList.toggle('needs-play', !isPlayingAudio && autoplayBlocked);
      btn.innerHTML = isPlayingAudio
        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
    }
    if (eq) {
      eq.classList.toggle('active', isPlayingAudio);
    }
    if (fill) {
      fill.style.width = `${Math.min(100, Math.max(0, audioProgressPct))}%`;
    }
    if (label) {
      const cur = sharedAudio ? Math.min(maxSec, sharedAudio.currentTime || 0) : 0;
      label.textContent = `${Math.floor(cur)}s / ${maxSec}s`;
    }
  }

  function toggleAudioPlayback(forceRestart = false) {
    if (!sharedAudio || audioStatus !== 'ready') return;
    if (isPlayingAudio && !forceRestart) {
      sharedAudio.pause();
      isPlayingAudio = false;
      syncAudioUI();
      return;
    }

    const maxSec = getMaxClipSeconds();
    if (forceRestart || sharedAudio.currentTime >= maxSec - 0.15) {
      sharedAudio.currentTime = 0;
    }

    const playPromise = sharedAudio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          autoplayBlocked = false;
          isPlayingAudio = true;
          syncAudioUI();
        })
        .catch(() => {
          autoplayBlocked = true;
          isPlayingAudio = false;
          syncAudioUI();
        });
    } else {
      autoplayBlocked = false;
      isPlayingAudio = true;
      syncAudioUI();
    }
  }

  function getFilteredMovies(query) {
    const blocked = new Set(wrongGuesses.map(normalizeText));
    const available = ALL_MOVIES.filter((title) => !blocked.has(normalizeText(title)));
    const q = normalizeText(query);
    if (!q) return available;

    const starts = [];
    const contains = [];
    for (const title of available) {
      const norm = normalizeText(title);
      if (norm.startsWith(q)) starts.push(title);
      else if (norm.includes(q)) contains.push(title);
    }
    return [...starts, ...contains];
  }

  function findExactMovieMatch(query) {
    const q = normalizeText(query);
    if (!q) return null;
    return ALL_MOVIES.find((title) => normalizeText(title) === q) || null;
  }

  function handleGlobalClick(e) {
    if (phase !== 'playing' || !dropdownOpen) return;
    const combo = container.querySelector('.movie-combo');
    if (combo && !combo.contains(e.target)) {
      dropdownOpen = false;
      updateDropdownDOM();
    }
  }

  function handleGlobalKeyDown(e) {
    if (phase !== 'playing') return;
    const isInput = e.target && e.target.id === 'movie-search-input';
    if (roundDone && e.key === 'Enter') {
      e.preventDefault();
      advanceSong();
      return;
    }
    if (!isInput && e.key === ' ' && audioStatus === 'ready') {
      e.preventDefault();
      toggleAudioPlayback();
    }
  }

  document.addEventListener('click', handleGlobalClick);
  window.addEventListener('keydown', handleGlobalKeyDown);

  function startRound() {
    playClick();
    ensureAudioElement();

    const { pool } = getFilteredSongPool(config.era);
    const count = Math.min(config.length, pool.length);
    rounds = pool.slice(0, count);

    phase = 'playing';
    currentIndex = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    correctCount = 0;
    firstClueHits = 0;
    reviewLog = [];
    lastResult = null;
    showReview = false;

    loadSong();
  }

  async function resolveAndAttachSongAudio(song, token) {
    const { url, reason } = await resolvePreviewUrl(song);
    if (token !== audioLoadToken || phase !== 'playing') return;

    if (url) {
      audioErrorReason = '';
      const audio = ensureAudioElement();
      audio.src = url;
      audio.load();
      audioStatus = 'ready';
      renderPlaying();
      toggleAudioPlayback(true);

      // Prefetch next song quietly after current song succeeds
      if (currentIndex + 1 < rounds.length) {
        resolvePreviewUrl(rounds[currentIndex + 1]);
      }
    } else {
      audioErrorReason = reason || 'Audio preview unavailable';
      audioStatus = 'unavailable';
      renderPlaying();
    }
  }

  async function loadSong() {
    stopAudio();
    clearScoreFloat();
    clueLevel = 1;
    roundDone = false;
    roundWon = false;
    autoplayBlocked = false;
    audioErrorReason = '';
    wrongGuesses = [];
    searchQuery = '';
    dropdownOpen = false;
    highlightedIdx = 0;
    lyricManuallyShown = false;

    const song = rounds[currentIndex];
    const token = ++audioLoadToken;

    if (config.silentMode) {
      audioStatus = 'silent';
      renderPlaying();
      return;
    }

    audioStatus = 'loading';
    renderPlaying();
    await resolveAndAttachSongAudio(song, token);
  }

  async function retryCurrentSongAudio() {
    const song = rounds[currentIndex];
    if (!song || phase !== 'playing') return;
    playClick();
    previewCache.delete(song.id);
    const token = ++audioLoadToken;
    audioStatus = 'loading';
    audioErrorReason = '';
    renderPlaying();
    await resolveAndAttachSongAudio(song, token);
  }

  function revealNextClueOrGiveUp() {
    if (roundDone) return;
    playClick();
    if (clueLevel < 3) {
      clueLevel += 1;
      dropdownOpen = false;
      renderPlaying();
      if (audioStatus === 'ready') {
        toggleAudioPlayback(true);
      }
    } else {
      finishSingleSong(false, 'Skipped');
    }
  }

  function submitMovieGuess(rawMovie) {
    if (roundDone) return;
    const matched = findExactMovieMatch(rawMovie);
    if (!matched) return;
    if (wrongGuesses.some((g) => normalizeText(g) === normalizeText(matched))) return;

    const song = rounds[currentIndex];
    const isRight = normalizeText(matched) === normalizeText(song.movie);

    if (isRight) {
      finishSingleSong(true, matched);
    } else {
      playWrong();
      wrongGuesses.push(matched);
      searchQuery = '';
      dropdownOpen = false;
      highlightedIdx = 0;

      if (clueLevel < 3) {
        clueLevel += 1;
        renderPlaying();
        if (audioStatus === 'ready') {
          toggleAudioPlayback(true);
        }
      } else {
        finishSingleSong(false, matched);
      }
    }
  }

  function finishSingleSong(won, finalGuess) {
    roundDone = true;
    roundWon = won;
    dropdownOpen = false;

    const song = rounds[currentIndex];
    const clueCfg = SONG_CLUE_CONFIG[clueLevel - 1] || SONG_CLUE_CONFIG[0];
    let earned = 0;

    if (won) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      if (clueLevel === 1) firstClueHits += 1;
      earned = clueCfg.points; // Simple fixed points: 100 / 50 / 10
      score += earned;
      playCorrect(streak);
    } else {
      streak = 0;
      playWrong();
    }

    reviewLog.push({
      songTitle: song.songTitle,
      movie: song.movie,
      year: song.year,
      composer: song.composer,
      chosen: finalGuess,
      status: won ? 'ok' : 'miss',
      clueUsed: clueLevel,
      earned,
    });

    renderPlaying();
    if (won) showScoreFloat(earned);
  }

  function advanceSong() {
    playClick();
    if (currentIndex + 1 < rounds.length) {
      currentIndex += 1;
      loadSong();
    } else {
      finishRound();
    }
  }

  function finishRound() {
    stopAudio();
    clearScoreFloat();
    phase = 'results';

    const total = rounds.length;
    const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    markSongsSeen(
      rounds.map((s) => s.id),
      Math.max(40, TOLLYWOOD_SONGS.length - 10)
    );

    const recorded = recordSongGameResult({
      score,
      accuracy,
      era: config.era,
      correct: correctCount,
      total,
      bestStreak,
      firstClueHits,
    });

    lastResult = {
      ...recorded,
      accuracy,
      total,
    };

    if (accuracy >= 60) playFanfare();
    if (onStateChange) onStateChange(recorded.state);
    renderResults();
  }

  function getLobbySummary() {
    return `${config.length} songs · ${config.silentMode ? 'Lyrics only' : 'Audio clips'}`;
  }

  function renderLobby() {
    stopAudio();
    clearScoreFloat();
    phase = 'lobby';
    showReview = false;
    const { pool } = getFilteredSongPool(config.era);
    const available = pool.length;
    const effectiveLen = Math.min(config.length, available);

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card lobby-card">
          <div class="lobby-header">
            <h1>Guess the Song</h1>
            <button type="button" class="text-action" id="btn-song-back">← Hub</button>
          </div>

          <div class="mode-segment mode-segment-4" role="radiogroup" aria-label="Era">
            ${Object.entries(ERA_LABELS)
              .map(
                ([key, label]) => `
              <button
                type="button"
                class="mode-seg-btn ${config.era === key ? 'selected' : ''}"
                data-song-era="${key}"
                aria-pressed="${config.era === key}"
              >
                ${escapeSongHtml(key === 'all' ? 'All' : label)}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="lobby-summary-row">
            <span class="lobby-summary-text">${escapeSongHtml(getLobbySummary())}</span>
            <button type="button" class="text-action" id="btn-song-customize" aria-expanded="${showCustomize}">
              ${showCustomize ? 'Hide options ▴' : 'Customize ▾'}
            </button>
          </div>

          ${
            showCustomize
              ? `
            <div class="customize-drawer">
              <div class="config-row-2">
                <div class="config-group">
                  <span class="config-label">Songs</span>
                  <div class="pill-selector">
                    ${[5, 8, 10]
                      .map(
                        (len) => `
                      <button type="button" class="choice-pill ${config.length === len ? 'selected' : ''}" data-song-len="${len}">${len}</button>
                    `
                      )
                      .join('')}
                  </div>
                </div>

                <div class="config-group">
                  <span class="config-label">Clue Mode</span>
                  <div class="pill-selector">
                    <button type="button" class="choice-pill ${!config.silentMode ? 'selected' : ''}" data-song-audio="on">Audio</button>
                    <button type="button" class="choice-pill ${config.silentMode ? 'selected' : ''}" data-song-audio="off">Lyrics Only</button>
                  </div>
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="lobby-cta">
            <button type="button" class="btn btn-primary btn-block" id="btn-start-song" ${available === 0 ? 'disabled' : ''}>
              Start Round
            </button>
            <div class="lobby-hint">Clue 1: 100 · Clue 2: 50 · Clue 3: 10 · ${effectiveLen} of ${available} songs</div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-song-back').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-song-customize').addEventListener('click', () => {
      playClick();
      showCustomize = !showCustomize;
      renderLobby();
    });

    container.querySelectorAll('[data-song-era]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.era = btn.dataset.songEra;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-song-len]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.length = Number(btn.dataset.songLen);
        renderLobby();
      });
    });

    container.querySelectorAll('[data-song-audio]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.silentMode = btn.dataset.songAudio === 'off';
        renderLobby();
      });
    });

    container.querySelector('#btn-start-song').addEventListener('click', startRound);
  }

  function updateDropdownDOM(scrollToActive = false) {
    const listEl = container.querySelector('#movie-dropdown-list');
    const submitBtn = container.querySelector('#btn-submit-guess');
    if (submitBtn) {
      submitBtn.disabled = !findExactMovieMatch(searchQuery);
    }
    if (!listEl) return;

    if (!dropdownOpen) {
      listEl.hidden = true;
      return;
    }

    const matches = getFilteredMovies(searchQuery);
    if (highlightedIdx >= matches.length) highlightedIdx = Math.max(0, matches.length - 1);

    listEl.hidden = false;
    if (matches.length === 0) {
      listEl.innerHTML = `<div class="movie-dropdown-empty">No matching movies found</div>`;
      return;
    }

    listEl.innerHTML = matches
      .map(
        (title, idx) => `
      <button
        type="button"
        class="movie-option ${idx === highlightedIdx ? 'highlighted' : ''}"
        data-movie-pick="${escapeSongHtml(title)}"
      >
        ${escapeSongHtml(title)}
      </button>
    `
      )
      .join('');

    listEl.querySelectorAll('[data-movie-pick]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        searchQuery = btn.dataset.moviePick;
        dropdownOpen = false;
        const inputEl = container.querySelector('#movie-search-input');
        if (inputEl) inputEl.value = searchQuery;
        updateDropdownDOM();
      });
    });

    if (scrollToActive) {
      const activeOpt = listEl.querySelector('.movie-option.highlighted');
      if (activeOpt && typeof activeOpt.scrollIntoView === 'function') {
        activeOpt.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function renderPlaying() {
    const prevInput = document.activeElement && document.activeElement.id === 'movie-search-input'
      ? document.activeElement
      : null;
    const prevSelStart = prevInput ? prevInput.selectionStart : null;
    const prevSelEnd = prevInput ? prevInput.selectionEnd : null;

    const song = rounds[currentIndex];
    const clueCfg = SONG_CLUE_CONFIG[clueLevel - 1] || SONG_CLUE_CONFIG[0];
    const nextClue = SONG_CLUE_CONFIG[clueLevel] || null;
    const roundPct = Math.round(((currentIndex + (roundDone ? 1 : 0)) / rounds.length) * 100);
    const maxSec = getMaxClipSeconds();
    const showLyric =
      audioStatus === 'silent' ||
      audioStatus === 'unavailable' ||
      lyricManuallyShown ||
      clueLevel >= 2 ||
      roundDone;

    const hints = [];
    if (clueLevel >= 2 || roundDone) {
      hints.push(`Music: ${song.composer}`);
    }
    if (clueLevel >= 3 || roundDone) {
      hints.push(`${song.lead} · ${song.year}`);
    }

    const canSubmit = !roundDone && Boolean(findExactMovieMatch(searchQuery));

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="stage-wrap">
          <div class="quiz-hud">
            <span class="hud-progress">${currentIndex + 1} / ${rounds.length}</span>
            <div class="hud-group">
              <span class="hud-score">${score.toLocaleString()} pts</span>
            </div>
          </div>

          <div class="timer-track">
            <div class="timer-fill" style="width: ${roundPct}%"></div>
          </div>

          <div class="song-deck">
            <div class="song-deck-top">
              <span class="song-clue-tag">
                ${
                  roundDone
                    ? `♪ ${escapeSongHtml(song.songTitle)} (${song.year})`
                    : `Clue ${clueLevel} of 3 · ${clueCfg.points} pts`
                }
              </span>
            </div>

            ${
              audioStatus === 'ready'
                ? `
              <div class="audio-bar">
                <button type="button" class="audio-play-btn ${isPlayingAudio ? 'playing' : ''}" id="btn-audio-play" aria-label="${isPlayingAudio ? 'Pause song' : 'Play song'}">
                  ${
                    isPlayingAudio
                      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
                      : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`
                  }
                </button>
                <div class="eq-bars ${isPlayingAudio ? 'active' : ''}" id="audio-eq" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
                <div class="audio-scrubber">
                  <div class="audio-scrubber-fill" id="audio-progress-fill" style="width: ${audioProgressPct}%"></div>
                </div>
                <span class="audio-time" id="audio-time-label">0s / ${maxSec}s</span>
              </div>
            `
                : audioStatus === 'loading'
                  ? `<div class="audio-status-line">Loading song clip…</div>`
                  : audioStatus === 'unavailable'
                    ? `
                  <div class="audio-status-row">
                    <span class="audio-status-line">
                      Audio unavailable${audioErrorReason ? ` (${escapeSongHtml(audioErrorReason)})` : ''} — lyric clue shown below
                    </span>
                    <button type="button" class="text-action" id="btn-retry-audio">Retry audio</button>
                  </div>
                `
                    : ''
            }

            ${
              showLyric
                ? `<blockquote class="song-lyric-line">“${escapeSongHtml(song.lyricHook)}”</blockquote>`
                : !roundDone && audioStatus === 'ready'
                  ? `<button type="button" class="text-action muted" id="btn-show-lyric" style="margin-top:10px;">Can’t hear audio? Show lyric</button>`
                  : ''
            }

            ${
              hints.length > 0
                ? `<div class="song-hints-row">${hints.map((h) => `<span>${escapeSongHtml(h)}</span>`).join('<span>·</span>')}</div>`
                : ''
            }
          </div>

          ${
            roundDone
              ? `
            <div class="song-reveal-banner ${roundWon ? 'correct' : 'wrong'}">
              <div class="song-reveal-label">${roundWon ? 'Correct movie' : 'The movie was'}</div>
              <div class="song-reveal-movie">${escapeSongHtml(song.movie)}</div>
            </div>
          `
              : `
            <h2 class="question-text song-prompt">Which movie is this song from?</h2>

            <div class="movie-combo">
              <div class="movie-combo-bar">
                <input
                  type="text"
                  id="movie-search-input"
                  class="movie-combo-input"
                  value="${escapeSongHtml(searchQuery)}"
                  placeholder="Type or pick a movie…"
                  autocomplete="off"
                  spellcheck="false"
                  aria-label="Search and select a Telugu movie"
                />
                <button type="button" class="movie-combo-chevron" id="btn-toggle-dropdown" aria-label="Toggle movie list">▾</button>
                <button type="button" class="btn btn-primary movie-submit-btn" id="btn-submit-guess" ${canSubmit ? '' : 'disabled'}>
                  Guess
                </button>
                <button
                  type="button"
                  class="btn btn-secondary movie-clue-btn"
                  id="btn-next-clue"
                  title="${nextClue ? `Unlock Clue ${nextClue.level} (${nextClue.points} pts)` : 'Reveal the movie'}"
                >
                  ${nextClue ? `Clue (${nextClue.points})` : 'Give Up'}
                </button>
              </div>
              <div class="movie-dropdown" id="movie-dropdown-list" hidden role="listbox"></div>
            </div>

            ${
              wrongGuesses.length > 0
                ? `
              <div class="wrong-guesses-row">
                ${wrongGuesses
                  .map((g) => `<span class="guess-chip">✕ ${escapeSongHtml(g)}</span>`)
                  .join('')}
              </div>
            `
                : ''
            }
          `
          }

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button type="button" class="text-action muted" id="btn-song-quit">Quit</button>
            </div>
            ${
              roundDone
                ? `
              <button type="button" class="btn btn-primary" id="btn-song-next">
                ${currentIndex + 1 < rounds.length ? 'Next →' : 'Results →'}
              </button>
            `
                : ''
            }
          </div>
        </div>
      </div>
    `;

    const playBtn = container.querySelector('#btn-audio-play');
    if (playBtn) {
      playBtn.addEventListener('click', () => toggleAudioPlayback());
    }

    const retryBtn = container.querySelector('#btn-retry-audio');
    if (retryBtn) {
      retryBtn.addEventListener('click', retryCurrentSongAudio);
    }

    const nextClueBtn = container.querySelector('#btn-next-clue');
    if (nextClueBtn) nextClueBtn.addEventListener('click', revealNextClueOrGiveUp);

    const showLyricBtn = container.querySelector('#btn-show-lyric');
    if (showLyricBtn) {
      showLyricBtn.addEventListener('click', () => {
        playClick();
        lyricManuallyShown = true;
        renderPlaying();
      });
    }

    const inputEl = container.querySelector('#movie-search-input');
    const chevronBtn = container.querySelector('#btn-toggle-dropdown');
    const submitBtn = container.querySelector('#btn-submit-guess');

    if (inputEl) {
      inputEl.addEventListener('focus', () => {
        dropdownOpen = true;
        updateDropdownDOM();
      });
      inputEl.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        dropdownOpen = true;
        highlightedIdx = 0;
        updateDropdownDOM();
      });
      inputEl.addEventListener('keydown', (e) => {
        const matches = getFilteredMovies(searchQuery);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          dropdownOpen = true;
          if (matches.length > 0) {
            highlightedIdx = (highlightedIdx + 1) % matches.length;
          }
          updateDropdownDOM(true);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          dropdownOpen = true;
          if (matches.length > 0) {
            highlightedIdx = (highlightedIdx - 1 + matches.length) % matches.length;
          }
          updateDropdownDOM(true);
        } else if (e.key === 'Escape') {
          dropdownOpen = false;
          updateDropdownDOM();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const exact = findExactMovieMatch(searchQuery);
          if (exact) {
            submitMovieGuess(exact);
          } else if (dropdownOpen && matches[highlightedIdx]) {
            searchQuery = matches[highlightedIdx];
            inputEl.value = searchQuery;
            dropdownOpen = false;
            updateDropdownDOM();
          }
        }
      });
    }

    if (chevronBtn) {
      chevronBtn.addEventListener('click', () => {
        dropdownOpen = !dropdownOpen;
        updateDropdownDOM();
        if (dropdownOpen && inputEl) inputEl.focus();
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', () => submitMovieGuess(searchQuery));
    }

    const quitBtn = container.querySelector('#btn-song-quit');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        stopAudio(true);
        renderLobby();
      });
    }

    const nextBtn = container.querySelector('#btn-song-next');
    if (nextBtn) nextBtn.addEventListener('click', advanceSong);

    if (prevInput && inputEl && !roundDone) {
      inputEl.focus();
      if (typeof prevSelStart === 'number' && typeof prevSelEnd === 'number') {
        try {
          inputEl.setSelectionRange(prevSelStart, prevSelEnd);
        } catch {
          // Ignore selection errors
        }
      }
    }

    if (dropdownOpen) updateDropdownDOM();
    syncAudioUI();
  }

  function renderResults() {
    const { accuracy, total, newlyUnlocked } = lastResult;
    const verdict = getSongVerdict(accuracy);
    const maxScore = total * 100;

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card">
          <div class="verdict-banner">
            <div class="eyebrow-label">Guess the Song · ${escapeSongHtml(ERA_LABELS[config.era] || config.era)}</div>
            <h1 class="verdict-title">${escapeSongHtml(verdict.title)}</h1>
            <p class="verdict-sub">${escapeSongHtml(verdict.sub)}</p>
          </div>

          <div class="result-metrics">
            <div class="stat-tile highlight">
              <div class="stat-label">Score</div>
              <div class="stat-value">${score} / ${maxScore}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Correct</div>
              <div class="stat-value">${correctCount} / ${total}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Clue 1 Hits</div>
              <div class="stat-value">${firstClueHits}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Accuracy</div>
              <div class="stat-value">${accuracy}%</div>
            </div>
          </div>

          ${
            newlyUnlocked.length > 0
              ? `
            <div class="new-badges-banner">
              <h3>Badges Unlocked</h3>
              <div class="unlocked-row">
                ${newlyUnlocked
                  .map((b) => `<span class="badge-pill">${b.icon} ${escapeSongHtml(b.name)}</span>`)
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <button type="button" class="review-toggle-btn" id="btn-song-review" aria-expanded="${showReview}">
            <span>Tracklist Review (${correctCount} / ${total} correct)</span>
            <span>${showReview ? '▴' : '▾'}</span>
          </button>

          ${
            showReview
              ? `
            <div class="review-list">
              ${reviewLog
                .map(
                  (item, i) => `
                <div class="review-item ${item.status}">
                  <div class="review-q">${i + 1}. ♪ ${escapeSongHtml(item.songTitle)} — ${escapeSongHtml(item.movie)} (${item.year})</div>
                  <div class="review-a">
                    ${escapeSongHtml(item.composer)} · Clue ${item.clueUsed}
                    ${item.status === 'ok' ? ` · +${item.earned} pts` : ` · Missed`}
                  </div>
                </div>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }

          <div class="lobby-footer">
            <button type="button" class="text-action" id="btn-song-res-hub">← Hub</button>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary" id="btn-song-res-settings">Settings</button>
              <button type="button" class="btn btn-primary" id="btn-song-res-replay">Play Again</button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-song-review').addEventListener('click', () => {
      playClick();
      showReview = !showReview;
      renderResults();
    });

    container.querySelector('#btn-song-res-hub').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-song-res-settings').addEventListener('click', () => {
      playClick();
      renderLobby();
    });

    container.querySelector('#btn-song-res-replay').addEventListener('click', startRound);
  }

  renderLobby();

  return {
    destroy() {
      audioLoadToken += 1;
      stopAudio(true);
      clearScoreFloat();
      document.removeEventListener('click', handleGlobalClick);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    },
  };
}
