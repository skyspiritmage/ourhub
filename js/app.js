import { GAMES_REGISTRY } from './games-registry.js';
import {
  BADGE_CATALOG,
  loadState,
  updateNickname,
  toggleSoundSetting,
  toggleGameVote,
} from './storage.js';
import { setSoundEnabled, playClick } from './sound.js';
import { createTollywoodQuiz } from './games/tollywood-quiz.js';
import { createGuessTheSong } from './games/guess-the-song.js';
import { createPosterBlur } from './games/poster-blur.js';
import { createPosterTiles } from './games/poster-tiles.js';
import {
  TOLLYWOOD_QUESTIONS,
  DIFFICULTY_CONFIG,
  ERA_LABELS,
} from './data/tollywood-questions.js';
import { TOLLYWOOD_SONGS } from './data/tollywood-songs.js';
import { TOLLYWOOD_POSTERS } from './data/tollywood-posters.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let appState = loadState();
setSoundEnabled(appState.soundEnabled);

let activeView = 'hub'; // hub | game | hof
let activeGameController = null;
let hofGameFilter = 'all'; // all | tollywood-quiz | tollywood-beat-drop
let hofFilter = 'all';

const rootEl = document.getElementById('app-root');
const navHubBtn = document.getElementById('nav-hub');
const navHofBtn = document.getElementById('nav-hof');
const brandBtn = document.getElementById('brand-home');
const soundToggleBtn = document.getElementById('btn-sound-toggle');
const profileBtn = document.getElementById('btn-profile');
const profileNameEl = document.getElementById('player-name-label');
const profileAvatarEl = document.getElementById('player-avatar-letter');
const profileModal = document.getElementById('profile-modal');
const nicknameInput = document.getElementById('nickname-input');
const saveProfileBtn = document.getElementById('btn-save-profile');
const cancelProfileBtn = document.getElementById('btn-cancel-profile');

function syncHeaderUI() {
  profileNameEl.textContent = appState.nickname;
  profileAvatarEl.textContent = appState.nickname.charAt(0).toUpperCase() || 'C';
  soundToggleBtn.setAttribute('aria-pressed', String(appState.soundEnabled));
  soundToggleBtn.title = appState.soundEnabled ? 'Mute Sound FX' : 'Enable Sound FX';
  soundToggleBtn.innerHTML = appState.soundEnabled
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;

  navHubBtn.classList.toggle('active', activeView === 'hub' || activeView === 'game');
  navHofBtn.classList.toggle('active', activeView === 'hof');
}

function cleanupGame() {
  if (activeGameController && typeof activeGameController.destroy === 'function') {
    activeGameController.destroy();
  }
  activeGameController = null;
}

