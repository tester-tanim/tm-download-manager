import { listen } from "@tauri-apps/api/event";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { applyLanguage, applyTheme, connect, useStore } from "./lib/store.ts";
import { CountdownWindow } from "./views/Countdown.tsx";
import { LockScreen } from "./views/Lock.tsx";
import { DropZone, MiniWindow } from "./views/Panels.tsx";
import { VideoWindow } from "./views/VideoWindow.tsx";
import { BatchWindow, CaptureWindow, CompleteWindow, DetailsWindow, ProgressWindow } from "./windows.tsx";
import "./styles.css";

declare global {
  interface Window {
    /** Set by the shell before the page loads in a secondary window. */
    __TMDM_ROUTE__?: {
      view: "capture" | "details" | "progress" | "complete" | "batch" | "video" | "countdown" | "mini" | "drop";
      id: string;
    };
  }
}

const route = window.__TMDM_ROUTE__;

function Main() {
  const locked = useStore((s) => s.locked);
  return locked ? <LockScreen /> : <App />;
}

function View() {
  switch (route?.view) {
    case "capture":
      return <CaptureWindow id={route.id} />;
    case "details":
      return <DetailsWindow id={route.id} />;
    case "progress":
      return <ProgressWindow id={route.id} />;
    case "complete":
      return <CompleteWindow id={route.id} />;
    case "batch":
      return <BatchWindow id={route.id} />;
    case "video":
      return <VideoWindow id={route.id} />;
    case "countdown":
      return <CountdownWindow />;
    case "mini":
      return <MiniWindow />;
    case "drop":
      return <DropZone />;
    default:
      return <Main />;
  }
}

/** Everything is drawn anew when the language changes: texts are read while drawing. */
function Root() {
  const language = useStore((s) => s.language);
  return <View key={language} />;
}

applyTheme();
if (!route) void listen("add-url", () => window.dispatchEvent(new Event("tmdm:add-url")));

// The language is in the settings, so they are read before anything is drawn.
void connect(!route)
  .catch((e: unknown) => useStore.setState({ error: String(e) }))
  .then(() => applyLanguage(!route))
  .catch((e: unknown) => useStore.setState({ error: String(e) }))
  .then(() =>
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <Root />
      </StrictMode>,
    ),
  );
