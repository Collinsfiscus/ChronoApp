/**
 * ui.js — DOM and formatting helpers shared by every view.
 */

/* ----------------------------------------------------------- building */

/**
 * Create an element.
 *   el('div.card', { onclick }, [child, 'text'])
 * Tag syntax supports `.class` and `#id` suffixes for brevity.
 */
export function el(spec, props = {}, children = []) {
  const [tagAndId, ...classes] = String(spec).split('.');
  const [tag, id] = tagAndId.split('#');
  const node = document.createElement(tag || 'div');
  if (id) node.id = id;
  if (classes.length) node.className = classes.join(' ');

  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = [node.className, value].filter(Boolean).join(' ');
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }

  append(node, children);
  return node;
}

export function append(parent, children) {
  const list = Array.isArray(children) ? children : [children];
  for (const child of list.flat(4)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return parent;
}

/** An <svg><use> reference into the inline sprite. */
export function icon(name, cls = 'ic') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

/* --------------------------------------------------------- formatting */

export function money(amount, currency = 'USD', { compact = false, blank = '—' } = {}) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return blank;
  const n = Number(amount);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: n % 1 === 0 ? 0 : 2,
      notation: compact && Math.abs(n) >= 10000 ? 'compact' : 'standard',
    }).format(n);
  } catch {
    return `${currency || ''} ${Math.round(n).toLocaleString()}`.trim();
  }
}

export function signedMoney(amount, currency = 'USD') {
  if (amount === null || amount === undefined) return '—';
  const sign = amount > 0 ? '+' : amount < 0 ? '−' : '';
  return sign + money(Math.abs(amount), currency);
}

export function pct(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

export function dateLabel(iso, { month = 'short' } = {}) {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month, day: 'numeric' });
}

export function monthYear(iso) {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
}

export function relativeDays(iso) {
  if (!iso) return null;
  const then = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(then.getTime())) return null;
  const days = Math.round((Date.now() - then.getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  const years = (days / 365).toFixed(days < 730 ? 0 : 1);
  return `${years} year${Number(years) === 1 ? '' : 's'} ago`;
}

export const today = () => new Date().toISOString().slice(0, 10);

/* ------------------------------------------------------------- toasts */

let toastRoot = null;

export function toast(message, { bad = false, ms = 3600 } = {}) {
  toastRoot ||= document.getElementById('toast-root');
  if (!toastRoot) return;
  const node = el('div.toast', { class: bad ? 'bad' : '', text: message, role: 'status' });
  toastRoot.append(node);
  setTimeout(() => {
    node.style.transition = 'opacity .3s, transform .3s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(8px)';
    setTimeout(() => node.remove(), 320);
  }, ms);
}

/* ------------------------------------------------------------- modals */

const modalRoot = () => document.getElementById('modal-root');

/**
 * Open a bottom sheet / dialog. Returns { close } and traps Escape.
 * `build(close)` returns the sheet's children.
 */
export function openSheet({ title, subtitle, build, onClose, wide = false }) {
  const root = modalRoot();
  const previouslyFocused = document.activeElement;

  const close = () => {
    document.removeEventListener('keydown', onKey);
    scrim.style.animation = 'fade .18s ease reverse both';
    setTimeout(() => {
      scrim.remove();
      document.body.style.overflow = '';
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
      onClose?.();
    }, 170);
  };

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  const sheet = el('div.sheet', {
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': title || 'Dialog',
    style: wide ? { maxWidth: '860px' } : {},
    onclick: (e) => e.stopPropagation(),
  }, [
    el('div.sheet-grip'),
    (title || subtitle) &&
      el('div.sheet-head', {}, [
        el('div', {}, [
          title && el('h2.sheet-title', { text: title }),
          subtitle && el('div.sheet-sub', { text: subtitle }),
        ]),
        el('button.icon-btn', { type: 'button', 'aria-label': 'Close', onclick: close }, icon('close')),
      ]),
  ]);

  append(sheet, build(close));

  const scrim = el('div.scrim', { onclick: close }, sheet);
  document.body.style.overflow = 'hidden';
  root.append(scrim);
  document.addEventListener('keydown', onKey);

  // Focus the first meaningful control.
  requestAnimationFrame(() => {
    const target = sheet.querySelector('input, textarea, select, button.btn-gold');
    if (target instanceof HTMLElement) target.focus();
    else sheet.focus();
  });

  return { close, sheet };
}

/** A yes/no confirmation. Resolves to true only on explicit confirm. */
export function confirmSheet({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value, close) => {
      settled = true;
      resolve(value);
      close();
    };
    openSheet({
      title,
      build: (close) => [
        el('p', { text: message, style: { color: 'var(--ink-dim)', fontSize: '14px', lineHeight: '1.6', margin: '0' } }),
        el('div.sheet-foot', {}, [
          el('button.btn.btn-quiet', { type: 'button', text: 'Cancel', onclick: () => done(false, close) }),
          el(`button.btn.${danger ? 'btn-danger' : 'btn-gold'}`, {
            type: 'button',
            text: confirmLabel,
            onclick: () => done(true, close),
          }),
        ]),
      ],
      onClose: () => {
        if (!settled) resolve(false);
      },
    });
  });
}

/* -------------------------------------------------------------- forms */

/** A labelled field. `source` renders the provenance chip on imports. */
export function field(label, control, { hint, source, weakSource = false } = {}) {
  return el('div.field', {}, [
    el('div.label', {}, [
      el('span', { text: label }),
      source && el('span', { class: `src ${weakSource ? 'weak' : ''}`, text: source, title: source }),
    ]),
    control,
    hint && el('div.hint', { text: hint }),
  ]);
}

export function input(props = {}) {
  return el('input.input', { type: 'text', ...props });
}

export function textarea(props = {}) {
  return el('textarea.textarea', props);
}

export function select(options, props = {}) {
  const node = el('select.select', props);
  for (const opt of options) {
    const { value, label } = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    node.append(el('option', { value, text: label, selected: props.value === value || undefined }));
  }
  if (props.value !== undefined) node.value = props.value;
  return node;
}

/** Read a form's named controls into a plain object. */
export function readForm(root) {
  const out = {};
  root.querySelectorAll('[name]').forEach((node) => {
    if (node.type === 'checkbox') out[node.name] = node.checked;
    else out[node.name] = node.value.trim();
  });
  return out;
}

/* -------------------------------------------------------------- misc */

export function debounce(fn, ms = 220) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** Download a Blob or string as a file. */
export function download(filename, content, type = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Monogram placeholder for a watch with no photo. */
export function dialMark(brand) {
  const initials = String(brand || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return el('div.dialmark', { text: initials || '?' });
}