function navigateToHub() {
  cleanupGame();
  activeView = 'hub';
  syncHeaderUI();
  renderHub();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function launchGame(gameId) {
  const launchers = {
    'tollywood-quiz': createTollywoodQuiz,
    'tollywood-beat-drop': createGuessTheSong,
    'frame-by-frame': createPosterBlur,
    'poster-tiles': createPosterTiles,
  };
  const factory = launchers[gameId];
  if (!factory) return;

  cleanupGame();
  activeView = 'game';
  syncHeaderUI();
  activeGameController = factory({
    container: rootEl,
    onBackToHub: navigateToHub,
    onStateChange: (nextState) => {
      appState = nextState;
      syncHeaderUI();
    },
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function navigateToHof() {
  cleanupGame();
  activeView = 'hof';
  syncHeaderUI();
  renderHof();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderHub() {
  const { stats, votedGames } = appState;
  const accuracy =
    stats.totalAnswered > 0 ? Math.round((stats.totalCorrect / stats.totalAnswered) * 100) : 0;
  const upcomingGames = GAMES_REGISTRY.filter((g) => g.status !== 'live');

  rootEl.innerHTML = `
    <section class="hero-marquee" aria-label="Featured">
      <div class="hero-copy">
        <div class="eyebrow-label">Now Playing · 4 Games</div>
        <h1 class="hero-title">Marquee Arcade</h1>
        <p class="hero-desc">
          Minimal Telugu cinema games — uncover poster tiles, spot blurred frames, identify iconic songs, or test your trivia.
        </p>
        <div class="hero-meta-line">
          ${
            stats.gamesPlayed > 0
              ? `<span>Best <strong>${stats.bestScore.toLocaleString()}</strong></span><span>·</span><span><strong>${stats.gamesPlayed}</strong> rounds</span><span>·</span><span><strong>${accuracy}%</strong> accuracy</span>`
              : `<span><strong>${TOLLYWOOD_POSTERS.length}</strong> posters</span><span>·</span><span><strong>${TOLLYWOOD_SONGS.length}</strong> songs</span><span>·</span><span><strong>${TOLLYWOOD_QUESTIONS.length}</strong> questions</span>`
          }
        </div>
        <div class="hero-actions">
          <button type="button" class="btn btn-primary" data-launch="poster-tiles">
            Play Poster Tiles
          </button>
          <button type="button" class="btn btn-secondary" data-launch="frame-by-frame">
            Play Poster Blur
          </button>
        </div>
      </div>
      <div class="hero-art">
        <img src="assets/tollywood-marquee.jpg" alt="Cinema marquee artwork" />
      </div>
    </section>

    <section style="margin-bottom: 42px;" aria-label="Playable Games">
      <div class="section-head">
        <h2 class="section-title">Play Now</h2>
        <span class="section-meta">4 Live</span>
      </div>

      <div class="live-games-grid">
        <article class="live-game-card">
          <div class="live-card-head">
            <span class="live-dot-label"><span class="live-dot"></span>New</span>
            <span class="section-meta">16-square grid</span>
          </div>
          <h3>Poster Tiles</h3>
          <p>Tap squares on a 4×4 grid to unblur faces &amp; clues — one try, 5 / 4 / 3 / 2 / 1 pts.</p>
          <div class="live-card-foot">
            <span class="section-meta">${TOLLYWOOD_POSTERS.length} posters · Click-to-Unblur</span>
            <button type="button" class="btn btn-primary btn-sm" data-launch="poster-tiles">Play →</button>
          </div>
        </article>

        <article class="live-game-card">
          <div class="live-card-head">
            <span class="live-dot-label">Visual</span>
            <span class="section-meta">4 blur stages</span>
          </div>
          <h3>Poster Blur</h3>
          <p>Spot the Telugu movie as its poster sharpens from medium blur — one try, 4 / 3 / 2 / 1 pts.</p>
          <div class="live-card-foot">
            <span class="section-meta">${TOLLYWOOD_POSTERS.length} posters · Pure Visual</span>
            <button type="button" class="btn btn-secondary btn-sm" data-launch="frame-by-frame">Play →</button>
          </div>
        </article>

        <article class="live-game-card">
          <div class="live-card-head">
            <span class="live-dot-label">Audio</span>
            <span class="section-meta">5-song burst</span>
          </div>
          <h3>Guess the Song</h3>
          <p>Hear a 5s clip and pick the movie from 1,900+ Telugu films — seamless 5 / 4 / 3 / 2 / 1 point clues.</p>
          <div class="live-card-foot">
            <span class="section-meta">${TOLLYWOOD_SONGS.length} tracks · 5-Step Audio</span>
            <button type="button" class="btn btn-secondary btn-sm" data-launch="tollywood-beat-drop">Play →</button>
          </div>
        </article>

        <article class="live-game-card">
          <div class="live-card-head">
            <span class="live-dot-label">Classic</span>
            <span class="section-meta">1990s – Now</span>
          </div>
          <h3>Tollywood Quiz</h3>
          <p>Movies, soundtracks, directors, and iconic dialogues with streaks and lifelines.</p>
          <div class="live-card-foot">
            <span class="section-meta">${TOLLYWOOD_QUESTIONS.length} questions</span>
            <button type="button" class="btn btn-secondary btn-sm" data-launch="tollywood-quiz">Play →</button>
          </div>
        </article>
      </div>
    </section>

    <section aria-label="Upcoming Games">
      <div class="section-head">
        <h2 class="section-title">Coming Soon</h2>
        <span class="section-meta">Vote for what launches next</span>
      </div>

      <div class="upcoming-grid">
        ${upcomingGames
          .map((game) => {
            const isVoted = votedGames.includes(game.id);
            const voteCount = game.baseVotes + (isVoted ? 1 : 0);

            return `
              <article class="upcoming-card">
                <div class="upcoming-info">
                  <h3>${escapeHtml(game.title)}</h3>
                  <p>${escapeHtml(game.tagline)}</p>
                </div>
                <button
                  type="button"
                  class="vote-btn ${isVoted ? 'voted' : ''}"
                  data-vote="${game.id}"
                  aria-label="Vote for ${escapeHtml(game.title)}"
                >
                  ${isVoted ? '★' : '☆'} ${voteCount}
                </button>
              </article>
            `;
          })
          .join('')}
      </div>
    </section>
  `;

  rootEl.querySelectorAll('[data-launch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playClick();
      launchGame(btn.dataset.launch);
    });
  });

  rootEl.querySelectorAll('[data-vote]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playClick();
      appState = toggleGameVote(btn.dataset.vote);
      renderHub();
    });
  });
}

