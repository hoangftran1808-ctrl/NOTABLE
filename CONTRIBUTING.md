# Contributing to NOTABLE

Cảm ơn bạn đã quan tâm và muốn đóng góp cho **NOTABLE — Cozy Cream Dot-Grid Slide & Math Study Studio**!

## Quy trình đóng góp

1. **Fork repository** về tài khoản GitHub của bạn và clone về máy:
   ```bash
   git clone https://github.com/<your-username>/NOTABLE.git
   cd NOTABLE
   ```

2. **Tạo nhánh làm việc riêng** từ `main`:
   ```bash
   git checkout -b feature/ten-tinh-nang
   # hoặc
   git checkout -b fix/mo-ta-loi
   ```

3. **Cài đặt phụ thuộc & kiểm thử**:
   ```bash
   npm install
   npx tsc --noEmit
   npm test
   npm run build
   ```

4. **Quy ước chất lượng**:
   - Không đưa đường dẫn cục bộ cá nhân, khóa bí mật (API key, token) hoặc tệp build tạm (`dist/`, `*.icns`, `node_modules/`) vào commit.
   - Bổ sung unit/component test trong `tests/` cho mọi tính năng mới hoặc bản vá lỗi.
   - Nếu chỉnh sửa `macos/KemNoteApp.swift` hoặc `scripts/build-macos-app.sh`, hãy kiểm thử build thực tế trên macOS bằng `npm run build:macos`.

5. **Mở Pull Request**:
   - Điền đầy đủ thông tin trong mẫu Pull Request khi gửi lên `main`.
   - Đảm bảo GitHub Actions (`CI`) đạt trạng thái xanh (PASS).

## Báo lỗi & Đề xuất tính năng

- Mở **Bug Report** hoặc **Feature Request** tại [Issues](https://github.com/hoangftran1808-ctrl/NOTABLE/issues) bằng mẫu có sẵn.
