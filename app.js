/* ═══════════════════════════════════════════
   SHIFTLEDGER — app.js
   Full Supabase + Vanilla JS implementation
═══════════════════════════════════════════ */

// ──────────────────────────────────────────
// ① CONFIGURATION — Replace with your values
// ──────────────────────────────────────────
const SUPABASE_URL = 'https://fmwhlvrdfgalgsxtmlez.supabase.co';       // e.g. https://xxxx.supabase.co
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZtd2hsdnJkZmdhbGdzeHRtbGV6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc3MTYwNTMsImV4cCI6MjA5MzI5MjA1M30.3CA1BZNtIYH7KbP3cxuUoPLprkuMEW6vMQ0zNwUtY1E'; // Public anon key from Supabase dashboard

const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
// ──────────────────────────────────────────
// ② SHIFT ENGINE — fully configurable
// ──────────────────────────────────────────

// Default shift boundaries (hour in 24h format)
const SHIFT_DEFAULTS = { s1: 6, s2: 14, s3: 22 };

function loadShiftConfig() {
  try {
    const saved = localStorage.getItem('shiftledger_shifts');
    return saved ? JSON.parse(saved) : { ...SHIFT_DEFAULTS };
  } catch { return { ...SHIFT_DEFAULTS }; }
}

function saveShiftConfig(cfg) {
  localStorage.setItem('shiftledger_shifts', JSON.stringify(cfg));
}

function getShiftInfo(date = new Date()) {
  const cfg = loadShiftConfig();
  const h = date.getHours();
  let shiftNumber, shiftDate;

  // Shift 1: s1 → s2
  // Shift 2: s2 → s3
  // Shift 3: s3 → s1 (wraps midnight)
  if (h >= cfg.s1 && h < cfg.s2) {
    shiftNumber = 1;
    shiftDate = toLocalDateString(date);
  } else if (h >= cfg.s2 && h < cfg.s3) {
    shiftNumber = 2;
    shiftDate = toLocalDateString(date);
  } else {
    shiftNumber = 3;
    // If past midnight (before shift 1 starts), shift date = yesterday
    if (h < cfg.s1) {
      const prev = new Date(date);
      prev.setDate(prev.getDate() - 1);
      shiftDate = toLocalDateString(prev);
    } else {
      shiftDate = toLocalDateString(date);
    }
  }
  return { shiftNumber, shiftDate };
}

