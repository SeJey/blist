import { fetchTMDb } from '../../api/tmdb.js';
import { normalizeMediaItem } from '../../utils/mediaData.js';
import { renderMediaLoading, renderMediaMessage, renderMovieGrid } from '../ui.js';

const genreCache = new Map();
let activeMediaType = 'movie';
let latestRequest = 0;
let controlsReady = false;
let activeDiscoverResults = null;

function updateMediaTabs(elements) {
  const activeTab = activeMediaType === 'movie' ? elements.discoverFilmsTab : elements.discoverSeriesTab;
  const inactiveTab = activeMediaType === 'movie' ? elements.discoverSeriesTab : elements.discoverFilmsTab;
  activeTab?.classList.add('bg-sky-600');
  activeTab?.classList.remove('bg-gray-800');
  inactiveTab?.classList.add('bg-gray-800');
  inactiveTab?.classList.remove('bg-sky-600');
  elements.discoverFilmsTab?.setAttribute('aria-pressed', String(activeMediaType === 'movie'));
  elements.discoverSeriesTab?.setAttribute('aria-pressed', String(activeMediaType === 'tv'));
}

async function populateGenres(select, mediaType) {
  if (!select) return;
  if (!genreCache.has(mediaType)) {
    const data = await fetchTMDb(`/genre/${mediaType}/list`);
    genreCache.set(mediaType, data.genres || []);
  }

  const selectedGenre = select.value;
  select.replaceChildren(new Option('All genres', ''));
  for (const genre of genreCache.get(mediaType)) {
    select.add(new Option(genre.name, String(genre.id)));
  }
  select.value = selectedGenre;
}

function getDiscoverFilters(elements) {
  const year = Number(elements.discoverYear?.value);
  const language = elements.discoverLanguage?.value.trim().toLowerCase() || '';
  return {
    genre: elements.discoverGenre?.value || '',
    rating: Number(elements.discoverRating?.value || 0),
    year: Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null,
    runtime: elements.discoverRuntime?.value || '',
    language: /^[a-z]{2}$/.test(language) ? language : ''
  };
}

function buildDiscoverRequest(sort, filters, mediaType, page) {
  const runtime = filters.runtime;
  const hasFacetFilters = Boolean(filters.genre || filters.rating || filters.year || filters.language || runtime);
  const trendingPeriod = sort === 'popular-month' ? 'month' : 'week';

  if ((sort === 'popular-week' || sort === 'popular-month') && !hasFacetFilters) {
    return {
      endpoint: `/trending/${mediaType}/${trendingPeriod}`,
      params: new URLSearchParams({ page: String(page) }).toString()
    };
  }

  const params = new URLSearchParams();
  const dateField = mediaType === 'movie' ? 'primary_release_date' : 'first_air_date';
  let sortBy = 'popularity.desc';

  if (sort === 'newest') sortBy = `${dateField}.desc`;
  if (sort === 'highest-rated') {
    sortBy = 'vote_average.desc';
    params.set('vote_count.gte', '100');
  }
  if (sort === 'upcoming') {
    sortBy = `${dateField}.asc`;
    params.set(`${dateField}.gte`, new Date().toISOString().slice(0, 10));
  }

  params.set('sort_by', sortBy);
  if (filters.genre) params.set('with_genres', filters.genre);
  if (filters.rating > 0) params.set('vote_average.gte', String(filters.rating));
  if (filters.year) {
    params.set(mediaType === 'movie' ? 'primary_release_year' : 'first_air_date_year', String(filters.year));
  }
  if (filters.language) params.set('with_original_language', filters.language);
  if (runtime === 'short') params.set('with_runtime.lte', '89');
  if (runtime === 'medium') {
    params.set('with_runtime.gte', '90');
    params.set('with_runtime.lte', '150');
  }
  if (runtime === 'long') params.set('with_runtime.gte', '151');
  params.set('page', String(page));

  return { endpoint: `/discover/${mediaType}`, params: params.toString() };
}

