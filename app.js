'use strict';
/* Saving Planner — data lives in localStorage on this device. */

const STORE_KEY = 'savingplanner.v1';
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---------- state ---------- */
function defaultState() {
  const d = {
    settings: { currency: '$', notify: true, midDay: 15, theme: 'light' }, // theme: light | dark | auto (this device only)
    sources: ['Maedeh', 'Mahdi', 'Other'],
    categories: [
      { name: 'Rent', fixed: true, fixedItems: [{ id: 'fx-rent', name: 'Rent', amt: 1600 }] },
      { name: 'Trip' }, { name: 'Grocery' }, { name: 'Transportation' },
      { name: 'Entertainment' }, { name: 'Eat out' }, { name: 'Clothing' },
      { name: 'Home Appliance' }, { name: 'Other' },
    ],
    accounts: ['Savings account', 'TFSA', 'RRSP', 'Bitcoin'], // where savings can go; edited in Settings
    cards: [],          // credit cards: { id, name, last4? }; a purchase can be tagged with one
    merchantNames: {},  // names you gave merchants on the Tags page: normalised statement name -> your name
    goals: [{ id: uid(), name: 'Home saving', pct: 17, account: '', hue: Math.floor(Math.random() * 5) }], // template for new months
    months: {},
    notified: {},
  };
  normCats(d.categories); return d;
}
/* ---------- card colours: random, but stored so they stay put (0 peach, 1 mint, 2 rose, 3 sky, 4 violet) ---------- */
function randomPerm(n = 5) { const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
// give goals that have no colour a random one, different from the others (all of them when force is true)
function assignGoalHues(goals, force) {
  const used = new Set(force ? [] : goals.filter(g => Number.isInteger(g.hue)).map(g => g.hue));
  const free = randomPerm().filter(h => !used.has(h)); let changed = false;
  goals.forEach(g => { if (force || !Number.isInteger(g.hue)) { g.hue = free.length ? free.shift() : Math.floor(Math.random() * 5); changed = true; } });
  return changed;
}
/* Fixed expenses live under a category: c.fixedItems = [{ id, name, amt }], added to every new month. Older saves had one "auto" amount per fixed category. */
function normCats(cats) {
  let changed = false;
  (cats || []).forEach(c => {
    if (!Array.isArray(c.fixedItems)) { c.fixedItems = []; if (c.fixed && c.auto > 0) c.fixedItems.push({ id: 'fx-' + String(c.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: c.name, amt: Number(c.auto) }); changed = true; }
    if ('auto' in c) { delete c.auto; changed = true; }
  });
  return changed;
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.months) {
      const st = Object.assign(defaultState(), s);
      let changed = assignGoalHues(st.goals || []);
      if (normCats(st.categories)) changed = true;
      if (normGoals(st.goals)) changed = true;
      if (!Array.isArray(st.settings.hueOrder) || st.settings.hueOrder.length !== 5) { st.settings.hueOrder = randomPerm(); changed = true; }
      if (changed) { try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ } }   // keep the colours it picked
      return st;
    }
  } catch (e) { /* ignore */ }
  return defaultState();
}
let S = load();
const save = () => {
  if (typeof invalidateTags === 'function') invalidateTags();
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* ignore */ }
  if (typeof schedulePush === 'function') schedulePush();
};

/* ---------- theme ---------- */
function applyTheme() {
  const t = ['light', 'dark', 'auto'].includes(S.settings && S.settings.theme) ? S.settings.theme : 'light';
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  const root = document.documentElement;
  root.dataset.theme = t; root.style.colorScheme = t === 'auto' ? 'light dark' : t;
  const m = document.getElementById('themecolor'); if (m) m.content = dark ? '#111214' : '#f1f2f4';
}
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch (e) { /* old browsers */ }

/* ---------- helpers ---------- */
const pad = n => String(n).padStart(2, '0');
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const parseKey = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1); };
const shiftKey = (k, n) => { const d = parseKey(k); d.setMonth(d.getMonth() + n); return keyOf(d); };
const monthName = k => parseKey(k).toLocaleString(undefined, { month: 'long', year: 'numeric' });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = arr => arr.reduce((a, b) => a + (Number(b.amt) || 0), 0);
const round2 = n => Math.round(n * 100) / 100;
function money(n) {
  const v = round2(n);
  const s = Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return (v < 0 ? '-' : '') + S.settings.currency + s;
}
const cls = n => (n < 0 ? 'neg' : n > 0 ? 'pos' : '');

function ensureMonth(k) {
  if (S.months[k]) return S.months[k];
  const m = { income: {}, expenses: {}, plan: S.goals.map(g => ({ ...g })), done: {} };
  S.categories.forEach(c => { const items = (c.fixedItems || []).filter(f => Number(f.amt) > 0); if (items.length) m.expenses[c.name] = items.map(f => ({ id: uid(), amt: Number(f.amt), note: f.name || 'Fixed', fixed: true })); });
  S.months[k] = m;
  return m;
}

/* ---------- calculations ---------- */
function calc(k) {
  const m = S.months[k] || { income: {}, expenses: {}, plan: S.goals, done: {}, deposits: {} };
  const income = Object.values(m.income).reduce((a, l) => a + sum(l), 0);
  const expenses = Object.values(m.expenses).reduce((a, l) => a + sum(l), 0);
  // a goal's target for the month is a % of that month's income
  const plan = (m.plan || []).map(g => {
    const amount = g.mode === 'amt' ? round2(Number(g.fixedAmt) || 0) : round2(income * (Number(g.pct) || 0) / 100);
    const deps = (m.deposits && m.deposits[g.id]) || [];
    const legacy = !deps.length && m.done && m.done[g.id];            // months saved before deposits existed
    const moved = deps.length ? round2(sum(deps)) : (legacy ? amount : 0);
    return { ...g, amount, deps, moved, remaining: Math.max(0, round2(amount - moved)), done: amount > 0 && moved >= amount - 0.005 };
  });
  const planned = plan.reduce((a, g) => a + g.amount, 0);
  const pctTotal = income > 0 ? Math.round(planned / income * 1000) / 10 : 0;
  const saved = plan.reduce((a, g) => a + g.moved, 0);
  return { income, expenses, balance: income - expenses, plan, planned, pctTotal, saved, toMove: Math.max(0, round2(planned - saved)), afterSavings: income - expenses - planned };
}

/* ---------- ui state ---------- */
let tab = 'month';
let cur = keyOf(new Date());
const open = new Set();
let focusAfterRender = null;  // selector to focus once the next render is done
const editing = new Set();   // goal cards in edit mode
const addingDep = new Set(); // goal cards with the deposit form open
const $app = document.getElementById('app');

/* ---------- reminders ---------- */
function daysInMonth(d) { return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }
function reminderState(now = new Date()) {
  const k = keyOf(now), day = now.getDate(), last = daysInMonth(now);
  const m = S.months[k];
  const c = calc(k);
  const pending = c.plan.filter(g => !g.done);
  if (!S.goals.length && !(m && m.plan.length)) return null;
  if (day >= last - 2 && pending.length) return { id: `${k}-end`, k, kind: 'end', title: 'End-of-month savings', body: `Time to move your savings: ${pending.map(g => `${g.name} ${money(g.remaining)} left`).join(', ')}.` };
  if (day >= (S.settings.midDay || 15) && pending.length) return { id: `${k}-mid`, k, kind: 'mid', title: 'Mid-month savings check-in', body: `${c.plan.length - pending.length}/${c.plan.length} savings moved so far. Still to move: ${pending.map(g => `${g.name} ${money(g.remaining)}`).join(', ')}.` };
  return null;
}
async function maybeNotify() {
  const r = reminderState();
  if (!r || !S.settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (S.notified[r.id]) return;
  S.notified[r.id] = true; save();
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(r.title, { body: r.body, icon: 'icons/icon.svg', tag: r.id });
    else new Notification(r.title, { body: r.body });
  } catch (e) { /* ignore */ }
}


/* ---------- shared database (Supabase) ---------- */
const SB_KEY = 'savingplanner.sb', CLOUD_KEY = 'savingplanner.cloud', LOCAL_ONLY_KEY = 'savingplanner.localonly';
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
function sbConfig() {
  const clean = c => c && c.url && c.anonKey ? { url: c.url.trim().replace(/\/(rest|auth)\/v1.*$/, '').replace(/\/+$/, ''), anonKey: c.anonKey.trim() } : null;
  try { const l = clean(JSON.parse(lsGet(SB_KEY))); if (l) return l; } catch (e) { /* ignore */ }
  return clean(window.SP_CONFIG);
}
let sb = null, channel = null, pushTimer = null, pushing = false;
const cloud = { on: false, hid: null, name: '', code: '', email: '', status: '' };
const synced = { config: '', months: {} };
let cfgHueAssigned = false;   // true when goals from the household had no colour and we picked one
let screen = 'app', authMode = 'signin', msg = '', connectKind = 'server', authEmail = '';   // authEmail: kept so a failed sign-in does not clear it

/* ---------- connection problems: offline, database down, expired session ---------- */
const net = { problem: null, recovered: false, retryDelay: 10000 };   // problem: null | 'offline' | 'server' | 'auth'
const SYNCED_KEY = 'savingplanner.synced';
let snapshotKnown = false;   // true once we know which months were last in sync, so unsynced edits are never overwritten
const NET_RE = /failed to fetch|networkerror|load failed|network request failed|fetch failed|timed? ?out|bad gateway|service unavailable|gateway|upstream|econn|enotfound|err_internet/i;
function isConnectivityError(e) {
  const m = String((e && (e.message || e.error_description)) || e || ''), st = Number(e && (e.status || e.statusCode)) || 0;
  return !navigator.onLine || NET_RE.test(m) || st >= 500;
}
function classifyError(e) {
  if (!navigator.onLine) return 'offline';
  const m = String((e && (e.message || e.error_description)) || e || ''), st = Number(e && (e.status || e.statusCode)) || 0;
  if (st === 401 || /jwt|token.*expired|refresh token|not authenticated|not signed in/i.test(m)) return 'auth';
  return 'server';
}
// message for sign-in / household forms: a plain explanation for connection trouble, the server's own text otherwise
function friendlyError(e, fallback) {
  if (!navigator.onLine) return "You're offline. Check your internet connection and try again.";
  if (isConnectivityError(e)) return "Can't reach the shared database right now. Try again in a moment.";
  return String((e && e.message) || fallback || 'Something went wrong.');
}
function isDirtyMonth(k) {
  const m = S.months[k]; if (!m) return false;
  const j = JSON.stringify(m);
  if (j === synced.months[k]) return false;
  return !(synced.months[k] === undefined && isPristine(m));
}
function pendingCount() {
  if (!cloud.on) return 0;
  let n = synced.config !== '' && JSON.stringify(configOf()) !== synced.config ? 1 : 0;
  Object.keys(S.months).forEach(k => { if (isDirtyMonth(k)) n++; });
  return n;
}
function saveSynced() { lsSet(SYNCED_KEY, JSON.stringify({ hid: cloud.hid, config: synced.config, months: synced.months })); }
function loadSynced() {
  try { const d = JSON.parse(lsGet(SYNCED_KEY)); if (d && d.hid && d.hid === cloud.hid) { synced.config = d.config || ''; synced.months = d.months || {}; snapshotKnown = true; return true; } } catch (e) { /* ignore */ }
  return false;
}
function setProblem(kind) { net.problem = kind; net.recovered = false; renderNetBar(); }
function clearProblem() {
  net.retryDelay = 10000;
  if (!net.problem) return;
  net.problem = null; net.recovered = true; renderNetBar();
  setTimeout(() => { net.recovered = false; renderNetBar(); }, 3500);
}
function statusFor(kind) { return kind === 'offline' ? 'Offline: changes saved on this device' : kind === 'auth' ? 'Session expired: sign in again' : "Can't reach the database: will retry"; }
function renderNetBar() {
  const el = document.getElementById('netbar'); if (!el) return;
  const kind = cloud.on && screen === 'app' ? (!navigator.onLine ? 'offline' : net.problem) : null;
  if (!kind && !(cloud.on && screen === 'app' && net.recovered)) { el.hidden = true; el.innerHTML = ''; return; }
  const n = pendingCount(), waiting = n ? `${n} change${n === 1 ? '' : 's'} saved on this device.` : 'Changes are saved on this device.';
  let tone = 'warn', icon = 'cloud-off', title, body, btn = '';
  if (!kind) { tone = 'ok'; icon = 'circle-check'; title = 'Back online'; body = 'Everything is synced.'; }
  else if (kind === 'offline') { icon = 'wifi-off'; title = "You're offline"; body = `You can keep using the app. ${waiting} They sync when you reconnect.`; }
  else if (kind === 'auth') { icon = 'circle-alert'; title = 'Your session expired'; body = `${waiting} Sign in again to keep syncing.`; btn = '<button class="btn sm" data-act="net-signin">Sign in</button>'; }
  else { title = "Can't reach the shared database"; body = `You can keep using the app. ${waiting} They sync once it's back.`; btn = `<button class="btn sm" data-act="net-retry">${ic('refresh-cw', 14)}Try again</button>`; }
  el.hidden = false;
  el.innerHTML = `<div class="netbar-in ${tone}" data-kind="${kind || 'recovered'}">${ic(icon, 18)}<div class="netbar-t"><b>${esc(title)}</b><span>${esc(body)}</span></div>${btn}</div>`;
}
// push what is waiting, then pull the latest, in that order so offline edits are never overwritten
async function syncAll() {
  if (!cloud.on) return false;
  try {
    if (!(await pushNow())) return false;
    await pull(); clearProblem(); setStatus('Synced ✓'); return true;
  } catch (e) { const k = classifyError(e); setProblem(k); setStatus(statusFor(k)); return false; }
}
async function retryNow() {
  setStatus('Syncing…');
  if (await syncAll()) { subscribe(); softRender(); }
}

