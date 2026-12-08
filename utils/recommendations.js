/** Explainable, content-based recommendations. These functions are pure. */

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'he',
  'her', 'his', 'in', 'is', 'it', 'its', 'of', 'on', 'or', 'she', 'that', 'the',
  'their', 'they', 'this', 'to', 'was', 'were', 'who', 'with', 'you'
]);

const FEATURE_WEIGHTS = { genre: 1.6, keyword: 2.2, term: 0.35, cast: 0.7, director: 1.5 };

function mediaType(item = {}) {
  return item.media_type === 'tv' || item.type === 'series' || String(item.dbId || '').startsWith('tmdb_tv_') ? 'tv' : 'movie';
}

function tmdbId(item = {}, fallbackId = '') {
  const raw = item.tmdb_id || item.tmdbId || item.id || item.dbId || fallbackId;
  const match = String(raw || '').match(/(\d+)$/);
  return match ? match[1] : String(raw || '');
}

export function getMediaKey(item = {}, fallbackId = '') {
  return `${mediaType(item)}:${tmdbId(item, fallbackId)}`;
}

function words(value = '') {
  return String(value).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/)
    .filter(word => word.length > 2 && !STOP_WORDS.has(word));
}

function addFeature(map, type, value, label = value) {
  if (value === undefined || value === null || value === '') return;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return;
  const key = `${type}:${normalized}`;
  if (!map.has(key)) map.set(key, { key, type, value: normalized, label: String(label).trim() });
}

export function extractFeatures(item = {}) {
  const features = new Map();
  (Array.isArray(item.genres) ? item.genres : []).forEach(genre => addFeature(features, 'genre', genre.id || genre.name || genre, genre.name || genre));
  const keywordSource = item.keywords?.keywords || item.keywords?.results || item.keywords || [];
  (Array.isArray(keywordSource) ? keywordSource : []).forEach(keyword => addFeature(features, 'keyword', keyword.id || keyword.name || keyword, keyword.name || keyword));
  const credits = item.credits || {};
  const cast = Array.isArray(credits.cast) ? credits.cast : (Array.isArray(item.cast) ? item.cast : []);
  cast.slice(0, 6).forEach(person => addFeature(features, 'cast', person.id || person.name || person, person.name || person));
  const crew = Array.isArray(credits.crew) ? credits.crew : [];
  const creators = Array.isArray(item.created_by) ? item.created_by : [];
  [...crew.filter(person => person.job === 'Director'), ...creators].slice(0, 4).forEach(person => {
    addFeature(features, 'director', person.id || person.name || person, person.name || person);
  });
  const counts = new Map();
  words(`${item.title || item.name || ''} ${item.overview || ''}`).forEach(term => counts.set(term, (counts.get(term) || 0) + 1));
  [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).forEach(([term]) => addFeature(features, 'term', term, term));
  return features;
}

/** Ratings are normalized to 100 in storage. Each user's value changes the weight. */
export function getUserSignal(entry = {}) {
  const status = String(entry.status || '').toLowerCase();
  const stored = Number(entry.rating);
  const rating = Number.isFinite(stored) && stored > 0 ? Math.max(1, Math.min(100, stored <= 10 ? stored * 10 : stored)) : null;
  let positive = 0;
  let negative = 0;
  if (rating !== null) {
    if (rating <= 40) negative += 0.45 + ((40 - rating) / 40) * 0.8;
    else positive += 0.2 + ((rating - 40) / 60) * 1.05;
  }
  if (status === 'watched' || status === 'completed') positive += rating === null ? 0.45 : 0.15;
  if (status === 'watching') positive += 0.15;
  if (status === 'dropped') negative += 1.15;
  return { positive, negative, rating, status };
}

function addProfileWeight(profile, feature, amount, source) {
  if (!amount) return;
  const current = profile.get(feature.key) || { ...feature, weight: 0, sources: [] };
  current.weight += amount * (FEATURE_WEIGHTS[feature.type] || 1);
  if (source && !current.sources.some(item => item.key === source.key)) current.sources.push(source);
  profile.set(feature.key, current);
}