function isListed(media, userMovieList, mediaType) {
  if (!userMovieList || typeof userMovieList.has !== 'function') return false;
  const prefix = mediaType === 'movie' ? 'tmdb_' : 'tmdb_tv_';
  return userMovieList.has(`${prefix}${media.id}`);
}

function matchesDiscoverFilters(media, filters, mediaType) {
  if (filters.genre && !media.genre_ids?.includes(Number(filters.genre))) return false;
  if (filters.rating > 0 && Number(media.vote_average) < filters.rating) return false;
  if (filters.year) {
    const releaseDate = mediaType === 'movie' ? media.release_date : media.first_air_date;
    if (!releaseDate?.startsWith(String(filters.year))) return false;
  }
  if (filters.language && media.original_language !== filters.language) return false;
  return true;
}

function createResultsShell(container, mediaType) {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  const results = document.createElement('div');
  const status = document.createElement('p');
  const retryButton = document.createElement('button');
  const sentinel = document.createElement('div');

  heading.className = 'mb-4 text-2xl font-bold text-white';
  heading.textContent = mediaType === 'movie' ? 'Films' : 'Series';
  results.className = 'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7';
  status.className = 'text-center text-sm text-gray-400';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  retryButton.type = 'button';
  retryButton.className = 'hidden rounded-md bg-gray-800 px-3 py-2 text-sm font-medium text-white hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-sky-400';
  retryButton.textContent = 'Retry';
  sentinel.className = 'flex min-h-12 items-center justify-center gap-3 py-4';

  const footer = document.createElement('div');
  footer.className = 'mt-6 flex flex-col items-center gap-3';
  footer.append(status, retryButton);
  section.append(heading, results, sentinel, footer);
  container.replaceChildren(section);

  return { results, status, retryButton, sentinel };
}

function appendResultBatch(context, media) {
  const pageGrid = document.createElement('div');
  renderMovieGrid(pageGrid, media, { clickAction: 'page', backPage: 'discover' });
  context.results.append(...Array.from(pageGrid.children));
}

function selectDiscoverResults(context, results) {
  const matches = results.filter(item => (
    matchesDiscoverFilters(item, context.filters, context.mediaType)
    && (!context.hideListed || !isListed(item, context.userMovieList, context.mediaType))
    && !context.seenIds.has(`${context.mediaType}:${item.id}`)
  ));

  matches.forEach(item => context.seenIds.add(`${context.mediaType}:${item.id}`));
  return matches.map(item => normalizeMediaItem(item, context.mediaType === 'movie' ? 'movie' : 'series'));
}

function isNearBottom(context) {
  return context.sentinel.getBoundingClientRect().top <= window.innerHeight + 500;
}

function stopObserving(context) {
  context.observer?.disconnect();
  if (context.onScroll) window.removeEventListener('scroll', context.onScroll);
}

function observeResults(context) {
  if ('IntersectionObserver' in window) {
    context.observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadNextPage(context);
    }, { rootMargin: '500px 0px' });
    context.observer.observe(context.sentinel);
  } else {
    context.onScroll = () => {
      if (isNearBottom(context)) void loadNextPage(context);
    };
    window.addEventListener('scroll', context.onScroll, { passive: true });
  }
}

