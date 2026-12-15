import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';

// Explicit fixtures from the local development database. Never rename arbitrary
// requests by pattern: a user's custom title must remain theirs.
const fixtures = [
  ['6b02a517e648e8a003041d73', 'Đề xuất mua sắm thiết bị', 'Mua pin và bộ sạc cho thiết bị kiểm kê kho'],
  ['6b031a83956ff09939ff5ad0', 'Đề xuất mua sắm thiết bị', 'Mua thiết bị phục vụ kiểm tra hàng nhập kho'],
  ['6b0ea0dc0aac765f5c2fc6f9', 'Đề xuất mua sắm thiết bị', 'Mua máy in tem cho khu vực tiếp nhận hàng'],
  ['6b0ea1210aac765f5c2fc718', 'Đề xuất mua sắm thiết bị', 'Bổ sung dụng cụ kiểm tra chất lượng hàng mua'],
  ['6b17a326b8a7d2fc71a7c02c', 'Đề xuất thanh toán chi phí', 'Thanh toán chi phí tiếp khách làm việc với nhà cung cấp'],
  ['6b17a97c8980092786014b48', 'Đề xuất thanh toán chi phí', 'Thanh toán phí vận chuyển đơn hàng tháng 12'],
  ['6b17acccc3dc7a50989bcb88', 'Đề xuất thanh toán chi phí', 'Thanh toán chi phí khảo sát nhà cung cấp'],
  ['6b17bea5d3eb2ea206906e02', 'Đề xuất thanh toán chi phí', 'Thanh toán chi phí giao nhận hàng tại kho'],
  ['6b164f97581df86db0cd107d', 'Đơn xin nghỉ phép & công tác', 'Xin nghỉ phép từ ngày 08/12 đến 09/12/2026'],
  ['6b166a2db073e48520844e4e', 'Đơn xin nghỉ phép & công tác', 'Xin nghỉ phép từ ngày 03/12 đến 04/12/2026'],
  ['6b181cecc8d79228a8126fd4', 'Đơn xin nghỉ phép', 'Xin nghỉ việc riêng ngày 25/12/2026'],
  ['6b181d2fc8d79228a8126fe5', 'Đơn xin nghỉ phép', 'Xin nghỉ phép buổi sáng ngày 09/12/2026'],
  ['6b0d77dd02f8af8611474bf9', 'Mượn thiết bị123123123123123', 'Mượn thiết bị phục vụ kiểm kê ngày 30/11/2026'],
  ['6b0fc5a761ce4190a3ee761c', 'Mượn thiết bị', 'Mượn máy quét mã vạch để kiểm tra hàng tại kho'],
  ['6b0fc65861ce4190a3ee7622', 'kujjkhkjhjkhjkhjkhkjhkjhjkhkjhkjhkjhjkhkj', 'Mượn thiết bị trình chiếu cho buổi làm việc với nhà cung cấp'],
  ['6b0ffd55d60c8f39f3b4ac8a', 'Mượn thiết bị', 'Mượn thiết bị hỗ trợ đóng gói hàng cuối tháng'],
  ['6b0a92637a77e6c8e9f05f96', 'test', 'Đề nghị rà soát hồ sơ nhà cung cấp mới'],
  ['6b0a926f7a77e6c8e9f05f9e', 'test', 'Đề nghị cập nhật thông tin liên hệ nhà cung cấp'],
  ['6b0aa6f375dcfd0fc19cc2bf', 'test', 'Đề nghị xác nhận kế hoạch giao hàng tháng 12'],
  ['6b0be88c21f2292f7333899e', 'test', 'Đề nghị tổng hợp báo giá vật tư văn phòng'],
  ['6b0fc58d61ce4190a3ee7616', 'test', 'Đề nghị đối chiếu chứng từ nhận hàng tại kho'],
].map(([id, previousTitle, title]) => ({ _id: new mongoose.Types.ObjectId(id), previousTitle, title }));

const apply = process.argv.includes('--apply');
const uri = process.env.MONGODB_URI;
const target = uri ? new URL(uri) : undefined;
if (process.env.NODE_ENV === 'production' || target?.protocol !== 'mongodb:'
  || !['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/workflow_db') {
  throw new Error('This fixture update only supports the local workflow_db development database.');
}

const withoutTitle = (rows) => rows.map(({ title: _title, ...rest }) => rest);

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  const requests = mongoose.connection.db.collection('requests');
  const rows = await requests.find({ _id: { $in: fixtures.map((fixture) => fixture._id) } }, {
    projection: { title: 1, requestNo: 1 },
  }).toArray();
  const byId = new Map(rows.map((row) => [row._id.toString(), row]));
  const pending = fixtures.filter((fixture) => byId.get(fixture._id.toString())?.title === fixture.previousTitle);
  for (const fixture of pending) console.log(`${byId.get(fixture._id.toString()).requestNo}: ${fixture.previousTitle} -> ${fixture.title}`);
  console.log(`${apply ? 'Apply' : 'Dry run'}: ${pending.length} title(s); other titles are preserved.`);
  if (apply && pending.length) {
    const backupDirectory = new URL('../../../outputs/', import.meta.url);
    await mkdir(backupDirectory, { recursive: true });
    const backup = new URL(`request-titles-${Date.now()}.json`, backupDirectory);
    await writeFile(backup, JSON.stringify(pending, null, 2) + '\n', { flag: 'wx' });
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const filter = { _id: { $in: pending.map((fixture) => fixture._id) } };
        const before = await requests.find(filter, { session }).sort({ _id: 1 }).toArray();
        const result = await requests.bulkWrite(pending.map((fixture) => ({ updateOne: {
          filter: { _id: fixture._id, title: fixture.previousTitle },
          update: { $set: { title: fixture.title } },
        } })), { session });
        assert.equal(result.modifiedCount, pending.length, 'A fixture changed concurrently; roll back.');
        const after = await requests.find(filter, { session }).sort({ _id: 1 }).toArray();
        assert.deepEqual(withoutTitle(after), withoutTitle(before), 'Only titles may change.');
      });
    } finally {
      await session.endSession();
    }
    console.log(`Updated titles. Backup: ${backup.pathname}`);
  }
} finally {
  await mongoose.disconnect();
}
