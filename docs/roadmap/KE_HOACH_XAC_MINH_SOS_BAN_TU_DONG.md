# Kế hoạch nâng cấp: Xác minh SOS bán tự động (Validate đầu vào + Chấm điểm + Model A/B)

**Ngày lập:** 10/12/2026  
**Phạm vi:** `backend/` (`rescue_operations`, `ai`, `communications`), `FE-app/`, `FE-web/`  
**Trạng thái:** Đề xuất — chờ triển khai  
**Thay thế / Tinh gọn từ:** [KE_HOACH_XAC_MINH_SOS_TU_DONG.md](./KE_HOACH_XAC_MINH_SOS_TU_DONG.md) (lược bỏ Bot hỏi đáp qua lại, thay bằng validate bắt buộc tại form + phân 3 luồng xử lý rõ ràng).

---

## 1. Mục tiêu & Nguyên tắc

1. **Giảm tải cho Admin:** SOS hợp lệ, độ tin cậy cao (`> 75` điểm) tự động duyệt (`VERIFIED`), Admin chỉ cần xem nhóm lấp lửng (`50 – 75` điểm hoặc thiếu căn cứ).
2. **Làm sạch dữ liệu ngay từ đầu:** Bắt buộc điền thông tin tối thiểu đúng định dạng trên app (`FE-app`) và kiểm tra dữ liệu rác/bậy ở backend trước khi chấm điểm.
3. **Dùng đúng vai trò của Model A/B:** Model A/B đọc ghi chú để đối chiếu mức độ khớp với *Loại khẩn cấp* / *Số người* đã điền và phát hiện từ khóa nguy hiểm hoặc từ khóa thử nghiệm (`test`, `bấm nhầm`), **không dùng điểm Model A đơn thuần để phán thật/giả**.
4. **An toàn cho cứu hộ:**
   - Chỉ tự động loại (`INCORRECT` / `CANCELLED`) khi phát hiện **thông tin bậy/spam/test rõ ràng**, đồng thời gửi thông báo cho người dùng biết lý do (kèm nút gửi lại nếu nhầm).
   - Không tự động loại chỉ vì điểm `< 50` do thiếu dữ liệu/đứng một mình.
   - Không ghi đè quyết định đã được `ADMIN` hoặc `RESCUER` chốt trước đó.

---

## 2. Luồng tổng thể (3 Tầng)

```mermaid
flowchart TD
    A[Người dân nhập Form SOS trên App] --> B{Tầng 1: Validate cứng tại App & API}
    B -->|Thiếu SĐT/Loại/Số người hoặc sai định dạng| C[Chặn ngay tại chỗ · Báo sửa]
    B -->|Hợp lệ| D[Tạo SOSSignal UNVERIFIED · Gom Zone]
    D --> E[Tầng 2: Chạy ngầm kiểm tra bậy + Model A/B + Chấm điểm]
    E --> F{Tầng 3: Phân 3 hướng}
    F -->|Thông tin bậy / Spam / Test rõ ràng| G[Tự động loại INCORRECT/CANCELLED<br/>Gửi thông báo lý do về App]
    F -->|50–75 điểm hoặc < 50 không có cờ bậy| H[Giữ UNVERIFIED/CHECKING<br/>Đẩy hàng chờ Admin duyệt tay]
    F -->|> 75 điểm & không có cờ đỏ| I[Tự động VERIFIED · method=AUTO<br/>Gửi thông báo xác nhận về App]
```

---

## 3. Chi tiết từng tầng xử lý

### 3.1. Tầng 1: Validate bắt buộc tại Form nhập (`FE-app` & `flow.py`)

Áp dụng cho cả màn hình có tài khoản (`SOSScreen.js`, `SOSConfirmScreen.js`) và khách (`AnonymousSOSScreen.js`):

