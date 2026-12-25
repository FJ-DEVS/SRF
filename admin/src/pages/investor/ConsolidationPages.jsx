import React, { useState } from 'react';
import PageHeader from '../../components/PageHeader';
import CustomerConsolidation from '../../components/investor/CustomerConsolidation';
import SalesmanConsolidation from '../../components/investor/SalesmanConsolidation';
import Consolidation from '../Consolidation';

const SalesmanReport = () => (
  <div className="srf-page">
    <PageHeader title="Salesman Consolidation" subtitle="Sheets sold per salesman and category between any two dates, with their customers" />
    <SalesmanConsolidation />
  </div>
);

const CustomerReport = () => (
  <div className="srf-page">
    <PageHeader title="Customer Consolidation" subtitle="Who bought, and how many sheets of each category" />
    <CustomerConsolidation />
  </div>
);

const REPORTS = {
  salesmen: { label: 'Salesman-wise', element: <SalesmanReport /> },
  customers: { label: 'Customer-wise', element: <CustomerReport /> },
  full: { label: 'Full report', element: <Consolidation /> }
};

// The reports named, a tab each; opens on the first
const Tabs = ({ ids }) => {
  const [tab, setTab] = useState(ids[0]);
  return (
    <div className="space-y-4">
      <div className="flex gap-2" role="group" aria-label="Report">
        {ids.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={`srf-chip ${tab === id ? 'srf-chip-active' : ''}`}
          >
            {REPORTS[id].label}
          </button>
        ))}
      </div>
      {REPORTS[tab].element}
    </div>
  );
};

export const AdminConsolidation = () => <Tabs ids={['full', 'salesmen']} />;
export const InvestorConsolidation = () => <Tabs ids={['customers', 'salesmen', 'full']} />;
// The branch manager's: without the full report
export const BranchConsolidation = () => <Tabs ids={['salesmen', 'customers']} />;
