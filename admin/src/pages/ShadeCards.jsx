import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import { getSocket } from '../utils/socket';
import PageHeader from '../components/PageHeader';
import ConfirmModal from '../components/ConfirmModal';
import AlertModal from '../components/AlertModal';
import ShadeCardOrderBoard from '../components/ShadeCardOrderBoard';
import ShadeCardSummary from '../components/ShadeCardSummary';
import { Plus, Edit2, Trash2, X, Search, Layers, Users } from 'lucide-react';

const TABS = [
  { key: 'orders', label: 'Orders' },
  { key: 'summary', label: 'Summary' },
  { key: 'cards', label: 'Shade cards' },
  { key: 'allocations', label: 'Salesman allocation' }
];

const Spinner = () => (
  <div className="flex items-center justify-center p-12">
    <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-slate-600" />
  </div>
);

const useShadeCardEvents = (load) => {
  useEffect(() => {
    const socket = getSocket();
    socket.on('shade_cards_updated', load);
    return () => socket.off('shade_cards_updated', load);
  }, [load]);
};

// ── The list of shade cards salesmen can request ───────────────────────────
const CardsTab = () => {
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // null | {} (new) | card
  const [form, setForm] = useState({ name: '', description: '', isActive: true });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [alert, setAlert] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/shade-cards/cards');
      if (res.data.success) setCards(res.data.data);
    } catch (error) {
      console.error('Error fetching shade cards:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useShadeCardEvents(load);

  const open = (card) => {
    setEditing(card || {});
    setForm({ name: card?.name || '', description: card?.description || '', isActive: card ? card.isActive : true });
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing?._id) await api.put(`/shade-cards/cards/${editing._id}`, form);
      else await api.post('/shade-cards/cards', form);
      setEditing(null);
      load();
    } catch (error) {
      setAlert({ title: 'Could not save', message: error.response?.data?.message || 'Something went wrong' });
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (card) => {
    try {
      await api.put(`/shade-cards/cards/${card._id}`, { isActive: !card.isActive });
      load();
    } catch (error) {
      setAlert({ title: 'Could not update', message: error.response?.data?.message || 'Something went wrong' });
    }
  };

  const remove = async () => {
    const card = deleting;
    setDeleting(null);
    try {
      await api.delete(`/shade-cards/cards/${card._id}`);
      load();
    } catch (error) {
      setAlert({ title: 'Could not delete', message: error.response?.data?.message || 'Something went wrong' });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">Salesmen choose from the active shade cards when they place an order.</p>
        <button onClick={() => open(null)} className="srf-btn srf-btn-primary">
          <Plus className="h-4 w-4" />
          Add shade card
        </button>
      </div>

      <div className="srf-card overflow-hidden">
        {loading ? (
          <Spinner />
        ) : cards.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Layers className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-700">No shade cards yet</p>
            <p className="mt-1 text-xs text-slate-400">Add the shade cards you hand out, e.g. 0.8mm, 1mm, Acrylic.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {cards.map((card) => (
              <li key={card._id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm font-semibold ${card.isActive ? 'text-slate-900' : 'text-slate-400 line-through'}`}>{card.name}</p>
                  {card.description && <p className="truncate text-xs text-slate-400">{card.description}</p>}
                </div>
                <button
                  onClick={() => toggleActive(card)}
                  className={`srf-badge cursor-pointer ${card.isActive ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500 ring-1 ring-slate-200'}`}
                  title={card.isActive ? 'Click to hide it from salesmen' : 'Click to offer it to salesmen again'}
                >
                  {card.isActive ? 'Active' : 'Hidden'}
                </button>
                <button onClick={() => open(card)} className="srf-row-action text-slate-500 hover:bg-slate-100" title="Edit">
                  <Edit2 className="h-4 w-4" />
                </button>
                <button onClick={() => setDeleting(card)} className="srf-row-action text-rose-500 hover:bg-rose-50" title="Delete">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing && (
        <div className="srf-modal-backdrop" onClick={() => setEditing(null)}>
          <div className="srf-modal-panel max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="srf-modal-header">
              <h3 className="srf-modal-title">{editing._id ? 'Edit shade card' : 'Add shade card'}</h3>
              <button onClick={() => setEditing(null)} className="srf-icon-btn"><X className="h-5 w-5" /></button>
            </div>
            <form id="shade-card-form" onSubmit={save} className="srf-modal-body space-y-4">
              <div>
                <label className="mb-1.5 block">Name</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full"
                  placeholder="e.g. 0.8mm, Acrylic, FR Flexi"
                />
              </div>
              <div>
                <label className="mb-1.5 block">Description (optional)</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                Salesmen can order it
              </label>
            </form>
            <div className="srf-modal-footer">
              <button type="button" onClick={() => setEditing(null)} className="srf-btn srf-btn-secondary">Cancel</button>
              <button type="submit" form="shade-card-form" disabled={saving} className="srf-btn srf-btn-primary">
                {saving ? 'Saving…' : editing._id ? 'Save changes' : 'Add shade card'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        title="Delete shade card"
        message={`${deleting?.name} will be removed from the list. Orders already placed keep it. To stop new orders but keep it in the list, mark it Hidden instead.`}
        type="danger"
        confirmLabel="Delete"
      />
      <AlertModal isOpen={Boolean(alert)} onClose={() => setAlert(null)} title={alert?.title} message={alert?.message} type="error" />
    </div>
  );
};

// ── How many shade cards each salesman may hand out ────────────────────────
const AllocationsTab = () => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [quota, setQuota] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/shade-cards/allocations');
      if (res.data.success) setRows(res.data.data);
    } catch (err) {
      console.error('Error fetching allocations:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useShadeCardEvents(load);

  const open = (row) => {
    setEditing(row);
    setQuota(String(row.quota));
    setError('');
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.put(`/shade-cards/allocations/${editing._id}`, { quota: Number(quota) });
      setEditing(null);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };

  const term = search.trim().toLowerCase();
  const shown = term
    ? rows.filter((r) => [r.name, r.username, r.phone].some((v) => String(v || '').toLowerCase().includes(term)))
    : rows;
  const q = Number(quota);
  const valid = quota !== '' && Number.isInteger(q) && q >= 0;

  return (
    <div className="space-y-3">
      <div className="srf-card flex flex-wrap items-center gap-2 p-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search salesman…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full !pl-9" />
        </div>
        <p className="text-xs text-slate-400 sm:ml-auto">A salesman can order shade cards only up to what is left of their allocation. Cancelled orders give the cards back.</p>
      </div>

      <div className="srf-card overflow-hidden">
        {loading ? (
          <Spinner />
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Users className="h-5 w-5" /></span>
            <p className="mt-3 text-sm font-semibold text-slate-700">No salesmen found</p>
          </div>
        ) : (
          <table className="srf-table">
            <thead>
              <tr>
                <th>Salesman</th>
                <th className="text-right">Allocated</th>
                <th className="text-right">Used</th>
                <th className="text-right">Left</th>
                <th className="text-right" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r._id} className="cursor-pointer" onClick={() => open(r)}>
                  <td>
                    <p className="font-semibold text-slate-900">{r.name}</p>
                    <p className="text-xs text-slate-400">{r.phone}</p>
                  </td>
                  <td className="text-right font-semibold text-slate-900">{r.quota}</td>
                  <td className="text-right text-slate-600">{r.used}</td>
                  <td className="text-right">
                    <span className={`srf-badge ${r.remaining > 0 ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500'}`}>{r.remaining}</span>
                  </td>
                  <td className="text-right">
                    <button onClick={(e) => { e.stopPropagation(); open(r); }} className="srf-btn srf-btn-secondary !px-2.5 !py-1 text-xs">Assign</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <div className="srf-modal-backdrop" onClick={() => setEditing(null)}>
          <div className="srf-modal-panel max-w-sm" onClick={(e) => e.stopPropagation()}>
            <div className="srf-modal-header">
              <h3 className="srf-modal-title">Shade cards for {editing.name}</h3>
              <button onClick={() => setEditing(null)} className="srf-icon-btn"><X className="h-5 w-5" /></button>
            </div>
            <form id="allocation-form" onSubmit={save} className="srf-modal-body space-y-4">
              <div>
                <label className="mb-1.5 block">Total shade cards allocated</label>
                <input
                  type="number"
                  min={editing.used}
                  step="1"
                  required
                  autoFocus
                  value={quota}
                  onChange={(e) => setQuota(e.target.value)}
                  className="w-full"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[1, 5, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setQuota(String((valid ? q : editing.quota) + n))}
                      className="srf-chip"
                    >
                      +{n}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Already used on orders: <span className="font-semibold text-slate-800">{editing.used}</span>
                {valid && <> · will have <span className="font-semibold text-slate-800">{Math.max(q - editing.used, 0)}</span> left</>}
              </p>
              {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}
            </form>
            <div className="srf-modal-footer">
              <button type="button" onClick={() => setEditing(null)} className="srf-btn srf-btn-secondary">Cancel</button>
              <button type="submit" form="allocation-form" disabled={saving || !valid} className="srf-btn srf-btn-primary">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ShadeCards = () => {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'orders';

  return (
    <div className="srf-page">
      <PageHeader title="Shade Cards" subtitle="Shade card orders from salesmen, the shade card list and each salesman's allocation" />

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setParams(t.key === 'orders' ? {} : { tab: t.key })}
            className={`srf-chip ${tab === t.key ? 'srf-chip-active' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'orders' && <ShadeCardOrderBoard role="admin" />}
      {tab === 'summary' && <ShadeCardSummary />}
      {tab === 'cards' && <CardsTab />}
      {tab === 'allocations' && <AllocationsTab />}
    </div>
  );
};

export default ShadeCards;
