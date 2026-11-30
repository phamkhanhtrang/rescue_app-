# Kế hoạch nâng cấp: Xác minh SOS tự động & Bot hỏi bổ sung

**Ngày lập:** 18/11/2026
**Phạm vi:** `backend/` (rescue_operations, ai, reporting, communications), `FE-web/`, `FE-app/`
**Trạng thái:** Đề xuất — chưa triển khai

---

## 1. Bối cảnh

Hiện tại mọi SOS vào hệ thống đều ở trạng thái `UNVERIFIED`, admin phải tự mở từng SOS và đổi
`verification_status` qua `action='verify'` ([flow.py](../../backend/rescue_operations/flow.py)).

Những điều đã có sẵn và sẽ được tận dụng:

| Thành phần | Vị trí | Dùng cho |
|---|---|---|
| `verification_status` (UNVERIFIED / CHECKING / VERIFIED / INCORRECT) | `rescue_operations/models.py` | Giữ nguyên, thêm "ai/cái gì đã xác minh" |
| Model A/B đọc ghi chú, `NOT_REAL_PATTERN` | `ai/sos_note_analysis.py` | Một tín hiệu trong điểm tin cậy |
| Pipeline nền sau khi tạo SOS | `ai/sos_pipeline.py` | Chỗ gắn bước chấm điểm |
| Báo cáo hiện trường + vote cộng đồng | `CrowdReport`, `CrowdReportVote` | Tín hiệu đối chiếu |
| Tìm SOS trùng theo SĐT / nội dung / vị trí | `ai/nlp/event_matcher.py` | Phát hiện gửi hàng loạt, đối chiếu |
| `action='request_info'` (admin hỏi người gửi) | `rescue_operations/flow.py` | Bot dùng chung cơ chế |
| `resolve_sos` của đội cứu hộ | `reporting/flow.py` | Thêm kết luận tại hiện trường |
| Công cụ đánh giá AI | `ai/evaluation.py`, `management/commands/ai_*` | Đo độ chính xác của bộ chấm điểm |

**Lưu ý quan trọng:** `verification_status` hiện **không chặn điều phối** — gom cụm và phân công chỉ
loại `INCORRECT`. Kế hoạch này giữ nguyên tính chất đó.

## 2. Mục tiêu

1. Giảm số SOS admin phải xem thủ công: chỉ còn nhóm mơ hồ hoặc đáng ngờ.
2. SOS thiếu thông tin được tự động hỏi bổ sung, không cần admin gõ `request_info`.
3. Mọi quyết định tự động đều có lý do hiển thị được và admin có thể ghi đè.

## 3. Nguyên tắc bắt buộc

- **Không chặn, không tự loại SOS.** Hệ thống chỉ được nâng lên `VERIFIED` hoặc đưa vào `CHECKING`.
  Chỉ admin hoặc đội cứu hộ tại hiện trường mới đặt `INCORRECT`.
- **Thiếu thông tin ≠ tin giả.** SOS ẩn danh, không ghi chú, không ảnh được tính trung tính.
- **Model A không phán thật/giả.** Model A học "có phải lời nhờ giúp", nên ghi chú chỉ là một tín hiệu nhỏ.
- **Không ghi đè quyết định của con người.** Khi `verification_method` là `ADMIN` hoặc `RESCUER`,
  bộ chấm điểm chỉ cập nhật điểm để tham khảo, không đổi trạng thái.
- **Bật dần.** Giai đoạn đầu chạy "shadow mode" (chỉ tính và hiển thị), sau khi hiệu chỉnh ngưỡng mới bật tự động.

## 4. Luồng tổng thể

```mermaid
flowchart TD
    A[SOS mới / người gửi bổ sung / SOS lân cận mới / CrowdReport được xác nhận] --> B[Gom cụm + chấm điểm Zone]
    B --> C[Model A/B đọc ghi chú]
    C --> D[Chấm điểm tin cậy + kiểm tra độ đầy đủ]
    D --> E{Phân nhóm}
    E -->|A: tin cậy cao, đủ thông tin| F[Tự VERIFIED · method=AUTO]
    E -->|B: tin cậy cao, thiếu thông tin| G[Tự VERIFIED + Bot hỏi bổ sung]
    E -->|C: mơ hồ| H[Giữ UNVERIFIED + Bot hỏi bổ sung]
    E -->|D: có cờ đỏ| I[CHECKING · lên đầu hàng chờ admin]
    G --> J[Người gửi trả lời]
    H --> J
    J --> D
    H -->|Không trả lời sau 2 lần hỏi| K[Hàng chờ admin]
    F & G & H & I --> L[Điều phối bình thường, không bị chặn]
    L --> M[Đội cứu hộ kết luận tại hiện trường]
    M --> N[VERIFIED/INCORRECT · method=RESCUER → dữ liệu hiệu chỉnh trọng số]
```

