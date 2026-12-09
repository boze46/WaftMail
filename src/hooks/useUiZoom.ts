import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";

export const UI_ZOOM_MIN = 0.8;
export const UI_ZOOM_MAX = 1.5;

/**
 * 整窗缩放。用 webview 自身的缩放，而不是改 CSS 变量：界面里的字号大量是固定 px，
 * 改根字号只会影响少数元素，还会和列表的拖拽测量打架。webview zoom 等于浏览器缩放，
 * 一次作用于侧栏、列表、阅读页与设置面板，不需要为每处单独调样式。
 */
export function useUiZoom(scale: number) {
  useEffect(() => {
    if (!isTauri()) return;
    const zoom = Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, scale));
    void getCurrentWebview()
      .setZoom(zoom)
      .catch(() => {});
  }, [scale]);
}