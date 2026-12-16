import { state, logoUrl, isMoreRoute } from './state.js';
import { api } from './api.js';
import { esc, icon, avatar, fmtTime } from './ui.js';
import { pageHead } from './helpers.js';

const NAV = [
  { name: 'dashboard', label: 'Dashboard', icon: 'home' },
  { name: 'appointments', label: 'Appointments', icon: 'calendar' },
  { name: 'patients', label: 'Patients', icon: 'users' },
  { name: 'payments', label: 'Payments', icon: 'rupee' },
];
const MORE = [
  { name: 'treatments', label: 'Treatments', icon: 'tooth', note: 'Names and starting prices' },
  { name: 'reminders', label: 'Reminders', icon: 'message', note: 'Tap-to-send WhatsApp messages' },
  { name: 'reports', label: 'Reports', icon: 'chart', note: 'Revenue and no-shows' },
  { name: 'settings', label: 'Settings', icon: 'settings', note: 'Clinic profile and templates' },
];

export function navHash(name, id = null) {
  return id ? `#/${name}/${id}` : `#/${name}`;
}

export function renderShell() {
  const clinic = state.clinic || {};
  const user = state.user || {};
  const badge = state.pendingReminders || 0;
  const logo = logoUrl(clinic);
  const active = state.route.name;
  const sidebarLinks = [...NAV, ...MORE].map((item) => `
    <a class="side-link ${active === item.name ? 'active' : ''}" href="${navHash(item.name)}">
      ${icon(item.icon)}<span>${esc(item.label)}</span>
      ${item.name === 'reminders' && badge ? `<span class="nav-badge">${badge}</span>` : ''}
    </a>`).join('');

  const bottomLinks = NAV.map((item) => `
    <a class="bnav-item ${active === item.name ? 'active' : ''}" href="${navHash(item.name)}">
      ${icon(item.icon)}<span>${esc(item.label)}</span>
    </a>`).join('');

  document.getElementById('app').innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="side-brand">
          <img src="${esc(logo)}" alt="">
          <div><div class="side-brand-name">The Dental Lounge</div><small>Clinic Desk</small></div>
        </div>
        <div class="side-clinic">
          <b>${esc(clinic.name || 'Clinic')}</b>
          <span>${esc(clinic.doctor_name || '')}<br>${esc(clinic.address || '')}</span>
        </div>
        <nav class="side-nav">${sidebarLinks}</nav>
        <div class="side-foot">
          <div class="side-tip"><b>Public booking page</b>Share /book/${esc(clinic.slug || 'the-dental-lounge')} with patients. <button class="text-link" data-action="copy-booking-link" type="button">Copy link</button></div>
          <div class="side-user">
            ${avatar(user.name || 'Staff', user.id || 0)}
            <div><b>${esc(user.name || 'Staff')}</b><span>${esc(user.email || '')}</span></div>
            <button class="icon-btn" data-action="logout" type="button" aria-label="Sign out">${icon('logout')}</button>
          </div>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <div class="mobile-brand">
            <img src="${esc(logo)}" alt="">
            <div><b>${esc(clinic.name || 'Clinic Desk')}</b><small>Clinic Desk</small></div>
          </div>
          <div class="topbar-date">${esc(state.today ? `${state.today}` : '')}${state.nowTime ? ` · ${fmtTime(state.nowTime)}` : ''}</div>
          <div class="topbar-actions">
            <button class="icon-btn outline bell-wrap" data-action="go-reminders" type="button" aria-label="Reminders">
              ${icon('bell')}<span class="nav-badge" ${badge ? '' : 'hidden'}>${badge}</span>
            </button>
            <button class="btn btn-primary btn-sm" data-action="new-appointment" type="button">
              ${icon('plus')}<span class="btn-label">New appointment</span>
            </button>
          </div>
        </header>
        <main id="view" class="view" tabindex="-1"></main>
      </div>
      <nav class="bottom-nav">
        ${bottomLinks}
        <button class="bnav-item ${isMoreRoute(active) ? 'active' : ''}" data-action="open-more" type="button">
          ${icon('grid')}<span>More</span>
        </button>
      </nav>
    </div>`;
}

export function openMoreSheet() {
  const clinic = state.clinic || {};
  const body = `<div class="more-grid">${MORE.map((item) => `
    <a class="more-card" href="${navHash(item.name)}" data-action="close-modal">
      <span class="more-ico">${icon(item.icon)}</span>
      <span>${esc(item.label)}<small>${esc(item.note)}</small></span>
    </a>`).join('')}</div>`;
  window.__openModal?.({ title: 'More tools', body, narrow: true });
}

export async function refreshBadge() {
  try {
    const me = await api('auth/me');
    state.user = me.user;
    state.clinic = me.clinic;
    state.today = me.today;
    state.nowTime = me.now_time;
    state.pendingReminders = me.pending_reminders || 0;
    document.querySelectorAll('.nav-badge').forEach((el) => {
      el.textContent = state.pendingReminders;
      el.hidden = !state.pendingReminders;
    });
  } catch (err) {
    if (err.status === 401) throw err;
  }
}
