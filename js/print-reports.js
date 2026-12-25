/**
 * GLOBALG.A.P. 審査提出用 A4 印刷 / PDF レポート生成モジュール
 * iPhone Safari では印刷ダイアログからピンチアウトしてそのままPDF保存・AirPrint可能
 */
import { getDayOfWeekJa, num } from './store.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function printHtml(html) {
  const area = document.getElementById('print-area');
  area.innerHTML = html;
  window.print();
}

export function renderDailyLogPrintHtml(log, farmName = '野菜部門') {
  const h = num(log.harvestBunches);
  const d = num(log.discardedBunches);
  const hasH = log.harvestBunches !== '' && log.harvestBunches !== null && log.harvestBunches !== undefined;
  const shippable = hasH ? Math.max(0, h - d) : '';
  const rate = hasH && h > 0 ? `${((d / h) * 100).toFixed(1)}%` : '';

  return `
    <div class="print-page">
      <div class="print-header">
        <h1>2-2-1 栽培管理日誌（野菜専用・1日1頁様式）</h1>
        <div class="meta">部門: ${esc(farmName)} ／ 管理番号: 2-2-1</div>
      </div>

      <div class="print-section-title">基本情報・気象・生育ステージ</div>
      <table class="print-table">
        <tr>
          <th style="width:14%">日付</th><td style="width:16%">${esc(log.date)}</td>
          <th style="width:10%">曜日</th><td class="center" style="width:10%">${esc(getDayOfWeekJa(log.date))}</td>
          <th style="width:12%">天気</th><td style="width:13%">${esc(log.weather)}</td>
          <th style="width:13%">気温 (℃)</th><td class="num" style="width:12%">${esc(log.temperature)}</td>
        </tr>
        <tr>
          <th>圃場名</th><td>${esc(log.field)}</td>
          <th>部門</th><td>野菜</td>
          <th>品目</th><td>${esc(log.variety)}</td>
          <th>作付面積 (a)</th><td class="num">${esc(log.areaA)}</td>
        </tr>
        <tr>
          <th>生育ステージ</th><td>${esc(log.growthStage)}</td>
          <th>作業時間</th><td>${esc(log.workHours)}</td>
          <th>作業者数</th><td class="num">${esc(log.workerCount)}</td>
          <th>記録責任者</th><td>${esc(log.recorder)}</td>
        </tr>
        <tr>
          <th>主な作業内容</th><td colspan="3">${esc(log.workContent)}</td>
          <th>確認者/指導者</th><td colspan="3">${esc(log.checker)}</td>
        </tr>
        <tr>
          <th>作業詳細・生育状況</th>
          <td colspan="7" style="min-height:40px;white-space:pre-wrap;">${esc(log.workDetails || '—')}</td>
        </tr>
      </table>

      <div class="print-section-title">① 農薬使用の記録</div>
      <table class="print-table">
        <thead>
          <tr>
            <th>使用有無</th><th>農薬名（商品名）</th><th>希釈倍率 / 使用量</th><th>散布量 (L)</th>
            <th>対象病害虫</th><th>散布方法</th><th>収穫前日数確認</th><th>備考</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="center">${log.pesticideUsed ? 'あり' : 'なし'}</td>
            <td>${log.pesticideUsed ? esc(log.pesticideName) : '—'}</td>
            <td>${log.pesticideUsed ? esc([log.pesticideDilution, log.pesticideAmount ? `${log.pesticideAmount}${log.pesticideUnit || ''}` : ''].filter(Boolean).join(' / ')) : '—'}</td>
            <td class="num">${log.pesticideUsed ? esc(log.pesticideSprayVolumeL) : '—'}</td>
            <td>${log.pesticideUsed ? esc(log.targetPest) : '—'}</td>
            <td>${log.pesticideUsed ? esc(log.pesticideMethod) : '—'}</td>
            <td class="center">${log.pesticideUsed ? (log.preHarvestIntervalOk ? '確認済' : '未確認') : '—'}</td>
            <td>${log.pesticideUsed ? esc(log.pesticideNote) : ''}</td>
          </tr>
        </tbody>
      </table>

      <div class="print-section-title">② 肥料使用の記録</div>
      <table class="print-table">
        <thead>
          <tr>
            <th>使用有無</th><th>施肥区分</th><th>肥料名（銘柄）</th><th>施肥量</th><th>単位</th><th>施肥方法</th><th>備考</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="center">${log.fertilizerUsed ? 'あり' : 'なし'}</td>
            <td>${log.fertilizerUsed ? esc(log.fertilizerType) : '—'}</td>
            <td>${log.fertilizerUsed ? esc(log.fertilizerName) : '—'}</td>
            <td class="num">${log.fertilizerUsed ? esc(log.fertilizerAmount) : '—'}</td>
            <td class="center">${log.fertilizerUsed ? esc(log.fertilizerUnit) : '—'}</td>
            <td>${log.fertilizerUsed ? esc(log.fertilizerMethod) : '—'}</td>
            <td>${log.fertilizerUsed ? esc(log.fertilizerNote) : ''}</td>
          </tr>
        </tbody>
      </table>

      <div class="print-section-title">③ 潅水の記録</div>
      <table class="print-table">
        <thead>
          <tr>
            <th>潅水有無</th><th>潅水方法</th><th>開始〜終了時刻</th><th>潅水時間 (分)</th><th>潅水量 (L)</th><th>液肥混入</th><th>備考</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="center">${log.irrigationUsed ? 'あり' : 'なし'}</td>
            <td>${log.irrigationUsed ? esc(log.irrigationMethod) : '—'}</td>
            <td>${log.irrigationUsed ? esc(log.irrigationTimeRange) : '—'}</td>
            <td class="num">${log.irrigationUsed ? esc(log.irrigationDurationMin) : '—'}</td>
            <td class="num">${log.irrigationUsed ? esc(log.irrigationVolumeL) : '—'}</td>
            <td class="center">${log.irrigationUsed ? (log.fertigation ? 'あり' : 'なし') : '—'}</td>
            <td>${log.irrigationUsed ? esc(log.irrigationTimeAmount) : ''}</td>
          </tr>
        </tbody>
      </table>

      <div class="print-section-title grape">④ 収穫量の記録（野菜用）</div>
      <table class="print-table">
        <thead>
          <tr>
            <th class="grape-th">品種 / 圃場</th>
            <th class="grape-th">収穫数 (ケース/個)</th>
            <th class="grape-th">調整後廃棄数</th>
            <th class="grape-th">出荷可能数</th>
            <th class="grape-th">廃棄率 (%)</th>
            <th class="grape-th">出荷重量 (kg)</th>
            <th class="grape-th">廃棄理由・品質備考</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${esc(log.variety)} / ${esc(log.field)}</td>
            <td class="num">${hasH ? h : '—'}</td>
            <td class="num">${log.discardedBunches !== '' ? d : '—'}</td>
            <td class="num"><strong>${shippable !== '' ? shippable : '—'}</strong></td>
            <td class="num">${rate || '—'}</td>
            <td class="num">${esc(log.shippableWeightKg || '—')}</td>
            <td>${esc(log.harvestNote)}</td>
          </tr>
        </tbody>
      </table>

      <div class="print-footer">
        <span>出力日時: ${new Date().toLocaleString('ja-JP')}</span>
        <span>GLOBALG.A.P. 栽培管理日誌 (2-2-1)</span>
      </div>
    </div>
  `;
}