### 4.1 Vòng đời trạng thái xác minh

Hai trường cùng quyết định: `verification_status` (đang ở trạng thái nào) và `verification_method`
(ai đã đặt trạng thái đó). Hệ thống tự động (`AUTO`) chỉ đi được theo các mũi tên nét liền;
mũi tên có nhãn ADMIN/RESCUER là quyết định của con người.

```mermaid
stateDiagram-v2
    [*] --> UNVERIFIED: SOS được tạo
    UNVERIFIED --> VERIFIED: AUTO · nhóm A/B
    UNVERIFIED --> CHECKING: AUTO · nhóm D (cờ đỏ)
    VERIFIED --> CHECKING: AUTO · xuất hiện cờ đỏ (chỉ khi method=AUTO)
    CHECKING --> VERIFIED: AUTO · cờ đỏ biến mất và điểm ≥ 75 (chỉ khi method=AUTO)
    UNVERIFIED --> VERIFIED: ADMIN / RESCUER
    CHECKING --> VERIFIED: ADMIN / RESCUER
    UNVERIFIED --> INCORRECT: ADMIN / RESCUER
    CHECKING --> INCORRECT: ADMIN / RESCUER
    VERIFIED --> INCORRECT: ADMIN / RESCUER
    INCORRECT --> UNVERIFIED: ADMIN mở lại
```

Quy tắc khóa:

| `verification_method` hiện tại | Bộ chấm điểm được làm gì |
|---|---|
| `''` (chưa ai quyết) hoặc `AUTO` | Cập nhật điểm, nhóm **và** trạng thái |
| `ADMIN` hoặc `RESCUER` | Chỉ cập nhật điểm và nhóm để tham khảo, **không đổi trạng thái** |

`AUTO` không bao giờ đi tới `INCORRECT`. Khi admin bấm xác minh, `method` chuyển `ADMIN` và từ đó
SOS bị khóa khỏi tự động hóa.

### 4.2 Luồng 1: SOS mới được chấm điểm

```mermaid
sequenceDiagram
    autonumber
    participant U as Người dân (App)
    participant API as flow.create
    participant BG as background (sos_pipeline)
    participant AI as Model A/B
    participant V as sos_verification
    participant DB as DB

    U->>API: POST SOS (vị trí, loại, số người, ghi chú, ảnh)
    API->>DB: Tạo SOSSignal (UNVERIFIED) + SOSEvent CREATED
    API-->>U: 201 ngay lập tức (không chờ AI)
    API->>BG: schedule_new_sos(id)
    BG->>DB: Gom cụm → Zone, chấm điểm Zone
    BG->>AI: Đọc ghi chú → ai_analysis (flags, needs, vulnerable_groups)
    BG->>V: evaluate_sos(id)
    V->>DB: Truy vấn SOS lân cận, CrowdReport, tin thiên tai, lịch sử tài khoản
    V->>V: Tính điểm, cờ đỏ, phần thiếu → nhóm A/B/C/D
    V->>DB: Khóa dòng (select_for_update), đọc lại verification_method
    alt method là ADMIN/RESCUER
        V->>DB: Chỉ lưu trust_score, trust_tier, ai_analysis.verification
    else method rỗng hoặc AUTO
        V->>DB: Lưu điểm + đổi trạng thái theo nhóm + SOSEvent AUTO_VERIFIED/AUTO_FLAGGED
    end
    opt Nhóm B hoặc C và có kênh trả lời
        V->>BG: start_clarification(id) (Luồng 3)
    end
    V->>BG: rescore_neighbors(id) (Luồng 2)
```

Điểm quan trọng:
- Người dân nhận phản hồi ở bước 3, trước khi AI chạy. Chấm điểm không bao giờ làm chậm việc gửi SOS.
- Bước khóa dòng và đọc lại `verification_method` để tránh trường hợp admin vừa xác minh tay trong lúc
  bộ chấm điểm đang tính, rồi kết quả tự động ghi đè lên.
