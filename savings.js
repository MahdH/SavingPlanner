'use strict';
/* Savings, "Total saved" page: what each goal and each account holds over all months, money spent out of a goal,
   and money moved between accounts. Loaded before app.js.
   Stored in the month of its date, so it syncs like everything else:
     month.spends[goalId] = [{ id, amt, account, date, exp?, label, note }]   exp: the expense it paid for
     month.transfers      = [{ id, amt, from, to, date, note }]               '' = money logged without an account */

const acctLabel = a => a || 'No account';
const isoShort = d => (d ? shortDate(d) + (d.slice(0, 4) !== String(new Date().getFullYear()) ? `, ${d.slice(0, 4)}` : '') : '');
function monthFor(k) {   // the month to store something in: this month and later start normally, older ones are plain history
  return S.months[k] || (k >= keyOf(new Date()) ? ensureMonth(k) : (S.months[k] = { income: {}, expenses: {}, plan: [], done: {} }));
}
const allSpends = () => Object.entries(S.months).flatMap(([k, m]) => Object.entries(m.spends || {}).flatMap(([goal, l]) => l.map(s => ({ ...s, k, goal }))));
const allTransfers = () => Object.entries(S.months).flatMap(([k, m]) => (m.transfers || []).map(t => ({ ...t, k })));
const byNewest = (a, b) => (b.date || b.k).localeCompare(a.date || a.k);
const expName = e => (e.merchant ? merchantLabel(e) : (e.note || 'Entry'));
function findExpense(id) { for (const m of Object.values(S.months)) for (const l of Object.values(m.expenses || {})) { const e = l.find(x => x.id === id); if (e) return e; } return null; }
const spendName = s => { const e = s.exp && findExpense(s.exp); return [e ? expName(e) : s.label, s.note].filter(Boolean).join(' · ') || 'Spent'; };
const goalNameOf = id => { const g = S.goals.find(x => x.id === id) || Object.values(S.months).flatMap(m => m.plan || []).find(x => x.id === id); return g ? g.name : 'savings'; };
// shown under an expense on the Month page when savings paid for it
function paidFromSavings(expId) { const n = [...new Set(allSpends().filter(s => s.exp === expId).map(s => goalNameOf(s.goal)))]; return n.length ? `From ${n.join(' and ')}` : ''; }

// how much of a month's expenses savings paid for (never more than the expense itself)
function savingsCovered(k) {
  const paid = new Map(); allSpends().forEach(s => { if (s.exp) paid.set(s.exp, (paid.get(s.exp) || 0) + (Number(s.amt) || 0)); });
  return round2(Object.values((S.months[k] || {}).expenses || {}).flat().reduce((a, e) => a + Math.max(0, Math.min(Number(e.amt) || 0, paid.get(e.id) || 0)), 0));
}
function savingsTotals() {
  const goals = new Map(), accts = new Map();
  const row = (id, name) => { let r = goals.get(id); if (!r) goals.set(id, r = { id, name, saved: 0, spent: 0, total: 0, accts: new Map() }); return r; };
  const add = (map, k, v) => map.set(k, round2((map.get(k) || 0) + v));
  S.goals.forEach(g => { row(g.id, g.name).total = Number(g.totalGoal) || 0; });
  for (const k of Object.keys(S.months).sort()) calc(k).plan.forEach(g => {
    const r = row(g.id, g.name); r.saved += g.moved; let logged = 0;
    g.deps.forEach(d => { const v = Number(d.amt) || 0; logged += v; add(accts, d.account || '', v); add(r.accts, d.account || '', v); });
    if (g.moved > logged + 0.005) { add(accts, '', g.moved - logged); add(r.accts, '', g.moved - logged); }   // months ticked off before deposits were logged
  });
  allSpends().forEach(s => { const r = row(s.goal, goalNameOf(s.goal)), v = Number(s.amt) || 0; r.spent += v; add(accts, s.account || '', -v); add(r.accts, s.account || '', -v); });
  allTransfers().forEach(t => { add(accts, t.from || '', -t.amt); add(accts, t.to || '', t.amt); });
  const list = [...goals.values()].map(r => ({ ...r, left: round2(r.saved - r.spent) })).filter(r => S.goals.some(g => g.id === r.id) || r.left);
  const extra = [...accts].filter(([a, v]) => !S.accounts.includes(a) && Math.abs(v) > 0.004);
  return { goals: list, accounts: [...S.accounts.map(a => [a, accts.get(a) || 0]), ...extra], all: round2(list.reduce((a, r) => a + r.left, 0)) };
}

