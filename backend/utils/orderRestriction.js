const Settings = require('../models/Settings');

// Roles the restriction applies to. The admin can always place orders.
const RESTRICTED_ROLES = ['salesman', 'customer'];

const isValidTimeZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const formatInstant = (date, timeZone) =>
  new Date(date).toLocaleString('en-IN', {
    timeZone: isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).replace(/\b(am|pm)\b/g, (m) => m.toUpperCase());

// Where the window stands right now: 'off', 'scheduled', 'active' or 'expired'
const restrictionState = (r, now = new Date()) => {
  if (!r || !r.enabled || !r.from || !r.to) return 'off';
  if (now < r.from) return 'scheduled';
  if (now >= r.to) return 'expired';
  return 'active';
};

// Two separate windows: one for orders, one for shade card orders. Each
// lives on the Settings document under its own field, and words its message
// for what it closes.
const KINDS = {
  order: { field: 'orderRestriction', noun: 'Orders', after: 'Please place your order after this time.' },
  shadeCard: {
    field: 'shadeCardRestriction',
    noun: 'Shade card orders',
    after: 'Please request shade cards after this time.'
  }
};

const restrictionMessage = (r, kind = 'order') => {
  const { noun, after } = KINDS[kind] || KINDS.order;
  const from = formatInstant(r.from, r.timeZone);
  const to = formatInstant(r.to, r.timeZone);
  const base = `${noun} cannot be placed from ${from} to ${to}. ${after}`;
  return r.note ? `${base}\n\n${r.note}` : base;
};

// What the apps need to know about the window, shaped for JSON
const describeRestriction = (r, now = new Date(), kind = 'order') => {
  const state = restrictionState(r, now);
  return {
    enabled: Boolean(r?.enabled),
    from: r?.from || null,
    to: r?.to || null,
    note: r?.note || '',
    timeZone: r?.timeZone || 'Asia/Kolkata',
    state,
    active: state === 'active',
    message: state === 'off' ? '' : restrictionMessage(r, kind)
  };
};

// The live window for this user, or null when they may order. Only salesmen
// and customers are ever held back.
const activeRestrictionFor = async (user, kind = 'order') => {
  if (!RESTRICTED_ROLES.includes(user?.role)) return null;
  const settings = await Settings.getSingleton();
  const r = settings[(KINDS[kind] || KINDS.order).field];
  return restrictionState(r) === 'active' ? describeRestriction(r, new Date(), kind) : null;
};

module.exports = {
  KINDS,
  RESTRICTED_ROLES,
  isValidTimeZone,
  restrictionState,
  describeRestriction,
  activeRestrictionFor
};
