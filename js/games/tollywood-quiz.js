import {
  TOLLYWOOD_QUESTIONS,
  DIFFICULTY_CONFIG,
  ERA_LABELS,
  CATEGORY_LABELS,
} from '../data/tollywood-questions.js';
import {
  recordTollywoodResult,
  getSeenQuestionIds,
  markQuestionsSeen,
} from '../storage.js';
import {
  playClick,
  playCorrect,
  playWrong,
  playLifeline,
  playFanfare,
} from '../sound.js';

function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFilteredPool({ era, category, difficulty }) {
  const base = TOLLYWOOD_QUESTIONS.filter((q) => {
    const eraOk = era === 'all' || q.era === era;
    const catOk = category === 'all' || q.category === category;
    return eraOk && catOk;
  });

  const seenSet = new Set(getSeenQuestionIds());
  const unseen = base.filter((q) => !seenSet.has(q.id));
  const seen = base.filter((q) => seenSet.has(q.id));

  // Prioritize unseen questions matching difficulty, then unseen others, then previously seen
  const exactUnseen = shuffle(unseen.filter((q) => q.difficulty === difficulty));
  const otherUnseen = shuffle(unseen.filter((q) => q.difficulty !== difficulty));
  const exactSeen = shuffle(seen.filter((q) => q.difficulty === difficulty));
  const otherSeen = shuffle(seen.filter((q) => q.difficulty !== difficulty));

  return {
    pool: [...exactUnseen, ...otherUnseen, ...exactSeen, ...otherSeen],
    freshCount: unseen.length,
  };
}

function prepareQuestion(q) {
  const indexed = q.options.map((text, idx) => ({
    text,
    isCorrect: idx === q.answer,
  }));
  const shuffled = shuffle(indexed);
  return {
    ...q,
    shuffledOptions: shuffled.map((o) => o.text),
    correctIndex: shuffled.findIndex((o) => o.isCorrect),
  };
}

function getVerdict(accuracy) {
  if (accuracy >= 90) {
    return {
      title: 'Industry Hit',
      sub: 'All-time box-office record! You know Tollywood from 90s classics to pan-India blockbusters.',
    };
  }
  if (accuracy >= 75) {
    return {
      title: 'Super Hit',
      sub: 'Housefull theater energy! That was a crowd-pleasing performance.',
    };
  }
  if (accuracy >= 55) {
    return {
      title: 'Decent Grosser',
      sub: 'Solid 50-day run! A couple more rewatches and you will be unstoppable.',
    };
  }
  return {
    title: 'Morning Show Warmup',
    sub: 'Every superstar starts with a debut. Queue up another round and build your streak!',
  };
}

