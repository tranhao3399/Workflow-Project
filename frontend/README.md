# NexaSport Workflow — Frontend

Ứng dụng React/TypeScript chạy bằng Vite, gồm hồ sơ nhân viên, cơ cấu tổ chức, tài khoản và phân quyền, thiết kế biểu mẫu/BPMN, phiếu yêu cầu, phê duyệt và nhật ký hệ thống.

## Chạy phát triển

Từ thư mục gốc `workflow-project/`:

```powershell
npm install
```

Tạo `frontend/.env` theo `.env.example`, đặt `VITE_API_URL` khớp cổng backend và tiền tố `/api`. Ví dụ khi backend chạy cổng mặc định 3000:

```env
VITE_API_URL=http://localhost:3000/api
```

```powershell
npm run dev
```

Lệnh trên chạy cả hai workspace. Để chỉ chạy frontend:

```powershell
npm run dev --workspace frontend
```

## Tổ chức source

- `src/components/`: màn hình nghiệp vụ; các thành phần dùng chung ở `ui/`.
- `src/services/`: API client, phiên đăng nhập và lời gọi API có kiểu dữ liệu.
- `src/types/`, `src/utils/`, `src/hooks/`: hợp đồng dữ liệu, helper và hook dùng chung.
- `test/`: unit test Vitest cho helper thuần TypeScript.
- `tests/`: fixture HTML/React phục vụ kiểm thử trình duyệt; không phải trang sản phẩm.
- `scripts/`: runner kiểm thử trình duyệt.

Quyền chức năng lấy từ permission registry của backend. Các type đang dùng cho vai trò và ma trận quyền nằm ở `src/types/roles.ts`.

## Kiểm tra

Chạy các lệnh sau từ `workflow-project/`:

```powershell
npm test --workspace frontend
npm run lint --workspace frontend
npm run build --workspace frontend
```

`npm test` tại thư mục gốc chạy unit test của cả backend và frontend. Unit test frontend được cấu hình trong `vitest.config.ts`, chỉ lấy `test/**/*.spec.ts`.

Các kiểm thử trình duyệt dùng Chrome, Chromium hoặc Edge. Có thể đặt `BROWSER_PATH` nếu runner không tự tìm được trình duyệt:

```powershell
npm run test:dashboard --workspace frontend
npm run test:sidebar --workspace frontend
npm run test:definition-history --workspace frontend
npm run test:session-history --workspace frontend
npm run test:upload --workspace frontend
npm run test:audit-deep-link --workspace frontend
npm run test:builder-save-safety --workspace frontend
```

Mỗi runner mở Vite và hồ sơ trình duyệt tạm riêng. Ảnh kiểm tra được lưu vào `outputs/` ở thư mục cha của ứng dụng.

## Build và triển khai

`npm run build --workspace frontend` kiểm tra TypeScript rồi tạo `frontend/dist/`. `vercel.json` cấu hình build Vite và chuyển route ứng dụng về `index.html`. Đặt `VITE_API_URL` của môi trường triển khai trước khi build.
