'use strict';
/* Tags page: every merchant and every card, with the total spent over time. Tag names are editable.
   Loaded before app.js; everything here runs only when called, so it can use app.js globals (S, save, render, ...). */

const TAG_PERIODS = [['all', 'All time'], ['year', 'This year'], ['12m', 'Last 12 months']];
let tagPeriod = 'all', tagEditKey = null, tagMsg = '';
const tagOpen = new Set();

const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => isoDate(new Date());

/* A merchant is the same merchant however it is spelled on a statement: "METRO #123", "Metro" and "metro 456" share one key. */
function normMerchant(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[#*]?\d+/g, ' ').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function merchantKeyOf(e) { return normMerchant(e.merchant) || String(e.merchant || '').toLowerCase().trim(); }
// the name shown for an entry's merchant: the name you gave it on the Tags page, otherwise what the statement said
function merchantLabel(e) { return (S.merchantNames && S.merchantNames[merchantKeyOf(e)]) || e.merchant || ''; }
function cardOfEntry(e) { return e.card ? (S.cards || []).find(c => c.id === e.card) || null : null; }
const r2 = n => Math.round(n * 100) / 100;

function tagTotals(period) {
  const now = new Date(), y = now.getFullYear();
  const from = period === 'year' ? `${y}-01-01` : period === '12m' ? isoDate(new Date(y, now.getMonth() - 11, 1)) : '';
  const merchants = new Map(), cards = new Map();
  (S.cards || []).forEach(c => cards.set(c.id, { id: c.id, name: c.name, last4: c.last4 || '', total: 0, n: 0, items: [] }));
  const none = { merchant: 0, merchantN: 0, card: 0, cardN: 0 };
  for (const [mk, m] of Object.entries(S.months)) for (const [cat, list] of Object.entries(m.expenses || {})) for (const e of list) {
    const when = e.date || mk + '-01';
    if (from && when < from) continue;
    const amt = Number(e.amt) || 0, card = cardOfEntry(e);
    const item = { date: e.date || '', month: mk, amt, category: cat, merchant: e.merchant ? merchantLabel(e) : '', card: card ? card.name : '' };
    if (e.merchant) {
      const name = merchantLabel(e), id = name.toLowerCase();
      let g = merchants.get(id); if (!g) merchants.set(id, g = { id, name, total: 0, n: 0, keys: new Set(), items: [] });
      g.total += amt; g.n++; g.keys.add(merchantKeyOf(e)); g.items.push(item);
    } else { none.merchant += amt; none.merchantN++; }
    if (card) { const g = cards.get(card.id); g.total += amt; g.n++; g.items.push(item); } else { none.card += amt; none.cardN++; }
  }
  const sort = arr => arr.map(g => (g.total = r2(g.total), g)).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  none.merchant = r2(none.merchant); none.card = r2(none.card);
  return { merchants: sort([...merchants.values()]), cards: sort([...cards.values()]), none };
}

function tagDetail(items) {
  const rows = items.slice().sort((a, b) => (b.date || b.month).localeCompare(a.date || a.month)).slice(0, 60);
  return `<div class="tag-detail">${rows.map(i => `<div class="entry"><span class="entry-t"><span>${esc(i.merchant || i.category)}</span><small>${[i.date ? shortDate(i.date) : monthName(i.month), i.card, i.merchant ? i.category : ''].filter(Boolean).map(esc).join(' · ')}</small></span><span class="amt">${money(i.amt)}</span></div>`).join('')}
    ${items.length > rows.length ? `<div class="note">…and ${items.length - rows.length} more</div>` : ''}</div>`;
}
function tagRow(kind, g) {
  const key = kind + ':' + g.id, open = tagOpen.has(key), editing = tagEditKey === key;
  const sub = `${g.n} purchase${g.n === 1 ? '' : 's'}${g.last4 ? ' · ••' + esc(g.last4) : ''}`;
  const name = editing
    ? `<input type="text" class="tag-input" value="${esc(g.name)}" maxlength="60" data-act="tag-rename" data-kind="${kind}" data-id="${esc(g.id)}" aria-label="Tag name">`
    : `<button class="tag-main" data-act="tag-toggle" data-key="${esc(key)}" aria-expanded="${open}"><span class="tag-name">${esc(g.name)}</span><small>${sub}</small></button>`;
  return `<div class="tagrow">${name}<b class="amt ${g.total ? '' : 'zero'}">${money(g.total)}</b>${iconBtn('tag-edit', editing ? 'check' : 'pencil', editing ? 'Save name' : 'Rename tag', `data-key="${esc(key)}"`)}</div>${open && !editing && g.items.length ? tagDetail(g.items) : ''}`;
}

function viewTags() {
  const t = tagTotals(tagPeriod);
  const seg = `<div class="seg" role="group" aria-label="Period">${TAG_PERIODS.map(([v, l]) => `<button data-act="tag-period" data-v="${v}" aria-pressed="${tagPeriod === v}">${l}</button>`).join('')}</div>`;
  const merchants = t.merchants.length ? t.merchants.map(g => tagRow('m', g)).join('')
    : '<div class="empty">No merchants yet. Import a statement with AI in Settings and the merchants appear here.</div>';
  const cards = t.cards.length ? t.cards.map(g => tagRow('c', g)).join('')
    : '<div class="empty">No cards yet. Add your cards in Settings, or when you import a statement.</div>';
  const un = (label, amt, n) => n ? `<div class="line muted-line"><span>${label}</span><span>${money(amt)}</span></div>` : '';
  return `<header class="monthnav plain"><h1>Tags</h1></header>
  <div class="tags-top">${seg}</div>${tagMsg ? `<p class="warn" role="alert">${esc(tagMsg)}</p>` : ''}
  <div class="sec-head"><h2>Merchants</h2><span class="muted num-sm">${t.merchants.length}</span></div>
  <div class="group">${merchants}${un('Without a merchant', t.none.merchant, t.none.merchantN)}</div>
  <div class="sec-head"><h2>Cards</h2><span class="muted num-sm">${t.cards.length}</span></div>
  <div class="group">${cards}${un('Without a card', t.none.card, t.none.cardN)}</div>
  <p class="note">Totals add up the purchases tagged with each name. Tap a name to see its purchases, or the pencil to rename it. Renaming a merchant to a name that already exists merges the two.</p>`;
}

function renameTag(kind, id, raw) {
  const nv = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  tagEditKey = null; tagMsg = '';
  if (!nv) return false;
  if (kind === 'c') {
    const c = S.cards.find(x => x.id === id); if (!c || c.name === nv) return false;
    if (S.cards.some(x => x.id !== id && x.name.toLowerCase() === nv.toLowerCase())) { tagMsg = `You already have a card called "${nv}".`; return false; }
    c.name = nv; save(); return true;
  }
  const t = tagTotals('all'), g = t.merchants.find(x => x.id === id);
  if (!g || g.name === nv) return false;
  const clash = t.merchants.find(x => x.id !== id && x.name.toLowerCase() === nv.toLowerCase());
  if (clash && !confirm(`"${clash.name}" already exists. Merge "${g.name}" into it?`)) return false;
  const target = clash ? clash.name : nv;
  g.keys.forEach(k => { S.merchantNames[k] = target; });
  save(); return true;
}

document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act;
  if (a === 'tag-period') { tagPeriod = t.dataset.v; render(); }
  else if (a === 'tag-toggle') { tagOpen.has(t.dataset.key) ? tagOpen.delete(t.dataset.key) : tagOpen.add(t.dataset.key); render(); }
  else if (a === 'tag-edit') {
    tagMsg = '';
    if (tagEditKey === t.dataset.key) { tagEditKey = null; render(); }
    else { tagEditKey = t.dataset.key; focusAfterRender = '.tag-input'; render(); }
  }
});
document.addEventListener('change', e => {
  const t = e.target; if (!t.dataset || t.dataset.act !== 'tag-rename') return;
  renameTag(t.dataset.kind, t.dataset.id, t.value); render();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && e.target.classList && e.target.classList.contains('tag-input')) { tagEditKey = null; render(); }
  if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('tag-input')) e.target.blur();
});
document.addEventListener('focusout', e => {
  if (!e.target.classList || !e.target.classList.contains('tag-input')) return;
  setTimeout(() => { if (tagEditKey && !(document.activeElement && document.activeElement.classList.contains('tag-input'))) { tagEditKey = null; render(); } }, 160);
});
