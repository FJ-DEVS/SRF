import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import api from '../utils/api';
import ConfirmModal from '../components/ConfirmModal';
import AlertModal from '../components/AlertModal';
import PageHeader from '../components/PageHeader';
import { categoryLabel } from '../utils/categorySales';
import {
  Plus, Edit2, Trash2, X, Tag, BarChart3, Search, FileSpreadsheet, ChevronDown, ChevronRight
} from 'lucide-react';

// Mega Discount Sale: stock that hasn't sold for months, put on offer for a
// period with a flat rupee discount on every sheet — ₹50 a sheet on one
// line, ₹100 on another. Customers see the items and what they saved in the
// app, salesmen what their customers saved; the report here shows both.

const MONTH_OPTIONS = [
  { value: 1, label: '1+ month' },
  { value: 2, label: '2+ months' },
  { value: 3, label: '3+ months' },
  { value: 4, label: '4+ months' },
  { value: 5, label: '5+ months' },
  { value: 6, label: '6+ months' },
  { value: 0, label: 'Any item in stock' },
];

const emptyForm = { name: 'Mega Discount Sale', note: '', fromDate: '', toDate: '' };

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const day = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—';
// yyyy-mm-dd of a stored date, India time, for <input type="date">
const toDateInput = (value) =>
  value ? new Date(new Date(value).getTime() + 330 * 60000).toISOString().slice(0, 10) : '';
const todayInput = () => toDateInput(new Date());
const plusDays = (ymd, n) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const STATUS_STYLE = {
  active: 'bg-emerald-50 text-emerald-700',
  upcoming: 'bg-amber-50 text-amber-700',
  ended: 'bg-slate-100 text-slate-500',
};

