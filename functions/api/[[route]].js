// The complete JSON API for The Dental Lounge Clinic Desk (Pages Function, advanced route).
import {
  APPOINTMENT_SELECT, MODES, STATUSES, TEMPLATE_LABELS, appointmentReference, bookingDays, buildLedger,
  buildMessage, defaultHours, defaultTemplates, getClinicRow, getClinicRowBySlug, hasConflict, messageVars,
  normalizeHours, normalizeTemplates, pendingReminderCount, publicAvailableSlots, serializeClinic,
  serializePatient, slotsForDate, syncReminders,
} from '../_lib/core.js';
import {
  clearSessionCookie, createSession, getSession, hashPassword, readJson, requireAuth, verifyPassword,
} from '../_lib/auth.js';
import {
  HttpError, addDays, addMonths, cleanText, currentMonth, formatPhone, formatShortDate, formatTime, intInRange,
  isDate, isMonth, isTime, isValidEmail, istNow, json, monthEnd, monthLabel, monthNames, monthShort,
  normalizePhone, nowIso, startOfWeek, toMinutes, weekdayName, weekdayOf,
} from '../_lib/util.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function idFrom(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function requireId(value, what = 'record') {
  const id = idFrom(value);
  if (!id) throw new HttpError(404, `${what} not found.`);
  return id;
}

async function getAppointment(env, clinicId, id) {
  const row = await env.DB.prepare(`${APPOINTMENT_SELECT} WHERE a.clinic_id = ? AND a.id = ?`).bind(clinicId, id).first();
  if (!row) throw new HttpError(404, 'Appointment not found.');
  return row;
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, clinic_id: u.clinic_id };
}

function publicBookingMessage(clinic, { name, date, time }) {
  return buildMessage(clinic, 'confirmation', { name, date, time });
}

// ---------------------------------------------------------------------------
// Public booking routes
// ---------------------------------------------------------------------------
async function publicClinic(env, slug) {
  const row = await getClinicRowBySlug(env, slug);
  if (!row) throw new HttpError(404, 'Clinic not found.');
  return row;
}

