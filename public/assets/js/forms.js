import { state } from './state.js';
import { api } from './api.js';
import { esc, icon, fmtTime, fmtShort, fmtLong, statusPill, MODE_LABELS } from './ui.js';
import { openModal, closeModal, confirmDialog, runConfirm, toast } from './ui.js';
import { timeToMin, minToTime, slotsForDate, isClosedDate } from './helpers.js';

export { openModal, closeModal, confirmDialog, runConfirm, toast };

export async function openPatientForm(patient = null) {
  const isEdit = Boolean(patient);
  const body = `
    <form id="patient-form" data-form="patient">
      <input type="hidden" name="id" value="${patient?.id || ''}">
      <div class="field"><label>Name <span class="req">*</span></label><input name="name" value="${esc(patient?.name || '')}" required autofocus maxlength="80"></div>
      <div class="field-row">
        <div class="field"><label>Phone <span class="req">*</span></label><div class="input-prefix"><span>+91</span><input name="phone" value="${esc((patient?.phone || '').replace(/^\+91/, ''))}" required inputmode="tel" maxlength="10" pattern="[6-9][0-9]{9}"></div></div>
        <div class="field"><label>Age</label><input name="age" type="number" min="0" max="120" value="${patient?.age ?? ''}"></div>
      </div>
      <div class="field"><label>Recall date</label><input name="recall_date" type="date" value="${patient?.recall_date || ''}"><div class="field-hint">Set the next check-up date. Leave blank if not due.</div></div>
      <div class="field"><label>Notes</label><textarea name="notes" maxlength="2000">${esc(patient?.notes || '')}</textarea></div>
      <div class="field"><label>Medical history</label><textarea name="medical_history" maxlength="2000">${esc(patient?.medical_history || '')}</textarea></div>
      <div id="form-error" class="form-error hidden"></div>
    </form>`;
  const foot = `<button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="submit" form="patient-form" class="btn btn-primary">${isEdit ? 'Save changes' : 'Add patient'}</button>`;
  openModal({ title: isEdit ? 'Edit patient' : 'New patient', subtitle: isEdit ? patient.name : 'Add someone to the clinic register.', body, foot, wide: true });
  document.getElementById('patient-form')?.addEventListener('submit', (e) => submitPatientForm(e, isEdit));
}

async function submitPatientForm(e, isEdit) {
  e.preventDefault();
  const form = e.currentTarget;
  const err = form.querySelector('#form-error');
  err.classList.add('hidden');
  const fd = new FormData(form);
  const payload = {
    name: String(fd.get('name') || '').trim(),
    phone: String(fd.get('phone') || '').trim(),
    age: fd.get('age') === '' ? null : Number(fd.get('age')),
    recall_date: fd.get('recall_date') || null,
    notes: String(fd.get('notes') || '').trim(),
    medical_history: String(fd.get('medical_history') || '').trim(),
  };
  try {
    if (isEdit) {
      const id = fd.get('id');
      await api(`patients/${id}`, { method: 'PATCH', body: payload });
      toast('Patient updated.');
    } else {
      await api('patients', { method: 'POST', body: payload });
      toast('Patient added.');
    }
    closeModal();
    await window.__refreshCurrentView?.();
  } catch (error) {
    err.textContent = error.message;
    err.classList.remove('hidden');
  }
}

