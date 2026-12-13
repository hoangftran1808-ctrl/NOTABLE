import type { Notebook, SlidePage } from '../types/notebook';
import { generateId } from '../utils/id';

function encodeSvgDataUrl(svg: string): string {
  const utf8 = encodeURIComponent(svg)
    .replace(/%([0-9A-F]{2})/g, (_m, p1) => String.fromCharCode(parseInt(p1, 16)));
  const b64 = typeof btoa === 'function' ? btoa(utf8) : '';
  return `data:image/svg+xml;base64,${b64}`;
}

function buildLectureSlideSvg(params: {
  badge: string;
  title: string;
  accent: string;
  problemTitle: string;
  lines: string[];
  formulaBox: string;
  hint: string;
}): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const linesMarkup = params.lines
    .map(
      (line, idx) =>
        `<text x="76" y="${262 + idx * 46}" font-family="'Quicksand', 'Helvetica Neue', Arial, sans-serif" font-size="25" font-weight="600" fill="#2C241B">${esc(line)}</text>`
    )
    .join('\n');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="#FFFDF8"/>
  <rect x="20" y="20" width="1240" height="680" rx="14" fill="#FAF5EA" stroke="#2C241B" stroke-width="4"/>
  <rect x="20" y="20" width="1240" height="106" rx="12" fill="${params.accent}"/>
  <rect x="20" y="114" width="1240" height="12" fill="${params.accent}"/>
  <line x1="20" y1="126" x2="1260" y2="126" stroke="#2C241B" stroke-width="4"/>
  <rect x="56" y="46" width="190" height="44" rx="6" fill="#FFFDF8" stroke="#2C241B" stroke-width="3"/>
  <text x="151" y="76" text-anchor="middle" font-family="'Courier New', monospace" font-size="24" font-weight="700" fill="#2C241B">${esc(params.badge)}</text>
  <text x="274" y="84" font-family="'Quicksand', 'Helvetica Neue', Arial, sans-serif" font-size="34" font-weight="700" fill="#FFFDF8">${esc(params.title)}</text>

  <rect x="56" y="162" width="1168" height="340" rx="10" fill="#FFFDF8" stroke="#2C241B" stroke-width="3"/>
  <text x="76" y="210" font-family="'Quicksand', 'Helvetica Neue', Arial, sans-serif" font-size="28" font-weight="700" fill="${params.accent}">${esc(params.problemTitle)}</text>
  ${linesMarkup}

  <rect x="96" y="384" width="1088" height="88" rx="8" fill="#FAF3E0" stroke="#2C241B" stroke-width="2.5" stroke-dasharray="8 6"/>
  <text x="640" y="439" text-anchor="middle" font-family="'Georgia', 'Times New Roman', serif" font-size="34" font-weight="700" fill="#1E1B4B">${esc(params.formulaBox)}</text>

  <rect x="56" y="534" width="1168" height="124" rx="10" fill="#F3ECDC" stroke="#2C241B" stroke-width="2.5"/>
  <text x="82" y="582" font-family="'Quicksand', 'Helvetica Neue', Arial, sans-serif" font-size="23" font-weight="700" fill="#15803D">GỢI Ý THỰC HÀNH TRÊN KEMNOTE PIXEL:</text>
  <text x="82" y="624" font-family="'Quicksand', 'Helvetica Neue', Arial, sans-serif" font-size="22" font-weight="500" fill="#3F3428">${esc(params.hint)}</text>
