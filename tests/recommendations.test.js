import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTasteProfile,
  getMediaKey,
  getUserSignal,
  rankCandidates,
  scoreCandidate
} from '../utils/recommendations.js';

const media = (id, title, genres, extra = {}) => ({
  id,
  title,
  media_type: 'movie',
  genres: genres.map(([genreId, name]) => ({ id: genreId, name })),
  vote_count: 100,
  vote_average: 7,
  ...extra
});

test('ratings and statuses create proportional per-user signals', () => {
  assert.ok(getUserSignal({ rating: 90, status: 'watched' }).positive > getUserSignal({ rating: 60, status: 'watched' }).positive);
  assert.ok(getUserSignal({ rating: 20 }).negative > getUserSignal({ rating: 40 }).negative);
  assert.ok(getUserSignal({ status: 'dropped', rating: 90 }).negative > 1);
  assert.deepEqual(getUserSignal({ status: 'planning' }), { positive: 0, negative: 0, rating: null, status: 'planning' });
});

test('different users rank the same candidates differently from their scores', () => {
  const drama = media(1, 'A Drama', [[18, 'Drama']]);
  const comedy = media(2, 'A Comedy', [[35, 'Comedy']]);
  const candidates = [media(3, 'New Drama', [[18, 'Drama']]), media(4, 'New Comedy', [[35, 'Comedy']])];
  const userA = buildTasteProfile([
    { media: drama, entry: { rating: 100, status: 'watched' } },
    { media: comedy, entry: { rating: 20, status: 'watched' } }
  ]);
  const userB = buildTasteProfile([
    { media: drama, entry: { rating: 20, status: 'watched' } },
    { media: comedy, entry: { rating: 100, status: 'watched' } }
  ]);
  assert.equal(rankCandidates(candidates, userA).forYou[0].candidate.id, 3);
  assert.equal(rankCandidates(candidates, userB).forYou[0].candidate.id, 4);
});

test('dropped and low-rated features produce a non-absolute negative group', () => {
  const horror = media(10, 'Old Horror', [[27, 'Horror']]);
  const profile = buildTasteProfile([{ media: horror, entry: { rating: 30, status: 'dropped' } }]);
  const candidate = media(11, 'New Horror', [[27, 'Horror']]);
  const scored = scoreCandidate(candidate, profile);
  assert.ok(scored.negativeScore > scored.positiveScore);
  assert.match(scored.negativeExplanation, /Horror stories/);
  assert.equal(rankCandidates([candidate], profile).notForYou[0].candidate.id, 11);
});

test('existing titles are excluded and movie/TV IDs cannot collide', () => {
  const movie = media(50, 'Movie Fifty', [[12, 'Adventure']]);
  const tv = { ...media(50, 'Series Fifty', [[12, 'Adventure']]), media_type: 'tv', name: 'Series Fifty', title: undefined };
  const profile = buildTasteProfile([{ media: movie, entry: { rating: 90 } }]);
  assert.equal(getMediaKey(movie), 'movie:50');
  assert.equal(getMediaKey(tv), 'tv:50');
  const ranked = rankCandidates([movie, tv], profile, new Set(['movie:50']));
  assert.equal(ranked.forYou.length, 1);
  assert.equal(ranked.forYou[0].candidate.media_type, 'tv');
});

test('one candidate cannot appear in both recommendation groups', () => {
  const positive = media(80, 'Loved Sci-Fi', [[878, 'Science Fiction']]);
  const negative = media(81, 'Disliked Sci-Fi', [[878, 'Science Fiction']]);
  const profile = buildTasteProfile([
    { media: positive, entry: { rating: 100 } },
    { media: negative, entry: { rating: 10 } }
  ]);
  const result = rankCandidates([media(82, 'Mixed Sci-Fi', [[878, 'Science Fiction']])], profile);
  const positiveIds = new Set(result.forYou.map(item => getMediaKey(item.candidate)));
  assert.ok(result.notForYou.every(item => !positiveIds.has(getMediaKey(item.candidate))));
  assert.ok(result.forYou.length + result.notForYou.length <= 1, 'conflicting evidence can appear in at most one group');
});

test('explanations cite meaningful matching metadata and a source title', () => {
  const source = media(70, 'Space Favorite', [[878, 'Science Fiction']], {
    keywords: { keywords: [{ id: 100, name: 'space travel' }] },
    credits: { cast: [{ id: 9, name: 'Example Actor' }], crew: [] }
  });
  const candidate = media(71, 'Another Voyage', [[878, 'Science Fiction']], {
    keywords: { keywords: [{ id: 100, name: 'space travel' }] }
  });
  const result = scoreCandidate(candidate, buildTasteProfile([{ media: source, entry: { rating: 90, status: 'watched' } }]));
  assert.match(result.positiveExplanation, /space travel|Science Fiction/);
  assert.match(result.positiveExplanation, /Space Favorite/);
});
