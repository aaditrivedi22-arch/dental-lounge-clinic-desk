// Clinic domain logic shared by API routes: settings, hours, slots, reminders and the patient ledger.
import {
  addDays, currentMonth, formatLongDate, formatPhone, formatTime, fromMinutes, isDate, isTime,
  monthEnd, nowIso, SLOT_MINUTES, toMinutes, weekdayOf,
} from './util.js';

export const DEFAULT_HOURS = [
  { day: 0, closed: true, ranges: [] },
  { day: 1, closed: false, ranges: [['10:00', '14:00'], ['17:00', '20:00']] },
  { day: 2, closed: false, ranges: [['10:00', '14:00'], ['17:00', '20:00']] },
  { day: 3, closed: false, ranges: [['10:00', '14:00'], ['17:00', '20:00']] },
  { day: 4, closed: false, ranges: [['10:00', '14:00'], ['17:00', '20:00']] },
  { day: 5, closed: false, ranges: [['10:00', '14:00'], ['17:00', '20:00']] },
  { day: 6, closed: true, ranges: [] },
];

export const TEMPLATE_LABELS = {
  confirmation: 'Booking confirmation',
  reminder: 'Reminder for tomorrow',
  review: 'Review request after visit',
  recall: '6-month check-up recall',
};

export const DEFAULT_TEMPLATES = {
  confirmation: 'Hello {name}, your appointment at {clinic} is confirmed for {date} at {time}. {doctor} will see you. Address: {address}. To change it, call {phone}.',
  reminder: 'Hello {name}, a gentle reminder for your appointment at {clinic} tomorrow, {date} at {time}. Please arrive 5 minutes early. To reschedule, call {phone}.',
  review: 'Hello {name}, thank you for visiting {clinic}. We hope you are feeling better. If you have a minute, please leave us a Google review here: {maps_link}. Thank you, {doctor}.',
  recall: 'Hello {name}, it has been 6 months since your last dental visit. It is time for a check-up at {clinic}. Reply here or call {phone} to book. {doctor} looks forward to seeing you.',
};

export function defaultHours() {
  return DEFAULT_HOURS.map((d) => ({ ...d, ranges: d.ranges.map((r) => [...r]) }));
}

export function defaultTemplates() {
  return { ...DEFAULT_TEMPLATES };
}

/** Validates hours JSON and returns a clean Sunday-to-Saturday array. */
export function normalizeHours(input) {
  if (!Array.isArray(input) || input.length !== 7) return null;
  const out = [];
  for (let day = 0; day < 7; day++) {
    const d = input.find((x) => x && Number(x.day) === day);
    if (!d) return null;
    if (d.closed) {
      out.push({ day, closed: true, ranges: [] });
      continue;
    }
    if (!Array.isArray(d.ranges) || d.ranges.length === 0 || d.ranges.length > 4) return null;
    const ranges = [];
    for (const r of d.ranges) {
      if (!Array.isArray(r) || r.length !== 2 || !isTime(r[0]) || !isTime(r[1])) return null;
      const start = toMinutes(r[0]);
      const end = toMinutes(r[1]);
      if (end - start < SLOT_MINUTES) return null;
      ranges.push([r[0], r[1]]);
    }
    ranges.sort((a, b) => toMinutes(a[0]) - toMinutes(b[0]));
    for (let i = 1; i < ranges.length; i++) {
      if (toMinutes(ranges[i][0]) < toMinutes(ranges[i - 1][1])) return null;
    }
    out.push({ day, closed: false, ranges });
  }
  return out;
}

export function normalizeTemplates(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const key of Object.keys(TEMPLATE_LABELS)) {
    const body = typeof input[key] === 'string' ? input[key].trim() : input[key]?.body?.trim();
    if (!body || body.length > 1500) return null;
    out[key] = body;
  }
  return out;
}