export function printSingleDailyLog(log, farmName) {
  printHtml(renderDailyLogPrintHtml(log, farmName));
}

function buildDiaryListSection(store, dateFrom, dateTo) {
  const logs = store.state.cultivationLogs
    .filter((l) => (!dateFrom || l.date >= dateFrom) && (!dateTo || l.date <= dateTo))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const rows = logs.length
    ? logs.map((l, i) => {
        const h = num(l.harvestBunches);
        const d = num(l.discardedBunches);
        const hasH = l.harvestBunches !== '' && l.harvestBunches !== null && l.harvestBunches !== undefined;
        return `
          <tr>
            <td class="center">${i + 1}</td>
            <td>${esc(l.date)}(${esc(getDayOfWeekJa(l.date))})</td>
            <td>${esc(l.field)}</td>
            <td>${esc(l.variety)}</td>
            <td>${esc(l.growthStage)}</td>
            <td>${esc(l.workContent)}</td>
            <td>${l.pesticideUsed ? `${esc(l.pesticideName)} (${esc(l.pesticideAmount)})` : '—'}</td>
            <td>${l.fertilizerUsed ? `${esc(l.fertilizerName)} (${esc(l.fertilizerAmount)})` : '—'}</td>
            <td class="num">${hasH ? `${Math.max(0, h - d)}` : '—'}</td>
            <td>${esc(l.recorder)}</td>
          </tr>
        `;
      }).join('')
    : '<tr><td colspan="10" class="center">該当期間の記録はありません</td></tr>';

  return `
    <div class="print-page">
      <div class="print-header">
        <h1>2-2-1 栽培管理日誌一覧（GLOBALG.A.P. 審査資料）</h1>
        <div class="meta">部門: ${esc(store.state.farmName)} ／ 期間: ${esc(dateFrom || '全期間')} 〜 ${esc(dateTo || '現在')}</div>
      </div>
      <table class="print-table">
        <thead>
          <tr>
            <th>No.</th><th>日付</th><th>圃場名</th><th>品目</th><th>生育ステージ</th>
            <th>主な作業内容</th><th>農薬使用</th><th>肥料使用</th><th>出荷可能数</th><th>責任者</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="print-footer">
        <span>出力日時: ${new Date().toLocaleString('ja-JP')}</span>
        <span>計 ${logs.length} 件</span>
      </div>
    </div>
  `;
}

