import React, { useEffect, useMemo, useRef, useState } from 'react';
import api, { fetchAll } from '../utils/api';
import { X, Minus, Plus, Search, Check } from 'lucide-react';

// A shop is one of our customers, picked from the list
const SHOP = 'Shop';
const OTHER = 'Other';
const OFFICE = 'office';

// Search-as-you-type picker over the customer list
const CustomerPicker = ({ customers, value, onChange, invalid }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef(null);

  useEffect(() => {
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const q = query.trim().toLowerCase();
  const shown = (q
    ? customers.filter((c) => c.name.toLowerCase().includes(q) || String(c.phone || '').includes(q))
    : customers
  ).slice(0, 60);

  return (
    <div className="relative" ref={box}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={open ? query : value?.name || ''}
          placeholder="Search shop by name or phone…"
          onFocus={() => { setOpen(true); setQuery(''); }}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          className={`w-full !pl-9 ${invalid ? '!border-rose-400' : ''}`}
        />
      </div>
      {open && (
        <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {shown.length === 0 ? (
            <li className="px-3 py-2 text-xs text-slate-400">No shops found</li>
          ) : (
            shown.map((c) => (
              <li key={c._id}>
                <button
                  type="button"
                  onClick={() => { onChange(c); setOpen(false); }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-800">{c.name}</span>
                    {c.phone && <span className="block text-xs text-slate-400">{c.phone}</span>}
                  </span>
                  {value?._id === c._id && <Check className="h-4 w-4 shrink-0 text-indigo-600" />}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
};

// The admin places a shade card order — for a salesman, using up their
// allocation, or for the office, using none. Given an `order`, it edits that
// order's details instead: who it is for, where it goes, cargo, notes and
// boxes. The cards on it stay as they are (cancel and re-place to change
// them), so allocations and stock stay right.
const ShadeCardOrderForm = ({ order = null, onClose, onPlaced }) => {
  const isEdit = Boolean(order);
  const [loading, setLoading] = useState(true);
  const [salesmen, setSalesmen] = useState([]);
  const [cards, setCards] = useState([]);
  const [types, setTypes] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [cargos, setCargos] = useState([]);

  const [salesman, setSalesman] = useState(OFFICE);
  const [type, setType] = useState(isEdit ? order.recipientType : '');
  const [otherType, setOtherType] = useState('');
  const [customer, setCustomer] = useState(
    isEdit && order.customer ? { _id: String(order.customer), name: order.recipientName } : null
  );
  const [form, setForm] = useState({
    recipientName: order?.recipientName || '',
    town: order?.town || '',
    mobile: order?.mobile || '',
    address: order?.address || '',
    pincode: order?.pincode || '',
    productNumber: order?.productNumber || '',
    cargo: order?.cargo ? String(order.cargo) : '',
    notes: order?.notes || '',
    boxes: order?.boxes ? String(order.boxes) : ''
  });
  const [qty, setQty] = useState({});
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      api.get('/shade-cards/allocations'),
      api.get('/shade-cards/cards', { params: { active: 'true' } }),
      api.get('/shade-cards/recipient-types'),
      fetchAll('/customers', {}, 1000),
      fetchAll('/cargo/options', {}, 1000)
    ])
      .then(([a, c, t, cust, cg]) => {
        setSalesmen(a.data.data || []);
        setCards(c.data.data || []);
        setTypes(t.data.data || []);
        // An order's own type that is not among the chips is shown as Other
        if (isEdit && !(t.data.data || []).includes(order.recipientType)) {
          setType(OTHER);
          setOtherType(order.recipientType);
        }
        setCustomers([...cust].sort((x, y) => x.name.localeCompare(y.name)));
        setCargos(cg);
      })
      .catch((e) => setError(e.response?.data?.message || 'Could not load the form'))
      .finally(() => setLoading(false));
  }, []);

  const total = Object.values(qty).reduce((s, n) => s + n, 0);
  const chosen = salesmen.find((s) => s._id === salesman);
  // Cards left for the chosen salesman, card by card, after what this form
  // already adds; an office order has no limit
  const leftFor = (cardId) => {
    if (!chosen) return Infinity;
    const a = chosen.cards.find((c) => String(c.shadeCard) === String(cardId));
    return (a?.remaining || 0) - (qty[cardId] || 0);
  };
  const typeOptions = useMemo(() => [...types.filter((t) => t !== OTHER), OTHER], [types]);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const pickCustomer = (c) => {
    setCustomer(c);
    if (c.phone && !/^0*$/.test(c.phone)) setForm((f) => ({ ...f, mobile: c.phone }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setTried(true);
    setError('');

    const recipientType = type === OTHER ? otherType.trim() : type;
    if (!recipientType) return setError('Choose the customer type');
    // An old Shop order not linked to the customer list keeps a typed name
    const unlinkedShop = isEdit && type === SHOP && !customer;
    if (type === SHOP && !customer && !unlinkedShop) return setError('Choose the shop from the customer list');
    if ((type !== SHOP || unlinkedShop) && !form.recipientName.trim()) return setError('Enter the name');
    if (!form.town.trim()) return setError('Enter the town / locality');
    if (!form.mobile.trim()) return setError('Enter the mobile number');
    if (!form.address.trim()) return setError('Enter the full address for dispatch');
    if (form.pincode.trim() && !/^\d{6}$/.test(form.pincode.trim())) return setError('Enter a 6-digit PIN code');

    if (isEdit) {
      setSaving(true);
      try {
        const res = await api.put(`/shade-cards/orders/${order._id}`, {
          recipientType,
          ...(type === SHOP && customer ? { customer: customer._id } : { recipientName: form.recipientName.trim() }),
          town: form.town.trim(),
          mobile: form.mobile.trim(),
          address: form.address.trim(),
          pincode: form.pincode.trim(),
          productNumber: form.productNumber.trim(),
          cargo: form.cargo,
          notes: form.notes.trim(),
          boxes: form.boxes === '' ? null : Number(form.boxes)
        });
        onPlaced?.(res.data.data);
      } catch (err) {
        setError(err.response?.data?.message || 'Could not save');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (total === 0) return setError('Add at least one shade card');

    setSaving(true);
    try {
      const res = await api.post('/shade-cards/orders', {
        salesman: salesman === OFFICE ? null : salesman,
        recipientType,
        customer: type === SHOP ? customer._id : undefined,
        recipientName: type === SHOP ? undefined : form.recipientName.trim(),
        town: form.town.trim(),
        mobile: form.mobile.trim(),
        address: form.address.trim(),
        pincode: form.pincode.trim(),
        productNumber: form.productNumber.trim(),
        items: Object.entries(qty).filter(([, n]) => n > 0).map(([shadeCard, quantity]) => ({ shadeCard, quantity })),
        cargo: form.cargo || undefined,
        notes: form.notes.trim()
      });
      onPlaced?.(res.data.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not place the order');
    } finally {
      setSaving(false);
    }
  };

  const miss = (bad) => (tried && bad ? '!border-rose-400' : '');

  return (
    <div className="srf-modal-backdrop" onClick={onClose}>
      <div className="srf-modal-panel max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="srf-modal-header">
          <h3 className="srf-modal-title">{isEdit ? `Edit ${order.orderNumber}` : 'New shade card order'}</h3>
          <button onClick={onClose} className="srf-icon-btn"><X className="h-5 w-5" /></button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center p-12">
            <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
          </div>
        ) : (
          <form id="shade-card-order-form" onSubmit={submit} className="srf-modal-body max-h-[70vh] space-y-4 overflow-y-auto">
            {isEdit ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Salesman: <span className="font-semibold text-slate-700">{order.salesmanName}</span> · The shade cards on this order
                can't be changed here — cancel it and place a new one for that.
              </p>
            ) : (
              <div>
                <label className="mb-1.5 block">Salesman</label>
                <select value={salesman} onChange={(e) => setSalesman(e.target.value)} className="w-full">
                  <option value={OFFICE}>Office — uses no salesman's allocation</option>
                  {salesmen.map((s) => (
                    <option key={s._id} value={s._id}>{s.name} — {s.remaining} of {s.quota} left</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1.5 block">Customer type</label>
              <div className="flex flex-wrap gap-1.5">
                {typeOptions.map((t) => (
                  <button key={t} type="button" onClick={() => setType(t)} className={`srf-chip ${type === t ? 'srf-chip-active' : ''}`}>{t}</button>
                ))}
              </div>
              {type === OTHER && (
                <input
                  type="text"
                  value={otherType}
                  onChange={(e) => setOtherType(e.target.value)}
                  placeholder="Enter the customer type (e.g. Builder)"
                  className={`mt-2 w-full ${miss(!otherType.trim())}`}
                />
              )}
            </div>

            {type === SHOP ? (
              <div>
                <label className="mb-1.5 block">Shop</label>
                <CustomerPicker customers={customers} value={customer} onChange={pickCustomer} invalid={tried && !customer && !isEdit} />
                {isEdit && !customer && (
                  <>
                    <p className="mt-2 text-xs text-slate-500">Not linked to the customer list — pick the shop above, or keep the name as typed:</p>
                    <input type="text" value={form.recipientName} onChange={set('recipientName')} className={`mt-1 w-full ${miss(!form.recipientName.trim())}`} />
                  </>
                )}
              </div>
            ) : type ? (
              <div>
                <label className="mb-1.5 block">Name</label>
                <input type="text" value={form.recipientName} onChange={set('recipientName')} className={`w-full ${miss(!form.recipientName.trim())}`}
                  placeholder={`Name of the ${type === OTHER ? 'customer' : type.toLowerCase()}`} />
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block">Town / locality</label>
                <input type="text" value={form.town} onChange={set('town')} className={`w-full ${miss(!form.town.trim())}`} placeholder="e.g. Kottayam" />
              </div>
              <div>
                <label className="mb-1.5 block">Mobile number</label>
                <input type="tel" value={form.mobile} onChange={set('mobile')} className={`w-full ${miss(!form.mobile.trim())}`} placeholder="10-digit mobile number" />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
              <div>
                <label className="mb-1.5 block">Full address for dispatching</label>
                <textarea rows={2} value={form.address} onChange={set('address')} className={`w-full ${miss(!form.address.trim())}`} placeholder="Building, street, landmark" />
              </div>
              <div>
                <label className="mb-1.5 block">PIN code</label>
                <input type="text" inputMode="numeric" maxLength={6} value={form.pincode} onChange={set('pincode')} className="w-full" placeholder="673027" />
              </div>
            </div>

            {isEdit ? (
              <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
                <div>
                  <label className="mb-1.5 block">Shade cards</label>
                  <div className="flex flex-wrap gap-1">
                    {order.items.map((i) => (
                      <span key={i.name} className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{i.name} × {i.quantity}</span>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block">Boxes</label>
                  <input type="number" min="1" step="1" value={form.boxes} onChange={set('boxes')} className="w-full" placeholder="—" />
                </div>
              </div>
            ) : (
            <div>
              <label className="mb-1.5 block">
                Shade cards required <span className="font-normal text-slate-400">· {total} selected{chosen ? ` · up to what ${chosen.name} has left of each` : ''}</span>
              </label>
              {cards.length === 0 ? (
                <p className="text-xs text-slate-400">No active shade cards. Add them on the Shade cards tab first.</p>
              ) : (
                <ul className={`divide-y divide-slate-100 rounded-lg border ${tried && total === 0 ? 'border-rose-400' : 'border-slate-200'}`}>
                  {cards.map((c) => {
                    const n = qty[c._id] || 0;
                    const left = leftFor(c._id);
                    return (
                      <li key={c._id} className="flex items-center gap-3 px-3 py-2">
                        <span className="flex-1">
                          <span className={`block text-sm font-medium ${n ? 'text-indigo-700' : 'text-slate-800'}`}>{c.name}</span>
                          {chosen && <span className="block text-xs text-slate-400">{Math.max(left, 0)} left</span>}
                        </span>
                        <button type="button" disabled={!n} onClick={() => setQty({ ...qty, [c._id]: n - 1 })}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-40">
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="w-8 text-center text-sm font-bold text-slate-900">{n}</span>
                        <button type="button" disabled={left <= 0} onClick={() => setQty({ ...qty, [c._id]: n + 1 })}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-100 disabled:opacity-40">
                          <Plus className="h-4 w-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block">Cargo for dispatch</label>
                <select value={form.cargo} onChange={set('cargo')} className="w-full">
                  <option value="">No cargo assigned</option>
                  {cargos.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block">Product number (optional)</label>
                <input type="text" value={form.productNumber} onChange={set('productNumber')} className="w-full" />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block">Notes (optional)</label>
              <textarea rows={2} value={form.notes} onChange={set('notes')} className="w-full" />
            </div>
          </form>
        )}

        <div className="srf-modal-footer flex-wrap">
          {error && <p className="mr-auto rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}
          <button type="button" onClick={onClose} className="srf-btn srf-btn-secondary">Cancel</button>
          <button type="submit" form="shade-card-order-form" disabled={saving || loading} className="srf-btn srf-btn-primary">
            {isEdit
              ? (saving ? 'Saving…' : 'Save changes')
              : saving ? 'Placing…' : total ? `Place order · ${total} card${total === 1 ? '' : 's'}` : 'Place order'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShadeCardOrderForm;