/* ---------- account cards, styled after the real thing ---------- */
const W_MARK = '<svg viewBox="0 0 120 70" aria-hidden="true"><path d="M0 0h36v5H0zM46 0h36v5H46zM96 0h24v5H96zM8 4h20l20 46-10 20zM38 70l5-20 18-42 3 6zM54 4h20l20 46-10 20zM84 70l5-20 17-46h5z"/></svg>';
const BANKS = [   // [name test, look, mark]
  [/wealth ?simple|\bws\b/i, 'ws', W_MARK], [/\brbc\b|royal bank/i, 'rbc', '<b class="mk-box">RBC</b>'], [/\bbmo\b|bank of montreal/i, 'bmo', '<b>BMO</b><i class="mk-dot"></i>'],
  [/\btd\b|toronto.dominion/i, 'td', '<b class="mk-box">TD</b>'], [/scotia/i, 'scotia', '<b>Scotiabank</b>'], [/\bcibc\b/i, 'cibc', '<b>CIBC</b>'], [/tangerine/i, 'tang', '<b>Tangerine</b>'],
  [/simplii/i, 'simplii', '<b>simplii</b>'], [/\beq\b/i, 'eq', '<b>EQ Bank</b>'], [/questrade/i, 'td', '<b>Questrade</b>'], [/national bank|\bnbc\b/i, 'scotia', '<b>National Bank</b>'], [/desjardins/i, 'td', '<b>Desjardins</b>'],
  [/bitcoin|\bbtc\b|crypto|ethereum|\beth\b/i, 'btc', '<b class="mk-coin">₿</b>'],
];
const PLAIN_LOOKS = ['navy', 'plum', 'pine', 'steel'];
function bankLook(name, i) { const b = BANKS.find(([re]) => re.test(name)); return b ? { look: b[1], mark: b[2] } : { look: name ? PLAIN_LOOKS[i % PLAIN_LOOKS.length] : 'none', mark: '' }; }
const CHIP = '<svg class="bc-chip" viewBox="0 0 40 30" aria-hidden="true"><rect x=".5" y=".5" width="39" height="29" rx="5"/><path d="M0 10h13M0 20h13M27 10h13M27 20h13M13 0v30M27 0v30M13 8c4-3 10-3 14 0M13 22c4 3 10 3 14 0"/></svg>';
const TAP = '<svg class="bc-tap" viewBox="0 0 20 24" aria-hidden="true"><path d="M3 8c1.600 2.500 1.600 5.500 0 8M8 5c2.700 4.300 2.700 9.700 0 14M13 2c3.800 6 3.800 14 0 20"/></svg>';
function accountCards(accounts) {
  let plain = 0;
  return `<div class="bankcards">${accounts.map(([a, v]) => { const known = BANKS.some(([re]) => re.test(a)), b = bankLook(a, known || !a ? 0 : plain++);
    return `<button class="bankcard bc-${b.look}" data-sv="move" data-from="${esc(a)}" aria-label="${esc(acctLabel(a))}, ${money(v)}. Move money"><span class="bc-top"><span class="bc-name">${esc(acctLabel(a))}</span><span class="bc-mark">${b.mark}</span></span>
      <span class="bc-mid">${CHIP}${TAP}</span><span class="bc-amt">${money(v)}</span></button>`; }).join('')}</div>`;
}

