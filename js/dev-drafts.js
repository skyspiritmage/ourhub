// Local developer draft store for the Internal Data Studio (dev-tool.html)
// Allows staging manual questions, songs, and movie titles locally and playtesting
// them live in this browser before exporting / committing to GitHub.

export const DEV_DRAFTS_KEY = 'marquee_arcade_dev_drafts_v1';

function emptyDrafts() {
  return {
    includeInLiveGames: true,
    questions: [],
    songs: [],
    movies: [],
    posters: [],
  };
}

export function loadDevDrafts() {
  if (typeof localStorage === 'undefined') return emptyDrafts();
  try {
    const raw = localStorage.getItem(DEV_DRAFTS_KEY);
    if (!raw) return emptyDrafts();
    const parsed = JSON.parse(raw);
    return {
      includeInLiveGames: parsed.includeInLiveGames !== false,
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      songs: Array.isArray(parsed.songs) ? parsed.songs : [],
      movies: Array.isArray(parsed.movies) ? parsed.movies : [],
      posters: Array.isArray(parsed.posters) ? parsed.posters : [],
    };
  } catch {
    return emptyDrafts();
  }
}

export function saveDevDrafts(drafts) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(DEV_DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors
  }
}

export function getActiveDraftQuestions() {
  const d = loadDevDrafts();
  return d.includeInLiveGames ? d.questions : [];
}

export function getActiveDraftSongs() {
  const d = loadDevDrafts();
  return d.includeInLiveGames ? d.songs : [];
}

export function getActiveDraftMovies() {
  const d = loadDevDrafts();
  return d.includeInLiveGames ? d.movies : [];
}

export function getActiveDraftPosters() {
  const d = loadDevDrafts();
  return d.includeInLiveGames ? d.posters : [];
}
