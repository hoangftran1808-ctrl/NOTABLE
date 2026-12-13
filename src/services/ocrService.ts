import type { OcrResult } from '../types/notebook';
import { normalizeVietnameseText } from '../utils/id';
import { SimpleLruCache } from '../utils/perfUtils';
import { checkNativeHealth, isNativeMacApp, recognizeWithAppleVision } from './nativeBridge';

const GEMINI_KEY_STORAGE = 'kemnote_gemini_api_key';
const OCR_CACHE_LIMIT = 64;
const ocrResultCache = new SimpleLruCache<string, OcrResult>(OCR_CACHE_LIMIT);

export function clearOcrCache(): void {
  ocrResultCache.clear();
}

function computeImageSignature(dataUrl: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const len = dataUrl.length;
  const step = len > 4096 ? Math.max(1, Math.floor(len / 2048)) : 1;
  for (let i = 0; i < len; i += step) {
    const c = dataUrl.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${len}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

function cloneOcrResult(result: OcrResult): OcrResult {
  return {
    ...result,
    lines: result.lines.map((l) => ({
      ...l,
      bbox: [...l.bbox] as [number, number, number, number],
    })),
  };
}

export function getOptionalGeminiApiKey(): string {
  try {
    return typeof localStorage !== 'undefined'
      ? (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim()
      : '';
  } catch {
    return '';
  }
}

export function setOptionalGeminiApiKey(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (key.trim()) {
        localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
      } else {
        localStorage.removeItem(GEMINI_KEY_STORAGE);
      }
    }
  } catch {
    // Ignore storage error
  }
}

async function recognizeWithOptionalGemini(
  imageDataUrl: string,
  apiKey: string
): Promise<OcrResult> {
  const commaIdx = imageDataUrl.indexOf(',');
  const base64Data = commaIdx >= 0 ? imageDataUrl.slice(commaIdx + 1) : imageDataUrl;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const prompt =
    'Read the handwritten Vietnamese/English text or mathematical formula in this image. ' +
    'If it is a mathematical formula, output clean KaTeX-compatible LaTeX (without $$ delimiters). ' +
    'If it is regular text, output the exact Vietnamese/English text with proper diacritics. ' +
    'Return ONLY the recognized text or LaTeX, nothing else.';

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: 'image/png',
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 256,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini Vision HTTP ${res.status}`);
  }

  const json = await res.json();
  const rawText =
    json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = normalizeVietnameseText(String(rawText))
    .replace(/^```(?:latex|tex)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  return {
    text: cleaned,
    lines: cleaned
      ? [{ text: cleaned, confidence: 0.92, bbox: [0.05, 0.1, 0.9, 0.8] }]
      : [],
    engine: 'gemini-vision',
  };
}

/**
 * Điều phối nhận diện chữ viết tay & công thức Toán:
 * 1. Ưu tiên tuyệt đối Apple Vision Framework (offline 100% trên macOS Native App).
 * 2. Nếu chạy trên Web độc lập và có cấu hình Gemini API Key dự phòng -> gọi Gemini Vision.
 * 3. Nếu không có cả hai -> trả về engine 'fallback' an toàn để người dùng nhập/chuyển LaTeX nhanh.
 */
export async function recognizeHandwritingImage(imageDataUrl: string): Promise<OcrResult> {
  if (!imageDataUrl) {
    return { text: '', lines: [], engine: 'fallback' };
  }

  const cacheKey = computeImageSignature(imageDataUrl);
  const cached = ocrResultCache.get(cacheKey);
  if (cached) {
    return cloneOcrResult(cached);
  }

  await checkNativeHealth();

  if (isNativeMacApp()) {
    try {
      const visionResult = await recognizeWithAppleVision(imageDataUrl);
      const result: OcrResult = {
        text: normalizeVietnameseText(visionResult.text),
        lines: visionResult.lines.map((l) => ({
          ...l,
          text: normalizeVietnameseText(l.text),
        })),
        engine: 'apple-vision',
      };
      if (result.text.trim().length > 0) {
        ocrResultCache.set(cacheKey, cloneOcrResult(result));
      }
      return result;
    } catch (err) {
      console.warn('Apple Vision OCR error, checking fallback:', err);
    }
  }

  const geminiKey = getOptionalGeminiApiKey();
  if (geminiKey) {
    try {
      const result = await recognizeWithOptionalGemini(imageDataUrl, geminiKey);
      if (result.text.trim().length > 0) {
        ocrResultCache.set(cacheKey, cloneOcrResult(result));
      }
      return result;
    } catch (err) {
      console.warn('Optional Gemini OCR failed:', err);
    }
  }

  return {
    text: '',
    lines: [],
    engine: 'fallback',
  };
}
