// Team Party Mode — Same-Screen Multi-Team Buzzer & Turn-Steal Engine
// Supports 2–4 teams across Party Mix, Guess the Song, Poster Blur, Poster Tiles, and Tollywood Quiz.
// Works 100% client-side on GitHub Pages with tactile Buzzers (tap + keyboard A/L/G/P),
// Verbal/Host or 3,087-movie Dropdown answering, Steal lockouts, and Prev/Next navigation.

import { TOLLYWOOD_POSTERS, POSTER_BLUR_CONFIG } from '../data/tollywood-posters.js';
import { TOLLYWOOD_SONGS, SONG_CLUE_CONFIG } from '../data/tollywood-songs.js';
import { TOLLYWOOD_QUESTIONS, ERA_LABELS } from '../data/tollywood-questions.js';
import { TOLLYWOOD_MOVIES } from '../data/tollywood-movies.js';
import { TOLLYWOOD_MOVIE_TITLES } from '../data/tollywood-movie-titles.js';
import { resolvePosterUrl, clearPosterCache, verifyImageLoads } from '../poster-resolver.js';
import { resolvePreviewUrl, clearPreviewCache } from '../audio-resolver.js';
import {
  getActiveDraftPosters,
  getActiveDraftSongs,
  getActiveDraftMovies,
} from '../dev-drafts.js';
import {
  getSeenPosterIds,
  markPostersSeen,
  getSeenTilePosterIds,
  markTilePostersSeen,
  getSeenSongIds,
  markSongsSeen,
  getSeenQuestionIds,
  markQuestionsSeen,
} from '../storage.js';
import {
  playClick,
  playCorrect,
  playWrong,
  playFanfare,
  playBuzzer,
} from '../sound.js';

const TEAM_NAMES_STORAGE_KEY = 'marquee_team_names_v2';
const TEAM_DROPDOWN_BATCH = 100;
const TEAM_TILE_MAX_OPENS = 5;

const TEAM_DEFAULTS = [
  { name: 'Team 1', color: 'blue', key: 'A' },
  { name: 'Team 2', color: 'orange', key: 'L' },
  { name: 'Team 3', color: 'green', key: 'G' },
  { name: 'Team 4', color: 'violet', key: 'P' },
];

const TEAM_GAME_MODES = [
  { id: 'party-mix', label: 'Party Mix', short: 'Mix', defaultStyle: 'buzzer' },
  { id: 'tollywood-beat-drop', label: 'Guess the Song', short: 'Songs', defaultStyle: 'buzzer' },
  { id: 'frame-by-frame', label: 'Poster Blur', short: 'Blur', defaultStyle: 'buzzer' },
  { id: 'poster-tiles', label: 'Poster Tiles', short: 'Tiles', defaultStyle: 'turns' },
  { id: 'tollywood-quiz', label: 'Tollywood Quiz', short: 'Quiz', defaultStyle: 'buzzer' },
];

function escapeTeamHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeTeamText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function shuffleTeamList(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function loadSavedTeamNames() {
  try {
    const raw = localStorage.getItem(TEAM_NAMES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length >= 4) {
      return parsed.slice(0, 4).map((n, i) => String(n || '').trim() || TEAM_DEFAULTS[i].name);
    }
  } catch {
    // Ignore storage errors
  }
  return TEAM_DEFAULTS.map((t) => t.name);
}

function saveTeamNames(names) {
  try {
    localStorage.setItem(TEAM_NAMES_STORAGE_KEY, JSON.stringify(names.slice(0, 4)));
  } catch {
    // Ignore storage errors
  }
}

function buildTeamMoviesList() {
  const map = new Map();
  for (const s of [...TOLLYWOOD_SONGS, ...getActiveDraftSongs()]) {
    const k = normalizeTeamText(s.movie);
    if (k && !map.has(k)) map.set(k, s.movie.trim());
  }
  for (const p of [...TOLLYWOOD_POSTERS, ...getActiveDraftPosters()]) {
    const k = normalizeTeamText(p.movie);
    if (k && !map.has(k)) map.set(k, p.movie.trim());
  }
  for (const m of TOLLYWOOD_MOVIES) {
    const k = normalizeTeamText(m.title);
    if (k && !map.has(k)) map.set(k, m.title.trim());
  }
  for (const dm of getActiveDraftMovies()) {
    const title = typeof dm === 'string' ? dm : dm && dm.title;
    const k = normalizeTeamText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  for (const title of TOLLYWOOD_MOVIE_TITLES) {
    const k = normalizeTeamText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function pointsForTeamTiles(openedCount) {
  if (openedCount <= 1) return 5;
  if (openedCount === 2) return 4;
  if (openedCount === 3) return 3;
  if (openedCount === 4) return 2;
  return 1;
}

function prepareTeamQuizOptions(q) {
  const indexed = q.options.map((text, idx) => ({
    text,
    isCorrect: idx === q.answer,
  }));
  const shuffled = shuffleTeamList(indexed);
  return {
    options: shuffled.map((o) => o.text),
    correctIdx: shuffled.findIndex((o) => o.isCorrect),
  };
}

export function createTeamParty({ container, onBackToHub, initialGame = 'party-mix' }) {
  const initialMeta =
    TEAM_GAME_MODES.find((m) => m.id === initialGame) || TEAM_GAME_MODES[0];

  const savedNames = loadSavedTeamNames();
  const config = {
    gameMode: initialMeta.id,
    teamCount: 2,
    teamNames: [...savedNames],
    playStyle: initialMeta.defaultStyle, // 'buzzer' | 'turns'
    answerMode: 'verbal', // 'verbal' | 'dropdown'
    roundsCount: 10,
    era: 'all',
    hideTitleRow: true,
  };

  let phase = 'lobby'; // lobby | playing | results
  let showCustomize = false;
  let showReview = false;
  let allMovies = buildTeamMoviesList();

  let teams = [];
  let itemStates = [];
  let currentIndex = 0;

  // Backup pools for silent auto-skip
  let songBackup = [];
  let posterBackup = [];
  let audioAutoSkipCount = 0;

  // Media load state for current item
  let posterStatus = 'idle'; // idle | loading | ready | unavailable
  let posterUrl = '';
  let posterErrorReason = '';
  let posterLoadToken = 0;

  let sharedAudio = null;
  let audioStatus = 'idle'; // idle | loading | ready | unavailable
  let audioErrorReason = '';
  let isPlayingAudio = false;
  let autoplayBlocked = false;
  let audioProgressPct = 0;
  let audioLoadToken = 0;

  // Dropdown state (when answerMode === 'dropdown')
  let dropdownOpen = false;
  let highlightedIdx = 0;
  let dropdownRenderedCount = TEAM_DROPDOWN_BATCH;
  let currentMatches = [];

  // Floating +score pop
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

  function showTeamScoreFloat(teamName, earned, isSteal) {
    clearScoreFloat();
    if (!earned || earned <= 0) return;

    const pop = document.createElement('div');
    pop.className = 'score-float-pop correct';
    pop.setAttribute('aria-hidden', 'true');
    const unit = earned === 1 ? 'pt' : 'pts';
    const sub = `<span class="score-float-sub">${escapeTeamHtml(teamName)}${isSteal ? ' · STEAL!' : ''}</span>`;
    pop.innerHTML = `<span class="score-float-value">✓ +${earned} ${unit}</span>${sub}`;

    document.body.appendChild(pop);
    activeScorePop = pop;
    pop.addEventListener('animationend', () => {
      if (activeScorePop === pop) clearScoreFloat();
    });
    scorePopTimer = setTimeout(() => {
      if (activeScorePop === pop) clearScoreFloat();
    }, 1250);
  }

  function getCurrentItem() {
    return itemStates[currentIndex] || null;
  }

  function getCurrentMaxClipSeconds() {
    const item = getCurrentItem();
    if (!item || item.kind !== 'song') return 15;
    if (item.done) return 30;
    const cfg = SONG_CLUE_CONFIG[item.clueLevel - 1] || SONG_CLUE_CONFIG[0];
    return cfg.durationSec;
  }

  function getCurrentPoints(item = getCurrentItem()) {
    if (!item) return 0;
    if (item.kind === 'song') {
      const cfg = SONG_CLUE_CONFIG[item.clueLevel - 1] || SONG_CLUE_CONFIG[0];
      return cfg.points;
    }
    if (item.kind === 'blur') {
      const cfg = POSTER_BLUR_CONFIG[item.blurStage - 1] || POSTER_BLUR_CONFIG[0];
      return cfg.points;
    }
    if (item.kind === 'tiles') {
      return pointsForTeamTiles(item.openedTiles.size);
    }
    if (item.kind === 'quiz') {
      return item.lockedTeams.size > 0 ? 3 : 5;
    }
    return 1;
  }

  function getAnswerLabel(item) {
    if (!item) return '';
    if (item.kind === 'quiz') {
      return item.quizOptions[item.quizCorrectIdx] || '';
    }
    return `${item.data.movie} (${item.data.year})`;
  }

  function getAnswerMovie(item) {
    if (!item) return '';
    if (item.kind === 'quiz') return item.quizOptions[item.quizCorrectIdx] || '';
    return item.data.movie || '';
  }

  function getUnlockedTeamIndices(item = getCurrentItem()) {
    if (!item) return [];
    return teams.map((_, idx) => idx).filter((idx) => !item.lockedTeams.has(idx));
  }

  function getNextTurnTeamIndex(item, afterIdx) {
    const n = teams.length;
    for (let step = 1; step <= n; step += 1) {
      const cand = (afterIdx + step) % n;
      if (!item.lockedTeams.has(cand)) return cand;
    }
    return null;
  }

  function ensureAudioElement() {
    if (sharedAudio) return sharedAudio;
    const audio = new Audio();
    audio.preload = 'auto';

    audio.addEventListener('timeupdate', () => {
      const item = getCurrentItem();
      if (!item || item.kind !== 'song') return;
      const maxSec = getCurrentMaxClipSeconds();
      if (!item.done && audio.currentTime >= maxSec) {
        audio.pause();
        try {
          audio.currentTime = maxSec;
        } catch {
          // Ignore seek errors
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
      const item = getCurrentItem();
      if (audio.src && audioStatus === 'ready' && item && item.kind === 'song') {
        clearPreviewCache(item.data.id);
        isPlayingAudio = false;
        if (!item.done && trySwapBrokenSong(audioAutoSkipCount)) {
          audioAutoSkipCount += 1;
          audioStatus = 'loading';
          audioErrorReason = '';
          const token = ++audioLoadToken;
          renderPlaying();
          resolveAndAttachTeamSong(itemStates[currentIndex].data, token, audioAutoSkipCount);
          return;
        }
        audioErrorReason = 'Audio playback failed';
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
    const btn = container.querySelector('#tp-audio-play');
    const fill = container.querySelector('#tp-audio-fill');
    const label = container.querySelector('#tp-audio-time');
    const eq = container.querySelector('#tp-audio-eq');
    const maxSec = getCurrentMaxClipSeconds();

    if (btn) {
      btn.setAttribute('aria-label', isPlayingAudio ? 'Pause song' : 'Play song');
      btn.classList.toggle('playing', isPlayingAudio);
      btn.classList.toggle('needs-play', !isPlayingAudio && autoplayBlocked);
      btn.innerHTML = isPlayingAudio
        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
    }
    if (eq) eq.classList.toggle('active', isPlayingAudio);
    if (fill) fill.style.width = `${Math.min(100, Math.max(0, audioProgressPct))}%`;
    if (label) {
      const cur = sharedAudio ? Math.min(maxSec, sharedAudio.currentTime || 0) : 0;
      label.textContent = `${Math.floor(cur)}s / ${maxSec}s`;
    }
  }

  function playAudioFromCurrentOrStart(forceRestart = false) {
    if (!sharedAudio || audioStatus !== 'ready') return;
    const maxSec = getCurrentMaxClipSeconds();

    if (forceRestart || sharedAudio.currentTime >= maxSec - 0.15) {
      try {
        sharedAudio.currentTime = 0;
      } catch {
        // Ignore
      }
      audioProgressPct = 0;
    }

    const p = sharedAudio.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        autoplayBlocked = false;
        isPlayingAudio = true;
        syncAudioUI();
      }).catch(() => {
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

  // ---- Pool Builders (with seen-prioritization & distinct movies) ----
  function getPrioritizedPool(allItems, seenIds, era) {
    const filtered = allItems.filter((x) => era === 'all' || x.era === era);
    const seenSet = new Set(seenIds);
    const unseen = shuffleTeamList(filtered.filter((x) => !seenSet.has(x.id)));
    const seen = shuffleTeamList(filtered.filter((x) => seenSet.has(x.id)));
    return [...unseen, ...seen];
  }

  function pickDistinctMovieItems(pool, count, alreadyUsedMovies) {
    const chosen = [];
    const leftovers = [];
    for (const item of pool) {
      const mk = normalizeTeamText(item.movie || item.title || item.id);
      if (chosen.length < count && !alreadyUsedMovies.has(mk)) {
        chosen.push(item);
        alreadyUsedMovies.add(mk);
      } else {
        leftovers.push(item);
      }
    }
    while (chosen.length < count && leftovers.length > 0) {
      chosen.push(leftovers.shift());
    }
    return { chosen, leftovers };
  }

  function createItemState(kind, data, idx) {
    const startTeam = config.playStyle === 'turns' ? idx % config.teamCount : null;
    const base = {
      kind, // 'song' | 'blur' | 'tiles' | 'quiz'
      data,
      blurStage: 1,
      clueLevel: 1,
      openedTiles: new Set(),
      quizOptions: [],
      quizCorrectIdx: -1,
      quizEliminated: new Set(),
      done: false,
      winnerTeamIdx: null, // null if nobody won
      isStealWin: false,
      earnedPts: 0,
      lockedTeams: new Set(),
      activeTeamIdx: startTeam,
      hostPeekOpen: false,
      searchQuery: '',
      lastWrongNote: '',
      lyricManuallyShown: false,
    };
    if (kind === 'quiz') {
      const prep = prepareTeamQuizOptions(data);
      base.quizOptions = prep.options;
      base.quizCorrectIdx = prep.correctIdx;
    }
    return base;
  }

  function startMatch() {
    playClick();
    saveTeamNames(config.teamNames);
    allMovies = buildTeamMoviesList();
    ensureAudioElement();

    teams = Array.from({ length: config.teamCount }, (_, idx) => ({
      id: idx,
      name: (config.teamNames[idx] || TEAM_DEFAULTS[idx].name).trim() || TEAM_DEFAULTS[idx].name,
      color: TEAM_DEFAULTS[idx].color,
      key: TEAM_DEFAULTS[idx].key,
      score: 0,
      hits: 0,
      steals: 0,
    }));

    const allSongs = [...TOLLYWOOD_SONGS, ...getActiveDraftSongs()];
    const allPosters = [...TOLLYWOOD_POSTERS, ...getActiveDraftPosters()];
    const songPool = getPrioritizedPool(allSongs, getSeenSongIds(), config.era);
    const posterPool = getPrioritizedPool(
      allPosters,
      config.gameMode === 'poster-tiles' ? getSeenTilePosterIds() : getSeenPosterIds(),
      config.era
    );
    const quizPool = getPrioritizedPool(TOLLYWOOD_QUESTIONS, getSeenQuestionIds(), config.era);

    const usedMovies = new Set();
    const total = config.roundsCount;
    const built = [];

    if (config.gameMode === 'tollywood-beat-drop') {
      const { chosen, leftovers } = pickDistinctMovieItems(songPool, total, usedMovies);
      songBackup = leftovers;
      posterBackup = [];
      chosen.forEach((s, i) => built.push(createItemState('song', s, i)));
    } else if (config.gameMode === 'frame-by-frame') {
      const { chosen, leftovers } = pickDistinctMovieItems(posterPool, total, usedMovies);
      posterBackup = leftovers;
      songBackup = [];
      chosen.forEach((p, i) => built.push(createItemState('blur', p, i)));
    } else if (config.gameMode === 'poster-tiles') {
      const { chosen, leftovers } = pickDistinctMovieItems(posterPool, total, usedMovies);
      posterBackup = leftovers;
      songBackup = [];
      chosen.forEach((p, i) => built.push(createItemState('tiles', p, i)));
    } else if (config.gameMode === 'tollywood-quiz') {
      posterBackup = [];
      songBackup = [];
      quizPool.slice(0, total).forEach((q, i) => built.push(createItemState('quiz', q, i)));
    } else {
      // Party Mix: rotates Songs -> Poster Blur -> Poster Tiles -> Quiz
      const pattern = ['song', 'blur', 'tiles', 'quiz'];
      const needSong = Math.ceil(total / 4) + 1;
      const needPoster = Math.ceil(total / 2) + 2;
      const sPick = pickDistinctMovieItems(songPool, needSong, usedMovies);
      const pPick = pickDistinctMovieItems(posterPool, needPoster, usedMovies);
      const qPick = quizPool.slice(0, Math.ceil(total / 4) + 1);
      songBackup = sPick.leftovers;
      posterBackup = pPick.leftovers;
      let si = 0;
      let pi = 0;
      let qi = 0;
      for (let i = 0; i < total; i += 1) {
        const kind = pattern[i % pattern.length];
        if (kind === 'song' && sPick.chosen[si]) {
          built.push(createItemState('song', sPick.chosen[si++], i));
        } else if ((kind === 'blur' || kind === 'tiles') && pPick.chosen[pi]) {
          built.push(createItemState(kind, pPick.chosen[pi++], i));
        } else if (kind === 'quiz' && qPick[qi]) {
          built.push(createItemState('quiz', qPick[qi++], i));
        } else if (pPick.chosen[pi]) {
          built.push(createItemState('blur', pPick.chosen[pi++], i));
        }
      }
    }

    itemStates = built;
    currentIndex = 0;
    phase = 'playing';
    showReview = false;
    audioAutoSkipCount = 0;

    loadCurrentItem();
  }

  // ---- Silent Auto-Skip Helpers ----
  function trySwapBrokenPoster(skipAttempt) {
    const item = getCurrentItem();
    if (!item || item.done || posterBackup.length === 0 || skipAttempt >= 6) return false;
    const usedMovies = new Set(itemStates.map((st) => normalizeTeamText(st.data.movie || '')));
    const idx = posterBackup.findIndex((p) => !usedMovies.has(normalizeTeamText(p.movie)));
    const replacement = idx >= 0 ? posterBackup.splice(idx, 1)[0] : posterBackup.shift();
    itemStates[currentIndex] = createItemState(item.kind, replacement, currentIndex);
    return true;
  }

  function trySwapBrokenSong(skipAttempt) {
    const item = getCurrentItem();
    if (!item || item.done || songBackup.length === 0 || skipAttempt >= 6) return false;
    const usedMovies = new Set(itemStates.map((st) => normalizeTeamText(st.data.movie || '')));
    const idx = songBackup.findIndex((s) => !usedMovies.has(normalizeTeamText(s.movie)));
    const replacement = idx >= 0 ? songBackup.splice(idx, 1)[0] : songBackup.shift();
    itemStates[currentIndex] = createItemState('song', replacement, currentIndex);
    return true;
  }

  async function resolveAndAttachTeamPoster(entry, token, skipAttempt = 0) {
    const res = await resolvePosterUrl(entry);
    if (token !== posterLoadToken || phase !== 'playing') return;

    if (res.url) {
      const ok = await verifyImageLoads(res.url);
      if (token !== posterLoadToken || phase !== 'playing') return;

      if (ok) {
        posterUrl = res.url;
        posterErrorReason = '';
        posterStatus = 'ready';
        const cur = getCurrentItem();
        if (cur && cur.kind === 'tiles') {
          markTilePostersSeen([entry.id], Math.max(400, TOLLYWOOD_POSTERS.length - 15));
        } else {
          markPostersSeen([entry.id], Math.max(400, TOLLYWOOD_POSTERS.length - 15));
        }
        renderPlaying();
        return;
      }

      clearPosterCache(entry.id);
      if (trySwapBrokenPoster(skipAttempt)) {
        return resolveAndAttachTeamPoster(itemStates[currentIndex].data, token, skipAttempt + 1);
      }
      posterUrl = '';
      posterErrorReason = 'Poster image failed to load';
      posterStatus = 'unavailable';
      renderPlaying();
      return;
    }

    if (!res.networkBlocked && trySwapBrokenPoster(skipAttempt)) {
      return resolveAndAttachTeamPoster(itemStates[currentIndex].data, token, skipAttempt + 1);
    }

    posterUrl = '';
    posterErrorReason = res.reason || 'Poster image unavailable';
    posterStatus = 'unavailable';
    renderPlaying();
  }

  async function resolveAndAttachTeamSong(song, token, skipAttempt = 0) {
    const res = await resolvePreviewUrl(song);
    if (token !== audioLoadToken || phase !== 'playing') return;

    if (res.url) {
      audioAutoSkipCount = skipAttempt;
      audioErrorReason = '';
      const audio = ensureAudioElement();
      audio.src = res.url;
      audio.load();
      audioStatus = 'ready';
      markSongsSeen([song.id], Math.max(400, TOLLYWOOD_SONGS.length - 15));
      renderPlaying();
      const cur = getCurrentItem();
      if (cur && !cur.done && cur.activeTeamIdx === null) {
        playAudioFromCurrentOrStart(true);
      }
      return;
    }

    if (!res.networkBlocked && trySwapBrokenSong(skipAttempt)) {
      return resolveAndAttachTeamSong(itemStates[currentIndex].data, token, skipAttempt + 1);
    }

    audioErrorReason = res.reason || 'Audio preview unavailable';
    audioStatus = 'unavailable';
    renderPlaying();
  }

  async function loadCurrentItem() {
    stopAudio();
    clearScoreFloat();
    dropdownOpen = false;
    highlightedIdx = 0;
    dropdownRenderedCount = TEAM_DROPDOWN_BATCH;
    posterUrl = '';
    posterErrorReason = '';
    posterStatus = 'idle';
    audioStatus = 'idle';
    audioErrorReason = '';
    autoplayBlocked = false;

    const item = getCurrentItem();
    if (!item) return;

    if (item.kind === 'blur' || item.kind === 'tiles') {
      posterStatus = 'loading';
      const token = ++posterLoadToken;
      renderPlaying();
      await resolveAndAttachTeamPoster(item.data, token, 0);
    } else if (item.kind === 'song') {
      audioStatus = 'loading';
      const token = ++audioLoadToken;
      renderPlaying();
      await resolveAndAttachTeamSong(item.data, token, 0);
    } else {
      markQuestionsSeen([item.data.id], 500);
      renderPlaying();
    }
  }

  function goToRound(idx) {
    if (idx < 0 || idx >= itemStates.length || idx === currentIndex) return;
    playClick();
    currentIndex = idx;
    loadCurrentItem();
  }

  function advanceRound() {
    playClick();
    const allDone = itemStates.every((st) => st.done);
    if (allDone) {
      finishMatch();
      return;
    }
    if (currentIndex + 1 < itemStates.length) {
      currentIndex += 1;
      loadCurrentItem();
      return;
    }
    const firstOpen = itemStates.findIndex((st) => !st.done);
    if (firstOpen >= 0 && firstOpen !== currentIndex) {
      currentIndex = firstOpen;
      loadCurrentItem();
    } else {
      finishMatch();
    }
  }

  function finishMatch() {
    stopAudio(true);
    clearScoreFloat();
    phase = 'results';
    playFanfare();
    renderResults();
  }

  // ---- Buzzer, Clue, Turn & Steal Actions ----
  function buzzTeam(teamIdx) {
    const item = getCurrentItem();
    if (!item || item.done) return;
    if (item.lockedTeams.has(teamIdx)) return;
    if (item.activeTeamIdx !== null) return;

    playBuzzer(teamIdx);
    // Pause song audio right when a team buzzes in!
    if (item.kind === 'song' && sharedAudio && isPlayingAudio) {
      sharedAudio.pause();
      isPlayingAudio = false;
    }
    item.activeTeamIdx = teamIdx;
    item.lastWrongNote = '';
    dropdownOpen = false;
    renderPlaying();
  }

  function releaseBuzz() {
    const item = getCurrentItem();
    if (!item || item.done || config.playStyle !== 'buzzer') return;
    playClick();
    item.activeTeamIdx = null;
    item.hostPeekOpen = false;
    renderPlaying();
  }

  function awardActiveTeam() {
    const item = getCurrentItem();
    if (!item || item.done || item.activeTeamIdx === null) return;

    const team = teams[item.activeTeamIdx];
    const pts = getCurrentPoints(item);
    const isSteal = item.lockedTeams.size > 0;

    team.score += pts;
    team.hits += 1;
    if (isSteal) team.steals += 1;

    item.done = true;
    item.winnerTeamIdx = team.id;
    item.isStealWin = isSteal;
    item.earnedPts = pts;
    item.hostPeekOpen = false;
    dropdownOpen = false;

    playCorrect(isSteal ? 3 : 1);
    renderPlaying();
    showTeamScoreFloat(team.name, pts, isSteal);
  }

  function markActiveTeamWrong(pickedLabel = '') {
    const item = getCurrentItem();
    if (!item || item.done || item.activeTeamIdx === null) return;

    const missedTeam = teams[item.activeTeamIdx];
    playWrong();
    item.lockedTeams.add(missedTeam.id);
    item.searchQuery = '';
    item.hostPeekOpen = false;
    dropdownOpen = false;

    const remaining = getUnlockedTeamIndices(item);
    if (remaining.length === 0) {
      item.done = true;
      item.winnerTeamIdx = null;
      item.earnedPts = 0;
      item.activeTeamIdx = null;
      item.lastWrongNote = pickedLabel
        ? `${missedTeam.name} picked ${pickedLabel} · No team scored`
        : 'All teams missed';
      renderPlaying();
      return;
    }

    item.lastWrongNote = pickedLabel
      ? `${missedTeam.name} guessed "${pickedLabel}" — STEAL OPEN!`
      : `${missedTeam.name} missed — STEAL OPEN!`;

    if (config.playStyle === 'turns' || remaining.length === 1) {
      // Auto-hand off to the next unlocked team in Turns mode (or if only 1 team remains!)
      item.activeTeamIdx =
        config.playStyle === 'turns'
          ? getNextTurnTeamIndex(item, missedTeam.id)
          : remaining[0];
    } else {
      // Buzzer Race with 2+ teams still unlocked -> reopen buzzers!
      item.activeTeamIdx = null;
    }
    renderPlaying();
  }

  function revealNoWinner() {
    const item = getCurrentItem();
    if (!item || item.done) return;
    playClick();
    item.done = true;
    item.winnerTeamIdx = null;
    item.earnedPts = 0;
    item.activeTeamIdx = null;
    item.hostPeekOpen = false;
    dropdownOpen = false;
    renderPlaying();
  }

  function stepClueOrSharpen() {
    const item = getCurrentItem();
    if (!item || item.done) return;
    playClick();

    if (item.kind === 'blur') {
      if (item.blurStage < POSTER_BLUR_CONFIG.length) {
        item.blurStage += 1;
        const cfg = POSTER_BLUR_CONFIG[item.blurStage - 1];
        const img = container.querySelector('#tp-blur-img');
        if (img) {
          img.style.filter = `blur(${cfg.blurPx}px)`;
          img.style.transform = `scale(${cfg.scale})`;
        }
        renderPlaying();
      } else {
        revealNoWinner();
      }
    } else if (item.kind === 'song') {
      if (item.clueLevel < SONG_CLUE_CONFIG.length) {
        const prevMax = getCurrentMaxClipSeconds();
        item.clueLevel += 1;
        const newMax = getCurrentMaxClipSeconds();
        renderPlaying();
        if (audioStatus === 'ready' && sharedAudio && newMax > prevMax && !isPlayingAudio) {
          playAudioFromCurrentOrStart(false);
        }
      } else {
        revealNoWinner();
      }
    }
  }

  function openTeamTileAt(idx) {
    const item = getCurrentItem();
    if (!item || item.kind !== 'tiles' || item.done || posterStatus !== 'ready') return;
    if (config.hideTitleRow && idx >= 12) return;
    if (item.openedTiles.has(idx)) return;
    if (item.openedTiles.size >= TEAM_TILE_MAX_OPENS) return;

    playClick();
    item.openedTiles.add(idx);

    const tileEl = container.querySelector(`[data-tp-tile="${idx}"]`);
    if (tileEl) {
      tileEl.classList.add('opened');
      tileEl.disabled = true;
    }
    renderPlaying();
  }

  function submitDropdownGuess(rawMovie) {
    const item = getCurrentItem();
    if (!item || item.done || item.activeTeamIdx === null) return;
    const matched = allMovies.find((t) => normalizeTeamText(t) === normalizeTeamText(rawMovie));
    if (!matched) return;

    const isRight = normalizeTeamText(matched) === normalizeTeamText(getAnswerMovie(item));
    if (isRight) {
      awardActiveTeam();
    } else {
      markActiveTeamWrong(matched);
    }
  }

  function submitQuizChoice(optIdx) {
    const item = getCurrentItem();
    if (!item || item.kind !== 'quiz' || item.done || item.activeTeamIdx === null) return;
    if (item.quizEliminated.has(optIdx)) return;

    if (optIdx === item.quizCorrectIdx) {
      awardActiveTeam();
    } else {
      item.quizEliminated.add(optIdx);
      markActiveTeamWrong(item.quizOptions[optIdx]);
    }
  }

  // ---- Searchable Dropdown Helpers ----
  function getFilteredMovies(query) {
    const q = normalizeTeamText(query);
    if (!q) return allMovies;
    const starts = [];
    const contains = [];
    for (const t of allMovies) {
      const n = normalizeTeamText(t);
      if (n.startsWith(q)) starts.push(t);
      else if (n.includes(q)) contains.push(t);
    }
    return [...starts, ...contains];
  }

  function renderDropdownItems(listEl, matches, startIdx, endIdx) {
    const frag = document.createDocumentFragment();
    for (let idx = startIdx; idx < endIdx && idx < matches.length; idx += 1) {
      const title = matches[idx];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `movie-option${idx === highlightedIdx ? ' highlighted' : ''}`;
      btn.textContent = title;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        submitDropdownGuess(title);
      });
      frag.appendChild(btn);
    }
    listEl.appendChild(frag);
  }

  function updateDropdownDOM(scrollToActive = false) {
    const listEl = container.querySelector('#tp-dropdown-list');
    const item = getCurrentItem();
    if (!listEl || !item) return;

    if (!dropdownOpen || item.done || item.activeTeamIdx === null) {
      listEl.hidden = true;
      return;
    }

    currentMatches = getFilteredMovies(item.searchQuery);
    if (highlightedIdx >= currentMatches.length) {
      highlightedIdx = Math.max(0, currentMatches.length - 1);
    }
    if (highlightedIdx >= dropdownRenderedCount) {
      dropdownRenderedCount = highlightedIdx + TEAM_DROPDOWN_BATCH;
    }

    listEl.hidden = false;
    listEl.innerHTML = '';

    if (currentMatches.length === 0) {
      listEl.innerHTML = `<div class="movie-dropdown-empty">No matching movies found</div>`;
      return;
    }
    renderDropdownItems(listEl, currentMatches, 0, Math.min(currentMatches.length, dropdownRenderedCount));

    if (scrollToActive) {
      const activeOpt = listEl.querySelector('.movie-option.highlighted');
      if (activeOpt && typeof activeOpt.scrollIntoView === 'function') {
        activeOpt.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  // ---- Global Keyboard & Click Listeners ----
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
    const tag = e.target && e.target.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';
    const item = getCurrentItem();
    if (!item) return;

    if (item.done && e.key === 'Enter') {
      e.preventDefault();
      advanceRound();
      return;
    }
    if (isTyping) return;

    // Team Buzzer Hotkeys (A, L, G, P) when buzzers are open!
    if (!item.done && item.activeTeamIdx === null && config.playStyle === 'buzzer') {
      const upper = e.key.toUpperCase();
      const idx = teams.findIndex((t) => t.key === upper);
      if (idx >= 0 && !item.lockedTeams.has(idx)) {
        e.preventDefault();
        buzzTeam(idx);
        return;
      }
    }

    if (e.key === ' ' && item.kind === 'song' && audioStatus === 'ready') {
      e.preventDefault();
      toggleAudioPlayback();
    } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
      e.preventDefault();
      goToRound(currentIndex - 1);
    } else if (e.key === 'ArrowRight' && currentIndex + 1 < itemStates.length) {
      e.preventDefault();
      goToRound(currentIndex + 1);
    }
  }

  document.addEventListener('click', handleGlobalClick);
  window.addEventListener('keydown', handleGlobalKeyDown);

  // ---- Render: Team Lobby ----
  function renderLobby() {
    stopAudio();
    clearScoreFloat();
    phase = 'lobby';
    showReview = false;

    const currentModeMeta =
      TEAM_GAME_MODES.find((m) => m.id === config.gameMode) || TEAM_GAME_MODES[0];

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card lobby-card">
          <div class="lobby-header">
            <div>
              <div class="eyebrow-label" style="margin-bottom:4px;">Same-Screen Party</div>
              <h1>Team Lobby</h1>
            </div>
            <button type="button" class="text-action" id="btn-tp-back">← Hub</button>
          </div>

          <div class="config-group" style="margin-bottom:18px;">
            <span class="config-label">Game</span>
            <div class="pill-selector">
              ${TEAM_GAME_MODES.map(
                (m) => `
                <button
                  type="button"
                  class="choice-pill ${config.gameMode === m.id ? 'selected' : ''}"
                  data-tp-mode="${m.id}"
                >${escapeTeamHtml(m.label)}</button>
              `
              ).join('')}
            </div>
          </div>

          <div class="config-group" style="margin-bottom:16px;">
            <span class="config-label">Teams · Tap Any Name to Edit</span>
            <div class="pill-selector" style="margin-bottom:12px;">
              ${[2, 3, 4]
                .map(
                  (n) => `
                <button
                  type="button"
                  class="choice-pill ${config.teamCount === n ? 'selected' : ''}"
                  data-tp-count="${n}"
                >${n} Teams</button>
              `
                )
                .join('')}
            </div>

            <div class="team-names-grid">
              ${Array.from({ length: config.teamCount }, (_, idx) => {
                const def = TEAM_DEFAULTS[idx];
                return `
                  <div class="team-name-field team-accent-${def.color}">
                    <span class="team-dot team-dot-${def.color}" aria-hidden="true"></span>
                    <input
                      type="text"
                      class="team-name-input"
                      data-tp-name="${idx}"
                      maxlength="18"
                      value="${escapeTeamHtml(config.teamNames[idx] || def.name)}"
                      placeholder="${escapeTeamHtml(def.name)}"
                      aria-label="Team ${idx + 1} name"
                    />
                    <span class="team-key-cap" title="Keyboard buzzer key">${def.key}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <div class="config-group" style="margin-bottom:16px;">
            <span class="config-label">Number of Questions</span>
            <div class="pill-selector">
              ${[5, 10, 20, 30]
                .map(
                  (r) => `
                <button
                  type="button"
                  class="choice-pill ${config.roundsCount === r ? 'selected' : ''}"
                  data-tp-rounds="${r}"
                >${r} Questions</button>
              `
                )
                .join('')}
            </div>
          </div>

          <div class="config-row-2" style="margin-bottom:16px;">
            <div class="config-group">
              <span class="config-label">Play Style</span>
              <div class="pill-selector">
                <button type="button" class="choice-pill ${config.playStyle === 'buzzer' ? 'selected' : ''}" data-tp-style="buzzer">⚡ Buzzer Race</button>
                <button type="button" class="choice-pill ${config.playStyle === 'turns' ? 'selected' : ''}" data-tp-style="turns">🔄 Take Turns</button>
              </div>
            </div>
            ${
              config.gameMode !== 'tollywood-quiz'
                ? `
              <div class="config-group">
                <span class="config-label">Answer Mode</span>
                <div class="pill-selector">
                  <button type="button" class="choice-pill ${config.answerMode === 'verbal' ? 'selected' : ''}" data-tp-ans="verbal">🎤 Verbal / Host</button>
                  <button type="button" class="choice-pill ${config.answerMode === 'dropdown' ? 'selected' : ''}" data-tp-ans="dropdown">🔍 Dropdown</button>
                </div>
              </div>
            `
                : `
              <div class="config-group">
                <span class="config-label">Scoring</span>
                <div class="lobby-summary-text" style="padding-top:6px;">5 pts first try · 3 pts steal</div>
              </div>
            `
            }
          </div>

          <div class="lobby-summary-row">
            <span class="lobby-summary-text">${config.roundsCount} questions · ${escapeTeamHtml(ERA_LABELS[config.era] || config.era)} · ${escapeTeamHtml(currentModeMeta.label)}</span>
            <button type="button" class="text-action" id="btn-tp-customize" aria-expanded="${showCustomize}">
              ${showCustomize ? 'Hide options ▴' : 'Customize ▾'}
            </button>
          </div>

          ${
            showCustomize
              ? `
            <div class="customize-drawer">
              <div class="config-row-2">
                <div class="config-group">
                  <span class="config-label">Era</span>
                  <div class="pill-selector">
                    ${Object.entries(ERA_LABELS)
                      .map(
                        ([k, lbl]) => `
                      <button type="button" class="choice-pill ${config.era === k ? 'selected' : ''}" data-tp-era="${k}">${escapeTeamHtml(k === 'all' ? 'All' : lbl)}</button>
                    `
                      )
                      .join('')}
                  </div>
                </div>
                ${
                  config.gameMode === 'poster-tiles' || config.gameMode === 'party-mix'
                    ? `
                  <div class="config-group">
                    <span class="config-label">Poster Tiles: Mask Bottom Title Row</span>
                    <div class="pill-selector">
                      <button type="button" class="choice-pill ${config.hideTitleRow ? 'selected' : ''}" data-tp-mask="on">On</button>
                      <button type="button" class="choice-pill ${!config.hideTitleRow ? 'selected' : ''}" data-tp-mask="off">Off</button>
                    </div>
                  </div>
                `
                    : ''
                }
              </div>
            </div>
          `
              : ''
          }

          <div class="lobby-cta">
            <button type="button" class="btn btn-primary btn-block" id="btn-tp-start">
              Start Team Battle
            </button>
            <div class="lobby-hint">
              ${
                config.playStyle === 'buzzer'
                  ? `Tap buzzers or press keys ${Array.from({ length: config.teamCount }, (_, i) => TEAM_DEFAULTS[i].key).join(' / ')} · Miss opens a Steal!`
                  : 'Teams alternate turns · Missed answer passes to the next team to Steal!'
              }
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-tp-back').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelectorAll('[data-tp-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.gameMode = btn.dataset.tpMode;
        const meta = TEAM_GAME_MODES.find((m) => m.id === config.gameMode);
        if (meta) config.playStyle = meta.defaultStyle;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tp-count]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.teamCount = Number(btn.dataset.tpCount);
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tp-name]').forEach((input) => {
      input.addEventListener('input', (e) => {
        const idx = Number(input.dataset.tpName);
        config.teamNames[idx] = e.target.value;
      });
    });

    container.querySelectorAll('[data-tp-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.playStyle = btn.dataset.tpStyle;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tp-ans]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.answerMode = btn.dataset.tpAns;
        renderLobby();
      });
    });

    container.querySelector('#btn-tp-customize').addEventListener('click', () => {
      playClick();
      showCustomize = !showCustomize;
      renderLobby();
    });

    container.querySelectorAll('[data-tp-rounds]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.roundsCount = Number(btn.dataset.tpRounds);
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tp-era]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.era = btn.dataset.tpEra;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tp-mask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.hideTitleRow = btn.dataset.tpMask === 'on';
        renderLobby();
      });
    });

    container.querySelector('#btn-tp-start').addEventListener('click', startMatch);
  }

  // ---- Render: Media Deck for Active Round ----
  function renderMediaDeck(item) {
    const pts = getCurrentPoints(item);
    const ptUnit = pts === 1 ? 'pt' : 'pts';

    if (item.kind === 'song') {
      const song = item.data;
      const clueCfg = SONG_CLUE_CONFIG[item.clueLevel - 1] || SONG_CLUE_CONFIG[0];
      const maxSec = getCurrentMaxClipSeconds();
      const hints = [];
      if (item.clueLevel >= 3 || item.done) hints.push(`Music: ${song.composer}`);
      if (item.clueLevel >= 4 || item.done) hints.push(`Hero: ${song.lead}`);
      if (item.done) hints.push(`${song.year}`);
      const showLyric =
        audioStatus === 'unavailable' ||
        item.lyricManuallyShown ||
        item.clueLevel >= 5 ||
        item.done;

      return `
        <div class="song-deck">
          <div class="song-deck-top">
            <span class="song-clue-tag">
              ${
                item.done
                  ? `♪ ${escapeTeamHtml(song.songTitle)} (${song.year})`
                  : `Guess the Song · Stage ${item.clueLevel} / 5 · ${pts} ${ptUnit}`
              }
            </span>
            ${
              !item.done
                ? `
              <button type="button" class="btn btn-secondary btn-sm" id="tp-btn-clue">
                ${escapeTeamHtml(clueCfg.nextAction)}
              </button>
            `
                : ''
            }
          </div>

          ${
            audioStatus === 'ready'
              ? `
            <div class="audio-bar">
              <button type="button" class="audio-play-btn ${isPlayingAudio ? 'playing' : ''} ${!isPlayingAudio && autoplayBlocked ? 'needs-play' : ''}" id="tp-audio-play" aria-label="${isPlayingAudio ? 'Pause song' : 'Play song'}">
                ${
                  isPlayingAudio
                    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
                    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`
                }
              </button>
              <div class="eq-bars ${isPlayingAudio ? 'active' : ''}" id="tp-audio-eq" aria-hidden="true">
                <span></span><span></span><span></span>
              </div>
              <div class="audio-scrubber" id="tp-audio-scrubber">
                <div class="audio-scrubber-fill" id="tp-audio-fill" style="width: ${audioProgressPct}%"></div>
              </div>
              <span class="audio-time" id="tp-audio-time">0s / ${maxSec}s</span>
            </div>
          `
              : audioStatus === 'loading'
                ? `<div class="audio-status-line">Loading song clip…</div>`
                : `
              <div class="audio-status-row">
                <span class="audio-status-line">Audio unavailable${audioErrorReason ? ` (${escapeTeamHtml(audioErrorReason)})` : ''} — clue shown below</span>
                <button type="button" class="text-action" id="tp-retry-media">Retry audio</button>
              </div>
            `
          }

          ${
            hints.length > 0
              ? `<div class="song-hints-row">${hints
                  .map((h) => `<span class="song-hint-pill">${escapeTeamHtml(h)}</span>`)
                  .join('')}</div>`
              : ''
          }
          ${
            showLyric
              ? `<blockquote class="song-lyric-line">“${escapeTeamHtml(song.lyricHook)}”</blockquote>`
              : !item.done && audioStatus === 'ready'
                ? `<button type="button" class="text-action muted" id="tp-show-lyric" style="margin-top:10px;">Show lyric clue</button>`
                : ''
          }
        </div>
      `;
    }

    if (item.kind === 'blur') {
      const entry = item.data;
      const cfg = POSTER_BLUR_CONFIG[item.blurStage - 1] || POSTER_BLUR_CONFIG[0];
      const appliedBlur = item.done ? 0 : cfg.blurPx;
      const appliedScale = item.done ? 1 : cfg.scale;

      return `
        <div class="poster-deck">
          <div class="song-deck-top">
            <span class="song-clue-tag">
              ${
                item.done
                  ? `${escapeTeamHtml(entry.movie)} (${entry.year})`
                  : `Poster Blur · Stage ${item.blurStage} / ${POSTER_BLUR_CONFIG.length} · ${pts} ${ptUnit}`
              }
            </span>
            ${
              !item.done
                ? `
              <button type="button" class="btn btn-secondary btn-sm" id="tp-btn-clue">
                ${escapeTeamHtml(cfg.nextAction)}
              </button>
            `
                : ''
            }
          </div>

          <div class="poster-frame ${item.done ? 'revealed' : ''}">
            ${
              posterStatus === 'ready' && posterUrl
                ? `
              <img
                id="tp-blur-img"
                class="poster-blur-img"
                src="${escapeTeamHtml(posterUrl)}"
                alt="${item.done ? escapeTeamHtml(entry.movie) : 'Blurred movie poster'}"
                draggable="false"
                referrerpolicy="no-referrer"
                style="filter: blur(${appliedBlur}px); transform: scale(${appliedScale});"
              />
            `
                : posterStatus === 'loading'
                  ? `<div class="poster-placeholder">Loading poster…</div>`
                  : `
                <div class="poster-placeholder error">
                  <div>Poster unavailable${posterErrorReason ? ` (${escapeTeamHtml(posterErrorReason)})` : ''}</div>
                  <div style="display:flex; gap:12px; margin-top:10px;">
                    <button type="button" class="text-action" id="tp-retry-media">Retry</button>
                    <button type="button" class="text-action muted" id="tp-reveal-skip">Reveal →</button>
                  </div>
                </div>
              `
            }
          </div>
        </div>
      `;
    }

    if (item.kind === 'tiles') {
      const entry = item.data;
      const used = item.openedTiles.size;
      const maxReached = used >= TEAM_TILE_MAX_OPENS;

      return `
        <div class="poster-deck">
          <div class="song-deck-top">
            <span class="song-clue-tag">
              ${
                item.done
                  ? `${escapeTeamHtml(entry.movie)} (${entry.year})`
                  : `Poster Tiles · ${used} / ${TEAM_TILE_MAX_OPENS} opened · ${pts} ${ptUnit}`
              }
            </span>
            ${
              !item.done
                ? `<button type="button" class="text-action muted" id="tp-reveal-skip">Give Up</button>`
                : ''
            }
          </div>

          <div class="poster-frame tile-frame ${item.done ? 'revealed' : ''}">
            ${
              posterStatus === 'ready' && posterUrl
                ? `
              <img
                class="poster-blur-img"
                src="${escapeTeamHtml(posterUrl)}"
                alt="${item.done ? escapeTeamHtml(entry.movie) : 'Covered movie poster'}"
                draggable="false"
                referrerpolicy="no-referrer"
              />
              <div class="tile-grid-overlay ${item.done ? 'all-open' : ''}">
                ${Array.from({ length: 16 }, (_, idx) => {
                  const isOpen = item.done || item.openedTiles.has(idx);
                  const isTitleMasked = !item.done && config.hideTitleRow && idx >= 12;
                  const isLocked = !isOpen && (maxReached || isTitleMasked);
                  return `
                    <button
                      type="button"
                      class="poster-tile ${isOpen ? 'opened' : ''} ${isTitleMasked ? 'title-masked' : ''} ${isLocked && !isTitleMasked ? 'locked' : ''}"
                      data-tp-tile="${idx}"
                      ${isOpen || isLocked ? 'disabled' : ''}
                      aria-label="${isTitleMasked ? 'Title zone masked' : `Reveal square ${idx + 1}`}"
                    ></button>
                  `;
                }).join('')}
              </div>
            `
                : posterStatus === 'loading'
                  ? `<div class="poster-placeholder">Loading poster…</div>`
                  : `
                <div class="poster-placeholder error">
                  <div>Poster unavailable${posterErrorReason ? ` (${escapeTeamHtml(posterErrorReason)})` : ''}</div>
                  <div style="display:flex; gap:12px; margin-top:10px;">
                    <button type="button" class="text-action" id="tp-retry-media">Retry</button>
                    <button type="button" class="text-action muted" id="tp-reveal-skip">Reveal →</button>
                  </div>
                </div>
              `
            }
          </div>

          ${
            !item.done && posterStatus === 'ready'
              ? `<div class="poster-tile-hint">${
                  used === 0
                    ? config.hideTitleRow
                      ? 'Tap any of the top 12 squares to unblur faces & clues'
                      : 'Tap any square to unblur a piece of the poster'
                    : maxReached
                      ? 'Max 5 tiles opened — guess or reveal!'
                      : `${TEAM_TILE_MAX_OPENS - used} tile opens left`
                }</div>`
              : ''
          }
        </div>
      `;
    }

    // Quiz card
    const q = item.data;
    const canPickOption = !item.done && item.activeTeamIdx !== null;
    const keys = ['A', 'B', 'C', 'D'];
    return `
      <div class="panel-card" style="margin-bottom:20px;">
        <div class="song-deck-top" style="margin-bottom:14px;">
          <span class="song-clue-tag">Tollywood Quiz · ${pts} ${ptUnit}${item.lockedTeams.size > 0 ? ' (Steal)' : ''}</span>
          ${!item.done ? `<button type="button" class="text-action muted" id="tp-reveal-skip">Reveal Answer</button>` : ''}
        </div>
        ${q.quote ? `<blockquote class="dialogue-quote">${escapeTeamHtml(q.quote)}</blockquote>` : ''}
        <h2 class="question-text" style="margin-bottom:18px;">${escapeTeamHtml(q.prompt)}</h2>
        <div class="options-grid" style="margin-bottom:0;">
          ${item.quizOptions
            .map((opt, idx) => {
              const elim = item.quizEliminated.has(idx);
              let cls = '';
              if (item.done && idx === item.quizCorrectIdx) cls = 'correct';
              else if (elim) cls = 'wrong';
              return `
                <button
                  type="button"
                  class="option-btn ${cls}"
                  data-tp-quiz-opt="${idx}"
                  ${!canPickOption || elim ? 'disabled' : ''}
                >
                  <span class="option-key">${keys[idx]}</span>
                  <span>${escapeTeamHtml(opt)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  // ---- Render: Team Interaction / Buzzer / Verdict Bar ----
  function renderTeamActionArea(item) {
    const allDone = itemStates.every((st) => st.done);
    const isLast = currentIndex === itemStates.length - 1;
    const primaryNextLabel = allDone
      ? 'Final Podium →'
      : isLast
        ? 'Finish Match →'
        : 'Next Round →';

    if (item.done) {
      const winner = item.winnerTeamIdx !== null ? teams[item.winnerTeamIdx] : null;
      return `
        <div class="song-reveal-banner ${winner ? 'correct' : 'wrong'}">
          <div class="reveal-banner-row">
            <div class="reveal-banner-copy">
              <div class="verdict-pill ${winner ? 'correct' : 'wrong'}">
                ${
                  winner
                    ? `✓ ${escapeTeamHtml(winner.name)} Got It! · +${item.earnedPts} ${item.earnedPts === 1 ? 'pt' : 'pts'}${item.isStealWin ? ' (Steal!)' : ''}`
                    : 'No Team Scored'
                }
              </div>
              <div class="song-reveal-movie">${escapeTeamHtml(getAnswerLabel(item))}</div>
            </div>
            <button type="button" class="btn btn-primary reveal-next-cta" id="tp-banner-next">
              ${primaryNextLabel}
            </button>
          </div>
        </div>
      `;
    }

    const pts = getCurrentPoints(item);
    const ptUnit = pts === 1 ? 'pt' : 'pts';
    const stealNote = item.lastWrongNote
      ? `<div class="team-steal-banner">🔥 ${escapeTeamHtml(item.lastWrongNote)}</div>`
      : '';

    // Case 1: Buzzers Open (nobody buzzed in yet)
    if (item.activeTeamIdx === null) {
      return `
        ${stealNote}
        <div class="team-buzzer-wrap">
          <div class="team-buzzer-prompt">
            ${item.lockedTeams.size > 0 ? '🔥 Steal Open — Buzz in to answer!' : `Hit your buzzer when you know it (${pts} ${ptUnit})`}
          </div>
          <div class="team-buzzer-grid team-buzzer-grid-${teams.length}">
            ${teams
              .map((t) => {
                const locked = item.lockedTeams.has(t.id);
                return `
                  <button
                    type="button"
                    class="team-buzzer-btn team-buzzer-${t.color} ${locked ? 'locked' : ''}"
                    data-tp-buzz="${t.id}"
                    ${locked ? 'disabled' : ''}
                  >
                    <span class="buzzer-top-row">
                      <span class="buzzer-bolt">⚡</span>
                      <span class="team-key-cap">${t.key}</span>
                    </span>
                    <span class="buzzer-team-name">${escapeTeamHtml(t.name)}</span>
                    <span class="buzzer-sub">${locked ? 'Locked out' : 'BUZZ IN'}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    // Case 2: A team is active (buzzed in OR their turn!)
    const activeTeam = teams[item.activeTeamIdx];
    const isSteal = item.lockedTeams.size > 0;

    if (item.kind === 'quiz') {
      return `
        ${stealNote}
        <div class="team-active-bar team-active-${activeTeam.color}">
          <div>
            <strong>${config.playStyle === 'buzzer' ? '⚡' : '🔄'} ${escapeTeamHtml(activeTeam.name)}</strong>
            <span>${isSteal ? ' — Pick an option above to STEAL!' : ' — Pick an option above!'}</span>
          </div>
          ${
            config.playStyle === 'buzzer'
              ? `<button type="button" class="text-action muted" id="tp-release-buzz">Cancel buzz</button>`
              : `<button type="button" class="text-action muted" id="tp-mark-wrong">Pass →</button>`
          }
        </div>
      `;
    }

    // Verbal / Host Mode (zero typing — super fast for living room / TV!)
    if (config.answerMode === 'verbal') {
      return `
        ${stealNote}
        <div class="team-judge-card team-active-${activeTeam.color}">
          <div class="team-judge-head">
            <div>
              <span class="team-dot team-dot-${activeTeam.color}"></span>
              <strong>${escapeTeamHtml(activeTeam.name)}</strong>
              <span class="team-judge-worth">
                ${config.playStyle === 'buzzer' ? 'buzzed in' : 'is up'}${isSteal ? ' (Steal!)' : ''} · worth <strong>${pts} ${ptUnit}</strong>
              </span>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              <button type="button" class="text-action" id="tp-toggle-peek">
                ${item.hostPeekOpen ? 'Hide Answer' : '👁 Host Peek'}
              </button>
              ${
                config.playStyle === 'buzzer'
                  ? `<button type="button" class="text-action muted" id="tp-release-buzz">Cancel</button>`
                  : ''
              }
            </div>
          </div>

          ${
            item.hostPeekOpen
              ? `<div class="host-peek-box">Answer: <strong>${escapeTeamHtml(getAnswerLabel(item))}</strong></div>`
              : ''
          }

          <div class="team-judge-actions">
            <button type="button" class="btn btn-success team-judge-btn" id="tp-mark-correct">
              ✓ ${escapeTeamHtml(activeTeam.name)} Got It (+${pts} ${ptUnit})
            </button>
            <button type="button" class="btn btn-danger-outline team-judge-btn" id="tp-mark-wrong">
              ✗ Missed${getUnlockedTeamIndices(item).length > 1 ? ' — Open Steal' : ''}
            </button>
          </div>
        </div>
      `;
    }

    // Auto Dropdown Mode (3,087 Telugu movies searchable dropdown)
    return `
      ${stealNote}
      <div class="team-active-bar team-active-${activeTeam.color}" style="margin-bottom:12px;">
        <div>
          <span class="team-dot team-dot-${activeTeam.color}"></span>
          <strong>${escapeTeamHtml(activeTeam.name)}</strong>
          <span>${isSteal ? ' — Steal attempt' : ' — Pick the movie'} (${pts} ${ptUnit})</span>
        </div>
        <div style="display:flex; gap:10px;">
          <button type="button" class="text-action muted" id="tp-mark-wrong">Pass</button>
          ${
            config.playStyle === 'buzzer'
              ? `<button type="button" class="text-action muted" id="tp-release-buzz">Cancel buzz</button>`
              : ''
          }
        </div>
      </div>

      <div class="movie-combo">
        <div class="movie-combo-bar">
          <input
            type="text"
            id="tp-search-input"
            class="movie-combo-input"
            value="${escapeTeamHtml(item.searchQuery)}"
            placeholder="Type or pick a movie…"
            autocomplete="off"
            spellcheck="false"
            aria-label="Search and select a Telugu movie"
          />
          <button type="button" class="movie-combo-chevron" id="tp-dropdown-toggle" aria-label="Toggle movie list">▾</button>
          <button type="button" class="btn btn-secondary movie-clue-btn" id="tp-reveal-skip">Reveal</button>
        </div>
        <div class="movie-dropdown" id="tp-dropdown-list" hidden role="listbox"></div>
      </div>
    `;
  }

  // ---- Render: Playing Screen ----
  function renderPlaying() {
    const prevInput =
      document.activeElement && document.activeElement.id === 'tp-search-input'
        ? document.activeElement
        : null;
    const prevSelStart = prevInput ? prevInput.selectionStart : null;
    const prevSelEnd = prevInput ? prevInput.selectionEnd : null;

    const item = getCurrentItem();
    if (!item) return;

    const answeredCount = itemStates.filter((st) => st.done).length;
    const roundPct = Math.round((answeredCount / itemStates.length) * 100);
    const allDone = answeredCount === itemStates.length;
    const isLast = currentIndex === itemStates.length - 1;

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="stage-wrap">
          <div class="team-scoreboard team-scoreboard-${teams.length}" aria-label="Team scores">
            ${teams
              .map((t) => {
                const isActive = !item.done && item.activeTeamIdx === t.id;
                const isLocked = !item.done && item.lockedTeams.has(t.id);
                const isWinner = item.done && item.winnerTeamIdx === t.id;
                return `
                  <div class="team-score-chip team-accent-${t.color} ${isActive ? 'active' : ''} ${isLocked ? 'locked' : ''} ${isWinner ? 'won' : ''}">
                    <div class="team-score-top">
                      <span class="team-dot team-dot-${t.color}"></span>
                      <span class="team-score-name">${escapeTeamHtml(t.name)}</span>
                    </div>
                    <div class="team-score-val">${t.score}</div>
                  </div>
                `;
              })
              .join('')}
          </div>

          <div class="timer-track">
            <div class="timer-fill" style="width: ${roundPct}%"></div>
          </div>

          <div class="round-step-nav" aria-label="Round navigation">
            <button type="button" class="round-nav-btn" id="tp-prev" ${currentIndex === 0 ? 'disabled' : ''}>
              ← Prev
            </button>
            <div class="round-step-pills">
              ${itemStates
                .map((st, idx) => {
                  const cls = st.done ? (st.winnerTeamIdx !== null ? 'ok' : 'miss') : '';
                  const sym = st.done ? (st.winnerTeamIdx !== null ? '✓' : '✗') : String(idx + 1);
                  return `<button type="button" class="round-step-pill ${cls} ${idx === currentIndex ? 'current' : ''}" data-tp-jump="${idx}" aria-label="Round ${idx + 1}">${sym}</button>`;
                })
                .join('')}
            </div>
            <button type="button" class="round-nav-btn" id="tp-nav-next">
              ${isLast ? (allDone ? 'Podium →' : 'Finish →') : 'Next →'}
            </button>
          </div>

          ${renderMediaDeck(item)}
          ${renderTeamActionArea(item)}

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button type="button" class="text-action muted" id="tp-quit">End Match</button>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              ${
                currentIndex > 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="tp-foot-prev">← Prev</button>`
                  : ''
              }
              <button type="button" class="btn ${item.done || allDone ? 'btn-primary' : 'btn-secondary'} btn-sm" id="tp-foot-next">
                ${allDone ? 'Final Podium →' : isLast ? 'Finish Match →' : 'Next →'}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Wire Navigation
    container.querySelectorAll('[data-tp-jump]').forEach((btn) => {
      btn.addEventListener('click', () => goToRound(Number(btn.dataset.tpJump)));
    });
    const prevBtn = container.querySelector('#tp-prev');
    if (prevBtn) prevBtn.addEventListener('click', () => goToRound(currentIndex - 1));
    const footPrevBtn = container.querySelector('#tp-foot-prev');
    if (footPrevBtn) footPrevBtn.addEventListener('click', () => goToRound(currentIndex - 1));
    const navNextBtn = container.querySelector('#tp-nav-next');
    if (navNextBtn) {
      navNextBtn.addEventListener('click', () => {
        if (isLast) finishMatch();
        else goToRound(currentIndex + 1);
      });
    }
    const footNextBtn = container.querySelector('#tp-foot-next');
    if (footNextBtn) footNextBtn.addEventListener('click', advanceRound);
    const bannerNextBtn = container.querySelector('#tp-banner-next');
    if (bannerNextBtn) bannerNextBtn.addEventListener('click', advanceRound);

    const quitBtn = container.querySelector('#tp-quit');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        stopAudio(true);
        renderLobby();
      });
    }

    // Wire Audio controls
    const playBtn = container.querySelector('#tp-audio-play');
    if (playBtn) playBtn.addEventListener('click', toggleAudioPlayback);
    const scrubber = container.querySelector('#tp-audio-scrubber');
    if (scrubber) {
      scrubber.addEventListener('click', (e) => {
        if (!sharedAudio || audioStatus !== 'ready') return;
        const rect = scrubber.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        try {
          sharedAudio.currentTime = ratio * getCurrentMaxClipSeconds();
        } catch {
          // Ignore
        }
        audioProgressPct = ratio * 100;
        syncAudioUI();
      });
    }

    const showLyricBtn = container.querySelector('#tp-show-lyric');
    if (showLyricBtn) {
      showLyricBtn.addEventListener('click', () => {
        playClick();
        item.lyricManuallyShown = true;
        renderPlaying();
      });
    }

    const retryBtn = container.querySelector('#tp-retry-media');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        playClick();
        if (item.kind === 'song') clearPreviewCache(item.data.id);
        else clearPosterCache(item.data.id);
        loadCurrentItem();
      });
    }

    const clueBtn = container.querySelector('#tp-btn-clue');
    if (clueBtn) clueBtn.addEventListener('click', stepClueOrSharpen);

    const revealSkipBtn = container.querySelector('#tp-reveal-skip');
    if (revealSkipBtn) revealSkipBtn.addEventListener('click', revealNoWinner);

    // Wire Tiles
    container.querySelectorAll('[data-tp-tile]').forEach((btn) => {
      btn.addEventListener('click', () => openTeamTileAt(Number(btn.dataset.tpTile)));
    });

    // Wire Quiz options
    container.querySelectorAll('[data-tp-quiz-opt]').forEach((btn) => {
      btn.addEventListener('click', () => submitQuizChoice(Number(btn.dataset.tpQuizOpt)));
    });

    // Wire Buzzers & Host Judge buttons
    container.querySelectorAll('[data-tp-buzz]').forEach((btn) => {
      btn.addEventListener('click', () => buzzTeam(Number(btn.dataset.tpBuzz)));
    });

    const releaseBtn = container.querySelector('#tp-release-buzz');
    if (releaseBtn) releaseBtn.addEventListener('click', releaseBuzz);

    const peekBtn = container.querySelector('#tp-toggle-peek');
    if (peekBtn) {
      peekBtn.addEventListener('click', () => {
        playClick();
        item.hostPeekOpen = !item.hostPeekOpen;
        renderPlaying();
      });
    }

    const markCorrectBtn = container.querySelector('#tp-mark-correct');
    if (markCorrectBtn) markCorrectBtn.addEventListener('click', awardActiveTeam);

    const markWrongBtn = container.querySelector('#tp-mark-wrong');
    if (markWrongBtn) markWrongBtn.addEventListener('click', () => markActiveTeamWrong(''));

    // Wire Dropdown (when answerMode === 'dropdown')
    const inputEl = container.querySelector('#tp-search-input');
    const chevronBtn = container.querySelector('#tp-dropdown-toggle');
    const listEl = container.querySelector('#tp-dropdown-list');

    if (listEl) {
      listEl.addEventListener('scroll', () => {
        if (dropdownRenderedCount >= currentMatches.length) return;
        if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 80) {
          const prevCount = dropdownRenderedCount;
          dropdownRenderedCount = Math.min(
            currentMatches.length,
            dropdownRenderedCount + TEAM_DROPDOWN_BATCH
          );
          renderDropdownItems(listEl, currentMatches, prevCount, dropdownRenderedCount);
        }
      });
    }

    if (inputEl) {
      inputEl.addEventListener('focus', () => {
        dropdownOpen = true;
        dropdownRenderedCount = TEAM_DROPDOWN_BATCH;
        updateDropdownDOM();
      });
      inputEl.addEventListener('input', (e) => {
        item.searchQuery = e.target.value;
        dropdownOpen = true;
        highlightedIdx = 0;
        dropdownRenderedCount = TEAM_DROPDOWN_BATCH;
        updateDropdownDOM();
      });
      inputEl.addEventListener('keydown', (e) => {
        const matches = getFilteredMovies(item.searchQuery);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          dropdownOpen = true;
          if (matches.length > 0) highlightedIdx = (highlightedIdx + 1) % matches.length;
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
          const exact = allMovies.find(
            (t) => normalizeTeamText(t) === normalizeTeamText(item.searchQuery)
          );
          if (exact) submitDropdownGuess(exact);
          else if (dropdownOpen && matches[highlightedIdx]) {
            submitDropdownGuess(matches[highlightedIdx]);
          }
        }
      });
    }

    if (chevronBtn) {
      chevronBtn.addEventListener('click', () => {
        dropdownOpen = !dropdownOpen;
        dropdownRenderedCount = TEAM_DROPDOWN_BATCH;
        updateDropdownDOM();
        if (dropdownOpen && inputEl) inputEl.focus();
      });
    }

    if (prevInput && inputEl && !item.done) {
      inputEl.focus();
      if (typeof prevSelStart === 'number' && typeof prevSelEnd === 'number') {
        try {
          inputEl.setSelectionRange(prevSelStart, prevSelEnd);
        } catch {
          // Ignore
        }
      }
    }

    if (dropdownOpen) updateDropdownDOM();
    if (item.kind === 'song') syncAudioUI();
  }

  // ---- Render: Team Victory Podium ----
  function renderResults() {
    const ranked = [...teams].sort((a, b) => b.score - a.score || b.hits - a.hits);
    const topScore = ranked[0] ? ranked[0].score : 0;
    const winners = ranked.filter((t) => t.score === topScore && topScore > 0);

    let headline = 'Match Complete!';
    let subline = 'Ready for a rematch?';
    if (winners.length === 1) {
      headline = `🏆 ${winners[0].name} Wins!`;
      subline = `Finished on top with ${winners[0].score} ${winners[0].score === 1 ? 'pt' : 'pts'} across ${itemStates.length} rounds.`;
    } else if (winners.length > 1) {
      headline = `🤝 It's a Tie!`;
      subline = `${winners.map((w) => w.name).join(' & ')} tied at ${topScore} pts!`;
    }

    const kindNames = { song: 'Song', blur: 'Poster Blur', tiles: 'Poster Tiles', quiz: 'Quiz' };

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card">
          <div class="verdict-banner">
            <div class="eyebrow-label">Team Party Results</div>
            <h1 class="verdict-title">${escapeTeamHtml(headline)}</h1>
            <p class="verdict-sub">${escapeTeamHtml(subline)}</p>
          </div>

          <div class="team-podium-list">
            ${ranked
              .map(
                (t, rankIdx) => `
              <div class="team-podium-row team-accent-${t.color} ${rankIdx === 0 && t.score > 0 ? 'champion' : ''}">
                <div class="team-podium-left">
                  <span class="team-rank-num">#${rankIdx + 1}</span>
                  <span class="team-dot team-dot-${t.color}"></span>
                  <div>
                    <div class="team-podium-name">${escapeTeamHtml(t.name)}</div>
                    <div class="team-podium-meta">${t.hits} correct${t.steals > 0 ? ` · ${t.steals} ${t.steals === 1 ? 'steal' : 'steals'}` : ''}</div>
                  </div>
                </div>
                <div class="team-podium-score">${t.score} <span>pts</span></div>
              </div>
            `
              )
              .join('')}
          </div>

          <button type="button" class="review-toggle-btn" id="tp-toggle-review" aria-expanded="${showReview}">
            <span>Round-by-Round Recap (${itemStates.length} rounds)</span>
            <span>${showReview ? '▴' : '▾'}</span>
          </button>

          ${
            showReview
              ? `
            <div class="review-list">
              ${itemStates
                .map((st, idx) => {
                  const winner = st.winnerTeamIdx !== null ? teams[st.winnerTeamIdx] : null;
                  return `
                    <div class="review-item ${winner ? 'ok' : 'miss'}">
                      <div class="review-q">${idx + 1}. [${kindNames[st.kind]}] ${escapeTeamHtml(getAnswerLabel(st))}</div>
                      <div class="review-a">
                        ${
                          winner
                            ? `${escapeTeamHtml(winner.name)} · +${st.earnedPts} ${st.earnedPts === 1 ? 'pt' : 'pts'}${st.isStealWin ? ' (Steal)' : ''}`
                            : 'No team scored'
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
              : ''
          }

          <div class="lobby-footer">
            <button type="button" class="text-action" id="tp-res-hub">← Hub</button>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary" id="tp-res-lobby">Team Lobby</button>
              <button type="button" class="btn btn-primary" id="tp-res-rematch">Rematch</button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#tp-toggle-review').addEventListener('click', () => {
      playClick();
      showReview = !showReview;
      renderResults();
    });
    container.querySelector('#tp-res-hub').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });
    container.querySelector('#tp-res-lobby').addEventListener('click', () => {
      playClick();
      renderLobby();
    });
    container.querySelector('#tp-res-rematch').addEventListener('click', startMatch);
  }

  renderLobby();

  return {
    destroy() {
      posterLoadToken += 1;
      audioLoadToken += 1;
      stopAudio(true);
      clearScoreFloat();
      document.removeEventListener('click', handleGlobalClick);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    },
  };
}
