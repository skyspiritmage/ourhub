// Guess the Song — Seamless 5-Stage Audio-First Telugu Movie Guessing Game
// Stage 1: 5s audio (5 pts) → Stage 2: +5s audio / 10s total (4 pts)
// → Stage 3: +5s audio / 15s total + Music Director (3 pts)
// → Stage 4: Hero clue (2 pts) → Stage 5: Lyrics clue (1 pt)
// Instant movie selection from 1,980+ Telugu films dropdown → 2s hold → auto-advance.

import { TOLLYWOOD_SONGS, SONG_CLUE_CONFIG } from '../data/tollywood-songs.js';
import { TOLLYWOOD_MOVIES } from '../data/tollywood-movies.js';
import { TOLLYWOOD_MOVIE_TITLES } from '../data/tollywood-movie-titles.js';
import { ERA_LABELS } from '../data/tollywood-questions.js';
import { resolvePreviewUrl, clearPreviewCache } from '../audio-resolver.js';
import { getActiveDraftSongs, getActiveDraftMovies } from '../dev-drafts.js';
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

const AUTO_ADVANCE_MS = 2000;
const DROPDOWN_BATCH_SIZE = 100;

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

function normalizeSongText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getAllActiveSongs() {
  return [...TOLLYWOOD_SONGS, ...getActiveDraftSongs()];
}

