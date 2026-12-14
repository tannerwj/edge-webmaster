import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { StatusBody } from "./api";
import { App } from "./App";

export function mount(status: StatusBody) {
  const root = document.getElementById("root")!;
  createRoot(root).render(<StrictMode><App initialStatus={status} /></StrictMode>);
}