- `evaluate_sos` là hàm **thuần tính toán + ghi kết quả**, chạy lại bao nhiêu lần cũng cho cùng kết quả
  với cùng dữ liệu (idempotent), nên có thể gọi từ nhiều luồng mà không sợ sinh sự kiện trùng:
  chỉ sinh `SOSEvent` khi trạng thái hoặc nhóm **thực sự thay đổi**.

### 4.3 Luồng 2: Chấm lại khi có dữ liệu mới xung quanh

Một SOS lúc đầu đứng một mình (nhóm C) có thể được nâng lên A/B khi có người khác cùng báo.

```mermaid
flowchart LR
    T1[SOS mới X được tạo] --> Q1[Tìm SOS mở trong 500m, 2 giờ]
    T2[CrowdReport chuyển VERIFIED] --> Q2[Tìm SOS mở trong 1km]
    T3[Người gửi update / trả lời bot] --> Q3[Chỉ SOS đó]
    Q1 --> E[evaluate_sos từng SOS<br/>neighbors=False]
    Q2 --> E
    Q3 --> E
    E --> R{Nhóm/trạng thái đổi?}
    R -->|Có| S[Lưu + SOSEvent]
    R -->|Không| N[Chỉ lưu điểm mới]
```

- Chấm lại hàng xóm **chỉ đi một tầng** (`neighbors=False`): SOS hàng xóm được chấm lại không kích hoạt
  chấm lại hàng xóm của nó, tránh lan truyền dây chuyền.
- Giới hạn tối đa 50 SOS mỗi lần chấm lại hàng xóm để không quá tải khi lũ lớn có hàng trăm SOS cùng khu.
- Hook vào `CrowdReport`: tại chỗ code chuyển `status` sang `VERIFIED` trong `rescue_operations/views.py`,
  gọi `background.submit(rescore_around, lat, lng, 1000)`.

### 4.4 Luồng 3: Bot hỏi bổ sung

```mermaid
sequenceDiagram
    autonumber
    participant V as sos_verification
    participant DB as DB
    participant P as Push worker
    participant App as SOSTrackingScreen
    participant U as Người dân
    participant API as flow.detail

    V->>V: Chọn câu hỏi từ danh sách "missing" (tối đa 3)
    V->>DB: ai_analysis.clarification = {round:1, questions, asked_at}
    V->>DB: SOSEvent BOT_QUESTION
    alt Người gửi có tài khoản + thiết bị push
        V->>DB: Tạo thông báo SOS trong outbox
        P->>U: Push "Đội điều phối cần thêm thông tin"
        U->>App: Chạm thông báo → mở đúng SOS
    else Khách (guest)
        App->>API: Làm mới định kỳ (GET kèm X-SOS-Key)
        API-->>App: pending_questions trong dữ liệu SOS
    end
    App->>U: Hiện thẻ câu hỏi có nút bấm
    U->>App: Bấm "2–4 người", "Có trẻ nhỏ", "Đầu gối"
    App->>API: POST action=answer_clarification {answers}
    API->>API: Kiểm tra quyền (owns), kiểm tra câu trả lời thuộc câu đã hỏi
    API->>DB: Ghi people_count, vulnerable_groups, water_level; clarification.answered_at
    API->>DB: SOSEvent BOT_ANSWER
    API-->>App: SOS đã cập nhật (thẻ câu hỏi biến mất)
    API->>V: schedule evaluate_sos (cộng BOT_ANSWERED, bỏ phần đã đủ)
```

Trường hợp đặc biệt:
- **"Tôi bấm nhầm":** app hỏi xác nhận lần nữa, sau đó gửi `answer_clarification` với
  `{mistake: true}`. Server xử lý giống action `cancel` sẵn có (chuyển `CANCELLED`, ghi sự kiện, `recount` Zone).
- **Trả lời sau khi đã có đội nhận:** vẫn nhận và ghi dữ liệu (thông tin có ích cho đội), chỉ không hỏi thêm.
- **Trả lời từng phần:** câu nào bấm thì ghi câu đó; câu chưa trả lời không bị hỏi lại ở lượt nhắc.
- **Kiểm tra đầu vào:** chỉ chấp nhận giá trị trong danh sách lựa chọn đã định; SĐT qua cùng hàm
  chuẩn hóa `normalize_phone` của `event_matcher`.

### 4.5 Luồng 4: Nhắc lại và hết thời gian chờ

Worker mới `python manage.py process_sos_clarification --watch` (giống `process_alert_push`), chạy mỗi 60 giây:

