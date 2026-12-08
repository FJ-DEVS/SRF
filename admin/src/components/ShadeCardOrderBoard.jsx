import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import api from '../utils/api';
import { getSocket } from '../utils/socket';
import Pagination from './Pagination';
import ConfirmModal from './ConfirmModal';
import AlertModal from './AlertModal';
import {
  SHADE_CARD_STATUS,
  PAYMENT_STATUS,
  movesFor,
  formatDateTime,
  exportShadeCardOrders
} from '../utils/shadeCards';
import {
  Search,
  Download,
  X,
  Phone,
  MapPin,
  Truck,
  User,
  Layers,
  ChevronRight,
  Undo2,
  Ban,
  Trash2,
  IndianRupee,
  Plus,
  Share2
} from 'lucide-react';
import ShadeCardOrderForm from './ShadeCardOrderForm';
import ShadeCardShareModal from './ShadeCardShareModal';

const TABS = [
  { key: 'open', label: 'Open' },
  { key: 'pending', label: 'Pending' },
  { key: 'to_pack', label: 'To pack' },
  { key: 'packed', label: 'Packed' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'active', label: 'All' }
];

const tabCount = (key, counts) => {
  if (!counts) return null;
  const open = counts.pending + counts.to_pack + counts.packed + counts.dispatched;
  if (key === 'open') return open;
  if (key === 'active') return open + counts.delivered;
  return counts[key];
};

const POLL_MS = 30000;

