import { state, resetState } from './state.js';
import { api, ApiError } from './api.js';
import { esc, icon, openModal, closeModal, confirmDialog, runConfirm, toast } from './ui.js';
import { renderShell, openMoreSheet, refreshBadge, navHash } from './shell.js';
import { renderDashboard } from './screens/dashboard.js';
import { renderAppointments, openAppointmentDetail } from './screens/appointments.js';
import { renderPatients } from './screens/patients.js';
import { renderPayments } from './screens/payments.js';
import { renderTreatments } from './screens/treatments.js';
import { renderReminders } from './screens/reminders.js';
import { renderReports } from './screens/reports.js';
import { renderSettings } from './screens/settings.js';
import { openPatientForm, openTreatmentForm, openAppointmentForm, openPaymentForm, openPlanForm } from './forms.js';
import { loadingView, errorBox, nextOpenDate } from './helpers.js';

const SCREENS = {
  dashboard: renderDashboard,
  appointments: renderAppointments,
  patients: renderPatients,
  payments: renderPayments,
  treatments: renderTreatments,
  reminders: renderReminders,
  reports: renderReports,
  settings: renderSettings,
};

window.__openModal = openModal;
window.__closeModal = closeModal;
window.__refreshCurrentView = async () => { await renderRoute(true); };
window.__refreshBadge = async () => { try { await refreshBadge(); } catch (e) { if (e.status === 401) await logout(); } };
window.__openAppointmentDetail = openAppointmentDetail;

function parseHash() {
  const raw = (location.hash || '#/dashboard').replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean);
  const name = parts[0] || 'dashboard';
  const id = parts[1] ? decodeURIComponent(parts[1]) : null;
  const query = new URLSearchParams(location.hash.includes('?') ? location.hash.split('?')[1] : '');
  // support query in hash like #/patients?id=5
  const qIndex = raw.indexOf('?');
  const queryString = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
  return { name: SCREENS[name] ? name : 'dashboard', id, query: new URLSearchParams(queryString) };
}

async function renderRoute(force = false) {
  const parsed = parseHash();
  state.route = parsed;
  if (!state.user) {
    // try session
    try {
      const me = await api('auth/me');
      state.user = me.user;
      state.clinic = me.clinic;
      state.today = me.today;
      state.nowTime = me.now_time;
      state.pendingReminders = me.pending_reminders || 0;
    } catch (err) {
      renderLogin();
      return;
    }
  }
  if (!state.user) { renderLogin(); return; }
  // if hash empty, set dashboard
  if (!location.hash || location.hash === '#') {
    location.hash = '#/dashboard';
    return;
  }
  renderShell();
  const view = document.getElementById('view');
  if (!view) return;
  const name = parsed.name;
  const render = SCREENS[name];
  try {
    await render(view);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await logout();
      return;
    }
    view.innerHTML = errorBox(err.message || 'Something went wrong.');
  }
  // update badge counts in shell
  document.querySelectorAll('.nav-badge').forEach((el) => {
    el.textContent = state.pendingReminders;
    el.hidden = !state.pendingReminders;
  });
}

function renderLogin() {
  document.getElementById('app').innerHTML = `
    <div class="login-page">
      <div class="login-card">
        <div class="login-brand">
          <img src="/assets/logo.svg" alt="">
          <div><b>The Dental Lounge</b><small>Clinic Desk</small></div>
        </div>
        <h1>Sign in to your clinic desk</h1>
        <p class="login-sub">Manage appointments, patients, payments and WhatsApp reminders in one place.</p>
        <form id="login-form" class="login-form">
          <div class="field"><label>Email</label><input name="email" type="email" value="drnidhi@thedentallounge.in" required autofocus></div>
          <div class="field"><label>Password</label><input name="password" type="password" value="Lounge@2026" required></div>
          <div id="login-error" class="form-error hidden"></div>
          <button type="submit" class="btn btn-primary btn-block">Sign in</button>
        </form>
        <div class="login-demo">
          <b>Demo account</b>
          <div>Email: drnidhi@thedentallounge.in</div>
          <div>Password: Lounge@2026</div>
        </div>
      </div>
    </div>`;
  document.getElementById('login-form')?.addEventListener('submit', submitLogin);
}