function getGameTitle(gameId) {
  if (gameId === 'poster-tiles') return 'Poster Tiles';
  if (gameId === 'frame-by-frame') return 'Poster Blur';
  if (gameId === 'tollywood-beat-drop') return 'Guess the Song';
  return 'Tollywood Quiz';
}

function renderHof() {
  const { stats, badges } = appState;
  const accuracy =
    stats.totalAnswered > 0 ? Math.round((stats.totalCorrect / stats.totalAnswered) * 100) : 0;

  const filteredScores = appState.highScores.filter((s) => {
    const gId = s.gameId || 'tollywood-quiz';
    const gameOk = hofGameFilter === 'all' || gId === hofGameFilter;
    const diffOk =
      hofGameFilter !== 'tollywood-quiz' || hofFilter === 'all' || s.difficulty === hofFilter;
    return gameOk && diffOk;
  });

  rootEl.innerHTML = `
    <div class="section-head" style="margin-bottom: 22px;">
      <div>
        <div class="eyebrow-label">Records</div>
        <h1 class="section-title" style="font-size:1.55rem; margin-top:4px;">Hall of Fame</h1>
      </div>
      <button type="button" class="btn btn-ghost" id="btn-hof-back">← Hub</button>
    </div>

    <section class="stats-strip" aria-label="Career Stats">
      <div class="stat-tile highlight">
        <div class="stat-label">Best Score</div>
        <div class="stat-value">${stats.bestScore.toLocaleString()}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Rounds</div>
        <div class="stat-value">${stats.gamesPlayed}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Accuracy</div>
        <div class="stat-value">${accuracy}%</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Badges</div>
        <div class="stat-value">${badges.length} / ${BADGE_CATALOG.length}</div>
      </div>
    </section>

    <div class="hof-layout">
      <section class="panel-card">
        <div class="section-head">
          <h2 class="section-title">High Scores</h2>
          <span class="section-meta">Local browser history</span>
        </div>

        <div class="pill-selector" style="margin-bottom: 12px;">
          ${[
            ['all', 'All Games'],
            ['poster-tiles', 'Poster Tiles'],
            ['frame-by-frame', 'Poster Blur'],
            ['tollywood-beat-drop', 'Guess the Song'],
            ['tollywood-quiz', 'Tollywood Quiz'],
          ]
            .map(
              ([key, label]) =>
                `<button type="button" class="choice-pill ${hofGameFilter === key ? 'selected' : ''}" data-hof-game="${key}">${label}</button>`
            )
            .join('')}
        </div>

        ${
          hofGameFilter === 'tollywood-quiz'
            ? `
          <div class="pill-selector" style="margin-bottom: 16px;">
            ${['all', 'casual', 'fan', 'mass']
              .map((key) => {
                const label = key === 'all' ? 'All Modes' : DIFFICULTY_CONFIG[key].label;
                return `<button type="button" class="choice-pill ${hofFilter === key ? 'selected' : ''}" data-hof-filter="${key}">${label}</button>`;
              })
              .join('')}
          </div>
        `
            : ''
        }

        ${
          filteredScores.length === 0
            ? `<div class="empty-state">No scores recorded here yet. Play a round to claim the #1 spot!</div>`
            : `
          <div class="table-wrap">
            <table class="score-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Player</th>
                  <th>${hofGameFilter === 'all' ? 'Game' : 'Mode'}</th>
                  <th>Era</th>
                  <th>Acc</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                ${filteredScores
                  .slice(0, 12)
                  .map((row, idx) => {
                    const modeCol =
                      hofGameFilter === 'all'
                        ? getGameTitle(row.gameId)
                        : row.gameId === 'poster-tiles'
                          ? `${row.total || 5} Tiles`
                          : row.gameId === 'tollywood-beat-drop'
                            ? `${row.total || 5} Songs`
                            : row.gameId === 'frame-by-frame'
                              ? `${row.total || 5} Posters`
                              : DIFFICULTY_CONFIG[row.difficulty]?.label || row.difficulty;
                    return `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeHtml(row.nickname)}</strong></td>
                    <td>${escapeHtml(modeCol)}</td>
                    <td>${escapeHtml(ERA_LABELS[row.era] || row.era)}</td>
                    <td>${row.accuracy}%</td>
                    <td class="mono">${row.score.toLocaleString()}</td>
                  </tr>
                `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `
        }
      </section>

      <section class="panel-card">
        <div class="section-head">
          <h2 class="section-title">Badges</h2>
          <span class="section-meta">${appState.badges.length} / ${BADGE_CATALOG.length} unlocked</span>
        </div>

        <div class="badges-grid">
          ${BADGE_CATALOG.map((badge) => {
            const earned = appState.badges.includes(badge.id);
            return `
              <div class="badge-card ${earned ? 'earned' : ''}">
                <div class="badge-icon" aria-hidden="true">${badge.icon}</div>
                <div>
                  <div class="badge-name">${escapeHtml(badge.name)}</div>
                  <div class="badge-desc">${escapeHtml(badge.desc)}</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    </div>
  `;

  rootEl.querySelector('#btn-hof-back').addEventListener('click', () => {
    playClick();
    navigateToHub();
  });

  rootEl.querySelectorAll('[data-hof-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playClick();
      hofGameFilter = btn.dataset.hofGame;
      renderHof();
    });
  });

  rootEl.querySelectorAll('[data-hof-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playClick();
      hofFilter = btn.dataset.hofFilter;
      renderHof();
    });
  });
}