| Trường | Quy tắc bắt buộc | Mục đích |
|---|---|---|
| `contact_phone` | Bắt buộc nhập, khớp định dạng SĐT Việt Nam (`03/05/07/08/09` + 8 số, hoặc `+84...`) | Đảm bảo đội cứu hộ liên hệ được, chặn SĐT gõ bừa |
| `emergency_type` | Bắt buộc chọn 1 trong các loại (`RESCUE`, `MEDICAL`, `FOOD`, `FIRE`, `OTHER`) | Có cơ sở đối chiếu với Model A |
| `people_count` | Bắt buộc chọn/nhập số nguyên `>= 1` (gợi ý nút chọn nhanh `1`, `2-4`, `5-10`, `>10`) | Tính quy mô Zone & đối chiếu với Model B |
| `location_lat`, `location_lng` | Bắt buộc có tọa độ hợp lệ (GPS hoặc chọn trên bản đồ) | Không nhận SOS mù vị trí |
| `note`, `images` | **Tùy chọn** (khuyến khích, không bắt buộc) | Không làm chậm người dân khi đang hoảng loạn |

> *Lưu ý:* Nếu SĐT chỉ sai định dạng hoặc thiếu trường bắt buộc, API trả HTTP `400` ngay để app báo người dùng sửa tại chỗ, không tạo bản ghi rác.

### 3.2. Tầng 2: Kiểm tra "Điền bậy" & Phân tích Model A/B (`ai/sos_verification.py`)

