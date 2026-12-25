import { store, getDayOfWeekJa, todayISO, num } from './store.js';
import { generateGlobalGapXlsx, triggerDownload, exportCsv } from './xlsx-export.js';
import { printSingleDailyLog, printAuditPackage } from './print-reports.js';
import {
  getGeminiApiKey,
  setGeminiApiKey,
  prepareImagesFromFile,
  analyzeMaterialLabel
} from './ai-scanner.js';

// --- App UI State ---
const ui = {
  tab: 'dashboard',
  diarySearch: '',
  diaryField: '',
  diaryVariety: '',
  invSubTab: '農薬', // '農薬' | '肥料' | '履歴'
  invSearch: '',
  sdsFilter: 'all', // 'all' | 'alert' | 'ok'
  exportDateFrom: '',
  exportDateTo: ''
};

// --- Helpers ---
function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function optionsHtml(list, selected = '', includeEmpty = true, emptyLabel = '選択してください') {
  const opts = [];
  if (includeEmpty) {
    opts.push(`<option value="">${esc(emptyLabel)}</option>`);
  }
  const seen = new Set();
  (list || []).forEach((item) => {
    seen.add(item);
    opts.push(`<option value="${esc(item)}" ${item === selected ? 'selected' : ''}>${esc(item)}</option>`);
  });
  if (selected && !seen.has(selected)) {
    opts.push(`<option value="${esc(selected)}" selected>${esc(selected)}</option>`);
  }
  return opts.join('');
}

function openModal(html) {
  const backdrop = document.getElementById('modal-backdrop');
  const sheet = document.getElementById('modal-sheet');
  sheet.innerHTML = html;
  backdrop.classList.remove('hidden');
  backdrop.setAttribute('aria-hidden', 'false');
}

function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  backdrop.classList.add('hidden');
  backdrop.setAttribute('aria-hidden', 'true');
}

// Close modal on backdrop click
document.getElementById('modal-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
});

// Resize uploaded image to keep localStorage lightweight on iPhone
function resizeImageFile(file, maxWidth = 640, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('画像形式が非対応です'));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Voice dictation helper (iOS Safari / Chrome Web Speech API)
function startVoiceInput(targetInputEl, btnEl) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast('このブラウザは音声認識に未対応です（iPhoneキーボードのマイクも利用できます）');
    return;
  }
  const rec = new SpeechRec();
  rec.lang = 'ja-JP';
  rec.interimResults = false;
  btnEl.classList.add('recording');
  btnEl.textContent = '録音中...';

  rec.onresult = (event) => {
    const text = event.results[0][0].transcript;
    targetInputEl.value = targetInputEl.value ? `${targetInputEl.value} ${text}` : text;
    targetInputEl.dispatchEvent(new Event('input'));
    showToast('音声を入力しました');
  };
  rec.onerror = () => {
    showToast('音声認識を終了しました');
  };
  rec.onend = () => {
    btnEl.classList.remove('recording');
    btnEl.textContent = '🎤 音声入力';
  };
  rec.start();
}

// =========================================================
// RENDERING
// =========================================================

function renderHeader() {
  const titleEl = document.getElementById('header-title');
  const subEl = document.getElementById('header-subtitle');
  const actionsEl = document.getElementById('header-actions');
  const fab = document.getElementById('fab-btn');

  const meta = {
    dashboard: { title: '野菜GGAP管理', sub: `GLOBALG.A.P. ${store.state.farmName}`, fab: false },
    diary: { title: '2-2-1 栽培日誌', sub: '農薬・肥料使用量は在庫へ自動連動', fab: true },
    inventory: { title: '農薬・肥料 在庫台帳', sub: '2-7 農薬 / 2-5 肥料 ワンストップ管理', fab: true },
    sds: { title: 'SDS 保管管理', sub: '安全データシート 偶数月更新チェック', fab: false },
    export: { title: '審査資料出力・設定', sub: 'Excel (.xlsx) / A4 PDF / マスタ管理', fab: false }
  }[ui.tab];

  titleEl.textContent = meta.title;
  subEl.textContent = meta.sub;

  if (ui.tab === 'dashboard') {
    actionsEl.innerHTML = `<button type="button" class="header-pill-btn" id="hdr-excel-btn">⬇ 審査Excel</button>`;
    document.getElementById('hdr-excel-btn').onclick = () => runExcelExport();
  } else if (ui.tab === 'diary') {
    actionsEl.innerHTML = `<button type="button" class="header-pill-btn" id="hdr-add-diary">＋ 日誌追加</button>`;
    document.getElementById('hdr-add-diary').onclick = () => openDiaryModal();
  } else if (ui.tab === 'inventory') {
    actionsEl.innerHTML = `<button type="button" class="header-pill-btn" id="hdr-scan-mat">📷 写真読取</button>`;
    document.getElementById('hdr-scan-mat').onclick = () => openOneStopModal({ materialType: ui.invSubTab === '肥料' ? '肥料' : '農薬', actionType: '新規登録', autoTriggerScan: true });
  } else {
    actionsEl.innerHTML = '';
  }

  fab.classList.toggle('hidden', !meta.fab);
  fab.onclick = () => {
    if (ui.tab === 'diary') openDiaryModal();
    if (ui.tab === 'inventory') {
      openOneStopModal({
        materialType: ui.invSubTab === '肥料' ? '肥料' : '農薬',
        actionType: '新規登録'
      });
    }
  };

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === ui.tab);
  });
}

function renderDashboard() {
  const stats = store.getDashboardStats();
  const recentLogs = store.state.cultivationLogs.slice(0, 3);

  const alerts = [];
  if (stats.discrepancyCount > 0) {
    alerts.push(`
      <div class="alert-banner danger">
        <span>⚠ 棚卸差異が <strong>${stats.discrepancyCount}件</strong> あります（審査前に確認）</span>
        <button type="button" class="btn btn-sm btn-danger" data-jump="inventory">確認</button>
      </div>
    `);
  }
  if (stats.sdsAlertCount > 0) {
    alerts.push(`
      <div class="alert-banner warn">
        <span>📋 SDS 未確認／偶数月要確認が <strong>${stats.sdsAlertCount}件</strong> あります</span>
        <button type="button" class="btn btn-sm btn-outline" data-jump="sds">確認</button>
      </div>
    `);
  }
  if (alerts.length === 0) {
    alerts.push(`
      <div class="alert-banner ok">
        <span>✅ 棚卸差異なし・全資材のSDS確認済みです</span>
      </div>
    `);
  }

  const varietyRows = stats.varietySummary
    .map((v) => {
      const rate = v.harvest > 0 ? `${((v.discarded / v.harvest) * 100).toFixed(1)}%` : '0.0%';
      return `
        <tr>
          <td><strong>${esc(v.variety)}</strong></td>
          <td class="num">${v.harvest.toLocaleString()}</td>
          <td class="num">${v.discarded.toLocaleString()}</td>
          <td class="num"><strong>${v.shippable.toLocaleString()}</strong></td>
          <td class="num">${rate}</td>
        </tr>
      `;
    }).join('');

  const recentHtml = recentLogs.length
    ? recentLogs.map((l) => `
        <div class="record-card" style="padding:11px 13px;">
          <div class="record-top">
            <div>
              <div class="record-date">${esc(l.date)} (${esc(getDayOfWeekJa(l.date))})</div>
              <div class="record-title" style="font-size:14.5px;">${esc(l.workContent || '作業記録')}</div>
            </div>
            <span class="badge badge-grape">${esc(l.variety || '未選択')}</span>
          </div>
          <div class="record-meta" style="margin-bottom:0;">
            ${l.field ? `<span class="badge badge-green">${esc(l.field)}</span>` : ''}
            ${l.growthStage ? `<span class="badge badge-gray">${esc(l.growthStage)}</span>` : ''}
            ${l.pesticideUsed ? `<span class="badge badge-warn">農薬: ${esc(l.pesticideName)}</span>` : ''}
            ${l.fertilizerUsed ? `<span class="badge badge-ok">肥料: ${esc(l.fertilizerName)}</span>` : ''}
          </div>
        </div>
      `).join('')
    : '<div class="empty-state">まだ栽培日誌がありません</div>';

  return `
    <div class="quick-grid">
      <button type="button" class="quick-btn" id="qa-diary">
        <span class="quick-ico">📝</span>
        <span>日誌を書く</span>
      </button>
      <button type="button" class="quick-btn grape" id="qa-onestop">
        <span class="quick-ico">📷</span>
        <span>写真で登録</span>
      </button>
      <button type="button" class="quick-btn" id="qa-export">
        <span class="quick-ico">📊</span>
        <span>審査Excel</span>
      </button>
    </div>

    ${alerts.join('')}

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">栽培記録日数 (2-2-1)</div>
        <div class="kpi-value">${stats.logDays}<span class="kpi-unit">日</span></div>
        <div class="kpi-sub">累計 ${stats.totalLogCount} 件の記録</div>
      </div>
      <div class="kpi-card grape">
        <div class="kpi-label">累計 出荷可能数</div>
        <div class="kpi-value">${stats.totalShippable.toLocaleString()}<span class="kpi-unit">ケース/個</span></div>
        <div class="kpi-sub">廃棄率 ${stats.overallDiscardRate.toFixed(1)}% / ${stats.totalShippableWeight}kg</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">登録資材数 (農薬＋肥料)</div>
        <div class="kpi-value">${stats.totalMaterials}<span class="kpi-unit">品目</span></div>
        <div class="kpi-sub">農薬 ${stats.pesticideCount} / 肥料 ${stats.fertilizerCount}</div>
      </div>
      <div class="kpi-card ${stats.discrepancyCount > 0 ? 'danger' : (stats.sdsAlertCount > 0 ? 'warn' : '')}">
        <div class="kpi-label">審査チェック項目</div>
        <div class="kpi-value">${stats.discrepancyCount + stats.sdsAlertCount}<span class="kpi-unit">件</span></div>
        <div class="kpi-sub">棚卸差異 ${stats.discrepancyCount} / SDS要確認 ${stats.sdsAlertCount}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title grape">🥬 品目別 収穫・廃棄サマリー</h2>
      </div>
      <table class="mini-table">
        <thead>
          <tr><th>品目</th><th class="num">収穫</th><th class="num">廃棄</th><th class="num">出荷可</th><th class="num">廃棄率</th></tr>
        </thead>
        <tbody>${varietyRows}</tbody>
      </table>
    </div>

    <div class="section-label">
      <span>最近の栽培日誌</span>
      <button type="button" class="btn btn-sm btn-outline" data-jump="diary">すべて見る</button>
    </div>
    ${recentHtml}
  `;
}

