// LocalStorage persistence for Player Profile, High Scores, Badges & Hub Votes
const STORAGE_KEY = 'marquee_arcade_state_v1';

export const BADGE_CATALOG = [
  {
    id: 'first_day_first_show',
    name: 'First Day First Show',
    icon: '🎟️',
    desc: 'Complete your first Tollywood Quiz round.',
  },
  {
    id: 'nineties_nostalgia',
    name: '90s Golden Reel',
    icon: '🎞️',
    desc: 'Score 80%+ in a 1995–99 Classics round.',
  },
  {
    id: 'mass_rampage',
    name: 'Mass Rampage',
    icon: '🔥',
    desc: 'Finish a Mass Mode round with 70%+ accuracy.',
  },
  {
    id: 'whistle_podu_streak',
    name: 'Whistle Podu Streak',
    icon: '⚡',
    desc: 'Hit a 5+ correct answer streak in one round.',
  },
  {
    id: 'dialogue_baadshah',
    name: 'Dialogue Baadshah',
    icon: '🎙️',
    desc: 'Answer 5 Iconic Dialogue questions correctly overall.',
  },
  {
    id: 'sangeetha_samrat',
    name: 'Sangeetha Samrat',
    icon: '🎵',
    desc: 'Answer 5 Music & Songs questions correctly overall.',
  },
  {
    id: 'no_lifelines',
    name: 'Pure Fan Instinct',
    icon: '🏆',
    desc: 'Score 80%+ in a round without using any lifelines.',
  },
  {
    id: 'hundred_day_run',
    name: '100-Day Industry Hit',
    icon: '👑',
    desc: 'Score 2,000+ points in a single Tollywood Quiz round.',
  },
  {
    id: 'first_encore',
    name: 'First Encore',
    icon: '🎧',
    desc: 'Complete your first Guess the Song round.',
  },
  {
    id: 'golden_ear',
    name: 'Golden Ear',
    icon: '✨',
    desc: 'Score 80%+ accuracy in a Guess the Song round.',
  },
  {
    id: 'first_clue_ace',
    name: 'First-Clue Ace',
    icon: '🎯',
    desc: 'Guess 3 or more movies in the first 5 seconds (5 pts) in one round.',
  },
  {
    id: 'melody_maestro',
    name: 'Melody Maestro',
    icon: '🎼',
    desc: 'Score 20+ points in a Guess the Song round.',
  },
  {
    id: 'sharp_eye',
    name: 'Sharp Eye',
    icon: '🖼️',
    desc: 'Complete your first Poster Blur round.',
  },
  {
    id: 'first_frame_pro',
    name: 'First-Frame Pro',
    icon: '🔍',
    desc: 'Guess 3 or more movies at Stage 1 blur (4 pts) in one round.',
  },
  {
    id: 'poster_legend',
    name: 'Poster Legend',
    icon: '🎬',
    desc: 'Score 16+ points in a Poster Blur round.',
  },
  {
    id: 'tile_sleuth',
    name: 'Tile Sleuth',
    icon: '🧩',
    desc: 'Score 20+ points in a Poster Tiles (16-square) round.',
  },
];

