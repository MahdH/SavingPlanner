'use strict';
/* Tags page: every merchant and every card, with the total spent over time. Tag names are editable.
   Loaded before app.js; everything here runs only when called, so it can use app.js globals (S, save, render, ...). */

const TAG_PERIODS = [['all', 'All time'], ['year', 'This year'], ['12m', 'Last 12 months']];
let tagPeriod = 'all', tagGroup = 'cat', tagEditKey = null, tagMsg = '';
const tagOpen = new Set();

const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => isoDate(new Date());

/* A merchant is the same merchant however it is spelled on a statement: "METRO #123", "Metro" and "metro 456" share one key. */
function normMerchant(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[#*]?\d+/g, ' ').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function merchantKeyOf(e) { return normMerchant(e.merchant) || String(e.merchant || '').toLowerCase().trim(); }

/* Same shop, different spelling: "JESSE'S NF MOUNT PLEAS", "Jesse's Nofrills" and "jesse's no frills" are one merchant.
   Tokens are compared after expanding well-known abbreviations; one name that starts with all the words of another
   ("Costco Wholesale" / "Costco") is the same shop too. */
const BRAND_PREFIX = [[/^(amzn|amazon)\b.*/, 'amazon'], [/^(mcdonald s|mcdonalds|mcdonald|mcd)\b.*/, 'mcdonalds'], [/^(tim hortons?|timhortons?|tims)\b.*/, 'tim hortons'], [/^starbucks\b.*/, 'starbucks'],
  [/^uber ?eats\b.*/, 'uber eats'], [/^shoppers( drug mart)?\b.*/, 'shoppers drug mart'], [/^wal ?mart\b.*/, 'walmart'], [/^(costco)\b.*/, 'costco'], [/^(lcbo)\b.*/, 'lcbo']];
function canonTokens(nk) {
  let s = String(nk || '').replace(/\bn\.? ?f\.?\b/g, 'no frills').replace(/\bno ?frills?\b/g, 'no frills');
  for (const [re, to] of BRAND_PREFIX) if (re.test(s)) { s = s.replace(re, to); break; }
  return s.split(' ').filter(Boolean);
}
function sameMerchant(a, b) {
  if (!a.length || !b.length) return false;
  if (a.join('') === b.join('')) return true;
  const [sh, lo] = a.length <= b.length ? [a, b] : [b, a];
  return sh.join('').length >= 5 && sh.every((t, i) => lo[i] === t);
}
const tidyName = s => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s && s === s.toUpperCase() && /[A-Z]/.test(s) ? s.toLowerCase().replace(/(^|[\s\-\/&(])([a-z])/g, (m, p, c) => p + c.toUpperCase()) : s; };

let MG = null;
const invalidateTags = () => { MG = null; };
// every merchant spelling in the app, grouped: groupOf maps a spelling's key to its group { name, keys, toks, cat, total }
function merchantIndex() {
  if (MG) return MG;
  const variants = new Map();
  for (const m of Object.values(S.months)) for (const [cat, list] of Object.entries(m.expenses || {})) for (const e of list) {
    if (!e.merchant) continue;
    const k = merchantKeyOf(e); let v = variants.get(k); if (!v) variants.set(k, v = { k, n: 0, label: e.merchant, toks: canonTokens(k), cats: {} });
    v.n++; v.cats[cat] = (v.cats[cat] || 0) + Math.abs(Number(e.amt) || 0);
  }
  const vs = [...variants.values()], parent = vs.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) if (sameMerchant(vs[i].toks, vs[j].toks)) parent[find(j)] = find(i);
  const byRoot = new Map(); vs.forEach((v, i) => { const r = find(i); (byRoot.get(r) || byRoot.set(r, []).get(r)).push(v); });
  const groups = [], groupOf = new Map(), named = new Map();
  for (const members of byRoot.values()) {
    const given = members.filter(v => S.merchantNames && S.merchantNames[v.k]).sort((a, b) => b.n - a.n)[0];
    const best = members.slice().sort((a, b) => a.k.split(' ').length - b.k.split(' ').length || b.n - a.n)[0];   // the plainest spelling: no city or store number after the name
    const name = given ? S.merchantNames[given.k] : tidyName(best.label);
    const cats = {}; members.forEach(v => { for (const [c, a] of Object.entries(v.cats)) cats[c] = (cats[c] || 0) + a; });
    let g = named.get(name.toLowerCase());                                                   // two groups the user gave the same name are one tag
    if (!g) { g = { name, keys: new Set(), toks: [], cats: {}, cat: '' }; named.set(name.toLowerCase(), g); groups.push(g); }
    members.forEach(v => { g.keys.add(v.k); g.toks.push(v.toks); groupOf.set(v.k, g); });
    for (const [c, a] of Object.entries(cats)) g.cats[c] = (g.cats[c] || 0) + a;
    g.cat = Object.entries(g.cats).sort((a, b) => b[1] - a[1])[0][0];
  }
  return (MG = { groups, groupOf });
}
// the existing tag a new merchant name belongs to, or null
function findTag(raw) {
  const nk = normMerchant(raw) || String(raw || '').toLowerCase().trim(); if (!nk) return null;
  const idx = merchantIndex(), hit = idx.groupOf.get(nk); if (hit) return hit;
  const t = canonTokens(nk);
  return idx.groups.find(g => g.toks.some(x => sameMerchant(t, x))) || null;
}
// the name shown for an entry's merchant: the tag it belongs to (its name, as you set it on the Tags page, or the plainest spelling)
function merchantLabel(e) { const g = merchantIndex().groupOf.get(merchantKeyOf(e)); return g ? g.name : (e.merchant || ''); }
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
      let g = merchants.get(id); if (!g) merchants.set(id, g = { id, name, total: 0, n: 0, keys: new Set(), items: [], cats: {} });
      g.total += amt; g.n++; g.keys.add(merchantKeyOf(e)); g.items.push(item); g.cats[cat] = (g.cats[cat] || 0) + Math.abs(amt);
    } else { none.merchant += amt; none.merchantN++; }
    if (card) { const g = cards.get(card.id); g.total += amt; g.n++; g.items.push(item); } else { none.card += amt; none.cardN++; }
  }
  merchants.forEach(g => { g.cat = Object.entries(g.cats).sort((a, b) => b[1] - a[1])[0][0]; });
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
  return `<div class="tagrow">${kind === 'c' ? badge(ic('credit-card', 18), '', 'flat') : tagGroup === 'amt' ? catBadge(g.cat) : ''}${name}<b class="amt ${g.total ? '' : 'zero'}">${money(g.total)}</b>${iconBtn('tag-edit', editing ? 'check' : 'pencil', editing ? 'Save name' : 'Rename tag', `data-key="${esc(key)}"`)}</div>${open && !editing && g.items.length ? tagDetail(g.items) : ''}`;
}

