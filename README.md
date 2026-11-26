# Cache Timer

Mod cho Claude Code hiển thị prompt cache của phiên chat còn ấm hay đã nguội, còn bao lâu, và lượt kế tiếp tốn bao nhiêu nếu để cache hết hạn. Mod cảnh báo trước 5 phút để bạn kịp gửi tin nhắn giữ cache.

## Tính năng

**Dải trên ô chat**
- Trạng thái **Ấm**, **Sắp nguội** (còn 5 phút trở xuống) hoặc **Đã nguội**, màu theo theme của app.
- Đồng hồ đếm ngược và thanh thời gian còn lại của cache, cập nhật mỗi 15 giây.
- Hai mức chi phí đặt cạnh nhau: **Để nguội** (ghi lại toàn bộ context) và **Giữ ấm** (đọc lại từ cache).
- Dòng phụ ghi loại cache (5 phút hoặc 1 giờ), số token context và model.
- Khi sắp nguội, dòng phụ nhắc giờ cần gửi tin nhắn và số tiền tiết kiệm được.
- Nút **Thu gọn** để chỉ còn một dòng `● 42:13`. Khung hẹp tự xếp thành nhiều hàng.

**Cảnh báo**
- Toast và thông báo hệ thống khi cache còn 5 phút, một lần cho mỗi chu kỳ cache.
- Báo thêm một lần khi cache đã nguội.
- Status line hiện `cache 42:13` hoặc `cache nguội`.

**Lệnh `/cache`**

In đầy đủ trạng thái, giờ nguội theo giờ địa phương, loại cache, số token, model và các chi phí.

```
Cache đang ấm, còn 42:13, nguội lúc 14:32
Loại      1 giờ
Context   182.340 token, Opus 5.5
Để nguội  ~$1.46 để ghi lại cache
Giữ ấm    ~$0.04 để đọc lại cache
Tiết kiệm ~$1.42 nếu gửi tin trước 14:32
```

## Cách tính

- Mod chỉ theo dõi luồng chat chính, bỏ qua subagent.
- Thời hạn tính từ lúc request được gửi. Mỗi lần đọc hoặc ghi cache thì thời hạn bắt đầu lại.
- Loại cache lấy từ usage của response: có token ghi 1 giờ thì là 1 giờ, còn lại là 5 phút.
- Chi phí là **ước tính**, theo bảng giá niêm yết của từng model. Giá ghi cache tính gấp 1,25 lần giá input với cache 5 phút và gấp 2 lần với cache 1 giờ. Model không có trong bảng thì tính theo $5 cho mỗi triệu token và ghi "giá đoán".
- Trên gói subscription, các con số này không phải tiền bị trừ thật. Không dùng chúng để tính hóa đơn.

## Cài đặt

Đây là repository private: người cài cần được mời vào repo và đã đăng nhập GitHub trên máy (ví dụ `gh auth login`).

Tại prompt của một phiên terminal:

```
/plugin install cache-timer --marketplace TheFatMan2108/claude-cache-timer
```

Từ shell:

```
claude plugin install cache-timer --marketplace TheFatMan2108/claude-cache-timer
```

Khi được hỏi, chọn `y` để thêm marketplace rồi chọn phạm vi cài đặt.

## Phát triển

```
claude plugin validate .
claude plugin test .
```

## Giấy phép

MIT