```mermaid
flowchart TD
    W[Mỗi 60 giây] --> F[Lọc SOS: status=PENDING, chưa có đội,<br/>clarification.asked_at có, answered_at rỗng]
    F --> C1{asked_at quá 10 phút<br/>và chưa nhắc?}
    C1 -->|Có| R1[Gửi nhắc: 'Bạn còn cần cứu hộ không?'<br/>reminder_sent_at = now · SOSEvent BOT_REMINDER]
    C1 -->|Không| C2{reminder_sent_at quá 10 phút?}
    C2 -->|Có| R2[SOSEvent BOT_NO_RESPONSE<br/>clarification.no_response = true<br/>→ vào hàng chờ admin]
    C2 -->|Không| X[Bỏ qua]
```

- Không trả lời **không làm giảm điểm, không hạ ưu tiên Zone** (có thể máy đã hết pin hoặc mất sóng).
- Nếu trong lúc chờ SOS đã được đội nhận hoặc kết thúc thì bỏ qua, không gửi nhắc.
- Nút "Đã an toàn" ở lời nhắc tương đương action `cancel` có lý do "Người gửi báo đã an toàn".

### 4.6 Luồng 5: Hàng chờ admin

SOS nằm trong bộ lọc **"Cần admin xem"** khi `verification_method` còn rỗng hoặc `AUTO` và thỏa một trong:

| Điều kiện | Lý do |
|---|---|
| Nhóm D | Có cờ đỏ |
| Nhóm C và `clarification.no_response = true` | Đã hỏi 2 lần, không phản hồi |
| Nhóm C và không có kênh hỏi (`BLE_OFFLINE`, khách đã đóng app quá 10 phút) | Bot không giúp được |

Thứ tự hiển thị: nhóm D trước, sau đó theo `ai_priority_score` của Zone giảm dần, rồi theo `sent_at` cũ nhất.

Khi admin mở một SOS, `SOSDetailModal` hiển thị: điểm, nhóm, danh sách lý do cộng/trừ, phần còn thiếu,
lịch sử hỏi–đáp của bot. Admin có các thao tác sẵn có (`verify`, `request_info`); mọi `verify` đều đặt
`method=ADMIN` và SOS rời khỏi hàng chờ.

### 4.7 Luồng 6: Đội cứu hộ kết luận tại hiện trường

```mermaid
sequenceDiagram
    participant R as Đội cứu hộ (ActiveMissionScreen)
    participant API as reporting/flow (resolve_sos)
    participant DB as DB
    R->>API: resolve_sos {sos_id, note, field_verdict}
    alt REAL
        API->>DB: SOS RESOLVED · VERIFIED · method=RESCUER
    else NOT_FOUND
        API->>DB: SOS RESOLVED · CHECKING · method=RESCUER → admin xem lại
    else FAKE
        API->>DB: SOS CANCELLED · INCORRECT · method=RESCUER (hoặc CHECKING, xem câu hỏi 14.2)
    end
    API->>DB: SOSEvent FIELD_VERDICT + recount Zone
```

Kết luận này là "nhãn đúng" dùng để đo bộ chấm điểm ở giai đoạn 4 (mục 12).

### 4.8 Ví dụ cụ thể

Khởi điểm 50 điểm, ngưỡng tự xác minh 75.

| # | Tình huống | Cách tính | Kết quả |
|---|---|---|---|
| 1 | Tài khoản có SĐT, GPS, có ảnh, 2 SOS khác trong 400m cách 30 phút, loại RESCUE | 50 +25 +5 +10 +5 = **95**, không thiếu thông tin | **A** → tự VERIFIED |
| 2 | Khách, GPS, không ghi chú, không ảnh, có tin lũ cùng tỉnh, loại RESCUE, không SĐT | 50 +5 +10 = **65**, thiếu `MISSING_CONTACT` | **C** → bot hỏi số người, nhóm yếu thế, SĐT |
| 2b | Ví dụ 2 sau khi trả lời bot và nhập SĐT | 65 +10 (`BOT_ANSWERED`) = **75**, hết thiếu | **A** → tự VERIFIED |
| 3 | Tài khoản, GPS, ghi chú "test app thử" | 50 +5 +5 −30 = **30**, cờ `TEST_NOTE` | **D** → CHECKING, admin xem |
| 4 | Gói BLE do 2 máy chuyển tiếp, đứng một mình | 50 +5 = **55** | **C**, không có kênh hỏi → thẳng vào hàng chờ admin |
| 5 | Như ví dụ 1 nhưng admin đã bấm VERIFIED trước đó, sau đó người gửi viết "bấm nhầm" | Điểm giảm, cờ `TEST_NOTE` | Nhóm hiển thị **D** nhưng trạng thái **giữ VERIFIED** (method=ADMIN); admin thấy cờ mới trên giao diện |