function isPristine(m) {
  return !Object.values(m.income || {}).some(l => l.length) && !(m.done && Object.values(m.done).some(Boolean)) && !(m.deposits && Object.values(m.deposits).some(l => l.length)) && !Object.values(m.spends || {}).some(l => l.length) && !(m.transfers || []).length &&
    Object.values(m.expenses || {}).every(l => l.every(e => e.note === 'Recurring'));
}
const configOf = () => ({ sources: S.sources, categories: S.categories, goals: S.goals, accounts: S.accounts, cards: S.cards, merchantNames: S.merchantNames, currency: S.settings.currency, midDay: S.settings.midDay });
function applyConfig(c) {
  if (!c || typeof c !== 'object') return;
  if (c.sources) S.sources = c.sources;
  if (c.categories) { S.categories = c.categories; normCats(S.categories); }
  if (c.goals) { S.goals = c.goals; if (assignGoalHues(S.goals)) cfgHueAssigned = true; if (normGoals(S.goals)) cfgHueAssigned = true; }
  if (c.accounts) S.accounts = c.accounts;
  if (c.cards) S.cards = c.cards;
  if (c.merchantNames) S.merchantNames = c.merchantNames;
  if (c.currency) S.settings.currency = c.currency;
  if (c.midDay) S.settings.midDay = c.midDay;
}
function setStatus(t) { cloud.status = t; const el = document.getElementById('syncstatus'); if (el) el.textContent = t; }
function softRender() {
  const a = document.activeElement;
  if (a && a.closest && a.closest('#app') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { setTimeout(softRender, 1500); return; }
  render();
}
/* ---------- Add goal dialog: centred modal on desktop, bottom sheet on phones (see styles.css) ---------- */
function openGoalDialog() { const d = document.getElementById('goalDialog'); if (d && !d.open) { d.showModal(); const i = d.querySelector('input'); if (i) i.focus(); } }
function closeGoalDialog() { const d = document.getElementById('goalDialog'); if (d && d.open) d.close(); }
document.getElementById('goalDialog').addEventListener('close', e => { const f = e.target.querySelector('form'); f.reset(); syncGoalMode(f); });
function syncGoalMode(f) {
  const amt = f.elements.gmode.value === 'amt', v = f.elements.gval;
  v.max = amt ? '' : '100'; v.step = amt ? '0.01' : '0.5'; v.placeholder = amt ? '500' : '17';
  document.getElementById('gvalUnit').textContent = amt ? 'a month' : '% of income';
}
document.getElementById('goalDialog').addEventListener('change', e => { if (e.target.name === 'gmode') syncGoalMode(e.target.form); });
document.getElementById('goalDialog').addEventListener('click', e => { if (e.target === e.currentTarget) closeGoalDialog(); });   // tap the dimmed backdrop to dismiss
const renderSoon = () => setTimeout(softRender, 220); // lets a click on Done/Edit land before the card re-renders
function saveLocal() { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }

function schedulePush() {
  if (!cloud.on) return;
  setStatus('Saving…');
  renderNetBar();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, 600);
}
async function pushNow() {
  if (!cloud.on || pushing) { if (pushing) schedulePush(); return true; }
  pushing = true; let ok = true, sent = false;
  try {
    const cfg = JSON.stringify(configOf());
    if (cfg !== synced.config) {
      const { error } = await sb.from('households').update({ config: configOf() }).eq('id', cloud.hid);
      if (error) throw error;
      synced.config = cfg; sent = true;
    }
    const rows = [];
    for (const [k, m] of Object.entries(S.months)) {
      const j = JSON.stringify(m);
      if (j === synced.months[k]) continue;
      if (synced.months[k] === undefined && isPristine(m)) continue;
      rows.push({ household_id: cloud.hid, month: k, data: m, updated_at: new Date().toISOString() });
    }
    if (rows.length) {
      const { error } = await sb.from('months').upsert(rows, { onConflict: 'household_id,month' });
      if (error) throw error;
      rows.forEach(r => { synced.months[r.month] = JSON.stringify(r.data); }); sent = true;
    }
    if (sent) { saveSynced(); clearProblem(); }   // a real round trip worked, so any earlier problem is over
    setStatus('Synced ✓');
  } catch (e) {
    ok = false; const k = classifyError(e);
    setProblem(k); setStatus(statusFor(k));
    clearTimeout(pushTimer);
    if (k !== 'auth') { pushTimer = setTimeout(pushNow, net.retryDelay); net.retryDelay = Math.min(60000, net.retryDelay * 2); }   // retry, waiting longer each time
  } finally { pushing = false; }
  renderNetBar();
  return ok;
}
async function pull() {
  const [h, m] = await Promise.all([
    sb.from('households').select('name,invite_code,config').eq('id', cloud.hid).single(),
    sb.from('months').select('month,data').eq('household_id', cloud.hid),
  ]);
  if (h.error) throw h.error; if (m.error) throw m.error;
  cloud.name = h.data.name; cloud.code = h.data.invite_code;
  const cfgDirty = snapshotKnown && synced.config !== '' && JSON.stringify(configOf()) !== synced.config;   // settings changed here, not uploaded yet
  if (!cfgDirty) {
    if (h.data.config && Object.keys(h.data.config).length) applyConfig(h.data.config);
    synced.config = JSON.stringify(h.data.config && Object.keys(h.data.config).length ? configOf() : {});
  }
  if (cfgHueAssigned) { synced.config = ''; cfgHueAssigned = false; }   // push the new colours so the other phone shows the same ones
  // months with edits that have not been uploaded yet keep the local copy (the next push sends it); otherwise the cloud copy wins
  const next = {};
  m.data.forEach(r => {
    if (snapshotKnown && isDirtyMonth(r.month)) { next[r.month] = S.months[r.month]; return; }
    next[r.month] = r.data; synced.months[r.month] = JSON.stringify(r.data);
  });
  for (const [k, v] of Object.entries(S.months)) if (!(k in next) && synced.months[k] === undefined) next[k] = v;
  S.months = next;
  snapshotKnown = true; saveSynced();
  saveLocal();
  lsSet(CLOUD_KEY, JSON.stringify({ hid: cloud.hid, name: cloud.name, code: cloud.code, email: cloud.email }));
}
function subscribe() {
  if (channel) sb.removeChannel(channel);
  channel = sb.channel('hh-' + cloud.hid)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'months', filter: `household_id=eq.${cloud.hid}` }, p => {
      if (p.eventType === 'DELETE') { delete S.months[p.old.month]; delete synced.months[p.old.month]; }
      else {
        const j = JSON.stringify(p.new.data);
        if (j === synced.months[p.new.month]) return;
        S.months[p.new.month] = p.new.data; synced.months[p.new.month] = j;
      }
      saveLocal(); saveSynced(); softRender();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'households', filter: `id=eq.${cloud.hid}` }, p => {
      const j = JSON.stringify(p.new.config || {});
      if (j === synced.config) return;
      applyConfig(p.new.config); synced.config = JSON.stringify(configOf()); saveLocal(); softRender();
      if (cfgHueAssigned) { cfgHueAssigned = false; synced.config = ''; schedulePush(); }
    })
    .subscribe();
}
async function enterApp(offline) {
  cloud.on = true; loadSynced();
  if (!offline) {
    try { setStatus('Syncing…'); await pull(); await pushNow(); subscribe(); clearProblem(); setStatus('Synced ✓'); }
    catch (e) { const k = classifyError(e); setProblem(k); setStatus(statusFor(k)); }
  } else { const k = navigator.onLine ? 'server' : 'offline'; setProblem(k); setStatus(statusFor(k)); }
  screen = 'app'; render();
}
function showConnectProblem(kind) { connectKind = kind; msg = ''; screen = 'offline'; render(); }
const cachedCloud = () => { try { return JSON.parse(lsGet(CLOUD_KEY)); } catch (e) { return null; } };
async function routeAfterAuth(session) {
  cloud.email = session.user.email;
  const { data, error } = await sb.from('members').select('household_id').eq('user_id', session.user.id).maybeSingle();
  if (error) {
    if (isConnectivityError(error)) return showConnectProblem(navigator.onLine ? 'server' : 'offline');
    msg = error.message; screen = 'auth'; return render();
  }
  if (!data) { screen = 'household'; return render(); }
  cloud.hid = data.household_id;
  await enterApp(false);
}
async function initCloud() {
  const cfg = sbConfig();
  if (!cfg) { screen = lsGet(LOCAL_ONLY_KEY) ? 'app' : 'setup'; return render(); }
  if (!window.supabase) { msg = 'Could not load the database library.'; screen = 'setup'; return render(); }
  if (!sb) {
    sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && cloud.on) { stopCloud(); screen = 'auth'; render(); } });
  }
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) { /* offline */ }
  const cached = cachedCloud();
  if (!session && cached && !navigator.onLine) { Object.assign(cloud, cached); return enterApp(true); }
  if (!session && !navigator.onLine) return showConnectProblem('offline');
  if (!session) { screen = 'auth'; return render(); }
  if (cached && !navigator.onLine) { Object.assign(cloud, cached); return enterApp(true); }
  await routeAfterAuth(session);
}
function stopCloud() {
  cloud.on = false; clearTimeout(pushTimer); net.problem = null; net.recovered = false; net.retryDelay = 10000;
  if (channel && sb) sb.removeChannel(channel); channel = null;
  synced.config = ''; synced.months = {};
}
async function doSwitchHousehold(raw) {
  const code = String(raw || '').trim(); hhMsg = '';
  if (!code) return;
  if (code.toLowerCase() === String(cloud.code || '').toLowerCase()) { hhMsg = 'You are already in this household.'; return render(); }
  await pushNow();                                                   // whatever is waiting goes to the household being left
  const n = pendingCount(), old = cloud.name || 'your household';
  if (!confirm(`Switch to the household with invite code "${code}"?\n\nThis device will then show that household's data instead of "${old}". "${old}" keeps all its data and its invite code is ${cloud.code}, in case you want to go back.` +
    (n ? `\n\n${n} change${n === 1 ? '' : 's'} on this device ${n === 1 ? "hasn't" : "haven't"} synced yet and will be lost.` : ''))) return;
  try {
    const { data, error } = await sb.rpc('switch_household', { p_code: code });
    if (error) throw error;
    stopCloud(); lsSet(SYNCED_KEY, null); snapshotKnown = false;
    const keep = S.settings; S = defaultState(); S.settings = keep; saveLocal();      // the old household's data does not stay on this device
    cloud.hid = data; cloud.name = ''; cloud.code = ''; msg = ''; screen = 'loading'; render(); await enterApp(false);
  } catch (e) {
    hhMsg = /could not find the function|schema cache/i.test(String(e && e.message)) ? 'Run the latest supabase/schema.sql in Supabase (SQL Editor) to enable switching, then try again.'
      : /invalid invite code/i.test(String(e && e.message)) ? "That invite code doesn't match a household. Check it and try again." : friendlyError(e, 'Could not switch household.');
    render();
  }
}
async function signOut() {
  if (cloud.on) {
    await pushNow();
    const n = pendingCount();
    if (n && !confirm(`${n} change${n === 1 ? '' : 's'} on this device ${n === 1 ? "hasn't" : "haven't"} synced yet and would be lost if you sign out. Sign out anyway?`)) return;
  }
  try { await sb.auth.signOut(); } catch (e) { /* ignore */ }
  stopCloud(); lsSet(CLOUD_KEY, null); lsSet(SYNCED_KEY, null); snapshotKnown = false; authEmail = '';
  const th = S.settings.theme; S = defaultState(); S.settings.theme = th; saveLocal(); // do not leave household data on a device after sign-out; the theme stays
  cloud.hid = null; authMode = 'signin'; msg = ''; screen = 'auth'; render();
}