</svg>`;

  return encodeSvgDataUrl(svg);
}

/**
 * Khởi tạo cuốn sổ bài tập mẫu (Giải tích, Đại số & Thuật toán) để người dùng trải nghiệm ngay.
 */
export function createSampleNotebook(): Notebook {
  const now = Date.now();
  const notebookId = generateId('nb');

  const slide1Url = buildLectureSlideSvg({
    badge: 'SLIDE 01',
    title: 'Giải Tích 1 — Tích Phân Xác Định & Đổi Biến',
    accent: '#EA580C',
    problemTitle: 'Bài tập 1.1: Tính tích phân xác định sau bằng phương pháp nguyên hàm:',
    lines: [
      'Cho hàm số liên tục trên đoạn [0, 1]. Hãy tính giá trị chính xác của tích phân:',
      'Yêu cầu: Trình bày từng bước nguyên hàm và kiểm tra bằng công thức LaTeX.',
    ],
    formulaBox: 'I = ∫ (từ 0 đến 1)  (3x² + 2x + 1) dx',
    hint: 'Dùng Bút Dạ Quang tô đề bài, Bút Cắt Đề (Snip) cắt công thức sang giấy chấm bi, hoặc viết tay công thức để Auto-Magic đổi sang KaTeX!',
  });

  const slide2Url = buildLectureSlideSvg({
    badge: 'SLIDE 02',
    title: 'Đại Số Tuyến Tính — Trị Riêng & Đa Thức Đặc Trưng',
    accent: '#4338CA',
    problemTitle: 'Bài tập 2.1: Tìm trị riêng (Eigenvalues) của ma trận vuông A cấp 2:',
    lines: [
      'Cho ma trận A = [[4, 1], [2, 3]]. Giải phương trình đặc trưng det(A - λI) = 0:',
      'Tìm hai nghiệm λ₁, λ₂ và suy ra vết tr(A) = λ₁ + λ₂.',
    ],
    formulaBox: 'λ² − 7λ + 10 = 0   ⇒   λ₁ = ?,  λ₂ = ?',
    hint: 'Thử viết tay "lambda^2 - 7 lambda + 10 = 0" trên giấy chấm bi kem và bấm Nhận diện ngay!',
  });

  const pages: SlidePage[] = [
    {
      id: generateId('page'),
      index: 0,
      title: 'Slide 1: Tích phân xác định',
      layout: 'split',
      slideImageDataUrl: slide1Url,
      slideAspectRatio: 16 / 9,
      notesLogicalWidth: 1000,
      notesLogicalHeight: 1100,
      strokes: [
        // Vệt bút dạ quang đánh dấu sẵn công thức trên Slide
        {
          id: generateId('stk'),
          zone: 'slide',
          tool: 'highlighter',
          color: '#FACC15',
          size: 18,
          opacity: 0.35,
          points: [
            { x: 250, y: 405, pressure: 0.5, t: now - 500 },
            { x: 520, y: 404, pressure: 0.5, t: now - 420 },
            { x: 890, y: 406, pressure: 0.5, t: now - 340 },
          ],
          createdAt: now - 500,
        },
      ],
      textBlocks: [
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'text',
          content: 'Lời giải Bài tập 1.1 — Tính nguyên hàm từng số hạng:',
          x: 56,
          y: 54,
          width: 820,
          fontSize: 25,
          color: '#2C241B',
          fontFamily: 'Mali',
          createdAt: now - 400,
        },
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'latex',
          content: 'I = \\int_{0}^{1} (3x^{2} + 2x + 1) \\, dx = \\left[ x^{3} + x^{2} + x \\right]_{0}^{1}',
          x: 64,
          y: 128,
          width: 820,
          fontSize: 25,
          color: '#1E1B4B',
          fontFamily: 'Mali',
          createdAt: now - 300,
        },
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'latex',
          content: 'I = (1^{3} + 1^{2} + 1) - 0 = 3',
          x: 64,
          y: 245,
          width: 540,
          fontSize: 26,
          color: '#15803D',
          fontFamily: 'Mali',
          createdAt: now - 200,
        },
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'text',
          content: '✨ Hãy viết tiếp nét chữ hoặc công thức Toán bên dưới vùng trống này nhé!',
          x: 56,
          y: 350,
          width: 840,
          fontSize: 22,
          color: '#EA580C',
          fontFamily: 'Patrick Hand',
          createdAt: now - 100,
        },
      ],
      snipBlocks: [],
    },
    {
      id: generateId('page'),
      index: 1,
      title: 'Slide 2: Trị riêng ma trận',
      layout: 'split',
      slideImageDataUrl: slide2Url,
      slideAspectRatio: 16 / 9,
      notesLogicalWidth: 1000,
      notesLogicalHeight: 1100,
      strokes: [],
      textBlocks: [
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'text',
          content: 'Lời giải Bài tập 2.1 — Phương trình đặc trưng của ma trận A:',
          x: 56,
          y: 54,
          width: 820,
          fontSize: 24,
          color: '#2C241B',
          fontFamily: 'Mali',
          createdAt: now - 90,
        },
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'latex',
          content: '\\lambda^{2} - 7\\lambda + 10 = 0 \\Leftrightarrow (\\lambda - 2)(\\lambda - 5) = 0',
          x: 64,
          y: 128,
          width: 820,
          fontSize: 25,
          color: '#1E1B4B',
          fontFamily: 'Mali',
          createdAt: now - 80,
        },
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'latex',
          content: '\\Rightarrow \\lambda_{1} = 2, \\quad \\lambda_{2} = 5',
          x: 64,
          y: 235,
          width: 560,
          fontSize: 25,
          color: '#15803D',
          fontFamily: 'Mali',
          createdAt: now - 70,
        },
      ],
      snipBlocks: [],
    },
    {
      id: generateId('page'),
      index: 2,
      title: 'Trang 3: Giấy chấm bi tự do',
      layout: 'blank-dot',
      slideImageDataUrl: null,
      slideAspectRatio: 16 / 9,
      notesLogicalWidth: 1000,
      notesLogicalHeight: 1100,
      strokes: [],
      textBlocks: [
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'text',
          content: 'Sổ Nháp Tổng Hợp Công Thức Quan Trọng (Giấy chấm bi màu kem)',
          x: 64,
          y: 54,
          width: 860,
          fontSize: 26,
          color: '#2C241B',
          fontFamily: 'Mali',
          createdAt: now - 60,
        },
        {
          id: generateId('blk'),
          zone: 'notes',
          kind: 'latex',
          content: '\\lim_{x \\to 0} \\frac{\\sin(x)}{x} = 1 \\quad ; \\quad \\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
          x: 64,
          y: 132,
          width: 860,
          fontSize: 26,
          color: '#4338CA',
          fontFamily: 'Mali',
          createdAt: now - 50,
        },
      ],
      snipBlocks: [],
    },
  ];

  return {
    id: notebookId,
    title: 'Bài Tập Giải Tích & Đại Số Tuyến Tính (Mẫu)',
    starred: true,
    pageCount: pages.length,
    coverThumbnailDataUrl: slide1Url,
    paperTheme: 'warm-cream',
    createdAt: now,
    updatedAt: now,
    sourceType: 'sample',
    pages,
  };
}
