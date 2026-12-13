import type { CreamPaperTheme, PageLayoutMode } from '../types/notebook';
import type { TranslationKey } from '../i18n/translations';
import { clampInfiniteZoom } from './infiniteCanvas';

export const USER_SETTINGS_STORAGE_KEY = 'kemnote_user_settings_v1';
export const LEGACY_PAPER_THEME_STORAGE_KEY = 'kemnote_paper_theme_v1';

export type PaperPatternType = 'dots' | 'grid' | 'lined' | 'blank';
export type AccentThemeId = 'coral' | 'sage' | 'indigo' | 'berry';
export type ExportQualityPreset = 'standard' | 'high' | 'ultra';

export interface PaperThemePreset {
  id: Exclude<CreamPaperTheme, 'custom'>;
  bg: string;
  dot: string;
  isDark: boolean;
  labelKey: TranslationKey;
}

export interface AccentThemePreset {
  id: AccentThemeId;
  primary: string;
  hover: string;
  soft: string;
  labelKey: TranslationKey;
}

export interface ResolvedPaperPalette {
  bg: string;
  dot: string;
  isDark: boolean;
}

export interface PaperPatternBackgroundStyle {
  backgroundImage: string;
  backgroundSize: string;
  backgroundPosition: string;
}

export interface AppUserSettings {
  paperTheme: CreamPaperTheme;
  customPaperBg: string;
  customPaperDot: string;
  paperPattern: PaperPatternType;
  gridSpacing: number;
  gridOpacity: number;
  accentTheme: AccentThemeId;
  defaultPageLayout: PageLayoutMode;
  strokeMinDistance: number;
  showInfiniteHud: boolean;
  autoCollapseSidebarOnHalfScreen: boolean;
  exportQuality: ExportQualityPreset;
  autoSaveDelayMs: number;
}

export const PAPER_THEME_PRESETS: readonly PaperThemePreset[] = [
  {
    id: 'warm-cream',
    bg: '#FAF3E0',
    dot: '#C8BBAE',
    isDark: false,
    labelKey: 'paperWarmCream',
  },
  {
    id: 'soft-ivory',
    bg: '#FDF8EC',
    dot: '#D1C5B7',
    isDark: false,
    labelKey: 'paperSoftIvory',
  },
  {
    id: 'vintage-oat',
    bg: '#F4E9CD',
    dot: '#BCAE9E',
    isDark: false,
    labelKey: 'paperVintageOat',
  },
  {
    id: 'matcha-mist',
    bg: '#ECF4E8',
    dot: '#A9C2A1',
    isDark: false,
    labelKey: 'paperMatchaMist',
  },
  {
    id: 'sakura-blush',
    bg: '#FDF0F2',
    dot: '#DFB3BC',
    isDark: false,
    labelKey: 'paperSakuraBlush',
  },
  {
    id: 'sky-pastel',
    bg: '#EDF5FC',
    dot: '#A9C4DC',
    isDark: false,
    labelKey: 'paperSkyPastel',
  },
  {
    id: 'lavender-milk',
    bg: '#F4EFFB',
    dot: '#C1B3D9',
    isDark: false,
    labelKey: 'paperLavenderMilk',
  },
  {
    id: 'peach-latte',
    bg: '#FDF2E6',
    dot: '#DFBA98',
    isDark: false,
    labelKey: 'paperPeachLatte',
  },
  {
    id: 'slate-blueprint',
    bg: '#1E293B',
    dot: '#475569',
    isDark: true,
    labelKey: 'paperSlateBlueprint',
  },
  {
    id: 'midnight-ink',
    bg: '#1A1B26',
    dot: '#3B3E52',
    isDark: true,
    labelKey: 'paperMidnightInk',
  },
] as const;

export const ACCENT_THEME_PRESETS: readonly AccentThemePreset[] = [
  {
    id: 'coral',
    primary: '#EA580C',
    hover: '#D94E07',
    soft: '#FFEDD5',
    labelKey: 'accentCoral',
  },
  {
    id: 'sage',
    primary: '#15803D',
    hover: '#126E34',
    soft: '#DCFCE7',
    labelKey: 'accentSage',
  },
  {
    id: 'indigo',
    primary: '#4338CA',
    hover: '#3730A3',
    soft: '#E0E7FF',
    labelKey: 'accentIndigo',
  },
  {
    id: 'berry',
    primary: '#BE185D',
    hover: '#9D174D',
    soft: '#FCE7F3',
    labelKey: 'accentBerry',
  },
] as const;

export const DEFAULT_USER_SETTINGS: AppUserSettings = {
  paperTheme: 'warm-cream',
  customPaperBg: '#FAF3E0',
  customPaperDot: '#C8BBAE',
  paperPattern: 'dots',
  gridSpacing: 22,
  gridOpacity: 85,
  accentTheme: 'coral',
  defaultPageLayout: 'split',
  strokeMinDistance: 1.5,
  showInfiniteHud: true,
  autoCollapseSidebarOnHalfScreen: true,
  exportQuality: 'high',
  autoSaveDelayMs: 400,
};