export async function openTreatmentForm(treatment = null) {
  const isEdit = Boolean(treatment);
  const body = `
    <form id="treatment-form" data-form="treatment">
      <input type="hidden" name="id" value="${treatment?.id || ''}">
      <div class="field"><label>Name <span class="req">*</span></label><input name="name" value="${esc(treatment?.name || '')}" required autofocus maxlength="80"></div>
      <div class="field"><label>Description</label><input name="description" value="${esc(treatment?.description || '')}" maxlength="200"></div>
      <div class="field-row">
        <div class="field"><label>Starting price (₹) <span class="req">*</span></label><input name="price" type="number" min="0" max="10000000" value="${treatment?.price ?? 0}" required></div>
        <div class="field"><label>Status</label>
          <select name="active">
            <option value="1" ${treatment?.active !== 0 ? 'selected' : ''}>Shown when booking</option>
            <option value="0" ${treatment?.active === 0 ? 'selected' : ''}>Hidden (archived)</option>
          </select>
        </div>
      </div>
      <div id="form-error" class="form-error hidden"></div>
    </form>`;
  const foot = `<button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="submit" form="treatment-form" class="btn btn-primary">${isEdit ? 'Save changes' : 'Add treatment'}</button>`;
  openModal({ title: isEdit ? 'Edit treatment' : 'New treatment', subtitle: isEdit ? treatment.name : 'Add a service and its starting price.', body, foot });
  document.getElementById('treatment-form')?.addEventListener('submit', (e) => submitTreatmentForm(e, isEdit));
}

async function submitTreatmentForm(e, isEdit) {
  e.preventDefault();
  const form = e.currentTarget;
  const err = form.querySelector('#form-error');
  err.classList.add('hidden');
  const fd = new FormData(form);
  const payload = {
    name: String(fd.get('name') || '').trim(),
    description: String(fd.get('description') || '').trim(),
    price: Number(fd.get('price')),
    active: fd.get('active') === '1',
  };
  try {
    if (isEdit) {
      await api(`treatments/${fd.get('id')}`, { method: 'PATCH', body: payload });
      toast('Treatment updated.');
    } else {
      await api('treatments', { method: 'POST', body: payload });
      toast('Treatment added.');
    }
    closeModal();
    await window.__refreshCurrentView?.();
  } catch (error) {
    err.textContent = error.message;
    err.classList.remove('hidden');
  }
}