async function handlePublic(request, env, url, path, method) {
  let match;
  if ((match = path.match(/^public\/([^/]+)$/)) && method === 'GET') {
    const row = await publicClinic(env, decodeURIComponent(match[1]));
    const clinic = serializeClinic(row, { publicView: true });
    const treatments = await env.DB.prepare(
      'SELECT id, name, description, price FROM treatments WHERE clinic_id = ? AND active = 1 ORDER BY sort_order, id',
    ).bind(row.id).all();
    const todayInfo = istNow();
    const days = bookingDays(clinic, todayInfo.date).map((date) => ({
      date,
      label: formatShortDate(date),
      weekday: weekdayName(weekdayOf(date)),
    }));
    return json({ clinic, treatments: treatments.results, days, today: todayInfo.date, now_time: todayInfo.time });
  }

  if ((match = path.match(/^public\/([^/]+)\/availability$/)) && method === 'GET') {
    const row = await publicClinic(env, decodeURIComponent(match[1]));
    const clinic = serializeClinic(row, { publicView: true });
    const date = url.searchParams.get('date') || '';
    if (!isDate(date)) throw new HttpError(400, 'Choose a valid date.');
    const todayInfo = istNow();
    if (date < todayInfo.date) throw new HttpError(400, 'Choose today or a later date.');
    if (date > addDays(todayInfo.date, 40)) throw new HttpError(400, 'Bookings open 30 days ahead. Please pick an earlier date.');
    if (!slotsForDate(clinic, date).length) return json({ date, closed: true, slots: [] });
    const slots = await publicAvailableSlots(env, clinic, date, todayInfo);
    return json({ date, closed: false, slots });
  }

  if ((match = path.match(/^public\/([^/]+)\/book$/)) && method === 'POST') {
    const row = await publicClinic(env, decodeURIComponent(match[1]));
    const clinic = serializeClinic(row, { publicView: true });
    const body = await readJson(request);
    if (cleanText(body.website, 100)) throw new HttpError(400, 'Booking could not be completed.');

    const name = cleanText(body.name, 80);
    if (name.length < 2) throw new HttpError(400, 'Please enter your full name.');
    const phone = normalizePhone(body.phone);
    if (!phone) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    let age = null;
    if (body.age !== '' && body.age !== null && body.age !== undefined) {
      age = intInRange(body.age, 0, 120);
      if (age === null) throw new HttpError(400, 'Enter a valid age between 0 and 120.');
    }
    const treatmentId = idFrom(body.treatment_id);
    const treatment = treatmentId
      ? await env.DB.prepare('SELECT * FROM treatments WHERE id = ? AND clinic_id = ? AND active = 1').bind(treatmentId, row.id).first()
      : null;
    if (!treatment) throw new HttpError(400, 'Choose a treatment.');
    const date = typeof body.date === 'string' ? body.date : '';
    const time = typeof body.time === 'string' ? body.time : '';
    if (!isDate(date)) throw new HttpError(400, 'Choose a valid date.');
    if (!isTime(time)) throw new HttpError(400, 'Choose a valid time.');

    const todayInfo = istNow();
    if (date < todayInfo.date) throw new HttpError(400, 'Choose today or a later date.');
    if (date > addDays(todayInfo.date, 40)) throw new HttpError(400, 'Bookings open 30 days ahead. Please pick an earlier date.');
    const slots = await publicAvailableSlots(env, clinic, date, todayInfo);
    if (!slots.some((s) => s.time === time)) {
      throw new HttpError(409, 'That time is no longer free. Please choose another slot.');
    }
    const notes = cleanText(body.notes, 500);
    const now = nowIso();

    let patient = await env.DB.prepare('SELECT * FROM patients WHERE clinic_id = ? AND phone = ?').bind(row.id, phone).first();
    if (!patient) {
      const created = await env.DB.prepare(
        `INSERT INTO patients (clinic_id, name, phone, age, notes, medical_history, recall_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', '', NULL, ?, ?)`,
      ).bind(row.id, name, phone, age, now, now).run();
      patient = await env.DB.prepare('SELECT * FROM patients WHERE id = ?').bind(created.meta.last_row_id).first();
    }

    const inserted = await env.DB.prepare(
      `INSERT INTO appointments (clinic_id, patient_id, treatment_id, date, time, amount, status, source, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'scheduled', 'online', ?, ?, ?)`,
    ).bind(row.id, patient.id, treatment.id, date, time, treatment.price, notes, now, now).run();
    const appointmentId = inserted.meta.last_row_id;

    // The booking is a new confirmation to send, and any pending recall is no longer needed.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO reminders (clinic_id, patient_id, appointment_id, kind, due_date, status, created_at)
       VALUES (?, ?, ?, 'confirmation', ?, 'pending', ?)`,
    ).bind(row.id, patient.id, appointmentId, todayInfo.date, now).run();
    await env.DB.prepare(
      `DELETE FROM reminders WHERE clinic_id = ? AND patient_id = ? AND kind = 'recall' AND status = 'pending'`,
    ).bind(row.id, patient.id).run();

    const appointment = await getAppointment(env, row.id, appointmentId);
    return json({
      booking: {
        reference: appointmentReference(appointmentId),
        patient_name: patient.name,
        date,
        time,
        amount: treatment.price,
        treatment_name: treatment.name,
        whatsapp_message: publicBookingMessage(clinic, { name: patient.name, date, time }),
      },
      appointment,
    }, 201);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
async function handleDashboard(env, clinic, todayInfo) {
  const today = todayInfo.date;
  const month = currentMonth(today);
  const monthStartDate = `${month}-01`;
  const monthEndDate = monthEnd(month);
  const clinicPublic = serializeClinic(clinic);

  const todayRes = await env.DB.prepare(
    `${APPOINTMENT_SELECT} WHERE a.clinic_id = ? AND a.date = ? ORDER BY a.time ASC, a.id ASC`,
  ).bind(clinic.id, today).all();
  const activeToday = todayRes.results.filter((a) => a.status !== 'cancelled');
  const stats = {
    total: activeToday.length,
    scheduled: activeToday.filter((a) => a.status === 'scheduled').length,
    arrived: activeToday.filter((a) => a.status === 'arrived').length,
    completed: activeToday.filter((a) => a.status === 'completed').length,
    no_show: activeToday.filter((a) => a.status === 'no_show').length,
    cancelled: todayRes.results.length - activeToday.length,
  };
  const nextAppointment = activeToday.find(
    (a) => ['scheduled', 'arrived'].includes(a.status) && toMinutes(a.time) + 30 > todayInfo.minutes,
  ) || null;

  const isClosedToday = slotsForDate(clinicPublic, today).length === 0;
  let nextOpenDate = null;
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, i);
    if (slotsForDate(clinicPublic, d).length) { nextOpenDate = d; break; }
  }

  // Check-ups due in the next 30 days, with no upcoming booked visit.
  const checkupRes = await env.DB.prepare(
    `SELECT p.id, p.name, p.phone, p.age, p.recall_date
     FROM patients p
     WHERE p.clinic_id = ? AND p.recall_date IS NOT NULL AND p.recall_date <= ?
       AND NOT EXISTS (
         SELECT 1 FROM appointments a
         WHERE a.clinic_id = p.clinic_id AND a.patient_id = p.id AND a.date >= ? AND a.status IN ('scheduled', 'arrived')
       )
     ORDER BY p.recall_date ASC, p.name COLLATE NOCASE`,
  ).bind(clinic.id, addDays(today, 30), today).all();
  const checkupItems = checkupRes.results.map((p) => ({
    ...p,
    overdue: p.recall_date < today,
    days_until: Math.round((Date.parse(`${p.recall_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000),
  }));
  const dueNow = checkupItems.filter((p) => p.recall_date <= today).length;

  const ledger = await buildLedger(env, clinic.id);
  const patientRows = await env.DB.prepare('SELECT id, name, phone FROM patients WHERE clinic_id = ?').bind(clinic.id).all();
  const patientMap = new Map(patientRows.results.map((p) => [p.id, p]));
  const pendingList = Object.entries(ledger.byPatient)
    .filter(([, v]) => v.pending > 0)
    .map(([pid, v]) => ({ patient_id: Number(pid), name: patientMap.get(Number(pid))?.name || 'Patient', phone: patientMap.get(Number(pid))?.phone || '', pending: v.pending, billed: v.billed, paid: v.paid }))
    .sort((a, b) => b.pending - a.pending);

  // Week (Monday to Sunday) collections.
  const weekStart = startOfWeek(today);
  const weekEnd = addDays(weekStart, 6);
  const prevStart = addDays(weekStart, -7);
  const prevEnd = addDays(weekStart, -1);
  const weekPays = await env.DB.prepare(
    `SELECT paid_on, SUM(amount) AS amount FROM payments
     WHERE clinic_id = ? AND paid_on >= ? AND paid_on <= ? GROUP BY paid_on`,
  ).bind(clinic.id, prevStart, weekEnd).all();
  const payByDay = new Map(weekPays.results.map((r) => [r.paid_on, Number(r.amount)]));
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(weekStart, i);
    return { date, amount: payByDay.get(date) || 0 };
  });
  const weekTotal = weekDays.reduce((s, d) => s + d.amount, 0);
  const prevTotal = weekPays.results.filter((r) => r.paid_on >= prevStart && r.paid_on <= prevEnd).reduce((s, r) => s + Number(r.amount), 0);

  // No-shows this month.
  const nsRow = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_shows,
       SUM(CASE WHEN status IN ('completed', 'arrived', 'no_show') THEN 1 ELSE 0 END) AS eligible
     FROM appointments WHERE clinic_id = ? AND date >= ? AND date <= ?`,
  ).bind(clinic.id, monthStartDate, monthEndDate).first();
  const noShowCount = Number(nsRow?.no_shows || 0);
  const noShowEligible = Number(nsRow?.eligible || 0);

  return json({
    today,
    now_time: todayInfo.time,
    is_closed_today: isClosedToday,
    next_open_date: nextOpenDate,
    today_appointments: activeToday,
    today_stats: stats,
    next_appointment: nextAppointment,
    checkups: {
      due_now: dueNow,
      due_soon: checkupItems.length - dueNow,
      items: checkupItems,
    },
    pending: {
      total: ledger.totals.pending,
      count: pendingList.length,
      top: pendingList.slice(0, 5),
    },
    week: {
      start: weekStart,
      end: weekEnd,
      total: weekTotal,
      previous: prevTotal,
      days: weekDays,
    },
    no_shows: {
      month,
      count: noShowCount,
      eligible: noShowEligible,
      rate: noShowEligible ? Math.round((noShowCount / noShowEligible) * 1000) / 10 : 0,
    },
  });
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
async function handleReports(env, clinic, today) {
  const month = currentMonth(today);
  const startMonth = addMonths(month, -5);
  const periodStart = `${startMonth}-01`;
  const periodEnd = monthEnd(month);

  const [payDayRes, payMonthRes, completedRes, statusRes] = await Promise.all([
    env.DB.prepare(
      `SELECT paid_on, SUM(amount) AS amount FROM payments
       WHERE clinic_id = ? AND paid_on >= ? AND paid_on <= ? GROUP BY paid_on`,
    ).bind(clinic.id, addDays(today, -13), today).all(),
    env.DB.prepare(
      `SELECT substr(paid_on, 1, 7) AS month, SUM(amount) AS amount FROM payments
       WHERE clinic_id = ? AND paid_on >= ? AND paid_on <= ? GROUP BY substr(paid_on, 1, 7)`,
    ).bind(clinic.id, periodStart, periodEnd).all(),
    env.DB.prepare(
      `SELECT a.id, a.patient_id, a.date, a.amount, a.treatment_id, COALESCE(t.name, 'Other treatment') AS treatment_name
       FROM appointments a LEFT JOIN treatments t ON t.id = a.treatment_id
       WHERE a.clinic_id = ? AND a.status = 'completed' AND a.date >= ? AND a.date <= ?
       ORDER BY a.date ASC, a.id ASC`,
    ).bind(clinic.id, periodStart, today).all(),
    env.DB.prepare(
      `SELECT status, COUNT(*) AS n FROM appointments
       WHERE clinic_id = ? AND date >= ? AND date <= ? GROUP BY status`,
    ).bind(clinic.id, periodStart, today).all(),
  ]);

  const payDay = new Map(payDayRes.results.map((r) => [r.paid_on, Number(r.amount)]));
  const revenueByDay = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(today, -13 + i);
    return { date, amount: payDay.get(date) || 0 };
  });
  const payMonth = new Map(payMonthRes.results.map((r) => [r.month, Number(r.amount)]));
  const revenueByMonth = Array.from({ length: 6 }, (_, i) => {
    const m = addMonths(startMonth, i);
    return { month: m, label: monthLabel(m), short: monthShort(m), amount: payMonth.get(m) || 0 };
  });

  const treatmentMap = new Map();
  const patientVisits = new Map();
  let completedRevenue = 0;
  for (const c of completedRes.results) {
    const t = treatmentMap.get(c.treatment_name) || { name: c.treatment_name, visits: 0, revenue: 0 };
    t.visits += 1;
    t.revenue += c.amount;
    treatmentMap.set(c.treatment_name, t);
    patientVisits.set(c.patient_id, (patientVisits.get(c.patient_id) || 0) + 1);
    completedRevenue += c.amount;
  }
  const topTreatments = [...treatmentMap.values()].sort((a, b) => b.revenue - a.revenue || b.visits - a.visits).slice(0, 6);
  const maxTreatmentRevenue = Math.max(1, ...topTreatments.map((t) => t.revenue));

  let newPatients = 0;
  let returningPatients = 0;
  for (const count of patientVisits.values()) {
    if (count >= 2) returningPatients += 1;
    else newPatients += 1;
  }

  const statuses = { scheduled: 0, arrived: 0, completed: 0, cancelled: 0, no_show: 0 };
  for (const r of statusRes.results) statuses[r.status] = Number(r.n);
  const eligible = statuses.completed + statuses.arrived + statuses.no_show;
  const noShowRate = eligible ? Math.round((statuses.no_show / eligible) * 1000) / 10 : 0;
  const collected = revenueByMonth.reduce((s, m) => s + m.amount, 0);

  return json({
    period: { from: periodStart, to: today, months: 6, label: `${monthLabel(startMonth)} to ${monthLabel(month)}` },
    totals: {
      collected,
      completedVisits: completedRes.results.length,
      completedRevenue,
      averageVisitValue: completedRes.results.length ? Math.round(completedRevenue / completedRes.results.length) : 0,
    },
    revenueByDay,
    revenueByMonth,
    topTreatments: topTreatments.map((t) => ({ ...t, share: Math.round((t.revenue / maxTreatmentRevenue) * 100) })),
    patients: {
      new: newPatients,
      returning: returningPatients,
      total: newPatients + returningPatients,
      basis: 'Patients with completed visits in this period. Returning means 2 or more visits.',
    },
    noShows: {
      rate: noShowRate,
      no_show: statuses.no_show,
      completed: statuses.completed,
      arrived: statuses.arrived,
      cancelled: statuses.cancelled,
      scheduled: statuses.scheduled,
      eligible,
    },
  });
}

// ---------------------------------------------------------------------------
// Main router
// ---------------------------------------------------------------------------
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  let path = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  let match;

  try {
    if (path === 'health' && method === 'GET') return json({ ok: true, service: 'dental-lounge-clinic-desk' });

    // ----- Public + auth -----
    if (path.startsWith('public/')) {
      const response = await handlePublic(request, env, url, path, method);
      if (response) return response;
      return json({ error: 'Not found.' }, 404);
    }

    if (path === 'auth/login' && method === 'POST') {
      const body = await readJson(request);
      const email = cleanText(body.email, 160).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || !password) throw new HttpError(400, 'Enter your email and password.');
      const row = await env.DB.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').bind(email).first();
      const ok = row ? await verifyPassword(password, row.password_hash) : false;
      if (!ok) throw new HttpError(401, 'Email or password is incorrect.');
      const { cookie } = await createSession(env, row.id, row.clinic_id, request.url);
      return json({ user: publicUser(row) }, 200, { 'set-cookie': cookie });
    }

    if (path === 'auth/logout' && method === 'POST') {
      const session = await getSession(request, env);
      if (session) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(session.tokenHash).run();
      return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie(request.url) });
    }

    if (path === 'auth/me' && method === 'GET') {
      const session = await requireAuth(request, env);
      const clinicRow = await getClinicRow(env, session.user.clinic_id);
      if (!clinicRow) throw new HttpError(401, 'Clinic account not found.');
      const todayInfo = istNow();
      await syncReminders(env, clinicRow.id, todayInfo.date);
      const pending = await pendingReminderCount(env, clinicRow.id, todayInfo.date);
      return json({
        user: publicUser(session.user),
        clinic: serializeClinic(clinicRow),
        today: todayInfo.date,
        now_time: todayInfo.time,
        pending_reminders: pending,
      });
    }

    // Everything below needs a signed-in staff session.
    const session = await requireAuth(request, env);
    const clinicRow = await getClinicRow(env, session.user.clinic_id);
    if (!clinicRow) throw new HttpError(401, 'Clinic account not found.');
    const clinic = serializeClinic(clinicRow);
    const todayInfo = istNow();
    const today = todayInfo.date;

    // ----- Dashboard -----
    if (path === 'dashboard' && method === 'GET') {
      return await handleDashboard(env, clinicRow, todayInfo);
    }

    // ----- Appointments -----
    if (path === 'appointments' && method === 'GET') {
      let from = url.searchParams.get('from') || today;
      let to = url.searchParams.get('to') || from;
      if (!isDate(from) || !isDate(to)) throw new HttpError(400, 'Choose valid dates.');
      if (from > to) [from, to] = [to, from];
      if (Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) > 62) {
        throw new HttpError(400, 'Choose a range of 62 days or less.');
      }
      const rows = await env.DB.prepare(
        `${APPOINTMENT_SELECT} WHERE a.clinic_id = ? AND a.date >= ? AND a.date <= ? ORDER BY a.date ASC, a.time ASC, a.id ASC`,
      ).bind(clinic.id, from, to).all();
      return json({ from, to, appointments: rows.results });
    }

    if (path === 'appointments' && method === 'POST') {
      const body = await readJson(request);
      const patientId = requireId(body.patient_id, 'Patient');
      const patient = await env.DB.prepare('SELECT id FROM patients WHERE id = ? AND clinic_id = ?').bind(patientId, clinic.id).first();
      if (!patient) throw new HttpError(400, 'Choose a patient.');
      let treatment = null;
      if (body.treatment_id !== null && body.treatment_id !== undefined && body.treatment_id !== '') {
        const tid = requireId(body.treatment_id, 'Treatment');
        treatment = await env.DB.prepare('SELECT * FROM treatments WHERE id = ? AND clinic_id = ?').bind(tid, clinic.id).first();
        if (!treatment) throw new HttpError(400, 'Choose a valid treatment.');
      }
      const date = typeof body.date === 'string' ? body.date : '';
      const time = typeof body.time === 'string' ? body.time : '';
      if (!isDate(date)) throw new HttpError(400, 'Choose a valid date.');
      if (!isTime(time)) throw new HttpError(400, 'Choose a valid time.');
      if (!slotsForDate(clinic, date).includes(time)) {
        throw new HttpError(400, 'That time is outside clinic hours. Choose a slot shown for this day.');
      }
      let amount = treatment ? treatment.price : 0;
      if (body.amount !== undefined && body.amount !== '' && body.amount !== null) {
        const a = intInRange(body.amount, 0, 10000000);
        if (a === null) throw new HttpError(400, 'Enter a valid amount.');
        amount = a;
      }
      if (await hasConflict(env, clinic.id, date, time)) {
        throw new HttpError(409, 'Another appointment already takes this time. Choose a different slot.');
      }
      const now = nowIso();
      const notes = cleanText(body.notes, 1000);
      const inserted = await env.DB.prepare(
        `INSERT INTO appointments (clinic_id, patient_id, treatment_id, date, time, amount, status, source, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'scheduled', 'staff', ?, ?, ?)`,
      ).bind(clinic.id, patientId, treatment?.id ?? null, date, time, amount, notes, now, now).run();
      const appointmentId = inserted.meta.last_row_id;
      if (date >= today) {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO reminders (clinic_id, patient_id, appointment_id, kind, due_date, status, created_at)
           VALUES (?, ?, ?, 'confirmation', ?, 'pending', ?)`,
        ).bind(clinic.id, patientId, appointmentId, today, now).run();
      }
      await env.DB.prepare(
        `DELETE FROM reminders WHERE clinic_id = ? AND patient_id = ? AND kind = 'recall' AND status = 'pending'`,
      ).bind(clinic.id, patientId).run();
      return json({ appointment: await getAppointment(env, clinic.id, appointmentId) }, 201);
    }

    if ((match = path.match(/^appointments\/([^/]+)$/)) && method === 'PATCH') {
      const id = requireId(match[1], 'Appointment');
      const existing = await getAppointment(env, clinic.id, id);
      const body = await readJson(request);

      let patientId = existing.patient_id;
      if (body.patient_id !== undefined) {
        patientId = requireId(body.patient_id, 'Patient');
        const p = await env.DB.prepare('SELECT id FROM patients WHERE id = ? AND clinic_id = ?').bind(patientId, clinic.id).first();
        if (!p) throw new HttpError(400, 'Choose a patient.');
      }
      let treatmentId = existing.treatment_id;
      if (body.treatment_id !== undefined) {
        if (body.treatment_id === null || body.treatment_id === '') treatmentId = null;
        else {
          treatmentId = requireId(body.treatment_id, 'Treatment');
          const t = await env.DB.prepare('SELECT id FROM treatments WHERE id = ? AND clinic_id = ?').bind(treatmentId, clinic.id).first();
          if (!t) throw new HttpError(400, 'Choose a valid treatment.');
        }
      }
      const date = body.date !== undefined ? String(body.date) : existing.date;
      const time = body.time !== undefined ? String(body.time) : existing.time;
      if (!isDate(date)) throw new HttpError(400, 'Choose a valid date.');
      if (!isTime(time)) throw new HttpError(400, 'Choose a valid time.');
      if (!slotsForDate(clinic, date).includes(time)) {
        throw new HttpError(400, 'That time is outside clinic hours. Choose a slot shown for this day.');
      }
      let amount = existing.amount;
      if (body.amount !== undefined && body.amount !== '') {
        const a = intInRange(body.amount, 0, 10000000);
        if (a === null) throw new HttpError(400, 'Enter a valid amount.');
        amount = a;
      }
      const notes = body.notes !== undefined ? cleanText(body.notes, 1000) : existing.notes;
      const active = ['scheduled', 'arrived'].includes(existing.status);
      if (active && (date !== existing.date || time !== existing.time) && await hasConflict(env, clinic.id, date, time, id)) {
        throw new HttpError(409, 'Another appointment already takes this time. Choose a different slot.');
      }
      await env.DB.prepare(
        `UPDATE appointments SET patient_id = ?, treatment_id = ?, date = ?, time = ?, amount = ?, notes = ?, updated_at = ?
         WHERE id = ? AND clinic_id = ?`,
      ).bind(patientId, treatmentId, date, time, amount, notes, nowIso(), id, clinic.id).run();
      return json({ appointment: await getAppointment(env, clinic.id, id) });
    }

    if ((match = path.match(/^appointments\/([^/]+)\/status$/)) && method === 'POST') {
      const id = requireId(match[1], 'Appointment');
      const existing = await getAppointment(env, clinic.id, id);
      const body = await readJson(request);
      if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Choose a valid appointment status.');
      const now = nowIso();
      await env.DB.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ? AND clinic_id = ?')
        .bind(body.status, now, id, clinic.id).run();
      let recall_date = null;
      if (body.status === 'completed') {
        // A completed visit sets the next 6-month check-up unless a later recall already exists.
        const next = addDays(existing.date, 180);
        await env.DB.prepare(
          `UPDATE patients SET recall_date = ?, updated_at = ?
           WHERE id = ? AND clinic_id = ? AND (recall_date IS NULL OR recall_date <= ?)`,
        ).bind(next, now, existing.patient_id, clinic.id, existing.date).run();
        recall_date = next;
      }
      return json({ appointment: await getAppointment(env, clinic.id, id), recall_date });
    }

    // ----- Patients -----
    if (path === 'patients' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM patients WHERE clinic_id = ? ORDER BY name COLLATE NOCASE, id').bind(clinic.id).all();
      const ledger = await buildLedger(env, clinic.id);
      return json({ patients: rows.results.map((p) => serializePatient(p, ledger)) });
    }

    if (path === 'patients' && method === 'POST') {
      const body = await readJson(request);
      const name = cleanText(body.name, 80);
      if (name.length < 2) throw new HttpError(400, 'Enter the patient name.');
      const phone = normalizePhone(body.phone);
      if (!phone) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
      let age = null;
      if (body.age !== '' && body.age !== null && body.age !== undefined) {
        age = intInRange(body.age, 0, 120);
        if (age === null) throw new HttpError(400, 'Enter a valid age between 0 and 120.');
      }
      let recallDate = null;
      if (body.recall_date) {
        if (!isDate(body.recall_date)) throw new HttpError(400, 'Enter a valid recall date.');
        recallDate = body.recall_date;
      }
      const dup = await env.DB.prepare('SELECT id FROM patients WHERE clinic_id = ? AND phone = ?').bind(clinic.id, phone).first();
      if (dup) throw new HttpError(409, 'Another patient already uses this phone number.');
      const now = nowIso();
      const inserted = await env.DB.prepare(
        `INSERT INTO patients (clinic_id, name, phone, age, notes, medical_history, recall_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        clinic.id, name, phone, age, cleanText(body.notes, 2000), cleanText(body.medical_history, 2000), recallDate, now, now,
      ).run();
      const row = await env.DB.prepare('SELECT * FROM patients WHERE id = ?').bind(inserted.meta.last_row_id).first();
      const ledger = await buildLedger(env, clinic.id);
      return json({ patient: serializePatient(row, ledger) }, 201);
    }

    if ((match = path.match(/^patients\/([^/]+)$/)) && method === 'GET') {
      const id = requireId(match[1], 'Patient');
      const row = await env.DB.prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).first();
      if (!row) throw new HttpError(404, 'Patient not found.');
      const ledger = await buildLedger(env, clinic.id);
      const [visits, plans, payments] = await Promise.all([
        env.DB.prepare(`${APPOINTMENT_SELECT} WHERE a.clinic_id = ? AND a.patient_id = ? ORDER BY a.date DESC, a.time DESC, a.id DESC`).bind(clinic.id, id).all(),
        env.DB.prepare(
          `SELECT pl.*, t.name AS treatment_name FROM plans pl LEFT JOIN treatments t ON t.id = pl.treatment_id
           WHERE pl.clinic_id = ? AND pl.patient_id = ?
           ORDER BY CASE pl.status WHEN 'in_progress' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, pl.id DESC`,
        ).bind(clinic.id, id).all(),
        env.DB.prepare('SELECT * FROM payments WHERE clinic_id = ? AND patient_id = ? ORDER BY paid_on DESC, id DESC').bind(clinic.id, id).all(),
      ]);
      return json({
        patient: serializePatient(row, ledger),
        visits: visits.results,
        plans: plans.results,
        payments: payments.results,
      });
    }

    if ((match = path.match(/^patients\/([^/]+)$/)) && method === 'PATCH') {
      const id = requireId(match[1], 'Patient');
      const existing = await env.DB.prepare('SELECT * FROM patients WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).first();
      if (!existing) throw new HttpError(404, 'Patient not found.');
      const body = await readJson(request);
      let name = existing.name;
      if (body.name !== undefined) {
        name = cleanText(body.name, 80);
        if (name.length < 2) throw new HttpError(400, 'Enter the patient name.');
      }
      let phone = existing.phone;
      if (body.phone !== undefined) {
        phone = normalizePhone(body.phone);
        if (!phone) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
        const dup = await env.DB.prepare('SELECT id FROM patients WHERE clinic_id = ? AND phone = ? AND id != ?').bind(clinic.id, phone, id).first();
        if (dup) throw new HttpError(409, 'Another patient already uses this phone number.');
      }
      let age = existing.age;
      if (body.age !== undefined) {
        if (body.age === '' || body.age === null) age = null;
        else {
          age = intInRange(body.age, 0, 120);
          if (age === null) throw new HttpError(400, 'Enter a valid age between 0 and 120.');
        }
      }
      const notes = body.notes !== undefined ? cleanText(body.notes, 2000) : existing.notes;
      const history = body.medical_history !== undefined ? cleanText(body.medical_history, 2000) : existing.medical_history;
      let recallDate = existing.recall_date;
      if (body.recall_date !== undefined) {
        if (body.recall_date === null || body.recall_date === '') recallDate = null;
        else if (isDate(body.recall_date)) recallDate = body.recall_date;
        else throw new HttpError(400, 'Enter a valid recall date.');
      }
      await env.DB.prepare(
        `UPDATE patients SET name = ?, phone = ?, age = ?, notes = ?, medical_history = ?, recall_date = ?, updated_at = ?
         WHERE id = ? AND clinic_id = ?`,
      ).bind(name, phone, age, notes, history, recallDate, nowIso(), id, clinic.id).run();
      const row = await env.DB.prepare('SELECT * FROM patients WHERE id = ?').bind(id).first();
      const ledger = await buildLedger(env, clinic.id);
      return json({ patient: serializePatient(row, ledger) });
    }

    // ----- Treatment plans -----
    if ((match = path.match(/^patients\/([^/]+)\/plans$/)) && method === 'POST') {
      const patientId = requireId(match[1], 'Patient');
      const patient = await env.DB.prepare('SELECT id FROM patients WHERE id = ? AND clinic_id = ?').bind(patientId, clinic.id).first();
      if (!patient) throw new HttpError(404, 'Patient not found.');
      const body = await readJson(request);
      let treatment = null;
      if (body.treatment_id) {
        const tid = requireId(body.treatment_id, 'Treatment');
        treatment = await env.DB.prepare('SELECT * FROM treatments WHERE id = ? AND clinic_id = ?').bind(tid, clinic.id).first();
        if (!treatment) throw new HttpError(400, 'Choose a valid treatment.');
      }
      const title = cleanText(body.title, 120) || treatment?.name || '';
      if (!title) throw new HttpError(400, 'Enter a treatment plan item.');
      const status = ['planned', 'in_progress', 'done'].includes(body.status) ? body.status : 'planned';
      const notes = cleanText(body.notes, 500);
      const now = nowIso();
      const inserted = await env.DB.prepare(
        `INSERT INTO plans (clinic_id, patient_id, treatment_id, title, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(clinic.id, patientId, treatment?.id ?? null, title, status, notes, now, now).run();
      const plan = await env.DB.prepare(
        'SELECT pl.*, t.name AS treatment_name FROM plans pl LEFT JOIN treatments t ON t.id = pl.treatment_id WHERE pl.id = ?',
      ).bind(inserted.meta.last_row_id).first();
      return json({ plan }, 201);
    }

    if ((match = path.match(/^plans\/([^/]+)$/)) && method === 'PATCH') {
      const id = requireId(match[1], 'Plan item');
      const existing = await env.DB.prepare('SELECT * FROM plans WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).first();
      if (!existing) throw new HttpError(404, 'Plan item not found.');
      const body = await readJson(request);
      let title = existing.title;
      if (body.title !== undefined) {
        title = cleanText(body.title, 120);
        if (!title) throw new HttpError(400, 'Enter a treatment plan item.');
      }
      const status = body.status !== undefined ? body.status : existing.status;
      if (!['planned', 'in_progress', 'done'].includes(status)) throw new HttpError(400, 'Choose a valid plan status.');
      const notes = body.notes !== undefined ? cleanText(body.notes, 500) : existing.notes;
      await env.DB.prepare('UPDATE plans SET title = ?, status = ?, notes = ?, updated_at = ? WHERE id = ? AND clinic_id = ?')
        .bind(title, status, notes, nowIso(), id, clinic.id).run();
      const plan = await env.DB.prepare(
        'SELECT pl.*, t.name AS treatment_name FROM plans pl LEFT JOIN treatments t ON t.id = pl.treatment_id WHERE pl.id = ?',
      ).bind(id).first();
      return json({ plan });
    }

    if ((match = path.match(/^plans\/([^/]+)$/)) && method === 'DELETE') {
      const id = requireId(match[1], 'Plan item');
      const res = await env.DB.prepare('DELETE FROM plans WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).run();
      if (!res.meta.changes) throw new HttpError(404, 'Plan item not found.');
      return json({ ok: true });
    }

    // ----- Payments -----
    if (path === 'payments' && method === 'GET') {
      const month = isMonth(url.searchParams.get('month')) ? url.searchParams.get('month') : currentMonth(today);
      const ledger = await buildLedger(env, clinic.id);
      const [payRes, patientRes] = await Promise.all([
        env.DB.prepare(
          `SELECT pay.*, p.name AS patient_name, p.phone AS patient_phone, a.date AS appointment_date, a.time AS appointment_time,
                  t.name AS treatment_name
           FROM payments pay JOIN patients p ON p.id = pay.patient_id
           LEFT JOIN appointments a ON a.id = pay.appointment_id
           LEFT JOIN treatments t ON t.id = a.treatment_id
           WHERE pay.clinic_id = ? AND pay.paid_on >= ? AND pay.paid_on <= ?
           ORDER BY pay.paid_on DESC, pay.id DESC`,
        ).bind(clinic.id, `${month}-01`, monthEnd(month)).all(),
        env.DB.prepare('SELECT id, name, phone, age, recall_date FROM patients WHERE clinic_id = ? ORDER BY name COLLATE NOCASE').bind(clinic.id).all(),
      ]);
      const monthTotals = ledger.months[month] || { billed: 0, paid: 0, pending: 0 };
      const patients = patientRes.results.map((p) => {
        const rec = ledger.byPatient[p.id] || { billed: 0, paid: 0, pending: 0, months: {} };
        const m = rec.months[month] || { billed: 0, paid: 0, pending: 0 };
        return {
          id: p.id, name: p.name, phone: p.phone,
          month_billed: m.billed, month_paid: m.paid, month_pending: m.pending,
          total_billed: rec.billed, total_paid: rec.paid, pending: rec.pending, credit: rec.credit,
        };
      });
      return json({
        month,
        month_label: monthLabel(month),
        summary: {
          collected: monthTotals.paid,
          billed: monthTotals.billed,
          pending: monthTotals.pending,
          outstanding: ledger.totals.pending,
          outstanding_patients: patients.filter((p) => p.pending > 0).length,
        },
        payments: payRes.results,
        patients,
      });
    }

    if (path === 'payments' && method === 'POST') {
      const body = await readJson(request);
      const patientId = requireId(body.patient_id, 'Patient');
      const patient = await env.DB.prepare('SELECT id FROM patients WHERE id = ? AND clinic_id = ?').bind(patientId, clinic.id).first();
      if (!patient) throw new HttpError(400, 'Choose a patient.');
      const amount = intInRange(body.amount, 1, 10000000);
      if (amount === null) throw new HttpError(400, 'Enter an amount of ₹1 or more.');
      if (!MODES.includes(body.mode)) throw new HttpError(400, 'Choose cash, card or UPI.');
      const paidOn = typeof body.paid_on === 'string' && isDate(body.paid_on) ? body.paid_on : today;
      if (paidOn > today) throw new HttpError(400, 'Payment date cannot be in the future.');
      let appointmentId = null;
      if (body.appointment_id) {
        appointmentId = requireId(body.appointment_id, 'Visit');
        const appt = await env.DB.prepare('SELECT id FROM appointments WHERE id = ? AND clinic_id = ? AND patient_id = ?')
          .bind(appointmentId, clinic.id, patientId).first();
        if (!appt) throw new HttpError(400, 'That visit does not belong to this patient.');
      }
      const inserted = await env.DB.prepare(
        `INSERT INTO payments (clinic_id, patient_id, appointment_id, amount, mode, paid_on, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(clinic.id, patientId, appointmentId, amount, body.mode, paidOn, cleanText(body.note, 300), nowIso()).run();
      const payment = await env.DB.prepare(
        `SELECT pay.*, p.name AS patient_name FROM payments pay JOIN patients p ON p.id = pay.patient_id WHERE pay.id = ?`,
      ).bind(inserted.meta.last_row_id).first();
      const ledger = await buildLedger(env, clinic.id);
      return json({
        payment,
        patient_ledger: ledger.byPatient[patientId] || { billed: 0, paid: 0, pending: 0, credit: 0 },
        totals: ledger.totals,
      }, 201);
    }

    if ((match = path.match(/^payments\/([^/]+)$/)) && method === 'DELETE') {
      const id = requireId(match[1], 'Payment');
      const res = await env.DB.prepare('DELETE FROM payments WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).run();
      if (!res.meta.changes) throw new HttpError(404, 'Payment not found.');
      return json({ ok: true });
    }

    // ----- Treatments -----
    if (path === 'treatments' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM treatments WHERE clinic_id = ? ORDER BY active DESC, sort_order, id').bind(clinic.id).all();
      return json({ treatments: rows.results });
    }

    if (path === 'treatments' && method === 'POST') {
      const body = await readJson(request);
      const name = cleanText(body.name, 80);
      if (name.length < 2) throw new HttpError(400, 'Enter a treatment name.');
      const price = intInRange(body.price, 0, 10000000);
      if (price === null) throw new HttpError(400, 'Enter a valid starting price.');
      const dup = await env.DB.prepare('SELECT id FROM treatments WHERE clinic_id = ? AND lower(name) = lower(?)').bind(clinic.id, name).first();
      if (dup) throw new HttpError(409, 'A treatment with this name already exists.');
      const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM treatments WHERE clinic_id = ?').bind(clinic.id).first();
      const now = nowIso();
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const inserted = await env.DB.prepare(
        `INSERT INTO treatments (clinic_id, name, description, price, sort_order, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(clinic.id, name, cleanText(body.description, 200), price, Number(maxRow?.m || 0) + 1, active, now, now).run();
      const treatment = await env.DB.prepare('SELECT * FROM treatments WHERE id = ?').bind(inserted.meta.last_row_id).first();
      return json({ treatment }, 201);
    }

    if ((match = path.match(/^treatments\/([^/]+)$/)) && method === 'PATCH') {
      const id = requireId(match[1], 'Treatment');
      const existing = await env.DB.prepare('SELECT * FROM treatments WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).first();
      if (!existing) throw new HttpError(404, 'Treatment not found.');
      const body = await readJson(request);
      let name = existing.name;
      if (body.name !== undefined) {
        name = cleanText(body.name, 80);
        if (name.length < 2) throw new HttpError(400, 'Enter a treatment name.');
        const dup = await env.DB.prepare('SELECT id FROM treatments WHERE clinic_id = ? AND lower(name) = lower(?) AND id != ?').bind(clinic.id, name, id).first();
        if (dup) throw new HttpError(409, 'A treatment with this name already exists.');
      }
      let price = existing.price;
      if (body.price !== undefined) {
        price = intInRange(body.price, 0, 10000000);
        if (price === null) throw new HttpError(400, 'Enter a valid starting price.');
      }
      const description = body.description !== undefined ? cleanText(body.description, 200) : existing.description;
      let active = existing.active;
      if (body.active !== undefined) active = body.active === false || body.active === 0 || body.active === '0' ? 0 : 1;
      await env.DB.prepare('UPDATE treatments SET name = ?, description = ?, price = ?, active = ?, updated_at = ? WHERE id = ? AND clinic_id = ?')
        .bind(name, description, price, active, nowIso(), id, clinic.id).run();
      const treatment = await env.DB.prepare('SELECT * FROM treatments WHERE id = ?').bind(id).first();
      return json({ treatment });
    }

    // ----- Reminders -----
    if (path === 'reminders' && method === 'GET') {
      await syncReminders(env, clinic.id, today);
      const pendingRes = await env.DB.prepare(
        `SELECT r.id, r.patient_id, r.appointment_id, r.kind, r.due_date, r.status, r.created_at,
                p.name AS patient_name, p.phone AS patient_phone,
                a.date AS appointment_date, a.time AS appointment_time, t.name AS treatment_name
         FROM reminders r JOIN patients p ON p.id = r.patient_id
         LEFT JOIN appointments a ON a.id = r.appointment_id AND r.appointment_id > 0
         LEFT JOIN treatments t ON t.id = a.treatment_id
         WHERE r.clinic_id = ? AND r.status = 'pending' AND r.due_date <= ?
           AND (r.appointment_id = 0 OR a.status IN ('scheduled', 'arrived', 'completed'))
         ORDER BY p.name COLLATE NOCASE, r.due_date, r.id`,
      ).bind(clinic.id, today).all();
      const startIso = new Date(`${today}T00:00:00+05:30`).toISOString();
      const sentRes = await env.DB.prepare(
        `SELECT r.id, r.patient_id, r.appointment_id, r.kind, r.due_date, r.status, r.sent_at,
                p.name AS patient_name, p.phone AS patient_phone,
                a.date AS appointment_date, a.time AS appointment_time, t.name AS treatment_name
         FROM reminders r JOIN patients p ON p.id = r.patient_id
         LEFT JOIN appointments a ON a.id = r.appointment_id AND r.appointment_id > 0
         LEFT JOIN treatments t ON t.id = a.treatment_id
         WHERE r.clinic_id = ? AND r.status = 'sent' AND r.sent_at >= ?
         ORDER BY r.sent_at DESC LIMIT 40`,
      ).bind(clinic.id, startIso).all();
      return json({ date: today, pending: pendingRes.results, sent: sentRes.results, pending_count: pendingRes.results.length });
    }

    if ((match = path.match(/^reminders\/([^/]+)$/)) && method === 'POST') {
      const id = requireId(match[1], 'Reminder');
      const existing = await env.DB.prepare('SELECT * FROM reminders WHERE id = ? AND clinic_id = ?').bind(id, clinic.id).first();
      if (!existing) throw new HttpError(404, 'Reminder not found.');
      const body = await readJson(request);
      if (!['sent', 'pending'].includes(body.status)) throw new HttpError(400, 'Choose sent or pending.');
      await env.DB.prepare('UPDATE reminders SET status = ?, sent_at = ? WHERE id = ? AND clinic_id = ?')
        .bind(body.status, body.status === 'sent' ? nowIso() : null, id, clinic.id).run();
      return json({ ok: true, status: body.status });
    }

    // ----- Reports -----
    if (path === 'reports' && method === 'GET') {
      return await handleReports(env, clinicRow, today);
    }

    // ----- Settings -----
    if (path === 'settings' && method === 'PATCH') {
      const body = await readJson(request);
      const name = cleanText(body.name, 100);
      const doctorName = cleanText(body.doctor_name, 100);
      if (name.length < 2) throw new HttpError(400, 'Enter the clinic name.');
      if (doctorName.length < 2) throw new HttpError(400, 'Enter the doctor name.');
      const phone = normalizePhone(body.phone);
      if (!phone) throw new HttpError(400, 'Enter a valid clinic phone number.');
      let phone2 = '';
      if (cleanText(body.phone2, 30)) {
        phone2 = normalizePhone(body.phone2);
        if (!phone2) throw new HttpError(400, 'Enter a valid second phone number, or leave it empty.');
      }
      const whatsapp = normalizePhone(body.whatsapp);
      if (!whatsapp) throw new HttpError(400, 'Enter a valid WhatsApp number.');
      const email = cleanText(body.email, 160);
      if (email && !isValidEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
      const hours = normalizeHours(body.hours);
      if (!hours) throw new HttpError(400, 'Check clinic hours. Each open day needs a valid start and end time, and end must be after start.');
      const templates = normalizeTemplates(body.templates);
      if (!templates) throw new HttpError(400, 'Each message template needs text (up to 1500 characters).');
      const logoUrl = typeof body.logo_url === 'string' ? body.logo_url.trim() : '';
      if (logoUrl.length > 400000) throw new HttpError(400, 'Logo is too large. Use an image under 250 KB.');
      if (logoUrl && !/^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,)/i.test(logoUrl)) {
        throw new HttpError(400, 'Logo must be a web link or an uploaded image.');
      }
      const mapsUrl = cleanText(body.maps_url, 500);
      if (mapsUrl && !/^https?:\/\//i.test(mapsUrl)) throw new HttpError(400, 'Maps / review link must start with http:// or https://');
      const address = cleanText(body.address, 300);
      if (address.length < 5) throw new HttpError(400, 'Enter the clinic address.');
      const existing = clinicRow;
      await env.DB.prepare(
        `UPDATE clinics SET name = ?, doctor_name = ?, doctor_qualification = ?, address = ?, city = ?, phone = ?, phone2 = ?,
           email = ?, instagram = ?, whatsapp = ?, logo_url = ?, maps_url = ?, booking_note = ?, hours_json = ?, templates_json = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(
        name, doctorName, cleanText(body.doctor_qualification, 120), address, cleanText(body.city, 80),
        phone, phone2, email, cleanText(body.instagram, 80), whatsapp, logoUrl, mapsUrl, cleanText(body.booking_note, 300),
        JSON.stringify(hours), JSON.stringify(templates), nowIso(), existing.id,
      ).run();
      const updated = await getClinicRow(env, existing.id);
      return json({ clinic: serializeClinic(updated) });
    }

    return json({ error: 'Not found.' }, 404);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
    console.error(err);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