#### a) Bộ lọc "Điền bậy / Spam / Test" (Cờ đỏ nặng)
* **SĐT giả/rác (`FAKE_PHONE`):** Số lặp toàn bộ (`0000000000`, `1111111111`), số tiến (`0123456789`), hoặc nằm trong danh sách SĐT bị khóa do báo giả nhiều lần.
* **Tọa độ vô lý (`IMPLAUSIBLE_LOCATION`):** Tọa độ `(0, 0)`, ngoài lãnh thổ Việt Nam, hoặc nằm giữa biển xa bờ.
* **Ghi chú tự khai không thật (`TEST_NOTE`):** Khớp `NOT_REAL_PATTERN` trong [sos_note_analysis.py](file:///d:/rescue_app-/backend/ai/sos_note_analysis.py) (`test`, `thử app`, `bấm nhầm`, `demo`...) hoặc bị bộ lọc non-request của Model A chặn.
* **Spam hàng loạt (`BURST`):** Cùng tài khoản/SĐT gửi `>= 3` SOS mở trong 1 giờ tại các vị trí cách nhau `> 5km`.

#### b) Phân tích ghi chú qua Model A/B ([sos_note_analysis.py](file:///d:/rescue_app-/backend/ai/sos_note_analysis.py))
* **Model A** đọc `note` → trả về `is_request`, `request_score`, `needs` (`RESCUE`, `MEDICAL`, `EVACUATION`, `SUPPLY`).
* **Model B** trích xuất thực thể → `PEOPLE_COUNT`, `VULNERABLE_GROUP`, `LOCATION`, `RESOURCE`.
* **Đối chiếu với thông tin điền ở Tầng 1:**
  * Khớp `emergency_type` (không có `TYPE_MISMATCH`) và là lời nhờ giúp → bật tín hiệu `NOTE_CONSISTENT`.
  * Lệch loại (`TYPE_MISMATCH`) hoặc lệch số người (`PEOPLE_COUNT_MISMATCH`) → **không cộng điểm `NOTE_CONSISTENT`**, ghi nhận lý do cảnh báo để Admin dễ kiểm tra nếu rơi vào nhóm xét tay.
  * Có nhóm yếu thế (`VULNERABLE_GROUP`) hoặc từ khóa nguy hiểm (`EMERGENCY_KEYWORDS`) → giữ nguyên cơ chế cập nhật ưu tiên Zone như hiện tại.

### 3.3. Tầng 2 (tiếp): Bảng chấm điểm tin cậy (`trust_score`: 0 – 100, khởi điểm 50)

| Nhóm | Mã tín hiệu | Điều kiện | Điểm |
|---|---|---|---|
| **Thông tin điền & Thiết bị** | `GPS_LOCATION` | `location_source = GPS` | **+5** |
| | `HAS_PHOTO` | Có ít nhất 1 ảnh hiện trường | **+10** |
| | `KNOWN_ACCOUNT` | Gửi từ tài khoản đã xác thực / có SĐT | **+5** |
| | `GOOD_HISTORY` | Tài khoản/SĐT từng có SOS được xác minh thật | **+5** |
| | `BLE_MULTI_RELAY` | Gói BLE được `>= 2` thiết bị chuyển tiếp | **+5** |
| **Model A/B** | `NOTE_CONSISTENT` | Model A nhận diện lời nhờ giúp, `request_score >= 0.7`, khớp loại sự cố & không lệch số người | **+10** |
| **Đối chiếu xung quanh** | `CORROBORATED_1` | `>= 1` SOS độc lập khác trong 500m, 2 giờ | **+15** |
| | `CORROBORATED_2` | `>= 2` SOS độc lập trong 500m, 2 giờ (thay mức trên) | **+25** |
| | `CROWD_CONFIRMED` | Có `CrowdReport` `VERIFIED` trong 1km | **+15** |
| | `ACTIVE_DISASTER` | Có tin thiên tai (GDACS / báo đã duyệt) cùng tỉnh trong 24h | **+10** |
| **Điểm trừ / Cờ đỏ** | `PRIOR_INCORRECT` | Tài khoản/SĐT từng có SOS bị kết luận `INCORRECT` | **-15** |
| | `TEST_NOTE` | Ghi chú khớp `NOT_REAL_PATTERN` / non-request | **-40** (Cờ loại) |
| | `FAKE_PHONE` | SĐT rác/giả hoặc trong blacklist | **-40** (Cờ loại) |
| | `BURST` | Gửi `>= 3` SOS mở trong 1h cách `> 5km` | **-40** (Cờ loại) |
| | `IMPLAUSIBLE_LOCATION` | Tọa độ ngoài VN / giữa biển xa | **-40** (Cờ loại) |

### 3.4. Tầng 3: Phân 3 luồng xử lý & Thông báo người dùng

| Kết quả | Điều kiện | Hành động trên DB | Thông báo tới người dùng & Admin |
|---|---|---|---|
| **1. Tự động duyệt** | Điểm `> 75` **và** không có cờ đỏ/cờ loại | `verification_status = VERIFIED`, `verification_method = AUTO` | Push/hiển thị trên `SOSTrackingScreen`: *"Yêu cầu SOS đã được xác minh và đang điều phối."* |
| **2. Admin xét thủ công** | Điểm `50 – 75` (hoặc `< 50` nhưng **không** có cờ loại rõ ràng) | Giữ `UNVERIFIED` (hoặc `CHECKING` nếu có `PRIOR_INCORRECT` / mismatch) | Đẩy vào hàng chờ **"Cần Admin xem"** trên `FE-web`, hiển thị rõ điểm + danh sách lý do cộng/trừ. |
| **3. Tự động loại** | Có ít nhất 1 **cờ loại rõ ràng** (`TEST_NOTE`, `FAKE_PHONE`, `BURST`, `IMPLAUSIBLE_LOCATION`) | Chuyển `INCORRECT` (hoặc `CANCELLED` nếu là `TEST_NOTE`), `verification_method = AUTO`, gọi `recount(zone_id)` | Gửi Push + hiển thị trên `SOSTrackingScreen` lý do cụ thể (*"Tọa độ không hợp lệ / Nội dung thử nghiệm / SĐT không hợp lệ"*) + **nút "Gửi lại SOS mới"** nếu người dùng nhầm lẫn. |

> **Quy tắc chấm lại tự động:** Khi có SOS mới (có GPS) trong bán kính 500m hoặc có `CrowdReport` được `VERIFIED` trong 1km, hệ thống tự tính lại điểm cho các SOS đang `UNVERIFIED`/`CHECKING` xung quanh (1 tầng, tối đa 50 SOS) để có thể tự động nâng lên `VERIFIED` nếu đủ `> 75` điểm. Không bao giờ ghi đè SOS đã có `verification_method = ADMIN` hoặc `RESCUER`.

---

## 4. Thay đổi kỹ thuật dự kiến

### 4.1. Backend (`backend/`)
* **Model (`rescue_operations/models.py`):**
  * Thêm 3 trường vào `SOSSignal`: `trust_score` (`SmallIntegerField`), `trust_tier` (`CharField`: `AUTO_VERIFIED` / `NEED_REVIEW` / `AUTO_REJECTED`), `verification_method` (`''` / `AUTO` / `ADMIN` / `RESCUER`).
  * Chi tiết điểm, lý do cộng/trừ, cờ vi phạm lưu trong `ai_analysis['verification']`.
* **Validate & Flow (`rescue_operations/flow.py`):**
  * Siết validation bắt buộc `contact_phone` (regex SĐT VN), `emergency_type`, `people_count >= 1` khi tạo SOS.
  * Khi Admin bấm `verify` hoặc `reject`, ghi `verification_method = 'ADMIN'` để khóa tự động hóa.
* **Logic chấm điểm (`ai/sos_verification.py` & `ai/sos_pipeline.py`):**
  * Xây dựng hàm `evaluate_sos(sos_id, neighbors=True)` gắn sau bước `analyze_note_and_rescore`.
  * Hook `rescore_around` khi `CrowdReport` chuyển `VERIFIED`.
  * Bổ sung ánh xạ `BLE`, `FIRE`, `FOOD` đầy đủ trong `TYPE_KEYWORDS` của `sos_note_analysis.py`.
* **Thông báo (`communications/` & `SOSEvent`):**
  * Sinh `SOSEvent` (`AUTO_VERIFIED`, `AUTO_FLAGGED`, `AUTO_REJECTED`) kèm thông điệp tiếng Việt.
  * Gửi push notification (qua outbox/Expo sẵn có) cho người gửi có tài khoản khi SOS được `AUTO_VERIFIED` hoặc `AUTO_REJECTED`.

### 4.2. Mobile App (`FE-app/`)
* `SOSScreen.js`, `AnonymousSOSScreen.js`, `SOSConfirmScreen.js`:
  * Đặt bắt buộc nhập SĐT (validate định dạng ngay trên client), loại sự cố, số người.
* `SOSTrackingScreen.js`:
  * Hiển thị trạng thái xác minh (`Đã xác minh tự động` / `Đang chờ xác minh` / `Bị từ chối` kèm lý do rõ ràng và nút tạo lại SOS nếu bị từ chối).

### 4.3. Web Admin (`FE-web/`)
* Danh sách SOS & `SOSDetailModal.tsx`:
  * Hiển thị badge điểm tin cậy (`trust_score`) và nhãn nguồn xác minh (`Tự động` / `Admin` / `Cứu hộ`).
  * Bộ lọc **"Cần Admin xem"** ưu tiên các SOS ở khoảng `50 – 75` hoặc có cảnh báo lệch thông tin (`TYPE_MISMATCH`, `PEOPLE_COUNT_MISMATCH`).
  * Khối **"Chi tiết chấm điểm"** liệt kê từng lý do cộng/trừ để Admin quyết định nhanh trong vài giây.

---

## 5. Lộ trình triển khai 3 giai đoạn

### Giai đoạn 1 — Chuẩn hóa Form & Chấm điểm Shadow Mode
- [ ] Siết validate SĐT, loại sự cố, số người trên `FE-app` và `flow.py`.
- [ ] Migration thêm `trust_score`, `trust_tier`, `verification_method` vào `SOSSignal`.
- [ ] Viết `ai/sos_verification.py` (tính điểm, kiểm tra cờ bậy, đối chiếu Model A/B) và gắn vào `sos_pipeline.py`.
- [ ] **Chế độ Shadow:** Chỉ tính và hiển thị điểm/nhóm dự kiến lên `FE-web` cho Admin xem đối chiếu, **chưa tự động duyệt hay tự động loại**.
- [ ] Viết unit test cho từng rule cộng/trừ điểm và bộ lọc điền bậy.

### Giai đoạn 2 — Bật tự động duyệt & Thông báo
- [ ] Thêm cờ cấu hình `SOS_AUTO_VERIFY_ENABLED` (mặc định tắt, bật khi số liệu Shadow Mode ổn định).
- [ ] Bật tự động `VERIFIED` (`> 75`) và tự động loại khi có cờ bậy rõ ràng (`TEST_NOTE`, `FAKE_PHONE`, `BURST`, `IMPLAUSIBLE_LOCATION`).
- [ ] Tích hợp gửi push notification + hiển thị lý do trên `SOSTrackingScreen.js`.
- [ ] Bổ sung bộ lọc hàng chờ Admin trên `FE-web`.

### Giai đoạn 3 — Đo lường & Tinh chỉnh
- [ ] Thêm kết luận hiện trường của đội cứu hộ (`REAL` / `NOT_FOUND` / `FAKE`) khi đóng nhiệm vụ để làm dữ liệu chuẩn.
- [ ] Thống kê tỷ lệ duyệt tự động đúng/sai, từ đó tinh chỉnh lại ngưỡng `75` và trọng số từng tín hiệu.
