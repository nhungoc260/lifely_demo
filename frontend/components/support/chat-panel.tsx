"use client";

import { Bot, Loader2, PhoneCall, RotateCcw, SendHorizontal } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { searchFaq } from "@/components/support/faq-data";
import type { ChatMessage } from "@/lib/assistant/chat";
import { SUPPORT } from "@/lib/support";
import { cn } from "@/lib/utils";

const STARTERS: Record<string, string[]> = {
  donor: ["Làm sao bật sẵn sàng hiến máu?", "Cách đặt lịch hiến trước?", "Số điện thoại của tôi có bị lộ không?"],
  requester: ["Cách tạo yêu cầu máu?", "Vì sao yêu cầu chưa được gửi đi?", "Làm sao theo dõi người nhận lời?"],
  organization: ["Cách quản lý kho máu?", "Hỗ trợ đi lại hoạt động thế nào?", "Check-in người hiến bằng QR ra sao?"],
  admin: ["Duyệt yêu cầu ở đâu?", "Xem báo cáo vi phạm thế nào?", "Giám sát bất thường là gì?"],
  guest: ["LIFELY hoạt động thế nào?", "Tôi muốn hiến máu, bắt đầu từ đâu?", "Tôi cần máu gấp, phải làm gì?"],
};

function roleOf(path: string): keyof typeof STARTERS {
  if (path.startsWith("/donor")) return "donor";
  if (path.startsWith("/requester")) return "requester";
  if (path.startsWith("/organization")) return "organization";
  if (path.startsWith("/admin")) return "admin";
  return "guest";
}

const GREETING = "Xin chào, mình là trợ lý AI của LIFELY. Mình có thể hướng dẫn bạn dùng ứng dụng và giải đáp thắc mắc. Mình không tư vấn y tế và không thể tạo yêu cầu thay bạn.";

/** Bỏ ký hiệu markdown nếu mô hình lỡ dùng, để hiển thị văn bản thuần cho sạch. */
function clean(text: string) {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "").replace(/`/g, "");
}

export function ChatPanel() {
  const pathname = usePathname();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages, error, fallback]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    const history: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput(""); setError(null); setFallback([]); setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history, path: pathname }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null) as { message?: string } | null;
        throw new Error(data?.message ?? "Trợ lý AI tạm thời không khả dụng.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setMessages((m) => [...m.slice(0, -1), { role: "assistant", content: acc }]);
      }
      if (!acc.trim()) throw new Error("Trợ lý AI chưa trả lời được.");
    } catch (e) {
      if (ctrl.signal.aborted) return;
      // Bỏ bong bóng trả lời rỗng; gợi ý câu trả lời soạn sẵn gần nhất để người dùng không bị bỏ lại.
      setMessages((m) => (m[m.length - 1]?.role === "assistant" && !m[m.length - 1].content ? m.slice(0, -1) : m));
      setError(e instanceof Error ? e.message : "Trợ lý AI tạm thời không khả dụng.");
      setFallback(searchFaq(text).slice(0, 2).map((f) => `${f.q}\n${f.a}`));
    } finally {
      setBusy(false);
    }
  }, [busy, messages, pathname]);

  const reset = () => { abortRef.current?.abort(); setMessages([]); setError(null); setFallback([]); setBusy(false); };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" role="log" aria-live="polite" aria-label="Cuộc trò chuyện với trợ lý AI">
        <Bubble role="assistant" text={GREETING} />
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {STARTERS[roleOf(pathname)].map((s) => (
              <button key={s} onClick={() => send(s)} className="rounded-full border border-border px-3 py-1.5 text-left text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s}</button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <Bubble key={i} role={m.role} text={m.content} pending={busy && i === messages.length - 1 && !m.content} />
        ))}
        {error && (
          <div className="rounded-xl border border-border bg-muted p-3 text-xs leading-relaxed">
            <p>{error}</p>
            {fallback.map((f) => <p key={f} className="mt-2 whitespace-pre-line text-muted-foreground">{f}</p>)}
            <a href={SUPPORT.telHref} className="mt-2 inline-flex items-center gap-1.5 font-medium underline"><PhoneCall className="size-3.5" aria-hidden /> Gọi {SUPPORT.name}: {SUPPORT.phoneDisplay}</a>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="border-t border-border p-3">
        <div className="flex items-end gap-2">
          <label htmlFor="assistant-input" className="sr-only">Nhập câu hỏi cho trợ lý AI</label>
          <textarea
            id="assistant-input" rows={1} maxLength={600} value={input} disabled={busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }}
            placeholder="Hỏi cách dùng LIFELY..."
            className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          />
          <button type="submit" disabled={busy || !input.trim()} aria-label="Gửi" className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-40">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <SendHorizontal className="size-4" aria-hidden />}
          </button>
        </div>
        <div className="mt-2 flex items-start justify-between gap-3">
          <p className="text-[11px] leading-relaxed text-muted-foreground">Trợ lý AI có thể sai. Không tư vấn y tế, không chia sẻ mật khẩu hay giấy tờ cá nhân. Ca khẩn cấp hãy gọi 115.</p>
          {messages.length > 0 && (
            <button type="button" onClick={reset} className="flex shrink-0 items-center gap-1 rounded-md text-[11px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><RotateCcw className="size-3" aria-hidden /> Mới</button>
          )}
        </div>
      </form>
    </div>
  );
}

function Bubble({ role, text, pending }: { role: "user" | "assistant"; text: string; pending?: boolean }) {
  const mine = role === "user";
  return (
    <div className={cn("flex gap-2", mine && "justify-end")}>
      {!mine && <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-primary" aria-hidden><Bot className="size-4" /></span>}
      <div className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed", mine ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-muted")}>
        {pending ? <span className="inline-flex gap-1" aria-label="Đang trả lời"><i className="size-1.5 animate-bounce rounded-full bg-muted-foreground" /><i className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:120ms]" /><i className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:240ms]" /></span> : clean(text)}
      </div>
    </div>
  );
}
