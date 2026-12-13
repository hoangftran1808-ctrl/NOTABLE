import React from 'react';
import {
  Eraser,
  Feather,
  Grid,
  Hand,
  Highlighter,
  Lasso,
  PenTool,
  Scissors,
  Sigma,
  Sparkles,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import type {
  CuteFontFamily,
  LanguageCode,
  PenToolConfig,
  PenToolType,
} from '../../types/notebook';

interface ToolPaletteProps {
  lang: LanguageCode;
  config: PenToolConfig;
  onChange: (patch: Partial<PenToolConfig>) => void;
}

const INK_COLORS = [
  { hex: '#2C241B', label: 'Espresso' },
  { hex: '#1E3A8A', label: 'Indigo Blue' },
  { hex: '#EA580C', label: 'Coral' },
  { hex: '#15803D', label: 'Matcha' },
  { hex: '#B91C1C', label: 'Crimson' },
  { hex: '#7E22CE', label: 'Violet' },
  { hex: '#FACC15', label: 'Yellow Glow' },
  { hex: '#38BDF8', label: 'Sky Glow' },
];

const STROKE_SIZES = [3, 5, 8, 13, 20];

const CUTE_FONTS: CuteFontFamily[] = [
  'Mali',
  'Patrick Hand',
  'Itim',
  'Quicksand',
  'Comfortaa',
  'VT323',
];

export const ToolPalette: React.FC<ToolPaletteProps> = ({
  lang,
  config,
  onChange,
}) => {
  const tools: Array<{
    id: PenToolType;
    labelKey:
      | 'toolGel'
      | 'toolFountain'
      | 'toolHighlighter'
      | 'toolPixel'
      | 'toolEraser'
      | 'toolLasso'
      | 'toolMathLasso'
      | 'toolSnip'
      | 'toolPan';
    icon: React.ReactNode;
  }> = [
    { id: 'gel', labelKey: 'toolGel', icon: <PenTool size={15} /> },
    { id: 'fountain', labelKey: 'toolFountain', icon: <Feather size={15} /> },
    {
      id: 'highlighter',
      labelKey: 'toolHighlighter',
      icon: <Highlighter size={15} />,
    },
    { id: 'pixel', labelKey: 'toolPixel', icon: <Grid size={15} /> },
    { id: 'eraser', labelKey: 'toolEraser', icon: <Eraser size={15} /> },
    { id: 'lasso', labelKey: 'toolLasso', icon: <Lasso size={15} /> },
    { id: 'math-lasso', labelKey: 'toolMathLasso', icon: <Sigma size={15} /> },
    { id: 'snip', labelKey: 'toolSnip', icon: <Scissors size={15} /> },
    { id: 'pan', labelKey: 'toolPan', icon: <Hand size={15} /> },
  ];

  const handleSelectTool = (toolId: PenToolType) => {
    const patch: Partial<PenToolConfig> = { activeTool: toolId };
    if (
      toolId === 'highlighter' &&
      config.color !== '#FACC15' &&
      config.color !== '#38BDF8'
    ) {
      patch.color = '#FACC15';
      patch.size = Math.max(13, config.size);
    } else if (
      (toolId === 'gel' || toolId === 'fountain' || toolId === 'pixel') &&
      (config.color === '#FACC15' || config.color === '#38BDF8')
    ) {
      patch.color = '#2C241B';
      patch.size = 5;
    }
    onChange(patch);
  };

  return (
    <div className="studio-toolbar-row">
      {/* 9 Pen & Selection Tools */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {tools.map((tool) => {
          const active = config.activeTool === tool.id;
          const activeClass = active
            ? tool.id === 'math-lasso'
              ? 'pixel-btn-sage'
              : 'pixel-btn-active'
            : '';
          return (
            <button
              key={tool.id}
              type="button"
              className={`pixel-btn pixel-btn-sm ${activeClass}`}
              title={t(lang, tool.labelKey)}
              onClick={() => handleSelectTool(tool.id)}
              style={{ padding: '6px 9px' }}
            >
              {tool.icon}
              <span style={{ fontSize: 12 }}>{t(lang, tool.labelKey)}</span>
            </button>
          );
        })}
      </div>

      {/* Color Swatches & Stroke Size */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 7px',
            background: '#FFFDF8',
            border: '2px solid var(--ink-border)',
            borderRadius: 8,
          }}
        >
          {INK_COLORS.map((c) => {
            const selected = config.color.toUpperCase() === c.hex.toUpperCase();
            return (
              <button
                key={c.hex}
                type="button"
                title={c.label}
                onClick={() => onChange({ color: c.hex })}
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: '50%',
                  background: c.hex,
                  border: selected
                    ? '2.5px solid #EA580C'
                    : '1.5px solid #2C241B',
                  transform: selected ? 'scale(1.18)' : 'scale(1)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            );
          })}
        </div>

        {/* Stroke Size Pills */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '3px 7px',
            background: '#FFFDF8',
            border: '2px solid var(--ink-border)',
            borderRadius: 8,
          }}
        >
          <span style={{ fontSize: 11.5, fontWeight: 700, marginRight: 2 }}>
            {t(lang, 'strokeSizeLabel')}:
          </span>
          {STROKE_SIZES.map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => onChange({ size: sz })}
              style={{
                width: 24,
                height: 24,
                borderRadius: 6,
                border:
                  config.size === sz
                    ? '2px solid var(--accent-coral)'
                    : '1px solid transparent',
                background: config.size === sz ? '#FFEDD5' : 'transparent',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                padding: 0,
              }}
              title={`${sz}px`}
            >
              <span
                style={{
                  width: Math.min(14, Math.max(4, Math.round(sz * 0.7))),
                  height: Math.min(14, Math.max(4, Math.round(sz * 0.7))),
                  borderRadius: '50%',
                  background: 'var(--ink-text)',
                }}
              />
            </button>
          ))}
        </div>
      </div>

      {/* Cute Vietnamese Font & Auto-Magic Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <select
          className="pixel-input"
          value={config.fontFamily}
          title={t(lang, 'cuteFontLabel')}
          onChange={(e) =>
            onChange({ fontFamily: e.target.value as CuteFontFamily })
          }
          style={{
            padding: '5px 8px',
            fontSize: 13,
            fontFamily: `"${config.fontFamily}", sans-serif`,
          }}
        >
          {CUTE_FONTS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: `"${f}", sans-serif` }}>
              ✎ {f}
            </option>
          ))}
        </select>

        <button
          type="button"
          className={`pixel-btn pixel-btn-sm ${
            config.autoMagicEnabled ? 'pixel-btn-indigo' : ''
          }`}
          onClick={() =>
            onChange({ autoMagicEnabled: !config.autoMagicEnabled })
          }
          title={
            config.autoMagicEnabled
              ? t(lang, 'autoMagicOn')
              : t(lang, 'autoMagicOff')
          }
        >
          <Sparkles size={14} />
          <span className="font-pixel" style={{ fontSize: 17 }}>
            {t(lang, 'autoMagicToggle')}:{' '}
            {config.autoMagicEnabled ? 'ON' : 'OFF'}
          </span>
        </button>

        {config.autoMagicEnabled && (
          <select
            className="pixel-input"
            value={config.autoMagicMode}
            onChange={(e) =>
              onChange({
                autoMagicMode: e.target.value as PenToolConfig['autoMagicMode'],
              })
            }
            style={{ padding: '5px 8px', fontSize: 12.5 }}
          >
            <option value="text-only">{t(lang, 'modeTextOnly')}</option>
            <option value="smart">{t(lang, 'modeSmart')}</option>
            <option value="math-only">{t(lang, 'modeMathOnly')}</option>
          </select>
        )}
      </div>
    </div>
  );
};
