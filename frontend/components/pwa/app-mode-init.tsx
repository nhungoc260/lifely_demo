"use client";
import { useEffect } from "react";

/**
 * Ghi nhớ chế độ app ngay khi mở BẤT KỲ trang nào có ?app=1 (hoặc ?app=0 để tắt).
 * Trước đây chỉ các trang dùng useAppMode mới ghi nhớ, nên mở /?app=1 ở trang chủ rồi đăng nhập
 * (chuyển sang /donor/dashboard, mất tham số) thì giao diện app không bật. Hữu ích khi trình chiếu
 * giao diện điện thoại trên laptop mà không cài PWA.
 */
export function AppModeInit() {
  useEffect(() => {
    try {
      const q = new URLSearchParams(location.search).get("app");
      if (q === "1") localStorage.setItem("lifely-app-mode", "1");
      if (q === "0") localStorage.removeItem("lifely-app-mode");
    } catch { /* bộ nhớ bị chặn: bỏ qua */ }
  }, []);
  return null;
}