const VALID_PAPER_THEMES = new Set<string>([
  ...PAPER_THEME_PRESETS.map((p) => p.id),
  'custom',
]);
const VALID_PATTERNS = new Set<string>(['dots', 'grid', 'lined', 'blank']);
const VALID_ACCENTS = new Set<string>(ACCENT_THEME_PRESETS.map((a) => a.id));
const VALID_LAYOUTS = new Set<string>(['split', 'stacked', 'blank-dot']);
const VALID_QUALITIES = new Set<string>(['standard', 'high', 'ultra']);

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(trimmed);
  if (!match) return fallback;
  const digits = match[1].toUpperCase();
  if (digits.length === 3) {
    return `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`;
  }
  return `#${digits}`;
}

export function isHexColorDark(hex: string): boolean {
  const normalized = normalizeHexColor(hex, '#FAF3E0');
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum < 128;
}

export function hexToRgba(hex: string, alphaPercent: number): string {
  const normalized = normalizeHexColor(hex, '#C8BBAE');
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  const clamped = Number.isFinite(alphaPercent)
    ? clampNumber(alphaPercent, 0, 100)
    : 85;
  const a = Number((clamped / 100).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function resolvePaperPalette(
  theme: CreamPaperTheme | string | undefined,
  settings?: Partial<Pick<AppUserSettings, 'customPaperBg' | 'customPaperDot'>>
): ResolvedPaperPalette {
  if (theme === 'custom') {
    const bg = normalizeHexColor(settings?.customPaperBg, '#FAF3E0');
    const dot = normalizeHexColor(settings?.customPaperDot, '#C8BBAE');
    return {
      bg,
      dot,
      isDark: isHexColorDark(bg),
    };
  }

  const found = PAPER_THEME_PRESETS.find((preset) => preset.id === theme);
  if (found) {
    return {
      bg: found.bg,
      dot: found.dot,
      isDark: found.isDark,
    };
  }

  return {
    bg: '#FAF3E0',
    dot: '#C8BBAE',
    isDark: false,
  };
}

export function computePaperPatternBackground(
  pattern: PaperPatternType,
  spacing: number,
  dotColor: string,
  opacity: number,
  panX: number,
  panY: number,
  zoom: number
): PaperPatternBackgroundStyle {
  const safeSpacing = Number.isFinite(spacing)
    ? clampNumber(spacing, 16, 36)
    : 22;
  const safeOpacity = Number.isFinite(opacity)
    ? clampNumber(opacity, 20, 100)
    : 85;
  const z = clampInfiniteZoom(zoom);
  const safePanX = Number.isFinite(panX) ? panX : 0;
  const safePanY = Number.isFinite(panY) ? panY : 0;
  const step = Math.max(4, safeSpacing * z);
  const posX = ((safePanX % step) + step) % step;
  const posY = ((safePanY % step) + step) % step;
  const rgba = hexToRgba(dotColor, safeOpacity);

  if (pattern === 'blank') {
    return {
      backgroundImage: 'none',
      backgroundSize: 'auto',
      backgroundPosition: '0px 0px',
    };
  }

  if (pattern === 'grid') {
    return {
      backgroundImage: `linear-gradient(to right, ${rgba} 1px, transparent 1px), linear-gradient(to bottom, ${rgba} 1px, transparent 1px)`,
      backgroundSize: `${step.toFixed(3)}px ${step.toFixed(3)}px`,
      backgroundPosition: `${posX.toFixed(3)}px ${posY.toFixed(3)}px`,
    };
  }

  if (pattern === 'lined') {
    return {
      backgroundImage: `linear-gradient(to bottom, ${rgba} 1px, transparent 1px)`,
      backgroundSize: `100% ${step.toFixed(3)}px`,
      backgroundPosition: `0px ${posY.toFixed(3)}px`,
    };
  }

  const radius = Math.max(0.9, Math.min(2.4, 1.35 * z));
  return {
    backgroundImage: `radial-gradient(${rgba} ${radius.toFixed(2)}px, transparent ${radius.toFixed(2)}px)`,
    backgroundSize: `${step.toFixed(3)}px ${step.toFixed(3)}px`,
    backgroundPosition: `${posX.toFixed(3)}px ${posY.toFixed(3)}px`,
  };
}

export function getExportScaleForQuality(
  quality: ExportQualityPreset | string | undefined
): number {
  if (quality === 'standard') return 1.5;
  if (quality === 'high') return 2.0;
  if (quality === 'ultra') return 2.5;
  return 2.0;
}

export function applyAccentThemeToDocument(accentTheme: AccentThemeId): void {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }
  const preset =
    ACCENT_THEME_PRESETS.find((a) => a.id === accentTheme) ||
    ACCENT_THEME_PRESETS[0];
  const root = document.documentElement;
  root.style.setProperty('--accent-coral', preset.primary);
  root.style.setProperty('--accent-coral-hover', preset.hover);
  root.style.setProperty('--accent-coral-soft', preset.soft);
  root.dataset.accentTheme = preset.id;
}

export function sanitizeUserSettings(raw: unknown): AppUserSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_USER_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;

  const paperTheme: CreamPaperTheme =
    typeof obj.paperTheme === 'string' && VALID_PAPER_THEMES.has(obj.paperTheme)
      ? (obj.paperTheme as CreamPaperTheme)
      : DEFAULT_USER_SETTINGS.paperTheme;

  const customPaperBg = normalizeHexColor(
    obj.customPaperBg,
    DEFAULT_USER_SETTINGS.customPaperBg
  );
  const customPaperDot = normalizeHexColor(
    obj.customPaperDot,
    DEFAULT_USER_SETTINGS.customPaperDot
  );

  const paperPattern: PaperPatternType =
    typeof obj.paperPattern === 'string' && VALID_PATTERNS.has(obj.paperPattern)
      ? (obj.paperPattern as PaperPatternType)
      : DEFAULT_USER_SETTINGS.paperPattern;

  const rawSpacing = Number(obj.gridSpacing);
  const gridSpacing =
    typeof obj.gridSpacing === 'number' && Number.isFinite(rawSpacing)
      ? Math.round(clampNumber(rawSpacing, 16, 36))
      : DEFAULT_USER_SETTINGS.gridSpacing;

  const rawOpacity = Number(obj.gridOpacity);
  const gridOpacity =
    typeof obj.gridOpacity === 'number' && Number.isFinite(rawOpacity)
      ? Math.round(clampNumber(rawOpacity, 20, 100))
      : DEFAULT_USER_SETTINGS.gridOpacity;

  const accentTheme: AccentThemeId =
    typeof obj.accentTheme === 'string' && VALID_ACCENTS.has(obj.accentTheme)
      ? (obj.accentTheme as AccentThemeId)
      : DEFAULT_USER_SETTINGS.accentTheme;

  const defaultPageLayout: PageLayoutMode =
    typeof obj.defaultPageLayout === 'string' &&
    VALID_LAYOUTS.has(obj.defaultPageLayout)
      ? (obj.defaultPageLayout as PageLayoutMode)
      : DEFAULT_USER_SETTINGS.defaultPageLayout;

  const rawMinDist = Number(obj.strokeMinDistance);
  const strokeMinDistance =
    typeof obj.strokeMinDistance === 'number' && Number.isFinite(rawMinDist)
      ? Number(clampNumber(rawMinDist, 0, 5).toFixed(2))
      : DEFAULT_USER_SETTINGS.strokeMinDistance;

  const showInfiniteHud =
    typeof obj.showInfiniteHud === 'boolean'
      ? obj.showInfiniteHud
      : DEFAULT_USER_SETTINGS.showInfiniteHud;

  const autoCollapseSidebarOnHalfScreen =
    typeof obj.autoCollapseSidebarOnHalfScreen === 'boolean'
      ? obj.autoCollapseSidebarOnHalfScreen
      : DEFAULT_USER_SETTINGS.autoCollapseSidebarOnHalfScreen;

  const exportQuality: ExportQualityPreset =
    typeof obj.exportQuality === 'string' &&
    VALID_QUALITIES.has(obj.exportQuality)
      ? (obj.exportQuality as ExportQualityPreset)
      : DEFAULT_USER_SETTINGS.exportQuality;

  const rawDelay = Number(obj.autoSaveDelayMs);
  const autoSaveDelayMs =
    typeof obj.autoSaveDelayMs === 'number' && Number.isFinite(rawDelay)
      ? Math.round(clampNumber(rawDelay, 300, 5000))
      : DEFAULT_USER_SETTINGS.autoSaveDelayMs;

  return {
    paperTheme,
    customPaperBg,
    customPaperDot,
    paperPattern,
    gridSpacing,
    gridOpacity,
    accentTheme,
    defaultPageLayout,
    strokeMinDistance,
    showInfiniteHud,
    autoCollapseSidebarOnHalfScreen,
    exportQuality,
    autoSaveDelayMs,
  };
}