/* ---------- design helpers (Lucide icons, one stroke weight, one size family) ---------- */
const IC = {
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  shuffle: '<path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"/>',
  'wifi-off': '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
  'cloud-off': '<path d="m2 2 20 20"/><path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193"/><path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07"/>',
  'refresh-cw': '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  'circle-alert': '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  'shopping-cart': '<path d="m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18"/><path d="M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25"/><circle cx="18" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
  'utensils': '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7"/>',
  'car': '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  'clapperboard': '<path d="m12.296 3.464 3.02 3.956"/><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m6.18 5.276 3.1 3.899"/>',
  'shirt': '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23"/>',
  'sofa': '<path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M4 18v2"/><path d="M20 18v2"/><path d="M12 4v9"/>',
  'plane': '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2"/>',
  'house': '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'shapes': '<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>',
  'briefcase': '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  'piggy-bank': '<path d="M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z"/><path d="M16 10h.01"/><path d="M2 8v1a2 2 0 0 0 2 2h1"/>',
  'shield': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  'credit-card': '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/><path d="M6 14h2"/>',
  'tag': '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  'arrow-down': '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  'heart': '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/>',
  'graduation-cap': '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  'target': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  'wallet': '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  'stethoscope': '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  'gift': '<path d="M12 7v14"/><path d="M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5"/><rect x="3" y="7" width="18" height="4" rx="1"/>',
  'grip-vertical': '<circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
};
const ic = (n, s = 16) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;
const slot = i => `var(--c${i >= 0 && i < 8 ? i : 'x'})`;   // the category colours in styles.css; a ninth and later item is gray
const badge = (inner, c, cls = '') => `<span class="avatar ${cls}" ${c ? `style="--c:${c}"` : ''} aria-hidden="true">${inner}</span>`;
const avatar = (name, i) => badge(esc(String(name).trim().charAt(0).toUpperCase() || '?'), slot(i));
const ICON_FOR = [[/grocer|supermarket|food shop/i, 'shopping-cart'], [/eat|restaurant|dining|food|coffee|cafe|lunch/i, 'utensils'], [/transport|\bcars?\b|gas|fuel|transit|parking|uber|vehicle/i, 'car'], [/entertain|movie|\bfun\b|game|subscri|stream/i, 'clapperboard'],
  [/cloth|fashion|shoe/i, 'shirt'], [/applian|furnit|decor/i, 'sofa'], [/trip|travel|vacation|flight|holiday/i, 'plane'], [/rent|home|house|mortgage|condo|down payment/i, 'house'], [/health|medic|dent|pharm|doctor/i, 'stethoscope'], [/gift|donat|charity/i, 'gift'],
  [/school|educat|\bresp\b|tuition|course/i, 'graduation-cap'], [/business|work|office/i, 'briefcase'], [/emergency|insur|rainy/i, 'shield'], [/wedding|baby|kids?\b|child/i, 'heart']];
const iconFor = (name, other) => (ICON_FOR.find(([re]) => re.test(name)) || [0, other])[1];
const catSlot = name => slot(S.categories.findIndex(c => c.name === name));
const catBadge = (name, cls = '') => badge(ic(iconFor(name, 'shapes'), cls === 'sm' ? 14 : 18), catSlot(name), cls);
const goalBadge = name => badge(ic(iconFor(name, 'target'), 18), 'rgb(var(--ink))');
const tone = n => (n < 0 ? 'neg' : '');
const iconBtn = (act, icon, label, attrs = '') => `<button class="icon-btn" data-act="${act}" ${attrs} aria-label="${label}">${ic(icon)}</button>`;
const monthNav = title => `<header class="monthnav">${iconBtn('prev', 'chevron-left', 'Previous month')}<h1>${title}</h1>${iconBtn('next', 'chevron-right', 'Next month')}</header>`;   // arrows sit next to the month name, easy to reach
const stat = (label, value, extra = '', mark = '') => `<div class="stat ${mark ? 'has-badge' : ''}">${mark}<div><div class="label">${label}</div><div class="num ${extra}">${value}</div></div></div>`;
// change against the month before, shown only once a month is over (a half-finished month always looks lower)
function trend(field, goodUp) {
  const p = shiftKey(cur, -1); if (cur >= keyOf(new Date()) || !S.months[p] || isPristine(S.months[p])) return '';
  const was = calc(p)[field], now = calc(cur)[field], pct = was > 0 ? Math.round((now - was) / was * 100) : 0; if (!pct) return '';
  return `<span class="trend ${pct > 0 === goodUp ? '' : 'bad'}" title="Compared with ${monthName(p)}">${ic(pct > 0 ? 'arrow-up' : 'arrow-down', 11)}${Math.abs(pct)}%</span>`;
}

/* ---------- screens before sign-in ---------- */
function cardScreen(title, body) {
  return `<div class="auth"><div class="wordmark">Saving Planner</div><h1 class="auth-title">${title}</h1>
    <div class="group pad">${body}</div>${msg ? `<p class="warn" role="alert">${esc(msg)}</p>` : ''}</div>`;
}
function viewSetup() {
  return cardScreen('Connect your shared database', `<p class="note">Create a free Supabase project, run <code>supabase/schema.sql</code>, then paste the Project URL and anon key from Project Settings → API.</p>
    <form data-act="setup" class="stack"><input type="text" placeholder="https://xxxx.supabase.co" required>
    <input type="text" placeholder="Anon public key" required>
    <div class="btnrow"><button class="btn primary">Connect</button><button type="button" class="btn" data-act="localonly">Use on this device only</button></div></form>`);
}
function viewAuth() {
  const up = authMode === 'signup';
  return cardScreen(up ? 'Create your account' : 'Welcome back', `<form data-act="auth" class="stack">
    <input type="email" placeholder="Email" autocomplete="email" value="${esc(authEmail)}" required>
    <input type="password" placeholder="Password, at least 6 characters" minlength="6" autocomplete="${up ? 'new-password' : 'current-password'}" required>
    <div class="btnrow"><button class="btn primary">${up ? 'Sign up' : 'Sign in'}</button>
    <button type="button" class="btn ghost" data-act="authmode">${up ? 'I have an account' : 'Create account'}</button></div></form>`);
}
function viewOffline() {
  const off = connectKind === 'offline', has = !!cachedCloud();
  return cardScreen(off ? "You're offline" : "Can't reach the database",
    `<p class="note" style="margin-top:0">${off ? 'Connect to the internet to sign in and sync your household.' : "The shared database isn't responding right now."} ${has ? 'You can open the data saved on this device in the meantime.' : 'Try again in a moment.'}</p>
    <div class="btnrow"><button class="btn primary" data-act="retry-connect">${ic('refresh-cw')}Try again</button>${has ? '<button class="btn" data-act="use-saved">Open saved data</button>' : ''}</div>`);
}
function viewHousehold() {
  return cardScreen('Set up your household', `<p class="note">Signed in as ${esc(cloud.email)}. One of you creates the household, the other joins with its invite code.</p>
    <form data-act="hh-create" class="inline"><input type="text" placeholder="Household name"><button class="btn primary">Create</button></form>
    <p class="note">Data already on this device is uploaded to the new household.</p>
    <form data-act="hh-join" class="inline"><input type="text" placeholder="Invite code" required><button class="btn">Join</button></form>
    <div class="btnrow"><button class="btn ghost" data-act="signout">${ic('log-out')}Sign out</button></div>`);
}
let hhMsg = '';
function accountSection() {
  if (!sbConfig()) return `<h2>Shared database</h2><div class="group pad"><p class="note">Keep your data in sync between your phones.</p><button class="btn primary" data-act="gosetup">Set up shared database</button></div>`;
  if (!cloud.on) return '';
  return `<h2>Household</h2><div class="group">
    <div class="line"><span>Signed in as</span><b>${esc(cloud.email)}</b></div>
    <div class="line"><span>${esc(cloud.name)}</span><span id="syncstatus" class="muted">${esc(cloud.status)}</span></div>
    <div class="line"><span>Invite code for your partner</span><b class="code">${esc(cloud.code)}</b></div>
    <form class="line switch-hh" data-act="hh-switch"><label class="grow"><span class="muted">Join a different household</span>
      <input type="text" placeholder="Invite code" required autocomplete="off" autocapitalize="off" aria-label="Invite code of the household to join"></label><button class="btn">${ic('shuffle', 14)}Switch</button></form>
    ${hhMsg ? `<p class="warn" role="alert">${esc(hhMsg)}</p>` : ''}
    <div class="line"><button class="btn ghost" data-act="signout">${ic('log-out')}Sign out</button></div></div>`;
}

