// TMDb API Key: Do not commit to version control.
// Inject via window.__tmdb_api_key or use a server-side proxy.
const TMDb_BASE_URL = 'https://api.themoviedb.org/3';
const IMAGE_BASE_URL = 'https://image.tmdb.org/t/p/w500';

function getTMDbApiKey() {
  if (typeof window.__tmdb_api_key !== 'undefined' && window.__tmdb_api_key) {
    return window.__tmdb_api_key;
  }

  try {
    const settings = JSON.parse(localStorage.getItem('blist-settings') || '{}');
    if (settings.tmdbKey) return settings.tmdbKey;
  } catch (error) {
    console.warn('Could not read TMDb API key from local settings:', error);
  }

  throw new Error('TMDb API key not configured. Set window.__tmdb_api_key in config.local.js before loading main.js.');
}

// In-memory cache for TMDb responses. TMDb data (movie/tv details, credits,
// keywords, genre lists, trending, etc.) rarely changes within a single
// browsing session, so re-fetching the exact same endpoint+params repeatedly
// (e.g. re-opening the same movie's modal, revisiting the home page) is
// wasted network traffic. Keyed by endpoint+params (never includes the API
// key). Entries expire after CACHE_TTL_MS so the app still picks up fresh
// data on longer sessions.
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const tmdbCache = new Map(); // cacheKey -> { expiresAt, promise }

function getCacheKey(endpoint, params) {
    return `${endpoint}?${params}`;
}

async function fetchTMDb(endpoint, params = '', { bypassCache = false } = {}) {
    const cacheKey = getCacheKey(endpoint, params);

    if (!bypassCache) {
        const cached = tmdbCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
            // Either already resolved data, or an in-flight request for the
            // exact same endpoint — reuse it instead of firing a duplicate.
            return cached.promise.then((data) => data);
        }
    }

    const TMDb_API_KEY = getTMDbApiKey();
    // Build URL safely — only append params when provided to avoid trailing ampersands
    const url = `${TMDb_BASE_URL}${endpoint}?api_key=${TMDb_API_KEY}` + (params ? `&${params}` : '');

    const requestPromise = (async () => {
        let response;
        try {
            response = await fetch(url);
        } catch (networkErr) {
            throw new Error(`Network error contacting TMDb: ${networkErr.message}`);
        }

        if (!response.ok) {
            const body = await response.text().catch(() => '');
            throw new Error(`TMDb API error: ${response.status}${body ? ' - ' + body : ''}`);
        }

        return await response.json();
    })();

    // Cache the in-flight promise immediately so concurrent callers (e.g.
    // several components requesting the same endpoint via Promise.all on
    // page load) share one network request instead of each firing their own.
    tmdbCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, promise: requestPromise });

    try {
        return await requestPromise;
    } catch (error) {
        // Don't cache failures — let the next call retry against the network.
        tmdbCache.delete(cacheKey);
        throw error;
    }
}

export { fetchTMDb, IMAGE_BASE_URL };