function buildInventorySection(store, type) {
  const code = type === '農薬' ? '2-7-1 / 2-7-2' : '2-5-1 / 2-5-2';
  const ledger = store.getInventoryLedger(type);
  const txs = store.state.stockTransactions
    .filter((t) => t.materialType === type)
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const invRows = ledger.length
    ? ledger.map((m) => `
        <tr>
          <td class="center">${m.no}</td>
          <td>${esc(type === '農薬' ? m.category : m.purpose)}</td>
          <td>${esc(m.name)}</td>
          <td>${esc(m.regNumber)}</td>
          <td>${esc(m.activeIngredient)}</td>
          <td>${esc(m.storage)}</td>
          <td class="num">${m.openingStock}</td>
          <td class="num">${m.totalIn}</td>
          <td class="num">${m.totalOut}</td>
          <td class="num"><strong>${m.currentStock}</strong> ${esc(m.unit)}</td>
          <td class="num">${m.actualStock !== null && m.actualStock !== '' ? m.actualStock : '—'}</td>
          <td class="num">${m.discrepancy !== null ? m.discrepancy : '—'}</td>
        </tr>
      `).join('')
    : '<tr><td colspan="12" class="center">登録データなし</td></tr>';

  const txRows = txs.length
    ? txs.map((t, i) => `
        <tr>
          <td class="center">${i + 1}</td>
          <td>${esc(t.date)}</td>
          <td class="center">${esc(t.actionType)}</td>
          <td>${esc(t.materialName)}</td>
          <td class="num">${num(t.quantity)} ${esc(t.unit)}</td>
          <td>${esc(t.locationOrSupplier)}</td>
          <td>${esc(t.targetOrGoal)}</td>
          <td>${esc(t.recorder)}</td>
          <td>${esc(t.note)}</td>
        </tr>
      `).join('')
    : '<tr><td colspan="9" class="center">入出庫履歴なし</td></tr>';

  return `
    <div class="print-page">
      <div class="print-header">
        <h1>${code} ${type}棚卸台帳・入出庫記録（GLOBALG.A.P. 審査資料）</h1>
        <div class="meta">部門: ${esc(store.state.farmName)}</div>
      </div>

      <div class="print-section-title">${type}棚卸台帳（栽培日誌使用量 自動連動）</div>
      <table class="print-table">
        <thead>
          <tr>
            <th>No.</th><th>${type === '農薬' ? '区分' : '用途'}</th><th>商品名</th><th>登録番号</th>
            <th>有効成分/成分</th><th>保管場所</th><th>期首</th><th>累計入庫</th><th>累計出庫</th>
            <th>現在庫</th><th>実地棚卸</th><th>差異</th>
          </tr>
        </thead>
        <tbody>${invRows}</tbody>
      </table>

      <div class="print-section-title">${type}入出庫記録</div>
      <table class="print-table">
        <thead>
          <tr>
            <th>No.</th><th>日付</th><th>区分</th><th>商品名</th><th>数量</th>
            <th>購入先/圃場</th><th>病害虫/目的</th><th>記入者</th><th>備考</th>
          </tr>
        </thead>
        <tbody>${txRows}</tbody>
      </table>

      <div class="print-footer">
        <span>出力日時: ${new Date().toLocaleString('ja-JP')}</span>
        <span>${code} ${type}管理台帳</span>
      </div>
    </div>
  `;
}