Trong mọi ví dụ, SOS đều đã được gom cụm vào Zone và có thể được phân công ngay từ đầu. Nhóm chỉ quyết
định admin có cần nhìn tới hay không.

### 4.9 Khung hàm chính

```python
# ai/sos_verification.py
def evaluate_sos(sos_id, neighbors=True) -> dict:
    sos = load_with_related(sos_id)               # images, citizen, ai_analysis
    reasons, flags = collect_signals(sos)         # mục 5.1, 5.2
    missing = collect_missing(sos)                # mục 5.3
    score = clamp(50 + sum(r.points for r in reasons + flags), 0, 100)
    tier = pick_tier(score, flags, missing)       # mục 5.4
    with transaction.atomic():
        sos = SOSSignal.objects.select_for_update().get(pk=sos_id)
        changed = apply_result(sos, score, tier, reasons, flags, missing)  # tôn trọng method ADMIN/RESCUER
    if changed and tier in ('B', 'C') and has_reply_channel(sos):
        start_clarification(sos_id, missing)
    if neighbors:
        for other_id in open_sos_near(sos, radius_m=500, hours=2, limit=50):
            evaluate_sos(other_id, neighbors=False)
    return {'score': score, 'tier': tier}
```

## 5. Điểm tin cậy (trust score)

Thang 0–100, khởi điểm **50**. Trọng số dưới đây là giá trị ban đầu, sẽ hiệu chỉnh ở giai đoạn 1.
Mỗi tín hiệu sinh một `reason` có mã, điểm và câu mô tả tiếng Việt.

### 5.1 Tín hiệu cộng điểm

| Mã | Điều kiện | Điểm |
|---|---|---|
| `CORROBORATED_1` | ≥1 SOS độc lập khác (khác citizen/SĐT/request_key) trong 500m, 2 giờ | +15 |
| `CORROBORATED_2` | ≥2 SOS độc lập như trên (thay cho mục trên) | +25 |
| `CROWD_CONFIRMED` | Có `CrowdReport` trạng thái `VERIFIED`, chưa hết hạn, trong 1km | +15 |
| `ACTIVE_DISASTER` | Có tin thiên tai (GDACS / bài báo đã duyệt) cùng tỉnh trong 24h | +10 |
| `GPS_LOCATION` | `location_source = GPS` | +5 |
| `HAS_PHOTO` | Có ít nhất 1 ảnh hiện trường | +10 |
| `KNOWN_ACCOUNT` | Gửi bằng tài khoản có SĐT | +5 |
| `GOOD_HISTORY` | Tài khoản/SĐT từng có SOS được xác minh thật | +5 |
| `NOTE_CONSISTENT` | Model A/B: ghi chú là lời nhờ giúp và khớp loại khẩn cấp | +5 |
| `BLE_MULTI_RELAY` | Gói BLE được ≥2 thiết bị khác nhau chuyển tiếp | +5 |
| `BOT_ANSWERED` | Người gửi trả lời bot | +10 |

### 5.2 Cờ đỏ (trừ điểm và đưa vào nhóm D)

| Mã | Điều kiện | Điểm |
|---|---|---|
| `TEST_NOTE` | Ghi chú khớp `NOT_REAL_PATTERN` ("test", "bấm nhầm"…) | −30 |
| `BURST` | Cùng citizen/SĐT có ≥3 SOS mở trong 1 giờ, cách nhau >5km | −30 |
| `PRIOR_INCORRECT` | Tài khoản/SĐT từng có SOS bị kết luận `INCORRECT` | −15 |
| `IMPLAUSIBLE_LOCATION` | Tọa độ ngoài lãnh thổ Việt Nam hoặc giữa biển xa bờ | −40 |
| `SENDER_SAID_MISTAKE` | Người gửi bấm "Tôi bấm nhầm" trong bot | −40 (và chuyển `CANCELLED` như action `cancel`) |

### 5.3 Độ đầy đủ thông tin

| Mã thiếu | Điều kiện |
|---|---|
| `MISSING_CONTACT` | Không có `contact_phone` và không có tài khoản có SĐT |
| `MISSING_SITUATION` | `emergency_type = OTHER` và ghi chú trống và không có ảnh |
| `MISSING_VULNERABLE` | Chưa rõ có người bị thương / người già / trẻ nhỏ |
| `MISSING_SEVERITY` | Chưa rõ mức nước / mức độ nguy hiểm |

