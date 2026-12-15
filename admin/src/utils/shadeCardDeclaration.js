import { jsPDF } from 'jspdf';

// The "To Whomsoever It May Concern" letter that goes with a shade card
// parcel: it says the boxes hold sales promotion items (no sale value) for
// the address below. Only the boxes, the address and the salesman change
// from one order to the next; the rest is fixed.
export const DECLARATION = {
  company: 'SRF Trades',
  gstin: '32AFBFS9904B1ZB',
  // Printed above the salesman's name and phone
  salesmanTitle: 'SKYDECOR ASM'
};

// The delivery address as lines: name, then the address as typed (each line
// of it, and each comma-separated part on its own line when it was typed on
// one line), then the town if the address does not already end with it
const addressLines = (order) => {
  const lines = [order.recipientName];
  const typed = String(order.address || '')
    .split(/\r?\n/)
    .flatMap((l) => (/\n/.test(order.address || '') ? [l] : l.split(',')))
    .map((l) => l.trim())
    .filter(Boolean);
  lines.push(...typed);
  const town = String(order.town || '').trim();
  if (town && !typed.some((l) => l.toLowerCase().includes(town.toLowerCase()))) lines.push(town);
  return lines;
};

const formatPhone = (p) => {
  const digits = String(p || '').replace(/\D/g, '');
  return digits.length === 10 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : String(p || '');
};

// Builds the declaration for one order and saves it as a PDF
export const downloadDeclaration = (order) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const left = 72;
  let y = 120;

  // Title, underlined
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  const title = 'TO WHOMSOEVER IT MAY CONCERN';
  const titleW = doc.getTextWidth(title);
  doc.text(title, (pageW - titleW) / 2, y);
  doc.setLineWidth(0.8);
  doc.line((pageW - titleW) / 2, y + 3, (pageW + titleW) / 2, y + 3);
  y += 50;

  // "We are here with sending N box(es) …", the count in bold, wrapped a
  // word at a time
  const boxes = Number(order.boxes) > 0 ? Number(order.boxes) : 1;
  const words = [
    ...'We are here with sending'.split(' ').map((w) => [w, false]),
    ...`${boxes} box${boxes === 1 ? '' : 'es'}`.split(' ').map((w) => [w, true]),
    ...'containing sales promotion items for distributing to the below mentioned address'.split(' ').map((w) => [w, false])
  ];
  doc.setFontSize(11);
  const right = pageW - left;
  let x = left;
  for (const [word, bold] of words) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    const w = doc.getTextWidth(word);
    if (x > left && x + w > right) {
      x = left;
      y += 17;
    }
    doc.text(word, x, y);
    x += w + doc.getTextWidth(' ');
  }
  y += 40;

  // The address
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const lines = addressLines(order);
  if (order.pincode) lines.push(`PIN : ${order.pincode}`);
  if (order.mobile) lines.push(`PH : ${formatPhone(order.mobile)}`);
  for (const line of lines) {
    for (const part of doc.splitTextToSize(line, pageW - left * 2)) {
      doc.text(part, left, y);
      y += 20;
    }
  }

  // The salesman sending it — not on an office order
  if (order.salesman && order.salesmanName && order.salesmanName !== 'Office') {
    y += 22;
    doc.text(DECLARATION.salesmanTitle, left, y);
    y += 20;
    const who = order.salesmanPhone
      ? `${order.salesmanName.toUpperCase()} – ${order.salesmanPhone}`
      : order.salesmanName.toUpperCase();
    doc.text(who, left, y);
  }

  // GST, then the signature block
  y += 70;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`We are registered under GST and the registration number is ${DECLARATION.gstin}`, left, y);
  y += 50;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`For ${DECLARATION.company}`, left, y);
  y += 70;
  doc.text('Authorized Signatory', left, y);

  // Small reference at the foot, to match the letter to the order
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(140);
  doc.text(`Ref: ${order.orderNumber}`, left, doc.internal.pageSize.getHeight() - 40);

  doc.save(`declaration_${order.orderNumber}.pdf`);
};
