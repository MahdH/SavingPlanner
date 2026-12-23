'use strict';
/* AI import: read statements and receipts with Gemini (through /api/extract), review the lines, then add them
   to the month each purchase belongs to. Loaded before app.js; it only uses app.js globals when called. */

const ai = { files: [], review: null, doneMsg: '', running: false, cardId: '', addingCard: undefined, hint: '' };   // cardId: the card chosen before uploading ('' none yet, 'none' = no card)
const AI_MAX_FILES = 10, AI_MAX_BYTES = 3 * 1024 * 1024;
const aiId = () => Math.random().toString(36).slice(2, 9);
const aiErr = (code, extra) => Object.assign(new Error(code), { code, extra });

const AI_MSG = {
  too_big: 'This file is over 3 MB. Use a smaller file or a screenshot.',
  bad_type: 'Use a PDF or an image (JPG, PNG or WebP).',
  bad_image: "Can't read this image. Try a PDF or a screenshot.",
  not_signed_in: 'Your session expired. Sign in again to use AI import.',
  not_set_up: "AI import isn't set up on this site yet.",
  server_fail: 'The server took too long or failed. Try a smaller file.',
  empty: 'No transactions were found in this file.',
};
function aiMessage(e) {
  if (!navigator.onLine) return "You're offline. Connect and try again.";
  if (e && e.fromServer && e.message) return e.detail ? `${e.message} (${e.detail})` : e.message;   // detail = what Google said, so a problem can be reported exactly
  if (e && e.code === 'dup') return `Same file as ${e.extra}. Skipped.`;
  if (e && AI_MSG[e.code]) return AI_MSG[e.code];
  if (e instanceof TypeError) return "Can't reach the server. Check your connection and try again.";
  return 'Something went wrong reading this file. Try again.';
}

/* ---------- the drop zone in Settings ---------- */
function aiReady() { return typeof cloud !== 'undefined' && cloud.on && typeof sb !== 'undefined' && sb; }
function aiCardName(id) { if (id === 'none') return 'No card'; const c = S.cards.find(x => x.id === id); return c ? c.name : ''; }
function aiPanel() {
  if (!aiReady()) return `<div class="dropzone off"><b>AI import needs your shared household</b><span>Sign in to the shared database first. It keeps the AI key safe on the server.</span></div>`;
  if (ai.cardId && ai.cardId !== 'none' && !S.cards.some(c => c.id === ai.cardId)) ai.cardId = '';   // the chosen card was removed
  if (ai.addingCard === undefined) ai.addingCard = S.cards.length === 0;
  const chip = (id, label) => `<button type="button" role="radio" aria-checked="${ai.cardId === id}" class="cp-chip" data-act="ai-card" data-id="${id}">${esc(label)}</button>`;
  const pick = `<div class="cardpick" role="radiogroup" aria-label="Which card are these files from?"><div class="cp-label">Which card are these from?</div>
      <div class="cp-chips">${S.cards.map(c => chip(c.id, c.name)).join('')}${chip('none', 'No card')}<button type="button" class="cp-chip add" data-act="ai-card-new" aria-expanded="${!!ai.addingCard}">${ic('plus', 14)}Add card</button></div>
      ${ai.addingCard ? `<form class="inline cp-add" data-act="ai-card-add"><input type="text" maxlength="40" placeholder="Card name, like Visa Blue" required aria-label="New card name"><button class="btn primary">Add</button></form>` : ''}
      ${ai.hint ? `<p class="warn" role="alert">${esc(ai.hint)}</p>` : ''}</div>`;
  const zone = !ai.cardId
    ? `<div class="dropzone locked" id="aiDrop" aria-disabled="true">${ic('upload', 24)}<b>Choose a card first</b><span>Pick which card the statement is from, then drop it here.</span><small>Tip: crop out your name, address and card number before uploading. Only the list of purchases is needed.</small></div>`
    : `<label class="dropzone" tabindex="0" id="aiDrop"><input type="file" accept="image/*,application/pdf" multiple hidden data-act="ai-files">
      ${ic('upload', 24)}<b>Drop statements or photos here</b><span>or tap to choose · added to <b>${esc(aiCardName(ai.cardId))}</b></span>
      <small>PDF or images, up to 2 pages each. Tip: crop out your name, address and card number first. Only the list of purchases is needed.</small></label>`;
  const list = ai.files.map(f => `<div class="aifile ${f.status}"><span class="aif-i">${f.status === 'done' ? ic('circle-check', 18) : f.status === 'error' ? ic('circle-alert', 18) : f.status === 'reading' ? '<span class="spin"></span>' : ic('file-text', 18)}</span>
    <span class="aif-n">${esc(f.name)}</span>${aiCardName(f.cardId) ? `<span class="rv-b card">${esc(aiCardName(f.cardId))}</span>` : ''}<span class="aif-s">${esc(f.status === 'queued' ? 'Waiting' : f.status === 'reading' ? 'Reading…' : f.msg)}</span>
    ${f.status === 'error' && f.file ? `<button class="btn ghost sm" data-act="ai-retry" data-id="${f.id}">Try again</button>` : ''}
    ${f.status !== 'reading' ? iconBtn('ai-remove', 'x', 'Remove file', `data-id="${f.id}"`) : ''}</div>`).join('');
  const pending = ai.files.filter(f => f.status === 'done' && !f.imported).length;
  return `${pick}${zone}
    ${list ? `<div class="group aifiles">${list}</div>` : ''}
    ${pending && !ai.running ? `<div class="btnrow"><button class="btn primary" data-act="ai-review">Review ${pending} file${pending === 1 ? '' : 's'}</button></div>` : ''}
    ${ai.doneMsg ? `<div class="notice ok-notice" role="status">${ic('circle-check', 18)}<div><b>Import finished</b><span>${esc(ai.doneMsg)}</span></div></div>` : ''}`;
}
const aiRender = () => { if (typeof tab !== 'undefined' && tab === 'settings' && screen === 'app') softRender(); };