/* ---------- views ---------- */
let editEntry = null, entryMsg = '';   // { name, id } of the expense being edited
function entryEditForm(name, e) {
  return `<form class="entry editing" data-act="entry-save" data-name="${esc(name)}" data-id="${e.id}">
    <div class="ee-grid"><label>Date<input type="date" name="edate" value="${esc(e.date || '')}"></label>
      <label>Amount<input type="number" name="eamt" step="0.01" min="0" inputmode="decimal" required value="${Number(e.amt) || 0}"></label>
      <label class="ee-note">Merchant (the tag)<input type="text" name="emerch" list="merchantList" maxlength="60" autocomplete="off" value="${esc(e.merchant ? merchantLabel(e) : '')}" placeholder="optional"></label>
      <label class="ee-note">Note<input type="text" name="enote" maxlength="120" value="${esc(e.note || '')}"></label></div>
    <div class="ee-btns"><button class="btn primary sm">Save</button><button type="button" class="btn ghost sm" data-act="entry-cancel">Cancel</button></div></form>`;
}
function entryRows(kind, name, list) {
  const rows = list.map(e => {
    if (kind === 'e' && editEntry && editEntry.id === e.id) return entryEditForm(name, e);
    const card = cardOfEntry(e), title = e.merchant ? merchantLabel(e) : (e.note || 'Entry');
    const sub = [e.date ? shortDate(e.date) : '', card ? card.name : '', e.fixed ? 'Fixed' : '', kind === 'e' ? paidFromSavings(e.id) : '', e.merchant && e.note ? e.note : ''].filter(Boolean).map(esc).join(' · ');
    const grip = kind === 'e' ? `<button class="grip" data-grip="${e.id}" data-name="${esc(name)}" aria-label="Move ${esc(title)} to another category: drag, or press the up and down arrow keys">${ic('grip-vertical', 16)}</button>` : '';
    return `<div class="entry" data-entry="${e.id}">${grip}<span class="entry-t"><span>${esc(title)}</span>${sub ? `<small>${sub}</small>` : ''}</span><span class="entry-r"><span class="amt">${money(e.amt)}</span>
    ${kind === 'e' ? iconBtn('entry-edit', 'pencil', 'Edit expense', `data-name="${esc(name)}" data-id="${e.id}"`) : ''}${iconBtn('del', 'x', 'Delete entry', `data-kind="${kind}" data-name="${esc(name)}" data-id="${e.id}"`)}</span></div>`; }).join('');
  return `<div class="entries" data-cat="${esc(name)}">${rows}
    <form class="addform" data-act="add" data-kind="${kind}" data-name="${esc(name)}">
      <input type="number" step="0.01" inputmode="decimal" placeholder="Amount" required aria-label="Amount">
      <input type="text" ${kind === 'e' ? 'list="merchantList" ' : ''}placeholder="${kind === 'e' ? 'Merchant or note' : 'Note'}" autocomplete="off" aria-label="${kind === 'e' ? 'Merchant or note' : 'Note'}"><button class="btn primary">Add</button></form></div>`;
}
function section(kind, names, m, label) {
  const data = kind === 'i' ? m.income : m.expenses;
  const all = [...new Set([...names.map(n => n.name || n), ...Object.keys(data)])];
  const fixed = new Set(S.categories.filter(c => c.fixed).map(c => c.name));
  const total = all.reduce((a, n) => a + sum(data[n] || []), 0);
  return `<div class="sec-head ${kind === 'e' ? 'mid' : ''}"><h2>${label}</h2>${kind === 'e' ? '<button class="btn sm cc-btn" data-act="cc-open">Check categories</button>' : ''}<span class="muted num-sm">${money(total)}</span></div>${kind === 'e' ? ringCard(all.map(n => [n, sum(data[n] || [])])) : ''}<div class="group">` + all.map(n => {
    const list = data[n] || [], isOpen = open.has(`${kind}:${n}`), v = sum(list);
    return `<button class="row" data-act="toggle" data-key="${kind}:${esc(n)}" aria-expanded="${isOpen}">
      ${kind === 'i' ? avatar(n, Math.max(0, S.sources.indexOf(n))) : catBadge(n)}<span class="name">${esc(n)}${kind === 'e' && (fixed.has(n) || list.some(e => e.fixed)) ? '<span class="badge">Fixed</span>' : ''}</span>
      <span class="amt ${v ? '' : 'zero'}">${money(v)}</span><span class="chev ${isOpen ? 'open' : ''}">${ic('chevron-down', 14)}</span></button>${isOpen ? entryRows(kind, n, list) : ''}`;
  }).join('') + '</div>';
}
/* ---------- charts ---------- */
// where the month's money went: a ring in the category colours, small categories folded into one gray slice
let ringData = [], ringTotal = 0;
function ringCard(cats) {
  const pos = cats.filter(([, v]) => v > 0), total = pos.reduce((a, [, v]) => a + v, 0); if (pos.length < 2) return '';
  const big = pos.filter(([n, v]) => v / total >= 0.05 && catSlot(n) !== slot(-1)), rest = pos.filter(x => !big.includes(x)), restV = round2(rest.reduce((a, [, v]) => a + v, 0));
  ringData = big.map(([n, v]) => ({ n, v, c: catSlot(n) })); if (restV > 0) ringData.push({ n: rest.length === 1 ? rest[0][0] : `${rest.length} smaller ones`, v: restV, c: slot(-1) });
  ringTotal = total; const pct = v => { const p = v / total * 100; return p < 1 ? '<1%' : Math.round(p) + '%'; };
  let at = 0; const CAP = 3.4, GAP = 1.4, one = ringData.length === 1;   // round ends stick out by CAP, so each arc is drawn shorter by that and a gap
  const arcs = ringData.map((s, i) => { const share = s.v / total * 100, len = one ? 100 : Math.max(0.01, share - CAP - GAP), from = at + (share - len) / 2, a0 = at; at += share; s.p = pct(s.v);
    return [`<circle class="seg-arc" data-i="${i}" cx="50" cy="50" r="42" pathLength="100" stroke="${s.c}" stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${-from}" style="stroke:${s.c}"/>`, `<circle class="hit" data-seg="${i}" cx="50" cy="50" r="42" pathLength="100" stroke-dasharray="${share} ${100 - share}" stroke-dashoffset="${-a0}"/>`]; });
  const top = ringData.slice().sort((x, y) => y.v - x.v).slice(0, 4);
  return `<section class="group ringcard"><div class="ring" role="img" aria-label="${esc(ringData.map(s => `${s.n} ${s.p}`).join(', '))}"><svg viewBox="0 0 100 100">${arcs.map(x => x[0]).join('')}${arcs.map(x => x[1]).join('')}</svg><div class="ring-mid"><b>${money(total)}</b><span>spent</span></div></div>
    <div class="legend">${top.map(s => `<div class="lg-row"><div class="lg-t"><span>${esc(s.n)}</span><b>${s.p}</b></div><div class="lg-bar"><i style="--c:${s.c};width:${s.v / total * 100}%"></i></div></div>`).join('')}</div></section>`;
}
function ringPick(i) {   // null: back to the total
  const r = document.querySelector('.ring'); if (!r) return; const s = ringData[i];
  r.classList.toggle('sel', !!s); r.querySelectorAll('.seg-arc').forEach(c => c.classList.toggle('on', !!s && c.dataset.i === String(i)));
  r.querySelector('b').textContent = money(s ? s.v : ringTotal); r.querySelector('.ring-mid span').textContent = s ? `${s.n}, ${s.p}` : 'spent';
}
document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') { const h = e.target.closest && e.target.closest('[data-seg]'); if (h) ringPick(+h.dataset.seg); else if (document.querySelector('.ring.sel')) ringPick(null); } });
document.addEventListener('click', e => { const h = e.target.closest && e.target.closest('[data-seg]'); if (h) ringPick(+h.dataset.seg); else if (document.querySelector('.ring.sel')) ringPick(null); });