export function serializeClinic(row, { publicView = false } = {}) {
  if (!row) return null;
  let hours = defaultHours();
  let templates = defaultTemplates();
  try { hours = normalizeHours(JSON.parse(row.hours_json)) || hours; } catch { /* keep defaults */ }
  try { templates = normalizeTemplates(JSON.parse(row.templates_json)) || templates; } catch { /* keep defaults */ }
  const base = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    doctor_name: row.doctor_name,
    doctor_qualification: row.doctor_qualification,
    address: row.address,
    city: row.city,
    phone: row.phone,
    phone2: row.phone2,
    email: row.email,
    instagram: row.instagram,
    whatsapp: row.whatsapp,
    logo_url: row.logo_url,
    maps_url: row.maps_url,
    booking_note: row.booking_note,
    hours,
  };
  if (!publicView) {
    base.templates = templates;
    base.created_at = row.created_at;
    base.updated_at = row.updated_at;
  }
  return base;
}

export async function getClinicRow(env, clinicId) {
  return env.DB.prepare('SELECT * FROM clinics WHERE id = ?').bind(clinicId).first();
}

export async function getClinicRowBySlug(env, slug) {
  return env.DB.prepare('SELECT * FROM clinics WHERE slug = ?').bind(slug).first();
}

/** All 30-minute start times for one weekday, using clinic hours only. */
export function slotsForWeekday(hours, weekday) {
  const d = hours.find((x) => Number(x.day) === Number(weekday));
  if (!d || d.closed) return [];
  const slots = [];
  for (const [start, end] of d.ranges) {
    for (let t = toMinutes(start); t + SLOT_MINUTES <= toMinutes(end); t += SLOT_MINUTES) {
      slots.push(fromMinutes(t));
    }
  }
  return [...new Set(slots)].sort();
}

export function slotsForDate(clinic, date) {
  if (!isDate(date)) return [];
  return slotsForWeekday(clinic.hours, weekdayOf(date));
}

export function renderTemplate(body, vars) {
  return String(body).replace(/\{(\w+)\}/g, (_, key) => (vars[key] ?? ''));
}

export function messageVars(clinic, { name = '', date = '', time = '' } = {}) {
  return {
    name,
    date: date ? formatLongDate(date) : '',
    time: time ? formatTime(time) : '',
    clinic: clinic.name,
    doctor: clinic.doctor_name,
    address: clinic.address,
    phone: formatPhone(clinic.phone),
    maps_link: clinic.maps_url || `https://maps.google.com/?q=${encodeURIComponent(`${clinic.name} ${clinic.address}`)}`,
  };
}

export function buildMessage(clinic, key, vars) {
  const templates = clinic.templates || DEFAULT_TEMPLATES;
  return renderTemplate(templates[key] || DEFAULT_TEMPLATES[key], messageVars(clinic, vars));
}

export async function hasConflict(env, clinicId, date, time, excludeId = 0) {
  const row = await env.DB.prepare(
    `SELECT id FROM appointments
     WHERE clinic_id = ? AND date = ? AND time = ? AND status IN ('scheduled', 'arrived') AND id != ? LIMIT 1`,
  ).bind(clinicId, date, time, excludeId).first();
  return Boolean(row);
}

/** Start times that can still be booked online for a date. */
export async function publicAvailableSlots(env, clinic, date, todayInfo) {
  const all = slotsForDate(clinic, date);
  if (!all.length) return [];
  const booked = await env.DB.prepare(
    `SELECT time FROM appointments WHERE clinic_id = ? AND date = ? AND status IN ('scheduled', 'arrived')`,
  ).bind(clinic.id, date).all();
  const taken = new Set(booked.results.map((r) => r.time));
  const isToday = date === todayInfo.date;
  return all
    .filter((t) => !taken.has(t))
    .filter((t) => !isToday || toMinutes(t) >= todayInfo.minutes + 60)
    .map((time) => ({ time, label: formatTime(time) }));
}

