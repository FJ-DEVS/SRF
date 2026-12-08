import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import { getSocket } from '../utils/socket';
import PageHeader from '../components/PageHeader';
import ConfirmModal from '../components/ConfirmModal';
import AlertModal from '../components/AlertModal';
import ShadeCardOrderBoard from '../components/ShadeCardOrderBoard';
import ShadeCardSummary from '../components/ShadeCardSummary';
import ShadeCardStock from '../components/ShadeCardStock';
import { Plus, Edit2, Trash2, X, Search, Layers, Users } from 'lucide-react';

const TABS = [
  { key: 'orders', label: 'Orders' },
  { key: 'summary', label: 'Summary' },
  { key: 'cards', label: 'Shade cards' },
  { key: 'allocations', label: 'Salesman allocation' },
  { key: 'stock', label: 'Stock' }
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

// ── How many of each shade card each salesman may hand out ─────────────────
const AllocationsTab = () => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [quotas, setQuotas] = useState({});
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

  // Every card that shows in any row, in list order — the table's columns
  const columns = [];
  const seen = new Set();
  rows.forEach((r) => r.cards.forEach((c) => {
    const id = String(c.shadeCard);
    if (!seen.has(id)) { seen.add(id); columns.push({ id, name: c.name }); }
  }));

  // Free stock per card (in stock, not with any salesman) — raising an
  // allocation takes from it
  const [free, setFree] = useState({});

  const open = (row) => {
    setEditing(row);
    setQuotas(Object.fromEntries(row.cards.map((c) => [String(c.shadeCard), String(c.quota)])));
    setError('');
    api.get('/shade-cards/stock')
      .then((res) => setFree(Object.fromEntries((res.data.data || []).map((s) => [String(s.shadeCard), s.free]))))
      .catch(() => setFree({}));
  };

  // Why a card's new allocation can't be saved, or '' when it can
  const problemFor = (c) => {
    const v = quotas[String(c.shadeCard)] ?? '';
    const n = Number(v);
    if (v === '' || !Number.isInteger(n) || n < 0) return 'Enter a whole number';
    if (n < c.used) return `can't be below ${c.used}`;
    const room = Math.max(free[String(c.shadeCard)] ?? 0, 0);
    if (n - c.quota > room) return `only ${room} more free in stock`;
    return '';
  };

  const valid = editing && editing.cards.every((c) => !problemFor(c));

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.put(`/shade-cards/allocations/${editing._id}`, {
        allocations: editing.cards.map((c) => ({ shadeCard: c.shadeCard, quota: Number(quotas[String(c.shadeCard)]) }))
      });
      setEditing(null);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };

  const addAll = (n) => setQuotas((q) => Object.fromEntries(
    editing.cards.map((c) => {
      const id = String(c.shadeCard);
      const cur = Number(q[id]);
      return [id, String((Number.isFinite(cur) ? cur : c.quota) + n)];
    })
  ));

  const term = search.trim().toLowerCase();
  const shown = term
    ? rows.filter((r) => [r.name, r.username, r.phone].some((v) => String(v || '').toLowerCase().includes(term)))
    : rows;

  return (
    <div className="space-y-3">
      <div className="srf-card flex flex-wrap items-center gap-2 p-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search salesman…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full !pl-9" />
        </div>
        <p className="text-xs text-slate-400 sm:ml-auto">Each cell is cards left / allocated. A salesman can order each card only up to what is left of it; cancelled orders give the cards back.</p>
      </div>

      <div className="srf-card overflow-hidden">
        {loading ? (
          <Spinner />
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Users className="h-5 w-5" /></span>
            <p className="mt-3 text-sm font-semibold text-slate-700">No salesmen found</p>
          </div>
        ) : columns.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-slate-500">Add shade cards on the Shade cards tab first, then allocate them here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="srf-table">
              <thead>
                <tr>
                  <th>Salesman</th>
                  {columns.map((c) => <th key={c.id} className="text-center">{c.name}</th>)}
                  <th className="text-center">Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const byId = new Map(r.cards.map((c) => [String(c.shadeCard), c]));
                  return (
                    <tr key={r._id} className="cursor-pointer" onClick={() => open(r)}>
                      <td>
                        <p className="font-semibold text-slate-900">{r.name}</p>
                        <p className="text-xs text-slate-400">{r.phone}</p>
                      </td>
                      {columns.map((col) => {
                        const c = byId.get(col.id);
                        return (
                          <td key={col.id} className="text-center whitespace-nowrap">
                            {c && c.quota > 0 ? (
                              <span className={`srf-badge ${c.remaining > 0 ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500'}`}>
                                {c.remaining} / {c.quota}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="text-center font-semibold text-slate-900 whitespace-nowrap">{r.remaining} / {r.quota}</td>
                      <td className="text-right">
                        <button onClick={(e) => { e.stopPropagation(); open(r); }} className="srf-btn srf-btn-secondary !px-2.5 !py-1 text-xs">Assign</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <div className="srf-modal-backdrop" onClick={() => setEditing(null)}>
          <div className="srf-modal-panel max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="srf-modal-header">
              <h3 className="srf-modal-title">Shade cards for {editing.name}</h3>
              <button onClick={() => setEditing(null)} className="srf-icon-btn"><X className="h-5 w-5" /></button>
            </div>
            <form id="allocation-form" onSubmit={save} className="srf-modal-body space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500">Add to every card:</span>
                {[1, 5, 10].map((n) => (
                  <button key={n} type="button" onClick={() => addAll(n)} className="srf-chip">+{n}</button>
                ))}
              </div>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {editing.cards.map((c) => {
                  const id = String(c.shadeCard);
                  const v = quotas[id] ?? '';
                  const n = Number(v);
                  const problem = problemFor(c);
                  const bad = Boolean(problem);
                  const room = Math.max((free[id] ?? 0) - Math.max(n - c.quota, 0), 0);
                  return (
                    <li key={id} className="flex items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm font-semibold ${c.isActive ? 'text-slate-800' : 'text-slate-400'}`}>
                          {c.name}{!c.isActive && <span className="ml-1 text-[11px] font-normal">(hidden)</span>}
                        </p>
                        <p className={`text-xs ${bad && v !== '' ? 'text-rose-600' : 'text-slate-400'}`}>
                          {c.used} on orders{bad ? ` · ${problem}` : ` · ${n - c.used} left · ${room} free in stock`}
                        </p>
                      </div>
                      <input
                        type="number"
                        min={c.used}
                        step="1"
                        value={v}
                        onChange={(e) => setQuotas({ ...quotas, [id]: e.target.value })}
                        className={`w-24 text-right ${bad ? '!border-rose-400' : ''}`}
                        aria-label={`${c.name} allocated`}
                      />
                    </li>
                  );
                })}
              </ul>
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
      {tab === 'stock' && <ShadeCardStock />}
    </div>
  );
};

export default ShadeCards;
