// Shared live-poll layer: anonymous session votes in Firebase Realtime Database.
import { firebaseConfig } from './config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';

export const QS = {
  sample: { t: 'Sample Preference', o: { moist: 'Daily Moisture', bright: 'Brightening Care', base: 'Base Makeup', uv: 'UV Protection', lip: 'Lip & Color' } },
  keio: { t: 'KEIO Membership Interest', o: { have: 'Already have a KEIO card', apply: 'Want to apply', none: 'Not now' } },
  exp: { t: 'Beauty Experience Preference', o: { pbs: 'Personal Beauty Sessions', color: 'The Color Edit', bag: 'Makeup Bag Edit', portrait: 'Portrait Day' } },
  benefit: { t: 'Membership Benefit Preference', o: { refill: 'Extra rewards for refills', events: 'Priority access to beauty events', factory: 'Factory & research center visits', testing: 'Product testing & research' } }
};

// One anonymous session id per browser (no personal data).
function sessionId() {
  const mk = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return 's' + [...a].map(b => b.toString(16).padStart(2, '0')).join(''); };
  try { let s = localStorage.getItem('jamp_sid'); if (!s || !/^s[0-9a-f]{24}$/.test(s)) { s = mk(); localStorage.setItem('jamp_sid', s); } return s; }
  catch (e) { return window._jampSid || (window._jampSid = mk()); }
}

export const state = { status: 'connecting', round: null, votes: {}, counts: null, total: 0, mine: {} };
const subs = new Set();
export function onChange(fn) { subs.add(fn); fn(state); return () => subs.delete(fn); }
const emit = () => subs.forEach(f => { try { f(state); } catch (e) { console.error(e); } });

let fb = null, db = null, sid = null;

function tally() {
  const counts = {}; for (const q in QS) { counts[q] = { n: 0 }; for (const k in QS[q].o) counts[q][k] = 0; }
  let total = 0; const r = state.round ?? 0;
  for (const id in state.votes) {
    const v = state.votes[id]; if (!v || v.r !== r) continue;
    let any = false;
    for (const q in QS) { const k = v[q]; if (typeof k === 'string' && k in QS[q].o) { counts[q][k]++; counts[q].n++; any = true; } }
    if (any) total++;
  }
  state.counts = counts; state.total = total;
  const m = state.votes[sid]; state.mine = (m && m.r === r) ? m : {};
}

export async function start() {
  sid = sessionId();
  if (!firebaseConfig) { state.status = 'off'; emit(); return; }
  const timer = setTimeout(() => { if (state.status === 'connecting') { state.status = 'slow'; emit(); } }, 10000);
  try {
    const [app, rtdb] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-database.js')]);
    fb = rtdb; db = rtdb.getDatabase(app.initializeApp(firebaseConfig));
    let gotR = false, gotV = false;
    const ready = () => { if (gotR && gotV) { clearTimeout(timer); state.status = 'live'; tally(); emit(); } };
    rtdb.onValue(rtdb.ref(db, 'round'), s => { const v = s.val(); state.round = typeof v === 'number' ? v : 0; gotR = true; ready(); }, err);
    rtdb.onValue(rtdb.ref(db, 'votes'), s => { state.votes = s.val() || {}; gotV = true; ready(); }, err);
    rtdb.onValue(rtdb.ref(db, '.info/connected'), s => { if (state.status === 'live' || state.status === 'offline') { state.status = s.val() ? 'live' : 'offline'; emit(); } });
  } catch (e) { clearTimeout(timer); console.error(e); state.status = 'error'; emit(); }
}
function err(e) { console.error(e); state.status = 'error'; emit(); }

// Record or change this session's answer to one question (one vote per question per session).
export async function vote(q, k) {
  if (!db || !(q in QS) || !(k in QS[q].o)) return false;
  const r = state.round ?? 0;
  const cur = state.votes[sid];
  const next = (cur && cur.r === r) ? { ...cur } : { r };
  if (next[q] === k) return true;
  next[q] = k; next.t = Date.now();
  state.votes = { ...state.votes, [sid]: next }; tally(); emit();
  try { await fb.set(fb.ref(db, 'votes/' + sid), next); return true; } catch (e) { console.error(e); return false; }
}

// Presenter-only: start a new round so earlier votes stop counting. The PIN is checked by the database rules.
export async function reset(pin) {
  if (!db) return 'off';
  if (!/^[0-9]{4,12}$/.test(pin)) return 'denied';
  const n = (state.round ?? 0) + 1;
  try { await fb.update(fb.ref(db), { round: n, ['ctl/' + pin + '/round']: n }); return 'ok'; }
  catch (e) { return /permission/i.test(String(e && (e.code || e.message))) ? 'denied' : 'error'; }
}

// Render one results block as HTML (labels are fixed strings from QS; values are numbers).
export function resultsHTML(q, opts = {}) {
  const c = state.counts && state.counts[q]; const n = c ? c.n : 0; const mine = state.mine[q];
  const rows = Object.entries(QS[q].o).map(([k, label]) => {
    const v = c ? c[k] : 0; const p = n ? Math.round(v / n * 100) : 0;
    return `<div class="lr${mine === k ? ' me' : ''}"><div class="lt"><span>${label}</span><b>${p}% <small>· ${v}</small></b></div><div class="lb"><i style="width:${n ? Math.max(p, v ? 2 : 0) : 0}%"></i></div></div>`;
  }).join('');
  return `<div class="live${opts.big ? ' big' : ''}"><div class="lh"><span class="dot s-${state.status}"></span><b>${opts.title || 'Live Results'}</b><small>${statusText()}</small></div>${opts.sub ? `<p class="lq">${opts.sub}</p>` : ''}${rows}<p class="ln">Total Responses: <b>${n}</b></p></div>`;
}
export function statusText() {
  return { live: 'Live', connecting: 'Connecting…', slow: 'Still connecting…', offline: 'Reconnecting…', error: 'Unavailable', off: 'Not connected' }[state.status] || '';
}