export function loadUserSettings(): AppUserSettings {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_USER_SETTINGS };
    }
    const raw = localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    if (raw) {
      return sanitizeUserSettings(JSON.parse(raw));
    }
    const legacyTheme = localStorage.getItem(LEGACY_PAPER_THEME_STORAGE_KEY);
    if (legacyTheme && VALID_PAPER_THEMES.has(legacyTheme)) {
      return sanitizeUserSettings({
        ...DEFAULT_USER_SETTINGS,
        paperTheme: legacyTheme,
      });
    }
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
  return { ...DEFAULT_USER_SETTINGS };
}

export function saveUserSettings(settings: AppUserSettings): AppUserSettings {
  const clean = sanitizeUserSettings(settings);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
      localStorage.setItem(LEGACY_PAPER_THEME_STORAGE_KEY, clean.paperTheme);
    }
  } catch {
    // Ignore storage errors (private mode / quota)
  }
  return clean;
}

export function resetUserSettings(): AppUserSettings {
  const defaults: AppUserSettings = { ...DEFAULT_USER_SETTINGS };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(defaults));
      localStorage.setItem(LEGACY_PAPER_THEME_STORAGE_KEY, defaults.paperTheme);
    }
  } catch {
    // Ignore storage errors
  }
  return defaults;
}
