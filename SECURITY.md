# Security Policy

## Kiến trúc lưu trữ & quyền riêng tư của NOTABLE

- **Offline-first trên macOS**: Tính năng nhận diện chữ viết tay và công thức Toán dùng **Apple Vision Neural Engine** (`VNRecognizeTextRequest`) chạy trực tiếp trên thiết bị, không gửi dữ liệu bài làm ra máy chủ bên ngoài.
- **Lưu trữ cục bộ**: Dữ liệu sổ ghi chú được lưu cục bộ trên trình duyệt (`IndexedDB` / `localStorage`) hoặc thư mục ứng dụng trên macOS (`~/Library/Application Support/KemNotePixel/`).
- **API Key tùy chọn**: Nếu người dùng chủ động nhập Gemini API Key trong Cài đặt, khóa chỉ được lưu cục bộ trên máy của người dùng và tuyệt đối không commit vào mã nguồn.

## Báo cáo lỗ hổng bảo mật

Nếu bạn phát hiện lỗ hổng bảo mật (ví dụ XSS khi nhập Slide/HTML, lỗi cầu nối native macOS, v.v.):
1. **Không** đăng khai thác công khai trong Issues.
2. Gửi báo cáo trực tiếp đến `hoangftran1808@gmail.com` kèm bước tái hiện chi tiết.
3. Chúng tôi sẽ kiểm tra và phản hồi sớm nhất có thể.