// income and spending over the last six months; tap a month to read it
let trendKeys = [], trendMax = 0;
function trendCard(keys) {   // keys: months with data, newest first
  if (keys.length < 2) return '';
  trendKeys = []; for (let k = keys[0]; trendKeys.length < 6 && k >= keys[keys.length - 1]; k = shiftKey(k, -1)) trendKeys.unshift(k);
  const cs = trendKeys.map(calc), raw = Math.max(1, ...cs.flatMap(c => [c.income, c.expenses])), step = 10 ** Math.floor(Math.log10(raw)); trendMax = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map(x => x * step).find(x => x >= raw);
  const path = f => cs.map((c, i) => { const [x, y] = trendXY(i, c[f]); if (!i) return `M${x} ${y}`; const [px, py] = trendXY(i - 1, cs[i - 1][f]), mx = (px + x) / 2; return `C${mx} ${py} ${mx} ${y} ${x} ${y}`; }).join('');
  return `<section class="group trendcard" aria-label="Income and spending by month"><div class="tl-chips"></div><div class="tl-plot"><span class="tl-max">${money(trendMax)}</span><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${path('income')}" style="stroke:${slot(0)}"/><path d="${path('expenses')}" style="stroke:${slot(1)}"/></svg>
    <span class="tl-cross"></span><span class="tl-dot" style="--c:${slot(0)}"></span><span class="tl-dot" style="--c:${slot(1)}"></span></div>
    <div class="tl-x">${trendKeys.map((k, i) => `<button data-tl="${i}" aria-label="${monthName(k)}">${parseKey(k).toLocaleString(undefined, { month: 'short' })}</button>`).join('')}</div></section>`;
}
const trendXY = (i, v) => [(i + 0.5) / trendKeys.length * 100, 100 - 6 - Math.max(0, v) / trendMax * 80];
function trendPick(i) {
  const el = document.querySelector('.trendcard'); if (!el) return; const c = calc(trendKeys[i]), [x, y] = trendXY(i, c.income), y2 = trendXY(i, c.expenses)[1], dots = el.querySelectorAll('.tl-dot');
  el.querySelector('.tl-cross').style.left = x + '%'; dots[0].style.left = dots[1].style.left = x + '%'; dots[0].style.top = y + '%'; dots[1].style.top = y2 + '%';
  el.querySelectorAll('[data-tl]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tl === String(i)));
  el.querySelector('.tl-chips').innerHTML = [['Income', c.income, 0], [trendKeys[i] === keyOf(new Date()) ? 'Spent so far' : 'Spent', c.expenses, 1]].map(([l, v, s]) => `<span class="tl-chip"><i style="--c:${slot(s)}"></i>${l} <b>${money(v)}</b></span>`).join('');
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-tl]'); if (b) trendPick(+b.dataset.tl); });
document.addEventListener('focusin', e => { if (e.target.dataset && e.target.dataset.tl) trendPick(+e.target.dataset.tl); });
document.addEventListener('pointermove', e => { const p = e.target.closest && e.target.closest('.tl-plot'); if (!p) return; const r = p.getBoundingClientRect(); trendPick(Math.max(0, Math.min(trendKeys.length - 1, Math.floor((e.clientX - r.left) / r.width * trendKeys.length)))); });

// the month's top card: what can still be spent out of the most the month allows (45% of income); rent counts, expenses paid from savings do not
const SPEND_CAP_PCT = 45;
function spendCard(c) {
  const fromSav = savingsCovered(cur), spent = round2(c.expenses - fromSav), cap = round2(c.income * SPEND_CAP_PCT / 100), left = round2(cap - spent), over = cap > 0 && left < 0;
  const pct = cap > 0 ? Math.min(100, Math.max(0, spent / cap * 100)) : 0;
  return `<section class="hero spendcap"><div class="label">${over ? 'Over the limit' : 'Left to spend'}</div>
    <div class="big ${over ? 'neg' : ''}">${money(cap > 0 ? Math.abs(left) : 0)}</div>
    <div class="sub">${cap > 0 ? `${money(spent)} spent of ${money(cap)} (${SPEND_CAP_PCT}% of income)` : `Add income to see your ${SPEND_CAP_PCT}% limit`}</div>${fromSav ? `
    <div class="sub">${money(fromSav)} paid from savings, not counted</div>` : ''}
    ${cap > 0 ? `<div class="capbar${over ? ' over' : ''}" role="img" aria-label="${Math.round(spent / cap * 100)}% of the limit used"><i style="width:${pct}%"></i></div>` : ''}
    <div class="stats two">${stat('Income', money(c.income) + trend('income', true), '', badge(ic('arrow-down', 18), slot(0)))}${stat('Expenses', money(c.expenses) + trend('expenses', false), '', badge(ic('arrow-up', 18), slot(1)))}</div></section>`;
}
function viewMonth() {
  const m = ensureMonth(cur), c = calc(cur);
  const r = reminderState();
  const isNow = cur === keyOf(new Date());
  const notice = isNow && r ? `<div class="notice">${ic('bell', 18)}<div><b>${esc(r.title)}</b><span>${esc(r.body)}</span></div></div>` : '';
  return `${monthNav(monthName(cur))}${notice}${entryMsg ? `<p class="note moved-note" role="status">${esc(entryMsg)}</p>` : ''}
  ${spendCard(c)}
  ${section('i', S.sources, m, 'Income')}
  ${section('e', S.categories, m, 'Expenses')}`;
}
function acctOptions(selected) {
  const list = S.accounts.includes(selected) || !selected ? S.accounts : [...S.accounts, selected];
  return `<option value="">Choose account</option>` + list.map(a => `<option value="${esc(a)}" ${a === selected ? 'selected' : ''}>${esc(a)}</option>`).join('');
}
const shortDate = d => { try { return new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return ''; } };
function nextHue() { const used = new Set(S.goals.map(g => g.hue)); const free = randomPerm().filter(h => !used.has(h)); return free.length ? free[0] : Math.floor(Math.random() * 5); }
// a goal's colour: the goal's own stored colour (the template is the source of truth), never a shared default
function hueOf(g) {
  const t = S.goals.find(x => x.id === g.id);
  if (t && Number.isInteger(t.hue)) return t.hue;
  if (Number.isInteger(g.hue)) return g.hue;
  return Math.max(0, S.goals.findIndex(x => x.id === g.id)) % 5;
}
function goalCard(g) {
  const ed = editing.has(g.id), adding = addingDep.has(g.id);
  const pct = g.amount > 0 ? Math.min(100, g.moved / g.amount * 100) : 0;
  const over = g.moved > g.amount + 0.005 ? round2(g.moved - g.amount) : 0;
  const deps = g.deps.map(d => `<div class="dep"><span class="dep-main"><b>${esc(d.account || 'No account')}</b>${d.date ? `<small>${shortDate(d.date)}</small>` : ''}</span>
    <span class="amt">${money(d.amt)}</span>${ed ? iconBtn('dep-del', 'x', 'Delete deposit', `data-goal="${g.id}" data-id="${d.id}"`) : ''}</div>`).join('');
  const title = ed ? `<input type="text" value="${esc(g.name)}" data-act="goal-name" data-id="${g.id}" aria-label="Goal name">`
    : `${goalBadge(g.name)}<div class="goal-id"><div class="goal-name">${esc(g.name)}</div><div class="goal-sub">${g.mode === 'amt' ? `Fixed ${money(Number(g.fixedAmt) || 0)} a month` : `${g.pct}% of income`}</div></div>`;
  return `<article class="goal ${g.done ? 'done' : ''}" data-hue="${hueOf(g)}">
    <div class="goal-head">${title}${ed ? `<button class="btn ghost sm danger" data-act="goal-del" data-id="${g.id}">Remove</button>` : `<b class="goal-amt">${money(g.amount)}</b>`}
      ${iconBtn('goal-edit', ed ? 'check' : 'pencil', ed ? 'Done editing' : 'Edit goal', `data-id="${g.id}"`)}</div>
    ${ed ? `<div class="seg goal-mode" role="group" aria-label="Target type"><button data-act="goal-mode" data-id="${g.id}" data-v="pct" aria-pressed="${g.mode !== 'amt'}">% of income</button><button data-act="goal-mode" data-id="${g.id}" data-v="amt" aria-pressed="${g.mode === 'amt'}">Fixed amount</button></div>
      <label class="target"><span>Monthly target</span>${g.mode === 'amt'
        ? `<input type="number" min="0" step="0.01" value="${Number(g.fixedAmt) || ''}" data-act="goal-val" data-id="${g.id}" aria-label="Fixed amount per month"><em>a month</em>`
        : `<input type="number" min="0" max="100" step="0.5" value="${g.pct}" data-act="goal-val" data-id="${g.id}" aria-label="Percent of income"><em>% of income</em>`}</label>` : ''}
    ${ed ? `<label class="target"><span>Overall goal (optional)</span><input type="number" min="0" step="1" value="${Number((S.goals.find(x => x.id === g.id) || {}).totalGoal) || ''}" placeholder="none" data-act="goal-total" data-id="${g.id}" aria-label="Overall goal amount"><em>in total</em></label>` : ''}
    <div class="prog"><div class="track"><i style="width:${pct}%"></i></div>
      <div class="prog-l"><span><b>${money(g.moved)}</b> of ${money(g.amount)}</span>
        <span class="${g.done ? 'ok' : ''}">${g.done ? (over ? `Done, ${money(over)} over` : 'Done') : `${money(g.remaining)} left`}</span></div></div>
    ${deps ? `<div class="deps">${deps}</div>` : ''}
    <div class="goal-foot">${adding ? `<form class="depform" data-act="dep-add" data-id="${g.id}">
      <input type="number" min="0" step="0.01" inputmode="decimal" placeholder="Deposit amount" required aria-label="Deposit amount">
      <div class="inline"><select required aria-label="Account for this deposit">${acctOptions(g.account || '')}</select><button class="btn primary">Add</button><button type="button" class="btn ghost" data-act="dep-cancel" data-id="${g.id}">Cancel</button></div>
      ${g.remaining > 0 ? `<button type="button" class="btn ghost sm fill" data-act="dep-fill" data-left="${g.remaining}">Fill remaining ${money(g.remaining)}</button>` : ''}
    </form>` : `<button class="btn ghost sm add-dep" data-act="dep-open" data-id="${g.id}">${ic('plus', 14)}Add deposit</button>`}</div>
  </article>`;
}
/* ---------- Savings (the Total saved page is in savings.js) ---------- */
let savView = 'month';
function normGoals(goals) { let ch = false; (goals || []).forEach(g => { if (g.totalGoal === undefined && /home/i.test(g.name || '')) { g.totalGoal = 50000; ch = true; } }); return ch; }   // first home: 50k to start with, change it in the goal's edit mode
const savSeg = () => `<div class="seg sav-seg" role="group" aria-label="Savings view">${[['month', 'This month'], ['total', 'Total saved']].map(([v, l]) => `<button data-act="sav-view" data-v="${v}" aria-pressed="${savView === v}">${l}</button>`).join('')}</div>`;
function viewSavings() {
  if (savView === 'total') return `<header class="monthnav plain"><h1>Savings</h1></header>${savSeg()}${totalsView()}`;
  const m = ensureMonth(cur), c = calc(cur);
  const goals = c.plan.map(goalCard).join('');
  const byAcct = {};
  c.plan.forEach(g => g.deps.forEach(d => { const k = d.account || 'No account'; byAcct[k] = (byAcct[k] || 0) + (Number(d.amt) || 0); }));
  const accts = Object.entries(byAcct);
  const warns = (c.income > 0 && c.planned > c.income ? '<p class="warn">Your savings targets are more than this month\'s income.</p>' : '') +
    (c.afterSavings < 0 && c.income > 0 && c.planned <= c.income ? '<p class="warn">Expenses plus savings are more than this month\'s income.</p>' : '');
  return `${monthNav(monthName(cur))}${savSeg()}
  <section class="hero"><div class="label">Planned savings</div><div class="big">${money(c.planned)}</div>
    <div class="sub">${c.pctTotal}% of ${money(c.income)} income</div>
    <div class="stats">${stat('Moved so far', money(c.saved))}${stat('Still to move', money(c.toMove))}${stat('Left after savings', money(c.afterSavings), tone(c.afterSavings))}</div></section>
  <div class="sec-head has-btn"><h2>Savings goals</h2><button class="btn primary sm" data-act="goal-modal-open">${ic('plus', 14)}Add goal</button></div>${warns}
  <div class="bento">${goals || '<div class="group empty span-all">No goals yet. Tap Add goal to start.</div>'}
  ${accts.length ? `<section class="group span-all"><div class="card-title">Where it went</div>${accts.map(([k, v]) => `<div class="line"><span>${esc(k)}</span><b class="num-md">${money(v)}</b></div>`).join('')}</section>` : ''}
  </div>
  <p class="note">Log each deposit as you make it. The account you use becomes the default next month.</p>`;
}
function viewHistory() {
  const keys = Object.keys(S.months).filter(k => !isPristine(S.months[k])).sort().reverse();
  let totalBal = 0; const totalSaved = savingsTotals().all;
  const rows = keys.map(k => { const c = calc(k); totalBal += c.balance;
    return `<button class="ledger" data-act="goto" data-key="${k}"><span class="name">${monthName(k)}</span><span>${money(c.income)}</span><span>${money(c.expenses)}</span>
      <span class="${tone(c.balance)}">${money(c.balance)}</span><span>${money(c.saved)}</span></button>`; }).join('');
  return `<header class="monthnav plain"><h1>History</h1></header>
  <section class="hero"><div class="label">Total saved</div><div class="big">${money(totalSaved)}</div>
    <div class="sub">Cumulative balance ${money(totalBal)}</div></section>
  ${keys.length > 1 ? '<div class="sec-head"><h2>Income and spending</h2></div>' : ''}${trendCard(keys)}
  <div class="sec-head"><h2>Month by month</h2></div>
  <div class="group"><div class="ledger-scroll"><div class="ledger head"><span>Month</span><span>Income</span><span>Spent</span><span>Balance</span><span>Saved</span></div>
  ${rows || '<div class="empty">No months yet.</div>'}</div></div>
  <p class="note">Tap a month to open it. Bring in old sheet data under Settings, Import.</p>`;
}
function viewSettings() {
  const cats = S.categories.map((c, i) => `<div class="catblock"><div class="line edit">${catBadge(c.name)}<input type="text" value="${esc(c.name)}" data-act="cat-name" data-i="${i}" aria-label="Category name">
    ${iconBtn('cat-del', 'x', 'Remove category', `data-i="${i}"`)}</div>
    ${(c.fixedItems || []).map((f, j) => `<div class="line edit fx"><input type="text" value="${esc(f.name)}" data-act="fx-name" data-i="${i}" data-j="${j}" maxlength="60" aria-label="Fixed expense name"><input type="number" min="0" step="0.01" inputmode="decimal" class="narrow" value="${Number(f.amt) || ''}" data-act="fx-amt" data-i="${i}" data-j="${j}" aria-label="Fixed expense amount">
      ${iconBtn('fx-del', 'x', 'Remove fixed expense', `data-i="${i}" data-j="${j}"`)}</div>`).join('')}
    <form class="addfx" data-act="fx-add" data-i="${i}"><input type="text" placeholder="Fixed expense" maxlength="60" required aria-label="New fixed expense name"><input type="number" min="0" step="0.01" inputmode="decimal" class="narrow" placeholder="Amount" required aria-label="New fixed expense amount"><button class="btn sm">${ic('plus', 14)}Add</button></form></div>`).join('');
  const srcs = S.sources.map((s, i) => `<div class="line edit">${avatar(s, i)}<input type="text" value="${esc(s)}" data-act="src-name" data-i="${i}" aria-label="Name">
    ${iconBtn('src-del', 'x', 'Remove source', `data-i="${i}"`)}</div>`).join('');
  const accs = S.accounts.map((a, i) => `<div class="line edit">${badge(ic('piggy-bank', 18), '', 'flat')}<input type="text" value="${esc(a)}" data-act="acc-name" data-i="${i}" aria-label="Account name">
    ${iconBtn('acc-del', 'x', 'Remove account', `data-i="${i}"`)}</div>`).join('');
  const cardsHtml = S.cards.map((c, i) => `<div class="line edit">${badge(ic('credit-card', 18), '', 'flat')}<input type="text" value="${esc(c.name)}" data-act="card-name" data-i="${i}" maxlength="40" aria-label="Card name">${c.last4 ? `<span class="muted last4">••${esc(c.last4)}</span>` : ''}
    ${iconBtn('card-del', 'x', 'Remove card', `data-i="${i}"`)}</div>`).join('');
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  return `<header class="monthnav plain"><h1>Settings</h1></header>
  <h2>Appearance</h2><div class="group pad"><div class="seg" role="group" aria-label="Theme">
    ${[['light', 'Light'], ['dark', 'Dark'], ['auto', 'System']].map(([v, l]) => `<button data-act="theme" data-v="${v}" aria-pressed="${(S.settings.theme || 'light') === v}">${l}</button>`).join('')}</div>
    <div class="btnrow"><button class="btn" data-act="shuffle">${ic('shuffle')}Shuffle card colours</button></div></div>
  ${accountSection()}
  <h2>Reminders</h2><div class="group">
    <label class="line"><span>Remind me mid-month and at month end</span><input type="checkbox" class="switch" data-act="notify" ${S.settings.notify ? 'checked' : ''}></label>
    <div class="line"><span>Mid-month reminder day</span><input type="number" min="1" max="28" class="narrow" value="${S.settings.midDay}" data-act="midday"></div>
    <div class="line"><button class="btn primary" data-act="perm">${ic('bell')}Enable notifications</button><span class="muted">${perm}</span></div>
    <div class="line"><button class="btn" data-act="ics">${ic('calendar')}Add to my calendar</button></div></div>
  <p class="note">Notifications show when you open the app on or after the reminder date. The calendar file repeats every month, even when the app is closed.</p>
  <h2>Currency</h2><div class="group"><div class="line"><span>Symbol</span><input type="text" class="narrow" value="${esc(S.settings.currency)}" data-act="currency"></div></div>
  <h2>People</h2><div class="group">${srcs}</div>
  <form class="inline" data-act="src-add"><input type="text" placeholder="Add a person or source" required><button class="btn">${ic('plus')}Add</button></form>
  <h2>Cards</h2><div class="group">${cardsHtml || '<div class="empty">No cards yet. Add the cards your statements come from.</div>'}</div>
  <form class="inline" data-act="card-add"><input type="text" placeholder="Add a card, like Visa Blue" maxlength="40" required><button class="btn">${ic('plus')}Add</button></form>
  <p class="note">Cards tag your purchases so the Tags page can total what each card was used for.</p>
  <h2>Savings accounts</h2><div class="group">${accs}</div>
  <form class="inline" data-act="acc-add"><input type="text" placeholder="Add an account, like RESP" required><button class="btn">${ic('plus')}Add</button></form>
  <p class="note">These show up as choices on each savings goal.</p>
  <h2>Expense categories</h2><div class="group">${cats}</div>
  <form class="inline" data-act="cat-add"><input type="text" placeholder="Add a category" required><button class="btn">${ic('plus')}Add</button></form>
  <p class="note">Add fixed expenses, like rent or internet, under the category they belong to. They are added to every new month. Changing them affects new months only.</p>
  <h2>Backup and import</h2><div class="group pad">
    <div class="btnrow"><button class="btn" data-act="export">Download backup</button>
    <label class="btn">Restore backup<input type="file" accept=".json" data-act="restore" hidden></label></div>

    </div>
  <h2>Import with AI</h2>${aiPanel()}
  <h2>Import past months</h2><div class="group pad">${importPanel()}</div>
  ${cloud.on ? '' : '<div class="btnrow" style="margin-top:20px"><button class="btn danger" data-act="wipe">Erase all data</button></div>'}`;
}

const views = { month: viewMonth, savings: viewSavings, history: viewHistory, tags: viewTags, settings: viewSettings };
const screens = { setup: viewSetup, auth: viewAuth, household: viewHousehold, offline: viewOffline, loading: () => '' };
function render() {
  invalidateTags();
  $app.innerHTML = screen === 'app' ? views[tab]() : screens[screen]();
  $app.classList.toggle('wide', screen === 'app' && tab === 'savings');
  document.getElementById('tabs').hidden = screen !== 'app';
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  tintCards(); if (screen === 'app' && tab === 'history') trendPick(trendKeys.length - 1);
  renderNetBar();
  fillMerchantList();
  if (focusAfterRender) { const el = document.querySelector(focusAfterRender); focusAfterRender = null; if (el) el.focus(); }
}
// names of the merchants you already have, offered while typing a merchant or a note (so the same shop always gets the same tag)
function fillMerchantList() {
  const el = document.getElementById('merchantList'); if (!el) return;
  el.innerHTML = screen === 'app' ? merchantIndex().groups.map(g => [g.name, Object.values(g.cats).reduce((a, b) => a + b, 0)]).sort((a, b) => b[1] - a[1]).slice(0, 300).map(([n]) => `<option value="${esc(n)}"></option>`).join('') : '';
}
// Savings tab only: one soft random colour per card, different for each; the big total card (.hero) stays neutral
function tintCards() {
  if (screen !== 'app' || tab !== 'savings') return;   // colour is only for the Savings cards; every other screen stays plain
  let i = 0; const order = S.settings.hueOrder && S.settings.hueOrder.length === 5 ? S.settings.hueOrder : [3, 4, 1, 0, 2];
  $app.querySelectorAll('.group:not(.inner), .goal').forEach(el => {
    if (el.closest('.auth')) return;
    el.classList.add('tint');
    if (!el.dataset.hue) el.dataset.hue = order[i++ % 5];
  });
}

/* ---------- undo bar ---------- */
let toastTimer = null, toastUndo = null;
function showToast(msg, undo) {
  const el = document.getElementById('toast'); if (!el) return;
  toastUndo = undo; el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="btn sm" data-act="toast-undo">Undo</button>' : ''}`; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 7000);
}
function hideToast() { const el = document.getElementById('toast'); if (el) el.hidden = true; toastUndo = null; clearTimeout(toastTimer); }

/* ---------- actions ---------- */
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
function makeICS() {
  const now = new Date(), stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const mk = (title, rule, start) => `BEGIN:VEVENT\r\nUID:${uid()}@savingplanner\r\nDTSTAMP:${stamp}\r\nDTSTART;VALUE=DATE:${start}\r\nRRULE:${rule}\r\nSUMMARY:${title}\r\nDESCRIPTION:Open Saving Planner and move your planned savings.\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:${title}\r\nTRIGGER:PT9H\r\nEND:VALARM\r\nEND:VEVENT\r\n`;
  const d0 = `${now.getFullYear()}${pad(now.getMonth() + 1)}`;
  const midDay = S.settings.midDay || 15;
  return 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//SavingPlanner//EN\r\n' +
    mk('Mid-month savings check-in', `FREQ=MONTHLY;BYMONTHDAY=${midDay}`, `${d0}${pad(midDay)}`) +
    mk('End-of-month: make your savings happen', 'FREQ=MONTHLY;BYMONTHDAY=-1', `${d0}${pad(daysInMonth(now))}`) +
    'END:VCALENDAR\r\n';
}
/* ---------- import: paste or upload, review the months found, tick the ones to import ---------- */
const imp = { text: '', month: keyOf(new Date()), parsed: null, sel: new Set(), mode: 'skip' };
function parseImport(text, fallbackMonth) {
  const months = {}; let bad = 0;
  const incomeNames = new Set(S.sources.map(x => x.toLowerCase()));
  text.split(/\r?\n/).forEach(line => {
    line = line.trim(); if (!line) return;
    const p = line.split(/[,\t;]/).map(x => x.trim().replace(/^"|"$/g, ''));
    if (/^(amount|total)$/i.test(p[p.length - 1])) return; // header row
    let k, type, cat, amtS;
    if (p.length >= 4 && /^\d{4}-\d{2}/.test(p[0])) { k = p[0].slice(0, 7); [, type, cat, amtS] = p; }       // month,type,category,amount
    else if (p.length === 3) { k = fallbackMonth; [type, cat, amtS] = p; }                                   // type,category,amount
    else if (p.length === 2) { k = fallbackMonth; [cat, amtS] = p; type = incomeNames.has(cat.toLowerCase()) ? 'income' : 'expense'; } // category,amount
    else { bad++; return; }
    const amt = parseFloat(String(amtS).replace(/[^0-9.\-]/g, ''));
    if (!k || !cat || isNaN(amt)) { if (!/amount|total/i.test(amtS || '')) bad++; return; } // skip header lines quietly
    const m = months[k] = months[k] || { income: {}, expenses: {}, rows: 0 };
    const kind = /^inc/i.test(type) ? 'income' : 'expenses';
    (m[kind][cat] = m[kind][cat] || []).push(amt); m.rows++;
  });
  return { months, bad };
}
function applyImport() {
  const { months } = imp.parsed; let n = 0, skipped = 0;
  for (const k of [...imp.sel].sort()) {
    const src = months[k]; if (!src) continue;
    const had = S.months[k] && !isPristine(S.months[k]);
    if (had && imp.mode === 'skip') { skipped++; continue; }
    const m = S.months[k] = S.months[k] || { income: {}, expenses: {}, plan: [], done: {} }; // history: no auto rent, no plan
    if (had && imp.mode === 'replace') { m.income = {}; m.expenses = {}; }
    if (!had) { m.income = {}; m.expenses = {}; }      // drop auto-filled rent so imported numbers are the truth
    for (const kind of ['income', 'expenses']) for (const [cat, list] of Object.entries(src[kind])) {
      m[kind][cat] = (m[kind][cat] || []).concat(list.map(amt => ({ id: uid(), amt, note: 'Imported' })));
    }
    n++;
  }
  return { n, skipped };
}
const sumArr = o => Object.values(o).reduce((a, l) => a + l.reduce((x, y) => x + y, 0), 0);
function importPanel() {
  const ms = imp.parsed ? Object.keys(imp.parsed.months).sort().reverse() : [];
  let review = '';
  if (imp.parsed) {
    review = ms.length ? `<div class="sec-head slim"><b>Months found (${ms.length})</b>
      <span><button class="btn ghost sm" data-act="imp-all">Select all</button><button class="btn ghost sm" data-act="imp-none">None</button></span></div>
      <div class="group inner">${ms.map(k => { const m = imp.parsed.months[k], has = S.months[k] && !isPristine(S.months[k]);
        return `<label class="line"><input type="checkbox" data-act="imp-sel" data-key="${k}" ${imp.sel.has(k) ? 'checked' : ''}>
          <span class="grow"><b>${monthName(k)}</b>${has ? '<span class="badge">Has data</span>' : ''}<small>${money(sumArr(m.income))} in · ${money(sumArr(m.expenses))} out · ${m.rows} rows</small></span></label>`; }).join('')}</div>
      <fieldset class="modes"><legend>If a month already has data</legend>
        ${[['skip', 'Skip it'], ['add', 'Add to it'], ['replace', 'Replace it']].map(([v, l]) => `<label class="moved"><input type="radio" name="impmode" data-act="imp-mode" value="${v}" ${imp.mode === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
      <div class="btnrow"><button class="btn primary" data-act="imp-apply" ${imp.sel.size ? '' : 'disabled'}>Import ${imp.sel.size} month${imp.sel.size === 1 ? '' : 's'}</button>
        <button class="btn ghost" data-act="imp-clear">Cancel</button></div>`
      : '<p class="warn">No usable rows found. Check the format below.</p>';
    if (imp.parsed.bad) review += `<p class="note">${imp.parsed.bad} line(s) were skipped because they could not be read.</p>`;
  }
  return `<div class="field-row"><label class="note nm">Month for lines without a date</label><input type="month" data-act="imp-month" value="${esc(imp.month)}"></div>
    <textarea id="csv" data-act="imp-text" placeholder="2024-11,income,Mahdi,3000&#10;2024-11,expense,Rent,1600&#10;&#10;or just: Grocery,420.50">${esc(imp.text)}</textarea>
    <div class="btnrow"><button class="btn primary" data-act="imp-review">Review</button>
      <label class="btn">Choose CSV file<input type="file" accept=".csv,.txt,text/csv" data-act="imp-file" hidden></label></div>
    <p class="note">Each line is <code>month,type,category,amount</code>, like <code>2024-11,expense,Grocery,420.50</code>. Lines with only <code>category,amount</code> go into the month picked above, and are counted as income when the name is one of your people.</p>${review}`;
}
function findGoal(id) { return ensureMonth(cur).plan.find(g => g.id === id); }
function syncTemplate(g) { const t = S.goals.find(x => x.id === g.id); if (t) { t.name = g.name; t.pct = g.pct; t.mode = g.mode === 'amt' ? 'amt' : 'pct'; t.fixedAmt = Number(g.fixedAmt) || 0; t.account = g.account || ''; if (Number.isInteger(g.hue)) t.hue = g.hue; } } // the template is what new months start from

document.addEventListener('click', e => {
  const t = e.target.closest('[data-act],[data-tab]'); if (!t) return;
  if (t.dataset.tab) { tab = t.dataset.tab; render(); return; }
  const a = t.dataset.act, m = S.months[cur];
  switch (a) {
    case 'prev': cur = shiftKey(cur, -1); entryMsg = ''; editEntry = null; break;
    case 'next': cur = shiftKey(cur, 1); entryMsg = ''; editEntry = null; break;
    case 'entry-edit': editEntry = { name: t.dataset.name, id: t.dataset.id }; entryMsg = ''; focusAfterRender = 'form.editing input[name=edate]'; break;
    case 'entry-cancel': editEntry = null; break;
    case 'goto': cur = t.dataset.key; tab = 'month'; break;
    case 'toggle': open.has(t.dataset.key) ? open.delete(t.dataset.key) : open.add(t.dataset.key); break;
    case 'del': { const kind = t.dataset.kind === 'i' ? 'income' : 'expenses', nm = t.dataset.name, mk = cur, d = m[kind], i = d[nm].findIndex(x => x.id === t.dataset.id), e = d[nm][i]; if (!e) return;
      d[nm] = d[nm].filter(x => x.id !== t.dataset.id); save();
      showToast(`Deleted ${money(e.amt)} from ${nm}`, () => { const mm = S.months[mk]; if (!mm) return; const l = mm[kind][nm] = mm[kind][nm] || []; l.splice(Math.min(i, l.length), 0, e); save(); });
      break; }
    case 'toast-undo': { const u = toastUndo; hideToast(); if (u) u(); break; }
    case 'goal-del': { const id = t.dataset.id, n = ((m.deposits || {})[id] || []).length;
      if (n && !confirm(`This goal has ${n} deposit${n === 1 ? '' : 's'} logged this month. Remove it anyway?`)) return;
      editing.delete(id); addingDep.delete(id); m.plan = m.plan.filter(g => g.id !== id); if (m.deposits) delete m.deposits[id]; if (m.spends) delete m.spends[id]; S.goals = S.goals.filter(g => g.id !== id); save(); break; }
    case 'goal-modal-open': openGoalDialog(); return;
    case 'goal-modal-close': closeGoalDialog(); return;
    case 'goal-mode': { const g = findGoal(t.dataset.id); if (g) { g.mode = t.dataset.v === 'amt' ? 'amt' : 'pct'; syncTemplate(g); save(); } break; }
    case 'sav-view': savView = t.dataset.v === 'total' ? 'total' : 'month'; break;
    case 'goal-edit': editing.has(t.dataset.id) ? editing.delete(t.dataset.id) : editing.add(t.dataset.id); break;
    case 'dep-open': addingDep.add(t.dataset.id); focusAfterRender = `form.depform[data-id="${t.dataset.id}"] input`; break;
    case 'dep-cancel': addingDep.delete(t.dataset.id); break;
    case 'dep-del': { const l = m.deposits[t.dataset.goal]; m.deposits[t.dataset.goal] = l.filter(d => d.id !== t.dataset.id); save(); break; }
    case 'dep-fill': { const f = t.closest('form'); f.querySelector('input').value = t.dataset.left; f.querySelector('input').focus(); return; }
    case 'shuffle': { S.settings.hueOrder = randomPerm(); assignGoalHues(S.goals, true); save(); break; }   // new random colours; goal colours are shared with your partner
    case 'theme': S.settings.theme = t.dataset.v; applyTheme(); save(); break;
    case 'card-del': { const c = S.cards[+t.dataset.i]; if (!c) break;
      const used = Object.values(S.months).reduce((n, m) => n + Object.values(m.expenses || {}).reduce((a, l) => a + l.filter(e => e.card === c.id).length, 0), 0);
      if (used && !confirm(`${used} purchase${used === 1 ? ' is' : 's are'} tagged with ${c.name}. They stay, but lose this card tag. Remove it?`)) return;
      S.cards.splice(+t.dataset.i, 1); save(); break; }
    case 'acc-del': S.accounts.splice(+t.dataset.i, 1); save(); break;
    case 'fx-del': S.categories[+t.dataset.i].fixedItems.splice(+t.dataset.j, 1); save(); break;
    case 'cat-del': S.categories.splice(+t.dataset.i, 1); save(); break;
    case 'src-del': S.sources.splice(+t.dataset.i, 1); save(); break;
    case 'signout': signOut(); return;
    case 'net-retry': retryNow(); return;
    case 'net-signin': screen = 'auth'; authMode = 'signin'; msg = 'Sign in again to keep syncing. Your changes on this device are kept.'; render(); return;
    case 'retry-connect': msg = ''; screen = 'loading'; render(); initCloud(); return;
    case 'use-saved': { const c = cachedCloud(); if (c) { Object.assign(cloud, c); enterApp(true); } return; }
    case 'authmode': authMode = authMode === 'signup' ? 'signin' : 'signup'; msg = ''; break;
    case 'localonly': lsSet(LOCAL_ONLY_KEY, '1'); screen = 'app'; msg = ''; break;
    case 'gosetup': lsSet(LOCAL_ONLY_KEY, null); screen = 'setup'; msg = ''; break;
    case 'perm':
      if ('Notification' in window) Notification.requestPermission().then(() => { render(); maybeNotify(); });
      else alert('Notifications are not supported in this browser. Use the calendar file instead.');
      return;
    case 'ics': download('saving-planner-reminders.ics', makeICS(), 'text/calendar'); return;
    case 'export': download(`saving-planner-${keyOf(new Date())}.json`, JSON.stringify(S, null, 2), 'application/json'); return;
    case 'imp-review': { const ta = document.getElementById('csv'); if (ta) imp.text = ta.value; imp.parsed = parseImport(imp.text, imp.month); imp.sel = new Set(Object.keys(imp.parsed.months)); break; }
    case 'imp-all': imp.sel = new Set(Object.keys(imp.parsed.months)); break;
    case 'imp-none': imp.sel = new Set(); break;
    case 'imp-clear': imp.parsed = null; imp.sel = new Set(); imp.text = ''; break;
    case 'imp-apply': { const r = applyImport(); save(); imp.parsed = null; imp.sel = new Set(); imp.text = '';
      alert(`Imported ${r.n} month${r.n === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped} that already had data` : ''}.`); break; }
    case 'wipe': if (confirm('Erase ALL data on this device? This cannot be undone.')) { S = defaultState(); save(); } break;
    default: return;
  }
  render();
});
async function doAuth(email, password) {
  authEmail = email;
  msg = 'Working…'; render();
  try {
    if (authMode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session) { authMode = 'signin'; msg = 'Account created. Check your email to confirm it, then sign in.'; return render(); }
      authMode = 'signin'; msg = ''; return routeAfterAuth(data.session);
    }
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    msg = ''; await routeAfterAuth(data.session);
  } catch (e) { msg = friendlyError(e); render(); }
}
async function doCreateHousehold(name) {
  try {
    const { data, error } = await sb.rpc('create_household', { p_name: name, p_config: configOf() });
    if (error) throw error;
    cloud.hid = data; msg = ''; await enterApp(false);
  } catch (e) { msg = friendlyError(e); render(); }
}
async function doJoinHousehold(code) {
  try {
    const { data, error } = await sb.rpc('join_household', { p_code: code });
    if (error) throw error;
    S.months = {}; // the household's data replaces whatever is on this device
    cloud.hid = data; msg = ''; await enterApp(false);
  } catch (e) { msg = friendlyError(e); render(); }
}
document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.act === 'imp-text') imp.text = e.target.value; });
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-act]'); if (!f) return;
  e.preventDefault();
  const [i1, i2] = f.querySelectorAll('input'), v1 = i1.value, v2 = i2 ? i2.value : '';
  switch (f.dataset.act) {
    case 'setup': lsSet(SB_KEY, JSON.stringify({ url: v1.trim().replace(/\/+$/, ''), anonKey: v2.trim() })); msg = ''; initCloud(); return;
    case 'auth': doAuth(v1.trim(), v2); return;
    case 'hh-create': doCreateHousehold(v1.trim()); return;
    case 'hh-join': doJoinHousehold(v1); return;
    case 'hh-switch': doSwitchHousehold(v1); return;
    case 'add': {
      const kind = f.dataset.kind, mo = ensureMonth(cur), d = mo[kind === 'i' ? 'income' : 'expenses'], amt = parseFloat(v1), text = v2.replace(/\s+/g, ' ').trim();
      if (!(amt >= 0)) return;
      const entry = { id: uid(), amt, note: text };
      if (kind === 'e') {
        const tag = text ? findTag(text) : null;
        if (tag) { entry.merchant = tag.name; entry.note = ''; }                      // you typed a shop that already has a tag: it joins that tag
        if (cur === keyOf(new Date())) entry.date = todayISO();                         // today's purchases carry today's date
        const toks = entry.merchant ? canonTokens(normMerchant(entry.merchant)) : null, low = text.toLowerCase();
        const twin = entry.date && Object.values(mo.expenses).flat().find(e => e.date === entry.date && Math.abs((Number(e.amt) || 0) - amt) < 0.005 && (toks ? e.merchant && sameMerchant(canonTokens(merchantKeyOf(e)), toks) : (e.note || '').toLowerCase() === low));
        if (twin && !confirm(`You already added ${money(amt)}${entry.merchant ? ' at ' + entry.merchant : text ? ' for ' + text : ''} today. Add it again?`)) return;
      }
      (d[f.dataset.name] = d[f.dataset.name] || []).push(entry); break;
    }
    case 'dep-add': { const mo = ensureMonth(cur), g = findGoal(f.dataset.id); if (!g) return;
      const amt = round2(parseFloat(v1)); if (!(amt > 0)) return;
      const acct = f.querySelector('select').value, today = new Date(), inMonth = keyOf(today) === cur;
      mo.deposits = mo.deposits || {}; (mo.deposits[g.id] = mo.deposits[g.id] || []).push({ id: uid(), amt, account: acct, date: inMonth ? `${keyOf(today)}-${pad(today.getDate())}` : '' });
      g.account = acct; syncTemplate(g); addingDep.delete(g.id); break; }
    case 'entry-save': {
      const m = S.months[cur], list = m && m.expenses[f.dataset.name], e = list && list.find(x => x.id === f.dataset.id), fe = f.elements;
      const amt = parseFloat(fe.eamt.value); if (!e || !(amt >= 0)) return;
      e.amt = amt; e.note = fe.enote.value.trim();
      const mer = fe.emerch.value.replace(/\s+/g, ' ').trim(); if (!mer) delete e.merchant; else { const g = findTag(mer); e.merchant = g ? g.name : mer; }
      const date = fe.edate.value; editEntry = null; entryMsg = '';
      if (!date) delete e.date; else {
        e.date = date; const to = date.slice(0, 7);
        if (to !== cur) {                                              // a date in another month: the expense belongs to that month
          const nowKey = keyOf(new Date());
          const tm = S.months[to] || (to >= nowKey ? ensureMonth(to) : (S.months[to] = { income: {}, expenses: {}, plan: [], done: {} }));
          m.expenses[f.dataset.name] = list.filter(x => x !== e); (tm.expenses[f.dataset.name] = tm.expenses[f.dataset.name] || []).push(e);
          entryMsg = `Moved to ${monthName(to)}, because its date is in that month.`;
        }
      }
      break; }
    case 'goal-add': { const fx = f.elements, amt = fx.gmode.value === 'amt', val = Math.max(0, parseFloat(fx.gval.value) || 0);
      if (!fx.gname.value.trim() || !(val > 0)) return;
      const g = { id: uid(), name: fx.gname.value.trim(), mode: amt ? 'amt' : 'pct', pct: amt ? 0 : Math.min(100, val), fixedAmt: amt ? val : 0, account: '', hue: nextHue() }; S.goals.push(g); ensureMonth(cur).plan.push({ ...g }); closeGoalDialog(); break; }
    case 'card-add': { const n = v1.trim().slice(0, 40); if (n && !S.cards.some(c => c.name.toLowerCase() === n.toLowerCase())) S.cards.push({ id: uid(), name: n }); break; }
    case 'acc-add': { const n = v1.trim(); if (n && !S.accounts.includes(n)) S.accounts.push(n); break; }
    case 'cat-add': S.categories.push({ name: v1.trim(), fixedItems: [] }); break;
    case 'fx-add': { const c = S.categories[+f.dataset.i], amt = Math.max(0, parseFloat(v2) || 0); if (!c || !v1.trim() || !(amt > 0)) return; (c.fixedItems = c.fixedItems || []).push({ id: uid(), name: v1.trim(), amt }); break; }
    case 'src-add': S.sources.push(v1.trim()); break;
  }
  save(); render();
});
document.addEventListener('change', e => {
  const t = e.target, a = t.dataset.act; if (!a) return;
  const i = +t.dataset.i;
  switch (a) {
    case 'goal-name': { const g = findGoal(t.dataset.id); g.name = t.value; syncTemplate(g); save(); renderSoon(); return; }
    case 'goal-total': { const t0 = S.goals.find(x => x.id === t.dataset.id); if (t0) { t0.totalGoal = Math.max(0, parseFloat(t.value) || 0); save(); renderSoon(); } return; }
    case 'goal-val': { const g = findGoal(t.dataset.id), v = Math.max(0, parseFloat(t.value) || 0); if (g.mode === 'amt') g.fixedAmt = v; else g.pct = Math.min(100, v); syncTemplate(g); save(); renderSoon(); return; }
    case 'card-name': { const c = S.cards[i], nv = t.value.trim().slice(0, 40); if (c && nv && nv !== c.name && !S.cards.some(x => x !== c && x.name.toLowerCase() === nv.toLowerCase())) c.name = nv; break; }
    case 'acc-name': { const old = S.accounts[i], nv = t.value.trim();
      if (nv && nv !== old && !S.accounts.includes(nv)) { S.accounts[i] = nv;
        S.goals.forEach(g => { if (g.account === old) g.account = nv; });
        Object.values(S.months).forEach(mo => { (mo.plan || []).forEach(g => { if (g.account === old) g.account = nv; });
          Object.values(mo.deposits || {}).forEach(l => l.forEach(d => { if (d.account === old) d.account = nv; }));
          Object.values(mo.spends || {}).forEach(l => l.forEach(d => { if (d.account === old) d.account = nv; }));
          (mo.transfers || []).forEach(x => { if (x.from === old) x.from = nv; if (x.to === old) x.to = nv; }); }); } break; }
    case 'cat-name': S.categories[i].name = t.value.trim() || S.categories[i].name; break;
    case 'fx-name': { const f = S.categories[i].fixedItems[+t.dataset.j]; if (f) f.name = t.value.trim() || f.name; break; }
    case 'fx-amt': { const f = S.categories[i].fixedItems[+t.dataset.j]; if (f) f.amt = Math.max(0, parseFloat(t.value) || 0); break; }
    case 'src-name': S.sources[i] = t.value.trim() || S.sources[i]; break;
    case 'currency': S.settings.currency = t.value || '$'; break;
    case 'notify': S.settings.notify = t.checked; break;
    case 'imp-sel': t.checked ? imp.sel.add(t.dataset.key) : imp.sel.delete(t.dataset.key); render(); return;
    case 'imp-mode': imp.mode = t.value; return;
    case 'imp-month': imp.month = t.value || keyOf(new Date()); return;
    case 'imp-file': { const f = t.files[0]; if (!f) return;
      f.text().then(txt => { imp.text = txt; imp.parsed = parseImport(txt, imp.month); imp.sel = new Set(Object.keys(imp.parsed.months)); render(); }); return; }
    case 'midday': S.settings.midDay = Math.min(28, Math.max(1, parseInt(t.value) || 15)); break;
    case 'restore': {
      const file = t.files[0]; if (!file) return;
      file.text().then(txt => { try { const d = JSON.parse(txt); if (!d.months) throw 0; S = Object.assign(defaultState(), d); S.settings = Object.assign(defaultState().settings, d.settings); normCats(S.categories); save(); applyTheme(); render(); alert('Backup restored.'); } catch (_) { alert('That file is not a valid backup.'); } });
      return;
    }
    default: return;
  }
  save(); render();
});

