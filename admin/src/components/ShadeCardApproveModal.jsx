import React, { useEffect, useState } from 'react';
import api from '../utils/api';
import { X, Check } from 'lucide-react';

// Approve a shop's request from the app: choose whose cards it uses — the
// shop's own salesman by default — and see whether they have enough of each
// card. An office order uses the free stock instead.
const ShadeCardApproveModal = ({ order, onClose, onApproved }) => {
  const [salesmen, setSalesmen] = useState([]);
  const [stock, setStock] = useState([]);
  const [choice, setChoice] = useState(order.salesman ? String(order.salesman) : 'office');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get('/shade-cards/allocations'), api.get('/shade-cards/stock')])
      .then(([a, s]) => {
        setSalesmen(a.data.data || []);
        setStock(s.data.data || []);
      })
      .catch((e) => setError(e.response?.data?.message || 'Could not load allocations'))
      .finally(() => setLoading(false));
  }, []);

  // What is left of each card on the order, for the chosen salesman or the office
  const chosen = salesmen.find((s) => String(s._id) === choice);
  const leftFor = (cardId) => {
    if (chosen) return chosen.cards.find((c) => String(c.shadeCard) === String(cardId))?.remaining || 0;
    return Math.max(stock.find((s) => String(s.shadeCard) === String(cardId))?.free || 0, 0);
  };
  const short = order.items.filter((i) => i.quantity > leftFor(i.shadeCard));

  const approve = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await api.post(`/shade-cards/orders/${order._id}/approve`, { salesman: choice });
      onApproved(res.data.data);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not approve');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="srf-modal-backdrop" onClick={onClose}>
      <div className="srf-modal-panel max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="srf-modal-header">
          <div className="min-w-0">
            <h3 className="srf-modal-title">Approve {order.orderNumber}</h3>
            <p className="text-xs text-slate-400">{order.recipientName} · {order.town}</p>
          </div>
          <button onClick={onClose} className="srf-icon-btn"><X className="h-5 w-5" /></button>
        </div>
        <div className="srf-modal-body space-y-4">
          {loading ? (
            <div className="flex justify-center p-6">
              <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-slate-600" />
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1.5 block">Use the shade cards of</label>
                <select value={choice} onChange={(e) => setChoice(e.target.value)} className="w-full">
                  {salesmen.map((s) => (
                    <option key={s._id} value={String(s._id)}>
                      {s.name}{String(s._id) === String(order.salesman) ? ' (this shop\'s salesman)' : ''}
                    </option>
                  ))}
                  <option value="office">Office — from the free stock</option>
                </select>
              </div>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {order.items.map((i) => {
                  const left = leftFor(i.shadeCard);
                  const ok = left >= i.quantity;
                  return (
                    <li key={i.name} className="flex items-center justify-between px-3 py-2 text-sm">
                      <span className="font-medium text-slate-800">{i.name} × {i.quantity}</span>
                      <span className={`text-xs font-semibold ${ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {left} left{ok ? '' : ' — not enough'}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {short.length > 0 && (
                <p className="text-xs text-slate-500">
                  {chosen
                    ? `Raise ${chosen.name}'s allocation on the Salesman allocation tab, or pick someone else.`
                    : 'Add incoming stock on the Stock tab first.'}
                </p>
              )}
            </>
          )}
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}
        </div>
        <div className="srf-modal-footer">
          <button type="button" onClick={onClose} className="srf-btn srf-btn-secondary">Cancel</button>
          <button onClick={approve} disabled={saving || loading || short.length > 0} className="srf-btn srf-btn-success">
            <Check className="h-4 w-4" />
            {saving ? 'Approving…' : 'Approve'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShadeCardApproveModal;