export async function openAppointmentForm(appointment = null, prefill = {}) {
  const isEdit = Boolean(appointment);
  state.appointmentDraft = { amountTouched: isEdit };
  const patients = state.patients || (await api('patients')).patients || [];
  if (!state.patients) state.patients = patients;
  const treatments = state.treatments || (await api('treatments')).treatments || [];
  if (!state.treatments) state.treatments = treatments;
  const clinic = state.clinic;
  const defaultDate = appointment?.date || prefill.date || state.appointmentsDate || state.today;
  const slots = slotsForDate(clinic, defaultDate);
  const selectedTime = appointment?.time || prefill.time || '';
  const selectedPatient = appointment?.patient_id || prefill.patient_id || '';
  const selectedTreatment = appointment?.treatment_id || prefill.treatment_id || '';
  const amount = appointment?.amount ?? (selectedTreatment ? (treatments.find((t) => t.id === Number(selectedTreatment))?.price || 0) : 0);

  const patientOptions = patients.map((p) => `<option value="${p.id}" ${Number(selectedPatient) === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.phone)}</option>`).join('');
  const treatmentOptions = treatments.filter((t) => t.active !== 0 || t.id === Number(selectedTreatment)).map((t) =>
    `<option value="${t.id}" data-price="${t.price}" ${Number(selectedTreatment) === t.id ? 'selected' : ''}>${esc(t.name)} · ${esc(new Intl.NumberFormat('en-IN').format(t.price))}${t.active === 0 ? ' (hidden)' : ''}</option>`).join('');
  const timeOptions = slots.map((t) => `<option value="${t}" ${selectedTime === t ? 'selected' : ''}>${fmtTime(t)}</option>`).join('');

  const body = `
    <form id="appointment-form" data-form="appointment">
      <input type="hidden" name="id" value="${appointment?.id || ''}">
      <div class="field">
        <label>Patient <span class="req">*</span></label>
        <select name="patient_id" required autofocus>
          <option value="">Choose a patient…</option>
          ${patientOptions}
          <option value="__new__">+ Add a new patient</option>
        </select>
      </div>
      <div class="new-patient-fields hidden">
        <div class="field-row">
          <div class="field"><label>New patient name <span class="req">*</span></label><input name="new_name" maxlength="80"></div>
          <div class="field"><label>Phone <span class="req">*</span></label><div class="input-prefix"><span>+91</span><input name="new_phone" inputmode="tel" maxlength="10" pattern="[6-9][0-9]{9}"></div></div>
        </div>
        <div class="field-row">
          <div class="field"><label>Age</label><input name="new_age" type="number" min="0" max="120"></div>
          <div class="field"><label>Recall date</label><input name="new_recall" type="date"></div>
        </div>
      </div>
      <div class="field">
        <label>Treatment <span class="req">*</span></label>
        <select name="treatment_id" required data-appointment-treatment>
          <option value="">Choose a treatment…</option>
          ${treatmentOptions}
        </select>
      </div>
      <div class="field-row">
        <div class="field"><label>Date <span class="req">*</span></label><input name="date" type="date" value="${defaultDate}" required data-appointment-date></div>
        <div class="field"><label>Time <span class="req">*</span></label>
          <select name="time" required data-appointment-time>
            <option value="">Choose a slot…</option>
            ${timeOptions}
          </select>
          <div class="field-hint" data-slot-hint>${isClosedDate(clinic, defaultDate) ? 'Clinic is closed on this day.' : 'Only clinic hours are shown.'}</div>
        </div>
      </div>
      <div class="field">
        <label>Fee (₹)</label>
        <input name="amount" type="number" min="0" max="10000000" value="${amount}" data-appointment-amount>
        <div class="field-hint">Defaults to the treatment starting price. Edit for a package or follow-up.</div>
      </div>
      <div class="field"><label>Notes</label><textarea name="notes" maxlength="1000">${esc(appointment?.notes || prefill.notes || '')}</textarea></div>
      <div id="form-error" class="form-error hidden"></div>
    </form>`;
  const foot = `<button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="submit" form="appointment-form" class="btn btn-primary">${isEdit ? 'Save changes' : 'Book appointment'}</button>`;
  openModal({ title: isEdit ? 'Edit appointment' : 'New appointment', subtitle: isEdit ? `${appointment.patient_name} · ${fmtShort(appointment.date)} ${fmtTime(appointment.time)}` : 'Pick a patient, treatment and slot.', body, foot, wide: true });

  const form = document.getElementById('appointment-form');
  const patientSelect = form.querySelector('[name="patient_id"]');
  const newFields = form.querySelector('.new-patient-fields');
  const toggleNew = () => {
    if (patientSelect.value === '__new__') newFields.classList.remove('hidden');
    else newFields.classList.add('hidden');
  };
  patientSelect.addEventListener('change', toggleNew);
  toggleNew();

  const treatmentSelect = form.querySelector('[name="treatment_id"]');
  const amountInput = form.querySelector('[name="amount"]');
  treatmentSelect.addEventListener('change', () => {
    if (state.appointmentDraft.amountTouched) return;
    const t = treatments.find((x) => x.id === Number(treatmentSelect.value));
    if (t) amountInput.value = t.price;
  });
  amountInput.addEventListener('input', () => { state.appointmentDraft.amountTouched = true; });

  const dateInput = form.querySelector('[name="date"]');
  const timeSelect = form.querySelector('[name="time"]');
  const hint = form.querySelector('[data-slot-hint]');
  dateInput.addEventListener('change', () => {
    const slots = slotsForDate(clinic, dateInput.value);
    timeSelect.innerHTML = '<option value="">Choose a slot…</option>' + slots.map((t) => `<option value="${t}">${fmtTime(t)}</option>`).join('');
    if (hint) hint.textContent = isClosedDate(clinic, dateInput.value) ? 'Clinic is closed on this day.' : 'Only clinic hours are shown.';
  });

  form.addEventListener('submit', (e) => submitAppointmentForm(e, isEdit));
}

