import { NextRequest } from "next/server";

import { createRateLimiter, pageContext, sanitizeMessages } from "@/lib/assistant/chat";
import { SYSTEM_PROMPT } from "@/lib/assistant/knowledge";

// Chạy ở Vercel (Node), KHÔNG đi qua rewrite /api/* sang Render, nên không bị cold start và khóa API không lộ ra trình duyệt.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// Groq đã ngừng llama-3.3-70b-versatile (16/08/2026). Mặc định dùng gpt-oss-120b, tự lùi về gpt-oss-20b nếu model chính bị từ chối.
// Đổi model bằng biến GROQ_MODEL (không cần sửa code). Danh sách model còn sống: https://console.groq.com/docs/models
const MODELS = [...new Set([process.env.GROQ_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b"].filter((m): m is string => !!m))];
const allow = createRateLimiter(15, 10 * 60 * 1000); // 15 tin / 10 phút / IP

function fail(status: number, code: string, message: string) {
  return Response.json({ error: code, message }, { status });
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return fail(503, "not_configured", "Trợ lý AI chưa được bật.");

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!allow(ip)) return fail(429, "rate_limited", "Bạn gửi hơi nhanh, vui lòng thử lại sau vài phút.");

  let body: { messages?: unknown; path?: unknown };
  try { body = await req.json(); } catch { return fail(400, "bad_request", "Dữ liệu không hợp lệ."); }
  const messages = sanitizeMessages(body.messages);
  if (!messages) return fail(400, "bad_request", "Dữ liệu không hợp lệ.");

  const ctx = pageContext(body.path);
  const system = ctx ? `${SYSTEM_PROMPT}\n\nNGỮ CẢNH: ${ctx}` : SYSTEM_PROMPT;

  let upstream: Response | null = null;
  for (const model of MODELS) {
    upstream = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.3,
        // gpt-oss là model suy luận: token "nghĩ" cũng tính vào max_tokens, nên để rộng và giảm mức suy luận cho nhanh.
        max_tokens: 1200,
        ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
        messages: [{ role: "system", content: system }, ...messages],
      }),
      signal: AbortSignal.timeout(25_000),
    }).catch((e) => { console.error("[chat] Groq unreachable:", e); return null; });
    if (!upstream) break;
    if (upstream.ok) break;
    // Ghi lý do vào Vercel Logs (không có khóa API) để dễ chẩn đoán.
    console.error(`[chat] Groq ${upstream.status} model=${model}:`, (await upstream.text().catch(() => "")).slice(0, 500));
    if (![400, 403, 404].includes(upstream.status)) break; // chỉ thử model kế tiếp khi lỗi do model
  }

  if (!upstream) return fail(502, "upstream", "Không kết nối được trợ lý AI.");
  if (upstream.status === 401) return fail(502, "auth", "Khóa API của trợ lý AI không hợp lệ.");
  if (upstream.status === 429) return fail(429, "quota", "Trợ lý AI đang quá tải, vui lòng thử lại sau ít phút.");
  if (!upstream.ok || !upstream.body) return fail(502, "upstream", "Trợ lý AI tạm thời gặp lỗi.");

  // Chuyển luồng SSE của Groq thành luồng văn bản thuần cho trình duyệt.
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const stream = upstream.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const delta = JSON.parse(data).choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta) controller.enqueue(encoder.encode(delta));
        } catch { /* bỏ qua dòng không phải JSON */ }
      }
    },
  }));

  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
