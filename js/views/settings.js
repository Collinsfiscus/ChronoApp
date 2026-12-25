/**
 * settings.js — link import setup, your data, and the escape hatches.
 */

import {
  el, icon, field, input, select, toast, append, download, confirmSheet, clear, dateLabel,
} from '../ui.js';
import {
  getSettings, updateSettings, exportBackup, exportCsv, importBackup,
  wipeEverything, getItems, getState,
} from '../store.js';
import { db, requestPersistence } from '../db.js';

const CURRENCIES = ['USD', 'GBP', 'EUR', 'CHF', 'CAD', 'AUD', 'JPY', 'SEK', 'SGD', 'HKD', 'AED'];

export function settingsView({ navigate, rerender }) {
  const s = getSettings();
  const root = el('div');

  append(root, el('div.page-head', {}, [
    el('h1.display', {}, ['Settings']),
    el('p.page-sub', { text: 'Your collection lives on this device only. Nothing is uploaded, and there is no account.' }),
  ]));

  /* ----------------------------------------------------- preferences */

  append(root, [
    el('div.section-title', { text: 'Preferences' }),
    field('Currency', select(CURRENCIES, {
      value: s.currency,
      onchange: (e) => { updateSettings({ currency: e.target.value }); rerender(); },
    }), { hint: 'Used throughout the app for prices and values.' }),

    el('label.row', { style: { cursor: 'pointer' } }, [
      el('input', {
        type: 'checkbox',
        checked: s.useCatalogValues ? '' : null,
        onchange: (e) => { updateSettings({ useCatalogValues: e.target.checked }); rerender(); },
      }),
      el('div.row-main', {}, [
        el('div.row-t', { text: 'Use catalog estimates for value' }),
        el('div.row-s', { text: 'When a watch has no value of its own, fall back to the reference catalog.' }),
      ]),
    ]),

  ]);

  /* ----------------------------------------------------------- data */

  const items = getItems();
  const usageNode = el('div.hint');
  db.usage().then((u) => {
    if (!u || !u.quota) return;
    const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
    usageNode.textContent = `Using ${mb(u.usage)} of roughly ${mb(u.quota)} available on this device.`;
  });

  append(root, [
    el('div.section-title', { text: 'Your data' }),
    el('div.hint', { style: { marginBottom: '12px' } }, [
      `${items.length} watch${items.length === 1 ? '' : 'es'} stored. `,
      `Last change ${dateLabel(getState().updatedAt)}.`,
    ]),
    usageNode,

    el('div.btn-row', { style: { marginTop: '14px' } }, [
      el('button.btn', {
        type: 'button',
        onclick: async () => {
          toast('Preparing your backup…');
          try {
            const backup = await exportBackup({ includePhotos: true });
            const stamp = new Date().toISOString().slice(0, 10);
            download(`chronoapp-backup-${stamp}.json`, JSON.stringify(backup, null, 2));
            toast('Backup downloaded.');
          } catch (err) {
            toast(err.message || 'Backup failed.', { bad: true });
          }
        },
      }, [icon('check'), 'Export backup']),

      el('button.btn', {
        type: 'button',
        onclick: () => {
          const stamp = new Date().toISOString().slice(0, 10);
          download(`chronoapp-collection-${stamp}.csv`, exportCsv('owned'), 'text/csv');
          toast('CSV downloaded.');
        },
      }, 'Export CSV'),

      (() => {
        const picker = el('input', { type: 'file', accept: 'application/json,.json', style: { display: 'none' } });
        picker.addEventListener('change', async () => {
          const file = picker.files?.[0];
          if (!file) return;
          try {
            const payload = JSON.parse(await file.text());
            const replace = await confirmSheet({
              title: 'Restore this backup?',
              message: `This will replace everything currently on this device with the contents of ${file.name}.`,
              confirmLabel: 'Replace everything',
              danger: true,
            });
            if (!replace) return;
            const count = await importBackup(payload, { mode: 'replace' });
            toast(`Restored ${count} watch${count === 1 ? '' : 'es'}.`);
            rerender();
          } catch (err) {
            toast(err.message || 'That file could not be read.', { bad: true });
          } finally {
            picker.value = '';
          }
        });
        const btn = el('button.btn', { type: 'button', text: 'Restore backup', onclick: () => picker.click() });
        return el('span', {}, [btn, picker]);
      })(),
    ]),

    el('div.hint', { style: { marginTop: '10px' }, text: 'The backup contains your watches, notes and photos. Keep a copy somewhere safe — clearing your browser data would otherwise lose it.' }),

    el('div.btn-row', { style: { marginTop: '18px' } }, [
      el('button.btn.btn-sm', {
        type: 'button',
        text: 'Keep data safe from cleanup',
        onclick: async () => {
          const ok = await requestPersistence();
          toast(ok
            ? 'This browser will keep your collection even when storage is tight.'
            : 'Your browser would not grant persistent storage. Keep backups.');
        },
      }),
      el('button.btn.btn-sm.btn-danger', {
        type: 'button',
        text: 'Delete everything',
        onclick: async () => {
          const ok = await confirmSheet({
            title: 'Delete your whole collection?',
            message: 'Every watch, photo, note and wear record on this device will be removed. This cannot be undone. Export a backup first if you might want it back.',
            confirmLabel: 'Delete everything',
            danger: true,
          });
          if (!ok) return;
          await wipeEverything();
          toast('All data deleted.');
          navigate('#/own');
        },
      }),
    ]),
  ]);

  /* ---------------------------------------------------------- about */

  append(root, [
    el('div.section-title', { text: 'About' }),
    el('div.hint', {}, [
      'ChronoApp keeps everything on your device using IndexedDB. There is no server, no account, and no limit on how many watches you can add. ',
      'Market values shown from the built-in catalog are rough community estimates, not appraisals.',
    ]),
  ]);

  return root;
}