async function submitAppointmentForm(e, isEdit) {
  e.preventDefault();
  const form = e.currentTarget;
  const err = form.querySelector('#form-error');
  err.classList.add('hidden');
  const fd = new FormData(form);
  const submitBtn = document.querySelector('button[form="appointment-form"]');
  if (submitBtn) submitBtn.disabled = true;
  try {
    let patientId = fd.get('patient_id');
    if (patientId === '__new__') {
      const name = String(fd.get('new_name') || '').trim();
      const phone = String(fd.get('new_phone') || '').trim();
      if (name.length < 2) throw new Error('Enter the new patient name.');
      if (!/^[6-9][0-9]{9}$/.test(phone)) throw new Error('Enter a valid 10-digit mobile number.');
      const created = await api('patients', { method: 'POST', body: {
        name, phone: `+91${phone}`,
        age: fd.get('new_age') === '' ? null : Number(fd.get('new_age')),
        recall_date: fd.get('new_recall') || null,
        notes: '', medical_history: '',
      }});
      patientId = created.patient.id;
      if (!state.patients) state.patients = [];
      state.patients.push(created.patient);
      toast('Patient added.');
    }
    if (!patientId) throw new Error('Choose a patient.');
    const treatmentId = fd.get('treatment_id');
    const payload = {
      patient_id: Number(patientId),
      treatment_id: treatmentId ? Number(treatmentId) : null,
      date: String(fd.get('date') || ''),
      time: String(fd.get('time') || ''),
      amount: fd.get('amount') === '' ? 0 : Number(fd.get('amount')),
      notes: String(fd.get('notes') || '').trim(),
    };
    if (isEdit) {
      await api(`appointments/${fd.get('id')}`, { method: 'PATCH', body: payload });
      toast('Appointment updated.');
    } else {
      await api('appointments', { method: 'POST', body: payload });
      toast('Appointment booked.');
    }
    closeModal();
    await window.__refreshCurrentView?.();
    await window.__refreshBadge?.();
  } catch (error) {
    err.textContent = error.message;
    err.classList.remove('hidden');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

export async function openPaymentForm(paymentContext = {}) {
  const patients = state.patients || (await api('patients')).patients || [];
  if (!state.patients) state.patients = patients;
  const selectedPatient = paymentContext.patient_id || '';
  const selectedAppointment = paymentContext.appointment_id || '';
  const patientOptions = patients.map((p) => `<option value="${p.id}" ${Number(selectedPatient) === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.phone)}</option>`).join('');

  let appointmentOptions = '<option value="">No specific visit</option>';
  if (selectedPatient) {
    try {
      const detail = await api(`patients/${selectedPatient}`);
      const completed = (detail.visits || []).filter((v) => v.status === 'completed');
      appointmentOptions += completed.map((v) => `<option value="${v.id}" ${Number(selectedAppointment) === v.id ? 'selected' : ''}>${fmtShort(v.date)} ${fmtTime(v.time)} · ${esc(v.treatment_name || 'Visit')} · ${new Intl.NumberFormat('en-IN').format(v.amount)}</option>`).join('');
    } catch { /* ignore */ }
  }

  const body = `
    <form id="payment-form" data-form="payment">
      <div class="field">
        <label>Patient <span class="req">*</span></label>
        <select name="patient_id" required autofocus data-payment-patient>
          <option value="">Choose a patient…</option>
          ${patientOptions}
        </select>
      </div>
      <div class="field-row">
        <div class="field"><label>Amount (₹) <span class="req">*</span></label><input name="amount" type="number" min="1" max="10000000" required value="${paymentContext.amount || ''}"></div>
        <div class="field"><label>Date</label><input name="paid_on" type="date" value="${paymentContext.paid_on || state.today}"></div>
      </div>
      <div class="field">
        <label>Payment mode</label>
        <div class="mode-seg">
          ${['cash', 'card', 'upi'].map((m) => `<label><input type="radio" name="mode" value="${m}" ${m === (paymentContext.mode || 'upi') ? 'checked' : ''}>${MODE_LABELS[m]}</label>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>Against visit (optional)</label>
        <select name="appointment_id" data-payment-appointment>
          ${appointmentOptions}
        </select>
        <div class="field-hint">Link the payment to a completed visit, or leave it general.</div>
      </div>
      <div class="field"><label>Note</label><input name="note" maxlength="300" value="${esc(paymentContext.note || '')}"></div>
      <div id="form-error" class="form-error hidden"></div>
    </form>`;
  const foot = `<button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="submit" form="payment-form" class="btn btn-primary">Record payment</button>`;
  openModal({ title: 'Record payment', subtitle: 'Cash, card or UPI. Part payments are fine.', body, foot });

  const patientSelect = document.querySelector('[data-payment-patient]');
  const appointmentSelect = document.querySelector('[data-payment-appointment]');
  patientSelect?.addEventListener('change', async () => {
    const pid = patientSelect.value;
    appointmentSelect.innerHTML = '<option value="">No specific visit</option>';
    if (!pid) return;
    try {
      const detail = await api(`patients/${pid}`);
      const completed = (detail.visits || []).filter((v) => v.status === 'completed');
      appointmentSelect.innerHTML += completed.map((v) => `<option value="${v.id}">${fmtShort(v.date)} ${fmtTime(v.time)} · ${esc(v.treatment_name || 'Visit')}</option>`).join('');
    } catch { /* ignore */ }
  });

  document.getElementById('payment-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const err = form.querySelector('#form-error');
    err.classList.add('hidden');
    const fd = new FormData(form);
    try {
      await api('payments', { method: 'POST', body: {
        patient_id: Number(fd.get('patient_id')),
        amount: Number(fd.get('amount')),
        mode: fd.get('mode'),
        paid_on: fd.get('paid_on'),
        appointment_id: fd.get('appointment_id') ? Number(fd.get('appointment_id')) : null,
        note: String(fd.get('note') || '').trim(),
      }});
      toast('Payment recorded.');
      closeModal();
      await window.__refreshCurrentView?.();
      await window.__refreshBadge?.();
    } catch (error) {
      err.textContent = error.message;
      err.classList.remove('hidden');
    }
  });
}

export async function openPlanForm(patientId, plan = null) {
  const treatments = state.treatments || (await api('treatments')).treatments || [];
  if (!state.treatments) state.treatments = treatments;
  const isEdit = Boolean(plan);
  const body = `
    <form id="plan-form" data-form="plan">
      <input type="hidden" name="id" value="${plan?.id || ''}">
      <input type="hidden" name="patient_id" value="${patientId}">
      <div class="field"><label>Plan item <span class="req">*</span></label><input name="title" value="${esc(plan?.title || '')}" required autofocus maxlength="120" placeholder="e.g. Crown on lower left molar"></div>
      <div class="field-row">
        <div class="field"><label>Treatment (optional)</label>
          <select name="treatment_id">
            <option value="">None</option>
            ${treatments.map((t) => `<option value="${t.id}" ${plan?.treatment_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Status</label>
          <select name="status">
            ${['planned', 'in_progress', 'done'].map((s) => `<option value="${s}" ${plan?.status === s ? 'selected' : ''}>${esc(s === 'in_progress' ? 'In progress' : s.charAt(0).toUpperCase() + s.slice(1))}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field"><label>Notes</label><textarea name="notes" maxlength="500">${esc(plan?.notes || '')}</textarea></div>
      <div id="form-error" class="form-error hidden"></div>
    </form>`;
  const foot = `<button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="submit" form="plan-form" class="btn btn-primary">${isEdit ? 'Save' : 'Add item'}</button>`;
  openModal({ title: isEdit ? 'Edit plan item' : 'Add plan item', body, foot });
  document.getElementById('plan-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const err = form.querySelector('#form-error');
    err.classList.add('hidden');
    const fd = new FormData(form);
    const payload = {
      title: String(fd.get('title') || '').trim(),
      treatment_id: fd.get('treatment_id') ? Number(fd.get('treatment_id')) : null,
      status: fd.get('status'),
      notes: String(fd.get('notes') || '').trim(),
    };
    try {
      if (isEdit) await api(`plans/${fd.get('id')}`, { method: 'PATCH', body: payload });
      else await api(`patients/${patientId}/plans`, { method: 'POST', body: payload });
      toast(isEdit ? 'Plan updated.' : 'Plan item added.');
      closeModal();
      await window.__refreshCurrentView?.();
    } catch (error) {
      err.textContent = error.message;
      err.classList.remove('hidden');
    }
  });
}
