/**
 * 完全オフライン・依存なし OOXML (.xlsx) ＆ UTF-8 BOM CSV 生成モジュール
 * GLOBALGAP_栽培・農薬・肥料_管理台帳_野菜部門 と同じ全8シート構成で審査用Excelを出力
 */
import { getDayOfWeekJa, num } from './store.js';

// --- CRC32 Table ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * STORE (無圧縮) ZIPアーカイブを純粋JSで生成（Excel/Google Sheets/Numbers完全互換）
 */
function buildZip(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes)
    const lf = new Uint8Array(30 + nameBytes.length);
    const lfv = new DataView(lf.buffer);
    lfv.setUint32(0, 0x04034b50, true);
    lfv.setUint16(4, 20, true);      // version needed
    lfv.setUint16(6, 0x0800, true);  // UTF-8 filename flag
    lfv.setUint16(8, 0, true);       // compression = STORE
    lfv.setUint16(10, 0, true);      // mod time
    lfv.setUint16(12, 0x5621, true); // mod date
    lfv.setUint32(14, crc, true);
    lfv.setUint32(18, size, true);
    lfv.setUint32(22, size, true);
    lfv.setUint16(26, nameBytes.length, true);
    lfv.setUint16(28, 0, true);
    lf.set(nameBytes, 30);

    localParts.push(lf, dataBytes);

    // Central Directory Header (46 bytes)
    const cd = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0x5621, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    centralParts.push(cd);
    offset += lf.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIdx) {
  let s = '';
  let n = colIdx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * Style indices in xl/styles.xml:
 * 0: Default body (bordered)
 * 1: Title banner (#1B4332 white bold 13pt)
 * 2: Subtitle banner (#D8F3DC dark green 9.5pt)
 * 3: Header green (#1B4332 white bold)
 * 4: Header emerald (#2D6A4F white bold)
 * 5: Header grape (#4A2C6D white bold)
 * 6: Body auto-calc (#EDF2F4)
 * 7: Body number (#,##0.##)
 * 8: Body percent (0.0%)
 * 9: Total row (#D8F3DC bold)
 * 10: Total row grape (#F3EFF7 bold)
 */
function buildStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.##"/>
    <numFmt numFmtId="165" formatCode="0.0%"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="10"/><name val="Yu Gothic UI"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Yu Gothic UI"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Yu Gothic UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF1B4332"/><name val="Yu Gothic UI"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1B4332"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD8F3DC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF2D6A4F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFB45309"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F4"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="11">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="6" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;
}

function buildWorksheetXml({ rows, colWidths = [], merges = [], freezeRow = 0 }) {
  const colsXml = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';

  const sheetViews = freezeRow > 0
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';

  const rowsXml = rows.map((rowObj, rIdx) => {
    const rNum = rIdx + 1;
    const cells = Array.isArray(rowObj) ? rowObj : rowObj.cells;
    const heightAttr = rowObj && rowObj.height ? ` ht="${rowObj.height}" customHeight="1"` : '';
    const cellsXml = cells.map((cell, cIdx) => {
      if (cell === null || cell === undefined) return '';
      const ref = `${colLetter(cIdx)}${rNum}`;
      const isObj = typeof cell === 'object' && cell !== null;
      const val = isObj ? cell.v : cell;
      const style = isObj && cell.s !== undefined ? cell.s : 0;
      const type = isObj && cell.t ? cell.t : (typeof val === 'number' && Number.isFinite(val) ? 'n' : 's');

      if (val === '' || val === null || val === undefined) {
        return `<c r="${ref}" s="${style}"/>`;
      }
      if (type === 'n') {
        return `<c r="${ref}" s="${style}"><v>${val}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
    }).join('');
    return `<row r="${rNum}"${heightAttr}>${cellsXml}</row>`;
  }).join('');

  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${sheetViews}
  <sheetFormatPr defaultRowHeight="20"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
  ${mergeXml}
</worksheet>`;
}

/**
 * 現在のアプリデータから GLOBALG.A.P. 審査用 Excel (.xlsx) の Uint8Array を生成
 */
export function generateGlobalGapXlsx(store, { dateFrom = '', dateTo = '' } = {}) {
  const state = store.state;
  const stats = store.getDashboardStats();
  const pesticides = store.getInventoryLedger('農薬');
  const fertilizers = store.getInventoryLedger('肥料');
  const allInventory = [...pesticides, ...fertilizers];

  const filterByDate = (arr) =>
    arr.filter((item) => {
      if (dateFrom && (item.date || '') < dateFrom) return false;
      if (dateTo && (item.date || '') > dateTo) return false;
      return true;
    });

  const logs = filterByDate([...state.cultivationLogs]).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const pestTxs = filterByDate(state.stockTransactions.filter((t) => t.materialType === '農薬'))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const fertTxs = filterByDate(state.stockTransactions.filter((t) => t.materialType === '肥料'))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const periodLabel = dateFrom || dateTo ? `対象期間: ${dateFrom || '指定なし'} 〜 ${dateTo || '指定なし'}` : '対象期間: 全期間';

  // --- Sheet 1: ダッシュボード_集計 ---
  const dashRows = [
    { height: 28, cells: [{ v: `GLOBALG.A.P. 栽培日誌・農薬・肥料 統合ダッシュボード（${state.farmName}）`, s: 1 }, '', '', '', '', ''] },
    { height: 22, cells: [{ v: `出力日時: ${new Date().toLocaleString('ja-JP')} ／ ${periodLabel}`, s: 2 }, '', '', '', '', ''] },
    { cells: [] },
    { cells: [{ v: '栽培記録日数 (日)', s: 3 }, { v: '累計 出荷可能数 (ケース/個)', s: 5 }, { v: '登録資材数 (農薬＋肥料)', s: 4 }, { v: '棚卸差異あり (件)', s: 4 }, { v: 'SDS要確認/未確認 (件)', s: 4 }] },
    { cells: [{ v: stats.logDays, t: 'n', s: 7 }, { v: stats.totalShippable, t: 'n', s: 7 }, { v: stats.totalMaterials, t: 'n', s: 7 }, { v: stats.discrepancyCount, t: 'n', s: 7 }, { v: stats.sdsAlertCount, t: 'n', s: 7 }] },
    { cells: [] },
    { cells: [{ v: '【農薬】区分別 登録数・入出庫サマリー', s: 3 }, '', '', ''] },
    { cells: [{ v: '区分', s: 4 }, { v: '登録剤数', s: 4 }, { v: '入庫回数', s: 4 }, { v: '出庫回数', s: 4 }] },
    ...stats.pesticideByCategory.map((r) => [r.category, { v: r.count, t: 'n', s: 7 }, { v: r.inCount, t: 'n', s: 7 }, { v: r.outCount, t: 'n', s: 7 }]),
    { cells: [{ v: '合計', s: 9 }, { v: stats.pesticideCount, t: 'n', s: 9 }, { v: stats.pesticideByCategory.reduce((s, r) => s + r.inCount, 0), t: 'n', s: 9 }, { v: stats.pesticideByCategory.reduce((s, r) => s + r.outCount, 0), t: 'n', s: 9 }] },
    { cells: [] },
    { cells: [{ v: '【肥料】用途別 登録数・入出庫サマリー', s: 3 }, '', '', ''] },
    { cells: [{ v: '用途', s: 4 }, { v: '登録銘柄数', s: 4 }, { v: '入庫回数', s: 4 }, { v: '出庫回数', s: 4 }] },
    ...stats.fertilizerByPurpose.map((r) => [r.purpose, { v: r.count, t: 'n', s: 7 }, { v: r.inCount, t: 'n', s: 7 }, { v: r.outCount, t: 'n', s: 7 }]),
    { cells: [{ v: '合計', s: 9 }, { v: stats.fertilizerCount, t: 'n', s: 9 }, { v: stats.fertilizerByPurpose.reduce((s, r) => s + r.inCount, 0), t: 'n', s: 9 }, { v: stats.fertilizerByPurpose.reduce((s, r) => s + r.outCount, 0), t: 'n', s: 9 }] },
    { cells: [] },
    { cells: [{ v: '【野菜】品目別 収穫数・調整後廃棄数サマリー', s: 5 }, '', '', '', ''] },
    { cells: [{ v: '品種', s: 5 }, { v: '収穫数', s: 5 }, { v: '調整後廃棄数', s: 5 }, { v: '出荷可能数', s: 5 }, { v: '廃棄率', s: 5 }] },
    ...stats.varietySummary.map((r) => [
      r.variety,
      { v: r.harvest, t: 'n', s: 7 },
      { v: r.discarded, t: 'n', s: 7 },
      { v: r.shippable, t: 'n', s: 7 },
      { v: r.harvest > 0 ? r.discarded / r.harvest : 0, t: 'n', s: 8 }
    ]),
    {
      cells: [
        { v: '合計', s: 10 },
        { v: stats.totalHarvest, t: 'n', s: 10 },
        { v: stats.totalDiscarded, t: 'n', s: 10 },
        { v: stats.totalShippable, t: 'n', s: 10 },
        { v: stats.totalHarvest > 0 ? stats.totalDiscarded / stats.totalHarvest : 0, t: 'n', s: 8 }
      ]
    }
  ];

  // --- Sheet 2: 2-2-1_栽培日誌一覧 ---
  const diaryHeaders = [
    { v: 'No.', s: 4 }, { v: '日付', s: 3 }, { v: '曜日', s: 4 }, { v: '圃場名', s: 3 },
    { v: '野菜品目', s: 3 }, { v: '天気', s: 3 }, { v: '気温(℃)', s: 3 }, { v: '生育ステージ', s: 3 },
    { v: '主な作業内容', s: 3 }, { v: '対象病害虫', s: 3 }, { v: '農薬使用(有無)', s: 3 },
    { v: '使用農薬名(在庫連動)', s: 3 }, { v: '農薬使用量(引落数)', s: 3 }, { v: '収穫前日数確認', s: 3 },
    { v: '肥料使用(有無)', s: 3 }, { v: '使用肥料名(在庫連動)', s: 3 }, { v: '肥料使用量(引落数)', s: 3 },
    { v: '潅水(有無)', s: 3 }, { v: '潅水方法・時間/量', s: 3 },
    { v: '収穫数(ケース/個)', s: 5 }, { v: '調整後廃棄数', s: 5 }, { v: '出荷可能数', s: 5 },
    { v: '廃棄率(%)', s: 5 }, { v: '出荷重量(kg)', s: 5 }, { v: '記録責任者', s: 3 }, { v: '作業詳細・備考', s: 3 }
  ];
  const diaryRows = [
    { height: 28, cells: [{ v: '2-2-1 栽培管理日誌一覧（野菜用：農薬・肥料使用量は在庫台帳へ自動引落）', s: 1 }] },
    { height: 20, cells: [{ v: `${periodLabel} ／ 記録件数: ${logs.length}件`, s: 2 }] },
    { cells: [] },
    { height: 28, cells: diaryHeaders },
    ...logs.map((l, idx) => {
      const h = num(l.harvestBunches);
      const d = num(l.discardedBunches);
      const hasHarvest = l.harvestBunches !== '' && l.harvestBunches !== null && l.harvestBunches !== undefined;
      const shippable = hasHarvest ? Math.max(0, h - d) : '';
      const rate = hasHarvest && h > 0 ? d / h : '';
      const irrText = l.irrigationUsed
        ? [l.irrigationMethod, l.irrigationTimeAmount || (l.irrigationDurationMin ? `${l.irrigationDurationMin}分` : ''), l.irrigationVolumeL ? `${l.irrigationVolumeL}L` : ''].filter(Boolean).join(' ')
        : '';
      return [
        { v: idx + 1, t: 'n', s: 6 },
        l.date || '',
        { v: getDayOfWeekJa(l.date), s: 6 },
        l.field || '',
        l.variety || '',
        l.weather || '',
        l.temperature !== '' ? { v: num(l.temperature), t: 'n', s: 7 } : '',
        l.growthStage || '',
        l.workContent || '',
        l.targetPest || '',
        l.pesticideUsed ? 'あり' : 'なし',
        l.pesticideUsed ? (l.pesticideName || '') : '',
        l.pesticideUsed && l.pesticideAmount !== '' ? { v: num(l.pesticideAmount), t: 'n', s: 7 } : '',
        l.pesticideUsed ? (l.preHarvestIntervalOk ? '確認済' : '未確認') : '',
        l.fertilizerUsed ? 'あり' : 'なし',
        l.fertilizerUsed ? (l.fertilizerName || '') : '',
        l.fertilizerUsed && l.fertilizerAmount !== '' ? { v: num(l.fertilizerAmount), t: 'n', s: 7 } : '',
        l.irrigationUsed ? 'あり' : 'なし',
        irrText,
        hasHarvest ? { v: h, t: 'n', s: 7 } : '',
        l.discardedBunches !== '' ? { v: d, t: 'n', s: 7 } : '',
        shippable !== '' ? { v: shippable, t: 'n', s: 6 } : '',
        rate !== '' ? { v: rate, t: 'n', s: 8 } : '',
        l.shippableWeightKg !== '' ? { v: num(l.shippableWeightKg), t: 'n', s: 7 } : '',
        l.recorder || '',
        l.workDetails || l.harvestNote || ''
      ];
    })
  ];

  // --- Sheet 3: 2-7-1_農薬棚卸台帳 ---
  const pestInvHeaders = [
    'No.', '区分', '農薬及び商品名', '有効成分', '用途', '登録番号', '容量(規格)', '単位',
    '剤型', '保管場所', '購入先', '使用期限', '期首在庫', '累計入庫', '累計出庫(日誌連動)', '現在庫', '実地棚卸数', '棚卸差異'
  ].map((v) => ({ v, s: 4 }));
  const pestInvRows = [
    { height: 28, cells: [{ v: '2-7-1 農薬棚卸台帳（入出庫記録 ＋ 栽培日誌使用量から自動反映）', s: 1 }] },
    { height: 20, cells: [{ v: `登録農薬数: ${pesticides.length}品目`, s: 2 }] },
    { cells: [] },
    { height: 26, cells: pestInvHeaders },
    ...pesticides.map((p) => [
      { v: p.no, t: 'n', s: 6 },
      p.category || '',
      p.name || '',
      p.activeIngredient || '',
      p.purpose || '',
      p.regNumber || '',
      p.capacity !== '' ? { v: num(p.capacity), t: 'n', s: 7 } : '',
      p.unit || '',
      p.formulation || '',
      p.storage || '',
      p.supplier || '',
      p.expiryDate || '',
      { v: p.openingStock, t: 'n', s: 7 },
      { v: p.totalIn, t: 'n', s: 7 },
      { v: p.totalOut, t: 'n', s: 7 },
      { v: p.currentStock, t: 'n', s: 6 },
      p.actualStock !== null && p.actualStock !== '' ? { v: num(p.actualStock), t: 'n', s: 7 } : '',
      p.discrepancy !== null ? { v: p.discrepancy, t: 'n', s: 6 } : ''
    ])
  ];

  // --- Sheet 4: 2-7-2_農薬入出庫記録 ---
  const pestTxHeaders = [
    '記録No.', '日付', '入出庫区分', '農薬名(商品名)', '区分', '登録番号', '有効成分',
    '入出庫数量', '単位', '購入先 / 使用圃場', '使用期限 / 品種', '対象病害虫', '記入者', '備考'
  ].map((v) => ({ v, s: 4 }));
  const pestTxRows = [
    { height: 28, cells: [{ v: '2-7-2 農薬別入出庫記録（GLOBALG.A.P. 審査用）', s: 1 }] },
    { height: 20, cells: [{ v: `${periodLabel} ／ 記録件数: ${pestTxs.length}件`, s: 2 }] },
    { cells: [] },
    { height: 26, cells: pestTxHeaders },
    ...pestTxs.map((t, idx) => {
      const m = pesticides.find((x) => x.id === t.materialId || x.name === t.materialName) || {};
      return [
        { v: idx + 1, t: 'n', s: 6 },
        t.date || '',
        t.actionType || '',
        t.materialName || '',
        m.category || '',
        m.regNumber || '',
        m.activeIngredient || '',
        { v: num(t.quantity), t: 'n', s: 7 },
        t.unit || m.unit || '',
        t.locationOrSupplier || '',
        t.varietyOrExpiry || '',
        t.targetOrGoal || '',
        t.recorder || '',
        t.note || ''
      ];
    })
  ];

  // --- Sheet 5: 2-5-1_肥料棚卸台帳 ---
  const fertInvHeaders = [
    'No.', '肥料名(メーカー名)', '用途', '登録番号', '成分内容(N-P-K等)', '容量(規格)', '単位',
    '保管場所', '購入先', '使用期限', '期首在庫', '累計入庫', '累計出庫(日誌連動)', '現在庫', '実地棚卸数', '棚卸差異'
  ].map((v) => ({ v, s: 4 }));
  const fertInvRows = [
    { height: 28, cells: [{ v: '2-5-1 肥料棚卸台帳（入出庫記録 ＋ 栽培日誌使用量から自動反映）', s: 1 }] },
    { height: 20, cells: [{ v: `登録肥料数: ${fertilizers.length}品目`, s: 2 }] },
    { cells: [] },
    { height: 26, cells: fertInvHeaders },
    ...fertilizers.map((f) => [
      { v: f.no, t: 'n', s: 6 },
      f.name || '',
      f.purpose || '',
      f.regNumber || '',
      f.activeIngredient || '',
      f.capacity !== '' ? { v: num(f.capacity), t: 'n', s: 7 } : '',
      f.unit || '',
      f.storage || '',
      f.supplier || '',
      f.expiryDate || '',
      { v: f.openingStock, t: 'n', s: 7 },
      { v: f.totalIn, t: 'n', s: 7 },
      { v: f.totalOut, t: 'n', s: 7 },
      { v: f.currentStock, t: 'n', s: 6 },
      f.actualStock !== null && f.actualStock !== '' ? { v: num(f.actualStock), t: 'n', s: 7 } : '',
      f.discrepancy !== null ? { v: f.discrepancy, t: 'n', s: 6 } : ''
    ])
  ];

  // --- Sheet 6: 2-5-2_肥料入出庫記録 ---
  const fertTxHeaders = [
    '記録No.', '日付', '入出庫区分', '肥料名(メーカー名)', '用途', '登録番号', '成分内容(N-P-K等)',
    '入出庫数量', '単位', '購入先 / 使用圃場', '使用期限 / 品種', '目的(元肥・追肥等)', '記入者', '現在庫(参考)', '備考'
  ].map((v) => ({ v, s: 4 }));
  const fertTxRows = [
    { height: 28, cells: [{ v: '2-5-2 肥料別入出庫記録（GLOBALG.A.P. 審査用）', s: 1 }] },
    { height: 20, cells: [{ v: `${periodLabel} ／ 記録件数: ${fertTxs.length}件`, s: 2 }] },
    { cells: [] },
    { height: 26, cells: fertTxHeaders },
    ...fertTxs.map((t, idx) => {
      const m = fertilizers.find((x) => x.id === t.materialId || x.name === t.materialName) || {};
      return [
        { v: idx + 1, t: 'n', s: 6 },
        t.date || '',
        t.actionType || '',
        t.materialName || '',
        m.purpose || '',
        m.regNumber || '',
        m.activeIngredient || '',
        { v: num(t.quantity), t: 'n', s: 7 },
        t.unit || m.unit || '',
        t.locationOrSupplier || '',
        t.varietyOrExpiry || '',
        t.targetOrGoal || '',
        t.recorder || '',
        m.currentStock !== undefined ? { v: m.currentStock, t: 'n', s: 6 } : '',
        t.note || ''
      ];
    })
  ];

  // --- Sheet 7: SDS保管管理 ---
  const sdsHeaders = [
    'No.', '資材種別', '区分・用途', '資材名(農薬名・肥料名)', '登録番号', '有効成分 / 成分内容',
    '購入先・メーカー', '現行SDS改訂日', '前回確認日', '次回確認予定(偶数月)', '更新状況', 'SDS保管ファイル / URL'
  ].map((v) => ({ v, s: 4 }));
  const sdsRows = [
    { height: 28, cells: [{ v: '農薬・肥料 SDS（安全データシート）保管・偶数月更新管理', s: 1 }] },
    { height: 20, cells: [{ v: `登録資材合計: ${allInventory.length}件 ／ 要確認・未確認: ${stats.sdsAlertCount}件`, s: 2 }] },
    { cells: [] },
    { height: 26, cells: sdsHeaders },
    ...allInventory.map((m, idx) => [
      { v: idx + 1, t: 'n', s: 6 },
      m.type || '',
      m.type === '農薬' ? (m.category || m.purpose || '') : (m.purpose || ''),
      m.name || '',
      m.regNumber || '',
      m.activeIngredient || '',
      m.supplier || '',
      m.sdsRevisionDate || '',
      m.sdsLastCheckedDate || '',
      m.sds.nextCheckDate || '',
      m.sds.status || '',
      m.sdsUrl || ''
    ])
  ];

  // --- Sheet 8: 選択肢マスタ ---
  const mCols = [
    { label: '圃場名', items: state.masters.fields },
    { label: '野菜品目', items: state.masters.varieties },
    { label: '生育ステージ', items: state.masters.growthStages },
    { label: '主な作業内容', items: state.masters.workContents },
    { label: '対象病害虫/施肥目的', items: state.masters.pestsAndGoals },
    { label: '保管場所', items: state.masters.storages },
    { label: '記入者・責任者', items: state.masters.staff },
    { label: '天気', items: state.masters.weathers },
    { label: '散布・施肥方法', items: state.masters.applicationMethods },
    { label: '潅水方法', items: state.masters.irrigationMethods }
  ];
  const maxMasterLen = Math.max(...mCols.map((c) => c.items.length), 1);
  const masterRows = [
    { height: 26, cells: [{ v: '選択肢マスタ（アプリ設定内容）', s: 1 }] },
    { cells: [] },
    { height: 24, cells: mCols.map((c) => ({ v: c.label, s: 3 })) },
    ...Array.from({ length: maxMasterLen }, (_, r) => mCols.map((c) => c.items[r] || ''))
  ];

  const sheets = [
    {
      name: 'ダッシュボード_集計',
      xml: buildWorksheetXml({
        rows: dashRows,
        colWidths: [24, 20, 20, 18, 22],
        merges: ['A1:E1', 'A2:E2', 'A7:D7', 'A12:D12', 'A17:E17']
      })
    },
    {
      name: '2-2-1_栽培日誌一覧',
      xml: buildWorksheetXml({
        rows: diaryRows,
        colWidths: [6, 12, 6, 15, 18, 10, 9, 16, 18, 16, 10, 22, 12, 12, 10, 22, 12, 10, 20, 11, 12, 12, 10, 12, 13, 28],
        merges: ['A1:Z1', 'A2:Z2'],
        freezeRow: 4
      })
    },
    {
      name: '2-7-1_農薬棚卸台帳',
      xml: buildWorksheetXml({
        rows: pestInvRows,
        colWidths: [6, 13, 24, 24, 12, 13, 10, 8, 12, 12, 22, 12, 10, 10, 14, 10, 11, 10],
        merges: ['A1:R1', 'A2:R2'],
        freezeRow: 4
      })
    },
    {
      name: '2-7-2_農薬入出庫記録',
      xml: buildWorksheetXml({
        rows: pestTxRows,
        colWidths: [8, 12, 10, 24, 13, 13, 24, 10, 8, 22, 16, 16, 14, 24],
        merges: ['A1:N1', 'A2:N2'],
        freezeRow: 4
      })
    },
    {
      name: '2-5-1_肥料棚卸台帳',
      xml: buildWorksheetXml({
        rows: fertInvRows,
        colWidths: [6, 24, 14, 13, 20, 10, 8, 12, 20, 12, 10, 10, 14, 10, 11, 10],
        merges: ['A1:P1', 'A2:P2'],
        freezeRow: 4
      })
    },
    {
      name: '2-5-2_肥料入出庫記録',
      xml: buildWorksheetXml({
        rows: fertTxRows,
        colWidths: [8, 12, 10, 24, 14, 13, 20, 10, 8, 22, 16, 16, 14, 12, 24],
        merges: ['A1:O1', 'A2:O2'],
        freezeRow: 4
      })
    },
    {
      name: 'SDS保管管理',
      xml: buildWorksheetXml({
        rows: sdsRows,
        colWidths: [6, 10, 14, 24, 13, 24, 22, 13, 13, 15, 16, 30],
        merges: ['A1:L1', 'A2:L2'],
        freezeRow: 4
      })
    },
    {
      name: '選択肢マスタ',
      xml: buildWorksheetXml({
        rows: masterRows,
        colWidths: mCols.map(() => 20),
        merges: ['A1:J1'],
        freezeRow: 3
      })
    }
  ];

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const entries = [
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: buildStylesXml() },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: s.xml }))
  ];

  return buildZip(entries);
}

/**
 * ファイルをダウンロード（またはiOS対応共有）
 */
export function triggerDownload(data, fileName, mimeType) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * UTF-8 BOM付き CSV エクスポート（Excel文字化け防止）
 */
export function exportCsv(headers, rows, fileName) {
  const esc = (v) => {
    const s = String(v ?? '');
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
  triggerDownload(csv, fileName, 'text/csv;charset=utf-8');
}