const moreOpen = new Set();   // lists showing all their rows
function logList(key, rows, max) {
  const all = moreOpen.has(key), shown = all ? rows : rows.slice(0, max);
  return shown.join('') + (rows.length > max ? `<button class="btn ghost sm" data-sv="more" data-key="${esc(key)}">${all ? 'Show fewer' : `Show all ${rows.length}`}</button>` : '');
}
function totalsView() {
  const t = savingsTotals(), spends = allSpends().sort(byNewest), moves = allTransfers().sort(byNewest), spent = round2(t.goals.reduce((a, r) => a + r.spent, 0));
  const cards = t.goals.map(r => { const pct = r.total > 0 ? Math.max(0, Math.min(100, r.left / r.total * 100)) : 0, done = r.total > 0 && r.left >= r.total;
    const log = spends.filter(s => s.goal === r.id).map(s => `<button class="dep dep-btn" data-sv="spend" data-goal="${esc(s.goal)}" data-id="${esc(s.id)}" data-k="${s.k}" aria-label="Edit: ${esc(spendName(s))}, ${money(s.amt)}"><span class="dep-main"><b>${esc(spendName(s))}</b><small>${esc([isoShort(s.date), acctLabel(s.account)].filter(Boolean).join(' · '))}</small></span><span class="amt">-${money(s.amt)}</span></button>`);
    return `<article class="goal ${done ? 'done' : ''}" data-hue="${hueOf(r)}"><div class="goal-head">${goalBadge(r.name)}<div class="goal-id"><div class="goal-name">${esc(r.name)}</div>
      <div class="goal-sub">${r.spent ? `${money(r.saved)} saved, ${money(r.spent)} spent` : r.total > 0 ? `Goal ${money(r.total)}` : 'No overall goal set'}</div></div><b class="goal-amt">${money(r.left)}</b></div>
      ${r.total > 0 ? `<div class="prog"><div class="track"><i style="width:${pct}%"></i></div><div class="prog-l"><span><b>${Math.round(pct * 10) / 10}%</b> of ${money(r.total)}</span><span class="${done ? 'ok' : ''}">${done ? 'Goal reached' : `${money(r.total - r.left)} to go`}</span></div></div>` : ''}
      ${log.length ? `<div class="deps">${logList('g' + r.id, log, 3)}</div>` : ''}
      <div class="goal-foot"><button class="btn sm" data-sv="spend" data-goal="${esc(r.id)}">${ic('minus', 14)}Spend</button></div></article>`; }).join('');
  const mv = moves.map(m => `<button class="line mv-line" data-sv="move" data-id="${esc(m.id)}" data-k="${m.k}"><span class="mv-t"><span>${esc(acctLabel(m.from))} → ${esc(acctLabel(m.to))}</span><small>${esc([isoShort(m.date), m.note].filter(Boolean).join(' · '))}</small></span><b class="num-md">${money(m.amt)}</b></button>`);
  return `<section class="hero"><div class="label">Saved so far</div><div class="big">${money(t.all)}</div><div class="sub">${spent ? `After ${money(spent)} spent from savings` : 'Across all months, every goal'}</div></section>
  <div class="sec-head"><h2>By goal</h2></div>
  <div class="bento">${cards || '<div class="group empty span-all">No goals yet.</div>'}</div>
  <div class="sec-head has-btn"><h2>By account</h2>${t.accounts.length > 1 ? `<button class="btn sm" data-sv="move">${ic('shuffle', 14)}Move money</button>` : ''}</div>
  ${t.accounts.length ? accountCards(t.accounts) : '<section class="group"><div class="empty">No accounts yet. Add them in Settings.</div></section>'}
  ${mv.length ? `<div class="sec-head"><h2>Moved between accounts</h2></div><section class="group">${logList('moves', mv, 4)}</section>` : ''}
  <p class="note">Tap a card to move money out of it. Tap a spend or a move to change or remove it. Overall goals are set on the This month page, with the pencil.</p>`;
}