export function bookingDays(clinic, today) {
  const days = [];
  for (let i = 0; i < 30; i++) {
    const date = addDays(today, i);
    if (slotsForDate(clinic, date).length) days.push(date);
  }
  return days;
}

/**
 * Makes sure today's reminder list contains:
 * - reminders for tomorrow's active appointments
 * - review requests for recent completed visits (last 4 days)
 * - recalls for patients whose recall date has arrived and who have no upcoming visit
 * Safe to call on every read; unique keys stop duplicates.
 */
export async function syncReminders(env, clinicId, today) {
  const now = nowIso();
  const tomorrow = addDays(today, 1);
  const recent = addDays(today, -4);

  await env.DB.prepare(
    `DELETE FROM reminders
     WHERE clinic_id = ? AND status = 'pending' AND kind IN ('confirmation', 'reminder') AND appointment_id > 0
       AND appointment_id IN (SELECT id FROM appointments WHERE clinic_id = ? AND status NOT IN ('scheduled', 'arrived'))`,
  ).bind(clinicId, clinicId).run();

  // Reminder for tomorrow's visits. Skip when a confirmation for that visit was already prepared today.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO reminders (clinic_id, patient_id, appointment_id, kind, due_date, status, created_at)
     SELECT a.clinic_id, a.patient_id, a.id, 'reminder', ?, 'pending', ?
     FROM appointments a
     WHERE a.clinic_id = ? AND a.date = ? AND a.status IN ('scheduled', 'arrived')
       AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.clinic_id = a.clinic_id AND r.kind = 'reminder' AND r.appointment_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.clinic_id = a.clinic_id AND r.kind = 'confirmation' AND r.appointment_id = a.id AND r.due_date = ?)
       AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.clinic_id = a.clinic_id AND r.kind = 'review' AND r.appointment_id = a.id)`,
  ).bind(today, now, clinicId, tomorrow, today).run();

  // Review request once per completed visit, prepared on the next working day.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO reminders (clinic_id, patient_id, appointment_id, kind, due_date, status, created_at)
     SELECT a.clinic_id, a.patient_id, a.id, 'review', ?, 'pending', ?
     FROM appointments a
     WHERE a.clinic_id = ? AND a.status = 'completed' AND a.date >= ? AND a.date < ?
       AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.clinic_id = a.clinic_id AND r.kind = 'review' AND r.appointment_id = a.id)`,
  ).bind(today, now, clinicId, recent, today).run();

  // Recall for due check-ups, unless the patient already has an upcoming visit.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO reminders (clinic_id, patient_id, appointment_id, kind, due_date, status, created_at)
     SELECT p.clinic_id, p.id, 0, 'recall', p.recall_date, 'pending', ?
     FROM patients p
     WHERE p.clinic_id = ? AND p.recall_date IS NOT NULL AND p.recall_date <= ?
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.clinic_id = p.clinic_id AND a.patient_id = p.id AND a.date >= ? AND a.status IN ('scheduled', 'arrived'))`,
  ).bind(now, clinicId, today, today).run();
}

export async function pendingReminderCount(env, clinicId, today) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM reminders r
     WHERE r.clinic_id = ? AND r.status = 'pending' AND r.due_date <= ?
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.id = r.appointment_id AND a.status NOT IN ('scheduled', 'arrived'))`,
  ).bind(clinicId, today).first();
  return Number(row?.n || 0);
}

/**
 * Patient ledger. Charges are completed visits (appointment amount).
 * Payments are pooled per patient and applied oldest charge first.
 * Returns overall totals, per-month totals and per-patient totals.
 */