function buildSdsSection(store) {
  const all = [...store.getInventoryLedger('農薬'), ...store.getInventoryLedger('肥料')];
  const rows = all.length
    ? all.map((m, i) => `
        <tr>
          <td class="center">${i + 1}</td>
          <td class="center">${esc(m.type)}</td>
          <td>${esc(m.name)}</td>
          <td>${esc(m.regNumber)}</td>
          <td>${esc(m.supplier)}</td>
          <td class="center">${esc(m.sdsRevisionDate || '—')}</td>
          <td class="center">${esc(m.sdsLastCheckedDate || '—')}</td>
          <td class="center">${esc(m.sds.nextCheckDate || '—')}</td>
          <td class="center">${esc(m.sds.status)}</td>
          <td>${esc(m.sdsUrl || '')}</td>
        </tr>
      `).join('')
    : '<tr><td colspan="10" class="center">登録資材なし</td></tr>';

  return `
    <div class="print-page">
      <div class="print-header">
        <h1>SDS（安全データシート）保管・偶数月更新管理台帳</h1>
        <div class="meta">部門: ${esc(store.state.farmName)}</div>
      </div>
      <table class="print-table">
        <thead>
          <tr>
            <th>No.</th><th>種別</th><th>資材名</th><th>登録番号</th><th>購入先・メーカー</th>
            <th>SDS改訂日</th><th>前回確認日</th><th>次回確認(偶数月)</th><th>更新状況</th><th>保管場所/URL</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="print-footer">
        <span>出力日時: ${new Date().toLocaleString('ja-JP')}</span>
        <span>SDS保管管理台帳</span>
      </div>
    </div>
  `;
}

export function printAuditPackage(store, reportType = 'all', { dateFrom = '', dateTo = '' } = {}) {
  const parts = [];
  if (reportType === 'all' || reportType === 'diary') parts.push(buildDiaryListSection(store, dateFrom, dateTo));
  if (reportType === 'all' || reportType === 'pesticide') parts.push(buildInventorySection(store, '農薬'));
  if (reportType === 'all' || reportType === 'fertilizer') parts.push(buildInventorySection(store, '肥料'));
  if (reportType === 'all' || reportType === 'sds') parts.push(buildSdsSection(store));
  printHtml(parts.join(''));
}