export function createTollywoodQuiz({ container, onBackToHub, onStateChange }) {
  const config = {
    difficulty: 'fan',
    era: 'all',
    category: 'all',
    length: 10,
    timerEnabled: false,
  };

  let phase = 'lobby'; // lobby | playing | results
  let showCustomize = false;
  let showReview = false;
  let questions = [];
  let currentIndex = 0;
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let correctCount = 0;
  let lifelines = { fiftyFifty: 1, skips: 1 };
  let lifelinesUsed = 0;
  let eliminatedIndices = new Set();
  let answered = false;
  let timeLeft = 0;
  let maxTime = 18;
  let timerId = null;
  let questionStartedAt = 0;
  let totalTimeSpent = 0;
  let reviewLog = [];
  let categoryCounts = { movies: 0, dialogues: 0, music: 0, trivia: 0 };
  let lastResult = null;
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

  function showScoreFloat({ earned, isRight, timedOut }) {
    clearScoreFloat();
    if (!isRight && !timedOut) return;

    const pop = document.createElement('div');
    pop.className = `score-float-pop ${isRight ? 'correct' : 'timeout'}`;
    pop.setAttribute('aria-hidden', 'true');

    if (isRight) {
      const sub = streak >= 2 ? `<span class="score-float-sub">🔥 ${streak} Streak</span>` : '';
      pop.innerHTML = `<span class="score-float-value">+${earned} pts</span>${sub}`;
    } else {
      pop.innerHTML = `<span class="score-float-value">Time’s up</span>`;
    }

    document.body.appendChild(pop);
    activeScorePop = pop;
    pop.addEventListener('animationend', () => {
      if (activeScorePop === pop) clearScoreFloat();
    });
    scorePopTimer = setTimeout(() => {
      if (activeScorePop === pop) clearScoreFloat();
    }, 1200);
  }

  function clearTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function handleKeyDown(e) {
    if (phase !== 'playing') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    if (!answered && ['1', '2', '3', '4'].includes(e.key)) {
      const idx = Number(e.key) - 1;
      if (!eliminatedIndices.has(idx)) {
        selectOption(idx);
      }
    } else if (answered && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      advanceQuestion();
    }
  }

  window.addEventListener('keydown', handleKeyDown);

  function startRound() {
    playClick();
    const diff = DIFFICULTY_CONFIG[config.difficulty];
    const { pool } = getFilteredPool(config);
    const count = Math.min(config.length, pool.length);
    questions = pool.slice(0, count).map(prepareQuestion);

    phase = 'playing';
    currentIndex = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    correctCount = 0;
    lifelines = { fiftyFifty: diff.fiftyFifty, skips: diff.skips };
    lifelinesUsed = 0;
    totalTimeSpent = 0;
    reviewLog = [];
    categoryCounts = { movies: 0, dialogues: 0, music: 0, trivia: 0 };
    lastResult = null;

    loadQuestion();
  }

  function loadQuestion() {
    clearTimer();
    clearScoreFloat();
    const diff = DIFFICULTY_CONFIG[config.difficulty];
    maxTime = diff.timer;
    timeLeft = maxTime;
    questionStartedAt = Date.now();
    answered = false;
    eliminatedIndices = new Set();

    renderPlaying();

    if (config.timerEnabled) {
      timerId = setInterval(() => {
        timeLeft = Math.max(0, +(timeLeft - 0.1).toFixed(1));
        updateTimerUI();
        if (timeLeft <= 0) {
          clearTimer();
          handleTimeout();
        }
      }, 100);
    }
  }

  function updateTimerUI() {
    const numEl = container.querySelector('#quiz-timer-num');
    const fillEl = container.querySelector('#quiz-timer-fill');
    if (!numEl || !fillEl) return;
    const secs = Math.ceil(timeLeft);
    numEl.textContent = `${secs}s`;
    const pct = Math.max(0, (timeLeft / maxTime) * 100);
    fillEl.style.width = `${pct}%`;
    const isUrgent = timeLeft <= 5;
    numEl.classList.toggle('urgent', isUrgent);
    fillEl.classList.toggle('urgent', isUrgent);
  }

  function selectOption(chosenIdx) {
    if (answered) return;
    clearTimer();
    answered = true;

    const q = questions[currentIndex];
    const diff = DIFFICULTY_CONFIG[config.difficulty];
    const elapsed = config.timerEnabled
      ? Math.max(0.2, maxTime - timeLeft)
      : Math.max(0.2, (Date.now() - questionStartedAt) / 1000);
    totalTimeSpent += elapsed;

    const isRight = chosenIdx === q.correctIndex;
    let earned = 0;

    if (isRight) {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      categoryCounts[q.category] = (categoryCounts[q.category] || 0) + 1;
      const mult = 1 + Math.min(streak - 1, 5) * diff.streakStep;
      const timeBonus = config.timerEnabled ? Math.round(timeLeft * diff.timeBonusPerSec) : 0;
      earned = Math.round((diff.basePoints + timeBonus) * mult);
      score += earned;
      playCorrect(streak);
    } else {
      streak = 0;
      playWrong();
    }

    reviewLog.push({
      prompt: q.prompt,
      quote: q.quote || null,
      chosen: q.shuffledOptions[chosenIdx],
      correct: q.shuffledOptions[q.correctIndex],
      status: isRight ? 'ok' : 'miss',
      earned,
      fact: q.fact,
    });

    renderPlaying({
      chosenIdx,
      isRight,
      earned,
      timedOut: false,
    });
    showScoreFloat({ earned, isRight, timedOut: false });
  }

  function handleTimeout() {
    if (answered) return;
    answered = true;
    totalTimeSpent += maxTime;
    streak = 0;
    playWrong();

    const q = questions[currentIndex];
    reviewLog.push({
      prompt: q.prompt,
      quote: q.quote || null,
      chosen: 'Time expired',
      correct: q.shuffledOptions[q.correctIndex],
      status: 'miss',
      earned: 0,
      fact: q.fact,
    });

    renderPlaying({
      chosenIdx: -1,
      isRight: false,
      earned: 0,
      timedOut: true,
    });
    showScoreFloat({ earned: 0, isRight: false, timedOut: true });
  }

  function useFiftyFifty() {
    if (answered || lifelines.fiftyFifty <= 0 || eliminatedIndices.size > 0) return;
    const q = questions[currentIndex];
    const wrongIndices = [0, 1, 2, 3].filter((i) => i !== q.correctIndex);
    const toRemove = shuffle(wrongIndices).slice(0, 2);
    toRemove.forEach((i) => eliminatedIndices.add(i));
    lifelines.fiftyFifty -= 1;
    lifelinesUsed += 1;
    playLifeline();
    renderPlaying();
  }

  function useSkip() {
    if (answered || lifelines.skips <= 0) return;
    clearTimer();
    lifelines.skips -= 1;
    lifelinesUsed += 1;
    playLifeline();

    const q = questions[currentIndex];
    reviewLog.push({
      prompt: q.prompt,
      quote: q.quote || null,
      chosen: 'Skipped (lifeline)',
      correct: q.shuffledOptions[q.correctIndex],
      status: 'skip',
      earned: 0,
      fact: q.fact,
    });

    advanceQuestion();
  }

  function advanceQuestion() {
    playClick();
    if (currentIndex + 1 < questions.length) {
      currentIndex += 1;
      loadQuestion();
    } else {
      finishRound();
    }
  }

  function finishRound() {
    clearTimer();
    phase = 'results';
    const total = questions.length;
    const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;
    const avgTime = total > 0 ? (totalTimeSpent / total).toFixed(1) : '0.0';

    markQuestionsSeen(
      questions.map((q) => q.id),
      Math.max(400, TOLLYWOOD_QUESTIONS.length - 40)
    );

    const recorded = recordTollywoodResult({
      score,
      accuracy,
      difficulty: config.difficulty,
      era: config.era,
      correct: correctCount,
      total,
      bestStreak,
      lifelinesUsed,
      categoryCounts,
    });

    lastResult = {
      ...recorded,
      accuracy,
      avgTime,
      total,
    };

    if (accuracy >= 60) playFanfare();
    if (onStateChange) onStateChange(recorded.state);
    renderResults();
  }

  function getLobbySummary() {
    const parts = [
      `${config.length} questions`,
      config.timerEnabled ? `${DIFFICULTY_CONFIG[config.difficulty].timer}s timer` : 'Untimed',
    ];
    if (config.era !== 'all') parts.push(ERA_LABELS[config.era] || config.era);
    if (config.category !== 'all') parts.push(CATEGORY_LABELS[config.category] || config.category);
    return parts.join(' · ');
  }

  function renderLobby() {
    clearTimer();
    clearScoreFloat();
    phase = 'lobby';
    showReview = false;
    const { pool } = getFilteredPool(config);
    const available = pool.length;
    const effectiveLen = Math.min(config.length, available);

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card lobby-card">
          <div class="lobby-header">
            <h1>Tollywood Quiz</h1>
            <button type="button" class="text-action" id="btn-quiz-back">← Hub</button>
          </div>

          <div class="mode-segment" role="radiogroup" aria-label="Difficulty">
            ${Object.values(DIFFICULTY_CONFIG)
              .map(
                (d) => `
              <button
                type="button"
                class="mode-seg-btn ${config.difficulty === d.id ? 'selected' : ''}"
                data-diff="${d.id}"
                aria-pressed="${config.difficulty === d.id}"
              >
                ${escapeHtml(d.id === 'mass' ? 'Mass' : d.label)}
              </button>
            `
              )
              .join('')}
          </div>

          <div class="lobby-summary-row">
            <span class="lobby-summary-text">${escapeHtml(getLobbySummary())}</span>
            <button type="button" class="text-action" id="btn-toggle-customize" aria-expanded="${showCustomize}">
              ${showCustomize ? 'Hide options ▴' : 'Customize ▾'}
            </button>
          </div>

          ${
            showCustomize
              ? `
            <div class="customize-drawer">
              <div class="config-row-2">
                <div class="config-group">
                  <span class="config-label">Timer</span>
                  <div class="pill-selector">
                    <button type="button" class="choice-pill ${!config.timerEnabled ? 'selected' : ''}" data-timer="off">Untimed</button>
                    <button type="button" class="choice-pill ${config.timerEnabled ? 'selected' : ''}" data-timer="on">Timed</button>
                  </div>
                </div>

                <div class="config-group">
                  <span class="config-label">Questions</span>
                  <div class="pill-selector">
                    ${[8, 10, 15, 20]
                      .map(
                        (len) => `
                      <button type="button" class="choice-pill ${config.length === len ? 'selected' : ''}" data-len="${len}">${len}</button>
                    `
                      )
                      .join('')}
                  </div>
                </div>
              </div>

              <div class="config-group">
                <span class="config-label">Era</span>
                <div class="pill-selector">
                  ${Object.entries(ERA_LABELS)
                    .map(
                      ([key, label]) => `
                    <button type="button" class="choice-pill ${config.era === key ? 'selected' : ''}" data-era="${key}">${escapeHtml(label)}</button>
                  `
                    )
                    .join('')}
                </div>
              </div>

              <div class="config-group" style="margin-bottom:0;">
                <span class="config-label">Topic</span>
                <div class="pill-selector">
                  ${Object.entries(CATEGORY_LABELS)
                    .map(
                      ([key, label]) => `
                    <button type="button" class="choice-pill ${config.category === key ? 'selected' : ''}" data-cat="${key}">${escapeHtml(label)}</button>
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
            <button type="button" class="btn btn-primary btn-block" id="btn-start-quiz" ${available === 0 ? 'disabled' : ''}>
              ${available === 0 ? 'No matching questions' : `Start Quiz`}
            </button>
            <div class="lobby-hint">${available} questions in pool${effectiveLen < config.length ? ` · playing ${effectiveLen}` : ''}</div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-quiz-back').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });

    container.querySelector('#btn-toggle-customize').addEventListener('click', () => {
      playClick();
      showCustomize = !showCustomize;
      renderLobby();
    });

    container.querySelectorAll('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.difficulty = btn.dataset.diff;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-timer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.timerEnabled = btn.dataset.timer === 'on';
        renderLobby();
      });
    });

    container.querySelectorAll('[data-era]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.era = btn.dataset.era;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.category = btn.dataset.cat;
        renderLobby();
      });
    });

    container.querySelectorAll('[data-len]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playClick();
        config.length = Number(btn.dataset.len);
        renderLobby();
      });
    });

    container.querySelector('#btn-start-quiz').addEventListener('click', startRound);
  }

  function renderPlaying(feedback = null) {
    const q = questions[currentIndex];
    const pct = config.timerEnabled
      ? Math.max(0, (timeLeft / maxTime) * 100)
      : Math.round(((currentIndex + (answered ? 1 : 0)) / questions.length) * 100);
    const isUrgent = config.timerEnabled && timeLeft <= 5;

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="stage-wrap">
          <div class="quiz-hud">
            <span class="hud-progress">${currentIndex + 1} / ${questions.length}</span>
            <div class="hud-group">
              ${streak >= 2 ? `<span class="streak-inline">🔥 ${streak}</span>` : ''}
              <span class="hud-score">${score.toLocaleString()} pts</span>
              ${
                config.timerEnabled
                  ? `<span class="timer-num ${isUrgent ? 'urgent' : ''}" id="quiz-timer-num">${Math.ceil(timeLeft)}s</span>`
                  : ''
              }
            </div>
          </div>

          <div class="timer-track">
            <div class="timer-fill ${isUrgent ? 'urgent' : ''}" id="quiz-timer-fill" style="width: ${pct}%"></div>
          </div>

          ${q.quote ? `<blockquote class="dialogue-quote">${escapeHtml(q.quote)}</blockquote>` : ''}
          <h2 class="question-text">${escapeHtml(q.prompt)}</h2>

          <div class="options-grid">
            ${q.shuffledOptions
              .map((opt, idx) => {
                let cls = 'option-btn';
                if (eliminatedIndices.has(idx)) cls += ' eliminated';
                if (feedback) {
                  if (idx === q.correctIndex) cls += ' correct';
                  else if (idx === feedback.chosenIdx && !feedback.isRight) cls += ' wrong';
                  else cls += ' dimmed';
                }
                const disabled = answered || eliminatedIndices.has(idx);
                return `
                  <button type="button" class="${cls}" data-opt="${idx}" ${disabled ? 'disabled' : ''}>
                    <span class="option-key">${idx + 1}</span>
                    <span>${escapeHtml(opt)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="stage-footer">
            <div class="lifelines-bar">
              <button
                type="button"
                class="text-action"
                id="btn-fifty"
                ${answered || lifelines.fiftyFifty <= 0 || eliminatedIndices.size > 0 ? 'disabled' : ''}
              >
                50:50 (${lifelines.fiftyFifty})
              </button>
              <button
                type="button"
                class="text-action"
                id="btn-skip"
                ${answered || lifelines.skips <= 0 ? 'disabled' : ''}
              >
                Skip (${lifelines.skips})
              </button>
              <button type="button" class="text-action muted" id="btn-quit-round">Quit</button>
            </div>

            ${
              answered
                ? `
              <button type="button" class="btn btn-primary" id="btn-next-q">
                ${currentIndex + 1 < questions.length ? 'Next →' : 'Results →'}
              </button>
            `
                : ''
            }
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-opt]').forEach((btn) => {
      btn.addEventListener('click', () => selectOption(Number(btn.dataset.opt)));
    });

    const fiftyBtn = container.querySelector('#btn-fifty');
    if (fiftyBtn) fiftyBtn.addEventListener('click', useFiftyFifty);

    const skipBtn = container.querySelector('#btn-skip');
    if (skipBtn) skipBtn.addEventListener('click', useSkip);

    const quitBtn = container.querySelector('#btn-quit-round');
    if (quitBtn) {
      quitBtn.addEventListener('click', () => {
        playClick();
        clearTimer();
        renderLobby();
      });
    }

    const nextBtn = container.querySelector('#btn-next-q');
    if (nextBtn) nextBtn.addEventListener('click', advanceQuestion);
  }

  function renderResults() {
    const { accuracy, avgTime, total, newlyUnlocked } = lastResult;
    const verdict = getVerdict(accuracy);

    container.innerHTML = `
      <div class="quiz-shell">
        <div class="panel-card">
          <div class="verdict-banner">
            <div class="eyebrow-label">${escapeHtml(DIFFICULTY_CONFIG[config.difficulty].label)} · ${config.timerEnabled ? 'Timed' : 'Untimed'}</div>
            <h1 class="verdict-title">${escapeHtml(verdict.title)}</h1>
            <p class="verdict-sub">${escapeHtml(verdict.sub)}</p>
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
              <div class="stat-label">Streak</div>
              <div class="stat-value">${bestStreak}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-label">Avg Time</div>
              <div class="stat-value">${avgTime}s</div>
            </div>
          </div>

          ${
            newlyUnlocked.length > 0
              ? `
            <div class="new-badges-banner">
              <h3>Badges Unlocked</h3>
              <div class="unlocked-row">
                ${newlyUnlocked
                  .map(
                    (b) => `
                  <span class="badge-pill">${b.icon} ${escapeHtml(b.name)}</span>
                `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <button type="button" class="review-toggle-btn" id="btn-toggle-review" aria-expanded="${showReview}">
            <span>Answer Review (${correctCount} / ${total} correct)</span>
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
                  <div class="review-q">${i + 1}. ${escapeHtml(item.prompt)}</div>
                  <div class="review-a">
                    Your answer: <strong>${escapeHtml(item.chosen)}</strong>
                    ${item.status !== 'ok' ? ` · Correct: <strong>${escapeHtml(item.correct)}</strong>` : ` · +${item.earned} pts`}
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
            <button type="button" class="text-action" id="btn-res-hub">← Hub</button>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary" id="btn-res-settings">Settings</button>
              <button type="button" class="btn btn-primary" id="btn-res-replay">Play Again</button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-toggle-review').addEventListener('click', () => {
      playClick();
      showReview = !showReview;
      renderResults();
    });

    container.querySelector('#btn-res-hub').addEventListener('click', () => {
      playClick();
      onBackToHub();
    });
    container.querySelector('#btn-res-settings').addEventListener('click', () => {
      playClick();
      renderLobby();
    });
    container.querySelector('#btn-res-replay').addEventListener('click', startRound);
  }

  renderLobby();

  return {
    destroy() {
      clearTimer();
      clearScoreFloat();
      window.removeEventListener('keydown', handleKeyDown);
    },
  };
}
