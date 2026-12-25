import * as XLSX from 'xlsx';

// The movement report as an Excel file laid out like Tally's "Movement
// Analysis" export: letterhead, period, a column per stock group, salesmen in
// bold with their customers indented in italics under them.
//
// The xlsx library writes plain cells only, so the file it makes is opened up
// again (an .xlsx is a zip) and given its fonts and alignment.

const LETTERHEAD = [
  'SRF TRADES',
  'BN: 46/219 & 220 ARKKAKADAV ROAD',
  'VENNALA P O, KOCHI',
  'UDYAM : UDYAM-KL-02-0067147 (Micro/Traders)',
  'Contact : 9995567877',
  'E-Mail : srftrades@gmail.com'
];

const FONTS = ['<sz val="10"/>', '<b/><sz val="12"/>', '<b/><sz val="9"/>', '<i/><sz val="9"/>'];
const RULE = '<border><left/><right/><top style="thin"><color auto="1"/></top><bottom/><diagonal/></border>';
// [font, number format, alignment, border]
const STYLES = {
  plain: [0, 0, 'vertical="top"', 0],
  title: [1, 0, 'vertical="top"', 0],
  strong: [2, 0, 'vertical="top"', 0],
  head: [2, 0, 'horizontal="center" vertical="top" wrapText="1"', 0],
  group: [2, 0, 'horizontal="left" vertical="top"', 0],
  groupQty: [2, 164, 'horizontal="right" vertical="top"', 0],
  customer: [3, 0, 'horizontal="left" vertical="top" indent="2"', 0],
  customerQty: [3, 164, 'horizontal="right" vertical="top"', 0],
  total: [2, 0, 'horizontal="left" vertical="top" indent="3"', 1],
  totalQty: [2, 164, 'horizontal="right" vertical="top"', 1]
};
const STYLE_IDS = Object.keys(STYLES);

const stylesXml = () =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="0&quot; NOS&quot;"/></numFmts>' +
  `<fonts count="${FONTS.length}">${FONTS.map((f) => `<font>${f}<name val="Arial"/><family val="2"/></font>`).join('')}</fonts>` +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${RULE}</borders>` +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  `<cellXfs count="${STYLE_IDS.length}">${STYLE_IDS.map((id) => {
    const [font, format, alignment, border] = STYLES[id];
    return `<xf numFmtId="${format}" fontId="${font}" fillId="0" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment ${alignment}/></xf>`;
  }).join('')}</cellXfs>` +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

// columns: [name]; groups: [{ name, cells: [qty|null], customers: [{ name,
// cells }] }] — customers empty for a group shown condensed; totals: [qty]
export const movementWorkbook = ({ period, columns, groups, totals }) => {
  const rows = []; // { cells, styles, level }
  const add = (cells, first, rest = first, level = 0) =>
    rows.push({ cells, styles: cells.map((_, i) => (i ? rest : first)), level });

  LETTERHEAD.forEach((line, i) => add([line], i ? 'plain' : 'title'));
  add(['Movement Analysis'], 'title');
  add([period], 'strong');
  add([null, ...columns], 'head');
  add(['Particulars', ...columns.map(() => period)], 'head');
  add([null, ...columns.map(() => 'Outward')], 'head');
  add([null, ...columns.map(() => 'Quantity')], 'head');
  for (const g of groups) {
    add([g.name, ...g.cells], 'group', 'groupQty');
    for (const c of g.customers) add([c.name, ...c.cells], 'customer', 'customerQty', 1);
  }
  add(['Grand Total', ...totals], 'total', 'totalQty');

  const sheet = XLSX.utils.aoa_to_sheet(rows.map((r) => r.cells));
  sheet['!cols'] = [{ wch: 47 }, ...columns.map(() => ({ wch: 13 }))];
  // Customers can be folded away under their salesman in Excel too
  sheet['!rows'] = rows.map((r) => (r.level ? { level: r.level } : {}));
  sheet['!outline'] = { above: true };
  sheet['!merges'] = LETTERHEAD.concat('', '').map((_, r) => ({ s: { r, c: 0 }, e: { r, c: Math.min(2, columns.length) } }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Movement Analysis');

  const zip = XLSX.CFB.read(new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' })), { type: 'array' });
  const rewrite = (path, change) => {
    const entry = XLSX.CFB.find(zip, path);
    entry.content = new TextEncoder().encode(change(new TextDecoder().decode(new Uint8Array(entry.content))));
    entry.size = entry.content.length;
  };
  rewrite('/xl/styles.xml', stylesXml);
  rewrite('/xl/worksheets/sheet1.xml', (xml) =>
    xml.replace(/<c r="([A-Z]+\d+)"(?: s="\d+")?/g, (whole, ref) => {
      const { r, c } = XLSX.utils.decode_cell(ref);
      const style = STYLE_IDS.indexOf(rows[r]?.styles[c]);
      return style < 0 ? whole : `<c r="${ref}" s="${style}"`;
    })
  );
  return new Uint8Array(XLSX.CFB.write(zip, { type: 'array', fileType: 'zip', compression: true }));
};

export const downloadMovementExcel = (report, fileName) => {
  const url = URL.createObjectURL(
    new Blob([movementWorkbook(report)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
