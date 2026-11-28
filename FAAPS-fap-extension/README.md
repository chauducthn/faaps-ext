# FAAPS · FAP Transcript Exporter (Chrome Extension)

Tiện ích Chrome giúp sinh viên FPTU xuất bảng điểm **Grade report for transcript** từ FAP sang file Excel (`.xlsx`) đúng chuẩn 5 cột của **FAAPS** (`CourseCode`, `SemesterCode`, `FinalScore`, `Status`, `AttemptNumber`) chỉ với 1 lần bấm.

## Cách cài đặt (Chrome / Edge / Brave)
1. Mở `chrome://extensions/`
2. Bật **Developer mode** (góc trên bên phải).
3. Bấm **Load unpacked** và chọn thư mục `FAAPS-fap-extension`.
4. *(Tùy chọn để test trên file `.html` tải về máy)*: Bấm **Details** trên extension và bật **Allow access to file URLs**.

## Cách sử dụng
1. Mở trang **Grade report for transcript** trên `fap.fpt.edu.vn` (hoặc mở trực tiếp file HTML transcript đã lưu).
2. Bấm nút nổi **Export FAAPS (.xlsx)** ở góc dưới bên phải trang, hoặc mở biểu tượng extension trên thanh công cụ để lọc (In-Progress, Exempted, bảng môn dự bị) rồi bấm **Export FAAPS Excel (.xlsx)**.
3. Vào **FAAPS -> Transcript -> Import Transcript -> Excel (.xlsx)**, chọn file vừa tải và xác nhận import.
