import React, { useState } from 'react';
import PageHeader from '../../components/PageHeader';
import ShadeCardOrderBoard from '../../components/ShadeCardOrderBoard';
import ShadeCardSummary from '../../components/ShadeCardSummary';

// Every shade card order: where it is in dispatch, whether it is paid, and the
// consolidated totals
const AccountsShadeCards = () => {
  const [view, setView] = useState('orders');

  return (
    <div className="srf-page">
      <PageHeader title="Shade Cards" subtitle="Shade card orders placed by salesmen" />
      <div className="flex gap-1.5">
        {[['orders', 'Orders'], ['summary', 'Summary']].map(([key, label]) => (
          <button key={key} onClick={() => setView(key)} className={`srf-chip ${view === key ? 'srf-chip-active' : ''}`}>
            {label}
          </button>
        ))}
      </div>
      {view === 'orders' ? <ShadeCardOrderBoard role="accounts" /> : <ShadeCardSummary />}
    </div>
  );
};

export default AccountsShadeCards;
