// Deterministic Question Generator from Structured Movie Catalog
// Converts verified movie metadata into unambiguous multiple-choice questions
// with smart same-era distractors so every question feels curated and fair.

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle(items, seedStr) {
  const arr = [...items];
  let state = hashString(seedStr) || 1;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function uniqueValues(list) {
  return [...new Set(list.filter(Boolean))];
}

function pickDistractors({ eraPool, allPool, exclude, count, seed }) {
  const blocked = new Set(exclude.filter(Boolean).map((v) => String(v).toLowerCase()));
  const primary = seededShuffle(
    eraPool.filter((v) => !blocked.has(String(v).toLowerCase())),
    `${seed}:era`
  );
  const picked = [];
  const pickedLower = new Set();

  for (const item of primary) {
    const key = String(item).toLowerCase();
    if (!pickedLower.has(key)) {
      picked.push(item);
      pickedLower.add(key);
      if (picked.length === count) return picked;
    }
  }

  const fallback = seededShuffle(
    allPool.filter((v) => !blocked.has(String(v).toLowerCase())),
    `${seed}:all`
  );
  for (const item of fallback) {
    const key = String(item).toLowerCase();
    if (!pickedLower.has(key)) {
      picked.push(item);
      pickedLower.add(key);
      if (picked.length === count) return picked;
    }
  }

  return picked;
}

function buildYearDistractors(year, era, seed) {
  const minYear = era === '90s' ? 1990 : era === '2000s' ? 2000 : 2010;
  const maxYear = era === '90s' ? 1999 : era === '2000s' ? 2009 : 2024;
  const candidates = [];
  for (const delta of [-3, -2, -1, 1, 2, 3, -4, 4]) {
    const y = year + delta;
    if (y >= minYear && y <= maxYear && y !== year) {
      candidates.push(String(y));
    }
  }
  return seededShuffle(candidates, `${seed}:year`).slice(0, 3);
}

function bumpDifficulty(diff) {
  if (diff === 'casual') return 'fan';
  return 'mass';
}

export function generateQuestionsFromMovies(movies) {
  const byEra = {
    '90s': { directors: [], composers: [], leads: [], coStars: [], titles: [] },
    '2000s': { directors: [], composers: [], leads: [], coStars: [], titles: [] },
    '2010s+': { directors: [], composers: [], leads: [], coStars: [], titles: [] },
  };

  for (const m of movies) {
    const bucket = byEra[m.era];
    if (!bucket) continue;
    if (m.director) bucket.directors.push(m.director);
    if (m.composer) bucket.composers.push(m.composer);
    if (m.lead) bucket.leads.push(m.lead);
    if (m.coStar) bucket.coStars.push(m.coStar);
    if (m.title) bucket.titles.push(m.title);
  }

  for (const era of Object.keys(byEra)) {
    byEra[era].directors = uniqueValues(byEra[era].directors);
    byEra[era].composers = uniqueValues(byEra[era].composers);
    byEra[era].leads = uniqueValues(byEra[era].leads);
    byEra[era].coStars = uniqueValues(byEra[era].coStars);
    byEra[era].titles = uniqueValues(byEra[era].titles);
  }

  const allPools = {
    directors: uniqueValues(movies.map((m) => m.director)),
    composers: uniqueValues(movies.map((m) => m.composer)),
    leads: uniqueValues(movies.map((m) => m.lead)),
    coStars: uniqueValues(movies.map((m) => m.coStar)),
    titles: uniqueValues(movies.map((m) => m.title)),
  };

  const generated = [];

  for (const m of movies) {
    const skip = new Set(m.skipTemplates || []);
    const eraPool = byEra[m.era];
    const castBlock = [m.lead, m.coStar, ...(m.otherCast || [])].filter(Boolean);

    // 1. Director question (trivia)
    if (m.director && !skip.has('director')) {
      const distractors = pickDistractors({
        eraPool: eraPool.directors,
        allPool: allPools.directors,
        exclude: [m.director],
        count: 3,
        seed: `${m.id}:director`,
      });
      if (distractors.length === 3) {
        generated.push({
          id: `gen_${m.id}_dir`,
          era: m.era,
          category: 'trivia',
          difficulty: m.difficulty,
          prompt: `Who directed the ${m.year} Telugu ${m.genre} ${m.title}?`,
          options: [m.director, ...distractors],
          answer: 0,
          fact: m.fact,
        });
      }
    }

    // 2. Music composer question (music)
    if (m.composer && !skip.has('composer')) {
      const distractors = pickDistractors({
        eraPool: eraPool.composers,
        allPool: allPools.composers,
        exclude: [m.composer],
        count: 3,
        seed: `${m.id}:composer`,
      });
      if (distractors.length === 3) {
        generated.push({
          id: `gen_${m.id}_mus`,
          era: m.era,
          category: 'music',
          difficulty: m.difficulty,
          prompt: `Who composed the soundtrack for ${m.title} (${m.year})?`,
          options: [m.composer, ...distractors],
          answer: 0,
          fact: m.fact,
        });
      }
    }

    // 3. Lead actor question (movies)
    if (m.lead && !skip.has('lead')) {
      const distractors = pickDistractors({
        eraPool: eraPool.leads,
        allPool: allPools.leads,
        exclude: castBlock,
        count: 3,
        seed: `${m.id}:lead`,
      });
      if (distractors.length === 3) {
        generated.push({
          id: `gen_${m.id}_lead`,
          era: m.era,
          category: 'movies',
          difficulty: m.difficulty,
          prompt: `Who played the lead role in ${m.director}’s ${m.year} Telugu film ${m.title}?`,
          options: [m.lead, ...distractors],
          answer: 0,
          fact: m.fact,
        });
      }
    }

    // 4. Co-star question (movies)
    if (m.coStar && !skip.has('coStar')) {
      const distractors = pickDistractors({
        eraPool: eraPool.coStars,
        allPool: allPools.coStars,
        exclude: castBlock,
        count: 3,
        seed: `${m.id}:costar`,
      });
      if (distractors.length === 3) {
        generated.push({
          id: `gen_${m.id}_costar`,
          era: m.era,
          category: 'movies',
          difficulty: bumpDifficulty(m.difficulty),
          prompt: `Who starred alongside ${m.lead} in the ${m.year} Telugu film ${m.title}?`,
          options: [m.coStar, ...distractors],
          answer: 0,
          fact: m.fact,
        });
      }
    }

    // 5. Release year question (trivia)
    if (m.year && !skip.has('year')) {
      const distractors = buildYearDistractors(m.year, m.era, m.id);
      if (distractors.length === 3) {
        generated.push({
          id: `gen_${m.id}_yr`,
          era: m.era,
          category: 'trivia',
          difficulty: bumpDifficulty(m.difficulty),
          prompt: `In which year did ${m.title}, starring ${m.lead} and directed by ${m.director}, hit theaters?`,
          options: [String(m.year), ...distractors],
          answer: 0,
          fact: m.fact,
        });
      }
    }

    // 6. Iconic song → film question (music)
    if (m.song && !skip.has('song')) {
      const distractors = pickDistractors({
        eraPool: eraPool.titles,
        allPool: allPools.titles,
        exclude: [m.title],
        count: 3,
        seed: `${m.id}:song`,
      });
      if (distractors.length === 3) {
        generated.push({
          id: `gen_${m.id}_song`,
          era: m.era,
          category: 'music',
          difficulty: m.difficulty === 'mass' ? 'mass' : 'fan',
          prompt: `Which Telugu film features the popular song "${m.song}"?`,
          options: [m.title, ...distractors],
          answer: 0,
          fact: m.fact,
        });
      }
    }
  }

  return generated;
}