/* ---------- preparing a file (photos are shrunk; nothing leaves the phone until the server call) ---------- */
function readAsBase64(blob) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('read')); r.readAsDataURL(blob); }); }
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
  let max = 2600, q = 0.85;
  for (let i = 0; i < 5; i++) {
    const sc = Math.min(1, max / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * sc)), h = Math.max(1, Math.round(bmp.height * sc));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= AI_MAX_BYTES * 0.9) return blob;
    max = Math.round(max * 0.75); q = Math.max(0.5, q - 0.08);
  }
  throw aiErr('too_big');
}
async function aiHash(s) {
  try { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  catch (e) { return s.length + ':' + s.slice(0, 64) + s.slice(-64); }
}
async function prepareFile(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    if (file.size > AI_MAX_BYTES) throw aiErr('too_big');
    const data = await readAsBase64(file); return { mime: 'application/pdf', data, hash: await aiHash(data) };
  }
  if (/^image\//.test(file.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    let blob; try { blob = await shrinkImage(file); } catch (e) { throw e && e.code ? e : aiErr('bad_image'); }
    const data = await readAsBase64(blob); return { mime: 'image/jpeg', data, hash: await aiHash(data) };
  }
  throw aiErr('bad_type');
}

/* ---------- the call to our server function ---------- */
async function aiPost(body) {
  let token = '';
  try { const s = await sb.auth.getSession(); token = s && s.data && s.data.session ? s.data.session.access_token : ''; } catch (e) { /* offline */ }
  if (!token) throw aiErr('not_signed_in');
  const r = await fetch('/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch (e) { /* not JSON: a platform error page */ }
  if (j && j.ok) return j;
  if (j && j.message) throw Object.assign(new Error(j.message), { fromServer: true, code: j.code, detail: j.detail });
  if (r.status === 404 || r.status === 405) throw aiErr('not_set_up');
  if (r.status === 413) throw aiErr('too_big');
  throw aiErr('server_fail');
}
async function aiExtract(prep) {
  const j = await aiPost({ mime: prep.mime, data: prep.data, categories: S.categories.map(c => c.name), today: todayISO() });
  if (!j.transactions.length) throw aiErr('empty');
  return j;
}

function aiAdd(list) {
  if (!aiReady()) return;
  if (!ai.cardId) { ai.hint = 'Choose which card these files are from first.'; render(); return; }
  ai.hint = ''; ai.doneMsg = '';
  for (const file of list) {
    if (ai.files.filter(f => f.status !== 'done' || !f.imported).length >= AI_MAX_FILES) break;
    if (ai.files.some(f => f.name === file.name && f.size === file.size && f.status !== 'error')) continue;
    ai.files.push({ id: aiId(), name: file.name, size: file.size, status: 'queued', msg: '', res: null, hash: '', file, cardId: ai.cardId });
  }
  aiRender(); aiRun();
}
async function aiRun() {
  if (ai.running) return; ai.running = true;
  try {
    for (const f of ai.files) {
      if (f.status !== 'queued') continue;
      f.status = 'reading'; f.msg = ''; aiRender();
      try {
        const prep = await prepareFile(f.file);
        const same = ai.files.find(o => o !== f && o.hash === prep.hash && o.status === 'done');
        if (same) throw aiErr('dup', same.name);
        f.hash = prep.hash; f.res = await aiExtract(prep); f.status = 'done';
        f.msg = `${f.res.transactions.length} line${f.res.transactions.length === 1 ? '' : 's'} found`;
      } catch (e) { f.status = 'error'; f.msg = aiMessage(e); }
      aiRender();
    }
  } finally { ai.running = false; }
  aiRender();
  if (ai.files.some(f => f.status === 'done' && !f.imported)) aiOpenReview();
}

/* ---------- the review ---------- */
const aiSigned = r => (r.type === 'refund' ? -1 : 1) * r.amount;
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
function aiExisting() {   // every purchase already in the app, with its spelling reduced to comparable words
  const out = [];
  for (const m of Object.values(S.months)) for (const [cat, list] of Object.entries(m.expenses || {})) for (const e of list) {
    if (!e.date) continue;
    out.push({ date: e.date, amt: Number(e.amt) || 0, toks: e.merchant ? canonTokens(merchantKeyOf(e)) : null, note: e.note || e.merchant || '', used: false });
  }
  return out;
}
/* Check every line against what is already in the app:
   - same shop, same amount, same date           -> "Already added": left out
   - same amount and date as an entry you typed by hand (no shop name), or the same shop and amount a day or two apart
     (purchase date against posting date)         -> "Maybe added": left out, tick it to keep it
   - a shop that already has a tag               -> takes that tag's name and its usual category */
function usualCat(tag) {   // the category this shop is (nearly) always in; 'Other' says nothing about the shop
  if (!tag || !tag.cat || tag.cat === 'Other' || !S.categories.some(c => c.name === tag.cat)) return '';
  return tag.cats[tag.cat] >= 0.8 * Object.values(tag.cats).reduce((a, b) => a + b, 0) ? tag.cat : '';
}
function aiCheckRows(rows) {
  const ex = aiExisting(), names = [];
  for (const r of rows) {
    r._t = canonTokens(normMerchant(r.merchant) || String(r.merchant).toLowerCase().trim());
    const tag = findTag(r.merchant);
    const usual = usualCat(tag), rule = catByRule(r.merchant);
    if (usual) r.category = usual; else if (rule) r.category = rule;      // where you keep this shop, then what a well-known shop is, then the AI's choice
    if (tag) { r.merchant = tag.name; r.tag = true; }
    else { const local = names.find(n => sameMerchant(n.t, r._t)); if (local) r.merchant = local.name; else names.push({ t: r._t, name: r.merchant }); }
  }
  const todo = rows.filter(r => r.importable), taken = [];
  const take = (r, test, kind, why) => {
    const hit = ex.find(e => !e.used && Math.abs(e.amt - aiSigned(r)) < 0.005 && test(e)) || taken.find(e => !e.used && e.fid !== r.fid && Math.abs(e.amt - aiSigned(r)) < 0.005 && test(e));
    if (!hit) return false; hit.used = true; r.dupe = kind; r.dupeWhy = why(hit); r.include = false; return true;
  };
  for (const r of todo) { r.dupe = ''; r.dupeWhy = ''; take(r, e => e.date === r.date && e.toks && sameMerchant(e.toks, r._t), 'dup', () => 'Same shop, amount and date as one you already have.'); }
  for (const r of todo) if (!r.dupe) take(r, e => e.date === r.date && !e.toks, 'maybe', e => `Same amount and date as "${e.note || 'an entry you added'}".`);
  for (const r of todo) if (!r.dupe) take(r, e => e.toks && sameMerchant(e.toks, r._t) && daysApart(e.date, r.date) <= 2, 'maybe', e => `Same shop and amount, ${Math.round(daysApart(e.date, r.date))} day${Math.round(daysApart(e.date, r.date)) === 1 ? '' : 's'} apart (purchase date against posting date).`);
  for (const r of todo) if (!r.dupe) taken.push({ date: r.date, amt: aiSigned(r), toks: r._t, fid: r.fid, used: false });   // an overlapping screenshot can repeat lines from an earlier file
  return rows;
}
function aiBuildReview() {
  const rv = { files: [], rows: [], busy: false }, today = todayISO();
  for (const f of ai.files.filter(x => x.status === 'done' && !x.imported)) {
    const doc = f.res.document;
    rv.files.push({ fid: f.id, name: f.name, doc, cardId: f.cardId });
    for (const t of f.res.transactions) {
      const importable = t.type === 'expense' || t.type === 'refund' || t.type === 'fee';
      rv.rows.push({ id: aiId(), fid: f.id, date: t.date || doc.periodEnd || today, dateGuess: !t.date, merchant: t.merchant, description: t.description, amount: t.amount,
        type: t.type, category: t.category, confidence: t.confidence, importable, include: importable && t.type !== 'fee', dupe: '', dupeWhy: '', tag: false });
    }
  }
  aiCheckRows(rv.rows);
  return rv;
}
function aiOpenReview() {
  const rv = aiBuildReview(); if (!rv.files.length) return;
  cc = null; document.getElementById('aiReviewTitle').textContent = 'Review import';
  ai.review = rv; aiRenderReview();
  const d = document.getElementById('aiReview'); if (d && !d.open) d.showModal();
}
function aiCloseReview() { const d = document.getElementById('aiReview'); if (d && d.open) d.close(); ai.review = null; }
const aiFileReady = f => f.cardId === 'none' || (f.cardId && S.cards.some(c => c.id === f.cardId));

function aiRenderReview() {
  const rv = ai.review, body = document.getElementById('aiReviewBody'), foot = document.getElementById('aiReviewFoot'); if (!rv || !body) return;
  const st = body.scrollTop, cats = S.categories.map(c => c.name);
  const catOpts = cur => (cats.includes(cur) ? cats : [...cats, cur]).map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const files = rv.files.map(f => {
    const rows = rv.rows.filter(r => r.fid === f.fid && r.type === 'expense'), found = r2(rows.reduce((a, r) => a + r.amount, 0)), tot = f.doc.statementTotal;
    const check = tot ? `<div class="rv-check ${Math.abs(tot - found) > 0.01 ? 'diff' : ''}">Statement total ${money(tot)} · purchases read ${money(found)}${Math.abs(tot - found) > 0.01 ? `. Difference ${money(r2(tot - found))}: check for missing or extra lines.` : '. Matches.'}</div>` : '';
    return `<section class="rv-file"><div class="rv-fh"><span class="rv-fn">${ic('file-text', 16)}${esc(f.name)}</span>
      <select data-act="rv-card" data-fid="${f.fid}" class="${aiFileReady(f) ? '' : 'need'}" aria-label="Card for ${esc(f.name)}">${aiFileReady(f) ? '' : '<option value="">Choose card…</option>'}${S.cards.map(c => `<option value="${c.id}" ${f.cardId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="none" ${f.cardId === 'none' ? 'selected' : ''}>No card</option></select></div>
      ${check}</section>`;
  }).join('');
  const importable = rv.rows.filter(r => r.importable), months = {};
  importable.forEach(r => { (months[r.date.slice(0, 7)] = months[r.date.slice(0, 7)] || []).push(r); });
  const cardName = fid => { const f = rv.files.find(x => x.fid === fid); const c = f && S.cards.find(x => x.id === f.cardId); return c ? c.name : ''; };
  const monthHtml = Object.keys(months).sort().map(k => {
    const rows = months[k].sort((a, b) => a.date.localeCompare(b.date)), inc = rows.filter(r => r.include), sum = r2(inc.reduce((a, r) => a + aiSigned(r), 0)), pick = rows.filter(r => !r.dupe);
    return `<section class="rv-month"><label class="rv-mh"><input type="checkbox" data-act="rv-month" data-key="${k}" data-some="${pick.some(r => r.include) && !pick.every(r => r.include) ? 1 : 0}" ${pick.length && pick.every(r => r.include) ? 'checked' : ''} aria-label="Select all in ${monthName(k)}"><b>${monthName(k)}</b><span>${inc.length} of ${rows.length} lines · ${money(sum)}</span></label>
      ${rows.map(r => `<div class="rv-row${r.dupe ? ' dupe' : ''}${r.confidence === 'low' || r.dateGuess ? ' low' : ''}">
        <input type="checkbox" data-act="rv-inc" data-id="${r.id}" ${r.include ? 'checked' : ''} aria-label="Include ${esc(r.merchant)}">
        <div class="rv-f"><div class="rv-l1"><input type="text" class="rv-merch" list="merchantList" value="${esc(r.merchant)}" data-act="rv-merchant" data-id="${r.id}" aria-label="Merchant"><input type="number" step="0.01" min="0" class="rv-amt" value="${r.amount}" data-act="rv-amount" data-id="${r.id}" aria-label="Amount"></div>
          <div class="rv-l2"><input type="date" class="rv-date" value="${r.date}" data-act="rv-date" data-id="${r.id}" aria-label="Date"><select data-act="rv-cat" data-id="${r.id}" aria-label="Category">${catOpts(r.category)}</select>
            ${r.dupe === 'dup' ? `<span class="rv-b" title="${esc(r.dupeWhy)}">Already added</span>` : r.dupe ? `<span class="rv-b warn" title="${esc(r.dupeWhy)}">Maybe added</span>` : ''}${r.tag && !r.dupe ? '<span class="rv-b tag">Existing tag</span>' : ''}${r.type === 'refund' ? '<span class="rv-b">Refund</span>' : ''}${r.type === 'fee' ? '<span class="rv-b">Fee</span>' : ''}${r.dateGuess ? '<span class="rv-b warn">Check date</span>' : r.confidence === 'low' ? '<span class="rv-b warn">Check</span>' : ''}${cardName(r.fid) ? `<span class="rv-b card">${esc(cardName(r.fid))}</span>` : ''}</div></div></div>`).join('')}</section>`;
  }).join('');
  const skipped = rv.rows.filter(r => !r.importable);
  const skippedHtml = skipped.length ? `<details class="rv-skipped"><summary>Skipped: ${skipped.length} line${skipped.length === 1 ? '' : 's'} (payments, transfers, income)</summary>${skipped.map(r => `<div class="rv-sk"><span>${esc(r.date)} · ${esc(r.merchant)}</span><span>${esc(r.type)} · ${money(r.amount)}</span></div>`).join('')}</details>` : '';
  const nDup = importable.filter(r => r.dupe === 'dup').length, nMaybe = importable.filter(r => r.dupe === 'maybe').length, nTag = importable.filter(r => r.tag).length;
  const info = nDup + nMaybe + nTag ? `<div class="rv-check">${[nDup ? `${nDup} already added, left out` : '', nMaybe ? `${nMaybe} maybe added (tick to keep)` : '', nTag ? `${nTag} matched an existing tag` : ''].filter(Boolean).join(' · ')}</div>` : '';
  body.innerHTML = `${files}${info}${monthHtml || '<div class="empty">No purchases found in these files.</div>'}${skippedHtml}`;
  body.querySelectorAll('.rv-mh input[data-some="1"]').forEach(el => { el.indeterminate = true; });   // some lines of the month are ticked
  body.scrollTop = st;
  aiRenderFoot();
}
function aiRenderFoot() {
  const rv = ai.review, foot = document.getElementById('aiReviewFoot'); if (!rv || !foot) return;
  const inc = rv.rows.filter(r => r.importable && r.include), sum = r2(inc.reduce((a, r) => a + aiSigned(r), 0)), mset = new Set(inc.map(r => r.date.slice(0, 7)));
  const notReady = rv.files.filter(f => inc.some(r => r.fid === f.fid) && !aiFileReady(f));
  foot.innerHTML = `<div class="rv-sum"><b>${inc.length} line${inc.length === 1 ? '' : 's'} · ${money(sum)}</b><span>${notReady.length ? 'Choose a card for each file' : `${mset.size} month${mset.size === 1 ? '' : 's'}`}</span></div>
    <button class="btn ghost" data-act="rv-close">Cancel</button><button class="btn primary" data-act="rv-import" ${inc.length && !notReady.length && !rv.busy ? '' : 'disabled'}>Import ${inc.length}</button>`;
}

/* ---------- adding the reviewed lines to the right months ---------- */
function aiApply() {
  const rv = ai.review; if (!rv || rv.busy) return; rv.busy = true;
  const cardFor = {};
  for (const f of rv.files) cardFor[f.fid] = f.cardId === 'none' ? '' : f.cardId;
  const nowKey = keyOf(new Date()), perMonth = {};
  for (const r of rv.rows) {
    if (!r.importable || !r.include) continue;
    const k = r.date.slice(0, 7);
    let m = S.months[k];
    if (!m) m = k >= nowKey ? ensureMonth(k) : (S.months[k] = { income: {}, expenses: {}, plan: [], done: {} });   // this month and later start like any new month; older ones are history
    const list = m.expenses[r.category] = m.expenses[r.category] || [];
    list.push({ id: uid(), amt: round2(aiSigned(r)), note: r.description && r.description !== r.merchant ? r.description : '', date: r.date, merchant: r.merchant, card: cardFor[r.fid] || '' });
    perMonth[k] = (perMonth[k] || 0) + 1;
  }
  save();
  const parts = Object.keys(perMonth).sort().map(k => `${monthName(k)} (${perMonth[k]})`), n = Object.values(perMonth).reduce((a, b) => a + b, 0);
  const used = new Set(rv.files.map(f => f.fid)); ai.files = ai.files.filter(f => !used.has(f.id));
  ai.doneMsg = n ? `Added ${n} line${n === 1 ? '' : 's'}: ${parts.join(', ')}.` : 'Nothing was selected, so nothing was added.';
  aiCloseReview(); render();
}

/* ---------- events ---------- */
const aiHasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
document.addEventListener('dragover', e => { if (!aiHasFiles(e)) return; e.preventDefault(); const z = e.target.closest && e.target.closest('.dropzone:not(.off):not(.locked)'); if (z) z.classList.add('over'); });
document.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('.dropzone'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); });
document.addEventListener('drop', e => {
  if (!aiHasFiles(e)) return; e.preventDefault();
  const z = e.target.closest && e.target.closest('.dropzone:not(.off)'); if (z) { z.classList.remove('over'); aiAdd([...e.dataTransfer.files]); }   // aiAdd asks for a card first when none is chosen
});
document.addEventListener('keydown', e => {
  const z = e.target.closest && e.target.closest('#aiDrop');
  if (z && z === e.target && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); z.querySelector('input').click(); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest && e.target.closest('form[data-act="ai-card-add"]'); if (!f) return;
  e.preventDefault();
  const name = f.querySelector('input').value.replace(/\s+/g, ' ').trim().slice(0, 40); if (!name) return;
  let c = S.cards.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!c) { c = { id: uid(), name }; S.cards.push(c); save(); }
  ai.cardId = c.id; ai.addingCard = false; ai.hint = ''; render();
});
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act, f = ai.files.find(x => x.id === t.dataset.id);
  if (a === 'ai-retry' && f) { f.status = 'queued'; f.msg = ''; aiRender(); aiRun(); }
  else if (a === 'ai-card') { ai.cardId = t.dataset.id; ai.hint = ''; ai.addingCard = false; render(); }
  else if (a === 'ai-card-new') { ai.addingCard = !ai.addingCard; if (ai.addingCard) focusAfterRender = '.cp-add input'; render(); }
  else if (a === 'ai-remove') { ai.files = ai.files.filter(x => x.id !== t.dataset.id); aiRender(); }
  else if (a === 'ai-review') aiOpenReview();
  else if (a === 'rv-close') aiCloseReview();
  else if (a === 'rv-import') aiApply();
});
document.addEventListener('change', e => {
  const t = e.target, a = t.dataset && t.dataset.act; if (!a) return;
  if (a === 'ai-files') { aiAdd([...t.files]); t.value = ''; return; }
  const rv = ai.review; if (!rv || !a.startsWith('rv-')) return;
  const row = rv.rows.find(r => r.id === t.dataset.id), file = rv.files.find(x => x.fid === t.dataset.fid);
  if (a === 'rv-inc' && row) { row.include = t.checked; aiRenderReview(); }
  else if (a === 'rv-month') { rv.rows.filter(r => r.importable && r.date.slice(0, 7) === t.dataset.key && !r.dupe).forEach(r => { r.include = t.checked; }); aiRenderReview(); }
  else if (a === 'rv-merchant' && row) { row.merchant = t.value.trim().slice(0, 60) || row.merchant; const g = findTag(row.merchant); row.tag = !!g; if (g) row.merchant = g.name; aiRenderReview(); }
  else if (a === 'rv-amount' && row) { const v = Math.abs(parseFloat(t.value)); if (v > 0) row.amount = r2(v); else t.value = row.amount; aiRenderFoot(); }
  else if (a === 'rv-cat' && row) { row.category = t.value; }
  else if (a === 'rv-date' && row) { if (/^\d{4}-\d{2}-\d{2}$/.test(t.value)) { row.date = t.value; row.dateGuess = false; } aiRenderReview(); }
  else if (a === 'rv-card' && file) { file.cardId = t.value; aiRenderReview(); }
});
document.getElementById('aiReview').addEventListener('click', e => { if (e.target === e.currentTarget) aiCloseReview(); });   // tap the dimmed backdrop
document.getElementById('aiReview').addEventListener('cancel', () => { ai.review = null; });                                      // Esc