const Offers = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [editing, setEditing] = useState(null); // null: closed, {}: new, offer: edit
  const [deleting, setDeleting] = useState(null);
  const [reportOf, setReportOf] = useState(null);
  const [alert, setAlert] = useState(null);

  const fetchOffers = async () => {
    try {
      setLoading(true);
      const res = await api.get('/offers');
      if (res.data.success) {
        setOffers(res.data.data);
        setLoadError('');
      }
    } catch (e) {
      setLoadError(e.response?.data?.message || 'Could not load offers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOffers();
  }, []);

  // From the Non-moving Stock page: /offers?new=1&months=3
  useEffect(() => {
    if (searchParams.get('new')) {
      setEditing({ months: Number(searchParams.get('months')) || 3 });
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleDelete = async () => {
    try {
      await api.delete(`/offers/${deleting._id}`);
      setDeleting(null);
      fetchOffers();
    } catch (e) {
      setDeleting(null);
      setAlert({ title: 'Error', message: e.response?.data?.message || 'Could not delete the offer', type: 'error' });
    }
  };

  const rowActions = (offer) => (
    <>
      <button
        onClick={(e) => { e.stopPropagation(); setReportOf(offer); }}
        className="srf-row-action text-indigo-500 hover:bg-indigo-50"
        title="Report"
      >
        <BarChart3 className="h-4 w-4" />
      </button>
      <button
        onClick={(e) => { e.stopPropagation(); setEditing(offer); }}
        className="srf-row-action text-slate-500 hover:bg-slate-100"
        title="Edit"
      >
        <Edit2 className="h-4 w-4" />
      </button>
      <button
        onClick={(e) => { e.stopPropagation(); setDeleting(offer); }}
        className="srf-row-action text-rose-500 hover:bg-rose-50"
        title="Delete"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </>
  );

  return (
    <div className="srf-page">
      <PageHeader
        title="Mega Discount Sale"
        subtitle="Put stock that isn't moving on offer — a discount on every sheet, shown to customers and salesmen in the app"
      >
        <button onClick={() => setEditing({ months: 3 })} className="srf-btn srf-btn-primary">
          <Plus className="h-4 w-4" />
          New Offer
        </button>
      </PageHeader>

      <div className="srf-card overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center p-12">
            <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center text-[13px] text-slate-500">
            {loadError}
            <button type="button" className="srf-btn srf-btn-secondary" onClick={fetchOffers}>Try again</button>
          </div>
        ) : offers.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-500">
              <Tag className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-700">No offers yet</p>
            <p className="mt-1 max-w-sm text-xs text-slate-400">
              Pick items that haven't sold for months, give each a discount per sheet and a period.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden md:block">
              <table className="srf-table">
                <thead>
                  <tr>
                    <th>Offer</th>
                    <th>Period</th>
                    <th className="text-right">Items</th>
                    <th className="text-right">Sheets sold</th>
                    <th className="text-right">Customers</th>
                    <th className="text-right">Discount given</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {offers.map((offer) => (
                    <tr key={offer._id} className="cursor-pointer" onClick={() => setReportOf(offer)}>
                      <td>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{offer.name}</span>
                          <span className={`srf-badge ${STATUS_STYLE[offer.status]}`}>{offer.status}</span>
                        </div>
                      </td>
                      <td>{day(offer.fromDate)} – {day(offer.toDate)}</td>
                      <td className="text-right tabular-nums">
                        {num(offer.items?.length)}
                        {offer.summary?.soldOut > 0 && (
                          <span className="block text-[11px] text-slate-400">{num(offer.summary.soldOut)} sold out</span>
                        )}
                      </td>
                      <td className="text-right tabular-nums">{num(offer.summary?.sheets)}</td>
                      <td className="text-right tabular-nums">{num(offer.summary?.customers)}</td>
                      <td className="text-right font-semibold tabular-nums text-slate-900">
                        {money(offer.summary?.discount)}
                        {offer.summary?.pending > 0 && (
                          <span className="block text-[11px] font-normal text-amber-600">{money(offer.summary.pending)} not billed yet</span>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                          {rowActions(offer)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-slate-100 md:hidden">
              {offers.map((offer) => (
                <div key={offer._id} className="flex items-center justify-between gap-2 p-3.5" onClick={() => setReportOf(offer)}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-slate-900">{offer.name}</p>
                      <span className={`srf-badge ${STATUS_STYLE[offer.status]}`}>{offer.status}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {day(offer.fromDate)} – {day(offer.toDate)} · {num(offer.items?.length)} items · {money(offer.summary?.discount)} given
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                    {rowActions(offer)}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {editing && (
        <OfferForm
          offer={editing._id ? editing : null}
          initialMonths={editing.months ?? 3}
          onClose={() => setEditing(null)}
          onSaved={(created) => {
            setEditing(null);
            fetchOffers();
            if (created) setAlert({ title: 'Offer created', message: 'Customers and salesmen will see it in the app from its first day.', type: 'success' });
          }}
        />
      )}

      {reportOf && <OfferReport offer={reportOf} onClose={() => setReportOf(null)} />}

      <ConfirmModal
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="Delete offer"
        message={`"${deleting?.name}" will be removed, and customers will no longer see it or what they saved in it. This cannot be undone.`}
        type="danger"
        confirmLabel="Delete"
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

// --- Create / edit ------------------------------------------------------------

const OfferForm = ({ offer, initialMonths, onClose, onSaved }) => {
  const [form, setForm] = useState(() =>
    offer
      ? { name: offer.name, note: offer.note || '', fromDate: toDateInput(offer.fromDate), toDate: toDateInput(offer.toDate) }
      : { ...emptyForm, fromDate: todayInput(), toDate: plusDays(todayInput(), 30) }
  );
  const [months, setMonths] = useState(offer ? 0 : initialMonths);
  const [candidates, setCandidates] = useState(null);
  const [candError, setCandError] = useState('');
  // itemId -> discount (string, as typed)
  const [selected, setSelected] = useState(
    () => new Map((offer?.items || []).map((i) => [String(i.item), String(i.discount)]))
  );
  const [catDiscount, setCatDiscount] = useState({});
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    setCandidates(null);
    api
      .get('/offers/candidates', { params: { months } })
      .then((res) => {
        if (!stale) {
          setCandidates(res.data.data.items);
          setCandError('');
        }
      })
      .catch((e) => {
        if (!stale) setCandError(e.response?.data?.message || 'Could not load items');
      });
    return () => {
      stale = true;
    };
  }, [months]);

  // The candidates, plus this offer's own items that are not among them (sold
  // since, or below the chosen months)
  const rows = useMemo(() => {
    const list = (candidates || []).map((c) => ({
      ...c,
      // An offer can't clash with itself
      offer: c.offer && offer && c.offer.id === String(offer._id) ? null : c.offer,
    }));
    const have = new Set(list.map((c) => c.id));
    for (const i of offer?.items || []) {
      const id = String(i.item);
      if (!have.has(id)) {
        list.push({ id, name: i.itemName, category: i.category || '', quantity: null, idleMonths: null, offer: null, extra: true });
      }
    }
    return list;
  }, [candidates, offer]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const r of rows) {
      if (onlySelected && !selected.has(r.id)) continue;
      if (q && !r.name.toLowerCase().includes(q) && !r.category.toLowerCase().includes(q)) continue;
      if (!map.has(r.category)) map.set(r.category, []);
      map.get(r.category).push(r);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows, query, onlySelected, selected]);

  const toggle = (row) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, catDiscount[row.category] || '');
      return next;
    });

  const setItemDiscount = (id, value) =>
    setSelected((prev) => new Map(prev).set(id, value));

  // One discount for a whole category: picks every free item in it
  const applyCategory = (category, items, value) => {
    setCatDiscount((prev) => ({ ...prev, [category]: value }));
    setSelected((prev) => {
      const next = new Map(prev);
      for (const r of items) if (!r.offer) next.set(r.id, value);
      return next;
    });
  };

  const toggleCategory = (items) =>
    setSelected((prev) => {
      const next = new Map(prev);
      const free = items.filter((r) => !r.offer);
      const all = free.every((r) => next.has(r.id));
      for (const r of free) {
        if (all) next.delete(r.id);
        else if (!next.has(r.id)) next.set(r.id, catDiscount[r.category] || '');
      }
      return next;
    });

  const selectedRows = rows.filter((r) => selected.has(r.id));
  const selectedSheets = selectedRows.reduce((a, r) => a + (r.quantity || 0), 0);
  const missingDiscount = selectedRows.filter((r) => !(Number(selected.get(r.id)) > 0));

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    if (!form.name.trim()) return setError('Give the offer a name.');
    if (!form.fromDate || !form.toDate) return setError('Set the From and To dates.');
    if (selected.size === 0) return setError('Pick at least one item.');
    if (missingDiscount.length) {
      return setError(`Set a discount per sheet for ${missingDiscount.length} item${missingDiscount.length === 1 ? '' : 's'} — e.g. ${missingDiscount[0].name}.`);
    }
    const payload = {
      ...form,
      items: [...selected.entries()].map(([item, discount]) => ({ item, discount: Number(discount) })),
    };
    try {
      setSaving(true);
      if (offer) await api.put(`/offers/${offer._id}`, payload);
      else await api.post('/offers', payload);
      onSaved(!offer);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the offer');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="srf-modal-backdrop" onClick={onClose}>
      <div className="srf-modal-panel max-w-4xl" onClick={(e) => e.stopPropagation()}>
        <div className="srf-modal-header">
          <h3 className="srf-modal-title">{offer ? 'Edit Offer' : 'New Mega Discount Sale'}</h3>
          <button onClick={onClose} className="srf-icon-btn"><X className="h-5 w-5" /></button>
        </div>

        <form onSubmit={handleSubmit} className="srf-modal-body space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block">Offer name</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full"
                placeholder="Mega Discount Sale"
              />
            </div>
            <div>
              <label className="mb-1.5 block">From</label>
              <input type="date" required value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} className="w-full" />
            </div>
            <div>
              <label className="mb-1.5 block">To (last day)</label>
              <input type="date" required value={form.toDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} className="w-full" />
            </div>
            <div className="sm:col-span-4">
              <label className="mb-1.5 block">Note for customers <span className="font-normal text-slate-400">(optional)</span></label>
              <input
                type="text"
                maxLength={300}
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                className="w-full"
                placeholder="e.g. Discount on every sheet bought till the last day, while stock lasts"
              />
            </div>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <label className="!mb-0 flex items-center gap-1.5">
                <Tag className="h-4 w-4 text-rose-500" /> Items on offer
              </label>
              <span className="text-[11px] text-slate-400">Not sold for</span>
              <select value={months} onChange={(e) => setMonths(Number(e.target.value))} className="!py-1 text-xs" aria-label="Not sold for">
                {MONTH_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <label className="relative !mb-0 ml-auto">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search item…" className="w-48 !py-1 !pl-8 text-xs" />
              </label>
              <label className="!mb-0 flex items-center gap-1.5 text-[12px] font-normal text-slate-600">
                <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} className="!h-4 !w-4" />
                Picked only
              </label>
            </div>
            <p className="mb-2 text-[11px] text-slate-400">
              The offer covers the stock an item has when you add it. Once that is sold, or the last day is over, the item goes off the offer.
              Type a discount next to a category to give every item in it the same rupees off a sheet, then change single items if needed.
            </p>

            <div className="max-h-[46dvh] overflow-y-auto rounded-xl border border-slate-200">
              {candidates === null && !candError ? (
                <div className="flex items-center justify-center p-10">
                  <div className="h-7 w-7 animate-spin rounded-full border-b-2 border-slate-500" />
                </div>
              ) : candError ? (
                <p className="p-6 text-center text-[13px] text-rose-600">{candError}</p>
              ) : groups.length === 0 ? (
                <p className="p-6 text-center text-[13px] text-slate-400">
                  {months > 0 ? 'Every item has sold within this time.' : 'No items match.'}
                </p>
              ) : (
                groups.map(([category, items]) => {
                  const free = items.filter((r) => !r.offer);
                  const picked = free.filter((r) => selected.has(r.id)).length;
                  return (
                    <div key={category || '__none__'} className="border-b border-slate-100 last:border-b-0">
                      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-slate-50 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={free.length > 0 && picked === free.length}
                          ref={(el) => { if (el) el.indeterminate = picked > 0 && picked < free.length; }}
                          onChange={() => toggleCategory(items)}
                          disabled={free.length === 0}
                          className="!h-4 !w-4"
                          aria-label={`Pick all of ${categoryLabel(category)}`}
                        />
                        <span className="text-[13px] font-semibold text-slate-800">{categoryLabel(category)}</span>
                        <span className="text-[11px] text-slate-400">{picked}/{items.length} picked</span>
                        <div className="ml-auto flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-500">₹ off / sheet, all</span>
                          <input
                            type="number"
                            min="0"
                            value={catDiscount[category] ?? ''}
                            onChange={(e) => applyCategory(category, items, e.target.value)}
                            className="w-20 !py-1 text-xs"
                            placeholder="e.g. 50"
                            aria-label={`Discount for all of ${categoryLabel(category)}`}
                          />
                        </div>
                      </div>
                      {items.map((r) => {
                        const on = selected.has(r.id);
                        return (
                          <div key={r.id} className={`flex items-center gap-2 px-3 py-1.5 text-[12px] ${r.offer ? 'opacity-50' : ''}`}>
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={Boolean(r.offer)}
                              onChange={() => toggle(r)}
                              className="!h-4 !w-4"
                              aria-label={`Pick ${r.name}`}
                            />
                            <span className="min-w-0 flex-1 truncate text-slate-800" title={r.name}>{r.name}</span>
                            {r.offer ? (
                              <span className="shrink-0 text-[11px] text-slate-500">in “{r.offer.name}”</span>
                            ) : (
                              <span className="hidden shrink-0 text-[11px] text-slate-400 sm:inline">
                                {r.quantity != null ? `${num(r.quantity)} in stock` : 'already in this offer'}
                                {r.idleMonths ? ` · no sale ${r.idleMonths >= 6 ? '6+' : r.idleMonths} mo` : ''}
                              </span>
                            )}
                            <input
                              type="number"
                              min="0"
                              value={on ? selected.get(r.id) : ''}
                              disabled={!on}
                              onChange={(e) => setItemDiscount(r.id, e.target.value)}
                              className={`w-20 !py-1 text-xs ${on && !(Number(selected.get(r.id)) > 0) ? '!border-rose-300' : ''}`}
                              placeholder="₹"
                              aria-label={`Discount per sheet for ${r.name}`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>
            <p className="mt-2 text-[12px] text-slate-600">
              <span className="font-semibold">{num(selected.size)}</span> item{selected.size === 1 ? '' : 's'} picked
              {selectedSheets > 0 ? ` · ${num(selectedSheets)} sheets in stock` : ''}
            </p>
          </div>

          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
        </form>

        <div className="srf-modal-footer">
          <button type="button" onClick={onClose} className="srf-btn srf-btn-secondary">Cancel</button>
          <button type="submit" onClick={handleSubmit} disabled={saving} className="srf-btn srf-btn-primary">
            {saving ? 'Saving…' : offer ? 'Save Changes' : 'Create Offer'}
          </button>
        </div>
      </div>
    </div>
  );
};

// --- Report --------------------------------------------------------------------

const OfferReport = ({ offer, onClose }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('customers');
  const [open, setOpen] = useState(null);

  useEffect(() => {
    api
      .get(`/offers/${offer._id}/report`)
      .then((res) => setData(res.data.data))
      .catch((e) => setError(e.response?.data?.message || 'Could not load the report'));
  }, [offer._id]);

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        data.customers.map((c) => ({
          Customer: c.name,
          Phone: c.phone || '',
          Salesman: c.salesmen.join(', '),
          Orders: c.orders,
          Sheets: c.sheets,
          'Discount (₹)': c.discount,
          'Billed (₹)': c.billed,
          'Not billed yet (₹)': c.pending,
          Items: c.byItem.map((i) => `${i.itemName} × ${i.sheets}`).join('; '),
        }))
      ),
      'Customers'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        data.items.map((i) => ({
          Item: i.itemName,
          Category: categoryLabel(i.category),
          '₹ off / sheet': i.perSheet,
          'Sheets sold': i.sheets,
          'Discount (₹)': i.discount,
          Customers: i.customers,
          'Offer stock': i.offerStock ?? '',
          'Left on offer': i.offerLeft,
          'Stock left': i.stock ?? '',
        }))
      ),
      'Items'
    );
    XLSX.writeFile(wb, `${offer.name.replace(/[^\w-]+/g, '-')}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const s = data?.summary;
  return (
    <div className="srf-modal-backdrop" onClick={onClose}>
      <div className="srf-modal-panel max-w-4xl" onClick={(e) => e.stopPropagation()}>
        <div className="srf-modal-header">
          <div className="min-w-0">
            <h3 className="srf-modal-title truncate">{offer.name}</h3>
            <p className="text-[12px] text-slate-400">{day(offer.fromDate)} – {day(offer.toDate)} · {offer.status}</p>
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <button type="button" onClick={exportExcel} className="srf-btn srf-btn-secondary">
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
              </button>
            )}
            <button onClick={onClose} className="srf-icon-btn"><X className="h-5 w-5" /></button>
          </div>
        </div>

        <div className="srf-modal-body space-y-4">
          {!data && !error && (
            <div className="flex items-center justify-center p-10">
              <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-slate-500" />
            </div>
          )}
          {error && <p className="p-6 text-center text-[13px] text-rose-600">{error}</p>}
          {data && (
            <>
              {data.offer.note && <p className="text-[13px] text-slate-600">{data.offer.note}</p>}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  ['Discount given', money(s.discount), `${money(s.billed)} billed`],
                  ['Not billed yet', money(s.pending), 'orders still to be billed'],
                  ['Sheets sold', num(s.sheets), `of ${num(data.items.length)} items`],
                  ['Customers', num(s.customers), 'who bought on offer'],
                ].map(([label, value, sub]) => (
                  <div key={label} className="srf-card p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
                    <p className="mt-1 text-xl font-bold text-slate-900">{value}</p>
                    <p className="text-[11px] text-slate-500">{sub}</p>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                {[['customers', `Customers (${data.customers.length})`], ['items', `Items (${data.items.length})`]].map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setTab(k)} className={`srf-chip ${tab === k ? 'srf-chip-active' : ''}`}>
                    {label}
                  </button>
                ))}
              </div>

              {tab === 'customers' ? (
                data.customers.length === 0 ? (
                  <p className="py-8 text-center text-[13px] text-slate-400">No customer has bought an offer item yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="srf-table min-w-max">
                      <thead>
                        <tr>
                          <th>Customer</th>
                          <th>Salesman</th>
                          <th className="text-right">Sheets</th>
                          <th className="text-right">Discount</th>
                          <th className="text-right">Not billed yet</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.customers.map((c) => {
                          const isOpen = open === String(c.customerId);
                          return (
                            <React.Fragment key={c.customerId}>
                              <tr className="cursor-pointer" onClick={() => setOpen(isOpen ? null : String(c.customerId))}>
                                <td className="font-medium text-slate-800">
                                  <span className="inline-flex items-center gap-1">
                                    {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                    {c.name}
                                  </span>
                                </td>
                                <td>{c.salesmen.join(', ') || '—'}</td>
                                <td className="text-right tabular-nums">{num(c.sheets)}</td>
                                <td className="text-right font-semibold tabular-nums text-slate-900">{money(c.discount)}</td>
                                <td className="text-right tabular-nums text-amber-600">{c.pending ? money(c.pending) : '—'}</td>
                              </tr>
                              {isOpen &&
                                c.byItem.map((i) => (
                                  <tr key={i.itemId} className="bg-slate-50/60">
                                    <td className="!pl-10 text-slate-600" colSpan={2}>
                                      {i.itemName} <span className="text-slate-400">· {categoryLabel(i.category)} · {money(i.perSheet)}/sheet</span>
                                    </td>
                                    <td className="text-right tabular-nums">{num(i.sheets)}</td>
                                    <td className="text-right tabular-nums">{money(i.discount)}</td>
                                    <td />
                                  </tr>
                                ))}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="srf-table min-w-max">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Category</th>
                        <th className="text-right">₹ off / sheet</th>
                        <th className="text-right">Sheets sold</th>
                        <th className="text-right">Discount</th>
                        <th className="text-right">Left on offer</th>
                        <th className="text-right">Stock left</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((i) => (
                        <tr key={i.itemId}>
                          <td className="max-w-[260px] truncate font-medium text-slate-800" title={i.itemName}>{i.itemName}</td>
                          <td>{categoryLabel(i.category)}</td>
                          <td className="text-right tabular-nums">{money(i.perSheet)}</td>
                          <td className={`text-right tabular-nums ${i.sheets ? 'font-semibold text-emerald-700' : 'text-slate-400'}`}>{num(i.sheets)}</td>
                          <td className="text-right tabular-nums">{money(i.discount)}</td>
                          <td className="text-right tabular-nums">
                            {i.offerLeft > 0 ? num(i.offerLeft) : 'Sold out'}
                            {i.offerStock != null && <span className="text-slate-400"> of {num(i.offerStock)}</span>}
                          </td>
                          <td className="text-right tabular-nums">{i.stock == null ? '—' : num(i.stock)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default Offers;