/* tags that look like the same shop but were not merged automatically (a typo, a longer name): offered one tap at a time */
const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
function tagSuggestions(merchants) {
  const out = [], key = g => [...g.keys][0], toks = g => canonTokens(key(g)), cmp = g => toks(g).join('');
  for (let i = 0; i < merchants.length; i++) for (let j = i + 1; j < merchants.length; j++) {
    const a = merchants[i], b = merchants[j], ca = cmp(a), cb = cmp(b), m = Math.min(ca.length, cb.length);
    if (m < 5 || ca === cb) continue;
    const ta = new Set(toks(a)), tb = new Set(toks(b)), inter = [...ta].filter(x => tb.has(x) && x.length > 2).length, jac = inter / (new Set([...ta, ...tb]).size || 1);
    if (lev(ca, cb) <= Math.max(1, Math.floor(m / 6)) || (jac >= 0.6 && inter >= 2)) out.push([a, b]);
  }
  return out.slice(0, 5);
}
function mergeTags(idA, idB) {
  const t = tagTotals('all'), a = t.merchants.find(x => x.id === idA), b = t.merchants.find(x => x.id === idB); if (!a || !b) return;
  const [keep, gone] = a.total >= b.total ? [a, b] : [b, a];
  [...keep.keys, ...gone.keys].forEach(k => { S.merchantNames[k] = keep.name; }); save();
}
function viewTags() {
  const t = tagTotals(tagPeriod);
  const seg = `<div class="seg" role="group" aria-label="Period">${TAG_PERIODS.map(([v, l]) => `<button data-act="tag-period" data-v="${v}" aria-pressed="${tagPeriod === v}">${l}</button>`).join('')}</div>`;
  let merchants;
  if (!t.merchants.length) merchants = '<div class="empty">No merchants yet. Import a statement with AI in Settings and the merchants appear here.</div>';
  else if (tagGroup === 'cat') {
    const secs = new Map(); t.merchants.forEach(g => { let s = secs.get(g.cat); if (!s) secs.set(g.cat, s = { cat: g.cat, total: 0, list: [] }); s.total += g.total; s.list.push(g); });
    merchants = [...secs.values()].sort((a, b) => b.total - a.total).map(s => `<div class="tag-cat">${catBadge(s.cat, 'sm')}<span>${esc(s.cat)}</span><span>${money(r2(s.total))}</span></div>${s.list.map(g => tagRow('m', g)).join('')}`).join('');
  } else merchants = t.merchants.map(g => tagRow('m', g)).join('');
  const sug = tagSuggestions(t.merchants);
  const sugHtml = sug.length ? `<div class="group sugs"><div class="card-title">Possible duplicates</div>${sug.map(([a, b]) => `<div class="line sug"><span class="sug-n">${esc(a.name)} <i>=</i> ${esc(b.name)}</span><button class="btn sm" data-act="tag-merge" data-a="${esc(a.id)}" data-b="${esc(b.id)}">Merge</button></div>`).join('')}</div>` : '';
  const grp = `<div class="seg" role="group" aria-label="Group merchants">${[['cat', 'By category'], ['amt', 'By amount']].map(([v, l]) => `<button data-act="tag-group" data-v="${v}" aria-pressed="${tagGroup === v}">${l}</button>`).join('')}</div>`;
  const cards = t.cards.length ? t.cards.map(g => tagRow('c', g)).join('')
    : '<div class="empty">No cards yet. Add your cards in Settings, or when you import a statement.</div>';
  const un = (label, amt, n) => n ? `<div class="line muted-line"><span>${label}</span><span>${money(amt)}</span></div>` : '';
  return `<header class="monthnav plain"><h1>Tags</h1></header>
  <div class="tags-top">${seg}</div>${tagMsg ? `<p class="warn" role="alert">${esc(tagMsg)}</p>` : ''}
  ${sugHtml}<div class="sec-head"><h2>Merchants</h2><span class="muted num-sm">${t.merchants.length}</span></div>${t.merchants.length > 1 ? `<div class="tags-top">${grp}</div>` : ''}
  <div class="group">${merchants}${un('Without a merchant', t.none.merchant, t.none.merchantN)}</div>
  <div class="sec-head"><h2>Cards</h2><span class="muted num-sm">${t.cards.length}</span></div>
  <div class="group">${cards}${un('Without a card', t.none.card, t.none.cardN)}</div>
  <p class="note">Spellings of the same shop are merged into one tag, and tags are grouped by the category you spend most in. Tap a name to see its purchases, or the pencil to rename it. Renaming a merchant to a name that already exists merges the two.</p>`;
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
  else if (a === 'tag-group') { tagGroup = t.dataset.v === 'amt' ? 'amt' : 'cat'; render(); }
  else if (a === 'tag-merge') { mergeTags(t.dataset.a, t.dataset.b); render(); }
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
