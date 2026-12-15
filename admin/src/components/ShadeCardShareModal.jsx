import React, { useRef, useState } from 'react';
import { X, Copy, Download, Share2, MapPin, Truck } from 'lucide-react';
import { captureOrderImage } from '../utils/orderImage';
import logo1 from '../assets/logo1.png';

// The shade card order image: who it is for, the town, the cards and how
// many, and the cargo — nothing else, as on the app's share
export const ShadeCardShareCard = ({ order }) => (
  <div className="share-modal-content overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex items-center gap-3 bg-slate-900 px-6 py-4">
      <div className="h-10 w-10 shrink-0 rounded-xl bg-white p-1.5">
        <img src={logo1} alt="SRF" className="h-full w-full object-contain" />
      </div>
      <div>
        <h2 className="font-display text-lg font-bold leading-tight text-white">SRF Trades</h2>
        <p className="text-[11px] font-medium tracking-wide text-slate-400">Shade Card</p>
      </div>
      {/* The SC number — what everyone tracks the parcel by */}
      <span className="ml-auto rounded-lg bg-white px-2.5 py-1 font-mono text-base font-bold text-slate-900">
        {order.orderNumber}
      </span>
    </div>
    <div className="px-6 py-5">
      <p className="font-display text-2xl font-bold leading-tight text-slate-900">{order.recipientName}</p>
      <p className="mt-1 flex items-center gap-1.5 text-base text-slate-600">
        <MapPin className="h-4 w-4 text-slate-400" />
        {order.town}
      </p>
      <ul className="mt-4 divide-y divide-slate-100 border-y border-slate-100">
        {order.items.map((i) => (
          <li key={i.name} className="flex items-center justify-between py-2.5">
            <span className="text-base font-medium text-slate-800">{i.name}</span>
            <span className="text-lg font-bold text-slate-900">× {i.quantity}</span>
          </li>
        ))}
      </ul>
      <p className="mt-4 flex items-center gap-2 text-base font-semibold text-slate-800">
        <Truck className="h-5 w-5 text-slate-500" />
        {order.cargoName || 'No Cargo Assigned'}
      </p>
    </div>
  </div>
);

// Copy, download or share a shade card order as an image
const ShadeCardShareModal = ({ order, onClose, showAlert }) => {
  const ref = useRef(null);
  const [busy, setBusy] = useState('');

  const capture = () => {
    const el = ref.current?.querySelector('.share-modal-content');
    if (!el) throw new Error('Nothing to capture');
    return captureOrderImage(el);
  };
  const fileName = `shade-card_${order.orderNumber}.png`;

  const download = async (blob) => {
    const b = blob || (await capture());
    const url = URL.createObjectURL(b);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const run = (name, fn) => async () => {
    setBusy(name);
    try {
      await fn();
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.error('Shade card share error:', error);
        showAlert('Error', error.message || 'Could not make the image', 'error');
      }
    } finally {
      setBusy('');
    }
  };

  const copy = run('copy', async () => {
    if (!navigator.clipboard || !window.ClipboardItem) {
      showAlert('Not Supported', 'Copying images is not supported in this browser', 'info');
      return;
    }
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': await capture() })]);
    showAlert('Copied', 'Shade card image copied — paste it into WhatsApp', 'success');
  });

  const share = run('share', async () => {
    const blob = await capture();
    const file = new File([blob], fileName, { type: 'image/png' });
    if (typeof navigator.share === 'undefined' || (navigator.canShare && !navigator.canShare({ files: [file] }))) {
      await download(blob);
      showAlert('Downloaded', 'Sharing is not available here, so the image was downloaded', 'info');
      return;
    }
    await navigator.share({ title: `Shade card - ${order.recipientName}`, files: [file] });
  });

  return (
    <div className="srf-modal-backdrop" onClick={onClose}>
      <div ref={ref} className="srf-modal-panel w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="srf-modal-header">
          <h3 className="srf-modal-title">Share {order.orderNumber}</h3>
          <button onClick={onClose} className="srf-icon-btn"><X className="h-5 w-5" /></button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
          <ShadeCardShareCard order={order} />
        </div>
        <div className="srf-modal-footer flex-wrap gap-2">
          <button onClick={copy} disabled={Boolean(busy)} className="srf-btn srf-btn-secondary">
            <Copy className="h-4 w-4" />
            {busy === 'copy' ? 'Copying…' : 'Copy image'}
          </button>
          <button onClick={run('download', async () => download())} disabled={Boolean(busy)} className="srf-btn srf-btn-secondary">
            <Download className="h-4 w-4" />
            {busy === 'download' ? 'Downloading…' : 'Download'}
          </button>
          <button onClick={share} disabled={Boolean(busy)} className="srf-btn srf-btn-primary">
            <Share2 className="h-4 w-4" />
            {busy === 'share' ? 'Sharing…' : 'Share'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShadeCardShareModal;
