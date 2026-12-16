import { api } from './api.js';
import { esc, icon, fmtTime, fmtShort, fmtLong, inr } from './ui.js';

const root = document.getElementById('book-app');
const slug = (location.pathname.split('/').filter(Boolean).pop() || '').replace(/\/$/, '');
// allow /book/slug
const pathParts = location.pathname.split('/').filter(Boolean);
const clinicSlug = pathParts[pathParts.length - 1] || '';

let clinic = null;
let today = null;
let nowTime = null;
let selectedDate = null;
let selectedTime = null;
let booking = { submitted: false, result: null };

function parseSlug() {
  // support /book/the-dental-lounge
  return clinicSlug;
}

async function init() {
  root.innerHTML = `<div class="loading-view"><div class="skeleton"></div><div class="skeleton"></div></div>`;
  try {
    const data = await api(`public/${parseSlug()}`);
    clinic = data.clinic;
    today = data.today;
    nowTime = data.now_time;
    selectedDate = (data.days || [])[0]?.date || null;
    render();
  } catch (err) {
    root.innerHTML = `<div class="error-box">${esc(err.message)}<p class="mt-8">Check the clinic link and try again.</p></div>`;
  }
}

function render() {
  if (booking.submitted && booking.result) return renderSuccess();
  const days = clinic.days || [];
  const selectedDay = days.find((d) => d.date === selectedDate) || days[0];
  if (!selectedDay && days.length) selectedDate = days[0].date;
  const activeDay = days.find((d) => d.date === selectedDate) || { date: selectedDate, slots: [] };
  const slots = activeDay.slots || [];
  const services = clinic.treatments || [];
  const hoursText = (clinic.hours || []).filter((h) => !h.closed).map((h) => `${DAY_NAME(h.day)} ${h.ranges.map((r) => `${fmtTime(r[0])} – ${fmtTime(r[1])}`).join(', ')}`).join(' · ');

  root.innerHTML = `
    <header class="book-hero">
      <div class="book-brand">
        <img src="${esc(clinic.logo_url || '/assets/logo.svg')}" alt="">
        <div>
          <div class="book-clinic">${esc(clinic.name)}</div>
          <div class="book-doctor">${esc(clinic.doctor_name)}</div>
        </div>
      </div>
      <div class="book-contact">
        ${clinic.phone ? `<a href="tel:${esc(clinic.phone)}">${icon('phone')} ${esc(clinic.phone)}</a>` : ''}
        ${clinic.instagram ? `<a href="https://instagram.com/${esc(clinic.instagram.replace('@',''))}" target="_blank" rel="noopener">${icon('instagram')} ${esc(clinic.instagram)}</a>` : ''}
        ${clinic.maps_url ? `<a href="${esc(clinic.maps_url)}" target="_blank" rel="noopener">${icon('map-pin')} Directions</a>` : ''}
      </div>
    </header>
    <main class="book-main">
      <section class="book-card">
        <h2>Book an appointment</h2>
        <p class="book-sub">Choose a day and time. We will confirm on WhatsApp.</p>
        <div class="book-status ${clinic.is_closed_today ? 'closed' : 'open'}">
          ${clinic.is_closed_today ? 'Clinic is closed today.' : `Open now · ${fmtTime(nowTime)}`}
        </div>
        <div class="book-days">
          ${days.map((d) => `
            <button class="day-chip ${d.date === selectedDate ? 'active' : ''} ${d.closed ? 'closed' : ''}" data-date="${d.date}" ${d.closed ? 'disabled' : ''}>
              <span class="day-chip-dow">${d.label.split(' ')[0]}</span>
              <span class="day-chip-date">${d.label.split(' ').slice(1).join(' ')}</span>
              <span class="day-chip-count">${d.closed ? 'Closed' : `${d.slots.length} slot${d.slots.length === 1 ? '' : 's'}`}</span>
            </button>`).join('') || '<div class="empty-inline">No slots available right now. Please call the clinic.</div>'}
        </div>
        <div class="book-slots">
          ${slots.length ? slots.map((t) => `
            <button class="slot-btn ${selectedTime === t ? 'active' : ''}" data-time="${t}">${fmtTime(t)}</button>`).join('') : '<div class="empty-inline">No slots on this day.</div>'}
        </div>
        <form id="book-form" class="book-form">
          <div class="field"><label>Your name <span class="req">*</span></label><input name="name" required maxlength="80" autocomplete="name"></div>
          <div class="field"><label>Mobile number <span class="req">*</span></label><div class="input-prefix"><span>+91</span><input name="phone" required inputmode="tel" maxlength="10" pattern="[6-9][0-9]{9}" autocomplete="tel"></div></div>
          <div class="field"><label>Treatment</label>
            <select name="treatment_id">
              <option value="">Any / not sure</option>
              ${services.map((s) => `<option value="${s.id}">${esc(s.name)}${s.price ? ' · from ' + inr(s.price) : ''}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Notes (optional)</label><textarea name="notes" maxlength="500" placeholder="Pain, preferred doctor, etc."></textarea></div>
          <input type="hidden" name="date" value="${esc(selectedDate || '')}">
          <input type="hidden" name="time" value="${esc(selectedTime || '')}">
          <div id="book-error" class="form-error hidden"></div>
          <button type="submit" class="btn btn-primary btn-block" ${selectedTime ? '' : 'disabled'}>Confirm booking</button>
        </form>
      </section>
      <section class="book-info">
        <div class="info-card">
          <h3>Services & starting prices</h3>
          <div class="service-list">
            ${services.map((s) => `<div class="service-row"><span>${esc(s.name)}</span><b>${inr(s.price)}</b></div>`).join('') || '<div class="empty-inline">Ask the clinic for details.</div>'}
          </div>
        </div>
        <div class="info-card">
          <h3>Clinic hours</h3>
          <div class="hours-list">${hoursText || 'Call for timings.'}</div>
        </div>
        <div class="info-card">
          <h3>Reach us</h3>
          <div class="reach-list">
            ${clinic.phone ? `<a href="tel:${esc(clinic.phone)}">${icon('phone')} ${esc(clinic.phone)}</a>` : ''}
            ${clinic.phone2 ? `<a href="tel:${esc(clinic.phone2)}">${icon('phone')} ${esc(clinic.phone2)}</a>` : ''}
            ${clinic.email ? `<a href="mailto:${esc(clinic.email)}">${icon('mail')} ${esc(clinic.email)}</a>` : ''}
            ${clinic.address ? `<div class="address">${icon('map-pin')} ${esc(clinic.address)}</div>` : ''}
          </div>
        </div>
      </section>
    </main>
    <footer class="book-footer">
      <div>Powered by The Dental Lounge Clinic Desk</div>
    </footer>`;
  wire();
}

function wire() {
  root.querySelectorAll('.day-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedDate = btn.dataset.date;
      selectedTime = null;
      render();
    });
  });
  root.querySelectorAll('.slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedTime = btn.dataset.time;
      const timeInput = root.querySelector('input[name="time"]');
      if (timeInput) timeInput.value = selectedTime;
      root.querySelectorAll('.slot-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const submit = root.querySelector('button[type="submit"]');
      if (submit) submit.disabled = false;
    });
  });
  const form = root.querySelector('#book-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('#book-error');
    err.classList.add('hidden');
    const fd = new FormData(form);
    if (!selectedTime) { err.textContent = 'Choose a time slot.'; err.classList.remove('hidden'); return; }
    const phone = String(fd.get('phone') || '').trim();
    if (!/^[6-9][0-9]{9}$/.test(phone)) { err.textContent = 'Enter a valid 10-digit mobile number.'; err.classList.remove('hidden'); return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const result = await api(`public/${clinic.slug}/book`, {
        method: 'POST',
        body: {
          name: String(fd.get('name') || '').trim(),
          phone: `+91${phone}`,
          date: selectedDate,
          time: selectedTime,
          treatment_id: fd.get('treatment_id') ? Number(fd.get('treatment_id')) : null,
          notes: String(fd.get('notes') || '').trim(),
        },
      });
      booking.submitted = true;
      booking.result = result;
      renderSuccess();
    } catch (error) {
      err.textContent = error.message;
      err.classList.remove('hidden');
      btn.disabled = false;
    }
  });
  // sync hidden date on day change already re-render
}

function renderSuccess() {
  const r = booking.result;
  const waUrl = r.whatsapp_url || '';
  root.innerHTML = `
    <header class="book-hero">
      <div class="book-brand">
        <img src="${esc(clinic.logo_url || '/assets/logo.svg')}" alt="">
        <div><div class="book-clinic">${esc(clinic.name)}</div></div>
      </div>
    </header>
    <main class="book-main">
      <section class="book-card success">
        <div class="success-icon">${icon('check')}</div>
        <h2>Booking confirmed</h2>
        <p class="book-sub">Your appointment is booked. We will confirm on WhatsApp.</p>
        <div class="success-details">
          <div><span>Patient</span><b>${esc(r.patient_name)}</b></div>
          <div><span>Date</span><b>${fmtLong(r.date)}</b></div>
          <div><span>Time</span><b>${fmtTime(r.time)}</b></div>
          <div><span>Treatment</span><b>${esc(r.treatment_name || 'General visit')}</b></div>
        </div>
        <div class="success-actions">
          ${waUrl ? `<a class="btn btn-primary btn-block" target="_blank" rel="noopener" href="${waUrl}">${icon('message')} Send confirmation on WhatsApp</a>` : ''}
          <button class="btn btn-outline btn-block" id="book-another">Book another appointment</button>
        </div>
      </section>
    </main>`;
  document.getElementById('book-another')?.addEventListener('click', () => {
    booking.submitted = false;
    booking.result = null;
    selectedTime = null;
    init().then(render);
  });
}

function DAY_NAME(d) {
  return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][Number(d)];
}

init();