function defaultState() {
  return {
    nickname: 'Cinema Buff',
    soundEnabled: true,
    highScores: [], // { id, gameId, nickname, score, accuracy, difficulty, era, correct, total, bestStreak, date }
    badges: [], // badge ids
    stats: {
      gamesPlayed: 0,
      totalCorrect: 0,
      totalAnswered: 0,
      bestScore: 0,
      bestStreak: 0,
      categoryCorrect: {
        movies: 0,
        dialogues: 0,
        music: 0,
        trivia: 0,
      },
    },
    votedGames: [],
    seenQuestionIds: [],
    seenSongIds: [],
    seenPosterIds: [],
    seenTilePosterIds: [],
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    return {
      ...base,
      ...parsed,
      stats: {
        ...base.stats,
        ...(parsed.stats || {}),
        categoryCorrect: {
          ...base.stats.categoryCorrect,
          ...((parsed.stats && parsed.stats.categoryCorrect) || {}),
        },
      },
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors gracefully
  }
}

export function updateNickname(nickname) {
  const clean = (nickname || '').trim().slice(0, 20) || 'Cinema Buff';
  const state = loadState();
  state.nickname = clean;
  saveState(state);
  return state;
}

export function toggleSoundSetting() {
  const state = loadState();
  state.soundEnabled = !state.soundEnabled;
  saveState(state);
  return state;
}

export function toggleGameVote(gameId) {
  const state = loadState();
  const idx = state.votedGames.indexOf(gameId);
  if (idx >= 0) {
    state.votedGames.splice(idx, 1);
  } else {
    state.votedGames.push(gameId);
  }
  saveState(state);
  return state;
}

export function recordTollywoodResult(result) {
  const state = loadState();
  const {
    score,
    accuracy,
    difficulty,
    era,
    correct,
    total,
    bestStreak,
    lifelinesUsed,
    categoryCounts,
  } = result;

  state.stats.gamesPlayed += 1;
  state.stats.totalCorrect += correct;
  state.stats.totalAnswered += total;
  state.stats.bestScore = Math.max(state.stats.bestScore, score);
  state.stats.bestStreak = Math.max(state.stats.bestStreak, bestStreak);

  for (const [cat, count] of Object.entries(categoryCounts || {})) {
    state.stats.categoryCorrect[cat] = (state.stats.categoryCorrect[cat] || 0) + count;
  }

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    gameId: 'tollywood-quiz',
    nickname: state.nickname,
    score,
    accuracy,
    difficulty,
    era,
    correct,
    total,
    bestStreak,
    date: new Date().toISOString(),
  };

  state.highScores.push(entry);
  state.highScores.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
  state.highScores = state.highScores.slice(0, 25);

  const newlyUnlocked = [];
  const grant = (id) => {
    if (!state.badges.includes(id)) {
      state.badges.push(id);
      const badge = BADGE_CATALOG.find((b) => b.id === id);
      if (badge) newlyUnlocked.push(badge);
    }
  };

  grant('first_day_first_show');
  if (era === '90s' && accuracy >= 80) grant('nineties_nostalgia');
  if (difficulty === 'mass' && accuracy >= 70) grant('mass_rampage');
  if (bestStreak >= 5) grant('whistle_podu_streak');
  if (state.stats.categoryCorrect.dialogues >= 5) grant('dialogue_baadshah');
  if (state.stats.categoryCorrect.music >= 5) grant('sangeetha_samrat');
  if (lifelinesUsed === 0 && accuracy >= 80) grant('no_lifelines');
  if (score >= 2000) grant('hundred_day_run');

  saveState(state);
  return { state, newlyUnlocked, entry };
}

export function getSeenQuestionIds() {
  const state = loadState();
  return Array.isArray(state.seenQuestionIds) ? state.seenQuestionIds : [];
}

export function markQuestionsSeen(ids, maxKeep = 450) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const state = loadState();
  const existing = Array.isArray(state.seenQuestionIds) ? state.seenQuestionIds : [];
  const next = [...existing.filter((id) => !ids.includes(id)), ...ids];
  state.seenQuestionIds = next.slice(-maxKeep);
  saveState(state);
}

export function getSeenSongIds() {
  const state = loadState();
  return Array.isArray(state.seenSongIds) ? state.seenSongIds : [];
}

export function markSongsSeen(ids, maxKeep = 450) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const state = loadState();
  const existing = Array.isArray(state.seenSongIds) ? state.seenSongIds : [];
  const next = [...existing.filter((id) => !ids.includes(id)), ...ids];
  state.seenSongIds = next.slice(-maxKeep);
  saveState(state);
}

export function recordSongGameResult(result) {
  const state = loadState();
  const {
    score,
    accuracy,
    era,
    correct,
    total,
    bestStreak,
    firstClueHits,
  } = result;

  state.stats.gamesPlayed += 1;
  state.stats.totalCorrect += correct;
  state.stats.totalAnswered += total;
  state.stats.bestScore = Math.max(state.stats.bestScore, score);
  state.stats.bestStreak = Math.max(state.stats.bestStreak, bestStreak);
  state.stats.categoryCorrect.music = (state.stats.categoryCorrect.music || 0) + correct;

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    gameId: 'tollywood-beat-drop',
    nickname: state.nickname,
    score,
    accuracy,
    difficulty: 'song',
    era,
    correct,
    total,
    bestStreak,
    firstClueHits,
    date: new Date().toISOString(),
  };

  state.highScores.push(entry);
  state.highScores.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
  state.highScores = state.highScores.slice(0, 40);

  const newlyUnlocked = [];
  const grant = (id) => {
    if (!state.badges.includes(id)) {
      state.badges.push(id);
      const badge = BADGE_CATALOG.find((b) => b.id === id);
      if (badge) newlyUnlocked.push(badge);
    }
  };

  grant('first_encore');
  if (accuracy >= 80) grant('golden_ear');
  if (firstClueHits >= 3) grant('first_clue_ace');
  if (score >= 20) grant('melody_maestro');
  if (state.stats.categoryCorrect.music >= 5) grant('sangeetha_samrat');

  saveState(state);
  return { state, newlyUnlocked, entry };
}

