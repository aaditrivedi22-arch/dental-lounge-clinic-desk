// Shared mutable state for the staff app.
export const state = {
  user: null,
  clinic: null,
  today: null,
  nowTime: null,
  pendingReminders: 0,
  route: { name: 'dashboard', id: null, query: new URLSearchParams() },
  patients: null,
  treatments: null,
  appointments: [],
  appointmentsById: new Map(),
  appointmentsDate: null,
  appointmentsView: 'day',
  weekStart: null,
  paymentsMonth: null,
  paymentsData: null,
  reminders: null,
  reports: null,
  dashboard: null,
  patientDetail: null,
  selectedPatientId: null,
  searchQuery: '',
  reminderFilter: 'all',
  settingsDraft: null,
  moreOpen: false,
  appointmentDraft: { amountTouched: false },
};

export function resetState() {
  state.user = null;
  state.clinic = null;
  state.today = null;
  state.nowTime = null;
  state.pendingReminders = 0;
  state.patients = null;
  state.treatments = null;
  state.appointments = [];
  state.appointmentsById = new Map();
  state.paymentsData = null;
  state.reminders = null;
  state.reports = null;
  state.dashboard = null;
  state.patientDetail = null;
}

export function logoUrl(clinic) {
  return clinic?.logo_url || '/assets/logo.svg';
}

export function currentMonth() {
  return state.today ? state.today.slice(0, 7) : null;
}

export function isMoreRoute(name) {
  return ['treatments', 'reminders', 'reports', 'settings'].includes(name);
}