// Re-read on every shade_cards_updated event, on reconnect, when the tab
// comes back into view and on a slow poll — no spinners
const useLiveRefresh = (refresh) => {
  const ref = useRef(refresh);
  useLayoutEffect(() => { ref.current = refresh; });
  useEffect(() => {
    const socket = getSocket();
    const run = () => ref.current();
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    socket.on('shade_cards_updated', run);
    socket.on('connect', run);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') run(); }, POLL_MS);
    return () => {
      socket.off('shade_cards_updated', run);
      socket.off('connect', run);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);
};

const Badge = ({ map, value }) => (
  <span className={`srf-badge ${map[value]?.badge || 'bg-slate-100 text-slate-600'}`}>{map[value]?.label || value}</span>
);

// Shade card orders for one kind of staff:
//  - roller:   packs and dispatches — moves orders along
//  - accounts: sees everything, moves orders along and marks them paid, exports
//  - admin:    all of that, plus cancel and delete
const ShadeCardOrderBoard = ({ role }) => {
  const isAdmin = role === 'admin';
  const canPay = role === 'admin' || role === 'accounts';
  const canExport = role === 'admin' || role === 'accounts';
  const showFilters = role === 'admin' || role === 'accounts';

  const [tab, setTab] = useState('open');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [salesman, setSalesman] = useState('');
  const [recipientType, setRecipientType] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [orders, setOrders] = useState([]);
  const [counts, setCounts] = useState(null);
  const [pagination, setPagination] = useState({ total: 0, pages: 0 });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [exporting, setExporting] = useState(false);

  const [salesmen, setSalesmen] = useState([]);
  const [types, setTypes] = useState([]);
  const [detail, setDetail] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [alert, setAlert] = useState(null);
  const [creating, setCreating] = useState(false);
  const [sharing, setSharing] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => { setPage(1); }, [tab, debounced, salesman, recipientType, paymentStatus, from, to, pageSize]);

  const filterParams = useCallback(() => {
    const params = {};
    if (debounced) params.search = debounced;
    if (salesman) params.salesman = salesman;
    if (recipientType) params.recipientType = recipientType;
    if (paymentStatus) params.paymentStatus = paymentStatus;
    if (from) params.from = from;
    if (to) params.to = to;
    return params;
  }, [debounced, salesman, recipientType, paymentStatus, from, to]);

  const load = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const res = await api.get('/shade-cards/orders', {
        params: { ...filterParams(), status: tab, page, limit: pageSize }
      });
      if (res.data.success) {
        setOrders(res.data.data);
        setCounts(res.data.statusCounts);
        setPagination(res.data.pagination);
        // Keep an open detail panel in step with the list
        setDetail((d) => (d ? res.data.data.find((o) => o._id === d._id) || d : d));
      }
    } catch (error) {
      console.error('Error fetching shade card orders:', error);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filterParams, tab, page, pageSize]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(() => load({ silent: true }));

  // Filter options: salesmen and customer types
  useEffect(() => {
    if (!showFilters) return;
    api.get('/shade-cards/orders/summary', { params: { status: undefined } })
      .then((res) => setSalesmen(res.data?.data?.bySalesman || []))
      .catch(() => {});
    api.get('/shade-cards/recipient-types')
      .then((res) => setTypes(res.data?.data || []))
      .catch(() => {});
  }, [showFilters]);

  const fail = (error, title = 'Could not update') =>
    setAlert({ title, message: error.response?.data?.message || 'Something went wrong', type: 'error' });

  const setStatus = async (order, status) => {
    setBusyId(order._id);
    try {
      await api.put(`/shade-cards/orders/${order._id}/status`, { status });
      await load({ silent: true });
    } catch (error) {
      fail(error);
    } finally {
      setBusyId(null);
    }
  };

  const togglePayment = async (order) => {
    setBusyId(order._id);
    try {
      await api.put(`/shade-cards/orders/${order._id}/payment`, {
        paymentStatus: order.paymentStatus === 'paid' ? 'not_paid' : 'paid'
      });
      await load({ silent: true });
    } catch (error) {
      fail(error);
    } finally {
      setBusyId(null);
    }
  };

  const runConfirm = async () => {
    const { kind, order } = confirm;
    setConfirm(null);
    setBusyId(order._id);
    try {
      if (kind === 'cancel') await api.put(`/shade-cards/orders/${order._id}/cancel`);
      else await api.delete(`/shade-cards/orders/${order._id}`);
      if (kind === 'delete') setDetail(null);
      await load({ silent: true });
    } catch (error) {
      fail(error, kind === 'cancel' ? 'Could not cancel' : 'Could not delete');
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const n = await exportShadeCardOrders({ ...filterParams(), status: tab });
      if (n === 0) setAlert({ title: 'Nothing to export', message: 'No orders match these filters.', type: 'info' });
    } catch (error) {
      fail(error, 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setSalesman('');
    setRecipientType('');
    setPaymentStatus('');
    setFrom('');
    setTo('');
  };
  const filtered = Boolean(search || salesman || recipientType || paymentStatus || from || to);

  const actions = (order, { large = false } = {}) => {
    const { next, back } = movesFor(role, order.status);
    const busy = busyId === order._id;
    const size = large ? 'px-3.5 py-2 text-sm' : 'px-3 py-1.5 text-xs';
    return (
      <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        {next && (
          <button
            disabled={busy}
            onClick={() => setStatus(order, next)}
            className={`inline-flex items-center gap-1 rounded-lg bg-slate-900 font-semibold text-white transition hover:bg-slate-700 disabled:opacity-50 ${size}`}
          >
            {SHADE_CARD_STATUS[next].action}
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
        {large && back && (
          <button
            disabled={busy}
            onClick={() => setStatus(order, back)}
            className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 ${size}`}
            title="Move back one step"
          >
            <Undo2 className="h-3.5 w-3.5" />
            Back to {SHADE_CARD_STATUS[back].label.toLowerCase()}
          </button>
        )}
        <button
          onClick={() => setSharing(order)}
          className={`inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 font-medium text-indigo-700 hover:bg-indigo-100 ${size}`}
          title="Share as an image"
        >
          <Share2 className="h-3.5 w-3.5" />
          Share
        </button>
        {canPay && order.status !== 'cancelled' && (
          <button
            disabled={busy}
            onClick={() => togglePayment(order)}
            className={`inline-flex items-center gap-1 rounded-lg border font-medium disabled:opacity-50 ${size} ${
              order.paymentStatus === 'paid'
                ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            <IndianRupee className="h-3.5 w-3.5" />
            {order.paymentStatus === 'paid' ? 'Mark not paid' : 'Mark paid'}
          </button>
        )}
        {isAdmin && large && ['pending', 'to_pack', 'packed', 'dispatched'].includes(order.status) && (
          <button
            disabled={busy}
            onClick={() => setConfirm({ kind: 'cancel', order })}
            className={`inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 font-medium text-amber-700 hover:bg-amber-100 disabled:opacity-50 ${size}`}
          >
            <Ban className="h-3.5 w-3.5" />
            Cancel order
          </button>
        )}
        {isAdmin && large && (
          <button
            disabled={busy}
            onClick={() => setConfirm({ kind: 'delete', order })}
            className={`inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 ${size}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Status tabs */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none">
        {TABS.map((t) => {
          const n = tabCount(t.key, counts);
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`srf-chip ${tab === t.key ? 'srf-chip-active' : ''}`}
            >
              {t.label}
              {n != null && (
                <span className={`rounded-full px-1.5 text-[10px] font-bold ${tab === t.key ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>{n}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Search and filters */}
      <div className="srf-card p-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
          <div className="relative w-full lg:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search name, mobile, town, SC no…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full !pl-9"
            />
          </div>
          {showFilters && (
            <>
              <select value={salesman} onChange={(e) => setSalesman(e.target.value)} className="w-full lg:w-44">
                <option value="">All salesmen</option>
                {salesmen.map((s) => (
                  <option key={s.salesman || 'office'} value={s.salesman || 'office'}>{s.name || 'Office'}</option>
                ))}
              </select>
              <select value={recipientType} onChange={(e) => setRecipientType(e.target.value)} className="w-full lg:w-44">
                <option value="">All customer types</option>
                {types.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} className="w-full lg:w-36">
                <option value="">Paid & not paid</option>
                <option value="paid">Paid</option>
                <option value="not_paid">Not paid</option>
              </select>
              <div className="flex items-center gap-1.5">
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full lg:w-auto" aria-label="From date" />
                <span className="text-xs text-slate-400">to</span>
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full lg:w-auto" aria-label="To date" />
              </div>
            </>
          )}
          <div className="flex items-center gap-2 lg:ml-auto">
            {filtered && (
              <button onClick={clearFilters} className="srf-btn srf-btn-secondary">
                <X className="h-4 w-4" />
                Clear
              </button>
            )}
            {isAdmin && (
              <button onClick={() => setCreating(true)} className="srf-btn srf-btn-primary">
                <Plus className="h-4 w-4" />
                New order
              </button>
            )}
            {canExport && (
              <button onClick={handleExport} disabled={exporting} className="srf-btn srf-btn-secondary">
                <Download className="h-4 w-4" />
                {exporting ? 'Exporting…' : 'Export Excel'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Orders */}
      <div className="srf-card overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center p-12">
            <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Layers className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-700">No shade card orders here</p>
            <p className="mt-1 text-xs text-slate-400">Orders salesmen place from the app show up here.</p>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {orders.map((o) => (
                <li
                  key={o._id}
                  onClick={() => setDetail(o)}
                  className="cursor-pointer px-3.5 py-3 transition-colors hover:bg-slate-50 sm:px-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-slate-400">{o.orderNumber}</span>
                        <Badge map={SHADE_CARD_STATUS} value={o.status} />
                        {canPay && o.status !== 'cancelled' && <Badge map={PAYMENT_STATUS} value={o.paymentStatus} />}
                        <span className="srf-badge bg-violet-50 text-violet-700 ring-1 ring-violet-200 !normal-case">{o.recipientType}</span>
                      </div>
                      <p className="mt-1 truncate text-sm font-semibold text-slate-900">{o.recipientName}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{o.town}</span>
                        <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{o.mobile}</span>
                        <span className="inline-flex items-center gap-1"><User className="h-3 w-3" />{o.salesmanName}</span>
                        <span className="inline-flex items-center gap-1"><Truck className="h-3 w-3" />{o.cargoName || 'No cargo'}</span>
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">{formatDateTime(o.createdAt)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      {o.items.map((i) => (
                        <span key={i.name} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {i.name} × {i.quantity}
                        </span>
                      ))}
                    </div>
                    {actions(o)}
                  </div>
                </li>
              ))}
            </ul>
            <Pagination
              currentPage={page}
              totalPages={pagination.pages}
              totalItems={pagination.total}
              itemsPerPage={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </>
        )}
      </div>

      {/* Detail */}
      {detail && (
        <div className="srf-modal-backdrop" onClick={() => setDetail(null)}>
          <div className="srf-modal-panel max-w-lg" onClick={(e) => e.stopPropagation()}>
            <div className="srf-modal-header">
              <div className="min-w-0">
                <h3 className="srf-modal-title">Shade card order {detail.orderNumber}</h3>
                <p className="text-xs text-slate-400">{formatDateTime(detail.createdAt)}</p>
              </div>
              <button onClick={() => setDetail(null)} className="srf-icon-btn"><X className="h-5 w-5" /></button>
            </div>
            <div className="srf-modal-body space-y-4">
              <div className="flex flex-wrap gap-1.5">
                <Badge map={SHADE_CARD_STATUS} value={detail.status} />
                {canPay && <Badge map={PAYMENT_STATUS} value={detail.paymentStatus} />}
              </div>
              <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
                {[
                  ['Customer type', detail.recipientType],
                  ['Name', detail.recipientName],
                  ['Mobile', detail.mobile],
                  ['Town / locality', detail.town],
                  ['Salesman', detail.salesmanName],
                  ['Cargo', detail.cargoName || 'No cargo assigned'],
                  ['Product number', detail.productNumber || '—']
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="srf-mcard-label">{label}</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">{value}</dd>
                  </div>
                ))}
                <div className="sm:col-span-2">
                  <dt className="srf-mcard-label">Full address for dispatch</dt>
                  <dd className="mt-0.5 whitespace-pre-line font-medium text-slate-800">{detail.address}</dd>
                </div>
                {detail.notes && (
                  <div className="sm:col-span-2">
                    <dt className="srf-mcard-label">Notes</dt>
                    <dd className="mt-0.5 whitespace-pre-line text-slate-700">{detail.notes}</dd>
                  </div>
                )}
              </dl>

              <div>
                <p className="srf-mcard-label">Shade cards</p>
                <table className="mt-1.5 w-full text-sm">
                  <tbody className="divide-y divide-slate-100">
                    {detail.items.map((i) => (
                      <tr key={i.name}>
                        <td className="py-1.5 text-slate-700">{i.name}</td>
                        <td className="py-1.5 text-right font-semibold text-slate-900">{i.quantity}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="py-1.5 font-semibold text-slate-900">Total</td>
                      <td className="py-1.5 text-right font-bold text-slate-900">{detail.totalQuantity}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {detail.statusHistory?.length > 0 && (
                <div>
                  <p className="srf-mcard-label">History</p>
                  <ol className="mt-1.5 space-y-1 text-xs text-slate-600">
                    {detail.statusHistory.map((h, idx) => (
                      <li key={idx} className="flex justify-between gap-3">
                        <span>
                          <span className="font-semibold text-slate-800">{SHADE_CARD_STATUS[h.status]?.label || h.status}</span>
                          {h.byName ? ` · ${h.byName}` : ''}{h.byRole ? ` (${h.byRole})` : ''}
                        </span>
                        <span className="shrink-0 text-slate-400">{formatDateTime(h.at)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
            <div className="srf-modal-footer !justify-start">
              {actions(detail, { large: true })}
            </div>
          </div>
        </div>
      )}

      {sharing && (
        <ShadeCardShareModal
          order={sharing}
          onClose={() => setSharing(null)}
          showAlert={(title, message, type) => setAlert({ title, message, type })}
        />
      )}

      {creating && (
        <ShadeCardOrderForm
          onClose={() => setCreating(false)}
          onPlaced={(order) => {
            setCreating(false);
            setTab('open');
            load({ silent: true });
            setAlert({ title: 'Order placed', message: `${order.orderNumber} for ${order.recipientName} has been placed.`, type: 'success' });
          }}
        />
      )}

      <ConfirmModal
        isOpen={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={runConfirm}
        title={confirm?.kind === 'cancel' ? 'Cancel this order?' : 'Delete this order?'}
        message={
          confirm?.kind === 'cancel'
            ? `${confirm?.order.orderNumber} will be cancelled.${confirm?.order.salesman ? ` Its ${confirm?.order.totalQuantity} shade card(s) go back to ${confirm?.order.salesmanName}'s allocation.` : ''}`
            : `${confirm?.order.orderNumber} will be removed for good.${confirm?.order.salesman && confirm?.order.status !== 'cancelled' ? ` Its ${confirm?.order.totalQuantity} shade card(s) go back to ${confirm?.order.salesmanName}'s allocation.` : ''}`
        }
        type={confirm?.kind === 'cancel' ? 'warning' : 'danger'}
        confirmLabel={confirm?.kind === 'cancel' ? 'Cancel order' : 'Delete'}
        cancelLabel="Keep"
      />

      <AlertModal
        isOpen={Boolean(alert)}
        onClose={() => setAlert(null)}
        title={alert?.title}
        message={alert?.message}
        type={alert?.type}
      />
    </div>
  );
};

export default ShadeCardOrderBoard;
