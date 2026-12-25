/**
 * ローカル永続化ストア ＋ GLOBALG.A.P. 在庫連動・SDS偶数月管理・ダッシュボード集計エンジン
 */
import { DEFAULT_MASTERS, INITIAL_STATE } from './data.js';

const STORAGE_KEY = 'ggap_vegetable_app_state_v1';

export function getDayOfWeekJa(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return ['日', '月', '火', '水', '木', '金', '土'][d.getDay()] || '';
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function num(val) {
  if (val === '' || val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 次回SDS確認予定（偶数月1日）を算出
 * 例: 確認日が2026-12-10 → 2027-02-01、確認日が2026-01-15 → 2026-02-01
 */
export function computeNextEvenMonth(lastCheckedDate) {
  if (!lastCheckedDate) return '';
  const parts = lastCheckedDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  let year = parts[0];
  let month = parts[1];
  if (month % 2 === 0) {
    month += 2;
  } else {
    month += 1;
  }
  if (month > 12) {
    year += Math.floor((month - 1) / 12);
    month = ((month - 1) % 12) + 1;
  }
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

export function computeSdsStatus(mat, refDateStr = todayISO()) {
  if (!mat.sdsLastCheckedDate) {
    return {
      status: '未確認',
      tone: 'warn',
      nextCheckDate: ''
    };
  }
  const nextCheckDate = computeNextEvenMonth(mat.sdsLastCheckedDate);
  if (nextCheckDate && refDateStr >= nextCheckDate) {
    return {
      status: '要確認(偶数月到来)',
      tone: 'danger',
      nextCheckDate
    };
  }
  return {
    status: mat.sdsStatusOverride || '最新(変更なし)',
    tone: 'ok',
    nextCheckDate
  };
}

class AppStore {
  constructor() {
    this.state = this.load();
    this.listeners = new Set();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(INITIAL_STATE);
      const parsed = JSON.parse(raw);
      const merged = {
        ...structuredClone(INITIAL_STATE),
        ...parsed,
        masters: {
          ...structuredClone(DEFAULT_MASTERS),
          ...(parsed.masters || {})
        },
        cultivationLogs: Array.isArray(parsed.cultivationLogs) ? parsed.cultivationLogs : [],
        materials: Array.isArray(parsed.materials) ? parsed.materials : [],
        stockTransactions: Array.isArray(parsed.stockTransactions) ? parsed.stockTransactions : []
      };
      
      return merged;
    } catch (e) {
      console.error('Failed to load state:', e);
      return structuredClone(INITIAL_STATE);
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (e) {
      console.error('Storage quota exceeded:', e);
      alert('端末の保存容量上限に近づいています。不要な写真を減らすかJSONバックアップを保存してください。');
    }
    this.listeners.forEach((fn) => fn(this.state));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // --- 栽培日誌 CRUD ---
  upsertCultivationLog(entry) {
    const record = {
      ...entry,
      id: entry.id || uid('log')
    };
    const idx = this.state.cultivationLogs.findIndex((x) => x.id === record.id);
    if (idx >= 0) {
      this.state.cultivationLogs[idx] = record;
    } else {
      this.state.cultivationLogs.unshift(record);
    }
    this.state.cultivationLogs.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    this.save();
    return record;
  }

  deleteCultivationLog(id) {
    this.state.cultivationLogs = this.state.cultivationLogs.filter((x) => x.id !== id);
    this.save();
  }

  // --- ワンストップ入力（新規登録 / 入庫 / 出庫 / 廃棄 / 棚卸 / SDS更新） ---
  submitOneStop(payload) {
    const {
      date,
      materialType,
      actionType,
      materialId,
      materialName,
      quantity,
      category,
      activeIngredient,
      purpose,
      regNumber,
      capacity,
      unit,
      formulation,
      storage,
      supplier,
      targetPest,
      expiryDate,
      sdsRevisionDate,
      sdsUrl,
      recorder,
      note,
      photoDataUrl
    } = payload;

    const cleanName = (materialName || '').trim();
    if (!cleanName) throw new Error('資材名を入力してください。');

    let mat =
      (materialId && this.state.materials.find((m) => m.id === materialId)) ||
      this.state.materials.find((m) => m.type === materialType && m.name === cleanName);

    if (actionType === '新規登録') {
      if (mat) {
        // 既存資材なら情報を補完し、入庫として扱う（重複防止）
        Object.assign(mat, {
          category: category || mat.category,
          activeIngredient: activeIngredient || mat.activeIngredient,
          purpose: purpose || mat.purpose,
          regNumber: regNumber || mat.regNumber,
          capacity: capacity || mat.capacity,
          unit: unit || mat.unit,
          formulation: formulation || mat.formulation,
          storage: storage || mat.storage,
          supplier: supplier || mat.supplier,
          expiryDate: expiryDate || mat.expiryDate,
          sdsRevisionDate: sdsRevisionDate || mat.sdsRevisionDate,
          sdsUrl: sdsUrl || mat.sdsUrl,
          photoDataUrl: photoDataUrl || mat.photoDataUrl,
          note: note || mat.note
        });
        if (num(quantity) > 0) {
          this.state.stockTransactions.unshift({
            id: uid('tx'),
            date: date || todayISO(),
            materialType,
            actionType: '入庫',
            materialId: mat.id,
            materialName: mat.name,
            quantity: num(quantity),
            unit: unit || mat.unit,
            locationOrSupplier: supplier || storage || '',
            varietyOrExpiry: expiryDate || '',
            targetOrGoal: targetPest || purpose || '',
            recorder: recorder || '',
            note: note || '追加登録による入庫'
          });
        }
      } else {
        mat = {
          id: uid('mat'),
          type: materialType,
          category: materialType === '農薬' ? (category || 'その他') : '',
          name: cleanName,
          activeIngredient: activeIngredient || '',
          purpose: purpose || (materialType === '肥料' ? '元肥・基肥' : ''),
          regNumber: regNumber || '',
          capacity: capacity || '',
          unit: unit || (materialType === '農薬' ? 'mL' : 'kg'),
          formulation: formulation || '',
          storage: storage || (materialType === '農薬' ? '農薬庫A' : '肥料庫A'),
          supplier: supplier || '',
          expiryDate: expiryDate || '',
          openingStock: num(quantity),
          actualStock: null,
          actualStockDate: '',
          sdsRevisionDate: sdsRevisionDate || '',
          sdsLastCheckedDate: sdsRevisionDate || sdsUrl ? (date || todayISO()) : '',
          sdsUrl: sdsUrl || '',
          sdsStatusOverride: '',
          photoDataUrl: photoDataUrl || '',
          note: note || '',
          createdAt: date || todayISO()
        };
        this.state.materials.push(mat);
      }
    } else if (actionType === '入庫' || actionType === '出庫' || actionType === '廃棄') {
      if (!mat) {
        // 未登録名での入出庫は自動登録して整合性を保つ
        mat = {
          id: uid('mat'),
          type: materialType,
          category: materialType === '農薬' ? (category || 'その他') : '',
          name: cleanName,
          activeIngredient: activeIngredient || '',
          purpose: purpose || '',
          regNumber: regNumber || '',
          capacity: capacity || '',
          unit: unit || (materialType === '農薬' ? 'mL' : 'kg'),
          formulation: formulation || '',
          storage: storage || '',
          supplier: supplier || '',
          expiryDate: expiryDate || '',
          openingStock: 0,
          actualStock: null,
          actualStockDate: '',
          sdsRevisionDate: sdsRevisionDate || '',
          sdsLastCheckedDate: '',
          sdsUrl: sdsUrl || '',
          sdsStatusOverride: '',
          photoDataUrl: photoDataUrl || '',
          note: note || '',
          createdAt: date || todayISO()
        };
        this.state.materials.push(mat);
      }
      this.state.stockTransactions.unshift({
        id: uid('tx'),
        date: date || todayISO(),
        materialType,
        actionType,
        materialId: mat.id,
        materialName: mat.name,
        quantity: num(quantity),
        unit: unit || mat.unit,
        locationOrSupplier: storage || supplier || '',
        varietyOrExpiry: expiryDate || '',
        targetOrGoal: targetPest || purpose || '',
        recorder: recorder || '',
        note: note || ''
      });
      this.state.stockTransactions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    } else if (actionType === '棚卸') {
      if (!mat) throw new Error('棚卸対象の資材が見つかりません。');
      mat.actualStock = num(quantity);
      mat.actualStockDate = date || todayISO();
      if (note) mat.note = note;
    } else if (actionType === 'SDS更新') {
      if (!mat) throw new Error('SDS更新対象の資材が見つかりません。');
      if (sdsRevisionDate) mat.sdsRevisionDate = sdsRevisionDate;
      mat.sdsLastCheckedDate = date || todayISO();
      if (sdsUrl) mat.sdsUrl = sdsUrl;
      mat.sdsStatusOverride = '最新(変更なし)';
      if (note) mat.note = note;
    }

    this.save();
    return mat;
  }

  updateMaterial(id, patch) {
    const mat = this.state.materials.find((m) => m.id === id);
    if (!mat) return;
    const oldName = mat.name;
    Object.assign(mat, patch);
    // 資材名が変更された場合はトランザクション・日誌の参照名も追従
    if (patch.name && patch.name !== oldName) {
      this.state.stockTransactions.forEach((tx) => {
        if (tx.materialId === id || tx.materialName === oldName) {
          tx.materialName = patch.name;
        }
      });
      this.state.cultivationLogs.forEach((log) => {
        if (mat.type === '農薬' && log.pesticideName === oldName) {
          log.pesticideName = patch.name;
        }
        if (mat.type === '肥料' && log.fertilizerName === oldName) {
          log.fertilizerName = patch.name;
        }
      });
    }
    this.save();
  }

  deleteMaterial(id) {
    this.state.materials = this.state.materials.filter((m) => m.id !== id);
    this.state.stockTransactions = this.state.stockTransactions.filter((t) => t.materialId !== id);
    this.save();
  }

  deleteTransaction(id) {
    this.state.stockTransactions = this.state.stockTransactions.filter((t) => t.id !== id);
    this.save();
  }

  markSdsChecked(id) {
    const mat = this.state.materials.find((m) => m.id === id);
    if (!mat) return;
    mat.sdsLastCheckedDate = todayISO();
    mat.sdsStatusOverride = '最新(変更なし)';
    this.save();
  }

  // --- 選択肢マスタ編集 ---
  updateMasterList(key, items) {
    this.state.masters[key] = items.map((s) => s.trim()).filter(Boolean);
    this.save();
  }

  // --- バックアップ / 復元 ---
  exportJson() {
    return JSON.stringify(this.state, null, 2);
  }

  importJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || !Array.isArray(parsed.cultivationLogs) || !Array.isArray(parsed.materials)) {
      throw new Error('バックアップJSONの形式が正しくありません。');
    }
    this.state = {
      ...structuredClone(INITIAL_STATE),
      ...parsed,
      masters: {
        ...structuredClone(DEFAULT_MASTERS),
        ...(parsed.masters || {})
      }
    };
    this.save();
  }

  resetToInitial() {
    this.state = structuredClone(INITIAL_STATE);
    this.save();
  }

  // --- 集計・在庫計算（2-7-1 / 2-5-1 / ダッシュボード） ---
  getInventoryLedger(type) {
    const mats = this.state.materials.filter((m) => m.type === type);
    return mats.map((mat, index) => {
      const txs = this.state.stockTransactions.filter(
        (t) => t.materialType === type && (t.materialId === mat.id || t.materialName === mat.name)
      );
      const totalIn = txs
        .filter((t) => t.actionType === '入庫')
        .reduce((sum, t) => sum + num(t.quantity), 0);
      const txOut = txs
        .filter((t) => t.actionType === '出庫' || t.actionType === '廃棄')
        .reduce((sum, t) => sum + num(t.quantity), 0);

      // 2-2-1 栽培日誌一覧からの自動引落
      const logOut = this.state.cultivationLogs.reduce((sum, log) => {
        if (type === '農薬' && log.pesticideUsed && log.pesticideName === mat.name) {
          return sum + num(log.pesticideAmount);
        }
        if (type === '肥料' && log.fertilizerUsed && log.fertilizerName === mat.name) {
          return sum + num(log.fertilizerAmount);
        }
        return sum;
      }, 0);

      const totalOut = Number((txOut + logOut).toFixed(3));
      const openingStock = num(mat.openingStock);
      const currentStock = Number((openingStock + totalIn - totalOut).toFixed(3));
      const hasActual = mat.actualStock !== null && mat.actualStock !== '' && mat.actualStock !== undefined;
      const discrepancy = hasActual ? Number((num(mat.actualStock) - currentStock).toFixed(3)) : null;

      return {
        no: index + 1,
        ...mat,
        openingStock,
        totalIn: Number(totalIn.toFixed(3)),
        txOut: Number(txOut.toFixed(3)),
        logOut: Number(logOut.toFixed(3)),
        totalOut,
        currentStock,
        discrepancy,
        sds: computeSdsStatus(mat)
      };
    });
  }

  getDashboardStats() {
    const logs = this.state.cultivationLogs;
    const pesticides = this.getInventoryLedger('農薬');
    const fertilizers = this.getInventoryLedger('肥料');
    const allInventory = [...pesticides, ...fertilizers];

    const uniqueDates = new Set(logs.map((l) => l.date).filter(Boolean));
    let totalHarvest = 0;
    let totalDiscarded = 0;
    let totalShippableWeight = 0;

    const varietyMap = new Map();
    this.state.masters.varieties.forEach((v) => {
      varietyMap.set(v, { variety: v, harvest: 0, discarded: 0, shippable: 0, weightKg: 0 });
    });

    logs.forEach((l) => {
      const h = num(l.harvestBunches);
      const d = num(l.discardedBunches);
      const s = Math.max(0, h - d);
      const w = num(l.shippableWeightKg);
      totalHarvest += h;
      totalDiscarded += d;
      totalShippableWeight += w;

      if (l.variety) {
        if (!varietyMap.has(l.variety)) {
          varietyMap.set(l.variety, { variety: l.variety, harvest: 0, discarded: 0, shippable: 0, weightKg: 0 });
        }
        const row = varietyMap.get(l.variety);
        row.harvest += h;
        row.discarded += d;
        row.shippable += s;
        row.weightKg = Number((row.weightKg + w).toFixed(2));
      }
    });

    const totalShippable = Math.max(0, totalHarvest - totalDiscarded);
    const overallDiscardRate = totalHarvest > 0 ? (totalDiscarded / totalHarvest) * 100 : 0;

    const discrepancyCount = allInventory.filter(
      (item) => item.discrepancy !== null && Math.abs(item.discrepancy) > 0.0001
    ).length;

    const sdsAlertCount = allInventory.filter((item) => item.sds.tone !== 'ok').length;
    const lowStockCount = allInventory.filter((item) => item.currentStock <= 0).length;

    const pesticideByCategory = this.state.masters.pesticideCategories.map((cat) => {
      const items = pesticides.filter((p) => (p.category || 'その他') === cat);
      const names = new Set(items.map((p) => p.name));
      const inCount = this.state.stockTransactions.filter(
        (t) => t.materialType === '農薬' && t.actionType === '入庫' && names.has(t.materialName)
      ).length;
      const outTxCount = this.state.stockTransactions.filter(
        (t) =>
          t.materialType === '農薬' &&
          (t.actionType === '出庫' || t.actionType === '廃棄') &&
          names.has(t.materialName)
      ).length;
      const outLogCount = logs.filter((l) => l.pesticideUsed && names.has(l.pesticideName)).length;
      return { category: cat, count: items.length, inCount, outCount: outTxCount + outLogCount };
    });

    const fertilizerByPurpose = this.state.masters.fertilizerPurposes.map((purp) => {
      const items = fertilizers.filter((f) => (f.purpose || 'その他') === purp);
      const names = new Set(items.map((f) => f.name));
      const inCount = this.state.stockTransactions.filter(
        (t) => t.materialType === '肥料' && t.actionType === '入庫' && names.has(t.materialName)
      ).length;
      const outTxCount = this.state.stockTransactions.filter(
        (t) =>
          t.materialType === '肥料' &&
          (t.actionType === '出庫' || t.actionType === '廃棄') &&
          names.has(t.materialName)
      ).length;
      const outLogCount = logs.filter((l) => l.fertilizerUsed && names.has(l.fertilizerName)).length;
      return { purpose: purp, count: items.length, inCount, outCount: outTxCount + outLogCount };
    });

    return {
      logDays: uniqueDates.size,
      totalLogCount: logs.length,
      totalHarvest,
      totalDiscarded,
      totalShippable,
      overallDiscardRate,
      totalShippableWeight: Number(totalShippableWeight.toFixed(1)),
      pesticideCount: pesticides.length,
      fertilizerCount: fertilizers.length,
      totalMaterials: allInventory.length,
      discrepancyCount,
      sdsAlertCount,
      lowStockCount,
      pesticideByCategory,
      fertilizerByPurpose,
      varietySummary: Array.from(varietyMap.values())
    };
  }
}

export const store = new AppStore();
