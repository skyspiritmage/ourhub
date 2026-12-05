# Marquee Arcade — Cinema Game Hub

A Cinema Marquee–themed browser game hub built with modular Vanilla HTML, CSS, and ES JavaScript.

Live site: https://skyspiritmage.github.io/ourhub/

## Games

### 1. Tollywood Quiz (1990s – Present) *(Now Showing)*
- **780+ verified questions** spanning 1990s Classics, 2000s Mass Era, and 2010s–2020s Pan-India blockbusters (100+ hand-curated dialogue/trivia questions + 680 dynamically generated from a 121-movie verified catalog)
- **4 categories:** Movies & Stars, Iconic Dialogues, Music & Songs, Directors & Trivia
- **Timer Mode toggle:** Play relaxed (**No Timer**) or **Timed Challenge** (+speed bonus)
- **3 difficulty modes:** Casual, Fan, and Mass Mode
- **Smart fresh-question rotation:** Tracks played questions in `localStorage` so consecutive rounds prioritize unseen questions first
- **Gameplay features:** Combo streak multipliers, `50:50` & `Skip` lifelines, round lengths up to 20 questions, keyboard shortcuts (`1`–`4`, `Enter`), optional Web Audio FX
- **Local Hall of Fame & Badges:** High scores, custom player nickname, and 8 unlockable badges saved in `localStorage`

### Upcoming Games *(Hub Teasers)*
- Dialogue Scramble
- Guess the Song
- Poster Blur
- Box Office Clash

## Adding More Questions

The quiz uses a 2-layer static + dynamic architecture so you can grow the question bank effortlessly:

1. **Add movies to [js/data/tollywood-movies.js](js/data/tollywood-movies.js)** *(fastest — 1 movie = up to 6 questions)*:
   Add an entry with `title`, `year`, `era`, `director`, `composer`, `lead`, `coStar`, `song`, `genre`, `difficulty`, and `fact`. [js/data/question-generator.js](js/data/question-generator.js) automatically builds unambiguous director, composer, cast, release-year, and song questions with same-era distractors.
2. **Add custom dialogues or trivia to [js/data/tollywood-curated-extra.js](js/data/tollywood-curated-extra.js)**:
   Best for punch dialogues (using the optional `quote` field), character names, awards, and fan lore.
3. **Validate before pushing:**
   ```bash
   node scripts/validate-questions.mjs
   ```

## Running Locally

Serve the folder with any static HTTP server (needed for ES modules):

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.