SOS được coi là **đủ thông tin** khi không thiếu `MISSING_CONTACT` và `MISSING_SITUATION`.

### 5.4 Phân nhóm

| Nhóm | Điều kiện | Hành động |
|---|---|---|
| **D** | Có ít nhất 1 cờ đỏ | `CHECKING`, đầu hàng chờ admin |
| **A** | Điểm ≥ 75 và đủ thông tin | `VERIFIED`, `method=AUTO` |
| **B** | Điểm ≥ 75 và thiếu thông tin | `VERIFIED`, `method=AUTO` + bot hỏi bổ sung |
| **C** | Còn lại | Giữ `UNVERIFIED` + bot hỏi bổ sung |

Quy tắc khi chấm lại:
- Có thể nâng C → A/B. Nếu SOS đang `VERIFIED` do `AUTO` mà xuất hiện cờ đỏ thì chuyển `CHECKING`.
- Không bao giờ đổi trạng thái do `ADMIN` hoặc `RESCUER` đặt.
- Mỗi lần đổi trạng thái tự động sinh `SOSEvent` (`AUTO_VERIFIED` / `AUTO_FLAGGED`) kèm lý do.

### 5.5 Thời điểm chấm lại

- Sau khi tạo SOS (trong `process_new_sos`).
- Sau khi người gửi `update` hoặc trả lời bot (trong `analyze_note_and_rescore`).
- Khi có SOS mới: chấm lại các SOS mở trong bán kính 500m (để cộng `CORROBORATED_*`).
- Khi một `CrowdReport` chuyển `VERIFIED`: chấm lại các SOS mở trong 1km.

## 6. Bot hỏi bổ sung

### 6.1 Hình thức

Câu hỏi **có nút bấm sẵn** (quick reply), không phải chat tự do bằng LLM:
người gặp nạn có thể sắp hết pin, mất sóng, đang hoảng; câu trả lời có cấu trúc thì ghi thẳng vào dữ liệu.
Chỉ hỏi đúng phần còn thiếu, tối đa 3 câu mỗi lượt.

| Mã thiếu | Câu hỏi | Lựa chọn | Ghi vào |
|---|---|---|---|
| (luôn hỏi ở nhóm C) | Có bao nhiêu người cần hỗ trợ? | 1 · 2–4 · 5–10 · >10 | `people_count` |
| `MISSING_VULNERABLE` | Có người bị thương / người già / trẻ nhỏ? | Bị thương · Người già · Trẻ nhỏ · Không | `ai_analysis.vulnerable_groups` |
| `MISSING_SEVERITY` | Mức nước hiện tại? | Mắt cá · Đầu gối · Ngang ngực · Lên mái | `ai_analysis.water_level` |
| `MISSING_SITUATION` | Gửi ảnh hiện trường | Nút mở camera | `SOSImage` |
| `MISSING_CONTACT` | Số điện thoại để đội gọi lại | Ô nhập SĐT | `contact_phone` |
| (mọi lượt) | — | Tôi bấm nhầm | → cờ `SENDER_SAID_MISTAKE` |

### 6.2 Thời điểm hỏi

1. Ngay sau khi phân nhóm B hoặc C.
2. Nếu chưa trả lời sau **10 phút** và SOS chưa có đội nhận: hỏi lại "Bạn còn cần cứu hộ không?" (Còn cần · Đã an toàn).
3. Vẫn không trả lời: **không hạ ưu tiên** (có thể máy đã hết pin), ghi sự kiện `BOT_NO_RESPONSE` và
   đưa SOS nhóm C vào hàng chờ admin.

Không hỏi với: SOS nguồn `BLE_OFFLINE` (không có kênh trả lời), `AI_CRAWL` (admin đã duyệt),
SOS đã có đội nhận hoặc đã kết thúc.

### 6.3 Kênh gửi

| Người gửi | Kênh |
|---|---|
| Có tài khoản và thiết bị đã đăng ký push | Push notification → mở `SOSTrackingScreen` |
| Khách (guest, có `X-SOS-Key`) | Hiển thị trên `SOSTrackingScreen` khi app đang mở (màn hình đã tự làm mới định kỳ bằng `setInterval`) |

