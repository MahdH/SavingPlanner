'use strict';
/* "Check categories": looks at what each expense is (its shop, or your note), and suggests the category it belongs in.
   Well-known shops are recognised on the device. Other shop names (only the names: no amounts, dates or notes) are
   sent to the AI, when it is available. Nothing moves until you confirm. Loaded before app.js. */

// what a shop is -> which of your categories fits that
const CAT_KINDS = {
  grocery: /grocer|supermarket/i, eat: /\beat|restaurant|dining|take ?out/i, transport: /transport|transit|\bcar\b|\bgas\b/i, fun: /entertain|\bfun\b|leisure/i,
  clothing: /cloth|apparel|fashion/i, home: /\bhome\b|applianc|furnit|household/i, trip: /\btrip|travel|vacation/i,
};
const SHOP_RULES = [   // first match wins; tested on the shop name in lower case without symbols
  ['eat', /\b(uber eats|doordash|skip ?the ?dishes|skipthedishes|mcdonalds|tim hortons|starbucks|subway restaurants?|burger king|wendys|wendy s|a w|kfc|popeyes|pizza|pizzeria|shawarma|sushi|ramen|chipotle|restaurants?|cafe|coffee|bistro|grill|diner|bakery|steakhouse|taco bell|five guys|harveys|harvey s|second cup|osmow s|osmows|dairy queen|pub|bubble tea|chatime)\b/],
  ['transport', /\b(uber|lyft|presto|ttc|go transit|metrolinx|petro canada|petrocan|esso|shell|husky|ultramar|pioneer gas|circle k gas|costco gas|parking|impark|green p|indigo park|407 etr|via rail|bike share)\b/],
  ['grocery', /\b(no frills|loblaws?|sobeys|freshco|food basics|farm boy|longos?|longo s|whole foods|real canadian superstore|superstore|zehrs|fortinos|valu mart|valumart|your independent grocer|t t supermarket|h mart|galleria supermarket|supermarket|grocer(y|ies)?|fresh market|fruit market|food market|safeway|save on foods|instacart|bulk barn|nations fresh|iqbal|adonis|costco)\b|^metro$|^metro (ontario|grocery)\b/],
  ['fun', /\b(netflix|spotify|disney plus|crave|cineplex|steam games|steampowered|playstation|nintendo|xbox|ticketmaster|youtube premium|prime video|imax|cinemas?)\b/],
  ['clothing', /\b(zara|h m|uniqlo|old navy|gap|winners|marshalls|lululemon|nike|adidas|simons|aritzia|sport chek|foot locker|aldo|mango)\b/],
  ['home', /\b(ikea|home depot|lowes|lowe s|rona|home hardware|structube|wayfair|homesense|leons|the brick)\b/],
  ['trip', /\b(airbnb|booking com|expedia|air canada|westjet|porter airlines|flair airlines|marriott|hilton|hotels?|hostel|motel)\b/],
];
function catByRule(name) {
  const s = canonTokens(normMerchant(name)).join(' '); if (!s) return null;
  const hit = SHOP_RULES.find(([, re]) => re.test(s)); if (!hit) return null;
  const c = S.categories.find(x => CAT_KINDS[hit[0]].test(x.name)); return c ? c.name : null;
}