function buildAllMoviesList() {
  const map = new Map();
  // Priority 1: Song movie titles (ensures every song answer matches canonically)
  for (const s of getAllActiveSongs()) {
    const k = normalizeSongText(s.movie);
    if (k && !map.has(k)) map.set(k, s.movie.trim());
  }
  // Priority 2: Structured quiz catalog movies
  for (const m of TOLLYWOOD_MOVIES) {
    const k = normalizeSongText(m.title);
    if (k && !map.has(k)) map.set(k, m.title.trim());
  }
  // Priority 3: Locally staged dev draft movies
  for (const dm of getActiveDraftMovies()) {
    const title = typeof dm === 'string' ? dm : dm && dm.title;
    const k = normalizeSongText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  // Priority 4: 1,985+ master Telugu cinema list
  for (const title of TOLLYWOOD_MOVIE_TITLES) {
    const k = normalizeSongText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function getFilteredSongPool(era) {
  const allSongs = getAllActiveSongs();
  const base = allSongs.filter((s) => era === 'all' || s.era === era);
  const seenSet = new Set(getSeenSongIds());
  const unseen = shuffleSongs(base.filter((s) => !seenSet.has(s.id)));
  const seen = shuffleSongs(base.filter((s) => seenSet.has(s.id)));
  return {
    pool: [...unseen, ...seen],
    freshCount: unseen.length,
    totalCount: allSongs.length,
  };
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
      sub: 'Solid rhythm! Play another quick burst to nail more 5-second hits.',
    };
  }
  return {
    title: 'Soundcheck Warmup',
    sub: 'Nice warm-up — queue up another 5-song burst and sharpen your ear.',
  };
}

export function createGuessTheSong({ container, onBackToHub, onStateChange }) {
  const config = {
    era: 'all',
    length: 5,
    silentMode: false,
  };

  let allMovies = buildAllMoviesList();
  let phase = 'lobby'; // lobby | playing | results
  let showCustomize = false;
  let showReview = false;
  let rounds = [];
  let currentIndex = 0;
  let clueLevel = 1; // 1 | 2 | 3 | 4 | 5
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let correctCount = 0;
  let firstClueHits = 0;
  let roundDone = false;
  let roundWon = false;
  let lastPickedMovie = '';
  let lastEarnedPts = 0;
  let reviewLog = [];
  let lastResult = null;
  let itemStates = [];

  // Searchable dropdown state
  let searchQuery = '';
  let dropdownOpen = false;
  let highlightedIdx = 0;
  let dropdownRenderedCount = DROPDOWN_BATCH_SIZE;
  let currentMatches = [];

  // Reusable audio element
  let sharedAudio = null;
  let audioStatus = 'idle'; // idle | loading | ready | unavailable | silent
  let audioErrorReason = '';
  let isPlayingAudio = false;
  let autoplayBlocked = false;
  let audioProgressPct = 0;
  let audioLoadToken = 0;
  let lyricManuallyShown = false;

  // Floating +score celebration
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
    const unit = earned === 1 ? 'pt' : 'pts';
    const sub = clueLevel === 1 ? `<span class="score-float-sub">5-Second Hit</span>` : '';
    pop.innerHTML = `<span class="score-float-value">✓ +${earned} ${unit}</span>${sub}`;

    document.body.appendChild(pop);
    activeScorePop = pop;
    pop.addEventListener('animationend', () => {
      if (activeScorePop === pop) clearScoreFloat();
    });
    scorePopTimer = setTimeout(() => {
      if (activeScorePop === pop) clearScoreFloat();
    }, 1200);
  }

  function saveCurrentItemState() {
    if (!itemStates[currentIndex]) return;
    itemStates[currentIndex] = {
      ...itemStates[currentIndex],
      clueLevel,
      done: roundDone,
      won: roundWon,
      pickedMovie: lastPickedMovie,
      earnedPts: lastEarnedPts,
      searchQuery,
      lyricManuallyShown,
    };
  }

  function getAnsweredCount() {
    return itemStates.filter((st) => st.done).length;
  }

  function allItemsAnswered() {
    return itemStates.length > 0 && itemStates.every((st) => st.done);
  }

  function getNextTargetIndex() {
    if (currentIndex + 1 < rounds.length) return currentIndex + 1;
    return itemStates.findIndex((st) => !st.done);
  }

  function getClueConfig(level = clueLevel) {
    return SONG_CLUE_CONFIG[level - 1] || SONG_CLUE_CONFIG[0];
  }

  function getMaxClipSeconds() {
    if (roundDone) return 30;
    return getClueConfig().durationSec;
  }

  function ensureAudioElement() {
    if (sharedAudio) return sharedAudio;
    const audio = new Audio();
    audio.preload = 'auto';

    audio.addEventListener('timeupdate', () => {
      const maxSec = getMaxClipSeconds();
      if (!roundDone && audio.currentTime >= maxSec) {
        // Pause right at the boundary (5s / 10s / 15s) so unlocking +5s continues seamlessly!
        audio.pause();
        try {
          audio.currentTime = maxSec;
        } catch {
          // Ignore seek errors on some browsers
        }
        isPlayingAudio = false;
        audioProgressPct = 100;
        syncAudioUI();
        return;
      }
      audioProgressPct = maxSec > 0 ? Math.min(100, (audio.currentTime / maxSec) * 100) : 0;
      syncAudioUI();
    });

    audio.addEventListener('ended', () => {
      isPlayingAudio = false;
      audioProgressPct = 100;
      syncAudioUI();
    });

    audio.addEventListener('error', () => {
      if (audio.src && audioStatus === 'ready') {
        const failedSong = rounds[currentIndex];
        if (failedSong) clearPreviewCache(failedSong.id);
        isPlayingAudio = false;
        if (!roundDone && trySwapBrokenSong(audioAutoSkipCount)) {
          audioAutoSkipCount += 1;
          audioStatus = 'loading';
          audioErrorReason = '';
          const token = ++audioLoadToken;
          renderPlaying();
          resolveAndAttachSongAudio(rounds[currentIndex], token, audioAutoSkipCount);
          return;
        }
        const code = audio.error ? audio.error.code : 0;
        const labels = {
          1: 'aborted',
          2: 'network blocked',
          3: 'decode error',
          4: 'source blocked/unsupported',
        };
        audioErrorReason = `Audio playback error (${labels[code] || `code ${code}`})`;
        audioStatus = 'unavailable';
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

  function playAudioFromCurrentOrStart(forceRestart = false) {
    if (!sharedAudio || audioStatus !== 'ready') return;
    const maxSec = getMaxClipSeconds();

    if (forceRestart || sharedAudio.currentTime >= maxSec - 0.15) {
      try {
        sharedAudio.currentTime = 0;
      } catch {
        // Ignore seek errors
      }
      audioProgressPct = 0;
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

  function toggleAudioPlayback() {
    if (!sharedAudio || audioStatus !== 'ready') return;
    if (isPlayingAudio) {
      sharedAudio.pause();
      isPlayingAudio = false;
      syncAudioUI();
      return;
    }
    playAudioFromCurrentOrStart(false);
  }

  function getFilteredMovies(query) {
    const q = normalizeSongText(query);
    if (!q) return allMovies;

    const starts = [];
    const contains = [];
    for (const title of allMovies) {
      const norm = normalizeSongText(title);
      if (norm.startsWith(q)) starts.push(title);
      else if (norm.includes(q)) contains.push(title);
    }
    return [...starts, ...contains];
  }

  function findExactMovieMatch(query) {
    const q = normalizeSongText(query);
    if (!q) return null;
    return allMovies.find((title) => normalizeSongText(title) === q) || null;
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
      return;
    }
    if (!isInput && e.key === 'ArrowLeft' && currentIndex > 0) {
      e.preventDefault();
      goToSong(currentIndex - 1);
    } else if (!isInput && e.key === 'ArrowRight' && currentIndex + 1 < rounds.length) {
      e.preventDefault();
      goToSong(currentIndex + 1);
    }
  }

  document.addEventListener('click', handleGlobalClick);
  window.addEventListener('keydown', handleGlobalKeyDown);

  let backupPool = [];
  let audioAutoSkipCount = 0;

  function trySwapBrokenSong(skipAttempt) {
    if (roundDone || config.silentMode || backupPool.length === 0 || skipAttempt >= 6) return false;
    const roundMovies = new Set(rounds.map((r) => normalizeSongText(r.movie)));
    const distinctIdx = backupPool.findIndex((s) => !roundMovies.has(normalizeSongText(s.movie)));
    const replacement = distinctIdx >= 0 ? backupPool.splice(distinctIdx, 1)[0] : backupPool.shift();
    rounds[currentIndex] = replacement;
    clueLevel = 1;
    searchQuery = '';
    lyricManuallyShown = false;
    itemStates[currentIndex] = {
      clueLevel: 1,
      done: false,
      won: false,
      pickedMovie: '',
      earnedPts: 0,
      searchQuery: '',
      lyricManuallyShown: false,
    };
    return true;
  }

  function startRound() {
    playClick();
    allMovies = buildAllMoviesList();
    ensureAudioElement();

    const { pool } = getFilteredSongPool(config.era);
    const count = Math.min(config.length, pool.length);

    // Pick distinct movies for this round so the same movie never repeats within a round
    const chosen = [];
    const chosenMovies = new Set();
    const leftovers = [];
    for (const s of pool) {
      const mk = normalizeSongText(s.movie);
      if (chosen.length < count && !chosenMovies.has(mk)) {
        chosen.push(s);
        chosenMovies.add(mk);
      } else {
        leftovers.push(s);
      }
    }
    while (chosen.length < count && leftovers.length > 0) {
      chosen.push(leftovers.shift());
    }

    rounds = chosen;
    backupPool = leftovers;
    audioAutoSkipCount = 0;
    itemStates = rounds.map(() => ({
      clueLevel: 1,
      done: false,
      won: false,
      pickedMovie: '',
      earnedPts: 0,
      searchQuery: '',
      lyricManuallyShown: false,
    }));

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

  async function resolveAndAttachSongAudio(song, token, skipAttempt = 0) {
    const res = await resolvePreviewUrl(song);
    if (token !== audioLoadToken || phase !== 'playing') return;

    if (res.url) {
      audioAutoSkipCount = skipAttempt;
      audioErrorReason = '';
      const audio = ensureAudioElement();
      audio.src = res.url;
      audio.load();
      audioStatus = 'ready';
      markSongsSeen([song.id], Math.max(400, getAllActiveSongs().length - 15));
      renderPlaying();
      if (!roundDone) {
        playAudioFromCurrentOrStart(true);
      }

      // Prefetch next song quietly after current song succeeds
      if (currentIndex + 1 < rounds.length) {
        resolvePreviewUrl(rounds[currentIndex + 1]);
      }
      return;
    }

    // No playable preview returned — silently swap to next song unless network is completely blocked
    if (!res.networkBlocked && trySwapBrokenSong(skipAttempt)) {
      return resolveAndAttachSongAudio(rounds[currentIndex], token, skipAttempt + 1);
    }

    audioErrorReason = res.reason || 'Audio preview unavailable';
    audioStatus = 'unavailable';
    renderPlaying();
  }

  async function loadSong() {
    stopAudio();
    clearScoreFloat();
    const st = itemStates[currentIndex];
    clueLevel = st.clueLevel;
    roundDone = st.done;
    roundWon = st.won;
    lastPickedMovie = st.pickedMovie;
    lastEarnedPts = st.earnedPts;
    autoplayBlocked = false;
    audioErrorReason = '';
    searchQuery = st.searchQuery || '';
    dropdownOpen = false;
    highlightedIdx = 0;
    dropdownRenderedCount = DROPDOWN_BATCH_SIZE;
    lyricManuallyShown = Boolean(st.lyricManuallyShown);

    const song = rounds[currentIndex];
    const token = ++audioLoadToken;

    if (config.silentMode) {
      audioStatus = 'silent';
      markSongsSeen([song.id], Math.max(400, getAllActiveSongs().length - 15));
      renderPlaying();
      return;
    }

    audioStatus = 'loading';
    renderPlaying();
    await resolveAndAttachSongAudio(song, token);
  }

  function goToSong(targetIdx) {
    if (targetIdx < 0 || targetIdx >= rounds.length || targetIdx === currentIndex) return;
    playClick();
    saveCurrentItemState();
    currentIndex = targetIdx;
    loadSong();
  }

  async function retryCurrentSongAudio() {
    const song = rounds[currentIndex];
    if (!song || phase !== 'playing') return;
    playClick();
    clearPreviewCache(song.id);
    const token = ++audioLoadToken;
    audioStatus = 'loading';
    audioErrorReason = '';
    renderPlaying();
    await resolveAndAttachSongAudio(song, token);
  }

  // Seamlessly patches clue UI in place (no full DOM wipe, no audio restart!)
  function patchClueUI() {
    const song = rounds[currentIndex];
    const clueCfg = getClueConfig();
    const maxSec = getMaxClipSeconds();

    const tagEl = container.querySelector('#song-clue-tag');
    if (tagEl) {
      const unit = clueCfg.points === 1 ? 'pt' : 'pts';
      tagEl.textContent = `Stage ${clueLevel} of 5 · ${clueCfg.points} ${unit}`;
    }

    const pips = container.querySelectorAll('[data-clue-pip]');
    pips.forEach((pip) => {
      const lvl = Number(pip.dataset.cluePip);
      pip.classList.toggle('active', lvl <= clueLevel);
      pip.classList.toggle('current', lvl === clueLevel);
    });

    const nextClueBtn = container.querySelector('#btn-next-clue');
    if (nextClueBtn) {
      nextClueBtn.textContent = clueCfg.nextAction;
    }

    const hintsSlot = container.querySelector('#song-hints-slot');
    if (hintsSlot) {
      const hints = buildHintsArray(song);
      hintsSlot.innerHTML =
        hints.length > 0
          ? `<div class="song-hints-row">${hints
              .map((h) => `<span class="song-hint-pill">${escapeSongHtml(h)}</span>`)
              .join('')}</div>`
          : '';
    }

    const lyricSlot = container.querySelector('#song-lyric-slot');
    if (lyricSlot) {
      const showLyric = shouldShowLyric();
      if (showLyric) {
        lyricSlot.innerHTML = `<blockquote class="song-lyric-line">“${escapeSongHtml(song.lyricHook)}”</blockquote>`;
      }
    }

    // Update scrubber proportionally for the newly extended duration
    if (sharedAudio && audioStatus === 'ready') {
      audioProgressPct = maxSec > 0 ? Math.min(100, ((sharedAudio.currentTime || 0) / maxSec) * 100) : 0;
      syncAudioUI();
    }
  }

  function revealNextClueOrGiveUp() {
    if (roundDone) return;
    playClick();

    if (clueLevel < 5) {
      const prevMaxSec = getMaxClipSeconds();
      clueLevel += 1;
      saveCurrentItemState();
      const newMaxSec = getMaxClipSeconds();

      // Update UI seamlessly in place (keeps dropdown/input untouched and audio unbroken)
      patchClueUI();

      // If this clue expanded the audio clip (5s→10s or 10s→15s), continue seamlessly!
      if (audioStatus === 'ready' && sharedAudio && newMaxSec > prevMaxSec) {
        if (!isPlayingAudio) {
          // Resume right from the previous boundary (5s or 10s) without restarting from 0!
          playAudioFromCurrentOrStart(false);
        }
        // If already playing, do nothing — timeupdate now automatically lets it play up to newMaxSec!
      }
    } else {
      finishSingleSong(false, 'Gave up');
    }
  }

  function submitMovieGuess(rawMovie) {
    if (roundDone) return;
    const matched = findExactMovieMatch(rawMovie);
    if (!matched) return;

    const song = rounds[currentIndex];
    const isRight = normalizeSongText(matched) === normalizeSongText(song.movie);
    finishSingleSong(isRight, matched);
  }

  function finishSingleSong(won, finalGuess) {
    if (roundDone) return;
    roundDone = true;
    roundWon = won;
    lastPickedMovie = finalGuess;
    dropdownOpen = false;

    const clueCfg = getClueConfig();
    let earned = 0;

    if (won) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      if (clueLevel === 1) firstClueHits += 1;
      earned = clueCfg.points; // 5 / 4 / 3 / 2 / 1
      score += earned;
      playCorrect(streak);
    } else {
      streak = 0;
      playWrong();
    }
    lastEarnedPts = earned;
    saveCurrentItemState();

    renderPlaying();
    if (won) showScoreFloat(earned);
  }

  function advanceSong() {
    playClick();
    saveCurrentItemState();
    if (allItemsAnswered()) {
      finishRound();
      return;
    }
    const nextIdx = getNextTargetIndex();
    if (nextIdx !== -1 && nextIdx !== currentIndex) {
      currentIndex = nextIdx;
      loadSong();
    } else {
      finishRound();
    }
  }

  function finishRound() {
    stopAudio();
    clearScoreFloat();
    saveCurrentItemState();
    phase = 'results';

    reviewLog = rounds.map((song, idx) => {
      const st = itemStates[idx];
      return {
        songTitle: song.songTitle,
        movie: song.movie,
        year: song.year,
        composer: song.composer,
        chosen: st.done ? st.pickedMovie : 'Skipped',
        status: st.done ? (st.won ? 'ok' : 'miss') : 'skip',
        clueUsed: st.clueLevel,
        earned: st.earnedPts || 0,
      };
    });

    const total = rounds.length;
    const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    markSongsSeen(
      rounds.map((s) => s.id),
      Math.max(40, getAllActiveSongs().length - 10)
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

  function shouldShowLyric() {
    return (
      audioStatus === 'silent' ||
      audioStatus === 'unavailable' ||
      lyricManuallyShown ||
      clueLevel >= 5 ||
      roundDone
    );
  }

  function buildHintsArray(song) {
    const hints = [];
    if (clueLevel >= 3 || roundDone) {
      hints.push(`Music: ${song.composer}`);
    }
    if (clueLevel >= 4 || roundDone) {
      hints.push(`Hero: ${song.lead}`);
    }
    if (roundDone) {
      hints.push(`${song.year}`);
    }
    return hints;
  }

  function getLobbySummary() {
    return `${config.length} songs · ${config.silentMode ? 'Lyrics only' : 'Seamless 5s–15s audio'}`;
  }

  function renderLobby() {
    stopAudio();
    clearScoreFloat();
    phase = 'lobby';
    showReview = false;
    allMovies = buildAllMoviesList();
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
                    ${[5, 10, 20, 30]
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
            <div class="lobby-hint">5s (5 pts) · +5s (4) · +5s & Music (3) · Hero (2) · Lyrics (1) · ${effectiveLen} of ${available} songs</div>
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

  function renderDropdownItems(listEl, matches, startIdx, endIdx) {
    const frag = document.createDocumentFragment();
    for (let idx = startIdx; idx < endIdx && idx < matches.length; idx += 1) {
      const title = matches[idx];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `movie-option${idx === highlightedIdx ? ' highlighted' : ''}`;
      btn.dataset.moviePick = title;
      btn.dataset.movieIdx = String(idx);
      btn.textContent = title;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        // Instant selection — no Guess button needed!
        submitMovieGuess(title);
      });
      frag.appendChild(btn);
    }
    listEl.appendChild(frag);
  }

  function updateDropdownDOM(scrollToActive = false) {
    const listEl = container.querySelector('#movie-dropdown-list');
    if (!listEl) return;

    if (!dropdownOpen || roundDone) {
      listEl.hidden = true;
      return;
    }

    currentMatches = getFilteredMovies(searchQuery);
    if (highlightedIdx >= currentMatches.length) {
      highlightedIdx = Math.max(0, currentMatches.length - 1);
    }
    // Ensure highlighted index is within rendered window
    if (highlightedIdx >= dropdownRenderedCount) {
      dropdownRenderedCount = highlightedIdx + DROPDOWN_BATCH_SIZE;
    }

    listEl.hidden = false;
    listEl.innerHTML = '';

    if (currentMatches.length === 0) {
      listEl.innerHTML = `<div class="movie-dropdown-empty">No matching movies found</div>`;
      return;
    }

    const visibleCount = Math.min(currentMatches.length, dropdownRenderedCount);
    renderDropdownItems(listEl, currentMatches, 0, visibleCount);

    if (scrollToActive) {
      const activeOpt = listEl.querySelector('.movie-option.highlighted');
      if (activeOpt && typeof activeOpt.scrollIntoView === 'function') {
        activeOpt.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function renderPlaying() {
    const prevInput =
      document.activeElement && document.activeElement.id === 'movie-search-input'
        ? document.activeElement
        : null;
    const prevSelStart = prevInput ? prevInput.selectionStart : null;
    const prevSelEnd = prevInput ? prevInput.selectionEnd : null;

    const song = rounds[currentIndex];
    const clueCfg = getClueConfig();
    const answeredCount = getAnsweredCount();
    const roundPct = Math.round((answeredCount / rounds.length) * 100);
    const maxSec = getMaxClipSeconds();
    const showLyric = shouldShowLyric();
    const hints = buildHintsArray(song);
    const ptUnit = clueCfg.points === 1 ? 'pt' : 'pts';
    const allDone = allItemsAnswered();
    const isLast = currentIndex === rounds.length - 1;
    const primaryNextLabel = allDone
      ? 'See Results →'
      : isLast
        ? 'Finish Round →'
        : 'Next →';

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="stage-wrap">
          <div class="quiz-hud">
            <span class="hud-progress">${currentIndex + 1} / ${rounds.length}</span>
            <div class="hud-group">
              <span class="hud-score">${score} ${score === 1 ? 'pt' : 'pts'}</span>
            </div>
          </div>

          <div class="timer-track">
            <div class="timer-fill" style="width: ${roundPct}%"></div>
          </div>

          <div class="round-step-nav" aria-label="Question navigation">
            <button type="button" class="round-nav-btn" id="btn-song-prev" ${currentIndex === 0 ? 'disabled' : ''}>
              ← Prev
            </button>
            <div class="round-step-pills">
              ${rounds
                .map((_, idx) => {
                  const st = itemStates[idx];
                  const cls = st.done ? (st.won ? 'ok' : 'miss') : '';
                  const sym = st.done ? (st.won ? '✓' : '✗') : String(idx + 1);
                  return `<button type="button" class="round-step-pill ${cls} ${idx === currentIndex ? 'current' : ''}" data-song-jump="${idx}" aria-label="Go to song ${idx + 1}">${sym}</button>`;
                })
                .join('')}
            </div>
            <button type="button" class="round-nav-btn" id="btn-song-nav-next">
              ${isLast ? (allDone ? 'Results →' : 'Finish →') : 'Next →'}
            </button>
          </div>

          <div class="song-deck">
            <div class="song-deck-top">
              <span class="song-clue-tag" id="song-clue-tag">
                ${
                  roundDone
                    ? `♪ ${escapeSongHtml(song.songTitle)} (${song.year})`
                    : `Stage ${clueLevel} of 5 · ${clueCfg.points} ${ptUnit}`
                }
              </span>
              ${
                !roundDone
                  ? `
                <div class="clue-pips" aria-label="Clue stage ${clueLevel} of 5">
                  ${SONG_CLUE_CONFIG.map(
                    (c) => `
                    <span
                      class="clue-pip ${c.level <= clueLevel ? 'active' : ''} ${c.level === clueLevel ? 'current' : ''}"
                      data-clue-pip="${c.level}"
                      title="${escapeSongHtml(c.label)} (${c.points} pts)"
                    ></span>
                  `
                  ).join('')}
                </div>
              `
                  : ''
              }
            </div>

            ${
              audioStatus === 'ready'
                ? `
              <div class="audio-bar">
                <button type="button" class="audio-play-btn ${isPlayingAudio ? 'playing' : ''} ${!isPlayingAudio && autoplayBlocked ? 'needs-play' : ''}" id="btn-audio-play" aria-label="${isPlayingAudio ? 'Pause song' : 'Play song'}">
                  ${
                    isPlayingAudio
                      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
                      : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`
                  }
                </button>
                <div class="eq-bars ${isPlayingAudio ? 'active' : ''}" id="audio-eq" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
                <div class="audio-scrubber" id="audio-scrubber" role="slider" aria-label="Audio progress" tabindex="0">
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

            <div id="song-hints-slot">
              ${
                hints.length > 0
                  ? `<div class="song-hints-row">${hints
                      .map((h) => `<span class="song-hint-pill">${escapeSongHtml(h)}</span>`)
                      .join('')}</div>`
                  : ''
              }
            </div>

            <div id="song-lyric-slot">
              ${
                showLyric
                  ? `<blockquote class="song-lyric-line">“${escapeSongHtml(song.lyricHook)}”</blockquote>`
                  : !roundDone && audioStatus === 'ready'
                    ? `<button type="button" class="text-action muted" id="btn-show-lyric" style="margin-top:10px;">Can’t hear audio? Show lyric</button>`
                    : ''
              }
            </div>
          </div>

          ${
            roundDone
              ? `
            <div class="song-reveal-banner ${roundWon ? 'correct' : 'wrong'}">
              <div class="reveal-banner-row">
                <div class="reveal-banner-copy">
                  <div class="verdict-pill ${roundWon ? 'correct' : 'wrong'}">
                    ${
                      roundWon
                        ? `✓ That's Correct! · +${lastEarnedPts} ${lastEarnedPts === 1 ? 'pt' : 'pts'}`
                        : lastPickedMovie && lastPickedMovie !== 'Gave up'
                          ? '✗ Incorrect'
                          : 'Revealed'
                    }
                  </div>
                  ${
                    !roundWon && lastPickedMovie && lastPickedMovie !== 'Gave up'
                      ? `<div class="song-reveal-label">You picked ${escapeSongHtml(lastPickedMovie)} · Answer:</div>`
                      : ''
                  }
                  <div class="song-reveal-movie">${escapeSongHtml(song.movie)} (${song.year})</div>
                </div>
                <button type="button" class="btn btn-primary reveal-next-cta" id="btn-song-banner-next">
                  ${primaryNextLabel}
                </button>
              </div>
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
                <button
                  type="button"
                  class="btn btn-secondary movie-clue-btn"
                  id="btn-next-clue"
                >
                  ${escapeSongHtml(clueCfg.nextAction)}
                </button>
              </div>
              <div class="movie-dropdown" id="movie-dropdown-list" hidden role="listbox"></div>
            </div>
          `
          }

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button type="button" class="text-action muted" id="btn-song-quit">Quit</button>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              ${
                currentIndex > 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-song-foot-prev">← Prev</button>`
                  : ''
              }
              <button type="button" class="btn ${roundDone || allDone ? 'btn-primary' : 'btn-secondary'} btn-sm" id="btn-song-next">
                ${primaryNextLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-song-jump]').forEach((jumpBtn) => {
      jumpBtn.addEventListener('click', () => {
        goToSong(Number(jumpBtn.dataset.songJump));
      });
    });

    const prevBtn = container.querySelector('#btn-song-prev');
    if (prevBtn) prevBtn.addEventListener('click', () => goToSong(currentIndex - 1));

    const footPrevBtn = container.querySelector('#btn-song-foot-prev');
    if (footPrevBtn) footPrevBtn.addEventListener('click', () => goToSong(currentIndex - 1));

    const navNextBtn = container.querySelector('#btn-song-nav-next');
    if (navNextBtn) {
      navNextBtn.addEventListener('click', () => {
        if (isLast) finishRound();
        else goToSong(currentIndex + 1);
      });
    }

    const playBtn = container.querySelector('#btn-audio-play');
    if (playBtn) {
      playBtn.addEventListener('click', () => toggleAudioPlayback());
    }

    const scrubber = container.querySelector('#audio-scrubber');
    if (scrubber) {
      scrubber.addEventListener('click', (e) => {
        if (!sharedAudio || audioStatus !== 'ready') return;
        const rect = scrubber.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        const targetTime = ratio * getMaxClipSeconds();
        try {
          sharedAudio.currentTime = targetTime;
        } catch {
          // Ignore seek errors
        }
        audioProgressPct = ratio * 100;
        syncAudioUI();
      });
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
        saveCurrentItemState();
        patchClueUI();
      });
    }

    const inputEl = container.querySelector('#movie-search-input');
    const chevronBtn = container.querySelector('#btn-toggle-dropdown');
    const listEl = container.querySelector('#movie-dropdown-list');

    if (listEl) {
      // Lazy-append next batch of movies when scrolling near bottom
      listEl.addEventListener('scroll', () => {
        if (dropdownRenderedCount >= currentMatches.length) return;
        if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 80) {
          const prevCount = dropdownRenderedCount;
          dropdownRenderedCount = Math.min(
            currentMatches.length,
            dropdownRenderedCount + DROPDOWN_BATCH_SIZE
          );
          renderDropdownItems(listEl, currentMatches, prevCount, dropdownRenderedCount);
        }
      });
    }

    if (inputEl) {
      inputEl.addEventListener('focus', () => {
        dropdownOpen = true;
        dropdownRenderedCount = DROPDOWN_BATCH_SIZE;
        updateDropdownDOM();
      });
      inputEl.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        saveCurrentItemState();
        dropdownOpen = true;
        highlightedIdx = 0;
        dropdownRenderedCount = DROPDOWN_BATCH_SIZE;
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
            submitMovieGuess(matches[highlightedIdx]);
          }
        }
      });
    }

    if (chevronBtn) {
      chevronBtn.addEventListener('click', () => {
        dropdownOpen = !dropdownOpen;
        dropdownRenderedCount = DROPDOWN_BATCH_SIZE;
        updateDropdownDOM();
        if (dropdownOpen && inputEl) inputEl.focus();
      });
    }

    const quitBtn = container.querySelector('#btn-song-quit');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        stopAudio(true);
        renderLobby();
      });
    }

    const bannerNextBtn = container.querySelector('#btn-song-banner-next');
    if (bannerNextBtn) bannerNextBtn.addEventListener('click', advanceSong);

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
    const maxScore = total * 5;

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
              <div class="stat-label">5s Hits</div>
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
                    ${escapeSongHtml(item.composer)} · Stage ${item.clueUsed}
                    ${item.status === 'ok' ? ` · +${item.earned} ${item.earned === 1 ? 'pt' : 'pts'}` : ` · Missed${item.chosen && item.chosen !== 'Gave up' ? ` (picked ${escapeSongHtml(item.chosen)})` : ''}`}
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
