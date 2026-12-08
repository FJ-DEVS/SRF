import React, { useCallback, useEffect, useState } from 'react';
import api from '../utils/api';
import { getSocket } from '../utils/socket';
import { SHADE_CARD_STATUS } from '../utils/shadeCards';

const Tile = ({ label, value, sub }) => (
  <div className="srf-card p-3.5">
    <p className="srf-mcard-label">{label}</p>
    <p className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900">{value}</p>
    {sub && <p className="mt-0.5 text-xs text-slate-400">{sub}</p>}
  </div>
);

const Table = ({ title, head, rows, empty }) => (
  <div className="srf-card overflow-hidden">
    <p className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-800">{title}</p>
    {rows.length === 0 ? (
      <p className="px-4 py-6 text-center text-xs text-slate-400">{empty}</p>
    ) : (
      <table className="srf-table">
        <thead>
          <tr>
            {head.map((h, i) => <th key={h} className={i ? 'text-right' : ''}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>
              {r.map((cell, i) => (
                <td key={i} className={i ? 'text-right font-semibold text-slate-900' : 'text-slate-700'}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </div>
);

// Consolidated shade card figures: cards handed out per shade card, per
// salesman and per customer type, and orders per dispatch step. Cancelled
// orders are left out of the totals.
const ShadeCardSummary = () => {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    try {
      const params = {};
      if (from) params.from = from;
      if (to) params.to = to;
      const res = await api.get('/shade-cards/orders/summary', { params });
      if (res.data.success) setData(res.data.data);
    } catch (error) {
      console.error('Error fetching shade card summary:', error);
    }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const socket = getSocket();
    socket.on('shade_cards_updated', load);
    return () => socket.off('shade_cards_updated', load);
  }, [load]);

  if (!data) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
      </div>
    );
  }

  const s = data.byStatus;
  return (
    <div className="space-y-3">
      <div className="srf-card flex flex-wrap items-center gap-2 p-3">
        <span className="text-xs font-medium text-slate-500">Period</span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <span className="text-xs text-slate-400">to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        {(from || to) && (
          <button onClick={() => { setFrom(''); setTo(''); }} className="srf-btn srf-btn-secondary">All time</button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Orders" value={data.totals.orders} sub={`${s.cancelled.orders} cancelled (not counted)`} />
        <Tile label="Shade cards handed out" value={data.totals.quantity} />
        <Tile
          label="Waiting to dispatch"
          value={s.pending.orders + s.to_pack.orders + s.packed.orders}
          sub={`${s.pending.orders} pending · ${s.to_pack.orders} to pack · ${s.packed.orders} packed`}
        />
        <Tile label="Paid" value={`${data.totals.paid} / ${data.totals.orders}`} sub="orders marked paid" />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {['pending', 'to_pack', 'packed', 'dispatched', 'delivered', 'cancelled'].map((k) => (
          <span key={k} className={`srf-badge !normal-case ${SHADE_CARD_STATUS[k].badge}`}>
            {SHADE_CARD_STATUS[k].label}: {s[k].orders} orders · {s[k].quantity} cards
          </span>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Table
          title="By shade card"
          head={['Shade card', 'Orders', 'Cards']}
          rows={data.byCard.map((c) => [c.name, c.orders, c.quantity])}
          empty="No shade cards handed out yet"
        />
        <Table
          title="By salesman"
          head={['Salesman', 'Orders', 'Cards']}
          rows={data.bySalesman.map((r) => [r.name, r.orders, r.quantity])}
          empty="No orders yet"
        />
        <Table
          title="By customer type"
          head={['Type', 'Orders', 'Cards']}
          rows={data.byType.map((t) => [t.type, t.orders, t.quantity])}
          empty="No orders yet"
        />
      </div>
    </div>
  );
};

export default ShadeCardSummary;
