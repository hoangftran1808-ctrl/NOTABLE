## Tóm tắt thay đổi
Mô tả ngắn gọn mục đích và phạm vi thay đổi của Pull Request.

## Loại thay đổi
- [ ] Sửa lỗi (Bug fix)
- [ ] Tính năng mới (Feature)
- [ ] Tối ưu hiệu năng / Giao diện (Performance / UI)
- [ ] Tài liệu (Documentation)
- [ ] Bảo trì / CI / Build (Chore)

## Checklist kiểm tra
- [ ] `npx tsc --noEmit` không có lỗi kiểu
- [ ] `npm test` vượt qua toàn bộ bộ kiểm thử Vitest
- [ ] `npm run build` tạo bundle production thành công
- [ ] Không chứa đường dẫn cục bộ cá nhân, API key hoặc tệp build tạm
- [ ] Đã cập nhật `README.md` nếu có thay đổi cách sử dụng hoặc phím tắt