function toLocalDateString(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shiftLabel(n) {
  const cfg = loadShiftConfig();
  const pad = h => String(h).padStart(2, '0') + ':00';
  const labels = {
    1: `S1 · ${pad(cfg.s1)}–${pad(cfg.s2)}`,
    2: `S2 · ${pad(cfg.s2)}–${pad(cfg.s3)}`,
    3: `S3 · ${pad(cfg.s3)}–${pad(cfg.s1)}`
  };
  return labels[n] || `S${n}`;
}

function shiftTimeRange(n) {
  const cfg = loadShiftConfig();
  const pad = h => String(h).padStart(2, '0') + ':00';
  const ranges = {
    1: `${pad(cfg.s1)} – ${pad(cfg.s2)}`,
    2: `${pad(cfg.s2)} – ${pad(cfg.s3)}`,
    3: `${pad(cfg.s3)} – ${pad(cfg.s1)}`
  };
  return ranges[n] || '—';
}

// ──────────────────────────────────────────
// ③ APP STATE
// ──────────────────────────────────────────
let currentUser = null;
let userRole = 'user'; // 'admin' | 'user'
let paymentMethods = [];
let currentType = 'IN';
let defaultFeePercent = 0;
let isOverride = false;
let realtimeChannel = null;
let chartsInit = false;
let shiftChart, dailyChart, methodChart;
let allTxFilter = { shift: 'all', date: toLocalDateString(new Date()) };
let editingMethodId = null;

// ──────────────────────────────────────────
// ④ UTILITY
// ──────────────────────────────────────────
function fmt(n) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);
}
function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function fmtDate(ts) {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function showToast(msg, type = '') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast show ${type ? 'toast-' + type : ''}`;
  setTimeout(() => t.className = 'toast hidden', 3000);
}

function setAuthMessage(msg, success = false) {
  const el = document.getElementById('auth-message');
  el.textContent = msg;
  el.className = 'auth-message' + (success ? ' success' : '');
}

// ──────────────────────────────────────────
// ⑤ AUTH
// ──────────────────────────────────────────
document.querySelectorAll('.auth-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('auth-' + tab.dataset.tab).classList.add('active');
    setAuthMessage('');
  });
});

document.getElementById('btn-login').addEventListener('click', async () => {
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  if (!email || !password) return setAuthMessage('Please fill in all fields.');
  const btn = document.getElementById('btn-login');
  btn.disabled = true; btn.textContent = 'Signing in...';
  const { error } = await db.auth.signInWithPassword({ email, password });
  btn.disabled = false; btn.textContent = 'Sign In';
  if (error) setAuthMessage(error.message);
});

document.getElementById('btn-register').addEventListener('click', async () => {
  const email = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  const name = document.getElementById('reg-name').value.trim();
  if (!email || !password || !name) return setAuthMessage('Please fill in all fields.');
  const btn = document.getElementById('btn-register');
  btn.disabled = true; btn.textContent = 'Creating account...';
  const { error } = await db.auth.signUp({
    email, password,
    options: { data: { full_name: name } }
  });
  btn.disabled = false; btn.textContent = 'Create Account';
  if (error) setAuthMessage(error.message);
  else setAuthMessage('Account created! Check your email to confirm, then sign in.', true);
});

document.getElementById('btn-signout').addEventListener('click', () => db.auth.signOut());

// ──────────────────────────────────────────
// ⑥ AUTH STATE LISTENER
// ──────────────────────────────────────────
db.auth.onAuthStateChange(async (event, session) => {
  if (session?.user) {
    currentUser = session.user;
    await detectRole();
    showApp();
  } else {
    currentUser = null;
    userRole = 'user';
    showAuth();
    stopRealtime();
  }
});

async function detectRole() {
  // Check user_metadata for role (set via Supabase dashboard / admin API)
  const meta = currentUser.user_metadata || {};
  userRole = meta.role === 'admin' ? 'admin' : 'user';
}

function showApp() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  initApp();
}

function showAuth() {
  document.getElementById('auth-screen').classList.remove('hidden');
  document.getElementById('app').classList.add('hidden');
}

// ──────────────────────────────────────────
// ⑦ APP INIT
// ──────────────────────────────────────────
async function initApp() {
  // User info
  document.getElementById('user-email-display').textContent = currentUser.email;
  document.getElementById('user-role-display').textContent = userRole.toUpperCase();

  // Admin elements
  if (userRole === 'admin') {
    document.querySelectorAll('.admin-only').forEach(el => el.classList.remove('hidden'));
  }

  // Date
  document.getElementById('filter-date').value = toLocalDateString(new Date());
  document.getElementById('page-date').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  startClock();
  updateShiftUI();
  await loadPaymentMethods();
  await loadTodayData();
  startRealtime();
  setupNavigation();
  setupEntryForm();
  setupFilterBar();
}

// ──────────────────────────────────────────
// ⑧ CLOCK & SHIFT UI
// ──────────────────────────────────────────
function startClock() {
  const tick = () => {
    const now = new Date();
    document.getElementById('live-clock').textContent =
      now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    updateShiftUI(now);
  };
  tick();
  setInterval(tick, 1000);
}

function updateShiftUI(now = new Date()) {
  const { shiftNumber } = getShiftInfo(now);

  document.getElementById('sidebar-shift').textContent = `Shift ${shiftNumber}`;
  document.getElementById('topbar-shift').textContent = `${shiftNumber}`;
  document.getElementById('entry-shift-tag').textContent = `Shift ${shiftNumber} · ${shiftTimeRange(shiftNumber)}`;
  document.getElementById('entry-shift-date').textContent = `Date: ${getShiftInfo(now).shiftDate}`;

  // Update shift card times in dashboard
  [1, 2, 3].forEach(n => {
    const card = document.getElementById(`shift-card-${n}`);
    card.classList.toggle('current', n === shiftNumber);
    const timeEl = card.querySelector('.shift-time');
    if (timeEl) timeEl.textContent = shiftTimeRange(n);
  });
}

// ──────────────────────────────────────────
// ⑨ NAVIGATION
// ──────────────────────────────────────────
function setupNavigation() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
      const view = item.dataset.view;
      document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      item.classList.add('active');
      document.getElementById(`view-${view}`).classList.add('active');
      document.getElementById('page-title').textContent = {
        dashboard: 'Dashboard', transactions: 'Transactions',
        analytics: 'Analytics', admin: 'Admin', settings: 'Settings'
      }[view] || view;

      if (view === 'analytics') renderCharts();
      if (view === 'transactions') loadAllTransactions();
      if (view === 'settings') initSettingsView();
      if (view === 'admin' && userRole === 'admin') {
        loadAdminMethods();
        loadAdminTransactions();
      }
    });
  });
}

// ──────────────────────────────────────────
// ⑩ PAYMENT METHODS
// ──────────────────────────────────────────
async function loadPaymentMethods() {
  const { data, error } = await db.from('payment_methods').select('*').order('name');
  if (error) { showToast('Could not load payment methods', 'error'); return; }
  paymentMethods = data || [];
  populateMethodDropdown();
}

function populateMethodDropdown() {
  const sel = document.getElementById('entry-method');
  const current = sel.value;
  sel.innerHTML = '<option value="">Select method...</option>';
  paymentMethods.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    sel.appendChild(opt);
  });
  if (current) sel.value = current;
}

function getMethod(id) {
  return paymentMethods.find(m => m.id === id) || null;
}

// ──────────────────────────────────────────
// ⑪ ENTRY FORM
// ──────────────────────────────────────────
function setupEntryForm() {
  // Type toggle
  document.getElementById('type-in').addEventListener('click', () => setType('IN'));
  document.getElementById('type-out').addEventListener('click', () => setType('OUT'));

  // Amount / method / fee inputs → recalculate preview
  document.getElementById('entry-amount').addEventListener('input', recalcPreview);
  document.getElementById('entry-method').addEventListener('change', onMethodChange);
  document.getElementById('entry-fee-pct').addEventListener('input', onFeeChange);

  // Submit
  document.getElementById('btn-submit').addEventListener('click', submitTransaction);
}

function setType(type) {
  currentType = type;
  document.getElementById('type-in').classList.toggle('active', type === 'IN');
  document.getElementById('type-out').classList.toggle('active', type === 'OUT');
  document.getElementById('preview-label').textContent = type === 'IN' ? 'Net Received' : 'Total Cost';
  onMethodChange();
}

function onMethodChange() {
  const methodId = document.getElementById('entry-method').value;
  const method = getMethod(methodId);
  if (method) {
    const pct = currentType === 'IN' ? method.default_in_fee_percent : method.default_out_fee_percent;
    defaultFeePercent = pct;
    document.getElementById('entry-fee-pct').value = pct;
    isOverride = false;
    document.getElementById('override-indicator').classList.add('hidden');
  }
  recalcPreview();
}

function onFeeChange() {
  const methodId = document.getElementById('entry-method').value;
  const method = getMethod(methodId);
  const enteredPct = parseFloat(document.getElementById('entry-fee-pct').value) || 0;
  if (method) {
    const def = currentType === 'IN' ? method.default_in_fee_percent : method.default_out_fee_percent;
    isOverride = enteredPct !== def;
    document.getElementById('override-indicator').classList.toggle('hidden', !isOverride);
  }
  recalcPreview();
}

function recalcPreview() {
  const amount = parseFloat(document.getElementById('entry-amount').value) || 0;
  const feePct = parseFloat(document.getElementById('entry-fee-pct').value) || 0;
  const { feeAmt, finalAmt } = calcFee(amount, feePct, currentType);
  document.getElementById('preview-fee').textContent = fmt(feeAmt);
  document.getElementById('preview-final').textContent = fmt(finalAmt);
}

function calcFee(amount, feePct, type) {
  const feeAmt = amount * (feePct / 100);
  const finalAmt = type === 'IN' ? amount - feeAmt : amount + feeAmt;
  return { feeAmt, finalAmt };
}

async function submitTransaction() {
  const amount = parseFloat(document.getElementById('entry-amount').value);
  const methodId = document.getElementById('entry-method').value;
  const feePct = parseFloat(document.getElementById('entry-fee-pct').value) || 0;

  if (!amount || amount <= 0) return showToast('Enter a valid amount', 'error');
  if (!methodId) return showToast('Select a payment method', 'error');

  const { feeAmt, finalAmt } = calcFee(amount, feePct, currentType);
  const { shiftNumber, shiftDate } = getShiftInfo();

  const btn = document.getElementById('btn-submit');
  btn.disabled = true;
  document.getElementById('submit-text').textContent = 'Recording...';

  const { error } = await db.from('transactions').insert({
    user_id: currentUser.id,
    type: currentType,
    amount,
    payment_method_id: methodId,
    fee_percent: feePct,
    fee_amount: feeAmt,
    final_amount: finalAmt,
    is_manual_override: isOverride,
    shift_number: shiftNumber,
    shift_date: shiftDate
  });

  btn.disabled = false;
  document.getElementById('submit-text').textContent = 'Record Transaction';

  if (error) {
    showToast('Failed to record: ' + error.message, 'error');
  } else {
    showToast(`${currentType} of ${fmt(amount)} recorded ✓`, 'success');
    resetEntryForm();
    await loadTodayData();
  }
}

function resetEntryForm() {
  document.getElementById('entry-amount').value = '';
  document.getElementById('entry-fee-pct').value = defaultFeePercent || '';
  isOverride = false;
  document.getElementById('override-indicator').classList.add('hidden');
  document.getElementById('preview-fee').textContent = '$0.00';
  document.getElementById('preview-final').textContent = '$0.00';
  document.getElementById('entry-amount').focus();
}

// ──────────────────────────────────────────
// ⑫ TODAY'S DATA (Dashboard)
// ──────────────────────────────────────────
async function loadTodayData() {
  const today = toLocalDateString(new Date());

  let query = db
    .from('transactions')
    .select('*, payment_methods(name)')
    .eq('shift_date', today)
    .order('created_at', { ascending: false });

  // Non-admin only sees own
  if (userRole !== 'admin') {
    query = query.eq('user_id', currentUser.id);
  }

  const { data, error } = await query;
  if (error) return;

  const txs = data || [];
  renderFeed(txs);
  renderKPIs(txs);
  renderShiftSummaries(txs);
}

function renderFeed(txs) {
  const tbody = document.getElementById('feed-tbody');
  document.getElementById('tx-count').textContent = `${txs.length} today`;

  if (txs.length === 0) {
    tbody.innerHTML = '<tr class="feed-empty"><td colspan="7">No transactions yet today.</td></tr>';
    return;
  }

  tbody.innerHTML = txs.map((tx, i) => `
    <tr class="${i === 0 ? 'tx-new' : ''}">
      <td>${fmtTime(tx.created_at)}</td>
      <td><span class="badge-${tx.type.toLowerCase()}">${tx.type}</span></td>
      <td>${fmt(tx.amount)}</td>
      <td>${fmt(tx.fee_amount)}</td>
      <td>${fmt(tx.final_amount)}</td>
      <td>${tx.payment_methods?.name || '—'}</td>
      <td><span class="badge-shift">${shiftLabel(tx.shift_number)}</span></td>
    </tr>
  `).join('');
}

function renderKPIs(txs) {
  const totalIn = txs.filter(t => t.type === 'IN').reduce((s, t) => s + t.amount, 0);
  const totalOut = txs.filter(t => t.type === 'OUT').reduce((s, t) => s + t.amount, 0);
  const fees = txs.reduce((s, t) => s + t.fee_amount, 0);
  document.getElementById('kpi-in').textContent = fmt(totalIn);
  document.getElementById('kpi-out').textContent = fmt(totalOut);
  document.getElementById('kpi-net').textContent = fmt(totalIn - totalOut);
  document.getElementById('kpi-fees').textContent = fmt(fees);
}

function renderShiftSummaries(txs) {
  [1, 2, 3].forEach(n => {
    const s = txs.filter(t => t.shift_number === n);
    const inAmt = s.filter(t => t.type === 'IN').reduce((sum, t) => sum + t.amount, 0);
    const outAmt = s.filter(t => t.type === 'OUT').reduce((sum, t) => sum + t.amount, 0);
    const fees = s.reduce((sum, t) => sum + t.fee_amount, 0);
    document.getElementById(`s${n}-in`).textContent = fmt(inAmt);
    document.getElementById(`s${n}-out`).textContent = fmt(outAmt);
    document.getElementById(`s${n}-net`).textContent = fmt(inAmt - outAmt);
    document.getElementById(`s${n}-fees`).textContent = fmt(fees);
  });
}

// ──────────────────────────────────────────
// ⑬ ALL TRANSACTIONS VIEW
// ──────────────────────────────────────────
function setupFilterBar() {
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      allTxFilter.shift = btn.dataset.shift;
      loadAllTransactions();
    });
  });
  document.getElementById('filter-date').addEventListener('change', e => {
    allTxFilter.date = e.target.value;
    loadAllTransactions();
  });
}

async function loadAllTransactions() {
  const tbody = document.getElementById('all-tx-tbody');
  tbody.innerHTML = '<tr class="feed-empty"><td colspan="10">Loading...</td></tr>';

  let query = db
    .from('transactions')
    .select('*, payment_methods(name)')
    .eq('shift_date', allTxFilter.date)
    .order('created_at', { ascending: false });

  if (userRole !== 'admin') query = query.eq('user_id', currentUser.id);
  if (allTxFilter.shift !== 'all') query = query.eq('shift_number', parseInt(allTxFilter.shift));

  const { data, error } = await query;
  if (error) { tbody.innerHTML = '<tr class="feed-empty"><td colspan="10">Error loading data.</td></tr>'; return; }

  const txs = data || [];
  document.getElementById('tx-count-all').textContent = `${txs.length} records`;

  if (txs.length === 0) {
    tbody.innerHTML = '<tr class="feed-empty"><td colspan="10">No transactions found.</td></tr>';
    return;
  }

  tbody.innerHTML = txs.map(tx => `
    <tr>
      <td>${fmtDate(tx.created_at)}</td>
      <td>${fmtTime(tx.created_at)}</td>
      <td><span class="badge-${tx.type.toLowerCase()}">${tx.type}</span></td>
      <td>${fmt(tx.amount)}</td>
      <td>${tx.fee_percent}%</td>
      <td>${fmt(tx.fee_amount)}</td>
      <td>${fmt(tx.final_amount)}</td>
      <td>${tx.payment_methods?.name || '—'}</td>
      <td><span class="badge-shift">${shiftLabel(tx.shift_number)}</span></td>
      <td>${tx.is_manual_override ? '<span class="badge-override">OVERRIDE</span>' : '—'}</td>
    </tr>
  `).join('');
}

// ──────────────────────────────────────────
// ⑭ REALTIME
// ──────────────────────────────────────────
function startRealtime() {
  if (realtimeChannel) realtimeChannel.unsubscribe();
  realtimeChannel = db
    .channel('tx-feed')
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'transactions',
      filter: userRole === 'admin' ? undefined : `user_id=eq.${currentUser.id}`
    }, async (payload) => {
      await loadTodayData();
      // If analytics tab open, refresh
      if (document.getElementById('view-analytics').classList.contains('active')) renderCharts();
    })
    .subscribe();
}

function stopRealtime() {
  if (realtimeChannel) { realtimeChannel.unsubscribe(); realtimeChannel = null; }
}

// ──────────────────────────────────────────
// ⑮ CHARTS (Analytics)
// ──────────────────────────────────────────
const CHART_DEFAULTS = {
  plugins: { legend: { labels: { color: '#8a90aa', font: { family: 'DM Mono', size: 11 } } } },
  scales: {
    x: { ticks: { color: '#555d7a', font: { family: 'DM Mono', size: 11 } }, grid: { color: '#2a2f45' } },
    y: { ticks: { color: '#555d7a', font: { family: 'DM Mono', size: 11 }, callback: v => '$' + v.toLocaleString() }, grid: { color: '#2a2f45' } }
  }
};

async function renderCharts() {
  const today = toLocalDateString(new Date());
  let query = db.from('transactions').select('*, payment_methods(name)').eq('shift_date', today);
  if (userRole !== 'admin') query = query.eq('user_id', currentUser.id);
  const { data } = await query;
  const txs = data || [];

  // ─ Shift bar chart
  const shiftData = [1, 2, 3].map(n => {
    const s = txs.filter(t => t.shift_number === n);
    return {
      in: s.filter(t => t.type === 'IN').reduce((a, t) => a + t.amount, 0),
      out: s.filter(t => t.type === 'OUT').reduce((a, t) => a + t.amount, 0)
    };
  });

  destroyChart(shiftChart);
  shiftChart = new Chart(document.getElementById('chart-shifts'), {
    type: 'bar',
    data: {
      labels: ['Shift 1 (06–14)', 'Shift 2 (14–22)', 'Shift 3 (22–06)'],
      datasets: [
        { label: 'IN', data: shiftData.map(s => s.in), backgroundColor: 'rgba(47,209,138,0.7)', borderRadius: 4 },
        { label: 'OUT', data: shiftData.map(s => s.out), backgroundColor: 'rgba(240,77,106,0.7)', borderRadius: 4 }
      ]
    },
    options: { ...CHART_DEFAULTS, responsive: true, maintainAspectRatio: true }
  });

  // ─ Daily trend (last 7 days)
  const dates = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() - (6 - i));
    return toLocalDateString(d);
  });

  let trendQuery = db.from('transactions').select('shift_date,type,amount').in('shift_date', dates);
  if (userRole !== 'admin') trendQuery = trendQuery.eq('user_id', currentUser.id);
  const { data: trendData } = await trendQuery;
  const trend = trendData || [];

  destroyChart(dailyChart);
  dailyChart = new Chart(document.getElementById('chart-daily'), {
    type: 'line',
    data: {
      labels: dates.map(d => d.slice(5)),
      datasets: [
        {
          label: 'IN', borderColor: '#2fd18a', backgroundColor: 'rgba(47,209,138,0.1)',
          data: dates.map(d => trend.filter(t => t.shift_date === d && t.type === 'IN').reduce((a, t) => a + t.amount, 0)),
          tension: 0.4, fill: true, pointRadius: 4
        },
        {
          label: 'OUT', borderColor: '#f04d6a', backgroundColor: 'rgba(240,77,106,0.1)',
          data: dates.map(d => trend.filter(t => t.shift_date === d && t.type === 'OUT').reduce((a, t) => a + t.amount, 0)),
          tension: 0.4, fill: true, pointRadius: 4
        }
      ]
    },
    options: { ...CHART_DEFAULTS, responsive: true, maintainAspectRatio: true }
  });

  // ─ Payment method pie
  const methodTotals = {};
  txs.forEach(tx => {
    const name = tx.payment_methods?.name || 'Unknown';
    methodTotals[name] = (methodTotals[name] || 0) + tx.amount;
  });
  const methodNames = Object.keys(methodTotals);
  const colors = ['#f5a623', '#2fd18a', '#f04d6a', '#7c83f5', '#4eb8e8', '#e878c0'];

  destroyChart(methodChart);
  methodChart = new Chart(document.getElementById('chart-methods'), {
    type: 'pie',
    data: {
      labels: methodNames.length ? methodNames : ['No data'],
      datasets: [{
        data: methodNames.length ? methodNames.map(n => methodTotals[n]) : [1],
        backgroundColor: colors,
        borderColor: '#141720',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { labels: { color: '#8a90aa', font: { family: 'DM Mono', size: 11 } } }
      }
    }
  });
}

function destroyChart(c) { if (c) { try { c.destroy(); } catch(e){} } }

// ──────────────────────────────────────────
// ⑯ ADMIN — PAYMENT METHODS
// ──────────────────────────────────────────
async function loadAdminMethods() {
  const tbody = document.getElementById('methods-tbody');
  const { data, error } = await db.from('payment_methods').select('*').order('name');
  if (error) { tbody.innerHTML = '<tr class="feed-empty"><td colspan="4">Error loading.</td></tr>'; return; }
  paymentMethods = data || [];
  populateMethodDropdown();

  if (!paymentMethods.length) {
    tbody.innerHTML = '<tr class="feed-empty"><td colspan="4">No payment methods yet. Add one above.</td></tr>';
    return;
  }
  tbody.innerHTML = paymentMethods.map(m => `
    <tr>
      <td>${m.name}</td>
      <td>${m.default_in_fee_percent}%</td>
      <td>${m.default_out_fee_percent}%</td>
      <td>
        <button class="btn-secondary" onclick="editMethod('${m.id}')" style="font-size:11px;padding:0.25rem 0.6rem;margin-right:0.4rem">Edit</button>
        <button class="btn-danger" onclick="deleteMethod('${m.id}')">Delete</button>
      </td>
    </tr>
  `).join('');
}

document.getElementById('btn-add-method').addEventListener('click', () => {
  editingMethodId = null;
  document.getElementById('method-name').value = '';
  document.getElementById('method-in-fee').value = '';
  document.getElementById('method-out-fee').value = '';
  document.getElementById('method-form').classList.remove('hidden');
  document.getElementById('method-name').focus();
});
document.getElementById('btn-cancel-method').addEventListener('click', () => {
  document.getElementById('method-form').classList.add('hidden');
  editingMethodId = null;
});

window.editMethod = (id) => {
  const m = paymentMethods.find(x => x.id === id);
  if (!m) return;
  editingMethodId = id;
  document.getElementById('method-name').value = m.name;
  document.getElementById('method-in-fee').value = m.default_in_fee_percent;
  document.getElementById('method-out-fee').value = m.default_out_fee_percent;
  document.getElementById('method-form').classList.remove('hidden');
  document.getElementById('method-name').focus();
};

window.deleteMethod = async (id) => {
  if (!confirm('Delete this payment method?')) return;
  const { error } = await db.from('payment_methods').delete().eq('id', id);
  if (error) showToast('Delete failed: ' + error.message, 'error');
  else { showToast('Method deleted', 'success'); loadAdminMethods(); }
};

document.getElementById('btn-save-method').addEventListener('click', async () => {
  const name = document.getElementById('method-name').value.trim();
  const inFee = parseFloat(document.getElementById('method-in-fee').value) || 0;
  const outFee = parseFloat(document.getElementById('method-out-fee').value) || 0;
  if (!name) return showToast('Enter a method name', 'error');

  const payload = { name, default_in_fee_percent: inFee, default_out_fee_percent: outFee };
  let error;

  if (editingMethodId) {
    ({ error } = await db.from('payment_methods').update(payload).eq('id', editingMethodId));
  } else {
    ({ error } = await db.from('payment_methods').insert(payload));
  }

  if (error) showToast('Save failed: ' + error.message, 'error');
  else {
    showToast(editingMethodId ? 'Method updated' : 'Method added', 'success');
    document.getElementById('method-form').classList.add('hidden');
    editingMethodId = null;
    loadAdminMethods();
  }
});

async function loadAdminTransactions() {
  const tbody = document.getElementById('admin-tx-tbody');
  const today = toLocalDateString(new Date());
  const { data, error } = await db
    .from('transactions')
    .select('*, payment_methods(name)')
    .eq('shift_date', today)
    .order('created_at', { ascending: false });

  if (error) { tbody.innerHTML = '<tr class="feed-empty"><td colspan="8">Error.</td></tr>'; return; }
  const txs = data || [];
  if (!txs.length) { tbody.innerHTML = '<tr class="feed-empty"><td colspan="8">No activity today.</td></tr>'; return; }

  tbody.innerHTML = txs.map(tx => `
    <tr>
      <td>${tx.user_id.slice(0, 8)}…</td>
      <td>${fmtTime(tx.created_at)}</td>
      <td><span class="badge-${tx.type.toLowerCase()}">${tx.type}</span></td>
      <td>${fmt(tx.amount)}</td>
      <td>${fmt(tx.fee_amount)}</td>
      <td>${fmt(tx.final_amount)}</td>
      <td>${tx.payment_methods?.name || '—'}</td>
      <td><span class="badge-shift">${shiftLabel(tx.shift_number)}</span></td>
    </tr>
  `).join('');
}

// ──────────────────────────────────────────
// ⑰ SETTINGS VIEW
// ──────────────────────────────────────────
let editingMethodIdS = null;

function initSettingsView() {
  loadShiftInputs();
  renderShiftPreview();
  loadSettingsMethods();
  setupSettingsMethodForm();
}

// ── Shift Config ──────────────────────────
function loadShiftInputs() {
  const cfg = loadShiftConfig();
  document.getElementById('shift1-start').value = cfg.s1;
  document.getElementById('shift2-start').value = cfg.s2;
  document.getElementById('shift3-start').value = cfg.s3;

  // Live preview on change
  ['shift1-start', 'shift2-start', 'shift3-start'].forEach(id => {
    document.getElementById(id).oninput = renderShiftPreview;
  });
}

function renderShiftPreview() {
  const s1 = parseInt(document.getElementById('shift1-start').value) || 6;
  const s2 = parseInt(document.getElementById('shift2-start').value) || 14;
  const s3 = parseInt(document.getElementById('shift3-start').value) || 22;
  const pad = h => String(h).padStart(2,'0') + ':00';

  document.getElementById('shift-preview-bar').innerHTML = `
    <span class="shift-preview-seg">
      <span class="shift-preview-dot"></span>
      <strong>Shift 1</strong> ${pad(s1)} → ${pad(s2)}
    </span>
    <span class="shift-preview-seg">
      <span class="shift-preview-dot s2"></span>
      <strong>Shift 2</strong> ${pad(s2)} → ${pad(s3)}
    </span>
    <span class="shift-preview-seg">
      <span class="shift-preview-dot s3"></span>
      <strong>Shift 3</strong> ${pad(s3)} → ${pad(s1)} <em style="color:var(--text-3);font-size:10px">(next day)</em>
    </span>
  `;
}

document.getElementById('btn-save-shifts').addEventListener('click', () => {
  const s1 = parseInt(document.getElementById('shift1-start').value);
  const s2 = parseInt(document.getElementById('shift2-start').value);
  const s3 = parseInt(document.getElementById('shift3-start').value);

  if ([s1, s2, s3].some(v => isNaN(v) || v < 0 || v > 23)) {
    return showToast('All hours must be 0–23', 'error');
  }
  if (s1 === s2 || s2 === s3 || s1 === s3) {
    return showToast('Each shift must have a unique start hour', 'error');
  }
  if (!(s1 < s2 && s2 < s3)) {
    return showToast('Hours must be in order: Shift 1 < Shift 2 < Shift 3', 'error');
  }

  saveShiftConfig({ s1, s2, s3 });
  updateShiftUI();
  showToast('Shift times saved ✓', 'success');
  renderShiftPreview();
});

// ── Payment Methods (Settings — all users) ──
function setupSettingsMethodForm() {
  document.getElementById('btn-add-method-s').onclick = () => {
    editingMethodIdS = null;
    document.getElementById('method-name-s').value = '';
    document.getElementById('method-in-fee-s').value = '';
    document.getElementById('method-out-fee-s').value = '';
    document.getElementById('method-form-s').classList.remove('hidden');
    document.getElementById('method-name-s').focus();
  };

  document.getElementById('btn-cancel-method-s').onclick = () => {
    document.getElementById('method-form-s').classList.add('hidden');
    editingMethodIdS = null;
  };

  document.getElementById('btn-save-method-s').onclick = async () => {
    const name = document.getElementById('method-name-s').value.trim();
    const inFee = parseFloat(document.getElementById('method-in-fee-s').value) || 0;
    const outFee = parseFloat(document.getElementById('method-out-fee-s').value) || 0;
    if (!name) return showToast('Enter a method name', 'error');

    const payload = { name, default_in_fee_percent: inFee, default_out_fee_percent: outFee };
    let error;

    if (editingMethodIdS) {
      ({ error } = await db.from('payment_methods').update(payload).eq('id', editingMethodIdS));
    } else {
      ({ error } = await db.from('payment_methods').insert(payload));
    }

    if (error) return showToast('Save failed: ' + error.message, 'error');

    showToast(editingMethodIdS ? 'Method updated ✓' : 'Method added ✓', 'success');
    document.getElementById('method-form-s').classList.add('hidden');
    editingMethodIdS = null;
    await loadSettingsMethods();
    await loadPaymentMethods(); // refresh dropdown
  };
}

async function loadSettingsMethods() {
  const tbody = document.getElementById('methods-tbody-s');
  const { data, error } = await db.from('payment_methods').select('*').order('name');
  if (error) { tbody.innerHTML = '<tr class="feed-empty"><td colspan="4">Error loading.</td></tr>'; return; }

  paymentMethods = data || [];
  populateMethodDropdown();

  if (!paymentMethods.length) {
    tbody.innerHTML = '<tr class="feed-empty"><td colspan="4">No payment methods yet. Add one above.</td></tr>';
    return;
  }

  tbody.innerHTML = paymentMethods.map(m => `
    <tr>
      <td>${m.name}</td>
      <td>${m.default_in_fee_percent}%</td>
      <td>${m.default_out_fee_percent}%</td>
      <td>
        <button class="btn-secondary" onclick="editSettingsMethod('${m.id}')"
          style="font-size:11px;padding:0.25rem 0.6rem;margin-right:0.4rem">Edit</button>
        <button class="btn-danger" onclick="deleteSettingsMethod('${m.id}')">Delete</button>
      </td>
    </tr>
  `).join('');
}

window.editSettingsMethod = (id) => {
  const m = paymentMethods.find(x => x.id === id);
  if (!m) return;
  editingMethodIdS = id;
  document.getElementById('method-name-s').value = m.name;
  document.getElementById('method-in-fee-s').value = m.default_in_fee_percent;
  document.getElementById('method-out-fee-s').value = m.default_out_fee_percent;
  document.getElementById('method-form-s').classList.remove('hidden');
  document.getElementById('method-name-s').focus();
};

window.deleteSettingsMethod = async (id) => {
  if (!confirm('Delete this payment method? Existing transactions will keep their recorded data.')) return;
  const { error } = await db.from('payment_methods').delete().eq('id', id);
  if (error) showToast('Delete failed: ' + error.message, 'error');
  else {
    showToast('Method deleted', 'success');
    await loadSettingsMethods();
    await loadPaymentMethods();
  }
};