/* ---------- move an expense to another category: drag its grip (works with touch and mouse), or use the arrow keys on the grip ---------- */
function moveEntry(id, from, to) {
  const m = S.months[cur]; if (!m || !to || to === from) return false;
  const src = m.expenses[from] || [], i = src.findIndex(e => e.id === id); if (i < 0) return false;
  const [e] = src.splice(i, 1); (m.expenses[to] = m.expenses[to] || []).push(e);
  open.add('e:' + to); save(); return true;
}
let drag = null;
const dropTarget = (x, y) => { const el = document.elementFromPoint(x, y), h = el && el.closest('.row[data-key^="e:"], .entries[data-cat]'); return h ? (h.dataset.cat || h.dataset.key.slice(2)) : null; };
function dragEnd(commit) {
  if (!drag) return; const d = drag; drag = null;
  cancelAnimationFrame(d.raf); if (d.ghost) d.ghost.remove();
  document.body.classList.remove('dragging'); document.querySelectorAll('.drop,.dragging-row').forEach(el => el.classList.remove('drop', 'dragging-row'));
  if (d.active && commit && d.target && moveEntry(d.id, d.from, d.target)) { focusAfterRender = `[data-grip="${d.id}"]`; render(); }
}
document.addEventListener('pointerdown', e => {
  const g = e.target.closest && e.target.closest('.grip'); if (!g || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault(); try { g.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  drag = { id: g.dataset.grip, from: g.dataset.name, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false, target: null, row: g.closest('.entry'), pid: e.pointerId };
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pid) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (!drag.active) {
    if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 5) return;
    drag.active = true; const r = drag.row.getBoundingClientRect();
    drag.ghost = drag.row.cloneNode(true); drag.ghost.classList.add('ghost'); drag.ghost.style.width = r.width + 'px'; drag.ghost.style.left = r.left + 'px'; drag.off = drag.y0 - r.top;
    document.body.appendChild(drag.ghost); drag.row.classList.add('dragging-row'); document.body.classList.add('dragging');
    const tick = () => { if (!drag) return; const y = drag.y, bar = document.getElementById('tabs'), b = bar ? bar.getBoundingClientRect() : null, low = b && b.top > innerHeight / 2, floor = low ? b.top : innerHeight, roof = b && !low ? b.bottom + 20 : 80; if (y < roof) scrollBy(0, -14); else if (y > floor - 70) scrollBy(0, 14); drag.raf = requestAnimationFrame(tick); }; drag.raf = requestAnimationFrame(tick);
  }
  e.preventDefault(); drag.ghost.style.top = (drag.y - drag.off) + 'px';
  const t = dropTarget(drag.x, drag.y); drag.target = t && t !== drag.from ? t : null;
  document.querySelectorAll('.drop').forEach(el => el.classList.remove('drop'));
  if (drag.target) document.querySelectorAll('.row[data-key^="e:"]').forEach(el => { if (el.dataset.key === 'e:' + drag.target) el.classList.add('drop'); });
});
document.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pid) dragEnd(true); });
document.addEventListener('pointercancel', () => dragEnd(false));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && drag) { dragEnd(false); return; }
  const g = e.target.classList && e.target.classList.contains('grip') ? e.target : null; if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault(); const names = [...new Set([...S.categories.map(c => c.name), ...Object.keys((S.months[cur] || { expenses: {} }).expenses)])];
  const to = names[names.indexOf(g.dataset.name) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (to && moveEntry(g.dataset.grip, g.dataset.name, to)) { focusAfterRender = `[data-grip="${g.dataset.grip}"]`; render(); }
});

