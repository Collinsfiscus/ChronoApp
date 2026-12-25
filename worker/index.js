/**
 * ChronoApp fetch Worker
 * ----------------------
 * A tiny Cloudflare Worker that fetches a watch listing page and returns its
 * HTML to the app. It exists only because browsers refuse to read pages from
 * other origins, and the watch sites don't send permissive CORS headers.
 *
 * Deliberate design choices:
 *   - It stores nothing. No logging of URLs, no database, no analytics.
 *   - It only proxies GET, only over http(s), and refuses private/internal
 *     addresses so it can't be used to probe a network from the inside.
 *   - It sends browser-like headers, because a lot of retail sites return a
 *     stripped or blocked page to an obvious bot, which is the single biggest
 *     cause of "the importer can't read this URL".
 *   - It follows redirects and reports the final URL, so short links and
 *     affiliate wrappers resolve to the real product page before parsing.
 *
 * Deploy: see README.md ("Setting up link import").
 */

const MAX_BYTES = 3 * 1024 * 1024; // plenty for an HTML document
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 20000;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

/** Hosts we refuse outright: loopback, link-local and RFC1918 space. */
const BLOCKED_HOST = /^(localhost|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i;

function cors(origin, allowed) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
  // When ALLOWED_ORIGINS is unset the Worker is open — fine for a personal
  // deploy. Set it to your Pages origin to stop others using your quota.
  if (!allowed) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else {
    const list = allowed.split(',').map((s) => s.trim()).filter(Boolean);
    if (origin && list.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers.Vary = 'Origin';
    }
  }
  return headers;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const corsHeaders = cors(origin, env.ALLOWED_ORIGINS);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method !== 'GET') {
      return json({ error: 'Only GET is supported.' }, 405, corsHeaders);
    }

    const target = new URL(request.url).searchParams.get('url');
    if (!target) {
      return json({ error: 'Pass the page to fetch as ?url=' }, 400, corsHeaders);
    }

    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return json({ error: 'That is not a valid URL.' }, 400, corsHeaders);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return json({ error: 'Only http and https URLs can be fetched.' }, 400, corsHeaders);
    }
    if (BLOCKED_HOST.test(parsed.hostname)) {
      return json({ error: 'That address is not reachable from here.' }, 400, corsHeaders);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    // Image mode: stream the bytes straight back so the app can keep its own
    // copy of a listing photo instead of hotlinking one that may disappear.
    if (new URL(request.url).searchParams.get('image') === '1') {
      try {
        const img = await fetch(parsed.toString(), {
          redirect: 'follow',
          signal: controller.signal,
          headers: {
            'User-Agent': BROWSER_UA,
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            Referer: parsed.origin + '/',
          },
        });
        const type = img.headers.get('Content-Type') || '';
        if (!img.ok) {
          return json({ error: `Image fetch returned HTTP ${img.status}.` }, 502, corsHeaders);
        }
        if (!/^image\//i.test(type)) {
          return json({ error: `That URL is ${type || 'not an image'}.` }, 415, corsHeaders);
        }
        const len = Number(img.headers.get('Content-Length') || 0);
        if (len && len > MAX_IMAGE_BYTES) {
          return json({ error: 'That image is too large to import.' }, 413, corsHeaders);
        }
        return new Response(img.body, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': type,
            'Cache-Control': 'public, max-age=86400',
          },
        });
      } catch (err) {
        return json(
          { error: err?.name === 'AbortError' ? 'The image took too long to fetch.' : 'Could not fetch that image.' },
          502,
          corsHeaders
        );
      } finally {
        clearTimeout(timer);
      }
    }

    try {
      const upstream = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          // Mirror a real browser. Many watch retailers serve a reduced or
          // challenge page otherwise, which parses to nothing useful.
          'User-Agent': BROWSER_UA,
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Upgrade-Insecure-Requests': '1',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
        },
      });

      const contentType = upstream.headers.get('Content-Type') || '';
      if (!/text\/html|application\/xhtml|text\/plain|application\/json/i.test(contentType)) {
        return json(
          {
            error: `That link returned ${contentType || 'an unknown type'} rather than a web page.`,
            status: upstream.status,
            finalUrl: upstream.url,
          },
          415,
          corsHeaders
        );
      }

      // Cap the read so a pathological page can't exhaust the Worker.
      const reader = upstream.body.getReader();
      const chunks = [];
      let total = 0;
      let truncated = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_BYTES) {
          truncated = true;
          reader.cancel();
          break;
        }
        chunks.push(value);
      }
      const buf = new Uint8Array(total > MAX_BYTES ? MAX_BYTES : total);
      let offset = 0;
      for (const chunk of chunks) {
        if (offset + chunk.length > buf.length) {
          buf.set(chunk.subarray(0, buf.length - offset), offset);
          break;
        }
        buf.set(chunk, offset);
        offset += chunk.length;
      }

      const charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim() || 'utf-8';
      let html;
      try {
        html = new TextDecoder(charset).decode(buf);
      } catch {
        html = new TextDecoder('utf-8').decode(buf);
      }

      return json(
        {
          ok: upstream.ok,
          status: upstream.status,
          finalUrl: upstream.url || parsed.toString(),
          contentType,
          truncated,
          html,
        },
        200,
        corsHeaders
      );
    } catch (err) {
      const aborted = err && err.name === 'AbortError';
      return json(
        {
          error: aborted
            ? 'That site took too long to respond.'
            : `Could not reach that site: ${err && err.message ? err.message : 'unknown error'}`,
        },
        aborted ? 504 : 502,
        corsHeaders
      );
    } finally {
      clearTimeout(timer);
    }
  },
};