// Header & Profile Modal wiring
brandBtn.addEventListener('click', () => {
  playClick();
  navigateToHub();
});

navHubBtn.addEventListener('click', () => {
  playClick();
  navigateToHub();
});

navHofBtn.addEventListener('click', () => {
  playClick();
  navigateToHof();
});

soundToggleBtn.addEventListener('click', () => {
  appState = toggleSoundSetting();
  setSoundEnabled(appState.soundEnabled);
  syncHeaderUI();
  if (appState.soundEnabled) playClick();
});

function openProfileModal() {
  nicknameInput.value = appState.nickname;
  profileModal.hidden = false;
  nicknameInput.focus();
  nicknameInput.select();
}

function closeProfileModal() {
  profileModal.hidden = true;
}

profileBtn.addEventListener('click', () => {
  playClick();
  openProfileModal();
});

cancelProfileBtn.addEventListener('click', closeProfileModal);

profileModal.addEventListener('click', (e) => {
  if (e.target === profileModal) closeProfileModal();
});

saveProfileBtn.addEventListener('click', () => {
  playClick();
  appState = updateNickname(nicknameInput.value);
  syncHeaderUI();
  closeProfileModal();
});

nicknameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveProfileBtn.click();
  if (e.key === 'Escape') closeProfileModal();
});

// Discreet internal developer shortcut: Ctrl+Shift+D (or Cmd+Shift+D) opens Data Studio
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    window.location.href = 'dev-tool.html';
  }
});

// Boot
syncHeaderUI();
renderHub();
