import { listen } from "@tauri-apps/api/event";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { applyTheme, connect, useStore } from "./lib/store.ts";
import { CountdownWindow } from "./views/Countdown.tsx";
import { VideoWindow } from "./views/VideoWindow.tsx";
import { BatchWindow, CaptureWindow, CompleteWindow, DetailsWindow } from "./windows.tsx";
import "./styles.css";

declare global {
  interface Window {
    /** Set by the shell before the page loads in a secondary window. */
    __TMDM_ROUTE__?: { view: "capture" | "details" | "complete" | "batch" | "video" | "countdown"; id: string };
  }
}

const route = window.__TMDM_ROUTE__;

applyTheme();
void connect().catch((e: unknown) => useStore.setState({ error: String(e) }));
if (!route) void listen("add-url", () => window.dispatchEvent(new Event("tmdm:add-url")));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {route?.view === "capture" ? (
      <CaptureWindow id={route.id} />
    ) : route?.view === "details" ? (
      <DetailsWindow id={route.id} />
    ) : route?.view === "complete" ? (
      <CompleteWindow id={route.id} />
    ) : route?.view === "batch" ? (
      <BatchWindow id={route.id} />
    ) : route?.view === "video" ? (
      <VideoWindow id={route.id} />
    ) : route?.view === "countdown" ? (
      <CountdownWindow />
    ) : (
      <App />
    )}
  </StrictMode>,
);
