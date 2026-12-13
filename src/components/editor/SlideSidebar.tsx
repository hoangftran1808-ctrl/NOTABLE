import React, { useRef } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FilePlus2,
  FolderPlus,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n/translations';
import type {
  CreamPaperTheme,
  LanguageCode,
  SlidePage,
} from '../../types/notebook';
import {
  resolvePaperPalette,
  type AppUserSettings,
} from '../../utils/userSettings';

interface SlideSidebarProps {
  lang: LanguageCode;
  pages: SlidePage[];
  activePageIndex: number;
  paperTheme: CreamPaperTheme;
  userSettings?: AppUserSettings;
  onSelectPage: (index: number) => void;
  onAddBlankDotPage: () => void;
  onAppendSlideFiles: (files: File[]) => void;
  onMovePage: (index: number, direction: -1 | 1) => void;
  onDeletePage: (index: number) => void;
}

export const SlideSidebar: React.FC<SlideSidebarProps> = ({
  lang,
  pages,
  activePageIndex,
  paperTheme,
  userSettings,
  onSelectPage,
  onAddBlankDotPage,
  onAppendSlideFiles,
  onMovePage,
  onDeletePage,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const paperPalette = resolvePaperPalette(paperTheme, userSettings);

  return (
    <aside className="slide-sidebar">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.pptx,image/png,image/jpeg,image/webp"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = e.target.files;
          if (list && list.length > 0) {
            onAppendSlideFiles(Array.from(list));
          }
          e.target.value = '';
        }}
      />

      <div
        style={{
          padding: '10px 12px',
          borderBottom: '2px solid var(--ink-border)',
          background: '#EBE1CE',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div
          className="font-pixel"
          style={{
            fontSize: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span>{t(lang, 'sidebarPagesHeader')}</span>
          <span>({pages.length})</span>
        </div>

        <button
          type="button"
          className="pixel-btn pixel-btn-sm pixel-btn-coral"
          onClick={onAddBlankDotPage}
          style={{ width: '100%' }}
        >
          <FilePlus2 size={14} />
          {t(lang, 'addBlankDotPage')}
        </button>

        <button
          type="button"
          className="pixel-btn pixel-btn-sm"
          onClick={() => fileInputRef.current?.click()}
          style={{ width: '100%' }}
        >
          <FolderPlus size={14} />
          {t(lang, 'appendSlideFiles')}
        </button>
      </div>

      <div className="slide-sidebar-list">
        {pages.map((p, idx) => {
          const isActive = idx === activePageIndex;
          return (
            <div
              key={p.id}
              className={`slide-thumb-item ${isActive ? 'active' : ''}`}
              onClick={() => onSelectPage(idx)}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 6,
                }}
              >
                <span className="font-pixel" style={{ fontSize: 18 }}>
                  #{String(idx + 1).padStart(2, '0')}
                </span>
                <div style={{ display: 'flex', gap: 3 }}>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMovePage(idx, -1);
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      cursor: idx === 0 ? 'default' : 'pointer',
                      opacity: idx === 0 ? 0.3 : 0.85,
                      padding: 2,
                    }}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === pages.length - 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMovePage(idx, 1);
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      cursor: idx === pages.length - 1 ? 'default' : 'pointer',
                      opacity: idx === pages.length - 1 ? 0.3 : 0.85,
                      padding: 2,
                    }}
                  >
                    <ChevronDown size={14} />
                  </button>
                  {pages.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeletePage(idx);
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--danger-red)',
                        padding: 2,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div
                className={`dot-grid-paper paper-theme-${paperTheme}`}
                style={{
                  height: 92,
                  border: '1.5px solid var(--ink-border)',
                  borderRadius: 6,
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: paperPalette.bg,
                  backgroundImage: `radial-gradient(${paperPalette.dot} 1.3px, transparent 1.3px)`,
                }}
              >
                {p.slideImageDataUrl ? (
                  <img
                    src={p.slideImageDataUrl}
                    alt={p.title}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                    }}
                  />
                ) : (
                  <span
                    className="font-pixel"
                    style={{
                      fontSize: 17,
                      color: paperPalette.isDark ? '#E2E8F0' : '#6B5E4F',
                    }}
                  >
                    DOT-GRID SHEET
                  </span>
                )}
              </div>

              <div
                style={{
                  marginTop: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={p.title}
              >
                {p.title}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