async function loadNextPage(context, manual = false) {
  if (context.loading || !context.hasMore || context.requestId !== latestRequest) return;
  if (context.pauseAutoLoad && !manual) return;
  if (manual) {
    context.pauseAutoLoad = false;
    context.emptyPagesSinceResult = 0;
  }

  context.loading = true;
  context.retryButton.classList.add('hidden');
  context.status.textContent = context.page === 0 ? 'Loading titles...' : 'Loading more titles...';
  let addedResults = false;

  try {
    while (context.hasMore && context.emptyPagesSinceResult < 3 && !addedResults) {
      const page = context.page + 1;
      const { endpoint, params } = buildDiscoverRequest(context.sort, context.filters, context.mediaType, page);
      const data = await fetchTMDb(endpoint, params);
      if (context.requestId !== latestRequest) return;

      context.page = page;
      context.totalPages = Math.min(500, Math.max(page, Number(data.total_pages) || page));
      context.hasMore = context.page < context.totalPages && context.page < 500;

      const media = selectDiscoverResults(context, data.results || []);
      if (media.length > 0) {
        appendResultBatch(context, media);
        context.resultCount += media.length;
        context.emptyPagesSinceResult = 0;
        addedResults = true;
      } else {
        context.emptyPagesSinceResult += 1;
      }
    }

    if (!context.hasMore) {
      context.status.textContent = context.resultCount > 0
        ? "You've reached the end."
        : 'No titles found. Adjust your filters and try again.';
    } else if (!addedResults && context.emptyPagesSinceResult >= 3) {
      context.pauseAutoLoad = true;
      context.status.textContent = 'No matches in the last few pages.';
      context.retryButton.textContent = 'Search more pages';
      context.retryButton.classList.remove('hidden');
    } else {
      context.status.textContent = `Showing ${context.resultCount} titles. Scroll for more.`;
    }
  } catch (error) {
    if (context.requestId !== latestRequest) return;
    console.error('Error loading discover results:', error);
    context.pauseAutoLoad = true;
    context.status.textContent = context.resultCount > 0
      ? 'Could not load more titles. Try again.'
      : 'Could not load titles. Check your connection and try again.';
    context.retryButton.textContent = 'Retry';
    context.retryButton.classList.remove('hidden');
  } finally {
    context.loading = false;
    if (context.requestId === latestRequest) {
      if (!context.hasMore && context.resultCount === 0) {
        context.results.innerHTML = '';
      } else if (context.hasMore && !context.pauseAutoLoad && isNearBottom(context)) {
        requestAnimationFrame(() => void loadNextPage(context));
      }
    }
  }
}

export function setupDiscoverControls({ getPageElements, getUserMovieList }) {
  if (controlsReady) return;
  controlsReady = true;
  const load = () => loadDiscoverPage({
    ...getPageElements(),
    userMovieList: getUserMovieList()
  });
  const elements = getPageElements();

  elements.discoverFilmsTab?.addEventListener('click', () => {
    activeMediaType = 'movie';
    updateMediaTabs(elements);
    void load();
  });
  elements.discoverSeriesTab?.addEventListener('click', () => {
    activeMediaType = 'tv';
    updateMediaTabs(elements);
    void load();
  });
  elements.discoverApply?.addEventListener('click', () => void load());
  updateMediaTabs(elements);
}

export async function loadDiscoverPage(elements) {
  const container = elements.discoverSections;
  if (!container) return;

  if (activeDiscoverResults) stopObserving(activeDiscoverResults);
  const requestId = ++latestRequest;
  renderMediaLoading(container, 8);

  try {
    await populateGenres(elements.discoverGenre, activeMediaType);
    if (requestId !== latestRequest) return;

    const filters = getDiscoverFilters(elements);
    const shell = createResultsShell(container, activeMediaType);
    const context = {
      ...shell,
      requestId,
      mediaType: activeMediaType,
      filters,
      sort: elements.discoverSort?.value || 'popular-week',
      hideListed: Boolean(elements.discoverHideListed?.checked),
      userMovieList: elements.userMovieList,
      page: 0,
      totalPages: 500,
      hasMore: true,
      loading: false,
      pauseAutoLoad: false,
      emptyPagesSinceResult: 0,
      resultCount: 0,
      seenIds: new Set()
    };
    activeDiscoverResults = context;
    context.retryButton.addEventListener('click', () => void loadNextPage(context, true));
    observeResults(context);
    await loadNextPage(context);
  } catch (error) {
    if (requestId !== latestRequest) return;
    console.error('Error loading discover results:', error);
    renderMediaMessage(container, 'Discover could not be loaded', 'Check your connection and try again.', true);
  }
}
