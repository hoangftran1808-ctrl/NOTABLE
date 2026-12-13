import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoteSurface } from '../src/components/editor/NoteSurface';
import {
  SettingsModal,
  type SettingsModalSavePayload,
} from '../src/components/modals/SettingsModal';
import { createSampleNotebook } from '../src/data/sampleNotebook';
import {
  exportCurrentPageToPngBlob,
  exportNotebookToDocxBlob,
  exportNotebookToPdfBlob,
} from '../src/services/exportService';
import * as ocrService from '../src/services/ocrService';
import {
  composeFullPageCanvas,
  PAPER_THEME_COLORS,
  renderSurfaceToCanvas,
} from '../src/services/pageCompositor';
import { createBlankDotPage } from '../src/services/slideImporter';
import type { Notebook, PenToolConfig } from '../src/types/notebook';
import {
  ACCENT_THEME_PRESETS,
  applyAccentThemeToDocument,
  computePaperPatternBackground,
  DEFAULT_USER_SETTINGS,
  getExportScaleForQuality,
  hexToRgba,
  isHexColorDark,
  LEGACY_PAPER_THEME_STORAGE_KEY,
  loadUserSettings,
  normalizeHexColor,
  PAPER_THEME_PRESETS,
  resetUserSettings,
  resolvePaperPalette,
  sanitizeUserSettings,
  saveUserSettings,
  USER_SETTINGS_STORAGE_KEY,
  type AppUserSettings,
  type PaperPatternType,
} from '../src/utils/userSettings';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const DEFAULT_PEN_CONFIG: PenToolConfig = {
  activeTool: 'gel',
  color: '#2C241B',
  size: 5,
  fontFamily: 'Mali',
  fontSize: 23,
  autoMagicEnabled: true,
  autoMagicDelayMs: 950,
  autoMagicMode: 'text-only',
};