export function buildTasteProfile(items = []) {
  const positive = new Map();
  const negative = new Map();
  items.forEach(({ media = {}, entry = {} }) => {
    const signal = getUserSignal(entry);
    const source = { key: getMediaKey(media), title: media.title || media.name || 'a title on your list' };
    extractFeatures(media).forEach(feature => {
      addProfileWeight(positive, feature, signal.positive, source);
      addProfileWeight(negative, feature, signal.negative, source);
    });
  });
  return { positive, negative };
}

function overlaps(profile, features) {
  return [...features.keys()].map(key => profile.get(key)).filter(Boolean).sort((a, b) => b.weight - a.weight);
}

function featurePhrase(feature) {
  if (feature.type === 'genre') return `${feature.label} stories`;
  if (feature.type === 'keyword') return `the ${feature.label} theme`;
  if (feature.type === 'director') return `work by ${feature.label}`;
  return feature.label;
}

function explanation(matches, prefix) {
  const meaningful = matches.filter(match => match.type !== 'term').slice(0, 2);
  const selected = meaningful.length ? meaningful : matches.slice(0, 2);
  if (!selected.length) return '';
  const source = selected[0].sources[0]?.title;
  return `${prefix} ${selected.map(featurePhrase).join(' and ')}${source ? `, based on ${source}` : ''}.`;
}

export function scoreCandidate(candidate, profile) {
  const features = extractFeatures(candidate);
  const positiveMatches = overlaps(profile.positive, features);
  const negativeMatches = overlaps(profile.negative, features);
  const positiveScore = positiveMatches.reduce((sum, feature) => sum + feature.weight, 0);
  const negativeScore = negativeMatches.reduce((sum, feature) => sum + feature.weight, 0);
  const quality = Number(candidate.vote_count) >= 25 ? Math.min(0.35, (Number(candidate.vote_average) || 0) / 30) : 0;
  return {
    candidate, positiveScore, negativeScore,
    score: positiveScore - (negativeScore * 0.9) + quality,
    positiveExplanation: explanation(positiveMatches, 'Matches your interest in'),
    negativeExplanation: explanation(negativeMatches, 'Similar to things you disliked, including')
  };
}

export function rankCandidates(candidates, profile, existingKeys = new Set(), limit = 8) {
  const unique = new Map();
  candidates.forEach(candidate => {
    const key = getMediaKey(candidate);
    if (key && !existingKeys.has(key) && !unique.has(key)) unique.set(key, candidate);
  });
  const scored = [...unique.values()].map(candidate => scoreCandidate(candidate, profile));
  const forYou = [];
  const notForYou = [];
  scored.forEach(item => {
    const positiveLead = item.positiveScore - item.negativeScore;
    if (item.positiveScore > 0.3 && positiveLead >= 0.3 && item.positiveScore >= item.negativeScore * 1.2) {
      forYou.push(item);
    } else if (item.negativeScore > 0.8 && -positiveLead >= 0.3 && item.negativeScore >= item.positiveScore * 1.2) {
      notForYou.push(item);
    }
  });
  return {
    forYou: forYou.sort((a, b) => b.score - a.score).slice(0, limit),
    notForYou: notForYou.sort((a, b) => (b.negativeScore - b.positiveScore) - (a.negativeScore - a.positiveScore)).slice(0, limit)
  };
}

// Kept for compatibility with any older callers.
export function getGenreScores(watchedMovies) {
  const scores = new Map();
  watchedMovies.forEach(movie => (movie.genres || []).forEach(genre => {
    const key = genre.id || genre;
    scores.set(key, (scores.get(key) || 0) + 1);
  }));
  return scores;
}

export function scoreMovie(movie, genreScores, watchedIds) {
  if (watchedIds.has(movie.dbId || movie.id)) return 0;
  return (movie.genres || []).reduce((sum, genre) => sum + (genreScores.get(genre.id || genre) || 0), 0);
}
