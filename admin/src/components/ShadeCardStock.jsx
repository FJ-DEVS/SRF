import React, { useCallback, useEffect, useState } from 'react';
import api from '../utils/api';
import { getSocket } from '../utils/socket';
import ConfirmModal from './ConfirmModal';
import AlertModal from './AlertModal';
import Pagination from './Pagination';
import { PackagePlus, Trash2, X, Boxes } from 'lucide-react';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

// Shade card stock: what has come in (entered like a purchase order), what is
// on orders, what is in hand, and how much of that is free to allocate to
// salesmen.
const ShadeCardStock = () => {
  const [stock, setStock] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [pagination, setPagination] = useState({ total: 0, pages: 0 });
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ date: today(), supplier: '', notes: '' });
  const [qty, setQty] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [alert, setAlert] = useState(null);

  const load = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([
        api.get('/shade-cards/stock'),
        api.get('/shade-cards/receipts', { params: { page, limit: pageSize } })
      ]);
      setStock(s.data.data || []);
      setReceipts(r.data.data || []);
      setPagination(r.data.pagination || { total: 0, pages: 0 });
    } catch (err) {
      console.error('Error fetching shade card stock:', err);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const socket = getSocket();
    socket.on('shade_cards_updated', load);
    return () => socket.off('shade_cards_updated', load);
  }, [load]);

  const open = () => {
    setForm({ date: today(), supplier: '', notes: '' });
    setQty({});
    setError('');
    setAdding(true);
  };

  const total = Object.values(qty).reduce((s, v) => s + (parseInt(v, 10) || 0), 0);

  const save = async (e) => {
    e.preventDefault();
    if (!total) return setError('Enter how many of at least one shade card came in');
    setSaving(true);
    setError('');
    try {
      await api.post('/shade-cards/receipts', {
        ...form,
        items: Object.entries(qty)
          .map(([shadeCard, v]) => ({ shadeCard, quantity: parseInt(v, 10) || 0 }))
          .filter((i) => i.quantity > 0)
      });
      setAdding(false);
      setPage(1);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const r = deleting;
    setDeleting(null);
    try {
      await api.delete(`/shade-cards/receipts/${r._id}`);
      load();
    } catch (err) {
      setAlert({ title: 'Could not delete', message: err.response?.data?.message || 'Something went wrong' });
    }
  };

  const activeCards = stock.filter((s) => s.isActive);
  const num = (n) => <span className={n < 0 ? 'text-rose-600' : ''}>{n}</span>;

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">Add shade cards as they come in. Allocations to salesmen come out of the free stock.</p>
        <button onClick={open} className="srf-btn srf-btn-primary">
          <PackagePlus className="h-4 w-4" />
          Add incoming
        </button>
      </div>

      <div className="srf-card overflow-hidden">
        {stock.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Boxes className="h-5 w-5" /></span>
            <p className="mt-3 text-sm font-semibold text-slate-700">No shade cards yet</p>
            <p className="mt-1 text-xs text-slate-400">Add the shade cards on the Shade cards tab first.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="srf-table">
              <thead>
                <tr>
                  <th>Shade card</th>
                  <th className="text-right">Came in</th>
                  <th className="text-right">On orders</th>
                  <th className="text-right">In stock</th>
                  <th className="text-right">With salesmen</th>
                  <th className="text-right">Free to allocate</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((s) => (
                  <tr key={s.shadeCard}>
                    <td className={`font-semibold ${s.isActive ? 'text-slate-900' : 'text-slate-400'}`}>
                      {s.name}{!s.isActive && <span className="ml-1 text-[11px] font-normal">(hidden)</span>}
                    </td>
                    <td className="text-right">{s.received}</td>
                    <td className="text-right">{s.onOrders}</td>
                    <td className="text-right font-semibold text-slate-900">{num(s.inHand)}</td>
                    <td className="text-right">{s.allocated}</td>
                    <td className="text-right">
                      <span className={`srf-badge ${s.free > 0 ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500'}`}>{s.free}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-xs text-slate-400">
        In stock = came in − on orders (cancelled orders give theirs back). With salesmen = allocated to them and not yet ordered. Free = in stock − with salesmen.
      </p>

      <div className="srf-card overflow-hidden">
        <p className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-800">Incoming shade cards</p>
        {receipts.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-slate-400">Nothing entered yet. Use "Add incoming" when a load arrives.</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {receipts.map((r) => (
                <li key={r._id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900">
                      <span className="font-mono text-xs text-slate-400">{r.receiptNumber}</span>
                      <span className="ml-2">{fmtDate(r.date)}</span>
                      {r.supplier && <span className="ml-2 font-normal text-slate-500">· {r.supplier}</span>}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {r.items.map((i) => (
                        <span key={i.name} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{i.name} × {i.quantity}</span>
                      ))}
                    </div>
                    {r.notes && <p className="mt-1 text-xs text-slate-500">{r.notes}</p>}
                  </div>
                  <span className="text-sm font-bold text-slate-900">{r.totalQuantity}</span>
                  <button onClick={() => setDeleting(r)} className="srf-row-action text-rose-500 hover:bg-rose-50" title="Delete">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
            <Pagination
              currentPage={page}
              totalPages={pagination.pages}
              totalItems={pagination.total}
              itemsPerPage={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            />
          </>
        )}
      </div>

      {adding && (
        <div className="srf-modal-backdrop" onClick={() => setAdding(false)}>
          <div className="srf-modal-panel max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="srf-modal-header">
              <h3 className="srf-modal-title">Shade cards came in</h3>
              <button onClick={() => setAdding(false)} className="srf-icon-btn"><X className="h-5 w-5" /></button>
            </div>
            <form id="receipt-form" onSubmit={save} className="srf-modal-body max-h-[70vh] space-y-3 overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block">Date</label>
                  <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-full" required />
                </div>
                <div>
                  <label className="mb-1.5 block">Supplier (optional)</label>
                  <input type="text" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} className="w-full" />
                </div>
              </div>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {activeCards.map((c) => (
                  <li key={c.shadeCard} className="flex items-center gap-3 px-3 py-2">
                    <span className="flex-1">
                      <span className="block text-sm font-semibold text-slate-800">{c.name}</span>
                      <span className="block text-xs text-slate-400">{c.inHand} in stock now</span>
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="0"
                      value={qty[c.shadeCard] ?? ''}
                      onChange={(e) => setQty({ ...qty, [c.shadeCard]: e.target.value })}
                      className="w-24 text-right"
                      aria-label={`${c.name} came in`}
                    />
                  </li>
                ))}
              </ul>
              <div>
                <label className="mb-1.5 block">Notes (optional)</label>
                <input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full" placeholder="Bill no., vehicle, …" />
              </div>
              {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}
            </form>
            <div className="srf-modal-footer">
              <button type="button" onClick={() => setAdding(false)} className="srf-btn srf-btn-secondary">Cancel</button>
              <button type="submit" form="receipt-form" disabled={saving} className="srf-btn srf-btn-primary">
                {saving ? 'Saving…' : total ? `Add ${total} to stock` : 'Add to stock'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        title="Delete this entry?"
        message={`${deleting?.receiptNumber} (${deleting?.totalQuantity} shade cards) will be taken out of the stock.`}
        type="danger"
        confirmLabel="Delete"
      />
      <AlertModal isOpen={Boolean(alert)} onClose={() => setAlert(null)} title={alert?.title} message={alert?.message} type="error" />
    </div>
  );
};

export default ShadeCardStock;
