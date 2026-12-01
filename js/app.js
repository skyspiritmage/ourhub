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
import { DIFFICULTY_CONFIG, ERA_LABELS } from './data/tollywood-questions.js';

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
  if (gameId !== 'tollywood-quiz') return;
  cleanupGame();
  activeView = 'game';
  syncHeaderUI();
  activeGameController = createTollywoodQuiz({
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
  const { stats, badges, votedGames } = appState;
  const accuracy =
    stats.totalAnswered > 0 ? Math.round((stats.totalCorrect / stats.totalAnswered) * 100) : 0;

  rootEl.innerHTML = `
    <section class="hero-marquee" aria-label="Featured Premiere">
      <div class="hero-copy">
        <div class="eyebrow-label">Now Showing · Premier Feature</div>
        <h1 class="hero-title">Marquee Arcade</h1>
        <p class="hero-desc">
          Your cinema-inspired game hub. Step under the theater lights and test your knowledge in our debut headline game —
          <strong>Tollywood Quiz (1990s–Present)</strong> — featuring classic dialogues, soundtracks, and blockbuster trivia.
        </p>
        <div class="hero-actions">
          <button type="button" class="btn btn-primary" id="hero-play-tollywood">
            Play Tollywood Quiz
          </button>
          <button type="button" class="btn btn-secondary" id="hero-open-hof">
            Hall of Fame &amp; Badges
          </button>
        </div>
      </div>
      <div class="hero-art">
        <img src="assets/tollywood-marquee.jpg" alt="Cinema Marquee artwork with warm brass film reel and theater lights" />
      </div>
    </section>

    <section class="stats-strip" aria-label="Your Career Stats">
      <div class="stat-tile">
        <div class="stat-label">Best Score</div>
        <div class="stat-value">${stats.bestScore.toLocaleString()}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Rounds Played</div>
        <div class="stat-value">${stats.gamesPlayed}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Career Accuracy</div>
        <div class="stat-value">${accuracy}%</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">Badges Unlocked</div>
        <div class="stat-value">${badges.length} / ${BADGE_CATALOG.length}</div>
      </div>
    </section>

    <section aria-label="Game Hub Catalog">
      <div class="section-head">
        <h2 class="section-title">Game Lineup</h2>
        <span class="section-meta">1 Live · ${GAMES_REGISTRY.length - 1} Coming Soon</span>
      </div>

      <div class="games-grid">
        ${GAMES_REGISTRY.map((game) => {
          const isLive = game.status === 'live';
          const isVoted = votedGames.includes(game.id);
          const voteCount = game.baseVotes + (isVoted ? 1 : 0);

          return `
            <article class="game-card ${isLive ? 'live' : 'coming-soon'}">
              <div class="card-top">
                <span class="status-tag ${isLive ? 'now-showing' : 'upcoming'}">
                  ${isLive ? 'Now Showing' : 'Coming Soon'}
                </span>
                <span class="card-era">${escapeHtml(game.eraLabel)}</span>
              </div>
              <h3>${escapeHtml(game.title)}</h3>
              <p>${escapeHtml(game.tagline)}</p>
              <div class="tag-row">
                ${game.tags.map((t) => `<span class="meta-chip">${escapeHtml(t)}</span>`).join('')}
              </div>
              <div class="card-footer">
                ${
                  isLive
                    ? `
                  <span class="card-best">High Score: <strong>${stats.bestScore.toLocaleString()}</strong></span>
                  <button type="button" class="btn btn-crimson" data-launch="${game.id}">Play Now →</button>
                `
                    : `
                  <span class="card-best">Fan waitlist</span>
                  <button type="button" class="vote-btn ${isVoted ? 'voted' : ''}" data-vote="${game.id}">
                    ${isVoted ? '★ Voted' : '☆ Vote Next'} · ${voteCount}
                  </button>
                `
                }
              </div>
            </article>
          `;
        }).join('')}
      </div>
    </section>
  `;

  rootEl.querySelector('#hero-play-tollywood').addEventListener('click', () => {
    playClick();
    launchGame('tollywood-quiz');
  });

  rootEl.querySelector('#hero-open-hof').addEventListener('click', () => {
    playClick();
    navigateToHof();
  });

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

function renderHof() {
  const filteredScores = appState.highScores.filter(
    (s) => hofFilter === 'all' || s.difficulty === hofFilter
  );

  rootEl.innerHTML = `
    <div class="section-head" style="margin-bottom: 24px;">
      <div>
        <div class="eyebrow-label">Box Office Records</div>
        <h1 class="section-title" style="font-size:1.75rem;">Hall of Fame &amp; Badges</h1>
      </div>
      <button type="button" class="btn btn-ghost" id="btn-hof-back">← Back to Hub</button>
    </div>

    <div class="hof-layout">
      <section class="panel-card">
        <div class="section-head">
          <h2 class="section-title">Local High Scores</h2>
          <span class="section-meta">Saved in browser</span>
        </div>

        <div class="pill-selector" style="margin-bottom: 16px;">
          ${['all', 'casual', 'fan', 'mass']
            .map((key) => {
              const label = key === 'all' ? 'All Modes' : DIFFICULTY_CONFIG[key].label;
              return `<button type="button" class="choice-pill ${hofFilter === key ? 'selected' : ''}" data-hof-filter="${key}">${label}</button>`;
            })
            .join('')}
        </div>

        ${
          filteredScores.length === 0
            ? `<div class="empty-state">No scores recorded for this mode yet. Play a round of Tollywood Quiz to claim the #1 marquee spot!</div>`
            : `
          <div class="table-wrap">
            <table class="score-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Player</th>
                  <th>Mode</th>
                  <th>Era</th>
                  <th>Acc</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                ${filteredScores
                  .slice(0, 12)
                  .map(
                    (row, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${escapeHtml(row.nickname)}</strong></td>
                    <td>${escapeHtml(DIFFICULTY_CONFIG[row.difficulty]?.label || row.difficulty)}</td>
                    <td>${escapeHtml(ERA_LABELS[row.era] || row.era)}</td>
                    <td>${row.accuracy}%</td>
                    <td class="mono">${row.score.toLocaleString()}</td>
                  </tr>
                `
                  )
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

// Boot
syncHeaderUI();
renderHub();
