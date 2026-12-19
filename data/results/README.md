# Kết quả thực nghiệm CAMS-V

- E1: so sánh ba mode trên Hardhat
- E2: các cấu hình threshold của Mode C
- E3: kiểm tra các tình huống
- E4: Sepolia
- E5: ba baseline

Mở INDEX.csv trước, chọn E và batch, sau đó mở batch.json và runs. Mỗi batch giữ ID, trạng thái, số phiếu, phiên và nguồn riêng. INCOMPLETE_OR_RUNNING nghĩa là bản chụp chưa hoàn tất hoặc đang chạy. FAILED/PARTIAL nghĩa là có job lỗi hoặc chưa hoàn tất. Không tự động ghép các batch hoặc tính trung bình qua các phiên bản. E3 là kết quả kiểm tra tình huống, không phải mẫu hiệu năng. Batch có dirty=true có thay đổi chưa commit tại lúc đo.

Cột hardfork là giá trị được ghi nhận cho batch. UNKNOWN nghĩa là chưa xác định, không tự suy ra hardfork. File circuit_setup_reused_metrics.csv tham chiếu số đo build trước, không phải một lần build mới trong từng run. E4 có runs.csv và summary.csv, trong đó summary là trung bình của các run hoàn tất có đủ số liệu.

Git tag là nhãn cho một commit cụ thể. git_tags_current trong INDEX.csv là các tag có trên máy lúc tạo index. gitTagsAtCollection trong batch.json là tag có lúc gom batch. Để cập nhật INDEX sau khi tạo tag, chạy node utils/collectResults.js index. Không gắn tag cho dữ liệu cũ nếu chưa đối chiếu commit thực sự dùng đo. Một số baseline cũ chỉ ghi commit/dirty riêng trong từng run hoặc không có commit.

Đây là bản sao để review. Không gồm credential, private key, log thô, proving artifact hoặc runtime workspace. Các trường nhạy cảm và URL có thể được che. Hash manifest gốc trong batch.json là của file gốc; JSON/CSV chia sẻ có thể khác do che thông tin. Dữ liệu gốc không bị sửa. source.json chỉ là danh sách hash, không phải toàn bộ source snapshot.
