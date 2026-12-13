import React, { useMemo, useState } from 'react';
import {
  Check,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Keyboard,
  KeyRound,
  Palette,
  PenTool,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import {
  clearOcrCache,
  getOptionalGeminiApiKey,
  setOptionalGeminiApiKey,
} from '../../services/ocrService';
import type {
  CreamPaperTheme,
  CuteFontFamily,
  LanguageCode,
  PageLayoutMode,
  PenToolConfig,
} from '../../types/notebook';
import {
  ACCENT_THEME_PRESETS,
  computePaperPatternBackground,
  DEFAULT_USER_SETTINGS,
  normalizeHexColor,
  PAPER_THEME_PRESETS,
  resetUserSettings,
  resolvePaperPalette,
  type AppUserSettings,
  type ExportQualityPreset,
  type PaperPatternType,
} from '../../utils/userSettings';

export interface SettingsModalSavePayload {
  userSettings: AppUserSettings;
  penConfigPatch: Partial<
    Pick<
      PenToolConfig,
      | 'fontFamily'
      | 'fontSize'
      | 'autoMagicEnabled'
      | 'autoMagicDelayMs'
      | 'autoMagicMode'
    >
  >;
  lang: LanguageCode;
}

interface SettingsModalProps {
  lang: LanguageCode;
  visionReady: boolean;
  storageMode?: 'macos-disk' | 'indexeddb';
  storagePath?: string;
  userSettings: AppUserSettings;
  penConfig: PenToolConfig;
  activePaperTheme: CreamPaperTheme;
  onSave: (payload: SettingsModalSavePayload) => void;
  onClose: () => void;
}

type SettingsTabId = 'appearance' | 'workspace' | 'recognition' | 'system';

const CUTE_FONTS: readonly CuteFontFamily[] = [
  'Mali',
  'Patrick Hand',
  'Itim',
  'Quicksand',
  'Comfortaa',
  'VT323',
];

const PATTERN_OPTIONS: ReadonlyArray<{
  id: PaperPatternType;
  labelKey: 'patternDots' | 'patternGrid' | 'patternLined' | 'patternBlank';
}> = [
  { id: 'dots', labelKey: 'patternDots' },
  { id: 'grid', labelKey: 'patternGrid' },
  { id: 'lined', labelKey: 'patternLined' },
  { id: 'blank', labelKey: 'patternBlank' },
];

const SMOOTHING_PRESETS: ReadonlyArray<{
  value: number;
  labelKey: 'smoothingOff' | 'smoothingBalanced' | 'smoothingUltra';
}> = [
  { value: 0, labelKey: 'smoothingOff' },
  { value: 1.5, labelKey: 'smoothingBalanced' },
  { value: 3.0, labelKey: 'smoothingUltra' },
];

const LAYOUT_OPTIONS: ReadonlyArray<{
  id: PageLayoutMode;
  labelKey: 'layoutSplit' | 'layoutStacked' | 'layoutBlankDot';
}> = [
  { id: 'split', labelKey: 'layoutSplit' },
  { id: 'stacked', labelKey: 'layoutStacked' },
  { id: 'blank-dot', labelKey: 'layoutBlankDot' },
];

const EXPORT_QUALITY_OPTIONS: ReadonlyArray<{
  id: ExportQualityPreset;
  labelKey: 'exportQualityStandard' | 'exportQualityHigh' | 'exportQualityUltra';
}> = [
  { id: 'standard', labelKey: 'exportQualityStandard' },
  { id: 'high', labelKey: 'exportQualityHigh' },
  { id: 'ultra', labelKey: 'exportQualityUltra' },
];

const AUTOSAVE_PRESETS: ReadonlyArray<{
  ms: number;
  labelKey: 'autoSaveFast' | 'autoSaveBalanced' | 'autoSaveRelaxed';
}> = [
  { ms: 400, labelKey: 'autoSaveFast' },
  { ms: 900, labelKey: 'autoSaveBalanced' },
  { ms: 2000, labelKey: 'autoSaveRelaxed' },
];

const MAC_SHORTCUTS: ReadonlyArray<{
  keys: string;
  actionKey:
    | 'shortcutUndo'
    | 'shortcutRedo'
    | 'shortcutToggleSidebar'
    | 'shortcutPasteImage'
    | 'shortcutPanWorkspace'
    | 'shortcutZoomCanvas'
    | 'shortcutMacTile'
    | 'shortcutExitFocus';
}> = [
  { keys: '⌘Z', actionKey: 'shortcutUndo' },
  { keys: '⌘⇧Z', actionKey: 'shortcutRedo' },
  { keys: '⌘\\', actionKey: 'shortcutToggleSidebar' },
  { keys: '⌘V', actionKey: 'shortcutPasteImage' },
  { keys: 'Space + Drag', actionKey: 'shortcutPanWorkspace' },
  { keys: 'Ctrl/⌘ + Scroll', actionKey: 'shortcutZoomCanvas' },
  { keys: '⌃⌥← / ⌃⌥→ / ⌃⌥F', actionKey: 'shortcutMacTile' },
  { keys: 'Esc', actionKey: 'shortcutExitFocus' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  lang,
  visionReady,
  storageMode = 'indexeddb',
  storagePath,
  userSettings,
  penConfig,
  activePaperTheme,
  onSave,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('appearance');
  const [draftSettings, setDraftSettings] = useState<AppUserSettings>(() => ({
    ...userSettings,
    paperTheme: activePaperTheme,
  }));
  const [draftPen, setDraftPen] = useState({
    fontFamily: penConfig.fontFamily,
    fontSize: penConfig.fontSize,
    autoMagicEnabled: penConfig.autoMagicEnabled,
    autoMagicDelayMs: penConfig.autoMagicDelayMs,
    autoMagicMode: penConfig.autoMagicMode,
  });
  const [draftLang, setDraftLang] = useState<LanguageCode>(lang);
  const [geminiKey, setGeminiKey] = useState<string>(() =>
    getOptionalGeminiApiKey()
  );
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [ocrCacheCleared, setOcrCacheCleared] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  const previewPalette = useMemo(
    () => resolvePaperPalette(draftSettings.paperTheme, draftSettings),
    [
      draftSettings.paperTheme,
      draftSettings.customPaperBg,
      draftSettings.customPaperDot,
    ]
  );

  const previewPatternStyle = useMemo(
    () =>
      computePaperPatternBackground(
        draftSettings.paperPattern,
        draftSettings.gridSpacing,
        previewPalette.dot,
        draftSettings.gridOpacity,
        0,
        0,
        1
      ),
    [
      draftSettings.paperPattern,
      draftSettings.gridSpacing,
      previewPalette.dot,
      draftSettings.gridOpacity,
    ]
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setOptionalGeminiApiKey(geminiKey);
    onSave({
      userSettings: draftSettings,
      penConfigPatch: { ...draftPen },
      lang: draftLang,
    });
    onClose();
  };

  const handleClearOcrCache = () => {
    clearOcrCache();
    setOcrCacheCleared(true);
  };

  const handleResetDefaults = () => {
    const defaults = resetUserSettings();
    setDraftSettings({ ...DEFAULT_USER_SETTINGS, ...defaults });
    setDraftPen({
      fontFamily: 'Mali',
      fontSize: 23,
      autoMagicEnabled: true,
      autoMagicDelayMs: 950,
      autoMagicMode: 'text-only',
    });
    setResetDone(true);
  };

  const uiLang = draftLang;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel settings-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 className="font-pixel" style={{ margin: 0, fontSize: 25 }}>
            {t(uiLang, 'settingsModalTitle')}
          </h3>
          <button
            type="button"
            className="pixel-btn pixel-btn-sm"
            onClick={onClose}
            aria-label={t(uiLang, 'cancelBtn')}
          >
            <X size={15} />
          </button>
        </div>

        {/* 4-Tab Bar */}
        <div className="settings-tabs-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'appearance'}
            data-testid="settings-tab-appearance"
            className={`settings-tab-btn ${activeTab === 'appearance' ? 'active' : ''}`}
            onClick={() => setActiveTab('appearance')}
          >
            <Palette size={14} />
            <span>{t(uiLang, 'settingsTabAppearance')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'workspace'}
            data-testid="settings-tab-workspace"
            className={`settings-tab-btn ${activeTab === 'workspace' ? 'active' : ''}`}
            onClick={() => setActiveTab('workspace')}
          >
            <PenTool size={14} />
            <span>{t(uiLang, 'settingsTabWorkspace')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'recognition'}
            data-testid="settings-tab-recognition"
            className={`settings-tab-btn ${activeTab === 'recognition' ? 'active' : ''}`}
            onClick={() => setActiveTab('recognition')}
          >
            <Sparkles size={14} />
            <span>{t(uiLang, 'settingsTabRecognition')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'system'}
            data-testid="settings-tab-system"
            className={`settings-tab-btn ${activeTab === 'system' ? 'active' : ''}`}
            onClick={() => setActiveTab('system')}
          >
            <HardDrive size={14} />
            <span>{t(uiLang, 'settingsTabSystem')}</span>
          </button>
        </div>

        <form onSubmit={handleSave}>
          <div className="modal-body settings-modal-scroll">
            {/* TAB 1: APPEARANCE & PAPER */}
            {activeTab === 'appearance' && (
              <>
                {/* Live Paper Preview */}
                <div>
                  <div className="settings-section-title">
                    <Palette size={15} />
                    <span>{t(uiLang, 'settingsLivePreviewTitle')}</span>
                  </div>
                  <div
                    data-testid="settings-live-paper-preview"
                    className="settings-live-preview"
                    style={{
                      backgroundColor: previewPalette.bg,
                      ...previewPatternStyle,
                      color: previewPalette.isDark ? '#F8FAFC' : '#2C241B',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <span
                        className="font-pixel"
                        style={{
                          fontSize: 16,
                          opacity: 0.85,
                        }}
                      >
                        {draftSettings.paperTheme.toUpperCase()} •{' '}
                        {draftSettings.paperPattern.toUpperCase()} (
                        {draftSettings.gridSpacing}px)
                      </span>
                      <span
                        style={{
                          padding: '2px 9px',
                          borderRadius: 6,
                          border: '1.5px solid #15803D',
                          background: '#FFFDF8',
                          color: '#1E1B4B',
                          fontFamily: 'Georgia, serif',
                          fontWeight: 700,
                          fontSize: 13.5,
                        }}
                      >
                        ∫ x² dx
                      </span>
                    </div>
                    <div
                      style={{
                        fontFamily: `"${draftPen.fontFamily}", "Quicksand", sans-serif`,
                        fontSize: Math.min(26, Math.max(15, draftPen.fontSize)),
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {t(uiLang, 'settingsLivePreviewSample')}
                    </div>
                  </div>
                </div>

                {/* 10 Paper Presets + Custom */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsPaperThemeLabel')}</span>
                  </div>
                  <div className="settings-swatch-grid">
                    {PAPER_THEME_PRESETS.map((preset) => {
                      const isActive = draftSettings.paperTheme === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`paper-swatch-${preset.id}`}
                          className={`settings-swatch-card ${isActive ? 'active' : ''}`}
                          onClick={() =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              paperTheme: preset.id,
                            }))
                          }
                        >
                          <span
                            className="settings-swatch-chip"
                            style={{
                              backgroundColor: preset.bg,
                              backgroundImage: `radial-gradient(${preset.dot} 1.4px, transparent 1.4px)`,
                              backgroundSize: '8px 8px',
                            }}
                          />
                          <span style={{ flex: 1, lineHeight: 1.2 }}>
                            {t(uiLang, preset.labelKey)}
                          </span>
                          {isActive && (
                            <Check size={15} color="var(--accent-coral)" />
                          )}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      data-testid="paper-swatch-custom"
                      className={`settings-swatch-card ${draftSettings.paperTheme === 'custom' ? 'active' : ''}`}
                      onClick={() =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          paperTheme: 'custom',
                        }))
                      }
                    >
                      <span
                        className="settings-swatch-chip"
                        style={{
                          background:
                            'conic-gradient(#EA580C, #FACC15, #15803D, #4338CA, #BE185D, #EA580C)',
                        }}
                      />
                      <span style={{ flex: 1, lineHeight: 1.2 }}>
                        {t(uiLang, 'paperCustom')}
                      </span>
                      {draftSettings.paperTheme === 'custom' && (
                        <Check size={15} color="var(--accent-coral)" />
                      )}
                    </button>
                  </div>

                  {/* Custom Color Picker */}
                  {draftSettings.paperTheme === 'custom' && (
                    <div className="settings-custom-color-panel">
                      <div>
                        <label
                          style={{
                            display: 'block',
                            fontWeight: 700,
                            fontSize: 12.5,
                          }}
                        >
                          {t(uiLang, 'settingsCustomBgLabel')}
                        </label>
                        <div className="settings-color-input-row">
                          <input
                            type="color"
                            value={normalizeHexColor(
                              draftSettings.customPaperBg,
                              '#FAF3E0'
                            )}
                            onChange={(e) =>
                              setDraftSettings((prev) => ({
                                ...prev,
                                customPaperBg: e.target.value.toUpperCase(),
                              }))
                            }
                          />
                          <input
                            type="text"
                            data-testid="custom-paper-bg-input"
                            className="pixel-input"
                            value={draftSettings.customPaperBg}
                            onChange={(e) =>
                              setDraftSettings((prev) => ({
                                ...prev,
                                customPaperBg: e.target.value,
                              }))
                            }
                            style={{ flex: 1, padding: '6px 10px' }}
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          style={{
                            display: 'block',
                            fontWeight: 700,
                            fontSize: 12.5,
                          }}
                        >
                          {t(uiLang, 'settingsCustomDotLabel')}
                        </label>
                        <div className="settings-color-input-row">
                          <input
                            type="color"
                            value={normalizeHexColor(
                              draftSettings.customPaperDot,
                              '#C8BBAE'
                            )}
                            onChange={(e) =>
                              setDraftSettings((prev) => ({
                                ...prev,
                                customPaperDot: e.target.value.toUpperCase(),
                              }))
                            }
                          />
                          <input
                            type="text"
                            data-testid="custom-paper-dot-input"
                            className="pixel-input"
                            value={draftSettings.customPaperDot}
                            onChange={(e) =>
                              setDraftSettings((prev) => ({
                                ...prev,
                                customPaperDot: e.target.value,
                              }))
                            }
                            style={{ flex: 1, padding: '6px 10px' }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Paper Pattern */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsPaperPatternLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {PATTERN_OPTIONS.map((pat) => (
                      <button
                        key={pat.id}
                        type="button"
                        data-testid={`paper-pattern-${pat.id}`}
                        className={`pixel-btn pixel-btn-sm ${
                          draftSettings.paperPattern === pat.id
                            ? 'pixel-btn-coral'
                            : ''
                        }`}
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            paperPattern: pat.id,
                          }))
                        }
                      >
                        {t(uiLang, pat.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Grid Spacing & Opacity */}
                <div className="settings-slider-grid">
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontWeight: 700,
                        fontSize: 13,
                        marginBottom: 6,
                      }}
                    >
                      {t(uiLang, 'settingsGridSpacingLabel', {
                        px: draftSettings.gridSpacing,
                      })}
                    </label>
                    <input
                      type="range"
                      min={16}
                      max={36}
                      step={1}
                      value={draftSettings.gridSpacing}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          gridSpacing: Number(e.target.value),
                        }))
                      }
                      style={{ width: '100%', accentColor: 'var(--accent-coral)' }}
                    />
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontWeight: 700,
                        fontSize: 13,
                        marginBottom: 6,
                      }}
                    >
                      {t(uiLang, 'settingsGridOpacityLabel', {
                        pct: draftSettings.gridOpacity,
                      })}
                    </label>
                    <input
                      type="range"
                      min={20}
                      max={100}
                      step={5}
                      value={draftSettings.gridOpacity}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          gridOpacity: Number(e.target.value),
                        }))
                      }
                      style={{ width: '100%', accentColor: 'var(--accent-coral)' }}
                    />
                  </div>
                </div>

                {/* Accent Theme */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsAccentThemeLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {ACCENT_THEME_PRESETS.map((acc) => {
                      const isActive = draftSettings.accentTheme === acc.id;
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          data-testid={`accent-swatch-${acc.id}`}
                          className={`settings-swatch-card ${isActive ? 'active' : ''}`}
                          onClick={() =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              accentTheme: acc.id,
                            }))
                          }
                        >
                          <span
                            className="settings-swatch-chip"
                            style={{ backgroundColor: acc.primary }}
                          />
                          <span style={{ flex: 1 }}>
                            {t(uiLang, acc.labelKey)}
                          </span>
                          {isActive && <Check size={14} color={acc.primary} />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Display Language */}
                <div>
                  <div className="settings-section-title">
                    <Globe size={15} />
                    <span>{t(uiLang, 'settingsLanguageLabel')}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <button
                      type="button"
                      className={`pixel-btn pixel-btn-sm ${draftLang === 'vi' ? 'pixel-btn-coral' : ''}`}
                      onClick={() => setDraftLang('vi')}
                    >
                      VI (Tiếng Việt)
                    </button>
                    <button
                      type="button"
                      className={`pixel-btn pixel-btn-sm ${draftLang === 'en' ? 'pixel-btn-coral' : ''}`}
                      onClick={() => setDraftLang('en')}
                    >
                      EN (English)
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: PEN & WORKSPACE */}
            {activeTab === 'workspace' && (
              <>
                {/* Default Cute Font */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsDefaultFontLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {CUTE_FONTS.map((font) => (
                      <button
                        key={font}
                        type="button"
                        className={`pixel-btn pixel-btn-sm ${
                          draftPen.fontFamily === font ? 'pixel-btn-coral' : ''
                        }`}
                        style={{ fontFamily: `"${font}", sans-serif`, fontSize: 15 }}
                        onClick={() =>
                          setDraftPen((prev) => ({ ...prev, fontFamily: font }))
                        }
                      >
                        {font}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default Cute Font Size */}
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontWeight: 700,
                      fontSize: 13.5,
                      marginBottom: 6,
                    }}
                  >
                    {t(uiLang, 'settingsDefaultFontSizeLabel', {
                      px: draftPen.fontSize,
                    })}
                  </label>
                  <input
                    type="range"
                    min={16}
                    max={36}
                    step={1}
                    value={draftPen.fontSize}
                    onChange={(e) =>
                      setDraftPen((prev) => ({
                        ...prev,
                        fontSize: Number(e.target.value),
                      }))
                    }
                    style={{ width: '100%', accentColor: 'var(--accent-coral)' }}
                  />
                </div>

                {/* Stroke Smoothing */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsStrokeSmoothingLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {SMOOTHING_PRESETS.map((sp) => (
                      <button
                        key={sp.value}
                        type="button"
                        className={`pixel-btn pixel-btn-sm ${
                          Math.abs(draftSettings.strokeMinDistance - sp.value) < 0.05
                            ? 'pixel-btn-coral'
                            : ''
                        }`}
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            strokeMinDistance: sp.value,
                          }))
                        }
                      >
                        {t(uiLang, sp.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default Page Layout */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsDefaultLayoutLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {LAYOUT_OPTIONS.map((lo) => (
                      <button
                        key={lo.id}
                        type="button"
                        className={`pixel-btn pixel-btn-sm ${
                          draftSettings.defaultPageLayout === lo.id
                            ? 'pixel-btn-coral'
                            : ''
                        }`}
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            defaultPageLayout: lo.id,
                          }))
                        }
                      >
                        {t(uiLang, lo.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Toggles */}
                <label className="settings-toggle-row">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                      {t(uiLang, 'settingsShowInfiniteHudLabel')}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {t(uiLang, 'settingsShowInfiniteHudDesc')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="toggle-show-infinite-hud"
                    checked={draftSettings.showInfiniteHud}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        showInfiniteHud: e.target.checked,
                      }))
                    }
                  />
                </label>

                <label className="settings-toggle-row">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                      {t(uiLang, 'settingsAutoCollapseSidebarLabel')}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {t(uiLang, 'settingsAutoCollapseSidebarDesc')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="toggle-auto-collapse-sidebar"
                    checked={draftSettings.autoCollapseSidebarOnHalfScreen}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        autoCollapseSidebarOnHalfScreen: e.target.checked,
                      }))
                    }
                  />
                </label>
              </>
            )}

            {/* TAB 3: AI RECOGNITION */}
            {activeTab === 'recognition' && (
              <>
                {/* Apple Vision Status */}
                <div
                  className="pixel-card"
                  style={{
                    padding: '14px 16px',
                    background: visionReady ? 'var(--accent-sage-soft)' : '#FEF3C7',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      marginBottom: 6,
                    }}
                  >
                    <Cpu size={18} />
                    <span>{t(uiLang, 'settingsEngineSection')}</span>
                  </div>
                  <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>
                    {visionReady
                      ? t(uiLang, 'settingsAppleVisionOk')
                      : t(uiLang, 'settingsAppleVisionUnavailable')}
                  </div>
                </div>

                {/* Auto-Magic Enabled */}
                <label className="settings-toggle-row">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                      {t(uiLang, 'settingsAutoMagicEnabledLabel')}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {t(uiLang, 'settingsAutoMagicEnabledDesc')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftPen.autoMagicEnabled}
                    onChange={(e) =>
                      setDraftPen((prev) => ({
                        ...prev,
                        autoMagicEnabled: e.target.checked,
                      }))
                    }
                  />
                </label>

                {/* Auto-Magic Mode */}
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontWeight: 700,
                      fontSize: 14,
                      marginBottom: 6,
                    }}
                  >
                    {t(uiLang, 'settingsAutoMagicModeLabel')}
                  </label>
                  <select
                    className="pixel-input"
                    value={draftPen.autoMagicMode}
                    onChange={(e) =>
                      setDraftPen((prev) => ({
                        ...prev,
                        autoMagicMode: e.target
                          .value as PenToolConfig['autoMagicMode'],
                      }))
                    }
                    style={{ width: '100%', marginBottom: 6 }}
                  >
                    <option value="text-only">{t(uiLang, 'modeTextOnly')}</option>
                    <option value="smart">{t(uiLang, 'modeSmart')}</option>
                    <option value="math-only">{t(uiLang, 'modeMathOnly')}</option>
                  </select>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--ink-muted)',
                      lineHeight: 1.4,
                    }}
                  >
                    {t(uiLang, 'settingsAutoMagicModeHint')}
                  </div>
                </div>

                {/* Auto-Magic Delay (500..2500ms) */}
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontWeight: 700,
                      fontSize: 14,
                      marginBottom: 8,
                    }}
                  >
                    {t(uiLang, 'settingsAutoMagicDelay', {
                      ms: draftPen.autoMagicDelayMs,
                    })}
                  </label>
                  <input
                    type="range"
                    min={500}
                    max={2500}
                    step={100}
                    value={Math.min(2500, Math.max(500, draftPen.autoMagicDelayMs))}
                    onChange={(e) =>
                      setDraftPen((prev) => ({
                        ...prev,
                        autoMagicDelayMs: Number(e.target.value),
                      }))
                    }
                    style={{ width: '100%', accentColor: 'var(--accent-coral)' }}
                  />
                </div>

                {/* Optional Gemini API Key with Show/Hide & Clear */}
                <div>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontWeight: 700,
                      fontSize: 13.5,
                      marginBottom: 6,
                    }}
                  >
                    <KeyRound size={15} />
                    <span>{t(uiLang, 'settingsGeminiKeyLabel')}</span>
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type={showGeminiKey ? 'text' : 'password'}
                      className="pixel-input"
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      placeholder="AIzaSy... (không bắt buộc trên macOS App)"
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="pixel-btn pixel-btn-sm"
                      onClick={() => setShowGeminiKey((prev) => !prev)}
                      title={t(
                        uiLang,
                        showGeminiKey
                          ? 'settingsGeminiHideKey'
                          : 'settingsGeminiShowKey'
                      )}
                    >
                      {showGeminiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button
                      type="button"
                      className="pixel-btn pixel-btn-sm"
                      onClick={() => setGeminiKey('')}
                      title={t(uiLang, 'settingsGeminiClearKey')}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Clear OCR Cache */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    data-testid="clear-ocr-cache-btn"
                    className="pixel-btn pixel-btn-sm"
                    onClick={handleClearOcrCache}
                  >
                    <Trash2 size={14} />
                    {t(uiLang, 'settingsClearOcrCacheBtn')}
                  </button>
                  {ocrCacheCleared && (
                    <span
                      className="pixel-badge"
                      style={{
                        background: 'var(--accent-sage-soft)',
                        color: 'var(--accent-sage)',
                        fontSize: 16,
                      }}
                    >
                      <Check size={14} />
                      {t(uiLang, 'settingsClearOcrCacheDone')}
                    </span>
                  )}
                </div>
              </>
            )}

            {/* TAB 4: STORAGE, EXPORT, SHORTCUTS & RESET */}
            {activeTab === 'system' && (
              <>
                {/* Storage Status */}
                <div
                  className="pixel-card"
                  style={{ padding: '14px 16px', background: '#FAF5EA' }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      marginBottom: 6,
                    }}
                  >
                    <HardDrive size={17} />
                    <span>{t(uiLang, 'settingsStorageSection')}</span>
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                    {storageMode === 'macos-disk'
                      ? t(uiLang, 'storageBadgeMac')
                      : t(uiLang, 'storageBadgeWeb')}
                  </div>
                  {storagePath && (
                    <div
                      style={{
                        marginTop: 6,
                        fontSize: 12,
                        fontFamily: 'monospace',
                        color: 'var(--ink-muted)',
                        wordBreak: 'break-all',
                      }}
                    >
                      {t(uiLang, 'settingsStoragePathLabel')} {storagePath}
                    </div>
                  )}
                </div>

                {/* Export Quality */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsExportQualityLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {EXPORT_QUALITY_OPTIONS.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        data-testid={`export-quality-${q.id}`}
                        className={`pixel-btn pixel-btn-sm ${
                          draftSettings.exportQuality === q.id
                            ? 'pixel-btn-coral'
                            : ''
                        }`}
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            exportQuality: q.id,
                          }))
                        }
                      >
                        {t(uiLang, q.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Auto-Save Speed */}
                <div>
                  <div className="settings-section-title">
                    <span>{t(uiLang, 'settingsAutoSaveDelayLabel')}</span>
                  </div>
                  <div className="settings-option-grid">
                    {AUTOSAVE_PRESETS.map((ap) => (
                      <button
                        key={ap.ms}
                        type="button"
                        data-testid={`autosave-delay-${ap.ms}`}
                        className={`pixel-btn pixel-btn-sm ${
                          draftSettings.autoSaveDelayMs === ap.ms
                            ? 'pixel-btn-coral'
                            : ''
                        }`}
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            autoSaveDelayMs: ap.ms,
                          }))
                        }
                      >
                        {t(uiLang, ap.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mac Keyboard Shortcuts */}
                <div>
                  <div className="settings-section-title">
                    <Keyboard size={15} />
                    <span>{t(uiLang, 'settingsShortcutsSection')}</span>
                  </div>
                  <table className="settings-shortcut-table">
                    <thead>
                      <tr>
                        <th>{t(uiLang, 'shortcutKeyCol')}</th>
                        <th>{t(uiLang, 'shortcutActionCol')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {MAC_SHORTCUTS.map((sc) => (
                        <tr key={sc.keys}>
                          <td>
                            <kbd className="settings-kbd">{sc.keys}</kbd>
                          </td>
                          <td>{t(uiLang, sc.actionKey)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Reset Defaults */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                    paddingTop: 4,
                  }}
                >
                  <button
                    type="button"
                    data-testid="reset-settings-btn"
                    className="pixel-btn pixel-btn-sm"
                    style={{ color: 'var(--danger-red)' }}
                    onClick={handleResetDefaults}
                  >
                    <RotateCcw size={14} />
                    {t(uiLang, 'settingsResetDefaultsBtn')}
                  </button>
                  {resetDone && (
                    <span
                      className="pixel-badge"
                      style={{
                        background: 'var(--accent-sage-soft)',
                        color: 'var(--accent-sage)',
                        fontSize: 16,
                      }}
                    >
                      <Check size={14} />
                      {t(uiLang, 'settingsResetDefaultsDone')}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="pixel-btn" onClick={onClose}>
              {t(uiLang, 'cancelBtn')}
            </button>
            <button type="submit" className="pixel-btn pixel-btn-coral">
              <Check size={16} />
              {t(uiLang, 'saveBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
