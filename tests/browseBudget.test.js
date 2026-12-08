import test from 'node:test';
import assert from 'node:assert/strict';
import { filterMoviesByBudget } from '../ui/pages/browsePage.js';

const movies = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
const budgets = new Map([
  [1, 0],
  [2, 100],
  [3, 200],
  [4, 300]
]);
const getBudget = async id => budgets.get(id);

test('unreported-only mode keeps only movies with no reported budget', async () => {
  const result = await filterMoviesByBudget(
    movies,
    { mode: 'unreported-only', min: 0, max: 700000000 },
    getBudget
  );

  assert.deepEqual(result.map(movie => movie.id), [1]);
});

test('range mode keeps only budgets inside the selected inclusive bounds', async () => {
  const result = await filterMoviesByBudget(
    movies,
    { mode: 'range', min: 100, max: 200 },
    getBudget
  );

  assert.deepEqual(result.map(movie => movie.id), [2, 3]);
});

test('exclude-unreported mode omits zero budgets while respecting the range', async () => {
  const result = await filterMoviesByBudget(
    movies,
    { mode: 'exclude-unreported', min: 0, max: 200 },
    getBudget
  );

  assert.deepEqual(result.map(movie => movie.id), [2, 3]);
});
