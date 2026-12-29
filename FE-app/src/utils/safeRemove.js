/** Dừng theo dõi vị trí. Bản web của expo-location ném lỗi ở lần dừng cuối cùng dù đã dừng xong. */
export function safeRemove(subscription) {
  try {
    subscription?.remove();
  } catch (e) {}
}
