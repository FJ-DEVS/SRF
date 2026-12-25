import React from 'react';

// What a report shows before it has any figures: a spinner, or what went wrong
const ReportState = ({ error, retry }) =>
  error ? (
    <div className="srf-card flex flex-col items-center gap-2 p-10 text-center text-[13px] text-slate-500">
      {error}
      <button type="button" className="srf-btn srf-btn-secondary" onClick={retry}>Try again</button>
    </div>
  ) : (
    <div className="flex h-48 items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-slate-500" />
    </div>
  );

export default ReportState;