`PushDelivery` hiện chỉ gắn với `Alert`. Cần mở rộng để gửi được thông báo gắn với SOS
(thêm `sos` nullable + `kind`, hoặc tạo bảng outbox riêng `SOSNotification`, dùng chung `expo_request`).

### 6.4 Lưu trạng thái hội thoại

Lưu trong `ai_analysis['clarification']`, không cần bảng mới:

```json
{
  "round": 1,
  "asked_at": "2026-11-18T08:00:00Z",
  "questions": ["PEOPLE_COUNT", "VULNERABLE", "SEVERITY"],
  "answered_at": null,
  "reminder_sent_at": null
}
```

Câu hỏi và câu trả lời đồng thời ghi thành `SOSEvent` (`BOT_QUESTION`, `BOT_ANSWER`) để admin xem trong lịch sử.

## 7. Đội cứu hộ kết luận tại hiện trường

Mở rộng `resolve_sos` trong `reporting/flow.py` thêm trường bắt buộc `field_verdict`:

| Giá trị | Ý nghĩa | Kết quả |
|---|---|---|
| `REAL` | Có người cần hỗ trợ | `VERIFIED`, `method=RESCUER` |
| `NOT_FOUND` | Không tìm thấy ai (có thể đã tự sơ tán) | `CHECKING`, admin xem lại |
| `FAKE` | Xác định báo sai (người dân xác nhận, không có sự cố) | `INCORRECT`, `method=RESCUER` |

Đây là nguồn nhãn chính để đo và hiệu chỉnh bộ chấm điểm.

## 8. Thay đổi dữ liệu

`SOSSignal` (1 migration):

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `trust_score` | `SmallIntegerField(null=True)` | 0–100 |
| `trust_tier` | `CharField(1, null=True)` | A / B / C / D |
| `verification_method` | `CharField(10, blank=True)` | `''` / `AUTO` / `ADMIN` / `RESCUER` |
| index | `(trust_tier, status)` | Cho hàng chờ admin |

Chi tiết lưu ở `ai_analysis['verification']`:

```json
{
  "version": 1,
  "score": 82,
  "tier": "B",
  "reasons": [{"code": "CORROBORATED_2", "points": 25, "text": "Có 3 SOS khác trong 500m trong 2 giờ"}],
  "flags": [],
  "missing": ["MISSING_VULNERABLE"],
  "computed_at": "2026-11-18T08:00:05Z"
}
```

Gói BLE: lưu danh sách thiết bị chuyển tiếp (`carrier_devices`) thay vì ghi đè một `carrier_device`.

## 9. Thay đổi API

| Endpoint | Thay đổi |
|---|---|
| `POST /sos/<id>/` action `verify` | Ghi thêm `verification_method=ADMIN` |
| `POST /sos/<id>/` action mới `answer_clarification` | Chỉ người gửi; nhận `{answers: {...}}`, kiểm tra theo câu đã hỏi, ghi dữ liệu, chấm lại |
| Serializer SOS | Trả thêm `trust_score`, `trust_tier`, `verification_method`, `ai_analysis.verification`, câu hỏi đang chờ |
| Danh sách SOS cho admin | Lọc `trust_tier`, mặc định sắp xếp D → C → B → A rồi theo ưu tiên Zone |
| `resolve_sos` (mission) | Bắt buộc `field_verdict` |

## 10. Thay đổi giao diện

**Web admin**
- `SOSAll`: cột/nhãn nhóm A–D và điểm; bộ lọc "Cần admin xem" (C chưa trả lời + D); nhãn "Tự xác minh" khi `method=AUTO`.
- `SOSDetailModal`: khối "Vì sao" liệt kê `reasons`, `flags`, `missing`; lịch sử hỏi–đáp của bot; nút ghi đè.

**App người dân**
- `SOSTrackingScreen`: thẻ câu hỏi với nút bấm, nút "Tôi bấm nhầm".
- Xử lý push mở thẳng màn hình theo dõi SOS tương ứng.

**App cứu hộ**
- `ActiveMissionScreen`: khi đóng SOS, chọn kết luận REAL / NOT_FOUND / FAKE.

## 11. Giai đoạn triển khai

### Giai đoạn 1 — Chấm điểm ở chế độ shadow
- [ ] Migration các trường mới.
- [ ] `ai/sos_verification.py`: tính tín hiệu, cờ đỏ, độ đầy đủ, nhóm; hàm `evaluate_sos(sos_id)`.
- [ ] Gắn vào `sos_pipeline` + chấm lại SOS lân cận và khi `CrowdReport` được xác nhận.
- [ ] `verify` ghi `verification_method=ADMIN`.
- [ ] Trả điểm/nhóm/lý do qua serializer; hiển thị trên web admin (chỉ đọc).
- [ ] Unit test cho từng tín hiệu, cờ đỏ, ngưỡng nhóm.

