import React, { createContext, useContext, useEffect, useState } from 'react';
import { getSocket } from './socket';

// Live reports. Inside <LiveReports>, useLiveTick() goes up by one whenever
// orders, stock, customers or shade cards change, so a report that has it in its fetch effect loads
// again by itself. Outside (admin and investor pages) it stays 0.

const LiveTick = createContext(0);
export const useLiveTick = () => useContext(LiveTick);

// Reports are heavy to work out and orders come in bursts: reload at most
// this often, and never while the tab is hidden — it catches up when shown
const MIN_GAP_MS = 10_000;
const EVENTS = ['orders_updated', 'items_updated', 'customers_updated', 'shade_cards_updated'];

export const LiveReports = ({ children }) => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const socket = getSocket();
    let last = Date.now();
    let timer = null;
    let pending = false;
    // The page's own first load covers the first connection
    let connectedBefore = socket.connected;

    const run = () => {
      timer = null;
      if (document.hidden) return; // still pending
      pending = false;
      last = Date.now();
      setTick((n) => n + 1);
    };
    const changed = () => {
      pending = true;
      if (!timer) timer = setTimeout(run, Math.max(500, last + MIN_GAP_MS - Date.now()));
    };
    const onConnect = () => {
      if (connectedBefore) changed(); // events may have been missed
      connectedBefore = true;
    };
    const onVisible = () => {
      if (!document.hidden && pending) changed();
    };

    EVENTS.forEach((e) => socket.on(e, changed));
    socket.on('connect', onConnect);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      EVENTS.forEach((e) => socket.off(e, changed));
      socket.off('connect', onConnect);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return <LiveTick.Provider value={tick}>{children}</LiveTick.Provider>;
};
