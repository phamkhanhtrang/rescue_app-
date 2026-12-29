const pad = (n) => String(n).padStart(2, '0');

/** Giờ của tin nhắn; tin không phải hôm nay phải kèm ngày để không bị đọc nhầm là vừa gửi. */
export function formatChatTime(message, now = Date.now()) {
  if (!message?.ts) return message?.sentAt ? `Tin cũ, ${message.sentAt}` : 'Tin cũ';
  const at = new Date(message.ts);
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (at.toDateString() === today.toDateString()) return time;
  if (at.toDateString() === yesterday.toDateString()) return `Hôm qua ${time}`;
  return `${pad(at.getDate())}/${pad(at.getMonth() + 1)} ${time}`;
}
