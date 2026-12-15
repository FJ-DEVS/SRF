import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import api from '../../utils/api';
import { getSocket } from '../../utils/socket';
import AlertModal from '../../components/AlertModal';
import { Check, Layers, MapPin, Minus, Plus, Truck, Undo2 } from 'lucide-react';

const POLL_MS = 20000;

// Re-read on every shade_cards_updated event, on reconnect, when the tab comes
// back into view and on a slow poll — no spinners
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

const TABS = [
  { key: 'to_pack', label: 'To pack' },
  { key: 'packed', label: 'Packed' }
];

// Shade card orders the accounts manager has sent to be packed. Kept to what
// is needed to pack one — who it is for, the town, the cargo and the cards —
// and a single button.
const RollerShadeCards = () => {
  const [tab, setTab] = useState('to_pack');
  const [orders, setOrders] = useState([]);
  const [counts, setCounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [alert, setAlert] = useState(null);
  // "How many boxes?" — asked on the way to packed
  const [packing, setPacking] = useState(null);
  const [boxes, setBoxes] = useState(1);

  const load = useCallback(async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const res = await api.get('/shade-cards/orders', { params: { status: tab, limit: 200 } });
      if (res.data.success) {
        // Oldest first — the order that has waited longest is packed first
        setOrders(tab === 'to_pack' ? [...res.data.data].reverse() : res.data.data);
        setCounts(res.data.statusCounts);
      }
    } catch (error) {
      console.error('Error fetching shade card orders:', error);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [tab]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(() => load({ silent: true }));

  const askBoxes = (order) => {
    setBoxes(order.boxes || 1);
    setPacking(order);
  };

  const setStatus = async (order, status, extra = {}) => {
    setBusyId(order._id);
    try {
      await api.put(`/shade-cards/orders/${order._id}/status`, { status, ...extra });
      await load({ silent: true });
    } catch (error) {
      setAlert({ title: 'Could not update', message: error.response?.data?.message || 'Something went wrong' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition-colors ${
              tab === t.key ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'
            }`}
          >
            {t.label}
            {counts && (
              <span className={`rounded-full px-2 text-xs ${tab === t.key ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>
                {counts[t.key]}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12">
          <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
        </div>
      ) : orders.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl bg-white px-6 py-14 text-center ring-1 ring-slate-200">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Layers className="h-5 w-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-700">
            {tab === 'to_pack' ? 'Nothing to pack' : 'Nothing packed yet'}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {orders.map((o) => (
            <li key={o._id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              {/* The SC number, large — it is written on the parcel */}
              <span className="inline-block rounded-lg bg-slate-900 px-3 py-1 font-mono text-xl font-bold tracking-wide text-white">
                {o.orderNumber}
              </span>
              <p className="mt-2 text-lg font-bold leading-snug text-slate-900">{o.recipientName}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4 text-slate-400" />{o.town}</span>
                <span className="inline-flex items-center gap-1"><Truck className="h-4 w-4 text-slate-400" />{o.cargoName || 'No cargo'}</span>
              </div>

              <ul className="mt-3 divide-y divide-slate-100 rounded-xl bg-slate-50">
                {o.items.map((i) => (
                  <li key={i.name} className="flex items-center justify-between px-3 py-2">
                    <span className="text-[15px] font-medium text-slate-800">{i.name}</span>
                    <span className="text-lg font-bold text-slate-900">× {i.quantity}</span>
                  </li>
                ))}
              </ul>

              {tab === 'to_pack' ? (
                <button
                  disabled={busyId === o._id}
                  onClick={() => askBoxes(o)}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-base font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Check className="h-5 w-5" />
                  Mark packed
                </button>
              ) : (
                <div className="mt-3 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700">
                    <Check className="h-4 w-4" /> Packed
                    {o.boxes ? ` · ${o.boxes} box${o.boxes === 1 ? '' : 'es'}` : ''}
                  </span>
                  <button
                    disabled={busyId === o._id}
                    onClick={() => setStatus(o, 'to_pack')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <Undo2 className="h-3.5 w-3.5" /> Not packed yet
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* How many boxes it went into — printed on the dispatch letter */}
      {packing && (
        <div className="srf-modal-backdrop" onClick={() => setPacking(null)}>
          <div className="srf-modal-panel max-w-sm" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 pt-5 text-center">
              <span className="inline-block rounded-lg bg-slate-900 px-3 py-1 font-mono text-lg font-bold text-white">{packing.orderNumber}</span>
              <p className="mt-2 text-base font-bold text-slate-900">{packing.recipientName}</p>
              <p className="mt-4 text-sm font-semibold text-slate-600">How many boxes?</p>
              <div className="mt-3 flex items-center justify-center gap-4">
                <button
                  onClick={() => setBoxes((b) => Math.max(1, b - 1))}
                  className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-700 active:bg-slate-200"
                  aria-label="One box fewer"
                >
                  <Minus className="h-6 w-6" />
                </button>
                <span className="w-16 text-center text-5xl font-bold text-slate-900">{boxes}</span>
                <button
                  onClick={() => setBoxes((b) => Math.min(99, b + 1))}
                  className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-700 active:bg-slate-200"
                  aria-label="One box more"
                >
                  <Plus className="h-6 w-6" />
                </button>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2 border-t border-slate-100 p-4">
              <button onClick={() => setPacking(null)} className="rounded-xl bg-slate-100 py-3 text-base font-semibold text-slate-700">
                Cancel
              </button>
              <button
                onClick={() => {
                  const order = packing;
                  setPacking(null);
                  setStatus(order, 'packed', { boxes });
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-base font-bold text-white"
              >
                <Check className="h-5 w-5" />
                Packed
              </button>
            </div>
          </div>
        </div>
      )}

      <AlertModal
        isOpen={Boolean(alert)}
        onClose={() => setAlert(null)}
        title={alert?.title}
        message={alert?.message}
        type="error"
      />
    </div>
  );
};

export default RollerShadeCards;
