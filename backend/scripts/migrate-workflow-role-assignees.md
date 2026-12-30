# Chuyển cách phân công Workflow từ vai trò sang chức danh

Chạy tại thư mục `backend` sau khi build backend. Script chỉ chấp nhận một MongoDB loopback có tên database rõ ràng và dùng kết nối trực tiếp. Dry-run mặc định chỉ đọc và có thể xuất bảng Markdown cùng JSON chứa tập người nhận so sánh. Giữ hai tệp trong thư mục nội bộ.

```powershell
npm run build
npm run db:migrate:workflow-assignees -- --dry-run --demo-employee NV-004 --output D:/WorkFlow-Project/outputs/workflow-role-assignees-confirmed-local
```

Script mặc định đọc `workflow-role-assignee-mapping.json` với các chức danh và phòng ban đã xác nhận. `--mapping` cho phép dùng tệp khác. Workflow được chuyển toàn bộ các bước ROLE cùng lúc. Với bước ngoài danh sách, chỉ suy ra mapping khi có một chức danh duy nhất và tập tài khoản đủ điều kiện tương đương. Mỗi dòng mapping sử dụng đúng mã Workflow, phiên bản, mã bước, mã chức danh và lý do. Với bước gửi thông báo, thêm mã phòng ban cố định. Ví dụ cấu trúc dưới đây dùng mã giả.

`--demo-employee` chỉ dùng khi chạy dry-run. Script đọc hồ sơ người tạo bằng backend, thực hiện kiểm tra phạm vi biểu mẫu, chạy resolver thật trước và sau rồi kiểm tra các nhánh qua bộ đánh giá điều kiện của runtime. Mã nhân viên mô phỏng không được ghi vào Workflow. Với mapping đã xác nhận, trường hợp một số người tạo thiếu người xử lý được ghi thành cảnh báo trong báo cáo và nhật ký migration. Cấu hình vẫn phải qua validation và có người xử lý đủ điều kiện. Apply chỉ lưu bản nháp.

```json
[
  {
    "code": "WF_EXAMPLE",
    "version": 1,
    "stepKey": "APPROVAL_2",
    "positionCodes": ["APPROVER_POSITION"],
    "reason": "Chức danh chịu trách nhiệm duyệt cấp này."
  },
  {
    "code": "WF_EXAMPLE",
    "version": 1,
    "stepKey": "NOTIFY_1",
    "departmentCode": "OPERATIONS",
    "positionCodes": ["OPERATIONS_SPECIALIST"],
    "reason": "Bộ phận tiếp nhận phiếu sau phê duyệt."
  }
]
```

Chạy lại dry-run với `--mapping <file>` và kiểm tra chênh lệch người nhận trước khi dùng `--apply`. Apply cần cùng file mapping, `--confirm-plan <fingerprint>` từ dry-run, `--confirm-db <ten-db>`, `--actor-id <id-tai-khoan>` và `--backup <tep-moi.ejson>`. Script kiểm tra lại dữ liệu trước khi ghi trong giao dịch, lưu bản sao và ghi nhật ký migration. Các bước mơ hồ giữ nguyên. Quy tắc cùng phòng ban của người gửi được giữ cho bước phê duyệt. Khi chuyển bước thông báo từ phạm vi động sang phòng ban cố định cần mapping xác nhận.

Workflow đã phát hành được sao chép thành bản nháp cùng dòng phiên bản, liên kết với cùng biểu mẫu. Nếu đã có bản nháp, xử lý trên bản nháp hiện có. Xem lại kết quả rồi phát hành từ ứng dụng theo quy trình chuẩn. Kiểm tra danh sách người duyệt và người nhận bằng tài khoản thử nghiệm, cùng một phiếu cũ đang xử lý để xác nhận phiên bản cũ vẫn được dùng. Các phiên bản lưu trữ/ngưng hoạt động được giữ làm lịch sử.

Để hoàn tác trước khi phát hành, dùng `--rollback <tep.ejson> --confirm-db <ten-db>`. Script kiểm tra nhật ký, bản sao và tình trạng Workflow trước khi khôi phục bản nháp hoặc xóa bản nháp do migration tạo. Rollback dừng nếu bản đích đã bị sửa, được phát hành, có phiên bản kế tiếp hoặc được phiếu tham chiếu. Nếu đã phát hành, dùng quy trình quản lý phiên bản của ứng dụng để chuẩn bị bản kế tiếp từ nội dung trong bản sao lưu.
