import * as XLSX from 'xlsx';
import { fetchAll } from './api';

// Steps of a shade card order, in order, as a sell order moves: the accounts
// manager sends a pending order to be packed, a roller packs it, the
// accounts manager dispatches and delivers it. "cancelled" is final.
export const SHADE_CARD_STEPS = ['pending', 'to_pack', 'packed', 'dispatched', 'delivered'];

export const SHADE_CARD_STATUS = {
  // A shop's own request from the app, waiting for the admin
  requested: { label: 'Requested', badge: 'bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-200', action: null },
  pending: { label: 'Pending', badge: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', action: null },
  to_pack: { label: 'To pack', badge: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200', action: 'Send to pack' },
  packed: { label: 'Packed', badge: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200', action: 'Mark packed' },
  dispatched: { label: 'Dispatched', badge: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200', action: 'Mark dispatched' },
  delivered: { label: 'Delivered', badge: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', action: 'Mark delivered' },
  cancelled: { label: 'Cancelled', badge: 'bg-slate-100 text-slate-500 ring-1 ring-slate-200', action: null }
};

// The moves each kind of staff may make (the server holds them to the same);
// the admin may make any. { from: [forward, back] }
const ROLE_MOVES = {
  roller: { to_pack: ['packed', null], packed: [null, 'to_pack'] },
  accounts: {
    pending: ['to_pack', null],
    to_pack: [null, 'pending'],
    packed: ['dispatched', null],
    dispatched: ['delivered', 'packed'],
    delivered: [null, 'dispatched']
  }
};

// The step forward and back this role may take from `status`, or null
export const movesFor = (role, status) => {
  const own = ROLE_MOVES[role];
  if (own) {
    const [next, back] = own[status] || [null, null];
    return { next, back };
  }
  return { next: nextStep(status), back: prevStep(status) };
};

export const PAYMENT_STATUS = {
  not_paid: { label: 'Not paid', badge: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
  paid: { label: 'Paid', badge: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' }
};

// The step after this one, or null at the end (or for a cancelled order)
export const nextStep = (status) => {
  const i = SHADE_CARD_STEPS.indexOf(status);
  return i >= 0 && i < SHADE_CARD_STEPS.length - 1 ? SHADE_CARD_STEPS[i + 1] : null;
};

export const prevStep = (status) => {
  const i = SHADE_CARD_STEPS.indexOf(status);
  return i > 0 ? SHADE_CARD_STEPS[i - 1] : null;
};

export const formatDateTime = (value) =>
  value
    ? new Date(value).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : '';

export const cardsLine = (order) =>
  (order.items || []).map((i) => `${i.name} × ${i.quantity}`).join(', ');

// Every order matching the filters as an Excel sheet laid out like the old
// Google Form responses sheet: one column per shade card with the quantity.
export const exportShadeCardOrders = async (params = {}) => {
  const [orders, cardsRes] = await Promise.all([
    fetchAll('/shade-cards/orders', params, 500),
    fetchAll('/shade-cards/cards', {}, 1000).catch(() => [])
  ]);

  // Card columns: the current list first, in its order, then any card that
  // only appears on older orders
  const cardNames = [];
  const seen = new Set();
  const addCard = (name) => {
    if (name && !seen.has(name)) {
      seen.add(name);
      cardNames.push(name);
    }
  };
  cardsRes.forEach((c) => addCard(c.name));
  orders.forEach((o) => (o.items || []).forEach((i) => addCard(i.name)));

  const header = [
    'Timestamp',
    'Order No',
    'Name of the Salesman',
    'Customer Type',
    'Name of the Shop/Contractor/Interior Designer/Architect/Customer',
    'Town/Locality',
    'Mobile Number',
    'Full Address for Dispatching',
    'PIN Code',
    ...cardNames.map((n) => `Shade Cards Required [${n}]`),
    'Total Shade Cards',
    'Boxes',
    'Product Number',
    'Cargo for Dispatch',
    'Dispatch Status',
    'Payment Status',
    'Notes'
  ];

  const rows = orders.map((o) => {
    const qty = Object.fromEntries((o.items || []).map((i) => [i.name, i.quantity]));
    return [
      formatDateTime(o.createdAt),
      o.orderNumber,
      o.salesmanName,
      o.recipientType,
      o.recipientName,
      o.town,
      o.mobile,
      o.address,
      o.pincode || '',
      ...cardNames.map((n) => qty[n] ?? ''),
      o.totalQuantity,
      o.boxes || '',
      o.productNumber || '',
      o.cargoName || 'No Cargo Assigned',
      (SHADE_CARD_STATUS[o.status]?.label || o.status).toUpperCase(),
      PAYMENT_STATUS[o.paymentStatus]?.label || o.paymentStatus,
      o.notes || ''
    ];
  });

  const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
  sheet['!cols'] = header.map((h) => ({ wch: Math.min(Math.max(h.length, 12), 40) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Shade Card Orders');
  XLSX.writeFile(book, `shade-card-orders_${new Date().toISOString().slice(0, 10)}.xlsx`);
  return orders.length;
};
