// Poster Blur — Pure Visual Telugu Movie Guessing Game
// 5 progressive visual blur stages (5 -> 4 -> 3 -> 2 -> 1 pts), zero text clues.
// One-shot selection from 1,985+ Telugu films dropdown -> instant unblur reveal -> 2s hold -> auto-advance.

import { TOLLYWOOD_POSTERS, POSTER_BLUR_CONFIG } from '../data/tollywood-posters.js';
import { TOLLYWOOD_MOVIES } from '../data/tollywood-movies.js';
import { TOLLYWOOD_MOVIE_TITLES } from '../data/tollywood-movie-titles.js';
import { ERA_LABELS } from '../data/tollywood-questions.js';
import { resolvePosterUrl, clearPosterCache, verifyImageLoads } from '../poster-resolver.js';
import { getActiveDraftPosters, getActiveDraftMovies } from '../dev-drafts.js';
import {
  recordPosterGameResult,
  getSeenPosterIds,
  markPostersSeen,
} from '../storage.js';
import {
  playClick,
  playCorrect,
  playWrong,
  playFanfare,
} from '../sound.js';

const POSTER_AUTO_ADVANCE_MS = 2000;
const POSTER_DROPDOWN_BATCH = 100;

function shufflePosters(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapePosterHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizePosterText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getAllActivePosters() {
  return [...TOLLYWOOD_POSTERS, ...getActiveDraftPosters()];
}

function buildPosterMoviesList() {
  const map = new Map();
  for (const p of getAllActivePosters()) {
    const k = normalizePosterText(p.movie);
    if (k && !map.has(k)) map.set(k, p.movie.trim());
  }
  for (const m of TOLLYWOOD_MOVIES) {
    const k = normalizePosterText(m.title);
    if (k && !map.has(k)) map.set(k, m.title.trim());
  }
  for (const dm of getActiveDraftMovies()) {
    const title = typeof dm === 'string' ? dm : dm && dm.title;
    const k = normalizePosterText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  for (const title of TOLLYWOOD_MOVIE_TITLES) {
    const k = normalizePosterText(title);
    if (k && !map.has(k)) map.set(k, title.trim());
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function getFilteredPosterPool(era) {
  const all = getAllActivePosters();
  const base = all.filter((p) => era === 'all' || p.era === era);
  const seenSet = new Set(getSeenPosterIds());
  const unseen = shufflePosters(base.filter((p) => !seenSet.has(p.id)));
  const seen = shufflePosters(base.filter((p) => seenSet.has(p.id)));
  return {
    pool: [...unseen, ...seen],
    freshCount: unseen.length,
  };
}

function getPosterVerdict(accuracy) {
  if (accuracy >= 90) {
    return {
      title: 'Eagle Eye',
      sub: 'Unbelievable visual recall — you spot Telugu posters through the thickest blur.',
    };
  }
  if (accuracy >= 75) {
    return {
      title: 'Frame Hunter',
      sub: 'Sharp cinema instincts across decades of theatrical posters.',
    };
  }
  if (accuracy >= 50) {
    return {
      title: 'Reel Watcher',
      sub: 'Good eye! Play another 5-poster burst to nail more Stage 1 hits.',
    };
  }
  return {
    title: 'Out of Focus',
    sub: 'Nice warm-up — queue up another round and sharpen your poster instincts.',
  };
}

export function createPosterBlur({ container, onBackToHub, onStateChange }) {
  const config = {
    era: 'all',
    length: 5,
  };

  let allMovies = buildPosterMoviesList();
  let phase = 'lobby'; // lobby | playing | results
  let showCustomize = false;
  let showReview = false;
  let rounds = [];
  let itemStates = [];
  let currentIndex = 0;
  let blurStage = 1; // 1 | 2 | 3 | 4
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let correctCount = 0;
  let firstStageHits = 0;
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
  let dropdownRenderedCount = POSTER_DROPDOWN_BATCH;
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
    const sub = blurStage === 1 ? `<span class="score-float-sub">Stage 1 Hit</span>` : '';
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
      blurStage,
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
    return itemStates.findIndex((st) => !st.done);
  }

  function getStageConfig(level = blurStage) {
    return POSTER_BLUR_CONFIG[level - 1] || POSTER_BLUR_CONFIG[0];
  }

  function getFilteredMovies(query) {
    const q = normalizePosterText(query);
    if (!q) return allMovies;

    const starts = [];
    const contains = [];
    for (const title of allMovies) {
      const norm = normalizePosterText(title);
      if (norm.startsWith(q)) starts.push(title);
      else if (norm.includes(q)) contains.push(title);
    }
    return [...starts, ...contains];
  }

  function findExactMovieMatch(query) {
    const q = normalizePosterText(query);
    if (!q) return null;
    return allMovies.find((title) => normalizePosterText(title) === q) || null;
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
    const isInput = e.target && e.target.id === 'poster-search-input';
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
    blurStage = 1;
    searchQuery = '';
    itemStates[currentIndex] = {
      blurStage: 1,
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
    allMovies = buildPosterMoviesList();

    const { pool } = getFilteredPosterPool(config.era);
    const count = Math.min(config.length, pool.length);
    rounds = pool.slice(0, count);
    backupPool = pool.slice(count);
    itemStates = rounds.map(() => ({
      blurStage: 1,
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
    firstStageHits = 0;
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
        markPostersSeen([entry.id], Math.max(400, getAllActivePosters().length - 15));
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
    blurStage = st.blurStage;
    roundDone = st.done;
    roundWon = st.won;
    lastPickedMovie = st.pickedMovie;
    lastEarnedPts = st.earnedPts;
    searchQuery = st.searchQuery || '';
    dropdownOpen = false;
    highlightedIdx = 0;
    dropdownRenderedCount = POSTER_DROPDOWN_BATCH;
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

  // Smoothly sharpens the poster in place (no DOM rebuild, no image flicker!)
  function patchBlurStageUI() {
    const cfg = getStageConfig();
    const img = container.querySelector('#poster-blur-img');
    if (img) {
      img.style.filter = `blur(${cfg.blurPx}px)`;
      img.style.transform = `scale(${cfg.scale})`;
    }

    const tagEl = container.querySelector('#poster-stage-tag');
    if (tagEl) {
      const unit = cfg.points === 1 ? 'pt' : 'pts';
      tagEl.textContent = `Stage ${blurStage} of ${POSTER_BLUR_CONFIG.length} · ${cfg.points} ${unit}`;
    }

    container.querySelectorAll('[data-poster-pip]').forEach((pip) => {
      const lvl = Number(pip.dataset.posterPip);
      pip.classList.toggle('active', lvl <= blurStage);
      pip.classList.toggle('current', lvl === blurStage);
    });

    const sharpenBtn = container.querySelector('#btn-poster-sharpen');
    if (sharpenBtn) {
      sharpenBtn.textContent = cfg.nextAction;
    }
  }

  function sharpenOrGiveUp() {
    if (roundDone) return;
    playClick();
    if (blurStage < POSTER_BLUR_CONFIG.length) {
      blurStage += 1;
      saveCurrentItemState();
      patchBlurStageUI();
    } else {
      finishSinglePoster(false, 'Gave up');
    }
  }

  function submitPosterGuess(rawMovie) {
    if (roundDone) return;
    const matched = findExactMovieMatch(rawMovie);
    if (!matched) return;

    const entry = rounds[currentIndex];
    const isRight = normalizePosterText(matched) === normalizePosterText(entry.movie);
    finishSinglePoster(isRight, matched);
  }

  function finishSinglePoster(won, finalGuess) {
    if (roundDone) return;
    roundDone = true;
    roundWon = won;
    lastPickedMovie = finalGuess;
    dropdownOpen = false;

    const cfg = getStageConfig();
    let earned = 0;

    if (won) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      if (blurStage === 1) firstStageHits += 1;
      earned = cfg.points;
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
        stageUsed: st.blurStage,
        earned: st.earnedPts || 0,
      };
    });

    const total = rounds.length;
    const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    markPostersSeen(
      rounds.map((p) => p.id),
      Math.max(40, getAllActivePosters().length - 10)
    );

    const recorded = recordPosterGameResult({
      score,
      accuracy,
      era: config.era,
      correct: correctCount,
      total,
      bestStreak,
      firstStageHits,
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
    allMovies = buildPosterMoviesList();
    const { pool } = getFilteredPosterPool(config.era);
    const available = pool.length;
    const effectiveLen = Math.min(config.length, available);

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card lobby-card">
          <div class="lobby-header">
            <h1>Poster Blur</h1>
            <button type="button" class="text-action" id="btn-poster-back">← Hub</button>
          </div>

          <div class="mode-segment mode-segment-4" role="radiogroup" aria-label="Era">
            ${Object.entries(ERA_LABELS)
              .map(
                ([key, label]) => `
              <button
                type="button"
                class="mode-seg-btn ${config.era === key ? 'selected' : ''}"
                data-poster-era="${key}"
                aria-pressed="${config.era === key}"
              >
                ${escapePosterHtml(key === 'all' ? 'All' : label)}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="lobby-summary-row">
            <span class="lobby-summary-text">${config.length} posters · Pure visual blur · One try per poster</span>
            <button type="button" class="text-action" id="btn-poster-customize" aria-expanded="${showCustomize}">
              ${showCustomize ? 'Hide options ▴' : 'Customize ▾'}
            </button>
          </div>

          ${
            showCustomize
              ? `
            <div class="customize-drawer">
              <div class="config-group">
                <span class="config-label">Posters per Round</span>
                <div class="pill-selector">
                  ${[5, 10, 20, 30]
                    .map(
                      (len) => `
                    <button type="button" class="choice-pill ${config.length === len ? 'selected' : ''}" data-poster-len="${len}">${len}</button>
                  `
                    )
                    .join('')}
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="lobby-cta">
            <button type="button" class="btn btn-primary btn-block" id="btn-start-poster" ${available === 0 ? 'disabled' : ''}>
              Start Round
            </button>
            <div class="lobby-hint">4 visual stages · 4 / 3 / 2 / 1 pts · ${effectiveLen} of ${available} posters</div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-poster-back').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-poster-customize').addEventListener('click', () => {
      playClick();
      showCustomize = !showCustomize;
      renderLobby();
    });

    container.querySelectorAll('[data-poster-era]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.era = btn.dataset.posterEra;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-poster-len]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.length = Number(btn.dataset.posterLen);
        renderLobby();
      });
    });

    container.querySelector('#btn-start-poster').addEventListener('click', startRound);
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
        submitPosterGuess(title);
      });
      frag.appendChild(btn);
    }
    listEl.appendChild(frag);
  }

  function updateDropdownDOM(scrollToActive = false) {
    const listEl = container.querySelector('#poster-dropdown-list');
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
      dropdownRenderedCount = highlightedIdx + POSTER_DROPDOWN_BATCH;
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
      document.activeElement && document.activeElement.id === 'poster-search-input'
        ? document.activeElement
        : null;
    const prevSelStart = prevInput ? prevInput.selectionStart : null;
    const prevSelEnd = prevInput ? prevInput.selectionEnd : null;

    const entry = rounds[currentIndex];
    const cfg = getStageConfig();
    const answeredCount = getAnsweredCount();
    const roundPct = Math.round((answeredCount / rounds.length) * 100);
    const ptUnit = cfg.points === 1 ? 'pt' : 'pts';
    const appliedBlur = roundDone ? 0 : cfg.blurPx;
    const appliedScale = roundDone ? 1 : cfg.scale;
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
            <button type="button" class="round-nav-btn" id="btn-poster-prev" ${currentIndex === 0 ? 'disabled' : ''}>
              ← Prev
            </button>
            <div class="round-step-pills">
              ${rounds
                .map((_, idx) => {
                  const st = itemStates[idx];
                  const cls = st.done ? (st.won ? 'ok' : 'miss') : '';
                  const sym = st.done ? (st.won ? '✓' : '✗') : String(idx + 1);
                  return `<button type="button" class="round-step-pill ${cls} ${idx === currentIndex ? 'current' : ''}" data-poster-jump="${idx}" aria-label="Go to poster ${idx + 1}">${sym}</button>`;
                })
                .join('')}
            </div>
            <button type="button" class="round-nav-btn" id="btn-poster-nav-next">
              ${isLast ? (allDone ? 'Results →' : 'Finish →') : 'Next →'}
            </button>
          </div>

          <div class="poster-deck">
            <div class="song-deck-top">
              <span class="song-clue-tag" id="poster-stage-tag">
                ${
                  roundDone
                    ? `${escapePosterHtml(entry.movie)} (${entry.year})`
                    : `Stage ${blurStage} of ${POSTER_BLUR_CONFIG.length} · ${cfg.points} ${ptUnit}`
                }
              </span>
              ${
                !roundDone
                  ? `
                <div class="clue-pips" aria-label="Blur stage ${blurStage} of ${POSTER_BLUR_CONFIG.length}">
                  ${POSTER_BLUR_CONFIG.map(
                    (c) => `
                    <span
                      class="clue-pip ${c.level <= blurStage ? 'active' : ''} ${c.level === blurStage ? 'current' : ''}"
                      data-poster-pip="${c.level}"
                      title="${escapePosterHtml(c.label)} (${c.points} pts)"
                    ></span>
                  `
                  ).join('')}
                </div>
              `
                  : ''
              }
            </div>

            <div class="poster-frame ${roundDone ? 'revealed' : ''}">
              ${
                posterStatus === 'ready' && posterUrl
                  ? `
                <img
                  id="poster-blur-img"
                  class="poster-blur-img"
                  src="${escapePosterHtml(posterUrl)}"
                  alt="${roundDone ? escapePosterHtml(`${entry.movie} theatrical poster`) : 'Blurred Telugu movie poster'}"
                  draggable="false"
                  referrerpolicy="no-referrer"
                  style="filter: blur(${appliedBlur}px); transform: scale(${appliedScale});"
                />
              `
                  : posterStatus === 'loading'
                    ? `<div class="poster-placeholder">Loading poster…</div>`
                    : `
                  <div class="poster-placeholder error">
                    <div>Poster unavailable${posterErrorReason ? ` (${escapePosterHtml(posterErrorReason)})` : ''}</div>
                    <div style="display:flex; gap:12px; margin-top:10px;">
                      <button type="button" class="text-action" id="btn-retry-poster">Retry poster</button>
                      <button type="button" class="text-action muted" id="btn-skip-poster">Reveal →</button>
                    </div>
                  </div>
                `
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
                      ? `<div class="song-reveal-label">You picked ${escapePosterHtml(lastPickedMovie)} · Answer:</div>`
                      : ''
                  }
                  <div class="song-reveal-movie">${escapePosterHtml(entry.movie)} (${entry.year})</div>
                </div>
                <button type="button" class="btn btn-primary reveal-next-cta" id="btn-poster-banner-next">
                  ${primaryNextLabel}
                </button>
              </div>
            </div>
          `
              : `
            <h2 class="question-text song-prompt">Which Telugu movie poster is this?</h2>

            <div class="movie-combo">
              <div class="movie-combo-bar">
                <input
                  type="text"
                  id="poster-search-input"
                  class="movie-combo-input"
                  value="${escapePosterHtml(searchQuery)}"
                  placeholder="Type or pick a movie…"
                  autocomplete="off"
                  spellcheck="false"
                  aria-label="Search and select a Telugu movie"
                />
                <button type="button" class="movie-combo-chevron" id="btn-poster-toggle" aria-label="Toggle movie list">▾</button>
                <button
                  type="button"
                  class="btn btn-secondary movie-clue-btn"
                  id="btn-poster-sharpen"
                >
                  ${escapePosterHtml(cfg.nextAction)}
                </button>
              </div>
              <div class="movie-dropdown" id="poster-dropdown-list" hidden role="listbox"></div>
            </div>
          `
          }

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button type="button" class="text-action muted" id="btn-poster-quit">Quit</button>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              ${
                currentIndex > 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-poster-foot-prev">← Prev</button>`
                  : ''
              }
              <button type="button" class="btn ${roundDone || allDone ? 'btn-primary' : 'btn-secondary'} btn-sm" id="btn-poster-next">
                ${primaryNextLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const imgEl = container.querySelector('#poster-blur-img');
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

    container.querySelectorAll('[data-poster-jump]').forEach((jumpBtn) => {
      jumpBtn.addEventListener('click', () => {
        goToPoster(Number(jumpBtn.dataset.posterJump));
      });
    });

    const prevBtn = container.querySelector('#btn-poster-prev');
    if (prevBtn) prevBtn.addEventListener('click', () => goToPoster(currentIndex - 1));

    const footPrevBtn = container.querySelector('#btn-poster-foot-prev');
    if (footPrevBtn) footPrevBtn.addEventListener('click', () => goToPoster(currentIndex - 1));

    const navNextBtn = container.querySelector('#btn-poster-nav-next');
    if (navNextBtn) {
      navNextBtn.addEventListener('click', () => {
        if (isLast) finishRound();
        else goToPoster(currentIndex + 1);
      });
    }

    const retryBtn = container.querySelector('#btn-retry-poster');
    if (retryBtn) retryBtn.addEventListener('click', retryCurrentPoster);

    const skipBtn = container.querySelector('#btn-skip-poster');
    if (skipBtn) skipBtn.addEventListener('click', () => finishSinglePoster(false, 'Gave up'));

    const sharpenBtn = container.querySelector('#btn-poster-sharpen');
    if (sharpenBtn) sharpenBtn.addEventListener('click', sharpenOrGiveUp);

    const inputEl = container.querySelector('#poster-search-input');
    const chevronBtn = container.querySelector('#btn-poster-toggle');
    const listEl = container.querySelector('#poster-dropdown-list');

    if (listEl) {
      listEl.addEventListener('scroll', () => {
        if (dropdownRenderedCount >= currentMatches.length) return;
        if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 80) {
          const prevCount = dropdownRenderedCount;
          dropdownRenderedCount = Math.min(
            currentMatches.length,
            dropdownRenderedCount + POSTER_DROPDOWN_BATCH
          );
          renderDropdownItems(listEl, currentMatches, prevCount, dropdownRenderedCount);
        }
      });
    }

    if (inputEl) {
      inputEl.addEventListener('focus', () => {
        dropdownOpen = true;
        dropdownRenderedCount = POSTER_DROPDOWN_BATCH;
        updateDropdownDOM();
      });
      inputEl.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        saveCurrentItemState();
        dropdownOpen = true;
        highlightedIdx = 0;
        dropdownRenderedCount = POSTER_DROPDOWN_BATCH;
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
            submitPosterGuess(exact);
          } else if (dropdownOpen && matches[highlightedIdx]) {
            submitPosterGuess(matches[highlightedIdx]);
          }
        }
      });
    }

    if (chevronBtn) {
      chevronBtn.addEventListener('click', () => {
        dropdownOpen = !dropdownOpen;
        dropdownRenderedCount = POSTER_DROPDOWN_BATCH;
        updateDropdownDOM();
        if (dropdownOpen && inputEl) inputEl.focus();
      });
    }

    const quitBtn = container.querySelector('#btn-poster-quit');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        renderLobby();
      });
    }

    const bannerNextBtn = container.querySelector('#btn-poster-banner-next');
    if (bannerNextBtn) bannerNextBtn.addEventListener('click', advancePoster);

    const nextBtn = container.querySelector('#btn-poster-next');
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
    const verdict = getPosterVerdict(accuracy);
    const maxScore = total * POSTER_BLUR_CONFIG[0].points;

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card">
          <div class="verdict-banner">
            <div class="eyebrow-label">Poster Blur · ${escapePosterHtml(ERA_LABELS[config.era] || config.era)}</div>
            <h1 class="verdict-title">${escapePosterHtml(verdict.title)}</h1>
            <p class="verdict-sub">${escapePosterHtml(verdict.sub)}</p>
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
              <div class="stat-label">Stage 1 Hits</div>
              <div class="stat-value">${firstStageHits}</div>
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
                  .map((b) => `<span class="badge-pill">${b.icon} ${escapePosterHtml(b.name)}</span>`)
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <button type="button" class="review-toggle-btn" id="btn-poster-review" aria-expanded="${showReview}">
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
                  <div class="review-q">${i + 1}. ${escapePosterHtml(item.movie)} (${item.year})</div>
                  <div class="review-a">
                    Stage ${item.stageUsed}
                    ${item.status === 'ok' ? ` · +${item.earned} ${item.earned === 1 ? 'pt' : 'pts'}` : ` · Missed${item.chosen && item.chosen !== 'Gave up' ? ` (picked ${escapePosterHtml(item.chosen)})` : ''}`}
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
            <button type="button" class="text-action" id="btn-poster-res-hub">← Hub</button>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary" id="btn-poster-res-settings">Settings</button>
              <button type="button" class="btn btn-primary" id="btn-poster-res-replay">Play Again</button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-poster-review').addEventListener('click', () => {
      playClick();
      showReview = !showReview;
      renderResults();
    });

    container.querySelector('#btn-poster-res-hub').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-poster-res-settings').addEventListener('click', () => {
      playClick();
      renderLobby();
    });

    container.querySelector('#btn-poster-res-replay').addEventListener('click', startRound);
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