/* ---------- boot ---------- */
/* A phone can keep the app open for days, still running the version it started with. When it comes back to the front,
   compare the published files with the ones seen at start and reload if they changed (never while something is being typed). */
let builtFrom = null;
async function publishedVersion() {
  const tags = await Promise.all(['index.html', 'app.js', 'savings.js', 'tags.js', 'ai.js', 'cats.js', 'styles.css'].map(async f => {
    const r = await fetch(f, { method: 'HEAD', cache: 'no-store' }); if (!r.ok) throw new Error('offline'); return (r.headers.get('etag') || r.headers.get('last-modified') || '').replace(/^W\//, ''); }));
  return tags.every(Boolean) ? tags.join() : null;
}
async function checkForUpdate() {
  try {
    const v = await publishedVersion(); if (!v) return;
    if (!builtFrom) { builtFrom = v; return; }
    const a = document.activeElement, busy = document.querySelector('dialog[open], .editing, .depform') || editing.size || drag || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || ai.files.length;
    if (v !== builtFrom && !busy) location.reload();
  } catch (e) { /* offline: try again next time */ }
}
if (location.protocol !== 'file:') checkForUpdate();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  checkForUpdate();
  if (cloud.on) await syncAll();
  softRender(); maybeNotify();
});
window.addEventListener('online', async () => { renderNetBar(); if (cloud.on) { setStatus('Syncing…'); if (await syncAll()) { subscribe(); softRender(); } } });
window.addEventListener('offline', () => { if (cloud.on) setStatus(statusFor('offline')); renderNetBar(); });
applyTheme();
screen = 'loading';
render();
initCloud().then(maybeNotify);