Ở giai đoạn này **chưa tự đổi trạng thái**, chỉ thu số liệu so với quyết định của admin.

### Giai đoạn 2 — Bật tự động
- [ ] Cờ cấu hình `SOS_AUTO_VERIFY_ENABLED` (mặc định tắt).
- [ ] Áp dụng hành động theo nhóm, sinh `AUTO_VERIFIED` / `AUTO_FLAGGED`, tôn trọng quyết định ADMIN/RESCUER.
- [ ] Hàng chờ admin + bộ lọc trên web.
- [ ] Test: không ghi đè quyết định con người; không bao giờ tự đặt `INCORRECT`; SOS mọi nhóm vẫn được gom cụm/phân công.

### Giai đoạn 3 — Bot hỏi bổ sung
- [ ] Sinh câu hỏi theo `missing`; lưu `clarification`; sự kiện `BOT_QUESTION` / `BOT_ANSWER`.
- [ ] Action `answer_clarification` + validate.
- [ ] Mở rộng push cho thông báo gắn SOS.
- [ ] Tác vụ nhắc lại sau 10 phút (management command chạy `--watch`, giống `process_alert_push`).
- [ ] Thẻ câu hỏi trên `SOSTrackingScreen`.
- [ ] Test: guest trả lời bằng `X-SOS-Key`; không hỏi SOS BLE/AI_CRAWL/đã có đội; "bấm nhầm" hủy đúng cách.

### Giai đoạn 4 — Kết luận hiện trường & đo lường
- [ ] `field_verdict` trong `resolve_sos` + UI app cứu hộ.
- [ ] Lệnh `ai_trust_report`: so điểm/nhóm với kết luận RESCUER và ADMIN.
- [ ] Hiệu chỉnh trọng số và ngưỡng, tăng `version`.

## 12. Đo lường

| Chỉ số | Cách tính | Mục tiêu ban đầu |
|---|---|---|
| Tỷ lệ tự xác minh | SOS nhóm A+B / tổng SOS | ≥ 50% |
| Tỷ lệ tự xác minh sai | SOS `AUTO` sau đó bị kết luận `INCORRECT` | < 2% |
| SOS admin phải xem | Số SOS trong hàng chờ / tổng | Giảm ≥ 50% so với hiện tại |
| Thời gian đến khi xác minh | `sent_at` → sự kiện xác minh đầu tiên | Giảm |
| Tỷ lệ trả lời bot | SOS có `BOT_ANSWER` / SOS được hỏi | Theo dõi |
| SOS thật bị đưa vào D | Nhóm D nhưng kết luận REAL | Theo dõi, càng thấp càng tốt |

## 13. Rủi ro & cách giảm

| Rủi ro | Cách giảm |
|---|---|
| Tự xác minh nhầm tin giả | Shadow mode trước; ngưỡng cao (75); admin ghi đè; đo tỷ lệ sai |
| Nhiều người phối hợp gửi giả cùng chỗ để được cộng `CORROBORATED` | Chỉ tính SOS độc lập (khác tài khoản/SĐT); kết hợp `BURST`; giới hạn throttle IP sẵn có |
| SOS thật bị gắn cờ đỏ và chậm xử lý | Nhóm D vẫn được điều phối bình thường, chỉ thêm bước xem của admin |
| Bot làm phiền người đang gặp nạn | Tối đa 2 lượt hỏi; câu hỏi bấm nút; không hỏi khi đã có đội nhận |
| Người gửi im lặng vì hết pin | Không hạ ưu tiên khi không trả lời |

## 14. Câu hỏi cần chốt

1. Ngưỡng tự xác minh 75 có phù hợp, hay chờ số liệu shadow mode rồi mới chốt?
2. Đội cứu hộ có được đặt `INCORRECT` trực tiếp (`FAKE`), hay chỉ được chuyển `CHECKING` để admin quyết?
3. Tín hiệu `ACTIVE_DISASTER`: dữ liệu GDACS/bài báo hiện có đủ thông tin tỉnh/tọa độ để đối chiếu không?
4. Có cần gửi SMS cho người gửi không có app/push (tốn phí), hay chỉ dùng push + màn hình theo dõi?
