import { state } from './state.js';
import { api } from './api.js';
import { esc, icon, fmtTime, fmtShort, fmtLong, inr, statusPill, MODE_LABELS } from './helpers.js';

export { esc, icon, fmtTime, fmtShort, fmtLong, inr, statusPill, MODE_LABELS };

export function openModal({ title, subtitle, body, foot, wide, narrow }) {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''} ${narrow ? 'narrow' : ''}">
      <div class="modal-head">
        <div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
        <button class="icon-btn" data-action="close-modal" aria-label="Close">${icon('x')}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  document.body.appendChild(modal);
}

export function closeModal() {
  document.querySelectorAll('.modal-backdrop').forEach((el) => el.remove());
}

export function confirmDialog({ title, message, label = 'Confirm', onConfirm }) {
  openModal({ title, body: `<p class="confirm-msg">${esc(message)}</p>`, foot: `<button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="button" class="btn btn-danger" id="confirm-btn">${esc(label)}</button>` });
  document.getElementById('confirm-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('confirm-btn');
    btn.disabled = true;
    try { await onConfirm?.(); closeModal(); } catch (err) { btn.disabled = false; }
  });
}

export function runConfirm() {}

export function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

export function avatar(name, seed = 0) {
  const initials = (name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const hue = (seed * 47) % 360;
  return `<span class="avatar" style="background:hsl(${hue},45%,40%)">${initials}</span>`;
}

export function statusPill(s) {
  const map = { booked: 'pill-blue', arrived: 'pill-amber', completed: 'pill-green', cancelled: 'pill-gray', no_show: 'pill-red' };
  return `<span class="pill ${map[s] || 'pill-gray'}">${esc(s?.replace('_',' ') || '')}</span>`;
}

export const MODE_LABELS = { cash: 'Cash', card: 'Card', upi: 'UPI' };
