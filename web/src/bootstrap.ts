import { api, errText, type StatusBody } from "./api";
import { install, source, type Asset } from "./assets";
import "./pages/pages.css";
import "./studies/studies.css";
import "./visibility/visibility.css";
import "./sites/sites.css";
import "./styles.css";

declare const __DASHBOARD__: { runtime: Asset; dashboard: Asset };
declare const EdgeDashboard: typeof import("./main");

const saved = localStorage.getItem("ew-theme");
document.documentElement.dataset.theme = saved === "light" || saved === "dark"
  ? saved : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

const form = document.querySelector<HTMLFormElement>("#unlock")!;
const token = document.querySelector<HTMLInputElement>("#gate-token")!;
const button = form.querySelector("button")!;
const error = document.getElementById("login-error")!;
const opening = document.getElementById("opening")!;
const retry = document.getElementById("retry")!;
retry.onclick = () => location.reload();

function problem(message: string) {
  error.textContent = message;
  error.hidden = false;
  opening.hidden = true;
  retry.hidden = !form.hidden;
}

function fetchDashboard() {
  return Promise.all([source(__DASHBOARD__.runtime), source(__DASHBOARD__.dashboard)]);
}

async function openWorkspace(afterLogin = false) {
  const preload = afterLogin || document.documentElement.hasAttribute("data-preload");
  const pending = !import.meta.env.DEV && preload ? fetchDashboard().catch(() => null) : undefined;
  const { res, data } = await api<StatusBody>("/api/status");
  if (res.status === 401) {
    opening.hidden = true;
    form.hidden = false;
    return;
  }
  if (!res.ok) return problem(errText(data,"Could not open the workspace."));
  try {
    if (import.meta.env.DEV) return (await import("./main")).mount(data);
    const code = await (pending ?? fetchDashboard());
    if (!code) throw new Error("Unavailable dashboard resource.");
    const [runtime, dashboard] = code;
    install(runtime);
    install(dashboard);
    EdgeDashboard.mount(data);
  } catch {
    problem("Couldn’t load this version of the dashboard. Check your connection and reload the page.");
  }
}

form.onsubmit = async event => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  error.hidden = true;
  const { res, data } = await api("/api/login", {
    method: "POST", body: JSON.stringify({ token: token.value }),
  });
  token.value = "";
  if (res.ok) {
    form.hidden = true;
    opening.hidden = false;
    await openWorkspace(true);
  } else {
    problem(errText(data, "Could not unlock the workspace."));
    token.focus();
  }
  button.disabled = false;
};

void openWorkspace();
