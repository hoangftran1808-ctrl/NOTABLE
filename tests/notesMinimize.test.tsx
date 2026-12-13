import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageWorkspace } from '../src/components/editor/PageWorkspace';
import { createSampleNotebook } from '../src/data/sampleNotebook';
import type { PenToolConfig, SlidePage } from '../src/types/notebook';

const DEFAULT_PEN: PenToolConfig = {
  activeTool: 'gel',
  color: '#1E293B',
  size: 3.5,
  fontFamily: 'Mali',
  fontSize: 22,
  autoMagicEnabled: false,
  autoMagicDelayMs: 950,
  autoMagicMode: 'text-only',
};

describe('notesMinimize — Thu nhỏ & Zoom chỗ ghi chú vô hạn', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    container = null;
  });

  function renderWorkspace(page: SlidePage, isCompactHalfScreen = false) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <PageWorkspace
          lang="vi"
          page={page}
          paperTheme="warm-cream"
          zoom={1}
          penConfig={DEFAULT_PEN}
          selectedBlockId={null}
          onSelectBlock={vi.fn()}
          onMutatePage={vi.fn()}
          onSwitchToolAfterSnip={vi.fn()}
          onOpenLatexModalForBlock={vi.fn()}
          onRecognitionStatusChange={vi.fn()}
          registerManualRecognizeTrigger={vi.fn()}
          isCompactHalfScreen={isCompactHalfScreen}
        />
      );
    });
    return container;
  }

  it('hiển thị thanh thu nhỏ/phóng to cực đại (10% .. 500%) ngay trên tiêu đề giấy ghi chú và hoạt động chuẩn', () => {
    const sample = createSampleNotebook();
    const el = renderWorkspace({ ...sample.pages[0], layout: 'split' });

    const minZoomBtn = el.querySelector('[data-testid="notes-zoom-min-btn"]') as HTMLButtonElement;
    const outBtn = el.querySelector('[data-testid="notes-zoom-out-btn"]') as HTMLButtonElement;
    const inBtn = el.querySelector('[data-testid="notes-zoom-in-btn"]') as HTMLButtonElement;
    const maxZoomBtn = el.querySelector('[data-testid="notes-zoom-max-btn"]') as HTMLButtonElement;
    const resetBtn = el.querySelector('[data-testid="notes-zoom-reset-btn"]') as HTMLButtonElement;

    expect(minZoomBtn.textContent).toBe('10%');
    expect(maxZoomBtn.textContent).toBe('500%');
    expect(resetBtn.textContent).toBe('100%');

    act(() => {
      outBtn.click();
    });
    expect(resetBtn.textContent).toBe('75%');

    // Thu nhỏ cực đại 10% chỉ bằng 1 click
    act(() => {
      minZoomBtn.click();
    });
    expect(resetBtn.textContent).toBe('10%');
    expect(outBtn.disabled).toBe(true);

    // Phóng to cực đại 500% chỉ bằng 1 click
    act(() => {
      maxZoomBtn.click();
    });
    expect(resetBtn.textContent).toBe('500%');
    expect(inBtn.disabled).toBe(true);

    act(() => {
      resetBtn.click();
    });
    expect(resetBtn.textContent).toBe('100%');
  });

  it('phóng to cực đại toàn khung không gian ghi chú (Focus Notes) và thoát bằng phím Esc', () => {
    const sample = createSampleNotebook();
    const el = renderWorkspace({ ...sample.pages[0], layout: 'split' });

    const focusBtn = el.querySelector('[data-testid="notes-focus-btn"]') as HTMLButtonElement;
    expect(focusBtn).not.toBeNull();

    act(() => {
      focusBtn.click();
    });

    expect(el.querySelector('[data-testid="notes-focus-banner"]')).not.toBeNull();
    expect(el.querySelector('[data-zone-card="slide"]')).toBeNull();
    expect(el.querySelector('[data-zone-card="notes"]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(el.querySelector('[data-testid="notes-focus-banner"]')).toBeNull();
    expect(el.querySelector('[data-zone-card="slide"]')).not.toBeNull();
  });

  it('hỗ trợ sự kiện pinch trackpad macOS (kemnote-mac-pinch) để zoom in/out mượt mà trên vùng ghi chú vô hạn', async () => {
    const sample = createSampleNotebook();
    const el = renderWorkspace({ ...sample.pages[0], layout: 'split' });

    const stage = el.querySelector('.note-surface-stage-infinite') as HTMLDivElement;
    expect(stage).not.toBeNull();
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 800,
      bottom: 700,
      width: 700,
      height: 600,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });

    const resetBtn = el.querySelector('[data-testid="notes-zoom-reset-btn"]') as HTMLButtonElement;
    expect(resetBtn.textContent).toBe('100%');

    // Pinch zoom in (magnification > 0)
    act(() => {
      window.dispatchEvent(
        new CustomEvent('kemnote-mac-pinch', {
          detail: { magnification: 0.25, clientX: 400, clientY: 350 },
        })
      );
    });
    const afterIn = parseInt(resetBtn.textContent || '100', 10);
    expect(afterIn).toBeGreaterThan(100);

    // Pinch zoom out (magnification < 0) + chờ rAF flush
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('kemnote-mac-pinch', {
          detail: { magnification: -0.6, clientX: 400, clientY: 350 },
        })
      );
      await new Promise((r) => setTimeout(r, 30));
    });
    const afterOut = parseInt(resetBtn.textContent || '100', 10);
    expect(afterOut).toBeLessThan(afterIn);
  });

  it('thu nhỏ khung ghi chú vô hạn thành thanh dock 56px ở chế độ split và bung lại khi bấm', () => {
    const sample = createSampleNotebook();
    const el = renderWorkspace({ ...sample.pages[0], layout: 'split' });

    const minBtn = el.querySelector('[data-testid="notes-minimize-btn"]') as HTMLButtonElement;
    expect(minBtn).not.toBeNull();
    expect(el.querySelector('[data-testid="notes-minimized-dock"]')).toBeNull();

    act(() => {
      minBtn.click();
    });

    const dock = el.querySelector('[data-testid="notes-minimized-dock"]') as HTMLDivElement;
    expect(dock).not.toBeNull();
    expect(dock.getAttribute('data-notes-minimized')).toBe('true');

    // Click dock để mở rộng lại
    act(() => {
      dock.click();
    });

    expect(el.querySelector('[data-testid="notes-minimized-dock"]')).toBeNull();
    expect(el.querySelector('[data-testid="notes-zoom-controls"]')).not.toBeNull();
  });

  it('thu nhỏ khung ghi chú vô hạn thành thanh ngang gọn ở chế độ stacked và mở lại bình thường', () => {
    const sample = createSampleNotebook();
    const el = renderWorkspace({ ...sample.pages[0], layout: 'stacked' });

    const minBtn = el.querySelector('[data-testid="notes-minimize-btn"]') as HTMLButtonElement;
    act(() => {
      minBtn.click();
    });

    const notesCard = el.querySelector('[data-zone-card="notes"]') as HTMLDivElement;
    expect(notesCard.getAttribute('data-notes-minimized')).toBe('true');
    expect(notesCard.classList.contains('surface-card-notes-minimized')).toBe(true);
    expect(el.querySelector('[data-testid="notes-zoom-controls"]')).toBeNull();

    // Bấm lại để mở rộng
    const expandBtn = el.querySelector('[data-testid="notes-minimize-btn"]') as HTMLButtonElement;
    act(() => {
      expandBtn.click();
    });

    expect(notesCard.getAttribute('data-notes-minimized')).toBe('false');
    expect(el.querySelector('[data-testid="notes-zoom-controls"]')).not.toBeNull();
  });
});