export async function buildLedger(env, clinicId) {
  const [chargesRes, paymentsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, patient_id, date, amount FROM appointments
       WHERE clinic_id = ? AND status = 'completed' ORDER BY date ASC, id ASC`,
    ).bind(clinicId).all(),
    env.DB.prepare(
      `SELECT id, patient_id, paid_on, amount FROM payments
       WHERE clinic_id = ? ORDER BY paid_on ASC, id ASC`,
    ).bind(clinicId).all(),
  ]);

  const perPatient = new Map();
  const ensure = (pid) => {
    if (!perPatient.has(pid)) {
      perPatient.set(pid, { billed: 0, paid: 0, pending: 0, credit: 0, months: {} });
    }
    return perPatient.get(pid);
  };
  const ensureMonth = (obj, month) => {
    if (!obj.months[month]) obj.months[month] = { billed: 0, paid: 0, pending: 0 };
    return obj.months[month];
  };

  for (const p of paymentsRes.results) {
    const rec = ensure(p.patient_id);
    rec.paid += p.amount;
    ensureMonth(rec, p.paid_on.slice(0, 7)).paid += p.amount;
  }

  // Pool all payments per patient, then walk charges oldest first.
  const pool = new Map();
  for (const [pid, rec] of perPatient) pool.set(pid, rec.paid);

  const months = {};
  const totals = { billed: 0, paid: 0, pending: 0, credit: 0 };
  for (const c of chargesRes.results) {
    const rec = ensure(c.patient_id);
    const available = pool.get(c.patient_id) || 0;
    const applied = Math.min(available, c.amount);
    const unpaid = c.amount - applied;
    pool.set(c.patient_id, available - applied);
    rec.billed += c.amount;
    rec.pending += unpaid;
    const month = c.date.slice(0, 7);
    const recMonth = ensureMonth(rec, month);
    recMonth.billed += c.amount;
    recMonth.pending += unpaid;
    if (!months[month]) months[month] = { billed: 0, paid: 0, pending: 0 };
    months[month].billed += c.amount;
    months[month].pending += unpaid;
    totals.billed += c.amount;
    totals.pending += unpaid;
  }
  for (const [pid, rec] of perPatient) {
    rec.credit = Math.max(0, rec.paid - rec.billed);
    totals.paid += rec.paid;
    totals.credit += rec.credit;
    for (const [month, m] of Object.entries(rec.months)) {
      if (!months[month]) months[month] = { billed: 0, paid: 0, pending: 0 };
      months[month].paid += m.paid;
    }
  }
  const byPatient = {};
  for (const [pid, rec] of perPatient) byPatient[pid] = rec;
  return { totals, months, byPatient };
}

export function serializePatient(row, ledger) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    age: row.age,
    notes: row.notes || '',
    medical_history: row.medical_history || '',
    recall_date: row.recall_date || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ledger: ledger?.byPatient?.[row.id] || { billed: 0, paid: 0, pending: 0, credit: 0, months: {} },
  };
}

export const APPOINTMENT_SELECT = `
  SELECT a.id, a.patient_id, a.treatment_id, a.date, a.time, a.amount, a.status, a.source, a.notes,
         a.created_at, a.updated_at,
         p.name AS patient_name, p.phone AS patient_phone, p.age AS patient_age,
         t.name AS treatment_name
  FROM appointments a
  JOIN patients p ON p.id = a.patient_id
  LEFT JOIN treatments t ON t.id = a.treatment_id
`;

export const STATUSES = ['scheduled', 'arrived', 'completed', 'cancelled', 'no_show'];
export const MODES = ['cash', 'card', 'upi'];

export function appointmentReference(id) {
  return `DL-${String(id).padStart(4, '0')}`;
}

export function monthRangeFor(dateOrMonth) {
  const month = /^\d{4}-\d{2}$/.test(dateOrMonth) ? dateOrMonth : currentMonth(dateOrMonth);
  return { month, start: `${month}-01`, end: monthEnd(month) };
}

/** Has a pending or sent reminder already been recorded for this appointment and kind? */
export async function reminderExists(env, clinicId, appointmentId, kind) {
  const row = await env.DB.prepare(
    'SELECT id FROM reminders WHERE clinic_id = ? AND appointment_id = ? AND kind = ? LIMIT 1',
  ).bind(clinicId, appointmentId, kind).first();
  return Boolean(row);
}