async function submitLogin(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const err = form.querySelector('#login-error');
  err.classList.add('hidden');
  const fd = new FormData(form);
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const data = await api('auth/login', { method: 'POST', body: { email: fd.get('email'), password: fd.get('password') } });
    state.user = data.user;
    await refreshBadge();
    location.hash = '#/dashboard';
    await renderRoute();
  } catch (error) {
    err.textContent = error.message;
    err.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

async function logout() {
  try { await api('auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  resetState();
  location.hash = '#/dashboard';
  renderLogin();
}

// Global event delegation
document.addEventListener('click', async (e) => {
  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) {
    // nav links are anchors without data-action; let default happen
    return;
  }
  const action = actionEl.dataset.action;
  // allow copy text to not navigate
  if (action === 'copy-text') {
    e.preventDefault();
    const text = actionEl.dataset.text || '';
    try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Could not copy.', 'error'); }
    return;
  }
  if (action === 'copy-booking-link' || action === 'copy-link') {
    e.preventDefault();
    const target = actionEl.dataset.target ? document.getElementById(actionEl.dataset.target) : null;
    const text = target ? target.value : `${location.origin}/book/${state.clinic?.slug || ''}`;
    try { await navigator.clipboard.writeText(text); toast('Link copied.'); } catch { toast('Could not copy.', 'error'); }
    return;
  }
  if (action === 'close-modal') { e.preventDefault(); closeModal(); return; }
  if (action === 'open-more') { e.preventDefault(); openMoreSheet(); return; }
  if (action === 'retry') { e.preventDefault(); await renderRoute(true); return; }
  if (action === 'logout') { e.preventDefault(); await logout(); return; }
  if (action === 'go-reminders') { e.preventDefault(); location.hash = '#/reminders'; return; }
  if (action === 'new-patient') { e.preventDefault(); openPatientForm(); return; }
  if (action === 'edit-patient') { e.preventDefault(); const p = (state.patients || []).find((x) => x.id === Number(actionEl.dataset.id)) || state.patientDetail?.patient; openPatientForm(p); return; }
  if (action === 'new-treatment') { e.preventDefault(); openTreatmentForm(); return; }
  if (action === 'edit-treatment') { e.preventDefault(); const t = (state.treatments || []).find((x) => x.id === Number(actionEl.dataset.id)); openTreatmentForm(t); return; }
  if (action === 'new-appointment') {
    e.preventDefault();
    const prefill = {};
    if (actionEl.dataset.patientId) prefill.patient_id = Number(actionEl.dataset.patientId);
    if (actionEl.dataset.date) prefill.date = actionEl.dataset.date;
    if (actionEl.dataset.time) prefill.time = actionEl.dataset.time;
    if (actionEl.dataset.appointmentId) {
      const a = state.appointmentsById.get(Number(actionEl.dataset.appointmentId));
      if (a) { openAppointmentForm(a); return; }
    }
    openAppointmentForm(null, prefill);
    return;
  }
  if (action === 'edit-appointment') { e.preventDefault(); const a = state.appointmentsById.get(Number(actionEl.dataset.id)); if (a) openAppointmentForm(a); return; }
  if (action === 'open-appointment') { e.preventDefault(); await openAppointmentDetail(actionEl.dataset.id); return; }
  if (action === 'open-patient') { e.preventDefault(); location.hash = `#/patients/${actionEl.dataset.id}`; return; }
  if (action === 'record-payment') {
    e.preventDefault();
    openPaymentForm({
      patient_id: actionEl.dataset.patientId ? Number(actionEl.dataset.patientId) : null,
      appointment_id: actionEl.dataset.appointmentId ? Number(actionEl.dataset.appointmentId) : null,
      amount: actionEl.dataset.amount ? Number(actionEl.dataset.amount) : null,
    });
    return;
  }
  if (action === 'delete-payment') {
    e.preventDefault();
    confirmDialog({ title: 'Delete payment', message: 'Remove this payment record? Totals will be recalculated.', label: 'Delete', onConfirm: async () => {
      await api(`payments/${actionEl.dataset.id}`, { method: 'DELETE' });
      toast('Payment deleted.');
      await window.__refreshCurrentView?.();
    }});
    return;
  }
  if (action === 'delete-plan') {
    e.preventDefault();
    confirmDialog({ title: 'Delete plan item', message: 'Remove this item from the treatment plan?', label: 'Delete', onConfirm: async () => {
      await api(`plans/${actionEl.dataset.id}`, { method: 'DELETE' });
      toast('Plan item deleted.');
      await window.__refreshCurrentView?.();
    }});
    return;
  }
  if (action === 'add-plan') { e.preventDefault(); openPlanForm(Number(actionEl.dataset.patientId)); return; }
  if (action === 'edit-plan') { e.preventDefault(); const data = state.patientDetail; const plan = (data?.plan || []).find((x) => x.id === Number(actionEl.dataset.planId)); openPlanForm(Number(actionEl.dataset.patientId), plan); return; }
  if (action === 'toggle-plan') { /* handled in patient detail wire; fallback */ return; }
  if (action === 'appt-status') {
    e.preventDefault();
    const id = actionEl.dataset.id;
    const status = actionEl.dataset.status;
    try {
      await api(`appointments/${id}`, { method: 'PATCH', body: { status } });
      toast(status === 'completed' ? 'Visit completed.' : status === 'arrived' ? 'Marked arrived.' : status === 'cancelled' ? 'Visit cancelled.' : status === 'no_show' ? 'Marked no-show.' : 'Updated.');
      // refresh detail modal? close and reopen? Just refresh view and badge
      closeModal();
      await window.__refreshCurrentView?.();
      await window.__refreshBadge?.();
    } catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'appt-date') {
    e.preventDefault();
    const dir = Number(actionEl.dataset.dir);
    const d = new Date(state.appointmentsDate + 'T00:00:00');
    d.setDate(d.getDate() + (state.appointmentsView === 'week' ? dir * 7 : dir));
    state.appointmentsDate = d.toISOString().slice(0, 10);
    await renderRoute(true);
    return;
  }
  if (action === 'appt-today') { e.preventDefault(); state.appointmentsDate = state.today; await renderRoute(true); return; }
  if (action === 'appt-view') { e.preventDefault(); state.appointmentsView = actionEl.dataset.view; await renderRoute(true); return; }
  if (action === 'appt-next-open') { e.preventDefault(); state.appointmentsDate = nextOpenDate(state.clinic, state.appointmentsDate); await renderRoute(true); return; }
  if (action === 'pay-month') {
    e.preventDefault();
    const dir = Number(actionEl.dataset.dir);
    const [y, m] = state.paymentsMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + dir, 1);
    state.paymentsMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    await renderRoute(true);
    return;
  }
  if (action === 'mark-reminder') {
    e.preventDefault();
    try {
      await api(`reminders/${actionEl.dataset.id}`, { method: 'POST', body: { status: actionEl.dataset.status } });
      toast(actionEl.dataset.status === 'sent' ? 'Marked sent.' : 'Marked pending.');
      await window.__refreshCurrentView?.();
      await window.__refreshBadge?.();
    } catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'reminder-filter') {
    e.preventDefault();
    state.reminderFilter = actionEl.dataset.filter;
    await renderRoute(true);
    return;
  }
  if (action === 'patient-filter') {
    e.preventDefault();
    state.patientFilter = actionEl.dataset.filter;
    state.reminderFilter = actionEl.dataset.filter;
    await renderRoute(true);
    return;
  }
  if (action === 'upload-logo') { e.preventDefault(); document.querySelector('[data-logo-upload]')?.click(); return; }
  if (action === 'remove-logo') { e.preventDefault(); document.getElementById('logo-url').value = ''; document.getElementById('logo-preview').src = '/assets/logo.svg'; return; }
  // anchor with data-mark-reminder: mark sent in background
  if (actionEl.hasAttribute('data-mark-reminder')) {
    const id = actionEl.dataset.markReminder;
    api(`reminders/${id}`, { method: 'POST', body: { status: 'sent' } }).then(() => window.__refreshBadge?.()).catch(() => {});
    return;
  }
});

// close modal on backdrop click
document.addEventListener('click', (e) => {
  if (e.target.classList?.contains('modal-backdrop')) closeModal();
});

// keyboard
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

// hash change
window.addEventListener('hashchange', () => { renderRoute(); });

// initial
(async function init() {
  if (!location.hash) location.hash = '#/dashboard';
  await renderRoute();
})();
