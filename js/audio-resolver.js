// Shared Multi-Provider Audio Preview Resolver (Apple iTunes + Deezer)
// Used by both Guess the Song and the Internal Developer Studio (dev-tool.html).

const previewCache = new Map(); // cacheKey -> { url, provider, trackName, collectionName, reason }
let jsonpCounter = 0;

function normalizeForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function upgradeHttps(url) {
  if (!url) return null;
  return String(url).replace(/^http:\/\//i, 'https://');
}

export async function queryItunesFetch(term, country = 'IN') {
  try {
    const params = new URLSearchParams({
      term,
      media: 'music',
      entity: 'song',
      limit: '8',
    });
    if (country) params.set('country', country);

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (timer) clearTimeout(timer);
    if (!res.ok) return { results: [], error: `iTunes HTTP ${res.status}` };
    const data = await res.json();
    return {
      results: Array.isArray(data && data.results) ? data.results : [],
      error: null,
    };
  } catch (err) {
    return {
      results: [],
      error: `iTunes fetch blocked (${err && err.name ? err.name : 'network'})`,
    };
  }
}

function queryJsonp(urlBuilder, extractResults, label) {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve({ results: [], error: `${label}: no DOM` });
      return;
    }

    jsonpCounter += 1;
    const cbName = `__marqueeAudioCb_${Date.now()}_${jsonpCounter}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
      try {
        delete window[cbName];
      } catch {
        window[cbName] = undefined;
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ results: [], error: `${label} timeout` });
    }, 4500);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ results: extractResults(data), error: null });
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ results: [], error: `${label} script blocked` });
    };

    script.src = urlBuilder(cbName);
    document.head.appendChild(script);
  });
}

export function queryItunesJsonp(term, country = 'IN') {
  return queryJsonp(
    (cbName) => {
      const params = new URLSearchParams({
        term,
        media: 'music',
        entity: 'song',
        limit: '8',
        callback: cbName,
      });
      if (country) params.set('country', country);
      return `https://itunes.apple.com/search?${params.toString()}`;
    },
    (data) => (Array.isArray(data && data.results) ? data.results : []),
    'iTunes JSONP'
  );
}

export function queryDeezerJsonp(term) {
  return queryJsonp(
    (cbName) => {
      const params = new URLSearchParams({
        q: term,
        limit: '8',
        output: 'jsonp',
        callback: cbName,
      });
      return `https://api.deezer.com/search/track?${params.toString()}`;
    },
    (data) =>
      Array.isArray(data && data.data)
        ? data.data.map((d) => ({
            trackName: d.title,
            collectionName: d.album && d.album.title,
            artistName: d.artist && d.artist.name,
            previewUrl: d.preview,
          }))
        : [],
    'Deezer JSONP'
  );
}

function pickBestMatch(results, song) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const withAudio = results.filter((r) => r && r.previewUrl);
  if (withAudio.length === 0) return null;

  const songToken = normalizeForMatch(song.songTitle).slice(0, 6);
  const movieToken = normalizeForMatch(song.movie).slice(0, 6);

  const pick =
    withAudio.find((r) => {
      const t = normalizeForMatch(r.trackName);
      const c = normalizeForMatch(r.collectionName);
      return songToken && movieToken && t.includes(songToken) && c.includes(movieToken);
    }) ||
    withAudio.find((r) => songToken && normalizeForMatch(r.trackName).includes(songToken)) ||
    withAudio.find((r) => movieToken && normalizeForMatch(r.collectionName).includes(movieToken)) ||
    withAudio[0];

  return {
    url: upgradeHttps(pick.previewUrl),
    trackName: pick.trackName || '',
    collectionName: pick.collectionName || '',
    artistName: pick.artistName || '',
  };
}

export function clearPreviewCache(songId) {
  if (songId) previewCache.delete(songId);
  else previewCache.clear();
}

export async function resolvePreviewUrl(song, { bypassCache = false } = {}) {
  const cacheKey = song.id || `${song.songTitle}__${song.movie}`;
  if (!bypassCache && previewCache.has(cacheKey)) {
    return previewCache.get(cacheKey);
  }

  const errors = [];
  const primaryTerm = song.itunesQuery || `${song.songTitle} ${song.movie}`;

  // Step 1: iTunes fetch
  const fetchRes = await queryItunesFetch(primaryTerm, 'IN');
  let match = pickBestMatch(fetchRes.results, song);
  let provider = match ? 'iTunes (IN)' : null;
  if (fetchRes.error) errors.push(fetchRes.error);

  if (!match && !fetchRes.error) {
    const broadFetch = await queryItunesFetch(song.songTitle, 'IN');
    match = pickBestMatch(broadFetch.results, song);
    if (match) provider = 'iTunes (IN broad)';
    if (!match) {
      const usFetch = await queryItunesFetch(`${song.songTitle} ${song.movie}`, 'US');
      match = pickBestMatch(usFetch.results, song);
      if (match) provider = 'iTunes (US)';
    }
  }

  // Step 2: iTunes JSONP fallback
  if (!match && fetchRes.error) {
    const jsonpRes = await queryItunesJsonp(primaryTerm, 'IN');
    match = pickBestMatch(jsonpRes.results, song);
    if (match) provider = 'iTunes JSONP (IN)';
    if (jsonpRes.error) errors.push(jsonpRes.error);

    if (!match && !jsonpRes.error) {
      const broadJsonp = await queryItunesJsonp(song.songTitle, 'IN');
      match = pickBestMatch(broadJsonp.results, song);
      if (match) provider = 'iTunes JSONP (IN broad)';
      if (!match) {
        const usJsonp = await queryItunesJsonp(`${song.songTitle} ${song.movie}`, 'US');
        match = pickBestMatch(usJsonp.results, song);
        if (match) provider = 'iTunes JSONP (US)';
      }
    }
  }

  // Step 3: Deezer JSONP fallback
  if (!match) {
    const deezerRes = await queryDeezerJsonp(`${song.songTitle} ${song.movie}`);
    match = pickBestMatch(deezerRes.results, song);
    if (match) provider = 'Deezer';
    if (deezerRes.error) errors.push(deezerRes.error);
    if (!match && !deezerRes.error) {
      const broadDeezer = await queryDeezerJsonp(song.songTitle);
      match = pickBestMatch(broadDeezer.results, song);
      if (match) provider = 'Deezer (broad)';
    }
  }

  if (match && match.url) {
    const resolved = {
      url: match.url,
      provider,
      trackName: match.trackName,
      collectionName: match.collectionName,
      artistName: match.artistName,
      reason: null,
      networkBlocked: false,
    };
    previewCache.set(cacheKey, resolved);
    return resolved;
  }

  const reason = errors.length > 0 ? errors.join(' · ') : 'No preview clip found in catalog';
  const allBlocked =
    errors.length >= 2 &&
    errors.every((e) => e.includes('blocked') && !e.includes('AbortError'));
  return {
    url: null,
    provider: null,
    trackName: '',
    collectionName: '',
    artistName: '',
    reason,
    networkBlocked: allBlocked,
  };
}
