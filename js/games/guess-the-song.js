// Guess the Song — Progressive Audio Preview + Lyric Fallback Movie Game
// Uses Apple iTunes Search API (30s previews, country=IN) with seamless Romanized lyric fallback.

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

function buildMovieDistractorPools() {
  const byEra = { '90s': new Set(), '2000s': new Set(), '2010s+': new Set() };
  const all = new Set();

  for (const s of TOLLYWOOD_SONGS) {
    if (byEra[s.era]) byEra[s.era].add(s.movie);
    all.add(s.movie);
  }
  for (const m of TOLLYWOOD_MOVIES) {
    if (byEra[m.era]) byEra[m.era].add(m.title);
    all.add(m.title);
  }

  return {
    byEra: {
      '90s': [...byEra['90s']],
      '2000s': [...byEra['2000s']],
      '2010s+': [...byEra['2010s+']],
    },
    all: [...all],
  };
}

const DISTRACTOR_POOLS = buildMovieDistractorPools();

function prepareSongRoundItem(song) {
  const targetLower = song.movie.toLowerCase();
  const eraCandidates = shuffleSongs(
    (DISTRACTOR_POOLS.byEra[song.era] || []).filter((t) => t.toLowerCase() !== targetLower)
  );
  const distractors = eraCandidates.slice(0, 3);

  if (distractors.length < 3) {
    const used = new Set([targetLower, ...distractors.map((d) => d.toLowerCase())]);
    const extras = shuffleSongs(DISTRACTOR_POOLS.all.filter((t) => !used.has(t.toLowerCase())));
    while (distractors.length < 3 && extras.length > 0) {
      distractors.push(extras.pop());
    }
  }

  const options = shuffleSongs([
    { text: song.movie, isCorrect: true },
    ...distractors.map((text) => ({ text, isCorrect: false })),
  ]);

  return {
    ...song,
    shuffledOptions: options.map((o) => o.text),
    correctIndex: options.findIndex((o) => o.isCorrect),
  };
}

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

