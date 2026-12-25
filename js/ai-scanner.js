/**
 * 農薬・肥料ラベル写真の AI 自動読み取りモジュール（Gemini Interactions REST API）
 * APIキーは端末内の localStorage にのみ保存され、GitHub や第三者サーバーには送信されません。
 */

const API_KEY_STORAGE = 'ggap_gemini_api_key_v1';
const GEMINI_MODEL = 'gemini-helium';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1/interactions';

export function getGeminiApiKey() {
  try {
    return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setGeminiApiKey(key) {
  const clean = (key || '').trim();
  if (!clean) {
    localStorage.removeItem(API_KEY_STORAGE);
  } else {
    localStorage.setItem(API_KEY_STORAGE, clean);
  }
}

/**
 * 読み取り用に解像度を最適化（文字が鮮明に読める最大1280px）＋ 保存用サムネイル（最大480px）を同時生成
 */
export function prepareImagesFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('対応していない画像形式です'));
      img.onload = () => {
        const renderJpeg = (maxEdge, quality) => {
          const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', quality);
        };
        const ocrDataUrl = renderJpeg(1280, 0.84);
        const thumbDataUrl = renderJpeg(480, 0.72);
        const base64 = ocrDataUrl.replace(/^data:image\/\w+;base64,/, '');
        resolve({ ocrDataUrl, thumbDataUrl, base64, mimeType: 'image/jpeg' });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    materialType: {
      type: 'string',
      enum: ['農薬', '肥料'],
      description: '農薬か肥料かを判定'
    },
    materialName: {
      type: 'string',
      description: '商品名・農薬名・肥料名（正式表記）'
    },
    category: {
      type: 'string',
      enum: ['虫(殺虫剤)', '菌(殺菌剤)', '草(除草剤)', '展(展着剤)', '調(植調剤)', 'その他', ''],
      description: '農薬の場合の区分。肥料なら空文字'
    },
    purpose: {
      type: 'string',
      description: '主な用途（殺虫/殺菌/除草/展着/植物成長調整/元肥・基肥/追肥/葉面散布/土壌改良/その他）'
    },
    activeIngredient: {
      type: 'string',
      description: '有効成分と含有率（農薬）または保証成分N-P-K等（肥料）'
    },
    regNumber: {
      type: 'string',
      description: '農林水産省登録番号（例: 第20577号）または肥料登録番号（例: 生第12345号）。不明なら空文字'
    },
    capacity: {
      type: 'string',
      description: '内容量・規格の数値のみ（例: 500、20）。不明なら空文字'
    },
    unit: {
      type: 'string',
      enum: ['mL', 'L', 'g', 'kg', '本', '袋', '缶', '箱', ''],
      description: '内容量の単位（mlはmLに統一）'
    },
    formulation: {
      type: 'string',
      description: '農薬の剤型（フロアブル/乳剤/水和剤/顆粒水和剤/液剤/粒剤/粉剤/その他）。肥料や不明なら空文字'
    },
    supplier: {
      type: 'string',
      description: '製造・販売メーカー名（例: シンジェンタ ジャパン株式会社）'
    },
    expiryDate: {
      type: 'string',
      description: '最終有効年月や使用期限が印字されていればYYYY-MM-DD形式（年月のみなら月末日または01日）。なければ空文字'
    },
    targetPest: {
      type: 'string',
      description: 'ラベルから読み取れる適用病害虫や施肥目的の要点（短く）'
    },
    confidenceNote: {
      type: 'string',
      description: '読み取れなかった項目や人が確認すべき点があれば短く日本語で記載'
    }
  },
  required: [
    'materialType',
    'materialName',
    'category',
    'purpose',
    'activeIngredient',
    'regNumber',
    'capacity',
    'unit',
    'formulation',
    'supplier',
    'expiryDate',
    'targetPest',
    'confidenceNote'
  ]
};

function extractTextFromInteraction(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  if (Array.isArray(data?.steps)) {
    const modelSteps = data.steps.filter((s) => s.type === 'model_output');
    const lastStep = modelSteps[modelSteps.length - 1];
    if (lastStep && Array.isArray(lastStep.content)) {
      const txt = lastStep.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('');
      if (txt.trim()) return txt.trim();
    }
  }
  if (Array.isArray(data?.outputs)) {
    const texts = data.outputs
      .filter((o) => o.type === 'text' && typeof o.text === 'string')
      .map((o) => o.text);
    if (texts.length) return texts.join('').trim();
  }
  return '';
}

/**
 * ラベル画像（base64）を Gemini API で解析して構造化データを返す
 */
export async function analyzeMaterialLabel(base64Image, mimeType = 'image/jpeg') {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('NO_API_KEY');
  }

  const prompt = [
    'あなたは日本の農業（GLOBALG.A.P. 野菜栽培管理）の専門アシスタントです。',
    '添付された農薬または肥料のパッケージ・ラベル写真から、台帳登録に必要な情報を正確に読み取り、指定のJSONスキーマで返してください。',
    '・写真から読み取れない項目は推測せず空文字 "" にしてください。',
    '・農薬登録番号は「第○○号」形式、肥料登録番号はラベル記載通りに抽出してください。',
    '・容量は数値のみ（例: 500）、単位は mL / L / g / kg などに分けてください。'
  ].join('\n');

  const body = {
    model: GEMINI_MODEL,
    store: false,
    input: [
      { type: 'text', text: prompt },
      { type: 'image', data: base64Image, mime_type: mimeType }
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: RESPONSE_SCHEMA
    }
  };

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      errMsg = errJson?.error?.message || errMsg;
    } catch {
      // ignore
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new Error(`APIキーまたは権限エラー: ${errMsg}`);
    }
    throw new Error(`AI読み取りエラー: ${errMsg}`);
  }

  const data = await res.json();
  const rawText = extractTextFromInteraction(data);
  if (!rawText) {
    throw new Error('AIから読み取り結果を取得できませんでした。もう少し明るい場所でラベル全体が写るように撮影してください。');
  }

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  return {
    materialType: parsed.materialType === '肥料' ? '肥料' : '農薬',
    materialName: parsed.materialName || '',
    category: parsed.category || '',
    purpose: parsed.purpose || '',
    activeIngredient: parsed.activeIngredient || '',
    regNumber: parsed.regNumber || '',
    capacity: parsed.capacity || '',
    unit: parsed.unit || (parsed.materialType === '肥料' ? 'kg' : 'mL'),
    formulation: parsed.formulation || '',
    supplier: parsed.supplier || '',
    expiryDate: parsed.expiryDate || '',
    targetPest: parsed.targetPest || '',
    confidenceNote: parsed.confidenceNote || ''
  };
}
