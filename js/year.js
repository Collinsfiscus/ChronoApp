/**
 * year.js — reading a year of production that may not be a single year.
 *
 * For a lot of watches, especially pre-owned and vintage, you don't know the
 * exact year. You know it's "around 1998", "somewhere in the late sixties",
 * or "between 2019 and 2022". Forcing a single number means either a wrong
 * answer or a blank field, so this accepts how people actually write it and
 * keeps both the text they typed and the numeric bounds behind it.
 *
 * The bounds are what makes it more than a text box: they let a watch be
 * sorted or filtered by era later without having to re-ask the user.
 */

const MIN_YEAR = 1700;
const maxYear = () => new Date().getFullYear() + 1;

const plausible = (n) => Number.isFinite(n) && n >= MIN_YEAR && n <= maxYear();

/** Expand a two-digit end of a range: 2019–22 → 2022, 1968–72 → 1972. */
function expandShortYear(start, short) {
  const century = Math.floor(start / 100) * 100;
  let candidate = century + short;
  if (candidate < start) candidate += 100;
  return candidate;
}

/**
 * Parse a year of production.
 *
 * @returns {null | {
 *   label: string,        canonical text to display
 *   from: number|null,    earliest plausible year
 *   to: number|null,      latest plausible year, null when open-ended
 *   exact: boolean,       a single known year
 *   approx: boolean,      hedged ("circa", a decade, a range)
 * }}
 * Returns null for empty or unparseable input.
 */
export function parseYear(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;

  const text = raw
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')   // all the dash characters
    .replace(/\s+/g, ' ')
    .trim();

  if (/^(unknown|unsure|not sure|n\/?a|\?+)$/.test(text)) return null;

  const make = (from, to, label, { exact = false, approx = false } = {}) => ({
    from, to, label, exact, approx,
  });

  /* ---- "2019–present", "since 2019", "2019 onwards" ---- */
  let m = /^(?:since\s+)?(\d{4})\s*(?:-\s*)?(?:present|now|current|onwards?|\+)?$/.exec(text);
  if (m && /present|now|current|onward|\+|^since/.test(text)) {
    const from = Number(m[1]);
    if (plausible(from)) return make(from, null, `${from}–present`, { approx: true });
  }

  /* ---- ranges: "2019-2022", "2019 to 2022", "between 2019 and 2022" ---- */
  m = /^(?:between\s+)?(\d{4})\s*(?:-|to|and|\/)\s*(\d{2,4})$/.exec(text);
  if (m) {
    const from = Number(m[1]);
    const rawTo = m[2];
    const to = rawTo.length === 4 ? Number(rawTo) : expandShortYear(from, Number(rawTo));
    if (plausible(from) && plausible(to) && to >= from) {
      return from === to
        ? make(from, to, String(from), { exact: true })
        : make(from, to, `${from}–${to}`, { approx: true });
    }
  }

  /* ---- decades: "1990s", "90s", "early 2000s", "mid-80s", "late 1970s" ---- */
  m = /^(early|mid|late)?[\s-]*(\d{2,4})'?s$/.exec(text);
  if (m) {
    const part = m[1];
    let decade = Number(m[2]);
    if (m[2].length === 2) decade += decade <= (new Date().getFullYear() % 100) ? 2000 : 1900;
    if (plausible(decade)) {
      const base = Math.floor(decade / 10) * 10;
      const span = { early: [0, 3], mid: [3, 6], late: [6, 9] }[part] || [0, 9];
      const label = `${part ? `${part} ` : ''}${base}s`;
      return make(base + span[0], base + span[1], label.replace(/^\w/, (c) => c.toUpperCase()), { approx: true });
    }
  }

  /* ---- circa: "c. 1998", "circa 1998", "~1998", "about 1998", "1998?" ---- */
  m = /^(?:c\.?|ca\.?|circa|about|around|approx\.?|~)\s*(\d{4})$/.exec(text) || /^(\d{4})\s*\?$/.exec(text);
  if (m) {
    const y = Number(m[1]);
    // "circa" conventionally means within a couple of years either way.
    if (plausible(y)) return make(Math.max(MIN_YEAR, y - 2), Math.min(maxYear(), y + 2), `c. ${y}`, { approx: true });
  }

  /* ---- a plain year ---- */
  m = /^(\d{4})$/.exec(text);
  if (m) {
    const y = Number(m[1]);
    if (plausible(y)) return make(y, y, String(y), { exact: true });
  }

  /* ---- last resort: any years mentioned at all ---- */
  const found = [...text.matchAll(/\b(\d{4})\b/g)].map((x) => Number(x[1])).filter(plausible);
  if (found.length >= 2) {
    const from = Math.min(...found);
    const to = Math.max(...found);
    return make(from, to, `${from}–${to}`, { approx: true });
  }
  if (found.length === 1) {
    return make(found[0], found[0], String(found[0]), { exact: true });
  }

  return null;
}

/**
 * What to show the user as we understand their input. Returns null when the
 * text already reads exactly as we would write it, so the form stays quiet
 * unless it has something to add.
 */
export function yearInterpretation(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const parsed = parseYear(raw);
  if (!parsed) return { ok: false, text: 'Not understood — it will be saved as you typed it.' };
  if (parsed.label.toLowerCase() === raw.toLowerCase()) return null;
  const span = parsed.to === null
    ? `${parsed.from} onwards`
    : parsed.from === parsed.to
      ? String(parsed.from)
      : `${parsed.from}–${parsed.to}`;
  // Only spell the span out when it adds something the label doesn't say.
  const suffix = parsed.exact || span === parsed.label ? '' : ` (${span})`;
  return { ok: true, text: `Read as ${parsed.label}${suffix}` };
}

/** The text to display for a stored item. Handles legacy numeric years. */
export function formatYear(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return String(value);
  const parsed = parseYear(value);
  return parsed ? parsed.label : String(value).trim();
}