function bindDashboardEvents() {
  document.getElementById('qa-diary').onclick = () => openDiaryModal();
  document.getElementById('qa-onestop').onclick = () => openOneStopModal({ materialType: '農薬', actionType: '新規登録' });
  document.getElementById('qa-export').onclick = () => runExcelExport();
  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.jump);
  });
}

function renderDiary() {
  const m = store.state.masters;
  const filtered = store.state.cultivationLogs.filter((l) => {
    if (ui.diaryField && l.field !== ui.diaryField) return false;
    if (ui.diaryVariety && l.variety !== ui.diaryVariety) return false;
    if (ui.diarySearch) {
      const q = ui.diarySearch.toLowerCase();
      const hay = [l.date, l.field, l.variety, l.workContent, l.pesticideName, l.fertilizerName, l.targetPest, l.workDetails, l.recorder]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const listHtml = filtered.length
    ? filtered.map((l) => {
        const h = num(l.harvestBunches);
        const d = num(l.discardedBunches);
        const hasH = l.harvestBunches !== '' && l.harvestBunches !== null && l.harvestBunches !== undefined;
        const shippable = hasH ? Math.max(0, h - d) : null;
        const rate = hasH && h > 0 ? ((d / h) * 100).toFixed(1) : null;

        return `
          <div class="record-card">
            <div class="record-top">
              <div>
                <div class="record-date">${esc(l.date)} (${esc(getDayOfWeekJa(l.date))}) ${l.weather ? `・ ${esc(l.weather)}` : ''} ${l.temperature !== '' ? `${esc(l.temperature)}℃` : ''}</div>
                <div class="record-title">${esc(l.workContent || '作業記録')}</div>
              </div>
              <span class="badge badge-grape">${esc(l.variety || '品目未設定')}</span>
            </div>

            <div class="record-meta">
              ${l.field ? `<span class="badge badge-green">📍 ${esc(l.field)}</span>` : ''}
              ${l.growthStage ? `<span class="badge badge-gray">${esc(l.growthStage)}</span>` : ''}
              ${l.targetPest ? `<span class="badge badge-warn">対象: ${esc(l.targetPest)}</span>` : ''}
              ${l.recorder ? `<span class="badge badge-gray">担当: ${esc(l.recorder)}</span>` : ''}
            </div>

            ${(l.pesticideUsed || l.fertilizerUsed || l.irrigationUsed || hasH) ? `
              <div class="record-detail-grid">
                ${l.pesticideUsed ? `
                  <div>
                    <div class="k">農薬使用 (在庫自動引落)</div>
                    <div class="v">${esc(l.pesticideName)} ${l.pesticideAmount ? `/ ${esc(l.pesticideAmount)}${esc(l.pesticideUnit || '')}` : ''}</div>
                  </div>
                ` : ''}
                ${l.fertilizerUsed ? `
                  <div>
                    <div class="k">肥料使用 (在庫自動引落)</div>
                    <div class="v">${esc(l.fertilizerName)} ${l.fertilizerAmount ? `/ ${esc(l.fertilizerAmount)}${esc(l.fertilizerUnit || '')}` : ''}</div>
                  </div>
                ` : ''}
                ${l.irrigationUsed ? `
                  <div>
                    <div class="k">潅水</div>
                    <div class="v">${esc(l.irrigationMethod || 'あり')} ${esc(l.irrigationTimeAmount || '')}</div>
                  </div>
                ` : ''}
                ${hasH ? `
                  <div>
                    <div class="k">収穫 / 出荷可能</div>
                    <div class="v">${h} → ${shippable} (廃棄${rate ?? '0.0'}%)</div>
                  </div>
                ` : ''}
              </div>
            ` : ''}

            ${l.workDetails ? `<div style="font-size:13px;color:var(--text-muted);margin-bottom:8px;white-space:pre-wrap;">${esc(l.workDetails)}</div>` : ''}

            <div class="record-actions">
              <button type="button" class="btn btn-sm btn-outline" data-print-log="${esc(l.id)}">🖨 1日様式PDF</button>
              <button type="button" class="btn btn-sm btn-secondary" data-edit-log="${esc(l.id)}">編集</button>
              <button type="button" class="btn btn-sm btn-danger" data-del-log="${esc(l.id)}">削除</button>
            </div>
          </div>
        `;
      }).join('')
    : '<div class="empty-state">該当する栽培日誌がありません。<br/>右下の「＋」ボタンから今日の記録を追加できます。</div>';

  return `
    <div class="filter-bar">
      <input type="search" id="diary-search" placeholder="作業・農薬・メモを検索" value="${esc(ui.diarySearch)}" />
      <select id="diary-field" aria-label="圃場フィルタ">
        ${optionsHtml(m.fields, ui.diaryField, true, '全圃場')}
      </select>
      <select id="diary-variety" aria-label="品種フィルタ">
        ${optionsHtml(m.varieties, ui.diaryVariety, true, '全品目')}
      </select>
    </div>
    <div class="section-label">
      <span>栽培管理日誌一覧（${filtered.length}件）</span>
    </div>
    ${listHtml}
  `;
}

function bindDiaryEvents() {
  document.getElementById('diary-search').oninput = (e) => {
    ui.diarySearch = e.target.value;
    renderCurrentTabOnly();
  };
  document.getElementById('diary-field').onchange = (e) => {
    ui.diaryField = e.target.value;
    renderCurrentTabOnly();
  };
  document.getElementById('diary-variety').onchange = (e) => {
    ui.diaryVariety = e.target.value;
    renderCurrentTabOnly();
  };
  document.querySelectorAll('[data-edit-log]').forEach((btn) => {
    btn.onclick = () => {
      const log = store.state.cultivationLogs.find((x) => x.id === btn.dataset.editLog);
      if (log) openDiaryModal(log);
    };
  });
  document.querySelectorAll('[data-print-log]').forEach((btn) => {
    btn.onclick = () => {
      const log = store.state.cultivationLogs.find((x) => x.id === btn.dataset.printLog);
      if (log) printSingleDailyLog(log, store.state.farmName);
    };
  });
  document.querySelectorAll('[data-del-log]').forEach((btn) => {
    btn.onclick = () => {
      if (confirm('この栽培日誌を削除しますか？（農薬・肥料の使用量引落も自動で戻ります）')) {
        store.deleteCultivationLog(btn.dataset.delLog);
        showToast('栽培日誌を削除しました');
      }
    };
  });
}

function renderInventory() {
  const segmented = `
    <div class="segmented">
      <button type="button" class="seg-btn ${ui.invSubTab === '農薬' ? 'active' : ''}" data-inv-sub="農薬">農薬 (2-7-1)</button>
      <button type="button" class="seg-btn ${ui.invSubTab === '肥料' ? 'active' : ''}" data-inv-sub="肥料">肥料 (2-5-1)</button>
      <button type="button" class="seg-btn ${ui.invSubTab === '履歴' ? 'active' : ''}" data-inv-sub="履歴">入出庫履歴</button>
    </div>
  `;

  if (ui.invSubTab === '履歴') {
    const txs = store.state.stockTransactions.filter((t) => {
      if (!ui.invSearch) return true;
      return `${t.date} ${t.materialName} ${t.actionType} ${t.locationOrSupplier} ${t.note}`.toLowerCase().includes(ui.invSearch.toLowerCase());
    });
    const txHtml = txs.length
      ? txs.map((t) => {
          const tone = t.actionType === '入庫' ? 'badge-ok' : (t.actionType === '廃棄' ? 'badge-danger' : 'badge-warn');
          return `
            <div class="record-card">
              <div class="record-top">
                <div>
                  <div class="record-date">${esc(t.date)} ・ ${esc(t.materialType)}</div>
                  <div class="record-title">${esc(t.materialName)}</div>
                </div>
                <span class="badge ${tone}">${esc(t.actionType)} ${num(t.quantity)} ${esc(t.unit)}</span>
              </div>
              <div class="record-meta">
                ${t.locationOrSupplier ? `<span class="badge badge-gray">${esc(t.locationOrSupplier)}</span>` : ''}
                ${t.targetOrGoal ? `<span class="badge badge-gray">${esc(t.targetOrGoal)}</span>` : ''}
                ${t.recorder ? `<span class="badge badge-gray">記入: ${esc(t.recorder)}</span>` : ''}
              </div>
              ${t.note ? `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:6px;">${esc(t.note)}</div>` : ''}
              <div class="record-actions">
                <button type="button" class="btn btn-sm btn-danger" data-del-tx="${esc(t.id)}">履歴削除</button>
              </div>
            </div>
          `;
        }).join('')
      : '<div class="empty-state">入出庫履歴はありません</div>';

    return `
      ${segmented}
      <div class="filter-bar">
        <input type="search" id="inv-search" placeholder="資材名・区分・備考で検索" value="${esc(ui.invSearch)}" />
      </div>
      ${txHtml}
    `;
  }

  const type = ui.invSubTab;
  const ledger = store.getInventoryLedger(type).filter((item) => {
    if (!ui.invSearch) return true;
    return `${item.name} ${item.category} ${item.purpose} ${item.activeIngredient} ${item.regNumber} ${item.storage}`.toLowerCase().includes(ui.invSearch.toLowerCase());
  });

  const cardsHtml = ledger.length
    ? ledger.map((item) => {
        const hasDiff = item.discrepancy !== null && Math.abs(item.discrepancy) > 0.0001;
        return `
          <div class="record-card">
            <div class="record-top">
              <div style="display:flex;gap:10px;min-width:0;">
                ${item.photoDataUrl ? `<img src="${item.photoDataUrl}" alt="" class="photo-thumb" />` : ''}
                <div style="min-width:0;">
                  <div class="record-meta" style="margin-bottom:4px;">
                    <span class="badge badge-green">${esc(type === '農薬' ? (item.category || '農薬') : (item.purpose || '肥料'))}</span>
                    ${item.regNumber ? `<span class="badge badge-gray">${esc(item.regNumber)}</span>` : ''}
                    ${hasDiff ? `<span class="badge badge-danger">棚卸差異 ${item.discrepancy > 0 ? '+' : ''}${item.discrepancy}</span>` : ''}
                  </div>
                  <div class="record-title">${esc(item.name)}</div>
                  <div style="font-size:12px;color:var(--text-muted);">${esc(item.activeIngredient || '成分未登録')}</div>
                </div>
              </div>
              <div class="stock-box">
                <div class="stock-num ${item.currentStock <= 0 ? 'low' : ''}">${item.currentStock}</div>
                <div class="stock-unit">現在庫 (${esc(item.unit || '本')})</div>
              </div>
            </div>

            <div class="record-detail-grid">
              <div><div class="k">期首 / 入庫</div><div class="v">${item.openingStock} / +${item.totalIn}</div></div>
              <div><div class="k">累計出庫 (内日誌)</div><div class="v">-${item.totalOut} (日誌 ${item.logOut})</div></div>
              <div><div class="k">保管場所 / 規格</div><div class="v">${esc(item.storage || '—')} / ${esc(item.capacity || '—')}${esc(item.unit || '')}</div></div>
              <div><div class="k">実地棚卸 / 期限</div><div class="v">${item.actualStock !== null && item.actualStock !== '' ? item.actualStock : '未実施'} / ${esc(item.expiryDate || '—')}</div></div>
            </div>

            <div class="record-actions">
              <button type="button" class="btn btn-sm btn-secondary" data-quick-tx="入庫" data-mat-id="${esc(item.id)}">＋入庫</button>
              <button type="button" class="btn btn-sm btn-outline" data-quick-tx="出庫" data-mat-id="${esc(item.id)}">−出庫</button>
              <button type="button" class="btn btn-sm btn-outline" data-quick-tx="棚卸" data-mat-id="${esc(item.id)}">実地棚卸</button>
              <button type="button" class="btn btn-sm btn-outline" data-edit-mat="${esc(item.id)}">詳細</button>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="empty-state">${type}がまだ登録されていません。<br/>右下の「＋」から登録してください。</div>`;

  return `
    ${segmented}
    <div class="filter-bar">
      <input type="search" id="inv-search" placeholder="${type}名・成分・登録番号で検索" value="${esc(ui.invSearch)}" />
    </div>
    ${cardsHtml}
  `;
}

function bindInventoryEvents() {
  document.querySelectorAll('[data-inv-sub]').forEach((btn) => {
    btn.onclick = () => {
      ui.invSubTab = btn.dataset.invSub;
      render();
    };
  });
  const searchEl = document.getElementById('inv-search');
  if (searchEl) {
    searchEl.oninput = (e) => {
      ui.invSearch = e.target.value;
      renderCurrentTabOnly();
    };
  }
  document.querySelectorAll('[data-quick-tx]').forEach((btn) => {
    btn.onclick = () => {
      const mat = store.state.materials.find((m) => m.id === btn.dataset.matId);
      if (mat) {
        openOneStopModal({
          materialType: mat.type,
          actionType: btn.dataset.quickTx,
          materialId: mat.id
        });
      }
    };
  });
  document.querySelectorAll('[data-edit-mat]').forEach((btn) => {
    btn.onclick = () => {
      const mat = store.state.materials.find((m) => m.id === btn.dataset.editMat);
      if (mat) openEditMaterialModal(mat);
    };
  });
  document.querySelectorAll('[data-del-tx]').forEach((btn) => {
    btn.onclick = () => {
      if (confirm('この入出庫履歴を削除しますか？')) {
        store.deleteTransaction(btn.dataset.delTx);
        showToast('履歴を削除しました');
      }
    };
  });
}

function renderSds() {
  const all = [...store.getInventoryLedger('農薬'), ...store.getInventoryLedger('肥料')];
  const filtered = all.filter((m) => {
    if (ui.sdsFilter === 'alert') return m.sds.tone !== 'ok';
    if (ui.sdsFilter === 'ok') return m.sds.tone === 'ok';
    return true;
  });

  const cards = filtered.length
    ? filtered.map((m) => {
        const badgeClass = m.sds.tone === 'ok' ? 'badge-ok' : (m.sds.tone === 'danger' ? 'badge-danger' : 'badge-warn');
        return `
          <div class="record-card">
            <div class="record-top">
              <div>
                <div class="record-meta" style="margin-bottom:4px;">
                  <span class="badge badge-green">${esc(m.type)}</span>
                  <span class="badge ${badgeClass}">${esc(m.sds.status)}</span>
                </div>
                <div class="record-title">${esc(m.name)}</div>
                <div style="font-size:12px;color:var(--text-muted);">${esc(m.supplier || 'メーカー未設定')} ${m.regNumber ? `／ ${esc(m.regNumber)}` : ''}</div>
              </div>
            </div>
            <div class="record-detail-grid">
              <div><div class="k">現行SDS改訂日</div><div class="v">${esc(m.sdsRevisionDate || '未入力')}</div></div>
              <div><div class="k">前回確認日</div><div class="v">${esc(m.sdsLastCheckedDate || '未確認')}</div></div>
              <div><div class="k">次回確認予定(偶数月)</div><div class="v">${esc(m.sds.nextCheckDate || '確認後に自動設定')}</div></div>
              <div><div class="k">保管URL / ファイル</div><div class="v">${m.sdsUrl ? `<a href="${esc(m.sdsUrl)}" target="_blank" rel="noopener">SDSを開く</a>` : '未登録'}</div></div>
            </div>
            <div class="record-actions">
              <button type="button" class="btn btn-sm btn-primary" data-sds-check="${esc(m.id)}">✓ 本日確認済みにする</button>
              <button type="button" class="btn btn-sm btn-outline" data-sds-edit="${esc(m.id)}">SDS情報編集</button>
            </div>
          </div>
        `;
      }).join('')
    : '<div class="empty-state">該当するSDS管理対象はありません</div>';

  return `
    <div class="segmented">
      <button type="button" class="seg-btn ${ui.sdsFilter === 'all' ? 'active' : ''}" data-sds-f="all">すべて (${all.length})</button>
      <button type="button" class="seg-btn ${ui.sdsFilter === 'alert' ? 'active' : ''}" data-sds-f="alert">要確認 (${all.filter((x) => x.sds.tone !== 'ok').length})</button>
      <button type="button" class="seg-btn ${ui.sdsFilter === 'ok' ? 'active' : ''}" data-sds-f="ok">確認済 (${all.filter((x) => x.sds.tone === 'ok').length})</button>
    </div>
    ${cards}
  `;
}

function bindSdsEvents() {
  document.querySelectorAll('[data-sds-f]').forEach((btn) => {
    btn.onclick = () => {
      ui.sdsFilter = btn.dataset.sdsF;
      renderCurrentTabOnly();
    };
  });
  document.querySelectorAll('[data-sds-check]').forEach((btn) => {
    btn.onclick = () => {
      store.markSdsChecked(btn.dataset.sdsCheck);
      showToast('SDSを確認済みに更新しました（次回偶数月を自動設定）');
    };
  });
  document.querySelectorAll('[data-sds-edit]').forEach((btn) => {
    btn.onclick = () => {
      const mat = store.state.materials.find((m) => m.id === btn.dataset.sdsEdit);
      if (mat) openOneStopModal({ materialType: mat.type, actionType: 'SDS更新', materialId: mat.id });
    };
  });
}

function renderExport() {
  return `
    <div class="export-hero">
      <h2>📊 GLOBALG.A.P. 審査用 Excel 一括出力</h2>
      <p>元の管理台帳（野菜部門）と同じ全8シート構成の <strong>.xlsx</strong> ファイルをオフラインで即座に生成します。そのまま審査員への提出・Googleドライブ保存ができます。</p>
      <div class="form-grid" style="margin-bottom:12px;">
        <div class="form-field">
          <label style="color:rgba(255,255,255,0.85);">出力開始日（任意）</label>
          <input type="date" id="exp-from" value="${esc(ui.exportDateFrom)}" />
        </div>
        <div class="form-field">
          <label style="color:rgba(255,255,255,0.85);">出力終了日（任意）</label>
          <input type="date" id="exp-to" value="${esc(ui.exportDateTo)}" />
        </div>
      </div>
      <button type="button" class="btn btn-white" id="btn-export-xlsx">⬇ 審査用 Excel (.xlsx) をダウンロード</button>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">🖨 審査提出用 A4 PDF・印刷出力</h3>
      </div>
      <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 10px;">
        iPhoneでは印刷画面でプレビューを2本指で広げる（ピンチアウト）と、そのままPDF保存・LINE/メール送信・AirPrintができます。
      </p>
      <div class="export-list">
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">審査資料 一括パッケージ（全帳票）</div>
            <div class="export-row-desc">栽培日誌一覧・農薬台帳・肥料台帳・SDS管理をまとめて出力</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" data-print-pkg="all">PDF/印刷</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">2-2-1 栽培管理日誌一覧</div>
            <div class="export-row-desc">指定期間の作業・農薬・肥料・収穫記録</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" data-print-pkg="diary">出力</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">2-7 農薬棚卸台帳 ＆ 入出庫記録</div>
            <div class="export-row-desc">日誌使用量と自動連動した現在庫・棚卸差異</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" data-print-pkg="pesticide">出力</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">2-5 肥料棚卸台帳 ＆ 入出庫記録</div>
            <div class="export-row-desc">施肥実績と連動した現在庫・入出庫履歴</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" data-print-pkg="fertilizer">出力</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">SDS保管・偶数月更新管理台帳</div>
            <div class="export-row-desc">改訂日・確認日・次回偶数月予定一覧</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" data-print-pkg="sds">出力</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">📄 個別 CSV 出力（文字化け防止 UTF-8 BOM）</h3>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button type="button" class="btn btn-sm btn-outline" id="csv-diary">栽培日誌 CSV</button>
        <button type="button" class="btn btn-sm btn-outline" id="csv-pest">農薬棚卸 CSV</button>
        <button type="button" class="btn btn-sm btn-outline" id="csv-fert">肥料棚卸 CSV</button>
        <button type="button" class="btn btn-sm btn-outline" id="csv-sds">SDS管理 CSV</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">⚙ AI写真読み取り・マスタ・バックアップ</h3>
      </div>
      <div class="export-list">
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">
              AI写真読み取り設定 (Gemini APIキー)
              <span class="badge ${getGeminiApiKey() ? 'badge-ok' : 'badge-warn'}" style="margin-left:4px;">${getGeminiApiKey() ? '設定済' : '未設定'}</span>
            </div>
            <div class="export-row-desc">農薬・肥料ラベル写真から自動入力（キーはこの端末内のみ保存）</div>
          </div>
          <button type="button" class="btn btn-sm btn-grape" id="btn-api-key">設定</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">選択肢マスタの編集</div>
            <div class="export-row-desc">圃場名・野菜品目・担当者・保管場所を追加/編集</div>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" id="btn-edit-masters">編集</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">バックアップ保存 (JSON)</div>
            <div class="export-row-desc">機種変更やGoogleドライブ退避用の完全データ保存</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-backup-json">保存</button>
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">バックアップから復元 (JSON)</div>
            <div class="export-row-desc">保存済みJSONファイルを読み込んでデータを復元</div>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="btn-restore-json">復元</button>
          <input type="file" id="restore-file-input" accept=".json,application/json" class="hidden" />
        </div>
        <div class="export-row">
          <div class="export-row-info">
            <div class="export-row-title">全データを初期化（空に戻す）</div>
            <div class="export-row-desc">テスト入力を消去して真っさらな状態に戻します</div>
          </div>
          <button type="button" class="btn btn-sm btn-danger" id="btn-reset-all">初期化</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3 class="card-title">📱 iPhone ホーム画面への追加方法</h3>
      </div>
      <ol style="margin:0;padding-left:20px;font-size:13px;color:var(--text-muted);">
        <li>iPhone の <strong>Safari</strong> でこのアプリを開く</li>
        <li>画面下の <strong>共有ボタン（□に↑）</strong> をタップ</li>
        <li><strong>「ホーム画面に追加」</strong> を選ぶと、通常のiPhoneアプリと同じアイコンでオフライン起動できます</li>
      </ol>
    </div>
  `;
}

function bindExportEvents() {
  document.getElementById('exp-from').onchange = (e) => { ui.exportDateFrom = e.target.value; };
  document.getElementById('exp-to').onchange = (e) => { ui.exportDateTo = e.target.value; };
  document.getElementById('btn-export-xlsx').onclick = () => runExcelExport();

  document.querySelectorAll('[data-print-pkg]').forEach((btn) => {
    btn.onclick = () => {
      printAuditPackage(store, btn.dataset.printPkg, {
        dateFrom: ui.exportDateFrom,
        dateTo: ui.exportDateTo
      });
    };
  });

  document.getElementById('csv-diary').onclick = () => {
    const headers = ['日付', '曜日', '圃場名', '品種', '天気', '気温', '生育ステージ', '主な作業内容', '対象病害虫', '農薬名', '農薬使用量', '肥料名', '肥料使用量', '潅水', '収穫数', '廃棄数', '出荷可能数', '出荷重量kg', '記録責任者', '備考'];
    const rows = store.state.cultivationLogs.map((l) => {
      const h = num(l.harvestBunches);
      const d = num(l.discardedBunches);
      const ship = l.harvestBunches !== '' ? Math.max(0, h - d) : '';
      return [l.date, getDayOfWeekJa(l.date), l.field, l.variety, l.weather, l.temperature, l.growthStage, l.workContent, l.targetPest, l.pesticideUsed ? l.pesticideName : '', l.pesticideUsed ? l.pesticideAmount : '', l.fertilizerUsed ? l.fertilizerName : '', l.fertilizerUsed ? l.fertilizerAmount : '', l.irrigationUsed ? l.irrigationMethod : 'なし', l.harvestBunches, l.discardedBunches, ship, l.shippableWeightKg, l.recorder, l.workDetails];
    });
    exportCsv(headers, rows, `2-2-1_栽培日誌一覧_${todayISO()}.csv`);
    showToast('栽培日誌 CSV を出力しました');
  };

  document.getElementById('csv-pest').onclick = () => {
    const headers = ['No.', '区分', '農薬名', '有効成分', '登録番号', '規格', '単位', '保管場所', '購入先', '期首在庫', '累計入庫', '累計出庫', '現在庫', '実地棚卸数', '棚卸差異'];
    const rows = store.getInventoryLedger('農薬').map((p) => [p.no, p.category, p.name, p.activeIngredient, p.regNumber, p.capacity, p.unit, p.storage, p.supplier, p.openingStock, p.totalIn, p.totalOut, p.currentStock, p.actualStock ?? '', p.discrepancy ?? '']);
    exportCsv(headers, rows, `2-7-1_農薬棚卸台帳_${todayISO()}.csv`);
    showToast('農薬棚卸台帳 CSV を出力しました');
  };

  document.getElementById('csv-fert').onclick = () => {
    const headers = ['No.', '肥料名', '用途', '登録番号', '成分内容', '規格', '単位', '保管場所', '購入先', '期首在庫', '累計入庫', '累計出庫', '現在庫', '実地棚卸数', '棚卸差異'];
    const rows = store.getInventoryLedger('肥料').map((f) => [f.no, f.name, f.purpose, f.regNumber, f.activeIngredient, f.capacity, f.unit, f.storage, f.supplier, f.openingStock, f.totalIn, f.totalOut, f.currentStock, f.actualStock ?? '', f.discrepancy ?? '']);
    exportCsv(headers, rows, `2-5-1_肥料棚卸台帳_${todayISO()}.csv`);
    showToast('肥料棚卸台帳 CSV を出力しました');
  };

  document.getElementById('csv-sds').onclick = () => {
    const headers = ['種別', '資材名', '登録番号', '有効成分', '購入先', 'SDS改訂日', '前回確認日', '次回確認予定', '更新状況', 'SDS URL'];
    const rows = [...store.getInventoryLedger('農薬'), ...store.getInventoryLedger('肥料')].map((m) => [m.type, m.name, m.regNumber, m.activeIngredient, m.supplier, m.sdsRevisionDate, m.sdsLastCheckedDate, m.sds.nextCheckDate, m.sds.status, m.sdsUrl]);
    exportCsv(headers, rows, `SDS保管管理_${todayISO()}.csv`);
    showToast('SDS保管管理 CSV を出力しました');
  };

  document.getElementById('btn-api-key').onclick = () => openApiKeyModal();
  document.getElementById('btn-edit-masters').onclick = () => openMasterEditorModal();
  document.getElementById('btn-reset-all').onclick = () => {
    if (confirm('入力済みの栽培日誌・農薬/肥料データをすべて消去して空に戻しますか？（元に戻せません）')) {
      store.resetToInitial();
      showToast('全データを空の状態に初期化しました');
    }
  };

  document.getElementById('btn-backup-json').onclick = () => {
    triggerDownload(store.exportJson(), `GLOBALGAP_野菜部門_backup_${todayISO()}.json`, 'application/json');
    showToast('JSONバックアップを保存しました');
  };

  const restoreInput = document.getElementById('restore-file-input');
  document.getElementById('btn-restore-json').onclick = () => restoreInput.click();
  restoreInput.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (confirm('現在のデータをバックアップファイルの内容で上書き復元しますか？')) {
        store.importJson(text);
        showToast('バックアップからデータを復元しました');
      }
    } catch (err) {
      alert(err.message);
    } finally {
      restoreInput.value = '';
    }
  };
}

function runExcelExport() {
  try {
    const bytes = generateGlobalGapXlsx(store, {
      dateFrom: ui.exportDateFrom,
      dateTo: ui.exportDateTo
    });
    const fileName = `GLOBALGAP_栽培・農薬・肥料_管理台帳_野菜部門_${todayISO()}.xlsx`;
    triggerDownload(bytes, fileName, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    showToast('審査用 Excel (.xlsx) を出力しました');
  } catch (err) {
    console.error(err);
    alert('Excelの生成中にエラーが発生しました: ' + err.message);
  }
}

// =========================================================
// MODALS: 1. 栽培日誌 (2-2-1) 入力・編集
// =========================================================

function openDiaryModal(existing = null) {
  const m = store.state.masters;
  const pesticides = store.getInventoryLedger('農薬');
  const fertilizers = store.getInventoryLedger('肥料');

  const d = existing || {
    date: todayISO(),
    field: m.fields[0] || '',
    variety: m.varieties[0] || '',
    weather: '晴',
    temperature: '',
    areaA: '',
    growthStage: m.growthStages[0] || '',
    workHours: '',
    workerCount: '',
    workContent: m.workContents[0] || '',
    workDetails: '',
    targetPest: '',
    pesticideUsed: false,
    pesticideName: '',
    pesticideAmount: '',
    pesticideUnit: '',
    pesticideDilution: '',
    pesticideSprayVolumeL: '',
    pesticideMethod: '',
    preHarvestIntervalOk: true,
    pesticideNote: '',
    fertilizerUsed: false,
    fertilizerName: '',
    fertilizerAmount: '',
    fertilizerUnit: '',
    fertilizerType: '',
    fertilizerMethod: '',
    fertilizerNote: '',
    irrigationUsed: false,
    irrigationMethod: m.irrigationMethods[0] || '',
    irrigationTimeAmount: '',
    irrigationDurationMin: '',
    irrigationVolumeL: '',
    fertigation: false,
    harvestBunches: '',
    discardedBunches: '',
    shippableWeightKg: '',
    harvestNote: '',
    recorder: m.staff[0] || '',
    checker: ''
  };

  const pestOptions = [
    '<option value="">登録農薬から選択</option>',
    ...pesticides.map((p) => `<option value="${esc(p.name)}" data-unit="${esc(p.unit)}" ${p.name === d.pesticideName ? 'selected' : ''}>${esc(p.name)}（現在庫: ${p.currentStock}${esc(p.unit)}）</option>`)
  ].join('');

  const fertOptions = [
    '<option value="">登録肥料から選択</option>',
    ...fertilizers.map((f) => `<option value="${esc(f.name)}" data-unit="${esc(f.unit)}" ${f.name === d.fertilizerName ? 'selected' : ''}>${esc(f.name)}（現在庫: ${f.currentStock}${esc(f.unit)}）</option>`)
  ].join('');

  openModal(`
    <div class="modal-header">
      <h3>${existing ? '栽培日誌を編集' : '2-2-1 栽培日誌を記録'}</h3>
      <button type="button" class="modal-close" id="m-close">×</button>
    </div>
    <form id="diary-form" class="modal-body">
      <div class="form-section">
        <div class="form-section-title">基本情報・生育ステージ</div>
        <div class="form-grid">
          <div class="form-field">
            <label>日付 <span id="f-dow-label">(${esc(getDayOfWeekJa(d.date))})</span></label>
            <input type="date" name="date" value="${esc(d.date)}" required />
          </div>
          <div class="form-field">
            <label>天気</label>
            <select name="weather">${optionsHtml(m.weathers, d.weather, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>圃場名</label>
            <select name="field" required>${optionsHtml(m.fields, d.field, false)}</select>
          </div>
          <div class="form-field">
            <label>野菜品目</label>
            <select name="variety" required>${optionsHtml(m.varieties, d.variety, false)}</select>
          </div>
          <div class="form-field">
            <label>生育ステージ</label>
            <select name="growthStage">${optionsHtml(m.growthStages, d.growthStage, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>気温 (℃)</label>
            <input type="number" step="0.1" inputmode="decimal" name="temperature" value="${esc(d.temperature)}" placeholder="例: 25.5" />
          </div>
          <div class="form-field full">
            <label>主な作業内容</label>
            <select name="workContent">${optionsHtml(m.workContents, d.workContent, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>対象病害虫 / 目的</label>
            <select name="targetPest">${optionsHtml(m.pestsAndGoals, d.targetPest, true, 'なし / 該当なし')}</select>
          </div>
          <div class="form-field">
            <label>記録責任者</label>
            <select name="recorder">${optionsHtml(m.staff, d.recorder, true, '—')}</select>
          </div>
          <div class="form-field full">
            <label>
              <span>作業詳細・生育状況・備考</span>
              <button type="button" class="voice-btn" id="btn-voice-details">🎤 音声入力</button>
            </label>
            <textarea name="workDetails" id="f-work-details" rows="2" placeholder="葉色・病害虫兆候・作業メモなど">${esc(d.workDetails)}</textarea>
          </div>
        </div>
      </div>

      <!-- ① 農薬使用 -->
      <div class="form-section">
        <label class="toggle-row">
          <strong>① 農薬を使用した（2-7-1 在庫自動引落）</strong>
          <input type="checkbox" name="pesticideUsed" id="chk-pest" ${d.pesticideUsed ? 'checked' : ''} />
        </label>
        <div id="sec-pest" class="form-grid ${d.pesticideUsed ? '' : 'hidden'}">
          <div class="form-field full">
            <label>使用農薬名</label>
            <select name="pesticideName" id="sel-pest-name">${pestOptions}</select>
          </div>
          <div class="form-field">
            <label>使用量（在庫引落数）</label>
            <input type="number" step="0.01" inputmode="decimal" name="pesticideAmount" value="${esc(d.pesticideAmount)}" placeholder="例: 1" />
          </div>
          <div class="form-field">
            <label>単位</label>
            <select name="pesticideUnit" id="sel-pest-unit">${optionsHtml(m.units, d.pesticideUnit, true, '単位')}</select>
          </div>
          <div class="form-field">
            <label>希釈倍率</label>
            <input type="text" name="pesticideDilution" value="${esc(d.pesticideDilution)}" placeholder="例: 2000倍" />
          </div>
          <div class="form-field">
            <label>散布量 (L)</label>
            <input type="number" step="0.1" inputmode="decimal" name="pesticideSprayVolumeL" value="${esc(d.pesticideSprayVolumeL)}" placeholder="例: 300" />
          </div>
          <div class="form-field full">
            <label>散布方法</label>
            <select name="pesticideMethod">${optionsHtml(m.applicationMethods, d.pesticideMethod, true, '—')}</select>
          </div>
          <div class="form-field full">
            <label class="toggle-row" style="margin-bottom:0;">
              <span style="font-size:13px;">収穫前日数（PHI）・使用基準を確認済</span>
              <input type="checkbox" name="preHarvestIntervalOk" ${d.preHarvestIntervalOk ? 'checked' : ''} />
            </label>
          </div>
        </div>
      </div>

      <!-- ② 肥料使用 -->
      <div class="form-section">
        <label class="toggle-row">
          <strong>② 肥料を使用した（2-5-1 在庫自動引落）</strong>
          <input type="checkbox" name="fertilizerUsed" id="chk-fert" ${d.fertilizerUsed ? 'checked' : ''} />
        </label>
        <div id="sec-fert" class="form-grid ${d.fertilizerUsed ? '' : 'hidden'}">
          <div class="form-field full">
            <label>使用肥料名</label>
            <select name="fertilizerName" id="sel-fert-name">${fertOptions}</select>
          </div>
          <div class="form-field">
            <label>使用量（在庫引落数）</label>
            <input type="number" step="0.01" inputmode="decimal" name="fertilizerAmount" value="${esc(d.fertilizerAmount)}" placeholder="例: 2" />
          </div>
          <div class="form-field">
            <label>単位</label>
            <select name="fertilizerUnit" id="sel-fert-unit">${optionsHtml(m.units, d.fertilizerUnit, true, '単位')}</select>
          </div>
          <div class="form-field">
            <label>施肥区分</label>
            <select name="fertilizerType">${optionsHtml(m.fertilizerPurposes, d.fertilizerType, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>施肥方法</label>
            <select name="fertilizerMethod">${optionsHtml(m.applicationMethods, d.fertilizerMethod, true, '—')}</select>
          </div>
        </div>
      </div>

      <!-- ③ 潅水 -->
      <div class="form-section">
        <label class="toggle-row">
          <strong>③ 潅水を実施した</strong>
          <input type="checkbox" name="irrigationUsed" id="chk-irr" ${d.irrigationUsed ? 'checked' : ''} />
        </label>
        <div id="sec-irr" class="form-grid ${d.irrigationUsed ? '' : 'hidden'}">
          <div class="form-field">
            <label>潅水方法</label>
            <select name="irrigationMethod">${optionsHtml(m.irrigationMethods, d.irrigationMethod, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>時間・量メモ</label>
            <input type="text" name="irrigationTimeAmount" value="${esc(d.irrigationTimeAmount)}" placeholder="例: 30分 (150L)" />
          </div>
          <div class="form-field">
            <label>潅水時間 (分)</label>
            <input type="number" inputmode="numeric" name="irrigationDurationMin" value="${esc(d.irrigationDurationMin)}" />
          </div>
          <div class="form-field">
            <label>潅水量 (L)</label>
            <input type="number" inputmode="decimal" name="irrigationVolumeL" value="${esc(d.irrigationVolumeL)}" />
          </div>
        </div>
      </div>

      <!-- ④ 収穫記録 -->
      <div class="form-section">
        <div class="form-section-title grape">🥬 ④ 収穫記録（野菜収穫数・廃棄率自動計算）</div>
        <div class="form-grid">
          <div class="form-field">
            <label>収穫数 (ケース/個)</label>
            <input type="number" inputmode="numeric" name="harvestBunches" id="inp-harvest" value="${esc(d.harvestBunches)}" placeholder="0" />
          </div>
          <div class="form-field">
            <label>調整後廃棄数</label>
            <input type="number" inputmode="numeric" name="discardedBunches" id="inp-discard" value="${esc(d.discardedBunches)}" placeholder="0" />
          </div>
          <div class="form-field">
            <label>出荷重量 (kg)</label>
            <input type="number" step="0.1" inputmode="decimal" name="shippableWeightKg" value="${esc(d.shippableWeightKg)}" placeholder="例: 72.5" />
          </div>
          <div class="form-field">
            <label>廃棄理由・品質備考</label>
            <input type="text" name="harvestNote" value="${esc(d.harvestNote)}" placeholder="例: 虫食い・規格外など" />
          </div>
        </div>
        <div class="auto-calc-box">
          <div><div class="lbl">出荷可能数 [自動]</div><div class="val" id="calc-shippable">—</div></div>
          <div><div class="lbl">廃棄率 [自動]</div><div class="val" id="calc-rate">—</div></div>
        </div>
      </div>
    </form>
    <div class="modal-footer">
      <button type="button" class="btn btn-outline" id="m-cancel" style="flex:1;">キャンセル</button>
      <button type="submit" form="diary-form" class="btn btn-primary" style="flex:2;">保存する</button>
    </div>
  `);

  document.getElementById('m-close').onclick = closeModal;
  document.getElementById('m-cancel').onclick = closeModal;

  const form = document.getElementById('diary-form');
  form.date.onchange = () => {
    document.getElementById('f-dow-label').textContent = `(${getDayOfWeekJa(form.date.value)})`;
  };
  document.getElementById('chk-pest').onchange = (e) => {
    document.getElementById('sec-pest').classList.toggle('hidden', !e.target.checked);
  };
  document.getElementById('chk-fert').onchange = (e) => {
    document.getElementById('sec-fert').classList.toggle('hidden', !e.target.checked);
  };
  document.getElementById('chk-irr').onchange = (e) => {
    document.getElementById('sec-irr').classList.toggle('hidden', !e.target.checked);
  };
  document.getElementById('sel-pest-name').onchange = (e) => {
    const unit = e.target.selectedOptions[0]?.dataset.unit;
    if (unit) document.getElementById('sel-pest-unit').value = unit;
  };
  document.getElementById('sel-fert-name').onchange = (e) => {
    const unit = e.target.selectedOptions[0]?.dataset.unit;
    if (unit) document.getElementById('sel-fert-unit').value = unit;
  };

  document.getElementById('btn-voice-details').onclick = (e) => {
    startVoiceInput(document.getElementById('f-work-details'), e.currentTarget);
  };

  const recalcHarvest = () => {
    const hVal = document.getElementById('inp-harvest').value;
    const dVal = document.getElementById('inp-discard').value;
    if (hVal === '') {
      document.getElementById('calc-shippable').textContent = '—';
      document.getElementById('calc-rate').textContent = '—';
      return;
    }
    const h = num(hVal);
    const disc = num(dVal);
    document.getElementById('calc-shippable').textContent = `${Math.max(0, h - disc)}`;
    document.getElementById('calc-rate').textContent = h > 0 ? `${((disc / h) * 100).toFixed(1)} %` : '0.0 %';
  };
  document.getElementById('inp-harvest').oninput = recalcHarvest;
  document.getElementById('inp-discard').oninput = recalcHarvest;
  recalcHarvest();

  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const payload = {
      ...(existing || {}),
      date: fd.get('date'),
      field: fd.get('field'),
      variety: fd.get('variety'),
      weather: fd.get('weather'),
      temperature: fd.get('temperature'),
      growthStage: fd.get('growthStage'),
      workContent: fd.get('workContent'),
      targetPest: fd.get('targetPest'),
      recorder: fd.get('recorder'),
      workDetails: fd.get('workDetails'),
      pesticideUsed: form.pesticideUsed.checked,
      pesticideName: fd.get('pesticideName'),
      pesticideAmount: fd.get('pesticideAmount'),
      pesticideUnit: fd.get('pesticideUnit'),
      pesticideDilution: fd.get('pesticideDilution'),
      pesticideSprayVolumeL: fd.get('pesticideSprayVolumeL'),
      pesticideMethod: fd.get('pesticideMethod'),
      preHarvestIntervalOk: form.preHarvestIntervalOk.checked,
      fertilizerUsed: form.fertilizerUsed.checked,
      fertilizerName: fd.get('fertilizerName'),
      fertilizerAmount: fd.get('fertilizerAmount'),
      fertilizerUnit: fd.get('fertilizerUnit'),
      fertilizerType: fd.get('fertilizerType'),
      fertilizerMethod: fd.get('fertilizerMethod'),
      irrigationUsed: form.irrigationUsed.checked,
      irrigationMethod: fd.get('irrigationMethod'),
      irrigationTimeAmount: fd.get('irrigationTimeAmount'),
      irrigationDurationMin: fd.get('irrigationDurationMin'),
      irrigationVolumeL: fd.get('irrigationVolumeL'),
      harvestBunches: fd.get('harvestBunches'),
      discardedBunches: fd.get('discardedBunches'),
      shippableWeightKg: fd.get('shippableWeightKg'),
      harvestNote: fd.get('harvestNote')
    };
    store.upsertCultivationLog(payload);
    closeModal();
    showToast(existing ? '栽培日誌を更新しました' : '栽培日誌を保存しました（在庫も自動連動）');
  };
}

// =========================================================
// MODALS: 2. ワンストップ入力（農薬・肥料 登録/入出庫/棚卸/SDS ＋ 写真AI自動入力）
// =========================================================

function openOneStopModal({
  materialType = '農薬',
  actionType = '新規登録',
  materialId = '',
  prefill = null,
  autoTriggerScan = false
} = {}) {
  const m = store.state.masters;
  const existingMat = materialId ? store.state.materials.find((x) => x.id === materialId) : null;
  let uploadedPhotoDataUrl = prefill?.photoDataUrl || existingMat?.photoDataUrl || '';
  let draft = {
    materialName: prefill?.materialName || '',
    quantity: prefill?.quantity || '1',
    unit: prefill?.unit || existingMat?.unit || (materialType === '農薬' ? 'mL' : 'kg'),
    category: prefill?.category || '菌(殺菌剤)',
    formulation: prefill?.formulation || 'フロアブル',
    purpose: prefill?.purpose || (materialType === '肥料' ? '元肥・基肥' : '殺菌'),
    regNumber: prefill?.regNumber || '',
    activeIngredient: prefill?.activeIngredient || '',
    capacity: prefill?.capacity || '',
    storage: prefill?.storage || (materialType === '農薬' ? '農薬庫A' : '肥料庫A'),
    supplier: prefill?.supplier || '',
    expiryDate: prefill?.expiryDate || '',
    sdsRevisionDate: prefill?.sdsRevisionDate || existingMat?.sdsRevisionDate || '',
    sdsUrl: prefill?.sdsUrl || existingMat?.sdsUrl || '',
    note: prefill?.note || ''
  };
  let scanStatus = prefill?.scanStatus || null; // { kind: 'loading'|'ok'|'err', text: string }

  const buildMaterialChoices = (type) =>
    store.state.materials.filter((x) => x.type === type);

  const handleAiPhotoFile = async (file) => {
    if (!file) return;
    if (!getGeminiApiKey()) {
      // APIキー未設定でも写真は添付しておき、キー設定後に読み取れるように案内
      const prep = await prepareImagesFromFile(file);
      uploadedPhotoDataUrl = prep.thumbDataUrl;
      openApiKeyModal(() => {
        openOneStopModal({
          materialType,
          actionType: '新規登録',
          prefill: { ...draft, photoDataUrl: uploadedPhotoDataUrl },
          autoTriggerScan: false
        });
      }, '写真から自動読み取りするには、最初に Gemini API キーを設定してください（1回のみ）。');
      return;
    }

    scanStatus = { kind: 'loading', text: '🤖 AIがラベル写真を解析しています（数秒お待ちください）...' };
    renderForm();

    try {
      const { thumbDataUrl, base64, mimeType } = await prepareImagesFromFile(file);
      uploadedPhotoDataUrl = thumbDataUrl;
      const result = await analyzeMaterialLabel(base64, mimeType);

      materialType = result.materialType;
      actionType = '新規登録';
      const dupMat = store.state.materials.find(
        (x) => x.type === materialType && x.name === result.materialName
      );
      const notes = [
        result.targetPest ? `適用/目的: ${result.targetPest}` : '',
        result.confidenceNote ? `確認: ${result.confidenceNote}` : '',
        `写真自動取込 (${file.name})`
      ].filter(Boolean).join(' / ');

      draft = {
        ...draft,
        materialName: result.materialName || draft.materialName,
        category: result.category || (materialType === '農薬' ? 'その他' : ''),
        formulation: result.formulation || draft.formulation,
        purpose: result.purpose || (materialType === '肥料' ? '元肥・基肥' : '殺菌'),
        regNumber: result.regNumber || '',
        activeIngredient: result.activeIngredient || '',
        capacity: result.capacity || '',
        unit: result.unit || (materialType === '肥料' ? 'kg' : 'mL'),
        storage: materialType === '肥料' ? '肥料庫A' : '農薬庫A',
        supplier: result.supplier || '',
        expiryDate: result.expiryDate || '',
        note: notes
      };

      scanStatus = {
        kind: 'ok',
        text: dupMat
          ? `✅ 「${result.materialName}」を読み取りました（既存資材と一致するため、保存すると入庫として在庫加算されます）`
          : `✅ 「${result.materialName || '資材'}」を自動入力しました。内容と数量を確認して保存してください。`
      };
      renderForm();
      showToast('ラベル写真から自動入力しました');
    } catch (err) {
      console.error(err);
      scanStatus = { kind: 'err', text: `⚠ ${err.message}` };
      renderForm();
    }
  };

  const renderForm = () => {
    const matsOfType = buildMaterialChoices(materialType);
    const isNew = actionType === '新規登録';
    const isSds = actionType === 'SDS更新';
    const isCount = actionType === '棚卸';
    const currentLedger = existingMat ? store.getInventoryLedger(existingMat.type).find((x) => x.id === existingMat.id) : null;
    const hasApiKey = Boolean(getGeminiApiKey());

    openModal(`
      <div class="modal-header">
        <h3>ワンストップ入力（農薬・肥料）</h3>
        <button type="button" class="modal-close" id="os-close">×</button>
      </div>
      <form id="onestop-form" class="modal-body">
        ${isNew ? `
          <div class="ai-scan-box">
            <div class="ai-scan-title">📷 農薬・肥料ラベル写真からAI自動入力</div>
            <div class="ai-scan-desc">ボトルや袋のラベルを撮るだけで、商品名・登録番号・成分・容量・メーカー等を自動挿入します</div>
            <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-grape" id="btn-ai-camera">📷 カメラで撮影して読取</button>
              <button type="button" class="btn btn-sm btn-outline" id="btn-ai-album">🖼 アルバムから選択</button>
              ${!hasApiKey ? `<button type="button" class="btn btn-sm btn-secondary" id="btn-ai-key-inline">🔑 APIキー設定</button>` : ''}
            </div>
            <input type="file" id="ai-scan-camera" accept="image/*" capture="environment" class="hidden" />
            <input type="file" id="ai-scan-album" accept="image/*" class="hidden" />
            ${scanStatus ? `<div class="ai-scan-status ${scanStatus.kind}">${esc(scanStatus.text)}</div>` : ''}
            ${uploadedPhotoDataUrl ? `<div style="margin-top:8px;"><img src="${uploadedPhotoDataUrl}" class="photo-thumb" alt="ラベル写真" /></div>` : ''}
          </div>
        ` : ''}

        <div class="form-section">
          <div class="form-grid">
            <div class="form-field">
              <label>資材種別</label>
              <select name="materialType" id="os-mat-type">
                ${optionsHtml(m.materialTypes, materialType, false)}
              </select>
            </div>
            <div class="form-field">
              <label>入力種別</label>
              <select name="actionType" id="os-act-type">
                ${optionsHtml(m.inputTypes, actionType, false)}
              </select>
            </div>
            <div class="form-field">
              <label>日付</label>
              <input type="date" name="date" value="${todayISO()}" required />
            </div>
            <div class="form-field">
              <label>記入者</label>
              <select name="recorder">${optionsHtml(m.staff, m.staff[0] || '', true, '—')}</select>
            </div>
          </div>
        </div>

        <div class="form-section">
          <div class="form-section-title">${esc(materialType)}・${esc(actionType)} の内容</div>
          ${!isNew ? `
            <div class="form-field">
              <label>対象資材</label>
              <select name="materialId" id="os-mat-select" required>
                <option value="">資材を選択してください</option>
                ${matsOfType.map((x) => `<option value="${esc(x.id)}" ${x.id === (existingMat?.id || '') ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
              </select>
            </div>
          ` : `
            <div class="form-field">
              <label>資材名（農薬名・肥料名）</label>
              <input type="text" name="materialName" required value="${esc(draft.materialName)}" placeholder="${materialType === '農薬' ? '例: スミチオン乳剤' : '例: 化成肥料8-8-8'}" />
            </div>
          `}

          ${!isSds ? `
            <div class="form-grid">
              <div class="form-field">
                <label>${isCount ? '実地棚卸数（現物カウント）' : (isNew ? '期首在庫数 / 入庫数' : '数量')}</label>
                <input type="number" step="0.01" inputmode="decimal" name="quantity" required value="${isCount && currentLedger ? currentLedger.currentStock : esc(draft.quantity)}" />
              </div>
              <div class="form-field">
                <label>単位</label>
                <select name="unit">${optionsHtml(m.units, draft.unit, false)}</select>
              </div>
            </div>
          ` : ''}

          ${isNew ? `
            <div class="form-grid" style="margin-top:10px;">
              ${materialType === '農薬' ? `
                <div class="form-field">
                  <label>区分 (農薬)</label>
                  <select name="category">${optionsHtml(m.pesticideCategories, draft.category, false)}</select>
                </div>
                <div class="form-field">
                  <label>剤型</label>
                  <select name="formulation">${optionsHtml(m.formulations, draft.formulation, true, '—')}</select>
                </div>
              ` : ''}
              <div class="form-field">
                <label>用途</label>
                <select name="purpose">${optionsHtml(materialType === '肥料' ? m.fertilizerPurposes : m.purposes, draft.purpose, true, '—')}</select>
              </div>
              <div class="form-field">
                <label>登録番号</label>
                <input type="text" name="regNumber" value="${esc(draft.regNumber)}" placeholder="例: 第20577号" />
              </div>
              <div class="form-field full">
                <label>有効成分 / 成分内容 (N-P-K等)</label>
                <input type="text" name="activeIngredient" value="${esc(draft.activeIngredient)}" placeholder="${materialType === '農薬' ? '例: アゾキシストロビン 10.0%' : '例: N8-P8-K8'}" />
              </div>
              <div class="form-field">
                <label>容量(規格)</label>
                <input type="number" step="0.01" inputmode="decimal" name="capacity" value="${esc(draft.capacity)}" placeholder="例: 500" />
              </div>
              <div class="form-field">
                <label>保管場所</label>
                <select name="storage">${optionsHtml(m.storages, draft.storage, true, '—')}</select>
              </div>
              <div class="form-field">
                <label>購入先 / メーカー</label>
                <input type="text" name="supplier" list="supplier-list" value="${esc(draft.supplier)}" placeholder="例: JA" />
                <datalist id="supplier-list">${m.suppliers.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
              </div>
              <div class="form-field">
                <label>使用期限</label>
                <input type="date" name="expiryDate" value="${esc(draft.expiryDate)}" />
              </div>
            </div>
          ` : ''}

          ${(actionType === '入庫' || actionType === '出庫' || actionType === '廃棄') ? `
            <div class="form-grid" style="margin-top:10px;">
              <div class="form-field">
                <label>${actionType === '入庫' ? '購入先' : '使用圃場'}</label>
                <select name="storage">${optionsHtml(actionType === '入庫' ? m.suppliers : m.fields, '', true, '—')}</select>
              </div>
              <div class="form-field">
                <label>対象病害虫 / 施肥目的</label>
                <select name="targetPest">${optionsHtml(m.pestsAndGoals, '', true, '—')}</select>
              </div>
            </div>
          ` : ''}

          ${(isNew || isSds) ? `
            <div class="form-grid" style="margin-top:10px;">
              <div class="form-field">
                <label>現行SDS改訂日</label>
                <input type="date" name="sdsRevisionDate" value="${esc(draft.sdsRevisionDate)}" />
              </div>
              <div class="form-field">
                <label>SDS保管URL / ファイル名</label>
                <input type="text" name="sdsUrl" value="${esc(draft.sdsUrl)}" placeholder="https://..." />
              </div>
            </div>
          ` : ''}

          <div class="form-field" style="margin-top:10px;">
            <label>備考</label>
            <input type="text" name="note" value="${esc(draft.note)}" placeholder="メモ・ロット番号など" />
          </div>
        </div>
      </form>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="os-cancel" style="flex:1;">キャンセル</button>
        <button type="submit" form="onestop-form" class="btn btn-primary" style="flex:2;">登録・反映する</button>
      </div>
    `);

    document.getElementById('os-close').onclick = closeModal;
    document.getElementById('os-cancel').onclick = closeModal;
    document.getElementById('os-mat-type').onchange = (e) => {
      materialType = e.target.value;
      draft.unit = materialType === '肥料' ? 'kg' : 'mL';
      draft.storage = materialType === '肥料' ? '肥料庫A' : '農薬庫A';
      draft.purpose = materialType === '肥料' ? '元肥・基肥' : '殺菌';
      renderForm();
    };
    document.getElementById('os-act-type').onchange = (e) => {
      actionType = e.target.value;
      renderForm();
    };

    const camInput = document.getElementById('ai-scan-camera');
    const albumInput = document.getElementById('ai-scan-album');
    const camBtn = document.getElementById('btn-ai-camera');
    const albumBtn = document.getElementById('btn-ai-album');
    const keyBtn = document.getElementById('btn-ai-key-inline');

    if (camBtn && camInput) {
      camBtn.onclick = () => camInput.click();
      camInput.onchange = (e) => handleAiPhotoFile(e.target.files[0]);
    }
    if (albumBtn && albumInput) {
      albumBtn.onclick = () => albumInput.click();
      albumInput.onchange = (e) => handleAiPhotoFile(e.target.files[0]);
    }
    if (keyBtn) {
      keyBtn.onclick = () => {
        openApiKeyModal(() => {
          openOneStopModal({ materialType, actionType, prefill: { ...draft, photoDataUrl: uploadedPhotoDataUrl } });
        });
      };
    }

    document.getElementById('onestop-form').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const selectedId = fd.get('materialId') || '';
      const targetMat = selectedId ? store.state.materials.find((x) => x.id === selectedId) : null;
      try {
        store.submitOneStop({
          date: fd.get('date'),
          materialType: fd.get('materialType'),
          actionType: fd.get('actionType'),
          materialId: selectedId,
          materialName: isNew ? fd.get('materialName') : (targetMat?.name || ''),
          quantity: fd.get('quantity'),
          category: fd.get('category'),
          activeIngredient: fd.get('activeIngredient'),
          purpose: fd.get('purpose'),
          regNumber: fd.get('regNumber'),
          capacity: fd.get('capacity'),
          unit: fd.get('unit'),
          formulation: fd.get('formulation'),
          storage: fd.get('storage'),
          supplier: fd.get('supplier'),
          targetPest: fd.get('targetPest'),
          expiryDate: fd.get('expiryDate'),
          sdsRevisionDate: fd.get('sdsRevisionDate'),
          sdsUrl: fd.get('sdsUrl'),
          recorder: fd.get('recorder'),
          note: fd.get('note'),
          photoDataUrl: uploadedPhotoDataUrl
        });
        closeModal();
        showToast(`${actionType}を反映しました`);
      } catch (err) {
        alert(err.message);
      }
    };
  };

  renderForm();
  if (autoTriggerScan && actionType === '新規登録') {
    const camBtn = document.getElementById('btn-ai-camera');
    if (camBtn && getGeminiApiKey()) camBtn.click();
  }
}

// =========================================================
// MODALS: 2.5 Gemini APIキー設定（端末内ローカル保存のみ）
// =========================================================

function openApiKeyModal(onSaved = null, bannerText = '') {
  const current = getGeminiApiKey();
  openModal(`
    <div class="modal-header">
      <h3>🔑 AI写真読み取り設定</h3>
      <button type="button" class="modal-close" id="ak-close">×</button>
    </div>
    <form id="apikey-form" class="modal-body">
      ${bannerText ? `<div class="alert-banner warn" style="margin-bottom:12px;"><span>${esc(bannerText)}</span></div>` : ''}
      <p style="font-size:13px;color:var(--text-muted);margin:0 0 12px;">
        Google AI Studio で取得した <strong>Gemini APIキー</strong> を登録すると、農薬・肥料ラベルの写真からAIが商品名・登録番号・成分・容量を自動で読み取って入力します。
      </p>
      <div class="form-field">
        <label>Gemini API キー</label>
        <input type="password" name="apiKey" value="${esc(current)}" placeholder="AIza..." autocomplete="off" />
      </div>
      <p style="font-size:12px;color:var(--text-muted);margin:6px 0 12px;">
        🔒 セキュリティ：キーは<strong>お使いのiPhone内（localStorage）にのみ保存</strong>され、GitHubやJSONバックアップには一切含まれません。<br/>
        ▶ キー取得：<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio（無料枠あり）</a>
      </p>
      ${current ? `<button type="button" class="btn btn-sm btn-danger" id="ak-clear">登録済みキーを削除</button>` : ''}
    </form>
    <div class="modal-footer">
      <button type="button" class="btn btn-outline" id="ak-cancel" style="flex:1;">キャンセル</button>
      <button type="submit" form="apikey-form" class="btn btn-primary" style="flex:2;">保存する</button>
    </div>
  `);

  document.getElementById('ak-close').onclick = closeModal;
  document.getElementById('ak-cancel').onclick = closeModal;
  const clearBtn = document.getElementById('ak-clear');
  if (clearBtn) {
    clearBtn.onclick = () => {
      setGeminiApiKey('');
      closeModal();
      render();
      showToast('APIキーを削除しました');
    };
  }
  document.getElementById('apikey-form').onsubmit = (e) => {
    e.preventDefault();
    const key = String(new FormData(e.target).get('apiKey') || '').trim();
    setGeminiApiKey(key);
    closeModal();
    render();
    showToast(key ? 'Gemini APIキーを保存しました' : 'APIキーをクリアしました');
    if (key && typeof onSaved === 'function') onSaved();
  };
}

// =========================================================
// MODALS: 3. 資材詳細編集・削除
// =========================================================

function openEditMaterialModal(mat) {
  const m = store.state.masters;
  let photoUrl = mat.photoDataUrl || '';

  openModal(`
    <div class="modal-header">
      <h3>資材情報の編集</h3>
      <button type="button" class="modal-close" id="em-close">×</button>
    </div>
    <form id="edit-mat-form" class="modal-body">
      <div class="form-section">
        <div class="form-grid">
          <div class="form-field full">
            <label>資材名</label>
            <input type="text" name="name" value="${esc(mat.name)}" required />
          </div>
          ${mat.type === '農薬' ? `
            <div class="form-field">
              <label>区分</label>
              <select name="category">${optionsHtml(m.pesticideCategories, mat.category, false)}</select>
            </div>
          ` : ''}
          <div class="form-field">
            <label>用途</label>
            <select name="purpose">${optionsHtml(mat.type === '肥料' ? m.fertilizerPurposes : m.purposes, mat.purpose, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>登録番号</label>
            <input type="text" name="regNumber" value="${esc(mat.regNumber)}" />
          </div>
          <div class="form-field">
            <label>期首在庫</label>
            <input type="number" step="0.01" name="openingStock" value="${esc(mat.openingStock)}" />
          </div>
          <div class="form-field full">
            <label>有効成分 / 成分内容</label>
            <input type="text" name="activeIngredient" value="${esc(mat.activeIngredient)}" />
          </div>
          <div class="form-field">
            <label>容量(規格)</label>
            <input type="text" name="capacity" value="${esc(mat.capacity)}" />
          </div>
          <div class="form-field">
            <label>単位</label>
            <select name="unit">${optionsHtml(m.units, mat.unit, false)}</select>
          </div>
          <div class="form-field">
            <label>保管場所</label>
            <select name="storage">${optionsHtml(m.storages, mat.storage, true, '—')}</select>
          </div>
          <div class="form-field">
            <label>購入先</label>
            <input type="text" name="supplier" value="${esc(mat.supplier)}" />
          </div>
          <div class="form-field">
            <label>使用期限</label>
            <input type="date" name="expiryDate" value="${esc(mat.expiryDate)}" />
          </div>
          <div class="form-field">
            <label>SDS改訂日</label>
            <input type="date" name="sdsRevisionDate" value="${esc(mat.sdsRevisionDate)}" />
          </div>
          <div class="form-field full">
            <label>SDS保管URL</label>
            <input type="text" name="sdsUrl" value="${esc(mat.sdsUrl)}" />
          </div>
          <div class="form-field full">
            <label>資材写真</label>
            <input type="file" id="em-photo" accept="image/*" capture="environment" />
            <div id="em-photo-prev" style="margin-top:6px;">
              ${photoUrl ? `<img src="${photoUrl}" class="photo-thumb" alt="" />` : ''}
            </div>
          </div>
        </div>
      </div>
      <button type="button" class="btn btn-danger btn-block" id="em-delete">この資材を削除する</button>
    </form>
    <div class="modal-footer">
      <button type="button" class="btn btn-outline" id="em-cancel" style="flex:1;">キャンセル</button>
      <button type="submit" form="edit-mat-form" class="btn btn-primary" style="flex:2;">変更を保存</button>
    </div>
  `);

  document.getElementById('em-close').onclick = closeModal;
  document.getElementById('em-cancel').onclick = closeModal;
  document.getElementById('em-photo').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    photoUrl = await resizeImageFile(file);
    document.getElementById('em-photo-prev').innerHTML = `<img src="${photoUrl}" class="photo-thumb" alt="" />`;
  };
  document.getElementById('em-delete').onclick = () => {
    if (confirm(`「${mat.name}」と関連する入出庫履歴を削除しますか？`)) {
      store.deleteMaterial(mat.id);
      closeModal();
      showToast('資材を削除しました');
    }
  };
  document.getElementById('edit-mat-form').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    store.updateMaterial(mat.id, {
      name: fd.get('name').trim(),
      category: mat.type === '農薬' ? fd.get('category') : '',
      purpose: fd.get('purpose'),
      regNumber: fd.get('regNumber'),
      openingStock: num(fd.get('openingStock')),
      activeIngredient: fd.get('activeIngredient'),
      capacity: fd.get('capacity'),
      unit: fd.get('unit'),
      storage: fd.get('storage'),
      supplier: fd.get('supplier'),
      expiryDate: fd.get('expiryDate'),
      sdsRevisionDate: fd.get('sdsRevisionDate'),
      sdsUrl: fd.get('sdsUrl'),
      photoDataUrl: photoUrl
    });
    closeModal();
    showToast('資材情報を更新しました');
  };
}

// =========================================================
// MODALS: 4. 選択肢マスタ編集
// =========================================================

function openMasterEditorModal() {
  const editableGroups = [
    { key: 'fields', label: '圃場名（1行1項目）' },
    { key: 'varieties', label: '野菜品目（1行1項目）' },
    { key: 'staff', label: '記入者・責任者（1行1項目）' },
    { key: 'storages', label: '保管場所（1行1項目）' },
    { key: 'workContents', label: '主な作業内容（1行1項目）' }
  ];

  openModal(`
    <div class="modal-header">
      <h3>選択肢マスタの編集</h3>
      <button type="button" class="modal-close" id="me-close">×</button>
    </div>
    <form id="master-form" class="modal-body">
      <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 10px;">
        改行区切りで項目を追加・編集すると、日誌や在庫入力のプルダウンにすぐ反映されます。
      </p>
      ${editableGroups.map((g) => `
        <div class="form-field">
          <label>${esc(g.label)}</label>
          <textarea name="${esc(g.key)}" rows="4">${esc((store.state.masters[g.key] || []).join('\n'))}</textarea>
        </div>
      `).join('')}
    </form>
    <div class="modal-footer">
      <button type="button" class="btn btn-outline" id="me-cancel" style="flex:1;">キャンセル</button>
      <button type="submit" form="master-form" class="btn btn-primary" style="flex:2;">マスタを保存</button>
    </div>
  `);

  document.getElementById('me-close').onclick = closeModal;
  document.getElementById('me-cancel').onclick = closeModal;
  document.getElementById('master-form').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    editableGroups.forEach((g) => {
      const lines = String(fd.get(g.key) || '').split(/\r?\n/);
      store.updateMasterList(g.key, lines);
    });
    closeModal();
    showToast('選択肢マスタを更新しました');
  };
}

// =========================================================
// CORE NAVIGATION & INIT
// =========================================================

function renderCurrentTabOnly() {
  const main = document.getElementById('app-main');
  if (ui.tab === 'dashboard') {
    main.innerHTML = renderDashboard();
    bindDashboardEvents();
  } else if (ui.tab === 'diary') {
    main.innerHTML = renderDiary();
    bindDiaryEvents();
  } else if (ui.tab === 'inventory') {
    main.innerHTML = renderInventory();
    bindInventoryEvents();
  } else if (ui.tab === 'sds') {
    main.innerHTML = renderSds();
    bindSdsEvents();
  } else if (ui.tab === 'export') {
    main.innerHTML = renderExport();
    bindExportEvents();
  }
}

function render() {
  renderHeader();
  renderCurrentTabOnly();
}

function switchTab(tab) {
  ui.tab = tab;
  window.scrollTo({ top: 0, behavior: 'instant' });
  render();
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});

store.subscribe(() => render());

// Register Service Worker for offline PWA support
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

render();
