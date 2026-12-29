# Workflow – Hệ thống quản lý luồng công việc và phê duyệt điện tử

Ứng dụng web hỗ trợ thiết kế biểu mẫu động, cấu hình quy trình và xử lý phê duyệt nội bộ. Người dùng có thể tạo, gửi và theo dõi phiếu yêu cầu; quản trị viên quản lý biểu mẫu, quy trình, tài khoản và phân quyền.

## Chức năng chính

- Thiết kế biểu mẫu động với nhiều loại trường dữ liệu.
- Cấu hình quy trình phê duyệt bằng BPMN.
- Tạo, gửi, theo dõi và phê duyệt phiếu yêu cầu.
- Quản lý nhân viên, cơ cấu tổ chức, tài khoản và phân quyền.
- Quản lý thông báo, tệp đính kèm và lịch sử xử lý.

**Công nghệ:** React, TypeScript, Vite, NestJS và MongoDB.

## Cài đặt và chạy local

### Yêu cầu môi trường

- Node.js 24.x, npm và Git.
- MongoDB 8.0 đã cấu hình Replica Set hoặc MongoDB Atlas.
- MongoDB Compass để nhập dữ liệu mẫu.

### 1. Tải mã nguồn và cài đặt thư viện

```bash
git clone https://github.com/tranhao3399/Workflow-Project.git
cd Workflow-Project
npm ci
```

Các lệnh được thực hiện tại thư mục gốc chứa `package.json`.

### 2. Cấu hình biến môi trường

Sao chép hai tệp cấu hình mẫu:

- `backend/.env.example` thành `backend/.env`.
- `frontend/.env.example` thành `frontend/.env`.

Trong `backend/.env`, cập nhật chuỗi kết nối `MONGODB_URI` và đặt khóa bí mật riêng cho `JWT_ACCESS_SECRET`.

Cấu hình kết nối mặc định:

```env
PORT=3000
FRONTEND_ORIGIN=http://localhost:5173
MONGODB_URI=mongodb://127.0.0.1:27017/workflow_db?replicaSet=rs0
```

Trong `frontend/.env`:

```env
VITE_API_URL=http://localhost:3000/api
```

Nếu thay đổi cổng Backend, cập nhật `VITE_API_URL` tương ứng. Giữ các khóa bí mật và thông tin xác thực trong tệp `.env`, không đưa lên GitHub.

### 3. Nhập dữ liệu mẫu

Tải và giải nén bộ dữ liệu:

[Dữ liệu mẫu](https://drive.google.com/file/d/1uzVhxqqa1qtPaEKK-pFdmEQ0OJvNil0n/view)

Trong MongoDB Compass:

1. Kết nối đến MongoDB.
2. Tạo cơ sở dữ liệu `workflow_db`.
3. Tạo các collection theo tên tệp JSON.
4. Chọn **Add Data → Import JSON or CSV file** để nhập từng tệp vào collection tương ứng.

Ví dụ: nhập `roles.json` vào collection `roles`. Thực hiện tương tự với toàn bộ tệp JSON trong bộ dữ liệu.

### 4. Khởi chạy hệ thống

Bảo đảm MongoDB đang hoạt động, sau đó chạy:

```bash
npm run dev
```

Lệnh trên khởi chạy đồng thời Frontend và Backend.

| Thành phần | Địa chỉ mặc định |
| --- | --- |
| Giao diện hệ thống | http://localhost:5173 |
| API | http://localhost:3000/api |
| Tài liệu API trong môi trường phát triển | http://localhost:3000/api/docs |


## Chuẩn bị dữ liệu bảo vệ

- Dùng môi trường và tài khoản demo riêng. Kiểm tra Form và Workflow liên kết đã phát hành, mẫu hiện trong Phiếu của tôi và tài khoản phụ trách từng bước có quyền xử lý.
- Mẫu Đề nghị mua sắm chuyển Giám đốc duyệt từ 20.000.000 VNĐ. Kiểm tra cả ba mốc 19.999.999, 20.000.000 và 20.000.001 VNĐ. Với mẫu đã có trước, chỉnh toán tử **Lớn hơn hoặc bằng** trên bản nháp bằng Workflow Builder rồi phát hành theo quy trình quản trị.
- Chọn phiếu nghỉ phép mới với người duyệt đang hoạt động. Mở bằng tài khoản người duyệt để xác nhận phiếu có trong tab Chờ tôi duyệt trước khi diễn tập.
- **Tạo phiếu mới từ nháp cũ** đưa dữ liệu tương thích sang phiên bản hiện hành. Theo dõi phiếu hiển thị theo phạm vi được cấp và các phiếu nhận từ Workflow để tiếp nhận nghiệp vụ. Trong trang phê duyệt, thao tác đổi người xử lý có tên **Chuyển giao phê duyệt**.
