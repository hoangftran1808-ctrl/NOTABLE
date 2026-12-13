export const SUPPORTED_PASTE_IMAGE_MIMES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const SUPPORTED_PASTE_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

export const DEFAULT_PASTE_MAX_EDGE = 1600;
export const MIN_PASTED_IMAGE_SIZE = 96;
export const MAX_PASTED_IMAGE_WIDTH_RATIO = 0.52;
export const MAX_PASTED_IMAGE_HEIGHT_RATIO = 0.55;

export interface PastedImageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PastedImageData {
  dataUrl: string;
  width: number;
  height: number;
  mimeType: string;
}

export interface ComputeInsertedImageRectOptions {
  allowNegativeCoords?: boolean;
  margin?: number;
  staggerIndex?: number;
}

export function isSupportedImageFile(
  file: Pick<File, 'type' | 'name'> | null | undefined
): boolean {
  if (!file) return false;

  const mime = (file.type || '').toLowerCase().trim();
  if (SUPPORTED_PASTE_IMAGE_MIMES.has(mime)) {
    return true;
  }

  if (mime === '') {
    return SUPPORTED_PASTE_IMAGE_EXT_RE.test(file.name || '');
  }

  return false;
}

export function extractImageFileFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined
): File | null {
  if (!dataTransfer) return null;

  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item && item.kind === 'file' && typeof item.getAsFile === 'function') {
        const file = item.getAsFile();
        if (isSupportedImageFile(file)) {
          return file;
        }
      }
    }
  }

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      const file = dataTransfer.files[i];
      if (isSupportedImageFile(file)) {
        return file;
      }
    }
  }

  return null;
}

export function computeInsertedImageRect(
  naturalWidth: number,
  naturalHeight: number,
  targetBounds: { width: number; height: number },
  anchor?: { x: number; y: number },
  options?: ComputeInsertedImageRectOptions
): PastedImageRect {
  const safeNatW =
    Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 480;
  const safeNatH =
    Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 320;
  const safeBoundW =
    Number.isFinite(targetBounds?.width) && targetBounds.width > 0
      ? targetBounds.width
      : 1200;
  const safeBoundH =
    Number.isFinite(targetBounds?.height) && targetBounds.height > 0
      ? targetBounds.height
      : 675;

  const maxW = Math.max(
    MIN_PASTED_IMAGE_SIZE,
    Math.round(safeBoundW * MAX_PASTED_IMAGE_WIDTH_RATIO)
  );
  const maxH = Math.max(
    MIN_PASTED_IMAGE_SIZE,
    Math.round(safeBoundH * MAX_PASTED_IMAGE_HEIGHT_RATIO)
  );

  let w = safeNatW;
  let h = safeNatH;

  if (w > maxW || h > maxH) {
    const scaleDown = Math.min(maxW / w, maxH / h);
    w *= scaleDown;
    h *= scaleDown;
  }

  if (Math.max(w, h) < MIN_PASTED_IMAGE_SIZE) {
    const scaleUp = Math.min(
      MIN_PASTED_IMAGE_SIZE / Math.max(w, h),
      maxW / w,
      maxH / h
    );
    w *= scaleUp;
    h *= scaleUp;
  }

  if (w < MIN_PASTED_IMAGE_SIZE && h < MIN_PASTED_IMAGE_SIZE) {
    const scaleMin = Math.min(
      MIN_PASTED_IMAGE_SIZE / Math.min(w, h),
      maxW / w,
      maxH / h
    );
    w *= scaleMin;
    h *= scaleMin;
  }

  const width = Math.max(48, Math.round(w));
  const height = Math.max(48, Math.round(h));

  const margin = Math.max(0, options?.margin ?? 16);
  const stagger = Math.max(0, (options?.staggerIndex ?? 0) % 6) * 24;

  let rawX: number;
  let rawY: number;

  if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
    rawX = anchor.x - width / 2;
    rawY = anchor.y - height / 2;
  } else {
    rawX = (safeBoundW - width) / 2 + stagger;
    rawY = (safeBoundH - height) / 2 + stagger;
  }

  if (options?.allowNegativeCoords) {
    return {
      x: Math.round(rawX),
      y: Math.round(rawY),
      width,
      height,
    };
  }

  const maxX = Math.max(margin, safeBoundW - width - margin);
  const maxY = Math.max(margin, safeBoundH - height - margin);
  const x = Math.round(Math.max(margin, Math.min(maxX, rawX)));
  const y = Math.round(Math.max(margin, Math.min(maxY, rawY)));

  return { x, y, width, height };
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error || new Error('Failed to read image blob'));
    };
    reader.readAsDataURL(blob);
  });
}

