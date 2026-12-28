// Poster Tiles — 16-Square Click-to-Unblur Telugu Movie Guessing Game
// Divides each theatrical poster into a 4x4 grid (16 squares).
// Tap squares to unblur faces/details (1 tile = 5 pts -> 2 = 4 -> 3 = 3 -> 4 = 2 -> 5 = 1 pt).
// One-shot selection from 1,985+ Telugu films dropdown -> full reveal -> 2s hold -> auto-advance.

import { TOLLYWOOD_POSTERS } from '../data/tollywood-posters.js';
import { TOLLYWOOD_MOVIES } from '../data/tollywood-movies.js';
import { TOLLYWOOD_MOVIE_TITLES } from '../data/tollywood-movie-titles.js';
import { ERA_LABELS } from '../data/tollywood-questions.js';
import { resolvePosterUrl, clearPosterCache, verifyImageLoads } from '../poster-resolver.js';
import { getActiveDraftPosters, getActiveDraftMovies } from '../dev-drafts.js';
import {
  recordTileGameResult,
  getSeenTilePosterIds,
  markTilePostersSeen,
} from '../storage.js';
import {
  playClick,
  playCorrect,
  playWrong,
  playFanfare,
} from '../sound.js';

const TILE_AUTO_ADVANCE_MS = 2000;
const TILE_DROPDOWN_BATCH = 100;
const TILE_GRID_TOTAL = 16;
const TILE_MAX_OPENS = 5;

