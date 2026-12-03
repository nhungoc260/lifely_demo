/** Tiện ích dùng chung cho trợ lý AI: làm sạch đầu vào và giới hạn tốc độ (không phụ thuộc framework để dễ kiểm thử). */

export type ChatRole = "user" | "assistant";
export interface ChatMessage { role: ChatRole; content: string }

export const MAX_MESSAGES = 10;      // chỉ giữ 10 tin gần nhất để tiết kiệm token
export const MAX_CHARS = 600;        // mỗi tin tối đa 600 ký tự
export const MAX_CONTEXT = 80;

/** Trả về null nếu dữ liệu không hợp lệ (client gửi sai định dạng). */
export function sanitizeMessages(input: unknown): ChatMessage[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const out: ChatMessage[] = [];
  for (const m of input.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== "object") return null;
    const { role, content } = m as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.replace(/\u0000/g, "").trim().slice(0, MAX_CHARS);
    if (text) out.push({ role, content: text });
  }
  // Groq yêu cầu tin cuối cùng là của người dùng.
  if (out.length === 0 || out[out.length - 1].role !== "user") return null;
  return out;
}

/** Ghi chú ngữ cảnh (trang đang xem) cho mô hình, chỉ cho phép ký tự an toàn để tránh chèn chỉ dẫn. */
export function pageContext(path: unknown): string {
  if (typeof path !== "string") return "";
  const clean = path.slice(0, MAX_CONTEXT).replace(/[^a-zA-Z0-9/_\-[\]]/g, "");
  if (!clean.startsWith("/")) return "";
  const role = clean.startsWith("/donor") ? "người hiến máu"
    : clean.startsWith("/requester") ? "người cần máu"
    : clean.startsWith("/organization") ? "tổ chức y tế"
    : clean.startsWith("/admin") ? "quản trị viên"
    : "khách hoặc trang công khai";
  return `Người dùng đang ở trang "${clean}" (${role}). Ưu tiên hướng dẫn phù hợp với vai trò này.`;
}

/** Giới hạn tốc độ theo IP trong bộ nhớ: đủ để chặn lạm dụng trên bản demo (mỗi instance serverless có bộ đếm riêng). */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return function allow(key: string, now = Date.now()): boolean {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) { hits.set(key, recent); return false; }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
    return true;
  };
}