/* ---------- the two forms: spend from a goal, move between accounts ---------- */
let sd = null;   // the open form: { kind, goal, old: { id, k } | null, auto }
const sdEl = () => document.getElementById('savDialog');
const sdClose = () => { const d = sdEl(); if (d.open) d.close(); };
function acctChoices(sel, accounts) {
  const list = accounts.some(([a]) => a === sel) || sel == null ? accounts : [...accounts, [sel, 0]];
  return list.map(([a, v]) => `<option value="${esc(a)}" ${a === sel ? 'selected' : ''}>${esc(acctLabel(a))} (${money(v)})</option>`).join('');
}
function expenseChoices(k, sel) {
  const m = S.months[k], linked = new Set(allSpends().filter(s => s.id !== (sd.old && sd.old.id)).map(s => s.exp));
  const groups = Object.entries((m && m.expenses) || {}).filter(([, l]) => l.length).map(([cat, l]) => `<optgroup label="${esc(cat)}">${l.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(e =>
    `<option value="${esc(e.id)}" ${e.id === sel ? 'selected' : ''}>${esc(expName(e))}, ${money(e.amt)}${e.date ? `, ${esc(shortDate(e.date))}` : ''}${linked.has(e.id) ? ' (already linked)' : ''}</option>`).join('')}</optgroup>`).join('');
  const kept = sel && !Object.values((m && m.expenses) || {}).some(l => l.some(e => e.id === sel)) && findExpense(sel);   // linked to an expense of another month: keep the link
  return `<option value="">Not in the list</option>${kept ? `<option value="${esc(sel)}" selected>${esc(expName(kept))}, ${money(kept.amt)}</option>` : ''}${groups}`;
}
function sdOpen(kind, goal, id, k, from) {
  const t = savingsTotals(), src = id && (kind === 'spend' ? allSpends() : allTransfers()).find(x => x.id === id && x.k === k);
  sd = { kind, goal, old: src ? { id, k } : null };
  const date = src ? src.date : todayISO(), field = (l, h) => `<label class="sheet-field"><span>${l}</span>${h}</label>`, amt = `<input type="number" name="amt" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" value="${src ? src.amt : ''}" required>`;
  const dateF = `<input type="date" name="date" value="${esc(date)}" required>`;
  let title, body;
  if (kind === 'spend') {
    const r = t.goals.find(x => x.id === goal), best = r && [...r.accts].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
    title = `${src ? 'Spent' : 'Spend'} from ${goalNameOf(goal)}`;
    body = `<p class="sheet-note">${money(r ? r.left : 0)} saved in this goal</p>
      ${field('What was it for? Pick an expense from that month', `<select name="exp">${expenseChoices(date.slice(0, 7), src && src.exp)}</select>`)}
      <div class="sheet-two">${field('Amount', amt)}${field('Date', dateF)}</div>
      ${field('Taken from account', `<select name="acct">${acctChoices(src ? src.account || '' : best ? best[0] : undefined, t.accounts)}</select>`)}
      ${field('Note (optional)', `<input type="text" name="note" maxlength="120" autocomplete="off" value="${esc(src ? src.note || '' : '')}">`)}`;
  } else {
    const f = src ? src.from || '' : from != null ? from : (t.accounts.slice().sort((a, b) => b[1] - a[1])[0] || [''])[0], to = src ? src.to || '' : (t.accounts.find(([a]) => a !== f) || [''])[0];
    title = src ? 'Moved money' : 'Move money';
    body = `${field('From', `<select name="from">${acctChoices(f, t.accounts)}</select>`)}${field('To', `<select name="to">${acctChoices(to, t.accounts)}</select>`)}
      <div class="sheet-two">${field('Amount', amt)}${field('Date', dateF)}</div>${field('Note (optional)', `<input type="text" name="note" maxlength="120" autocomplete="off" value="${esc(src ? src.note || '' : '')}">`)}`;
  }
  sdEl().innerHTML = `<form class="sheet" data-sv-form><div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head"><h2 id="savDialogTitle">${esc(title)}</h2>${iconBtn('', 'x', 'Close', 'data-sv="close"')}</div>${body}
    <p class="warn" role="alert" hidden></p>
    <div class="btnrow"><button class="btn primary">${src ? 'Save' : kind === 'spend' ? 'Spend' : 'Move'}</button>${src ? '<button type="button" class="btn ghost danger" data-sv="remove">Remove</button>' : '<button type="button" class="btn ghost" data-sv="close">Cancel</button>'}</div></form>`;
  sdEl().showModal();
}
function sdTake() {   // take the edited one out; returns a function that puts it back
  if (!sd.old) return () => {};
  const { id, k } = sd.old, goal = sd.goal, kind = sd.kind, m = S.months[k], l = m && (kind === 'spend' ? (m.spends || {})[goal] : m.transfers), i = l ? l.findIndex(x => x.id === id) : -1;
  if (i < 0) return () => {};
  const [x] = l.splice(i, 1);
  return () => { sdPut(kind, goal, k, x); };
}
function sdPut(kind, goal, k, x) {
  const m = monthFor(k);
  if (kind === 'spend') { m.spends = m.spends || {}; (m.spends[goal] = m.spends[goal] || []).push(x); } else (m.transfers = m.transfers || []).push(x);
}
function sdSubmit(f) {
  const el = f.elements, amt = round2(parseFloat(el.amt.value)), date = el.date.value, warn = f.querySelector('.warn'), say = s => { warn.textContent = s; warn.hidden = false; };
  if (!(amt > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return say('Enter an amount and a date.');
  const x = { id: sd.old ? sd.old.id : uid(), amt, date, note: el.note.value.trim() };
  if (sd.kind === 'move') { x.from = el.from.value; x.to = el.to.value; if (x.from === x.to) return say('Choose two different accounts.'); }
  else { x.account = el.acct.value; const e = el.exp.value && findExpense(el.exp.value); if (e) { x.exp = e.id; x.label = expName(e); } }
  const back = sdTake(), t = savingsTotals();                       // balances without the one being edited
  const have = sd.kind === 'spend' ? (t.goals.find(r => r.id === sd.goal) || { left: 0 }).left : (t.accounts.find(([a]) => a === x.from) || [0, 0])[1];
  if (amt > have + 0.004 && !confirm(`${sd.kind === 'spend' ? goalNameOf(sd.goal) : acctLabel(x.from)} has ${money(have)}, less than ${money(amt)}. Save it anyway?`)) { back(); return; }
  sdPut(sd.kind, sd.goal, date.slice(0, 7), x); save(); sdClose(); render();
}
document.addEventListener('submit', e => { if (!e.target.matches('[data-sv-form]')) return; e.preventDefault(); sdSubmit(e.target); });
document.addEventListener('click', e => {
  if (e.target.id === 'savDialog') return sdClose();                 // tap the dimmed backdrop
  const t = e.target.closest && e.target.closest('[data-sv]'); if (!t) return;
  const a = t.dataset.sv, d = t.dataset;
  if (a === 'close') sdClose();
  else if (a === 'more') { moreOpen.has(d.key) ? moreOpen.delete(d.key) : moreOpen.add(d.key); render(); }
  else if (a === 'remove') { const back = sdTake(); save(); sdClose(); render(); showToast('Removed', () => { back(); save(); render(); }); }
  else sdOpen(a, d.goal, d.id, d.k, d.from);
});
document.addEventListener('change', e => {
  const f = e.target.form; if (!f || !f.matches('[data-sv-form]')) return;
  const el = f.elements;
  if (e.target.name === 'date' && el.exp && e.target.value) el.exp.innerHTML = expenseChoices(e.target.value.slice(0, 7), el.exp.value);
  if (e.target.name === 'exp') { const x = el.exp.value && findExpense(el.exp.value); if (x) { if (!el.amt.value || el.amt.value === sd.auto) el.amt.value = sd.auto = String(Math.abs(round2(Number(x.amt) || 0))); if (x.date) el.date.value = x.date; } }
});