function readBlobSliceAsArrayBuffer(blobSlice: Blob): Promise<ArrayBuffer | null> {
  if (typeof blobSlice.arrayBuffer === 'function') {
    return blobSlice.arrayBuffer();
  }
  if (typeof FileReader === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise<ArrayBuffer | null>((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      resolve(reader.result instanceof ArrayBuffer ? reader.result : null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsArrayBuffer(blobSlice);
  });
}

async function tryReadPngDimensions(
  blob: Blob
): Promise<{ width: number; height: number } | null> {
  try {
    if (blob.size < 24 || typeof blob.slice !== 'function') return null;
    const headerSlice = blob.slice(0, 24);
    const buf = await readBlobSliceAsArrayBuffer(headerSlice);
    if (!buf || buf.byteLength < 24) return null;
    const bytes = new Uint8Array(buf);
    // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR chunk starts at byte 12
    if (
      bytes[0] !== 0x89 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x4e ||
      bytes[3] !== 0x47 ||
      bytes[12] !== 0x49 ||
      bytes[13] !== 0x48 ||
      bytes[14] !== 0x44 ||
      bytes[15] !== 0x52
    ) {
      return null;
    }
    const view = new DataView(buf);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0 && width <= 32768 && height <= 32768) {
      return { width, height };
    }
  } catch {
    // Ignore malformed PNG header
  }
  return null;
}

export async function resizeImageDataUrlIfNeeded(
  fileOrBlob: Blob,
  maxEdge = DEFAULT_PASTE_MAX_EDGE
): Promise<PastedImageData> {
  const safeMaxEdge =
    Number.isFinite(maxEdge) && maxEdge >= 64
      ? Math.round(maxEdge)
      : DEFAULT_PASTE_MAX_EDGE;

  const rawDataUrl = await readBlobAsDataUrl(fileOrBlob);
  const mimeType = (fileOrBlob.type || 'image/png').toLowerCase().trim() || 'image/png';

  const pngDims =
    mimeType === 'image/png' ? await tryReadPngDimensions(fileOrBlob) : null;
  const fallbackW = pngDims?.width ?? 480;
  const fallbackH = pngDims?.height ?? 320;

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      dataUrl: rawDataUrl,
      width: fallbackW,
      height: fallbackH,
      mimeType,
    };
  }

  const probeCanvas = document.createElement('canvas');
  let probeCtx: CanvasRenderingContext2D | null = null;
  try {
    probeCtx = probeCanvas.getContext?.('2d') ?? null;
  } catch {
    probeCtx = null;
  }

  // Fallback an toàn cho môi trường jsdom (Vitest) khi không có 2D Canvas thực
  if (!probeCtx) {
    return {
      dataUrl: rawDataUrl,
      width: fallbackW,
      height: fallbackH,
      mimeType,
    };
  }

  const decodedImg = await new Promise<HTMLImageElement | null>((resolve) => {
    let settled = false;
    const finish = (img: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(img);
    };

    const timer = setTimeout(() => finish(null), 2500);
    const img = new Image();
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = rawDataUrl;
  });

  if (!decodedImg) {
    probeCanvas.width = 0;
    probeCanvas.height = 0;
    return {
      dataUrl: rawDataUrl,
      width: fallbackW,
      height: fallbackH,
      mimeType,
    };
  }

  const natW = decodedImg.naturalWidth || decodedImg.width || fallbackW;
  const natH = decodedImg.naturalHeight || decodedImg.height || fallbackH;

  if (Math.max(natW, natH) <= safeMaxEdge) {
    probeCanvas.width = 0;
    probeCanvas.height = 0;
    return {
      dataUrl: rawDataUrl,
      width: natW,
      height: natH,
      mimeType,
    };
  }

  const scale = safeMaxEdge / Math.max(natW, natH);
  const newW = Math.max(1, Math.round(natW * scale));
  const newH = Math.max(1, Math.round(natH * scale));

  probeCanvas.width = newW;
  probeCanvas.height = newH;
  probeCtx.imageSmoothingEnabled = true;
  probeCtx.imageSmoothingQuality = 'high';
  probeCtx.drawImage(decodedImg, 0, 0, newW, newH);

  const outMime = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const outDataUrl =
    outMime === 'image/jpeg'
      ? probeCanvas.toDataURL('image/jpeg', 0.88)
      : probeCanvas.toDataURL('image/png');

  probeCanvas.width = 0;
  probeCanvas.height = 0;

  return {
    dataUrl: outDataUrl || rawDataUrl,
    width: newW,
    height: newH,
    mimeType: outMime,
  };
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') {
    return false;
  }

  const el = target as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }

  if (el.isContentEditable) {
    return true;
  }

  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"]')) {
    return true;
  }

  return false;
}