let cc = null;   // the open check: { rows, busy, msg }
const isTransfer = s => /transfer|interac|e ?tfr|payroll/i.test(s);     // these can carry people's names: never sent
const ccName = e => (e.merchant ? merchantLabel(e) : String(e.note || '').trim());
const ccKey = (e, cat) => `${cat}|${e.merchant ? 'm' : 'n'}|${ccName(e).toLowerCase()}`;
function ccEach(fn) {   // every expense that can move: not the fixed ones set up in Settings
  const fixed = new Set(S.categories.filter(c => c.fixed).map(c => c.name));
  for (const [k, m] of Object.entries(S.months)) for (const [cat, list] of Object.entries(m.expenses || {})) if (!fixed.has(cat)) for (const e of list) if (!e.fixed && ccName(e)) fn(k, m, cat, e);
}
function ccGroups() {
  const g = new Map();
  ccEach((k, m, cat, e) => { const id = ccKey(e, cat); let x = g.get(id); if (!x) g.set(id, x = { id, name: ccName(e), shop: !!e.merchant, from: cat, n: 0, total: 0 }); x.n++; x.total = round2(x.total + (Number(e.amt) || 0)); });
  return [...g.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
}
async function ccOpen() {
  aiCloseReview();
  const me = cc = { rows: [], busy: true, msg: '' }, groups = ccGroups(), names = S.categories.map(c => c.name), rest = [];
  document.getElementById('aiReviewTitle').textContent = 'Check categories';
  ccRender(); document.getElementById('aiReview').showModal();
  const add = (g, to, sure) => { if (to && to !== g.from && names.includes(to)) me.rows.push({ ...g, to, include: sure, sure }); };
  for (const g of groups) { const to = catByRule(g.name); if (to) add(g, to, true); else if (g.shop && !isTransfer(g.name)) rest.push(g); }
  const ask = [...new Set(rest.map(g => g.name))].slice(0, 150);
  if (ask.length && aiReady()) {
    try {
      const j = await aiPost({ mode: 'categorize', names: ask, categories: names });
      const by = new Map(j.items.map(x => [ask[x.i], x]));
      for (const g of rest) { const x = by.get(g.name); if (x && x.category !== 'Other') add(g, x.category, x.confidence === 'high'); }
    } catch (e) { me.msg = `Only well-known shops were checked. ${['daily_cap', 'gemini_quota', 'not_signed_in'].includes(e.code) ? aiMessage(e) : "The AI couldn't check the others right now. Try again in a moment."}`; }
  } else if (ask.length) me.msg = 'Only well-known shops were checked. Sign in to the shared household to check the others with AI.';
  if (cc !== me || !document.getElementById('aiReview').open) return;   // closed, or replaced by an import, while waiting
  me.busy = false; ccRender();
}
function ccRender() {
  const body = document.getElementById('aiReviewBody'), foot = document.getElementById('aiReviewFoot'), st = body.scrollTop, close = '<button class="btn ghost" data-act="rv-close">Close</button>';
  if (cc.busy) { body.innerHTML = '<div class="empty" role="status">Checking your expenses…</div>'; foot.innerHTML = `<div class="rv-sum"></div>${close}`; return; }
  const inc = cc.rows.filter(r => r.include), n = inc.reduce((a, r) => a + r.n, 0);
  const opts = r => S.categories.map(c => `<option ${c.name === r.to ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  body.innerHTML = `${cc.msg ? `<p class="warn" role="status">${esc(cc.msg)}</p>` : ''}${cc.rows.length ? `<div class="rv-check">These look like they belong in another category, in any month. Untick any you want to leave.</div><section class="rv-month">${cc.rows.map((r, i) => `<div class="rv-row">
      <input type="checkbox" data-act="cc-inc" data-i="${i}" ${r.include ? 'checked' : ''} aria-label="Move ${esc(r.name)}">
      <div class="rv-f"><div class="cc-l1"><b>${esc(r.name)}</b><span>${r.n} expense${r.n === 1 ? '' : 's'} · ${money(r.total)}</span></div>
        <div class="rv-l2"><span class="rv-b">${esc(r.from)}</span><span aria-label="to">→</span><select data-act="cc-to" data-i="${i}" aria-label="New category for ${esc(r.name)}">${opts(r)}</select>${r.sure ? '' : '<span class="rv-b warn">Not sure</span>'}</div></div></div>`).join('')}</section>` : `<div class="empty">${cc.msg ? 'No well-known shop is in the wrong category.' : 'Every expense looks like it is in the right category.'}</div>`}`;
  body.scrollTop = st;
  foot.innerHTML = cc.rows.length ? `<div class="rv-sum"><b>${n} expense${n === 1 ? '' : 's'} to move</b></div>${close}<button class="btn primary" data-act="cc-apply" ${n ? '' : 'disabled'}>Move ${n}</button>` : `<div class="rv-sum"></div>${close}`;
}
function ccApply() {
  const to = new Map(cc.rows.filter(r => r.include && r.to !== r.from).map(r => [r.id, r.to])), moves = [];
  ccEach((k, m, cat, e) => { const t = to.get(ccKey(e, cat)); if (t) moves.push({ k, id: e.id, from: cat, to: t }); });
  const move = (k, id, from, dest) => { const x = S.months[k] && S.months[k].expenses, i = x && x[from] ? x[from].findIndex(e => e.id === id) : -1; if (i < 0) return; const [e] = x[from].splice(i, 1); (x[dest] = x[dest] || []).push(e); };
  moves.forEach(v => move(v.k, v.id, v.from, v.to)); save();
  cc = null; aiCloseReview(); render();
  if (moves.length) showToast(`Moved ${moves.length} expense${moves.length === 1 ? '' : 's'}`, () => { moves.slice().reverse().forEach(v => move(v.k, v.id, v.to, v.from)); save(); render(); });
}
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-act]'); if (!t) return;
  if (t.dataset.act === 'cc-open') ccOpen(); else if (t.dataset.act === 'cc-apply' && cc) ccApply();
});
document.addEventListener('change', e => {
  const t = e.target, r = cc && t.dataset && cc.rows[t.dataset.i]; if (!r) return;
  if (t.dataset.act === 'cc-inc') r.include = t.checked; else if (t.dataset.act === 'cc-to') { r.to = t.value; r.include = r.to !== r.from; r.sure = true; } else return;
  ccRender();
});
