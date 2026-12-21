# NexaSport Workflow — Backend

NestJS API dùng MongoDB/Mongoose, JWT, phiên đăng nhập, phân quyền theo permission và workflow BPMN. Mọi endpoint nghiệp vụ có tiền tố `/api`.

## Cấu hình và chạy

Chạy `npm install` tại thư mục gốc `workflow-project/`. Tạo `backend/.env` theo `.env.example` rồi cấu hình MongoDB, khóa JWT, frontend origin và các adapter lưu trữ/gửi thư cần dùng.

- MongoDB phải hỗ trợ transaction: replica set hoặc Atlas. Không dùng MongoDB standalone cho các luồng nghiệp vụ có giao dịch.
- Cổng mặc định là 3000; `PORT` trong môi trường có thể thay đổi cổng này. Đồng bộ với `VITE_API_URL` của frontend.
- `FRONTEND_ORIGIN` có thể chứa danh sách origin phân cách bằng dấu phẩy. Môi trường production cần origin HTTPS chính xác và cấu hình cookie phù hợp.
- Không đưa `.env`, khóa riêng, mật khẩu hoặc nội dung storage vào Git.

Các lệnh dưới đây chạy từ `workflow-project/`:

```powershell
npm run start:dev --workspace backend
npm run build --workspace backend
npm run start:prod --workspace backend
```

Hoặc `npm run dev` để chạy đồng thời frontend và backend.

Swagger được mở ở `/api/docs` và JSON ở `/api/docs-json` trong môi trường phát triển. Production chỉ mở khi `SWAGGER_ENABLED=true`. Swagger mô tả DTO và endpoint hiện hành.

## Xác thực và cấp tài khoản

Hệ thống phục vụ doanh nghiệp; **không có đăng ký tài khoản công khai**. Tài khoản được cấp qua module Users, yêu cầu permission `USER.CREATE`.

Các endpoint xác thực:

```http
POST /api/auth/login
GET  /api/auth/me
POST /api/auth/refresh
POST /api/auth/logout
POST /api/auth/change-password
POST /api/auth/forgot-password/request
POST /api/auth/forgot-password/verify
POST /api/auth/forgot-password/reset
```

Đăng nhập nhận `email`, `password`. Access token dùng trong header `Authorization: Bearer <accessToken>`; refresh sử dụng cookie. Các luồng tạo, đổi và đặt lại mật khẩu tuân theo cấu hình bảo mật của hệ thống. Mật khẩu mới tối đa 72 byte UTF-8 theo giới hạn bcrypt.

## Hồ sơ nhân viên, tài khoản và quyền

`Employee` là hồ sơ nhân sự; `User` là tài khoản đăng nhập. Một nhân viên có thể chưa có tài khoản, và liên kết giữa tài khoản với nhân viên là một-một.

- Nhân viên có `departmentId`, `workUnitId`, `positionId` tham chiếu cơ cấu tổ chức và chức danh; mã nhân viên do hệ thống sinh.
- Tài khoản có `roleIds` chứa ObjectId của các vai trò. Quyền hiệu lực là hợp các permission từ những vai trò đang hoạt động.
- Permission registry nằm ở `src/roles/permission-registry.ts`. API bảo vệ theo permission; custom role có thể được cấp quyền tương ứng.

Ví dụ payload tạo tài khoản qua `POST /api/users`:

```json
{
  "employeeId": "66d0f0b74d5b5d4e65e75123",
  "email": "employee@example.test",
  "temporaryPassword": "ExamplePassword123",
  "roleIds": ["66d0f0b74d5b5d4e65e75124"],
  "isActive": true
}
```

ObjectId trong ví dụ phải được thay bằng bản ghi thực tế; `employeeId` là tùy chọn. Thay đổi thông tin dùng `PATCH /api/users/:id`; đặt lại mật khẩu quản trị có endpoint riêng `PATCH /api/users/:id/password` với quyền `USER.RESET_PASSWORD`.

Người nhận công việc phê duyệt phải có tài khoản, hồ sơ nhân viên đang hoạt động và quyền `APPROVALS.HANDLE`. Tài khoản còn công việc chờ không được gỡ liên kết nhân viên hoặc thu hồi khả năng xử lý các công việc đó.

## Tệp và ảnh đại diện

Ảnh đại diện dùng `POST /api/employees/:id/avatar` và `DELETE /api/employees/:id/avatar`, được bảo vệ bằng permission tương ứng của module nhân viên. Upload nhận multipart field `file`, hỗ trợ JPEG/PNG tối đa 2 MB và kiểm tra chữ ký tệp.

Adapter ảnh hỗ trợ lưu cục bộ hoặc Cloudinary theo cấu hình. MongoDB lưu metadata; frontend dùng `avatarUrl` do API trả về. Tệp đính kèm nghiệp vụ dùng storage riêng và được kiểm tra quyền theo phiếu. Phiếu `DRAFT` và tệp của nó chỉ cho người tạo truy cập.

`uploads/` và `private-storage/` có thể chứa dữ liệu nghiệp vụ, không phải source hay dữ liệu tạm để xóa trong các đợt dọn mã.

## Nhật ký hệ thống

Audit log lưu trong `audit_logs`. Backend xác định người thực hiện và thời điểm; response có `X-Request-Id` để truy vết. Đọc nhật ký yêu cầu `AUDIT_LOG.VIEW`.

```http
GET /api/audit-logs?page=1&limit=20&action=USER.LOGIN_FAILED
```

Bộ lọc hiện hành, `focusId` và cấu trúc response được mô tả tại Swagger/DTO trong `src/audit-logs/dto/`. Lịch sử thay đổi tài khoản loại các sự kiện xác thực; Nhật ký hệ thống vẫn giữ các sự kiện đó.

## Kiểm thử

Chạy từ `workflow-project/`:

```powershell
npm test
npm run lint
npm run build
npm run test:integration --workspace backend
npm run test:e2e --workspace backend
```

`npm test` chạy unit test backend và frontend. Integration/E2E chạy riêng; chuẩn bị MongoDB replica set và cấu hình `MONGODB_TEST_URI` khi cần. Xem cấu hình từng bộ test trước khi chạy; các bộ kiểm thử tích hợp tạo database riêng và dọn sau khi hoàn tất.

## Script dữ liệu

Các lệnh `db:*` trong `package.json` phục vụ migration, seed và đồng bộ dữ liệu. Đọc script, chọn đúng môi trường và dùng chế độ dry-run nếu script hỗ trợ.

`scripts/seed-core-workflows.mjs` là script thiết lập dữ liệu mẫu cũ, có gán vai trò và tham chiếu dữ liệu mẫu cụ thể. Nó không thuộc quy trình khởi động ứng dụng hoặc bộ seed tự động; không dùng thay cho migration của môi trường đang vận hành.