export function getSeenPosterIds() {
  const state = loadState();
  return Array.isArray(state.seenPosterIds) ? state.seenPosterIds : [];
}

export function markPostersSeen(ids, maxKeep = 450) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const state = loadState();
  const existing = Array.isArray(state.seenPosterIds) ? state.seenPosterIds : [];
  const next = [...existing.filter((id) => !ids.includes(id)), ...ids];
  state.seenPosterIds = next.slice(-maxKeep);
  saveState(state);
}

export function recordPosterGameResult(result) {
  const state = loadState();
  const {
    score,
    accuracy,
    era,
    correct,
    total,
    bestStreak,
    firstStageHits,
  } = result;

  state.stats.gamesPlayed += 1;
  state.stats.totalCorrect += correct;
  state.stats.totalAnswered += total;
  state.stats.bestScore = Math.max(state.stats.bestScore, score);
  state.stats.bestStreak = Math.max(state.stats.bestStreak, bestStreak);
  state.stats.categoryCorrect.movies = (state.stats.categoryCorrect.movies || 0) + correct;

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    gameId: 'frame-by-frame',
    nickname: state.nickname,
    score,
    accuracy,
    difficulty: 'poster',
    era,
    correct,
    total,
    bestStreak,
    firstStageHits,
    date: new Date().toISOString(),
  };

  state.highScores.push(entry);
  state.highScores.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
  state.highScores = state.highScores.slice(0, 40);

  const newlyUnlocked = [];
  const grant = (id) => {
    if (!state.badges.includes(id)) {
      state.badges.push(id);
      const badge = BADGE_CATALOG.find((b) => b.id === id);
      if (badge) newlyUnlocked.push(badge);
    }
  };

  grant('sharp_eye');
  if (firstStageHits >= 3) grant('first_frame_pro');
  if (score >= 16) grant('poster_legend');

  saveState(state);
  return { state, newlyUnlocked, entry };
}

export function getSeenTilePosterIds() {
  const state = loadState();
  return Array.isArray(state.seenTilePosterIds) ? state.seenTilePosterIds : [];
}

export function markTilePostersSeen(ids, maxKeep = 450) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const state = loadState();
  const existing = Array.isArray(state.seenTilePosterIds) ? state.seenTilePosterIds : [];
  const next = [...existing.filter((id) => !ids.includes(id)), ...ids];
  state.seenTilePosterIds = next.slice(-maxKeep);
  saveState(state);
}

export function recordTileGameResult(result) {
  const state = loadState();
  const {
    score,
    accuracy,
    era,
    correct,
    total,
    bestStreak,
    oneTileHits,
  } = result;

  state.stats.gamesPlayed += 1;
  state.stats.totalCorrect += correct;
  state.stats.totalAnswered += total;
  state.stats.bestScore = Math.max(state.stats.bestScore, score);
  state.stats.bestStreak = Math.max(state.stats.bestStreak, bestStreak);
  state.stats.categoryCorrect.movies = (state.stats.categoryCorrect.movies || 0) + correct;

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    gameId: 'poster-tiles',
    nickname: state.nickname,
    score,
    accuracy,
    difficulty: 'tiles',
    era,
    correct,
    total,
    bestStreak,
    oneTileHits,
    date: new Date().toISOString(),
  };

  state.highScores.push(entry);
  state.highScores.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
  state.highScores = state.highScores.slice(0, 40);

  const newlyUnlocked = [];
  const grant = (id) => {
    if (!state.badges.includes(id)) {
      state.badges.push(id);
      const badge = BADGE_CATALOG.find((b) => b.id === id);
      if (badge) newlyUnlocked.push(badge);
    }
  };

  grant('sharp_eye');
  if (score >= 20) grant('tile_sleuth');

  saveState(state);
  return { state, newlyUnlocked, entry };
}