function shuffleTilePosters(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeTileHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeTileText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getAllActiveTilePosters() {
  return [...TOLLYWOOD_POSTERS, ...getActiveDraftPosters()];
}

function buildTileMoviesList() {
  const map = new Map();
  for (const p of getAllActiveTilePosters()) {
    const k = normalizeTileText(p.movie);
    if (k && !map.has(k)) map.set(k, p.movie.trim());
  }
  for (const m of TOLLYWOOD_MOVIES) {
    const k = normalizeTileText(m.title);
    if (k && !map.has(k)) map.set(k, m.title.trim());
  }
  for (const dm of getActiveDraftMovies()) {
    const title = typeof dm === 'string' ? dm : dm && dm.title;
    const k = normalizeTileText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  for (const title of TOLLYWOOD_MOVIE_TITLES) {
    const k = normalizeTileText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function getFilteredTilePool(era) {
  const all = getAllActiveTilePosters();
  const base = all.filter((p) => era === 'all' || p.era === era);
  const seenSet = new Set(getSeenTilePosterIds());
  const unseen = shuffleTilePosters(base.filter((p) => !seenSet.has(p.id)));
  const seen = shuffleTilePosters(base.filter((p) => seenSet.has(p.id)));
  return {
    pool: [...unseen, ...seen],
    freshCount: unseen.length,
  };
}

function pointsForOpenedTiles(openedCount) {
  if (openedCount <= 1) return 5;
  if (openedCount === 2) return 4;
  if (openedCount === 3) return 3;
  if (openedCount === 4) return 2;
  return 1;
}

function getTileVerdict(accuracy) {
  if (accuracy >= 90) {
    return {
      title: 'Tile Sleuth',
      sub: 'One square is all you need — incredible Telugu face & poster recognition.',
    };
  }
  if (accuracy >= 75) {
    return {
      title: 'Sharp Spotter',
      sub: 'Great instincts picking the right squares across eras.',
    };
  }
  if (accuracy >= 50) {
    return {
      title: 'Grid Explorer',
      sub: 'Solid round! Try another 5-poster burst to nail more 1-tile hits.',
    };
  }
  return {
    title: 'Warming Up',
    sub: 'Aim for center squares where hero faces usually sit — try another round!',
  };
}

export function createPosterTiles({ container, onBackToHub, onStateChange }) {
  const config = {
    era: 'all',
    length: 5,
    hideTitleRow: true,
  };

  let allMovies = buildTileMoviesList();
  let phase = 'lobby'; // lobby | playing | results
  let showCustomize = false;
  let showReview = false;
  let rounds = [];
  let itemStates = [];
  let currentIndex = 0;
  let openedTiles = new Set(); // indices 0..15 for current poster
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let correctCount = 0;
  let oneTileHits = 0;
  let roundDone = false;
  let roundWon = false;
  let lastPickedMovie = '';
  let lastEarnedPts = 0;
  let reviewLog = [];
  let lastResult = null;

  // Poster load state
  let posterStatus = 'loading'; // loading | ready | unavailable
  let posterUrl = '';
  let posterErrorReason = '';
  let posterLoadToken = 0;

  // Dropdown state
  let searchQuery = '';
  let dropdownOpen = false;
  let highlightedIdx = 0;
  let dropdownRenderedCount = TILE_DROPDOWN_BATCH;
  let currentMatches = [];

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
    const sub = openedTiles.size <= 1 ? `<span class="score-float-sub">1-Tile Hit</span>` : '';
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
      openedTiles: new Set(openedTiles),
      done: roundDone,
      won: roundWon,
      pickedMovie: lastPickedMovie,
      earnedPts: lastEarnedPts,
      searchQuery,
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
    const firstOpen = itemStates.findIndex((st) => !st.done);
    return firstOpen;
  }

  function getFilteredMovies(query) {
    const q = normalizeTileText(query);
    if (!q) return allMovies;

    const starts = [];
    const contains = [];
    for (const title of allMovies) {
      const norm = normalizeTileText(title);
      if (norm.startsWith(q)) starts.push(title);
      else if (norm.includes(q)) contains.push(title);
    }
    return [...starts, ...contains];
  }

  function findExactMovieMatch(query) {
    const q = normalizeTileText(query);
    if (!q) return null;
    return allMovies.find((title) => normalizeTileText(title) === q) || null;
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
    const isInput = e.target && e.target.id === 'tile-search-input';
    if (roundDone && e.key === 'Enter') {
      e.preventDefault();
      advancePoster();
      return;
    }
    if (!isInput && e.key === 'ArrowLeft' && currentIndex > 0) {
      e.preventDefault();
      goToPoster(currentIndex - 1);
    } else if (!isInput && e.key === 'ArrowRight' && currentIndex + 1 < rounds.length) {
      e.preventDefault();
      goToPoster(currentIndex + 1);
    }
  }

  document.addEventListener('click', handleGlobalClick);
  window.addEventListener('keydown', handleGlobalKeyDown);

  let backupPool = [];

  function trySwapBrokenPoster(skipAttempt) {
    if (roundDone || backupPool.length === 0 || skipAttempt >= 6) return false;
    const replacement = backupPool.shift();
    rounds[currentIndex] = replacement;
    openedTiles = new Set();
    searchQuery = '';
    itemStates[currentIndex] = {
      openedTiles: new Set(),
      done: false,
      won: false,
      pickedMovie: '',
      earnedPts: 0,
      searchQuery: '',
    };
    return true;
  }

  function startRound() {
    playClick();
    allMovies = buildTileMoviesList();

    const { pool } = getFilteredTilePool(config.era);
    const count = Math.min(config.length, pool.length);
    rounds = pool.slice(0, count);
    backupPool = pool.slice(count);
    itemStates = rounds.map(() => ({
      openedTiles: new Set(),
      done: false,
      won: false,
      pickedMovie: '',
      earnedPts: 0,
      searchQuery: '',
    }));

    phase = 'playing';
    currentIndex = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    correctCount = 0;
    oneTileHits = 0;
    reviewLog = [];
    lastResult = null;
    showReview = false;

    loadPoster();
  }

  async function resolveAndAttachPoster(entry, token, skipAttempt = 0) {
    const res = await resolvePosterUrl(entry);
    if (token !== posterLoadToken || phase !== 'playing') return;

    if (res.url) {
      const imgOk = await verifyImageLoads(res.url);
      if (token !== posterLoadToken || phase !== 'playing') return;

      if (imgOk) {
        posterUrl = res.url;
        posterErrorReason = '';
        posterStatus = 'ready';
        markTilePostersSeen([entry.id], Math.max(400, getAllActiveTilePosters().length - 15));
        renderPlaying();

        // Prefetch next poster quietly
        if (currentIndex + 1 < rounds.length) {
          resolvePosterUrl(rounds[currentIndex + 1]).then((nextRes) => {
            if (nextRes && nextRes.url && typeof Image !== 'undefined') {
              const preload = new Image();
              preload.referrerPolicy = 'no-referrer';
              preload.src = nextRes.url;
            }
          });
        }
        return;
      }

      // Image URL returned but failed to load/decode — clear cache and auto-swap silently
      clearPosterCache(entry.id);
      if (trySwapBrokenPoster(skipAttempt)) {
        return resolveAndAttachPoster(rounds[currentIndex], token, skipAttempt + 1);
      }
      posterUrl = '';
      posterErrorReason = 'Poster image failed to load';
      posterStatus = 'unavailable';
      renderPlaying();
      return;
    }

    // Wikipedia lookup failed — silently swap in the next working poster unless network is completely blocked
    if (!res.networkBlocked && trySwapBrokenPoster(skipAttempt)) {
      return resolveAndAttachPoster(rounds[currentIndex], token, skipAttempt + 1);
    }

    posterUrl = '';
    posterErrorReason = res.reason || 'Poster image unavailable';
    posterStatus = 'unavailable';
    renderPlaying();
  }

  async function loadPoster() {
    clearScoreFloat();
    const st = itemStates[currentIndex];
    openedTiles = new Set(st.openedTiles);
    roundDone = st.done;
    roundWon = st.won;
    lastPickedMovie = st.pickedMovie;
    lastEarnedPts = st.earnedPts;
    searchQuery = st.searchQuery || '';
    dropdownOpen = false;
    highlightedIdx = 0;
    dropdownRenderedCount = TILE_DROPDOWN_BATCH;
    posterUrl = '';
    posterErrorReason = '';
    posterStatus = 'loading';

    const entry = rounds[currentIndex];
    const token = ++posterLoadToken;
    renderPlaying();
    await resolveAndAttachPoster(entry, token);
  }

  function goToPoster(targetIdx) {
    if (targetIdx < 0 || targetIdx >= rounds.length || targetIdx === currentIndex) return;
    playClick();
    saveCurrentItemState();
    currentIndex = targetIdx;
    loadPoster();
  }

  async function retryCurrentPoster() {
    const entry = rounds[currentIndex];
    if (!entry || phase !== 'playing') return;
    playClick();
    clearPosterCache(entry.id);
    const token = ++posterLoadToken;
    posterStatus = 'loading';
    posterErrorReason = '';
    renderPlaying();
    await resolveAndAttachPoster(entry, token);
  }

  // Opens a single square in place (smoothly unblurs 1/16th of the poster with zero DOM rebuild)
  function openTileAt(idx) {
    if (roundDone || posterStatus !== 'ready') return;
    if (config.hideTitleRow && idx >= 12) return;
    if (openedTiles.has(idx)) return;
    if (openedTiles.size >= TILE_MAX_OPENS) return;

    playClick();
    openedTiles.add(idx);
    saveCurrentItemState();

    const tileEl = container.querySelector(`[data-tile-idx="${idx}"]`);
    if (tileEl) {
      tileEl.classList.add('opened');
      tileEl.disabled = true;
    }

    const used = openedTiles.size;
    const pts = pointsForOpenedTiles(used);
    const ptUnit = pts === 1 ? 'pt' : 'pts';

    const tagEl = container.querySelector('#tile-status-tag');
    if (tagEl) {
      tagEl.textContent = `Tiles: ${used} / ${TILE_MAX_OPENS} · ${pts} ${ptUnit}`;
    }

    const hintEl = container.querySelector('#tile-tap-hint');
    if (hintEl) {
      hintEl.textContent =
        used >= TILE_MAX_OPENS
          ? 'Max 5 tiles opened — pick the movie below or Give Up'
          : `Tap another square to unblur (${TILE_MAX_OPENS - used} left)`;
    }

    container.querySelectorAll('[data-tile-pip]').forEach((pip) => {
      const n = Number(pip.dataset.tilePip);
      pip.classList.toggle('active', n <= used);
      pip.classList.toggle('current', n === used);
    });

    // Lock remaining closed squares once 5 tiles are opened
    if (used >= TILE_MAX_OPENS) {
      container.querySelectorAll('.poster-tile:not(.opened)').forEach((btn) => {
        btn.classList.add('locked');
        btn.disabled = true;
      });
    }
  }

  function submitTileGuess(rawMovie) {
    if (roundDone) return;
    const matched = findExactMovieMatch(rawMovie);
    if (!matched) return;

    const entry = rounds[currentIndex];
    const isRight = normalizeTileText(matched) === normalizeTileText(entry.movie);
    finishSinglePoster(isRight, matched);
  }

  function finishSinglePoster(won, finalGuess) {
    if (roundDone) return;
    roundDone = true;
    roundWon = won;
    lastPickedMovie = finalGuess;
    dropdownOpen = false;

    const tilesUsed = openedTiles.size;
    let earned = 0;

    if (won) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      if (tilesUsed <= 1) oneTileHits += 1;
      earned = pointsForOpenedTiles(tilesUsed);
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

  function advancePoster() {
    playClick();
    saveCurrentItemState();
    if (allItemsAnswered()) {
      finishRound();
      return;
    }
    const nextIdx = getNextTargetIndex();
    if (nextIdx !== -1 && nextIdx !== currentIndex) {
      currentIndex = nextIdx;
      loadPoster();
    } else {
      finishRound();
    }
  }

  function finishRound() {
    clearScoreFloat();
    saveCurrentItemState();
    phase = 'results';

    reviewLog = rounds.map((entry, idx) => {
      const st = itemStates[idx];
      return {
        movie: entry.movie,
        year: entry.year,
        chosen: st.done ? st.pickedMovie : 'Skipped',
        status: st.done ? (st.won ? 'ok' : 'miss') : 'skip',
        tilesUsed: st.openedTiles.size,
        earned: st.earnedPts || 0,
      };
    });

    const total = rounds.length;
    const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    markTilePostersSeen(
      rounds.map((p) => p.id),
      Math.max(40, getAllActiveTilePosters().length - 10)
    );

    const recorded = recordTileGameResult({
      score,
      accuracy,
      era: config.era,
      correct: correctCount,
      total,
      bestStreak,
      oneTileHits,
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

  function renderLobby() {
    clearScoreFloat();
    phase = 'lobby';
    showReview = false;
    allMovies = buildTileMoviesList();
    const { pool } = getFilteredTilePool(config.era);
    const available = pool.length;
    const effectiveLen = Math.min(config.length, available);

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card lobby-card">
          <div class="lobby-header">
            <h1>Poster Tiles</h1>
            <button type="button" class="text-action" id="btn-tile-back">← Hub</button>
          </div>

          <div class="mode-segment mode-segment-4" role="radiogroup" aria-label="Era">
            ${Object.entries(ERA_LABELS)
              .map(
                ([key, label]) => `
              <button
                type="button"
                class="mode-seg-btn ${config.era === key ? 'selected' : ''}"
                data-tile-era="${key}"
                aria-pressed="${config.era === key}"
              >
                ${escapeTileHtml(key === 'all' ? 'All' : label)}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="lobby-summary-row">
            <span class="lobby-summary-text">${config.length} posters · ${config.hideTitleRow ? 'Bottom title row masked' : 'All 16 tiles open'} · One try</span>
            <button type="button" class="text-action" id="btn-tile-customize" aria-expanded="${showCustomize}">
              ${showCustomize ? 'Hide options ▴' : 'Customize ▾'}
            </button>
          </div>

          ${
            showCustomize
              ? `
            <div class="customize-drawer">
              <div class="config-row-2">
                <div class="config-group">
                  <span class="config-label">Posters per Round</span>
                  <div class="pill-selector">
                    ${[5, 10, 20, 30]
                      .map(
                        (len) => `
                      <button type="button" class="choice-pill ${config.length === len ? 'selected' : ''}" data-tile-len="${len}">${len}</button>
                    `
                      )
                      .join('')}
                  </div>
                </div>
                <div class="config-group">
                  <span class="config-label">Mask Bottom Title Row</span>
                  <div class="pill-selector">
                    <button type="button" class="choice-pill ${config.hideTitleRow ? 'selected' : ''}" data-tile-mask="on">On</button>
                    <button type="button" class="choice-pill ${!config.hideTitleRow ? 'selected' : ''}" data-tile-mask="off">Off</button>
                  </div>
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="lobby-cta">
            <button type="button" class="btn btn-primary btn-block" id="btn-start-tiles" ${available === 0 ? 'disabled' : ''}>
              Start Round
            </button>
            <div class="lobby-hint">1 tile (5 pts) · 2 (4) · 3 (3) · 4 (2) · 5 tiles (1 pt) · ${effectiveLen} of ${available} posters</div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-tile-back').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-tile-customize').addEventListener('click', () => {
      playClick();
      showCustomize = !showCustomize;
      renderLobby();
    });

    container.querySelectorAll('[data-tile-era]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.era = btn.dataset.tileEra;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tile-len]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.length = Number(btn.dataset.tileLen);
        renderLobby();
      });
    });

    container.querySelectorAll('[data-tile-mask]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.hideTitleRow = btn.dataset.tileMask === 'on';
        renderLobby();
      });
    });

    container.querySelector('#btn-start-tiles').addEventListener('click', startRound);
  }

  function renderDropdownItems(listEl, matches, startIdx, endIdx) {
    const frag = document.createDocumentFragment();
    for (let idx = startIdx; idx < endIdx && idx < matches.length; idx += 1) {
      const title = matches[idx];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `movie-option${idx === highlightedIdx ? ' highlighted' : ''}`;
      btn.dataset.moviePick = title;
      btn.textContent = title;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        submitTileGuess(title);
      });
      frag.appendChild(btn);
    }
    listEl.appendChild(frag);
  }

  function updateDropdownDOM(scrollToActive = false) {
    const listEl = container.querySelector('#tile-dropdown-list');
    if (!listEl) return;

    if (!dropdownOpen || roundDone) {
      listEl.hidden = true;
      return;
    }

    currentMatches = getFilteredMovies(searchQuery);
    if (highlightedIdx >= currentMatches.length) {
      highlightedIdx = Math.max(0, currentMatches.length - 1);
    }
    if (highlightedIdx >= dropdownRenderedCount) {
      dropdownRenderedCount = highlightedIdx + TILE_DROPDOWN_BATCH;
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

  function renderPlaying() {
    const prevInput =
      document.activeElement && document.activeElement.id === 'tile-search-input'
        ? document.activeElement
        : null;
    const prevSelStart = prevInput ? prevInput.selectionStart : null;
    const prevSelEnd = prevInput ? prevInput.selectionEnd : null;

    const entry = rounds[currentIndex];
    const answeredCount = getAnsweredCount();
    const roundPct = Math.round((answeredCount / rounds.length) * 100);
    const used = openedTiles.size;
    const curPts = pointsForOpenedTiles(used);
    const ptUnit = curPts === 1 ? 'pt' : 'pts';
    const maxReached = used >= TILE_MAX_OPENS;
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
            <button type="button" class="round-nav-btn" id="btn-tile-prev" ${currentIndex === 0 ? 'disabled' : ''}>
              ← Prev
            </button>
            <div class="round-step-pills">
              ${rounds
                .map((_, idx) => {
                  const st = itemStates[idx];
                  const cls = st.done ? (st.won ? 'ok' : 'miss') : '';
                  const sym = st.done ? (st.won ? '✓' : '✗') : String(idx + 1);
                  return `<button type="button" class="round-step-pill ${cls} ${idx === currentIndex ? 'current' : ''}" data-tile-jump="${idx}" aria-label="Go to poster ${idx + 1}">${sym}</button>`;
                })
                .join('')}
            </div>
            <button type="button" class="round-nav-btn" id="btn-tile-nav-next">
              ${isLast ? (allDone ? 'Results →' : 'Finish →') : 'Next →'}
            </button>
          </div>

          <div class="poster-deck">
            <div class="song-deck-top">
              <span class="song-clue-tag" id="tile-status-tag">
                ${
                  roundDone
                    ? `${escapeTileHtml(entry.movie)} (${entry.year})`
                    : `Tiles: ${used} / ${TILE_MAX_OPENS} · ${curPts} ${ptUnit}`
                }
              </span>
              ${
                !roundDone
                  ? `
                <div class="clue-pips" aria-label="${used} of ${TILE_MAX_OPENS} tiles opened">
                  ${[1, 2, 3, 4, 5]
                    .map(
                      (n) => `
                    <span
                      class="clue-pip ${n <= used ? 'active' : ''} ${n === used ? 'current' : ''}"
                      data-tile-pip="${n}"
                    ></span>
                  `
                    )
                    .join('')}
                </div>
              `
                  : ''
              }
            </div>

            <div class="poster-frame tile-frame ${roundDone ? 'revealed' : ''}">
              ${
                posterStatus === 'ready' && posterUrl
                  ? `
                <img
                  class="poster-blur-img"
                  src="${escapeTileHtml(posterUrl)}"
                  alt="${roundDone ? escapeTileHtml(`${entry.movie} theatrical poster`) : 'Covered Telugu movie poster'}"
                  draggable="false"
                  referrerpolicy="no-referrer"
                />
                <div class="tile-grid-overlay ${roundDone ? 'all-open' : ''}" aria-label="16 poster tiles">
                  ${Array.from({ length: TILE_GRID_TOTAL }, (_, idx) => {
                    const isOpen = roundDone || openedTiles.has(idx);
                    const isTitleMasked = !roundDone && config.hideTitleRow && idx >= 12;
                    const isLocked = !isOpen && (maxReached || isTitleMasked);
                    return `
                      <button
                        type="button"
                        class="poster-tile ${isOpen ? 'opened' : ''} ${isTitleMasked ? 'title-masked' : ''} ${isLocked && !isTitleMasked ? 'locked' : ''}"
                        data-tile-idx="${idx}"
                        ${isOpen || isLocked ? 'disabled' : ''}
                        aria-label="${isTitleMasked ? 'Title zone masked until reveal' : `Reveal square ${idx + 1}`}"
                      ></button>
                    `;
                  }).join('')}
                </div>
              `
                  : posterStatus === 'loading'
                    ? `<div class="poster-placeholder">Loading poster…</div>`
                    : `
                  <div class="poster-placeholder error">
                    <div>Poster unavailable${posterErrorReason ? ` (${escapeTileHtml(posterErrorReason)})` : ''}</div>
                    <div style="display:flex; gap:12px; margin-top:10px;">
                      <button type="button" class="text-action" id="btn-retry-tile">Retry poster</button>
                      <button type="button" class="text-action muted" id="btn-skip-tile">Reveal →</button>
                    </div>
                  </div>
                `
              }
            </div>

            ${
              !roundDone && posterStatus === 'ready'
                ? `<div class="poster-tile-hint" id="tile-tap-hint">${
                    used === 0
                      ? config.hideTitleRow
                        ? 'Tap any of the top 12 squares to unblur faces & clues (bottom title row masked)'
                        : 'Tap any square to unblur a piece of the poster (1 tile = 5 pts)'
                      : maxReached
                        ? 'Max 5 tiles opened — pick the movie below or Give Up'
                        : `Tap another square to unblur (${TILE_MAX_OPENS - used} left)`
                  }</div>`
                : ''
            }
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
                      ? `<div class="song-reveal-label">You picked ${escapeTileHtml(lastPickedMovie)} · Answer:</div>`
                      : ''
                  }
                  <div class="song-reveal-movie">${escapeTileHtml(entry.movie)} (${entry.year})</div>
                </div>
                <button type="button" class="btn btn-primary reveal-next-cta" id="btn-tile-banner-next">
                  ${primaryNextLabel}
                </button>
              </div>
            </div>
          `
              : `
            <h2 class="question-text song-prompt">Which Telugu movie is behind the tiles?</h2>

            <div class="movie-combo">
              <div class="movie-combo-bar">
                <input
                  type="text"
                  id="tile-search-input"
                  class="movie-combo-input"
                  value="${escapeTileHtml(searchQuery)}"
                  placeholder="Type or pick a movie…"
                  autocomplete="off"
                  spellcheck="false"
                  aria-label="Search and select a Telugu movie"
                />
                <button type="button" class="movie-combo-chevron" id="btn-tile-toggle" aria-label="Toggle movie list">▾</button>
                <button type="button" class="btn btn-secondary movie-clue-btn" id="btn-tile-giveup">
                  Give Up
                </button>
              </div>
              <div class="movie-dropdown" id="tile-dropdown-list" hidden role="listbox"></div>
            </div>
          `
          }

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button type="button" class="text-action muted" id="btn-tile-quit">Quit</button>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              ${
                currentIndex > 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-tile-foot-prev">← Prev</button>`
                  : ''
              }
              <button type="button" class="btn ${roundDone || allDone ? 'btn-primary' : 'btn-secondary'} btn-sm" id="btn-tile-next">
                ${primaryNextLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const imgEl = container.querySelector('.poster-blur-img');
    if (imgEl) {
      imgEl.addEventListener('error', () => {
        if (posterStatus === 'ready') {
          const failedEntry = rounds[currentIndex];
          if (failedEntry) clearPosterCache(failedEntry.id);
          if (!roundDone && trySwapBrokenPoster(0)) {
            posterStatus = 'loading';
            posterUrl = '';
            posterErrorReason = '';
            const token = ++posterLoadToken;
            renderPlaying();
            resolveAndAttachPoster(rounds[currentIndex], token, 1);
            return;
          }
          posterStatus = 'unavailable';
          posterErrorReason = 'Image failed to load';
          renderPlaying();
        }
      });
    }

    container.querySelectorAll('[data-tile-idx]').forEach((tileBtn) => {
      tileBtn.addEventListener('click', () => {
        openTileAt(Number(tileBtn.dataset.tileIdx));
      });
    });

    container.querySelectorAll('[data-tile-jump]').forEach((jumpBtn) => {
      jumpBtn.addEventListener('click', () => {
        goToPoster(Number(jumpBtn.dataset.tileJump));
      });
    });

    const prevBtn = container.querySelector('#btn-tile-prev');
    if (prevBtn) prevBtn.addEventListener('click', () => goToPoster(currentIndex - 1));

    const footPrevBtn = container.querySelector('#btn-tile-foot-prev');
    if (footPrevBtn) footPrevBtn.addEventListener('click', () => goToPoster(currentIndex - 1));

    const navNextBtn = container.querySelector('#btn-tile-nav-next');
    if (navNextBtn) {
      navNextBtn.addEventListener('click', () => {
        if (isLast) finishRound();
        else goToPoster(currentIndex + 1);
      });
    }

    const retryBtn = container.querySelector('#btn-retry-tile');
    if (retryBtn) retryBtn.addEventListener('click', retryCurrentPoster);

    const skipBtn = container.querySelector('#btn-skip-tile');
    if (skipBtn) skipBtn.addEventListener('click', () => finishSinglePoster(false, 'Gave up'));

    const giveUpBtn = container.querySelector('#btn-tile-giveup');
    if (giveUpBtn) {
      giveUpBtn.addEventListener('click', () => {
        playClick();
        finishSinglePoster(false, 'Gave up');
      });
    }

    const inputEl = container.querySelector('#tile-search-input');
    const chevronBtn = container.querySelector('#btn-tile-toggle');
    const listEl = container.querySelector('#tile-dropdown-list');

    if (listEl) {
      listEl.addEventListener('scroll', () => {
        if (dropdownRenderedCount >= currentMatches.length) return;
        if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 80) {
          const prevCount = dropdownRenderedCount;
          dropdownRenderedCount = Math.min(
            currentMatches.length,
            dropdownRenderedCount + TILE_DROPDOWN_BATCH
          );
          renderDropdownItems(listEl, currentMatches, prevCount, dropdownRenderedCount);
        }
      });
    }

    if (inputEl) {
      inputEl.addEventListener('focus', () => {
        dropdownOpen = true;
        dropdownRenderedCount = TILE_DROPDOWN_BATCH;
        updateDropdownDOM();
      });
      inputEl.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        saveCurrentItemState();
        dropdownOpen = true;
        highlightedIdx = 0;
        dropdownRenderedCount = TILE_DROPDOWN_BATCH;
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
            submitTileGuess(exact);
          } else if (dropdownOpen && matches[highlightedIdx]) {
            submitTileGuess(matches[highlightedIdx]);
          }
        }
      });
    }

    if (chevronBtn) {
      chevronBtn.addEventListener('click', () => {
        dropdownOpen = !dropdownOpen;
        dropdownRenderedCount = TILE_DROPDOWN_BATCH;
        updateDropdownDOM();
        if (dropdownOpen && inputEl) inputEl.focus();
      });
    }

    const quitBtn = container.querySelector('#btn-tile-quit');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        renderLobby();
      });
    }

    const bannerNextBtn = container.querySelector('#btn-tile-banner-next');
    if (bannerNextBtn) bannerNextBtn.addEventListener('click', advancePoster);

    const nextBtn = container.querySelector('#btn-tile-next');
    if (nextBtn) nextBtn.addEventListener('click', advancePoster);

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
  }

  function renderResults() {
    const { accuracy, total, newlyUnlocked } = lastResult;
    const verdict = getTileVerdict(accuracy);
    const maxScore = total * 5;

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card">
          <div class="verdict-banner">
            <div class="eyebrow-label">Poster Tiles · ${escapeTileHtml(ERA_LABELS[config.era] || config.era)}</div>
            <h1 class="verdict-title">${escapeTileHtml(verdict.title)}</h1>
            <p class="verdict-sub">${escapeTileHtml(verdict.sub)}</p>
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
              <div class="stat-label">1-Tile Hits</div>
              <div class="stat-value">${oneTileHits}</div>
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
                  .map((b) => `<span class="badge-pill">${b.icon} ${escapeTileHtml(b.name)}</span>`)
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <button type="button" class="review-toggle-btn" id="btn-tile-review" aria-expanded="${showReview}">
            <span>Poster Review (${correctCount} / ${total} correct)</span>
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
                  <div class="review-q">${i + 1}. ${escapeTileHtml(item.movie)} (${item.year})</div>
                  <div class="review-a">
                    ${item.tilesUsed} ${item.tilesUsed === 1 ? 'tile' : 'tiles'} opened
                    ${item.status === 'ok' ? ` · +${item.earned} ${item.earned === 1 ? 'pt' : 'pts'}` : ` · Missed${item.chosen && item.chosen !== 'Gave up' ? ` (picked ${escapeTileHtml(item.chosen)})` : ''}`}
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
            <button type="button" class="text-action" id="btn-tile-res-hub">← Hub</button>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary" id="btn-tile-res-settings">Settings</button>
              <button type="button" class="btn btn-primary" id="btn-tile-res-replay">Play Again</button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-tile-review').addEventListener('click', () => {
      playClick();
      showReview = !showReview;
      renderResults();
    });

    container.querySelector('#btn-tile-res-hub').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-tile-res-settings').addEventListener('click', () => {
      playClick();
      renderLobby();
    });

    container.querySelector('#btn-tile-res-replay').addEventListener('click', startRound);
  }

  renderLobby();

  return {
    destroy() {
      posterLoadToken += 1;
      clearScoreFloat();
      document.removeEventListener('click', handleGlobalClick);
      window.removeEventListener('keydown', handleGlobalKeyDown);
    },
  };
}