async function resolvePreviewUrl(song) {
  if (previewCache.has(song.id)) {
    return previewCache.get(song.id);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const query = encodeURIComponent(song.itunesQuery || `${song.songTitle} ${song.movie}`);
    const url = `https://itunes.apple.com/search?term=${query}&media=music&entity=song&country=IN&limit=5`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];

    // Prefer a result whose trackName or collectionName matches our song/movie
    const songKey = song.songTitle.toLowerCase().split(/\s+/)[0];
    const match =
      results.find(
        (r) =>
          r.previewUrl &&
          ((r.trackName || '').toLowerCase().includes(songKey) ||
            (r.collectionName || '').toLowerCase().includes(song.movie.toLowerCase().split(/\s+/)[0]))
      ) || results.find((r) => r.previewUrl);

    const resolved = { url: match ? match.previewUrl : null };
    previewCache.set(song.id, resolved);
    return resolved;
  } catch {
    const fallback = { url: null };
    previewCache.set(song.id, fallback);
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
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
      sub: 'Solid rhythm! Queue another quick burst to push for Clue 1 hits.',
    };
  }
  return {
    title: 'Soundcheck Warmup',
    sub: 'Great warm-up — replay a round and unlock higher-point early guesses.',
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
  let answered = false;
  let lastFeedback = null;
  let reviewLog = [];
  let lastResult = null;

  // Audio playback state
  let audioEl = null;
  let audioStatus = 'idle'; // idle | loading | ready | unavailable | silent
  let isPlayingAudio = false;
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

  function showScoreFloat({ earned, isRight }) {
    clearScoreFloat();
    if (!isRight) return;

    const pop = document.createElement('div');
    pop.className = 'score-float-pop correct';
    pop.setAttribute('aria-hidden', 'true');
    const sub =
      clueLevel === 1
        ? `<span class="score-float-sub">Clue 1 Hit${streak >= 2 ? ` · 🔥 ${streak}` : ''}</span>`
        : streak >= 2
          ? `<span class="score-float-sub">🔥 ${streak} Streak</span>`
          : '';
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

  function stopAudio() {
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.src = '';
      } catch {
        // Ignore cleanup errors
      }
      audioEl = null;
    }
    isPlayingAudio = false;
    audioProgressPct = 0;
  }

  function getMaxClipSeconds() {
    const clue = SONG_CLUE_CONFIG[clueLevel - 1] || SONG_CLUE_CONFIG[0];
    return answered ? 30 : clue.durationSec;
  }

  function syncAudioUI() {
    const btn = container.querySelector('#btn-audio-play');
    const fill = container.querySelector('#audio-progress-fill');
    const label = container.querySelector('#audio-time-label');
    const maxSec = getMaxClipSeconds();

    if (btn) {
      btn.setAttribute('aria-label', isPlayingAudio ? 'Pause clip' : 'Play clip');
      btn.classList.toggle('playing', isPlayingAudio);
      btn.innerHTML = isPlayingAudio
        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
    }
    if (fill) {
      fill.style.width = `${Math.min(100, Math.max(0, audioProgressPct))}%`;
    }
    if (label) {
      const cur = audioEl ? Math.min(maxSec, audioEl.currentTime || 0) : 0;
      label.textContent = `${Math.floor(cur)}s / ${maxSec}s`;
    }
  }

  function toggleAudioPlayback(forceRestart = false) {
    if (!audioEl || audioStatus !== 'ready') return;
    if (isPlayingAudio && !forceRestart) {
      audioEl.pause();
      isPlayingAudio = false;
      syncAudioUI();
      return;
    }

    const maxSec = getMaxClipSeconds();
    if (forceRestart || audioEl.currentTime >= maxSec - 0.15) {
      audioEl.currentTime = 0;
    }

    const playPromise = audioEl.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          isPlayingAudio = true;
          syncAudioUI();
        })
        .catch(() => {
          // Browser autoplay policy blocked playback; user can tap Play manually
          isPlayingAudio = false;
          syncAudioUI();
        });
    } else {
      isPlayingAudio = true;
      syncAudioUI();
    }
  }

  function attachAudioElement(previewUrl) {
    stopAudio();
    const audio = new Audio(previewUrl);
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
        }, 350);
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
      audioStatus = 'unavailable';
      isPlayingAudio = false;
      renderPlaying();
    });
    audioEl = audio;
  }

  function handleKeyDown(e) {
    if (phase !== 'playing') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    if (!answered && ['1', '2', '3', '4'].includes(e.key)) {
      selectOption(Number(e.key) - 1);
    } else if (e.key === ' ' && !answered && audioStatus === 'ready') {
      e.preventDefault();
      toggleAudioPlayback();
    } else if (answered && e.key === 'Enter') {
      e.preventDefault();
      advanceSong();
    }
  }

  window.addEventListener('keydown', handleKeyDown);

  function startRound() {
    playClick();
    const { pool } = getFilteredSongPool(config.era);
    const count = Math.min(config.length, pool.length);
    rounds = pool.slice(0, count).map(prepareSongRoundItem);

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

  async function loadSong() {
    stopAudio();
    clearScoreFloat();
    clueLevel = 1;
    answered = false;
    lastFeedback = null;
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

    // Prefetch next song in background
    if (currentIndex + 1 < rounds.length) {
      resolvePreviewUrl(rounds[currentIndex + 1]);
    }

    const { url } = await resolvePreviewUrl(song);
    if (token !== audioLoadToken || phase !== 'playing') return;

    if (url) {
      audioStatus = 'ready';
      attachAudioElement(url);
      renderPlaying();
      toggleAudioPlayback(true);
    } else {
      audioStatus = 'unavailable';
      renderPlaying();
    }
  }

  function unlockNextClue() {
    if (answered || clueLevel >= 3) return;
    playClick();
    clueLevel += 1;
    renderPlaying();
    if (audioStatus === 'ready') {
      toggleAudioPlayback(true);
    }
  }

  function selectOption(chosenIdx) {
    if (answered) return;
    answered = true;
    if (audioEl && isPlayingAudio) {
      audioEl.pause();
      isPlayingAudio = false;
    }

    const song = rounds[currentIndex];
    const isRight = chosenIdx === song.correctIndex;
    const clueCfg = SONG_CLUE_CONFIG[clueLevel - 1] || SONG_CLUE_CONFIG[0];
    let earned = 0;

    if (isRight) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      if (clueLevel === 1) firstClueHits += 1;
      const streakBonus = streak >= 2 ? Math.min(streak - 1, 4) * 25 : 0;
      earned = clueCfg.points + streakBonus;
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
      chosen: song.shuffledOptions[chosenIdx],
      status: isRight ? 'ok' : 'miss',
      clueUsed: clueLevel,
      earned,
    });

    lastFeedback = { chosenIdx, isRight, earned };
    renderPlaying();
    showScoreFloat({ earned, isRight });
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
    const parts = [
      `${config.length} songs`,
      config.silentMode ? 'Lyrics only' : 'Audio + Lyric fallback',
    ];
    return parts.join(' · ');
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
            <div class="lobby-hint">Guess the movie · Clue 1 = 300 pts · ${effectiveLen} of ${available} songs</div>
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

  function renderPlaying() {
    const song = rounds[currentIndex];
    const clueCfg = SONG_CLUE_CONFIG[clueLevel - 1] || SONG_CLUE_CONFIG[0];
    const nextClue = SONG_CLUE_CONFIG[clueLevel] || null;
    const roundPct = Math.round(((currentIndex + (answered ? 1 : 0)) / rounds.length) * 100);
    const maxSec = getMaxClipSeconds();
    const showLyric =
      audioStatus === 'silent' ||
      audioStatus === 'unavailable' ||
      lyricManuallyShown ||
      clueLevel >= 2 ||
      answered;

    const hints = [];
    if (clueLevel >= 2 || answered) {
      hints.push(`Music: ${song.composer}`);
    }
    if (clueLevel >= 3 || answered) {
      hints.push(`${song.lead} · ${song.year}`);
    }

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="stage-wrap">
          <div class="quiz-hud">
            <span class="hud-progress">${currentIndex + 1} / ${rounds.length}</span>
            <div class="hud-group">
              ${streak >= 2 ? `<span class="streak-inline">🔥 ${streak}</span>` : ''}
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
                  answered
                    ? `♪ ${escapeSongHtml(song.songTitle)} (${song.year})`
                    : `Clue ${clueLevel} of 3 · ${clueCfg.points} pts`
                }
              </span>
              ${
                !answered && nextClue
                  ? `<button type="button" class="text-action accent-link" id="btn-next-clue">More clue (${nextClue.points} pts) →</button>`
                  : ''
              }
            </div>

            ${
              audioStatus === 'ready'
                ? `
              <div class="audio-bar">
                <button type="button" class="audio-play-btn ${isPlayingAudio ? 'playing' : ''}" id="btn-audio-play" aria-label="${isPlayingAudio ? 'Pause clip' : 'Play clip'}">
                  ${
                    isPlayingAudio
                      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`
                      : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`
                  }
                </button>
                <div class="audio-scrubber">
                  <div class="audio-scrubber-fill" id="audio-progress-fill" style="width: ${audioProgressPct}%"></div>
                </div>
                <span class="audio-time" id="audio-time-label">0s / ${maxSec}s</span>
              </div>
            `
                : audioStatus === 'loading'
                  ? `<div class="audio-status-line">Loading preview clip…</div>`
                  : ''
            }

            ${
              showLyric
                ? `<blockquote class="song-lyric-line">“${escapeSongHtml(song.lyricHook)}”</blockquote>`
                : !answered && audioStatus === 'ready'
                  ? `<button type="button" class="text-action muted" id="btn-show-lyric" style="margin-top:8px;">Muted? Show lyric line</button>`
                  : ''
            }

            ${
              hints.length > 0
                ? `<div class="song-hints-row">${hints.map((h) => `<span>${escapeSongHtml(h)}</span>`).join('<span>·</span>')}</div>`
                : ''
            }
          </div>

          <h2 class="question-text song-prompt">Which movie is this song from?</h2>

          <div class="options-grid">
            ${song.shuffledOptions
              .map((opt, idx) => {
                let cls = 'option-btn';
                if (lastFeedback) {
                  if (idx === song.correctIndex) cls += ' correct';
                  else if (idx === lastFeedback.chosenIdx && !lastFeedback.isRight) cls += ' wrong';
                  else cls += ' dimmed';
                }
                return `
                  <button type="button" class="${cls}" data-song-opt="${idx}" ${answered ? 'disabled' : ''}>
                    <span class="option-key">${idx + 1}</span>
                    <span>${escapeSongHtml(opt)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button type="button" class="text-action muted" id="btn-song-quit">Quit</button>
            </div>
            ${
              answered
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

    const nextClueBtn = container.querySelector('#btn-next-clue');
    if (nextClueBtn) nextClueBtn.addEventListener('click', unlockNextClue);

    const showLyricBtn = container.querySelector('#btn-show-lyric');
    if (showLyricBtn) {
      showLyricBtn.addEventListener('click', () => {
        playClick();
        lyricManuallyShown = true;
        renderPlaying();
      });
    }

    container.querySelectorAll('[data-song-opt]').forEach((btn) => {
      btn.addEventListener('click', () => selectOption(Number(btn.dataset.songOpt)));
    });

    const quitBtn = container.querySelector('#btn-song-quit');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        stopAudio();
        renderLobby();
      });
    }

    const nextBtn = container.querySelector('#btn-song-next');
    if (nextBtn) nextBtn.addEventListener('click', advanceSong);
  }

  function renderResults() {
    const { accuracy, total, newlyUnlocked } = lastResult;
    const verdict = getSongVerdict(accuracy);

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
              <div class="stat-value">${score.toLocaleString()}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Accuracy</div>
              <div class="stat-value">${accuracy}%</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Clue 1 Hits</div>
              <div class="stat-value">${firstClueHits}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Streak</div>
              <div class="stat-value">${bestStreak}</div>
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
                    ${item.status === 'ok' ? ` · +${item.earned} pts` : ` · You picked: ${escapeSongHtml(item.chosen)}`}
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
      stopAudio();
      clearScoreFloat();
      window.removeEventListener('keydown', handleKeyDown);
    },
  };
}
