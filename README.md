<div align="center">
  <img src="./assets/icon-source.png" alt="NOTABLE App Icon" width="140" height="140" />

  # NOTABLE — Cozy Cream Dot-Grid Slide & Math Study Studio

  **Ứng dụng ghi chú học tập, giải bài tập trên Slide & chuyển công thức Toán LaTeX dành cho macOS & Web**

  [![CI](https://github.com/hoangftran1808-ctrl/NOTABLE/actions/workflows/ci.yml/badge.svg)](https://github.com/hoangftran1808-ctrl/NOTABLE/actions/workflows/ci.yml)
  [![Tests](https://img.shields.io/badge/Vitest-212%20Passed-15803D?style=for-the-badge)](./tests)
  [![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](./tsconfig.json)
  [![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)](./package.json)
  [![macOS Native](https://img.shields.io/badge/macOS-Native%20Swift%20App-000000?style=for-the-badge&logo=apple&logoColor=white)](./macos/KemNoteApp.swift)
  [![License: MIT](https://img.shields.io/badge/License-MIT-EA580C?style=for-the-badge)](./LICENSE)

  Tác giả: **Leo Hoàng** (`hoangftran1808@gmail.com`)
</div>

---

## ✨ Tính năng nổi bật (Key Features)

### 1. Nhập Slide bài giảng đa định dạng & Soi chi tiết
- Hỗ trợ tải lên tệp **PDF** nhiều trang (`pdfjs-dist`), chuỗi **Hình ảnh** (`PNG`, `JPG`, `WEBP`), và bài giảng **PowerPoint (`.pptx`)** (`JSZip`).
- **Phóng to / Thu nhỏ độc lập bên phần Slide (`50% – 400%`)**, kéo trượt mọi góc khi phóng to, và chế độ **Phóng lớn xem chi tiết (Focus Slide — thoát bằng `Esc`)**.
- **Dán ảnh từ ngoài vào Slide**: Hỗ trợ `⌘V` (kết hợp cầu nối `NSPasteboard` gốc của macOS, đọc trực tiếp cả ảnh screenshot lẫn file ảnh copy từ Finder), kéo-thả trực tiếp từ Desktop/Finder lên Slide, và tay nắm co giãn tỷ lệ (`↘`).

### 2. Giấy chấm bi vô hạn 2 chiều (True Infinite 2D Dot-Grid Canvas)
- Không gian ghi chú mở rộng vô hạn mọi hướng (`-∞ .. +∞`), hỗ trợ kéo trượt 2 ngón Trackpad, `Space + kéo`, chuột giữa hoặc công cụ `Pan`.
- **Thu nhỏ cực đại (`10%`) & Phóng to cực đại (`500%`)**, hỗ trợ chụm/mở 2 ngón trực tiếp trên Trackpad Mac (`ZoomableWKWebView` native `magnify(with:)`) và phím tắt `⌘+`, `⌘−`, `⌘0`.
- Hỗ trợ **Thu gọn khung ghi chú** (dock dọc `56px`) và **Mở rộng toàn khung không gian ghi chú (Focus Notes)**.

### 3. Nhận diện chữ viết tay Cute & Công thức Toán LaTeX theo vùng chọn
- Tích hợp **Apple Vision Neural Engine (`VNRecognizeTextRequest` hỗ trợ `vi-VN` & `en-US`)** chạy **100% offline trên macOS** không cần API key (có tùy chọn thêm Gemini API key trong Cài đặt).
- **Chuyển công thức Toán theo vùng khoanh (`∑ Khoanh Toán`)**: Chỉ chuyển sang **KaTeX LaTeX** tại vùng bạn chủ động khoanh — không tự ý ép chuyển khi đang viết ghi chú thường.
- Hỗ trợ 6 phông chữ Cute & Pixel chuẩn dấu Tiếng Việt (`Mali`, `Patrick Hand`, `Itim`, `Quicksand`, `Comfortaa`, `VT323`).
- Đa dạng công cụ: Bút mực `Gel`, Bút máy thanh đậm `Fountain`, Dạ quang `Highlighter` (`multiply`), Bút `Pixel`, `Eraser`, `Lasso`, và **Cắt đề (`Slide Snip`)** từ Slide dán sang giấy chấm bi.

### 4. Chia đôi màn hình chuẩn macOS & Phòng chờ kiểu Apple Finder
- **Chia đôi màn hình 3 lớp thích hợp cho Mac**: Mở khóa macOS Native Split View trên MacBook 13"/14", Menu `Window` kèm phím tắt (`⌃⌥←`, `⌃⌥→`, `⌃⌥F`, `⌃⌥C`), thanh kéo tỷ lệ Slide/Giấy (`25% – 75%`), đảo chiều Trái ↔ Phải, và ẩn/hiện Sidebar nhanh bằng `⌘\`.
- **Phòng chờ Quản lý Thư mục kiểu Apple macOS Finder**:
  - Nhấn **chuột phải** ngoài Phòng chờ để mở menu kính mờ chuẩn Mac và bảng **"Tạo thư mục mới"** với 3 phần trực quan: **`Tên gì?`**, **`Ở đâu?`** (hỗ trợ thư mục lồng nhau nhiều cấp), và **`Như thế nào?`** (màu thư mục Apple, 6 biểu tượng in chìm, kiểu sắp xếp).
  - Biểu tượng Thư mục 3D kiểu macOS, chế độ xem **Biểu tượng / Danh sách**, thanh đường dẫn **Breadcrumb**, kéo-thả sổ vào thư mục (tự ẩn sổ đã xếp thư mục khỏi màn hình chính cho gọn gàng).
- Lưu trữ bền vững không giới hạn dung lượng trên ổ cứng macOS (`~/Library/Application Support/KemNotePixel/`) kèm chỉ mục `_index.json` mở Phòng chờ `< 5ms`.

### 5. Xuất tài liệu kèm Đề bài & Bài giải theo từng bài (Word `.docx`, PDF, PNG)
- Chế độ mặc định **`Đề bài kèm Bài giải theo từng bài`**:
  - **Word (`.docx`)**: Trang bìa + Mục lục bài tập + từng bài tách bạch **`1. ĐỀ BÀI (SLIDE)`** và **`2. BÀI GIẢI`** (ảnh bài làm độ nét cao + văn bản Tiếng Việt & công thức LaTeX chỉnh sửa được).
  - **PDF (`.pdf`)**: Khổ A4 dọc trình bày rõ nét theo từng bài, tự tách trang nếu nội dung dài.
- Hỗ trợ **macOS Native Share Sheet** (`NSSharingServicePicker`), `NSSavePanel`, và Mở trong Finder.

### 6. Trung tâm Cài đặt 4 Tab & 10+ Bảng màu nền
- 10 bảng màu nền giấy thẩm mỹ (bao gồm 2 giao diện tối bảo vệ mắt) + **Bộ chọn màu tự do (Custom Color Picker)**.
- 4 kiểu lưới giấy (`Chấm bi`, `Caro`, `Kẻ ngang`, `Trơn`), 4 màu nhấn giao diện, tùy chỉnh độ mượt nét bút, chất lượng xuất file và ngôn ngữ `VI ↔ EN`.

---

## 🛠 Công nghệ sử dụng (Tech Stack)

- **Frontend**: React 18, TypeScript, Vite, KaTeX, PDF.js (`pdfjs-dist`), `docx`, `jsPDF`, `JSZip`, Lucide Icons.
- **macOS Native Host**: Swift (`Cocoa`, `WebKit` / `ZoomableWKWebView`, `Vision` `VNRecognizeTextRequest`, `Network` `NWListener`).
- **Testing**: Vitest + jsdom (**15 bộ kiểm thử — 212/212 ca PASS**).

---

## 🚀 Hướng dẫn Cài đặt & Chạy (Getting Started)

### Yêu cầu hệ thống
- Node.js `>= 20` và npm `>= 10`
- macOS với Command Line Tools (`swiftc`, `sips`, `iconutil`, `codesign`) nếu muốn đóng gói thành ứng dụng `.app` native.

### 1. Clone mã nguồn & cài đặt dependencies
```bash
git clone https://github.com/hoangftran1808-ctrl/NOTABLE.git
cd NOTABLE
npm install
```

### 2. Chạy môi trường phát triển Web
```bash
npm run dev
```

### 3. Chạy bộ kiểm thử tự động (212 tests)
```bash
npm test
```

### 4. Build bản Production Web
```bash
npm run build
```

### 5. Đóng gói thành ứng dụng macOS Native (`.app`) ra Desktop
```bash
npm run build:macos
```
Ứng dụng hoàn chỉnh sẽ được biên dịch, tạo biểu tượng `.icns` và ký số ad-hoc tại `~/Desktop/KemNote Pixel.app`.

---

## ⌨️ Phím tắt trên macOS (Keyboard Shortcuts)

| Phím tắt | Chức năng |
| :--- | :--- |
| `⌘ + V` | Dán ảnh trực tiếp từ Clipboard / Screenshot / Finder vào Slide |
| `⌘ + \` | Ẩn / Hiện thanh Sidebar danh sách Slide |
| `⌘ + +` / `⌘ + -` / `⌘ + 0` | Phóng to / Thu nhỏ / Đặt lại `100%` vùng đang chọn |
| `⌘ + Z` / `⌘ + ⇧ + Z` | Hoàn tác (Undo) / Làm lại (Redo) |
| `⌃ + ⌥ + ←` / `→` | Chia cửa sổ sang Nửa Trái / Nửa Phải màn hình Mac |
| `⌃ + ⌥ + F` / `C` | Phóng kín / Căn giữa cửa sổ Mac |
| `Space + Kéo` | Di chuyển tự do trên Giấy chấm bi vô hạn hoặc Slide đang phóng to |
| `Esc` | Thoát chế độ Phóng lớn Slide / Ghi chú hoặc đóng menu |

---

## 📂 Cấu trúc dự án (Project Structure)

```text
├── assets/                 # Biểu tượng nguồn độ phân giải 1024x1024
├── macos/
│   └── KemNoteApp.swift    # Native macOS Host (WKWebView, Apple Vision OCR, Disk API, Share)
├── scripts/
│   ├── build-macos-app.sh  # Script tự động build & đóng gói .app
│   └── generate-fallback-icon.swift
├── src/
│   ├── components/         # UI Phòng chờ (lounge), Studio ghi chú (editor), Hộp thoại (modals)
│   ├── data/               # Sổ bài tập mẫu
│   ├── i18n/               # Song ngữ Tiếng Việt / Tiếng Anh
│   ├── services/           # Nhập Slide, OCR, Lưu trữ bền vững, Ghép trang & Xuất Word/PDF
│   ├── styles/             # Hệ thống thiết kế Cozy Modern Pixel & Apple Finder CSS
│   ├── types/              # Định nghĩa kiểu TypeScript
│   └── utils/              # Thuật toán thuần (hình học nét bút, LaTeX, giấy vô hạn, thư mục...)
└── tests/                  # 15 bộ kiểm thử Vitest (212 test cases)
```

---

## 🤝 Đóng góp & Giấy phép (Contributing & License)

- Mọi đóng góp, báo lỗi hoặc đề xuất tính năng đều được hoan nghênh — xem chi tiết tại [CONTRIBUTING.md](./CONTRIBUTING.md), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) và [SECURITY.md](./SECURITY.md).
- Phát hành theo giấy phép **MIT** — xem chi tiết tại [LICENSE](./LICENSE).
