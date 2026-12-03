import { NextRequest } from "next/server";

import { createRateLimiter, pageContext, sanitizeMessages } from "@/lib/assistant/chat";
import { SYSTEM_PROMPT } from "@/lib/assistant/knowledge";

// Chạy ở Vercel (Node), KHÔNG đi qua rewrite /api/* sang Render, nên không bị cold start và khóa API không lộ ra trình duyệt.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = process.env.GROQ_MODEL ?? "llama-3.3-70b-versatile";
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
  const upstream = await fetch(GROQ_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      stream: true,
      temperature: 0.3,
      max_tokens: 450,
      messages: [{ role: "system", content: ctx ? `${SYSTEM_PROMPT}\n\nNGỮ CẢNH: ${ctx}` : SYSTEM_PROMPT }, ...messages],
    }),
    signal: AbortSignal.timeout(25_000),
  }).catch(() => null);

  if (!upstream) return fail(502, "upstream", "Không kết nối được trợ lý AI.");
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
