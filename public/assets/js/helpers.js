import { state } from './state.js';
import { DAY_SHORT, MONTH_SHORT, DAY_LONG, MONTH_LONG, fmtTime, fmtShort, fmtLong, addDays, weekdayOf, inr, inrShort, initials, avatar, statusPill, esc, icon } from './ui.js';

export function timeToMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
export function minToTime(m) { const hh = Math.floor(m / 60); const mm = m % 60; return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; }
export function slotsForDate(clinic, date) {
  if (!clinic?.hours || !date) return [];
  const d = clinic.hours.find((x) => Number(x.day) === weekdayOf(date));
  if (!d || d.closed) return [];
  const slots = [];
  for (const [s, e] of d.ranges) {
    for (let t = timeToMin(s); t + 30 <= timeToMin(e); t += 30) slots.push(minToTime(t));
  }
  return [...new Set(slots)].sort();
}
export function openStatusText(clinic, today, nowTime) {
  const d = clinic.hours.find((x) => Number(x.day) === weekdayOf(today));
  if (!d || d.closed) return 'Closed today';
  const now = nowTime || '00:00';
  const openNow = d.ranges.some(([s, e]) => now >= s && now < e);
  if (openNow) return `Open now · ${d.ranges.map((r) => `${fmtTime(r[0])} – ${fmtTime(r[1])}`).join(', ')}`;
  return `Closed now · opens ${fmtTime(d.ranges[0][0])}`;
}
export function clinicToday(clinic, date) { return clinic.hours.find((x) => Number(x.day) === weekdayOf(date)); }
export function isClosedDate(clinic, date) { const d = clinic.hours.find((x) => Number(x.day) === weekdayOf(date)); return !d || d.closed; }
export function nextOpenDate(clinic, from) {
  for (let i = 0; i < 14; i++) {
    const d = addDays(from, i);
    if (!isClosedDate(clinic, d)) return d;
  }
  return from;
}
export function buildWaUrl(clinic, kind, vars) {
  const templates = clinic?.templates || {};
  const text = (templates[kind] || '').replace(/\{(\w+)\}/g, (_, k) => vars?.[k] ?? '');
  return `https://wa.me/${(clinic?.whatsapp || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}
export function loadingView() {
  return `<div class="loading-view"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`;
}
export function errorBox(message, retry = true) {
  return `<div class="error-box">${esc(message)}${retry ? '<div class="mt-8"><button class="btn btn-outline btn-sm" data-action="retry">Try again</button></div>' : ''}</div>`;
}
export function pageHead({ kicker, title, sub, actions = '' }) {
  return `<div class="page-head">
    <div class="page-head-text">${kicker ? `<span class="page-kicker">${esc(kicker)}</span>` : ''}<h1 class="page-title">${title}</h1>${sub ? `<p class="page-sub">${esc(sub)}</p>` : ''}</div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </div>`;
}
export function emptyState({ icon = 'calendar', title, text, action = '' }) {
  return `<div class="empty"><div class="empty-icon">${iconByName(icon)}</div><b>${esc(title)}</b><p>${esc(text)}</p>${action}</div>`;
}
function iconByName(name) { return icon(name); }
export { icon } from './ui.js';