beforeAll(() => {
  if (typeof Blob !== 'undefined' && typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function arrayBufferPolyfill(): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () =>
          reject(reader.error || new Error('Failed to read Blob as ArrayBuffer'));
        reader.readAsArrayBuffer(this);
      });
    };
  }
});

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function readBlobAsUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    const ab = await blob.arrayBuffer();
    return new Uint8Array(ab);
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('userSettingsAndThemes — Bảng màu giấy mở rộng, Trung tâm Cài đặt 4 Tab & Xuất bản', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1. MODULE THUẦN: src/utils/userSettings.ts
  // =========================================================================
  describe('1. Module thuần src/utils/userSettings.ts', () => {
    it('PAPER_THEME_PRESETS có đủ 10 preset (8 sáng + 2 tối slate-blueprint, midnight-ink) và ACCENT_THEME_PRESETS có đủ 4 màu nhấn', () => {
      expect(PAPER_THEME_PRESETS).toHaveLength(10);

      const ids = PAPER_THEME_PRESETS.map((p) => p.id);
      expect(ids).toEqual([
        'warm-cream',
        'soft-ivory',
        'vintage-oat',
        'matcha-mist',
        'sakura-blush',
        'sky-pastel',
        'lavender-milk',
        'peach-latte',
        'slate-blueprint',
        'midnight-ink',
      ]);

      const darkPresets = PAPER_THEME_PRESETS.filter((p) => p.isDark);
      expect(darkPresets.map((p) => p.id)).toEqual([
        'slate-blueprint',
        'midnight-ink',
      ]);
      expect(PAPER_THEME_PRESETS.filter((p) => !p.isDark)).toHaveLength(8);

      // Mỗi preset đều có hex hợp lệ và khớp PAPER_THEME_COLORS
      for (const preset of PAPER_THEME_PRESETS) {
        expect(preset.bg).toMatch(/^#[0-9A-F]{6}$/);
        expect(preset.dot).toMatch(/^#[0-9A-F]{6}$/);
        expect(PAPER_THEME_COLORS[preset.id].bg).toBe(preset.bg);
        expect(PAPER_THEME_COLORS[preset.id].dot).toBe(preset.dot);
      }

      expect(ACCENT_THEME_PRESETS).toHaveLength(4);
      expect(ACCENT_THEME_PRESETS.map((a) => a.id)).toEqual([
        'coral',
        'sage',
        'indigo',
        'berry',
      ]);
    });

    it('resolvePaperPalette trả đúng { bg, dot, isDark } cho 10 preset, tự tính isDark cho custom và fallback an toàn khi hex hỏng', () => {
      for (const preset of PAPER_THEME_PRESETS) {
        const resolved = resolvePaperPalette(preset.id);
        expect(resolved).toEqual({
          bg: preset.bg,
          dot: preset.dot,
          isDark: preset.isDark,
        });
      }

      // Custom nền tối -> isDark = true
      const customDark = resolvePaperPalette('custom', {
        customPaperBg: '#121826',
        customPaperDot: '#3a4a6b',
      });
      expect(customDark).toEqual({
        bg: '#121826',
        dot: '#3A4A6B',
        isDark: true,
      });

      // Custom nền sáng dạng rút gọn 3 ký tự -> mở rộng 6 ký tự & isDark = false
      const customLight = resolvePaperPalette('custom', {
        customPaperBg: ' #fed ',
        customPaperDot: '#abc',
      });
      expect(customLight).toEqual({
        bg: '#FFEEDD',
        dot: '#AABBCC',
        isDark: false,
      });

      // Failure case: màu hex không hợp lệ -> fallback về #FAF3E0 / #C8BBAE
      const invalidCustom = resolvePaperPalette('custom', {
        customPaperBg: 'not-a-color',
        customPaperDot: '#ZZZZZZ',
      });
      expect(invalidCustom).toEqual({
        bg: '#FAF3E0',
        dot: '#C8BBAE',
        isDark: false,
      });

      // Theme lạ / undefined -> fallback về warm-cream
      expect(resolvePaperPalette('unknown-theme')).toEqual({
        bg: '#FAF3E0',
        dot: '#C8BBAE',
        isDark: false,
      });
      expect(resolvePaperPalette(undefined)).toEqual({
        bg: '#FAF3E0',
        dot: '#C8BBAE',
        isDark: false,
      });
    });

    it('normalizeHexColor, isHexColorDark và hexToRgba xử lý chính xác cả biên và dữ liệu hỏng', () => {
      expect(normalizeHexColor('#0f8', '#000000')).toBe('#00FF88');
      expect(normalizeHexColor('#1a2b3c', '#000000')).toBe('#1A2B3C');
      expect(normalizeHexColor('rgb(0,0,0)', '#FAF3E0')).toBe('#FAF3E0');
      expect(normalizeHexColor(null, '#FAF3E0')).toBe('#FAF3E0');

      expect(isHexColorDark('#000000')).toBe(true);
      expect(isHexColorDark('#1A1B26')).toBe(true);
      expect(isHexColorDark('#FFFFFF')).toBe(false);
      expect(isHexColorDark('#FAF3E0')).toBe(false);

      expect(hexToRgba('#FF0080', 50)).toBe('rgba(255, 0, 128, 0.5)');
      expect(hexToRgba('#000000', -20)).toBe('rgba(0, 0, 0, 0)');
      expect(hexToRgba('#FFFFFF', 250)).toBe('rgba(255, 255, 255, 1)');
      expect(hexToRgba('bad', Number.NaN)).toBe('rgba(200, 187, 174, 0.85)');
    });

    it('computePaperPatternBackground sinh CSS chuẩn cho 4 kiểu (dots, grid, lined, blank) và giữ backgroundPosition dương [0, step) với pan âm lớn', () => {
      const dots = computePaperPatternBackground('dots', 22, '#C8BBAE', 85, 10, 15, 1);
      expect(dots.backgroundImage).toContain('radial-gradient(rgba(200, 187, 174, 0.85)');
      expect(dots.backgroundSize).toBe('22.000px 22.000px');
      expect(dots.backgroundPosition).toBe('10.000px 15.000px');

      const grid = computePaperPatternBackground('grid', 24, '#475569', 80, 0, 0, 1);
      expect(grid.backgroundImage).toContain('linear-gradient(to right, rgba(71, 85, 105, 0.8) 1px, transparent 1px)');
      expect(grid.backgroundImage).toContain('linear-gradient(to bottom, rgba(71, 85, 105, 0.8) 1px, transparent 1px)');
      expect(grid.backgroundSize).toBe('24.000px 24.000px');

      const lined = computePaperPatternBackground('lined', 28, '#A9C2A1', 60, 123, 5, 1);
      expect(lined.backgroundImage).toBe(
        'linear-gradient(to bottom, rgba(169, 194, 161, 0.6) 1px, transparent 1px)'
      );
      expect(lined.backgroundSize).toBe('100% 28.000px');
      expect(lined.backgroundPosition).toBe('0px 5.000px');

      const blank = computePaperPatternBackground('blank', 22, '#C8BBAE', 85, -999, -888, 2);
      expect(blank).toEqual({
        backgroundImage: 'none',
        backgroundSize: 'auto',
        backgroundPosition: '0px 0px',
      });

      // Edge case: panX / panY âm rất lớn + zoom khác 1 -> backgroundPosition luôn nằm trong [0, step)
      const step = 22 * 1.5; // 33px
      const negPan = computePaperPatternBackground(
        'grid',
        22,
        '#C8BBAE',
        85,
        -50000,
        -30000,
        1.5
      );
      const [posXStr, posYStr] = negPan.backgroundPosition.split(' ');
      const posX = parseFloat(posXStr);
      const posY = parseFloat(posYStr);
      expect(posX).toBeGreaterThanOrEqual(0);
      expect(posX).toBeLessThan(step);
      expect(posY).toBeGreaterThanOrEqual(0);
      expect(posY).toBeLessThan(step);

      // Edge case: zoom = NaN, spacing = Infinity -> không bao giờ sinh NaN
      const nanCase = computePaperPatternBackground(
        'dots',
        Number.POSITIVE_INFINITY,
        '#C8BBAE',
        Number.NaN,
        Number.NaN,
        Number.NEGATIVE_INFINITY,
        Number.NaN
      );
      expect(nanCase.backgroundImage).not.toContain('NaN');
      expect(nanCase.backgroundSize).not.toContain('NaN');
      expect(nanCase.backgroundPosition).not.toContain('NaN');
    });

    it('getExportScaleForQuality trả 1.5 / 2.0 / 2.5 và fallback 2.0 cho đầu vào lạ', () => {
      expect(getExportScaleForQuality('standard')).toBe(1.5);
      expect(getExportScaleForQuality('high')).toBe(2.0);
      expect(getExportScaleForQuality('ultra')).toBe(2.5);
      expect(getExportScaleForQuality('super-4k')).toBe(2.0);
      expect(getExportScaleForQuality(undefined)).toBe(2.0);
    });

    it('sanitizeUserSettings kẹp giá trị biên và chống dữ liệu hỏng / sai kiểu', () => {
      expect(sanitizeUserSettings(null)).toEqual(DEFAULT_USER_SETTINGS);
      expect(sanitizeUserSettings('broken')).toEqual(DEFAULT_USER_SETTINGS);
      expect(sanitizeUserSettings([1, 2, 3])).toEqual(DEFAULT_USER_SETTINGS);

      const cleaned = sanitizeUserSettings({
        paperTheme: 'invalid-theme',
        customPaperBg: 'not-hex',
        customPaperDot: '#123',
        paperPattern: 'invalid',
        gridSpacing: 9999,
        gridOpacity: -5,
        accentTheme: 'neon-pink',
        defaultPageLayout: 'unknown-layout',
        strokeMinDistance: 99,
        showInfiniteHud: 'yes',
        autoCollapseSidebarOnHalfScreen: false,
        exportQuality: '8k',
        autoSaveDelayMs: 50,
      });

      expect(cleaned.paperTheme).toBe('warm-cream');
      expect(cleaned.customPaperBg).toBe('#FAF3E0');
      expect(cleaned.customPaperDot).toBe('#112233');
      expect(cleaned.paperPattern).toBe('dots');
      expect(cleaned.gridSpacing).toBe(36); // clamped max
      expect(cleaned.gridOpacity).toBe(20); // clamped min
      expect(cleaned.accentTheme).toBe('coral');
      expect(cleaned.defaultPageLayout).toBe('split');
      expect(cleaned.strokeMinDistance).toBe(5); // clamped max
      expect(cleaned.showInfiniteHud).toBe(true); // fallback boolean
      expect(cleaned.autoCollapseSidebarOnHalfScreen).toBe(false);
      expect(cleaned.exportQuality).toBe('high');
      expect(cleaned.autoSaveDelayMs).toBe(300); // clamped min

      // NaN / Infinity fallback về default
      const nanCleaned = sanitizeUserSettings({
        gridSpacing: Number.NaN,
        gridOpacity: Number.POSITIVE_INFINITY,
        strokeMinDistance: Number.NEGATIVE_INFINITY,
        autoSaveDelayMs: Number.NaN,
      });
      expect(nanCleaned.gridSpacing).toBe(DEFAULT_USER_SETTINGS.gridSpacing);
      expect(nanCleaned.gridOpacity).toBe(DEFAULT_USER_SETTINGS.gridOpacity);
      expect(nanCleaned.strokeMinDistance).toBe(DEFAULT_USER_SETTINGS.strokeMinDistance);
      expect(nanCleaned.autoSaveDelayMs).toBe(DEFAULT_USER_SETTINGS.autoSaveDelayMs);
    });

    it('loadUserSettings / saveUserSettings / resetUserSettings lưu đọc chuẩn, kế thừa key cũ và chịu lỗi localStorage', () => {
      // 1. Kế thừa kemnote_paper_theme_v1 cũ khi chưa có kemnote_user_settings_v1
      localStorage.setItem(LEGACY_PAPER_THEME_STORAGE_KEY, 'vintage-oat');
      const migrated = loadUserSettings();
      expect(migrated.paperTheme).toBe('vintage-oat');
      expect(migrated.paperPattern).toBe('dots');

      // 2. Lưu & đọc lại đầy đủ
      const customSettings: AppUserSettings = {
        ...DEFAULT_USER_SETTINGS,
        paperTheme: 'midnight-ink',
        paperPattern: 'grid',
        gridSpacing: 28,
        gridOpacity: 70,
        accentTheme: 'indigo',
        defaultPageLayout: 'stacked',
        strokeMinDistance: 0,
        showInfiniteHud: false,
        autoCollapseSidebarOnHalfScreen: false,
        exportQuality: 'ultra',
        autoSaveDelayMs: 900,
      };
      const saved = saveUserSettings(customSettings);
      expect(saved).toEqual(customSettings);
      expect(localStorage.getItem(LEGACY_PAPER_THEME_STORAGE_KEY)).toBe('midnight-ink');
      expect(loadUserSettings()).toEqual(customSettings);

      // 3. Reset về mặc định
      const reset = resetUserSettings();
      expect(reset).toEqual(DEFAULT_USER_SETTINGS);
      expect(loadUserSettings()).toEqual(DEFAULT_USER_SETTINGS);

      // 4. Failure case: JSON bị hỏng trong localStorage
      localStorage.setItem(USER_SETTINGS_STORAGE_KEY, '{broken-json');
      expect(loadUserSettings()).toEqual(DEFAULT_USER_SETTINGS);

      // 5. Failure case: localStorage.getItem / setItem ném lỗi (Private mode / Quota)
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      expect(loadUserSettings()).toEqual(DEFAULT_USER_SETTINGS);
      expect(() => saveUserSettings(customSettings)).not.toThrow();
      expect(() => resetUserSettings()).not.toThrow();
    });

    it('applyAccentThemeToDocument cập nhật CSS variables và data-accent-theme trên document.documentElement', () => {
      applyAccentThemeToDocument('indigo');
      const root = document.documentElement;
      expect(root.style.getPropertyValue('--accent-coral')).toBe('#4338CA');
      expect(root.style.getPropertyValue('--accent-coral-hover')).toBe('#3730A3');
      expect(root.style.getPropertyValue('--accent-coral-soft')).toBe('#E0E7FF');
      expect(root.dataset.accentTheme).toBe('indigo');

      applyAccentThemeToDocument('sage');
      expect(root.style.getPropertyValue('--accent-coral')).toBe('#15803D');
      expect(root.dataset.accentTheme).toBe('sage');

      // Trả lại mặc định coral
      applyAccentThemeToDocument('coral');
      expect(root.style.getPropertyValue('--accent-coral')).toBe('#EA580C');
    });
  });

  // =========================================================================
  // 2. UI TRUNG TÂM CÀI ĐẶT 4 TAB: SettingsModal.tsx
  // =========================================================================
  describe('2. UI Trung tâm Cài đặt 4 Tab (SettingsModal.tsx)', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(async () => {
      if (root) {
        await act(async () => {
          root?.unmount();
        });
        root = null;
      }
      container.remove();
    });

    it('hiển thị đủ 4 Tab, chuyển qua lại mượt mà và Tab 1 có đủ 10 swatch + Custom + Live Preview + 4 kiểu lưới + 4 màu nhấn + VI/EN', async () => {
      const onSave = vi.fn();
      const onClose = vi.fn();

      await act(async () => {
        root = createRoot(container);
        root.render(
          <SettingsModal
            lang="vi"
            visionReady={true}
            storageMode="macos-disk"
            storagePath="/Users/huyhoang/Library/Application Support/KemNotePixel"
            userSettings={DEFAULT_USER_SETTINGS}
            penConfig={DEFAULT_PEN_CONFIG}
            activePaperTheme="warm-cream"
            onSave={onSave}
            onClose={onClose}
          />
        );
      });

      const tabAppearance = container.querySelector(
        '[data-testid="settings-tab-appearance"]'
      ) as HTMLButtonElement;
      const tabWorkspace = container.querySelector(
        '[data-testid="settings-tab-workspace"]'
      ) as HTMLButtonElement;
      const tabRecognition = container.querySelector(
        '[data-testid="settings-tab-recognition"]'
      ) as HTMLButtonElement;
      const tabSystem = container.querySelector(
        '[data-testid="settings-tab-system"]'
      ) as HTMLButtonElement;

      expect(tabAppearance).not.toBeNull();
      expect(tabWorkspace).not.toBeNull();
      expect(tabRecognition).not.toBeNull();
      expect(tabSystem).not.toBeNull();
      expect(tabAppearance.getAttribute('aria-selected')).toBe('true');

      // Kiểm tra đủ 10 swatch màu nền + nút custom
      for (const preset of PAPER_THEME_PRESETS) {
        expect(
          container.querySelector(`[data-testid="paper-swatch-${preset.id}"]`)
        ).not.toBeNull();
      }
      const customSwatch = container.querySelector(
        '[data-testid="paper-swatch-custom"]'
      ) as HTMLButtonElement;
      expect(customSwatch).not.toBeNull();

      // Kiểm tra đủ 4 kiểu lưới giấy
      for (const pat of ['dots', 'grid', 'lined', 'blank']) {
        expect(
          container.querySelector(`[data-testid="paper-pattern-${pat}"]`)
        ).not.toBeNull();
      }

      // Kiểm tra đủ 4 màu nhấn
      for (const acc of ACCENT_THEME_PRESETS) {
        expect(
          container.querySelector(`[data-testid="accent-swatch-${acc.id}"]`)
        ).not.toBeNull();
      }

      // Live Paper Preview: chọn preset tối midnight-ink -> chữ đổi sang sáng (#F8FAFC / rgb(248, 250, 252))
      const preview = container.querySelector(
        '[data-testid="settings-live-paper-preview"]'
      ) as HTMLDivElement;
      expect(preview).not.toBeNull();

      const midnightBtn = container.querySelector(
        '[data-testid="paper-swatch-midnight-ink"]'
      ) as HTMLButtonElement;
      await act(async () => {
        midnightBtn.click();
      });
      expect(preview.style.backgroundColor).toBe('rgb(26, 27, 38)');
      expect(preview.style.color).toBe('rgb(248, 250, 252)');

      // Chọn kiểu lưới blank -> backgroundImage: 'none'
      const blankBtn = container.querySelector(
        '[data-testid="paper-pattern-blank"]'
      ) as HTMLButtonElement;
      await act(async () => {
        blankBtn.click();
      });
      expect(preview.style.backgroundImage).toBe('none');

      // Chọn Custom Color Picker và gõ mã hex tùy chỉnh
      await act(async () => {
        customSwatch.click();
      });
      const bgInput = container.querySelector(
        '[data-testid="custom-paper-bg-input"]'
      ) as HTMLInputElement;
      const dotInput = container.querySelector(
        '[data-testid="custom-paper-dot-input"]'
      ) as HTMLInputElement;
      expect(bgInput).not.toBeNull();
      expect(dotInput).not.toBeNull();

      await act(async () => {
        setNativeInputValue(bgInput, '#102030');
        setNativeInputValue(dotInput, '#506070');
      });
      expect(preview.style.backgroundColor).toBe('rgb(16, 32, 48)');
      expect(preview.style.color).toBe('rgb(248, 250, 252)');

      // Đổi ngôn ngữ sang EN
      const enBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('EN (English)')
      );
      expect(enBtn).toBeDefined();
      await act(async () => {
        enBtn!.click();
      });
      expect(container.textContent).toContain('Appearance & Paper');
      expect(container.textContent).toContain('Save Settings');

      // Chuyển sang Tab 2 (Bút & Không gian) và tắt HUD
      await act(async () => {
        tabWorkspace.click();
      });
      expect(tabWorkspace.getAttribute('aria-selected')).toBe('true');
      const hudCheckbox = container.querySelector(
        '[data-testid="toggle-show-infinite-hud"]'
      ) as HTMLInputElement;
      expect(hudCheckbox).not.toBeNull();
      expect(hudCheckbox.checked).toBe(true);
      await act(async () => {
        hudCheckbox.click();
      });
      expect(hudCheckbox.checked).toBe(false);

      // Lưu cài đặt và kiểm chứng payload
      const submitBtn = container.querySelector(
        'button[type="submit"]'
      ) as HTMLButtonElement;
      await act(async () => {
        submitBtn.click();
      });

      expect(onSave).toHaveBeenCalledTimes(1);
      const payload = onSave.mock.calls[0][0] as SettingsModalSavePayload;
      expect(payload.lang).toBe('en');
      expect(payload.userSettings.paperTheme).toBe('custom');
      expect(payload.userSettings.customPaperBg).toBe('#102030');
      expect(payload.userSettings.customPaperDot).toBe('#506070');
      expect(payload.userSettings.paperPattern).toBe('blank');
      expect(payload.userSettings.showInfiniteHud).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('Tab 3 có nút Ẩn/Hiện Gemini API Key, Xóa nhanh key và nút Xóa bộ nhớ đệm OCR hoạt động chuẩn', async () => {
      const clearSpy = vi.spyOn(ocrService, 'clearOcrCache');
      vi.spyOn(ocrService, 'getOptionalGeminiApiKey').mockReturnValue('AIzaSy-TEST-KEY');

      await act(async () => {
        root = createRoot(container);
        root.render(
          <SettingsModal
            lang="vi"
            visionReady={false}
            userSettings={DEFAULT_USER_SETTINGS}
            penConfig={DEFAULT_PEN_CONFIG}
            activePaperTheme="warm-cream"
            onSave={vi.fn()}
            onClose={vi.fn()}
          />
        );
      });

      const tabRecognition = container.querySelector(
        '[data-testid="settings-tab-recognition"]'
      ) as HTMLButtonElement;
      await act(async () => {
        tabRecognition.click();
      });
      expect(tabRecognition.getAttribute('aria-selected')).toBe('true');

      // Ô Gemini API key mặc định là password
      const keyInput = container.querySelector(
        'input[placeholder*="AIzaSy"]'
      ) as HTMLInputElement;
      expect(keyInput).not.toBeNull();
      expect(keyInput.type).toBe('password');
      expect(keyInput.value).toBe('AIzaSy-TEST-KEY');

      // Bấm nút Hiện khóa -> chuyển thành text
      const toggleBtn = container.querySelector(
        'button[title="Hiện khóa"]'
      ) as HTMLButtonElement;
      expect(toggleBtn).not.toBeNull();
      await act(async () => {
        toggleBtn.click();
      });
      expect(keyInput.type).toBe('text');

      // Bấm lại nút Ẩn khóa -> quay về password
      const hideBtn = container.querySelector(
        'button[title="Ẩn khóa"]'
      ) as HTMLButtonElement;
      expect(hideBtn).not.toBeNull();
      await act(async () => {
        hideBtn.click();
      });
      expect(keyInput.type).toBe('password');

      // Bấm nút Xóa bộ nhớ đệm OCR
      const clearCacheBtn = container.querySelector(
        '[data-testid="clear-ocr-cache-btn"]'
      ) as HTMLButtonElement;
      expect(clearCacheBtn).not.toBeNull();
      await act(async () => {
        clearCacheBtn.click();
      });
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('Đã xóa bộ nhớ đệm OCR');
    });

    it('Tab 4 hiển thị bảng Phím tắt Mac và nút Khôi phục mặc định đặt lại toàn bộ cấu hình về mặc định', async () => {
      const modifiedSettings: AppUserSettings = {
        ...DEFAULT_USER_SETTINGS,
        paperTheme: 'midnight-ink',
        paperPattern: 'grid',
        gridSpacing: 32,
        accentTheme: 'berry',
        exportQuality: 'ultra',
        autoSaveDelayMs: 2000,
        showInfiniteHud: false,
      };
      const onSave = vi.fn();

      await act(async () => {
        root = createRoot(container);
        root.render(
          <SettingsModal
            lang="vi"
            visionReady={true}
            storageMode="macos-disk"
            storagePath="/tmp/KemNote"
            userSettings={modifiedSettings}
            penConfig={{ ...DEFAULT_PEN_CONFIG, fontFamily: 'VT323', fontSize: 30 }}
            activePaperTheme="midnight-ink"
            onSave={onSave}
            onClose={vi.fn()}
          />
        );
      });

      const tabSystem = container.querySelector(
        '[data-testid="settings-tab-system"]'
      ) as HTMLButtonElement;
      await act(async () => {
        tabSystem.click();
      });
      expect(tabSystem.getAttribute('aria-selected')).toBe('true');

      // Kiểm tra thông tin kho lưu trữ & bảng Phím tắt Mac
      expect(container.textContent).toContain('/tmp/KemNote');
      const shortcutRows = container.querySelectorAll('.settings-shortcut-table tbody tr');
      expect(shortcutRows.length).toBe(8);
      expect(container.textContent).toContain('⌘Z');
      expect(container.textContent).toContain('⌘⇧Z');
      expect(container.textContent).toContain('⌃⌥← / ⌃⌥→ / ⌃⌥F');

      // Bấm nút Khôi phục cài đặt mặc định
      const resetBtn = container.querySelector(
        '[data-testid="reset-settings-btn"]'
      ) as HTMLButtonElement;
      expect(resetBtn).not.toBeNull();
      await act(async () => {
        resetBtn.click();
      });
      expect(container.textContent).toContain('Đã đặt lại toàn bộ về mặc định!');

      // Bấm Lưu -> xác nhận payload đã về mặc định
      const submitBtn = container.querySelector(
        'button[type="submit"]'
      ) as HTMLButtonElement;
      await act(async () => {
        submitBtn.click();
      });
      expect(onSave).toHaveBeenCalledTimes(1);
      const payload = onSave.mock.calls[0][0] as SettingsModalSavePayload;
      expect(payload.userSettings).toEqual(DEFAULT_USER_SETTINGS);
      expect(payload.penConfigPatch.fontFamily).toBe('Mali');
      expect(payload.penConfigPatch.fontSize).toBe(23);
    });
  });

  // =========================================================================
  // 3. TÍCH HỢP NoteSurface & XUẤT BẢN (pageCompositor.ts / exportService.ts)
  // =========================================================================
  describe('3. Tích hợp NoteSurface, pageCompositor & exportService với bảng màu mở rộng', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(async () => {
      if (root) {
        await act(async () => {
          root?.unmount();
        });
        root = null;
      }
      container.remove();
    });

    it('NoteSurface áp dụng nền tối (.paper-surface-dark), kiểu lưới grid và ẩn/hiện .infinite-notes-hud theo userSettings', async () => {
      const page = createBlankDotPage(0, 'Trang kiểm thử nền tối');

      await act(async () => {
        root = createRoot(container);
        root.render(
          <NoteSurface
            lang="vi"
            zone="notes"
            page={page}
            paperTheme="midnight-ink"
            penConfig={DEFAULT_PEN_CONFIG}
            spacePanActive={false}
            selectedBlockId={null}
            onSelectBlock={vi.fn()}
            onMutatePage={vi.fn()}
            onSnipFromSlide={vi.fn()}
            onOpenLatexModalForBlock={vi.fn()}
            userSettings={{
              ...DEFAULT_USER_SETTINGS,
              paperTheme: 'midnight-ink',
              paperPattern: 'grid',
              showInfiniteHud: false,
            }}
          />
        );
      });

      const stage = container.querySelector('.note-surface-stage') as HTMLDivElement;
      expect(stage).not.toBeNull();
      expect(stage.classList.contains('paper-surface-dark')).toBe(true);
      expect(stage.getAttribute('data-paper-pattern')).toBe('grid');
      expect(stage.style.backgroundColor).toBe('rgb(26, 27, 38)');
      expect(container.querySelector('.infinite-notes-hud')).toBeNull();

      // Khi bật lại showInfiniteHud: true -> HUD hiển thị trở lại
      await act(async () => {
        root!.render(
          <NoteSurface
            lang="vi"
            zone="notes"
            page={page}
            paperTheme="warm-cream"
            penConfig={DEFAULT_PEN_CONFIG}
            spacePanActive={false}
            selectedBlockId={null}
            onSelectBlock={vi.fn()}
            onMutatePage={vi.fn()}
            onSnipFromSlide={vi.fn()}
            onOpenLatexModalForBlock={vi.fn()}
            userSettings={{
              ...DEFAULT_USER_SETTINGS,
              showInfiniteHud: true,
            }}
          />
        );
      });
      expect(container.querySelector('.infinite-notes-hud')).not.toBeNull();
    });

    it('renderSurfaceToCanvas và composeFullPageCanvas chạy an toàn trên đủ 4 kiểu lưới với midnight-ink và custom', async () => {
      const page = createBlankDotPage(0, 'Trang kiểm thử compositor');
      const patterns: PaperPatternType[] = ['dots', 'grid', 'lined', 'blank'];

      for (const pat of patterns) {
        const canvas = await renderSurfaceToCanvas(page, 'notes', 'midnight-ink', 1.5, {
          paperPattern: pat,
          gridSpacing: 24,
          gridOpacity: 75,
        });
        expect(canvas.width).toBeGreaterThan(0);
        expect(canvas.height).toBeGreaterThan(0);
      }

      const customCanvas = await composeFullPageCanvas(page, 'custom', 2.5, {
        paperPattern: 'grid',
        gridSpacing: 20,
        gridOpacity: 90,
        customPaperBg: '#102030',
        customPaperDot: '#446688',
      });
      expect(customCanvas.width).toBeGreaterThan(0);
      expect(customCanvas.height).toBeGreaterThan(0);
      // Tôn trọng giới hạn tối đa MAX_EXPORT_CANVAS_DIM = 4096
      expect(customCanvas.width).toBeLessThanOrEqual(4096);
      expect(customCanvas.height).toBeLessThanOrEqual(4096);
    });

    it('exportNotebookToDocxBlob, exportNotebookToPdfBlob và exportCurrentPageToPngBlob tạo Blob hợp lệ với midnight-ink / custom + grid + ultra', async () => {
      const sample: Notebook = {
        ...createSampleNotebook(),
        paperTheme: 'midnight-ink',
      };

      const docxBlob = await exportNotebookToDocxBlob(sample, undefined, {
        paperPattern: 'grid',
        gridSpacing: 24,
        gridOpacity: 80,
        exportQuality: 'ultra',
      });
      expect(docxBlob.size).toBeGreaterThan(1000);
      const docxBytes = await readBlobAsUint8Array(docxBlob);
      // Chữ ký tệp ZIP/DOCX: 'PK' (0x50, 0x4B)
      expect(docxBytes[0]).toBe(0x50);
      expect(docxBytes[1]).toBe(0x4b);

      const customNotebook: Notebook = {
        ...sample,
        paperTheme: 'custom',
      };
      const pdfBlob = await exportNotebookToPdfBlob(customNotebook, undefined, {
        paperPattern: 'grid',
        gridSpacing: 20,
        gridOpacity: 90,
        customPaperBg: '#1E293B',
        customPaperDot: '#64748B',
        exportQuality: 'ultra',
      });
      expect(pdfBlob.size).toBeGreaterThan(500);
      const pdfBytes = await readBlobAsUint8Array(pdfBlob);
      const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
      expect(pdfHeader).toBe('%PDF-');

      const pngBlob = await exportCurrentPageToPngBlob(
        customNotebook.pages[0],
        'custom',
        {
          paperPattern: 'lined',
          gridSpacing: 26,
          gridOpacity: 70,
          customPaperBg: '#ECF4E8',
          customPaperDot: '#A9C2A1',
          exportQuality: 'ultra',
        }
      );
      expect(pngBlob.size).toBeGreaterThan(50);
      const pngBytes = await readBlobAsUint8Array(pngBlob);
      // Chữ ký tệp PNG: 89 50 4E 47
      expect(Array.from(pngBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    });
  });
});
