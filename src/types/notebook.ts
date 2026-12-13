export type LanguageCode = 'vi' | 'en';

export type PageLayoutMode = 'split' | 'stacked' | 'blank-dot';

export type SurfaceZone = 'slide' | 'notes';

export type PenToolType =
  | 'gel'          // Bút mực Gel nét mượt Bezier
  | 'fountain'     // Bút máy thanh đậm theo tốc độ di chuyển
  | 'highlighter'  // Bút dạ quang bán trong suốt (multiply)
  | 'pixel'        // Bút Pixel bậc thang cá tính
  | 'eraser'       // Cục tẩy nét
  | 'lasso'        // Khoanh vùng nét vẽ / khối chữ
  | 'math-lasso'   // Khoanh vùng công thức để chuyển riêng sang KaTeX LaTeX
  | 'snip'         // Khoanh cắt vùng bài tập từ Slide dán sang Giấy chấm bi
  | 'pan';         // Kéo trượt mặt bàn làm việc

export type RecognitionForceMode = 'auto' | 'text-only' | 'math-only';

export interface InfiniteCamera {
  panX: number; // Dịch chuyển màn hình theo trục X (px): screenX = worldX * zoom + panX
  panY: number; // Dịch chuyển màn hình theo trục Y (px): screenY = worldY * zoom + panY
  zoom: number; // Hệ số phóng đại vùng giấy chấm bi vô hạn (0.35 .. 2.5)
}

export interface SlideZoomCamera {
  zoom: number; // Hệ số phóng đại vùng Slide độc lập (0.5 .. 4.0)
  panX: number; // Dịch chuyển ngang của lớp Slide trong khung viewport (px)
  panY: number; // Dịch chuyển dọc của lớp Slide trong khung viewport (px)
}

export type CuteFontFamily =
  | 'Mali'
  | 'Patrick Hand'
  | 'Itim'
  | 'Quicksand'
  | 'Comfortaa'
  | 'VT323';

export type CreamPaperTheme =
  | 'warm-cream'
  | 'soft-ivory'
  | 'vintage-oat'
  | 'matcha-mist'
  | 'sakura-blush'
  | 'sky-pastel'
  | 'lavender-milk'
  | 'peach-latte'
  | 'slate-blueprint'
  | 'midnight-ink'
  | 'custom';

export interface InkPoint {
  x: number;         // Tọa độ chuẩn hóa trong không gian logic của Surface (ví dụ 0..1200)
  y: number;         // Tọa độ chuẩn hóa trong không gian logic của Surface (ví dụ 0..900)
  pressure: number;  // 0.1 .. 1.0 (mặc định 0.5 với chuột/trackpad)
  t: number;         // Timestamp (ms) dùng tính vận tốc thanh đậm cho bút máy
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InkStroke {
  id: string;
  zone: SurfaceZone;
  tool: Exclude<PenToolType, 'eraser' | 'lasso' | 'math-lasso' | 'snip' | 'pan'>;
  color: string;
  size: number;      // Độ dày cơ sở (2 .. 28)
  opacity: number;   // 1.0 cho bút thường, ~0.35 cho highlighter
  points: InkPoint[];
  createdAt: number;
}

export interface NoteTextBlock {
  id: string;
  zone: SurfaceZone;
  kind: 'text' | 'latex';
  content: string;           // Nội dung văn bản thường hoặc chuỗi mã LaTeX (không bọc $$)
  rawRecognizedText?: string;// Văn bản gốc từ OCR trước khi chuẩn hóa
  x: number;
  y: number;
  width: number;
  fontSize: number;          // Mặc định 22 cho text, 24 cho latex
  color: string;
  fontFamily: CuteFontFamily;
  createdAt: number;
}

export interface SnipImageBlock {
  id: string;
  zone: SurfaceZone;         // Thường nằm ở 'notes' sau khi cắt từ 'slide'
  imageDataUrl: string;      // PNG Data URL của vùng bài tập đã cắt
  x: number;
  y: number;
  width: number;
  height: number;
  caption?: string;
  createdAt: number;
}

export interface SlidePage {
  id: string;
  index: number;
  title: string;
  layout: PageLayoutMode;
  slideImageDataUrl: string | null; // null nếu là trang 'blank-dot' thuần giấy chấm bi
  slideAspectRatio: number;         // Mặc định 16/9 (1.7778) hoặc tỷ lệ thực của trang PDF/Ảnh
  notesLogicalWidth: number;        // Mặc định 1000
  notesLogicalHeight: number;       // Mặc định 1100 (có thể mở rộng thêm chiều dài giấy!)
  strokes: InkStroke[];
  textBlocks: NoteTextBlock[];
  snipBlocks: SnipImageBlock[];
}

export type FolderIconType = 'default' | 'book' | 'math' | 'star' | 'code' | 'lab';

export type FolderSortPreference = 'updated' | 'title' | 'starred';

export type FolderDisplayMode = 'icons' | 'list';

export type FolderViewMode = FolderDisplayMode;

export type FolderListSortBy = 'name' | 'updated' | 'count' | 'color';

export interface NotebookFolder {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  parentId?: string | null;
  icon?: FolderIconType;
  sortOrder?: FolderSortPreference;
}

export interface NotebookSummary {
  id: string;
  title: string;
  starred: boolean;
  pageCount: number;
  coverThumbnailDataUrl: string | null;
  paperTheme: CreamPaperTheme;
  createdAt: number;
  updatedAt: number;
  sourceType: 'pdf' | 'images' | 'pptx' | 'blank' | 'sample';
  folderId?: string | null;
}

export interface Notebook extends NotebookSummary {
  pages: SlidePage[];
}

export interface PenToolConfig {
  activeTool: PenToolType;
  color: string;
  size: number;
  fontFamily: CuteFontFamily;
  fontSize: number;
  autoMagicEnabled: boolean;        // Tự động nhận diện sau khi ngừng bút
  autoMagicDelayMs: number;         // Mặc định 950ms
  autoMagicMode: 'smart' | 'text-only' | 'math-only';
}

export interface OcrLineBox {
  text: string;
  confidence: number;
  /** [x, y, width, height] chuẩn hóa 0..1 theo hệ tọa độ Top-Left (đã đổi từ hệ tọa độ Bottom-Left của Apple Vision!) */
  bbox: [number, number, number, number];
}

export interface OcrResult {
  text: string;
  lines: OcrLineBox[];
  engine: 'apple-vision' | 'gemini-vision' | 'fallback';
}
