// Shared Poster Image Resolver (Wikipedia REST API + MediaWiki Action API)
// CORS-friendly in browsers; supports direct posterUrl overrides and caches results.

const posterCache = new Map(); // cacheKey -> { url, source, pageTitle, reason }

function upgradePosterHttps(url) {
  if (!url) return null;
  return String(url).replace(/^http:\/\//i, 'https://');
}

async function fetchJsonWithTimeout(url, timeoutMs = 5000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
    if (timer) clearTimeout(timer);
    if (!res.ok) return { data: null, error: `HTTP ${res.status}` };
    return { data: await res.json(), error: null };
  } catch (err) {
    if (timer) clearTimeout(timer);
    return { data: null, error: `blocked (${err && err.name ? err.name : 'network'})` };
  }
}

// Step 1: Wikipedia REST Page Summary API (fast, CORS-enabled, header-free GET)
async function queryWikiSummary(wikiTitle) {
  const encoded = encodeURIComponent(wikiTitle.replace(/ /g, '_'));
  const { data, error } = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`
  );
  if (error || !data) return { url: null, pageTitle: '', error: error ? `Wiki REST ${error}` : 'No data' };
  const url =
    (data.thumbnail && data.thumbnail.source) ||
    (data.originalimage && data.originalimage.source) ||
    null;
  return {
    url: upgradePosterHttps(url),
    pageTitle: data.title || wikiTitle,
    error: url ? null : 'No poster image on page',
  };
}

// Step 2: MediaWiki Action API with redirects=1 & origin=* (handles renamed pages + sized thumb)
async function queryWikiPageImage(title) {
  const params = new URLSearchParams({
    action: 'query',
    titles: title,
    redirects: '1',
    prop: 'pageimages',
    piprop: 'thumbnail|original',
    pithumbsize: '640',
    pilicense: 'any',
    format: 'json',
    origin: '*',
  });
  const { data, error } = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?${params.toString()}`
  );
  if (error || !data || !data.query || !data.query.pages) {
    return { url: null, pageTitle: '', error: error ? `Wiki API ${error}` : 'No pages' };
  }
  const pages = Object.values(data.query.pages);
  const page = pages.find((p) => p && !p.missing && (p.thumbnail || p.original));
  if (!page) return { url: null, pageTitle: '', error: 'No poster found' };
  const url = (page.thumbnail && page.thumbnail.source) || (page.original && page.original.source) || null;
  return {
    url: upgradePosterHttps(url),
    pageTitle: page.title || title,
    error: null,
  };
}

// Step 3: Wikipedia search fallback ("<movie> <year> Telugu film")
async function queryWikiSearchPoster(movie, year) {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: `${movie} ${year || ''} Telugu film`.trim(),
    gsrlimit: '3',
    prop: 'pageimages',
    piprop: 'thumbnail',
    pithumbsize: '640',
    pilicense: 'any',
    format: 'json',
    origin: '*',
  });
  const { data, error } = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?${params.toString()}`
  );
  if (error || !data || !data.query || !data.query.pages) {
    return { url: null, pageTitle: '', error: error ? `Wiki Search ${error}` : 'No match' };
  }
  const pages = Object.values(data.query.pages).sort((a, b) => (a.index || 99) - (b.index || 99));
  const withImg = pages.find((p) => p && p.thumbnail && p.thumbnail.source);
  if (!withImg) return { url: null, pageTitle: '', error: 'No search poster' };
  return {
    url: upgradePosterHttps(withImg.thumbnail.source),
    pageTitle: withImg.title || movie,
    error: null,
  };
}

export function clearPosterCache(posterId) {
  if (posterId) posterCache.delete(posterId);
  else posterCache.clear();
}

export function verifyImageLoads(url, timeoutMs = 7000) {
  return new Promise((resolve) => {
    if (!url || typeof Image === 'undefined') {
      resolve(Boolean(url));
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;
  });
}

export async function resolvePosterUrl(entry, { bypassCache = false } = {}) {
  if (entry.posterUrl && entry.posterUrl.trim()) {
    return {
      url: upgradePosterHttps(entry.posterUrl.trim()),
      source: 'Custom URL',
      pageTitle: entry.movie,
      reason: null,
      networkBlocked: false,
    };
  }

  const cacheKey = entry.id || `${entry.movie}_${entry.year || ''}`;
  if (!bypassCache && posterCache.has(cacheKey)) {
    return posterCache.get(cacheKey);
  }

  const errors = [];
  const slug = entry.wikiTitle || `${entry.movie}_(${entry.year}_film)`;

  // Step 1: Direct Wikipedia REST summary
  const s1 = await queryWikiSummary(slug);
  if (s1.url) {
    const resolved = {
      url: s1.url,
      source: 'Wikipedia REST',
      pageTitle: s1.pageTitle,
      reason: null,
      networkBlocked: false,
    };
    posterCache.set(cacheKey, resolved);
    return resolved;
  }
  if (s1.error) errors.push(s1.error);

  // Only treat as sandbox/offline network block on TypeError (not AbortError timeout or HTTP 404/429)
  const networkBlocked = Boolean(s1.error && s1.error.includes('blocked (TypeError)'));

  // Step 2: MediaWiki pageimages API (follows redirects cleanly)
  if (!networkBlocked) {
    const s2 = await queryWikiPageImage(slug.replace(/_/g, ' '));
    if (s2.url) {
      const resolved = {
        url: s2.url,
        source: 'Wikipedia API',
        pageTitle: s2.pageTitle,
        reason: null,
        networkBlocked: false,
      };
      posterCache.set(cacheKey, resolved);
      return resolved;
    }
    if (s2.error) errors.push(s2.error);

    // Step 3: Search fallback
    const s3 = await queryWikiSearchPoster(entry.movie, entry.year);
    if (s3.url) {
      const resolved = {
        url: s3.url,
        source: 'Wikipedia Search',
        pageTitle: s3.pageTitle,
        reason: null,
        networkBlocked: false,
      };
      posterCache.set(cacheKey, resolved);
      return resolved;
    }
    if (s3.error) errors.push(s3.error);
  }

  return {
    url: null,
    source: null,
    pageTitle: '',
    reason: errors.join(' · ') || 'Poster not found',
    networkBlocked,
  };
}
