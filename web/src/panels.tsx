import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { source, install, type Asset } from "./assets";

type Management = typeof import("./management");
type Operations = typeof import("./operations");
type VisibilityPanel = typeof import("./visibility/Visibility");
declare const __PANELS__: { management: Asset; operations: Asset; visibility: Asset };
declare const EdgeOperations: Operations;
declare const EdgeManagement: Management;
declare const EdgeVisibility: VisibilityPanel;

async function management() {
  if (import.meta.env.DEV) return import("./management");
  install(await source(__PANELS__.management));
  return EdgeManagement;
}

async function operations() {
  if (import.meta.env.DEV) return import("./operations");
  install(await source(__PANELS__.operations));
  return EdgeOperations;
}

async function visibility() {
  if (import.meta.env.DEV) return import("./visibility/Visibility");
  install(await source(__PANELS__.visibility));
  return EdgeVisibility;
}

function Unavailable() {
  return <div className="card" role="alert">
    <h2>Couldn’t load this section</h2>
    <p>The dashboard may have been updated. Check your connection and reload this page.</p>
    <button onClick={() => location.reload()}>Reload page</button>
  </div>;
}

function panel<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  return lazy<ComponentType<Props>>(async () => {
    try {
      const component = await load();
      if (component) return { default: component };
    } catch { /* A previous release or a failed integrity check must not run. */ }
    return { default: Unavailable };
  });
}

function once<T>(load: () => Promise<T>) {
  let result: Promise<T> | undefined;
  return () => result ??= load();
}

const tools = once(operations);
const admin = once(management);

export const Reports = panel(async () => (await admin()).Reports);
export const Feedback = panel(async () => (await admin()).Feedback);
export const Activity = panel(async () => (await admin()).Activity);
export const Tokens = panel(async () => (await admin()).Tokens);
export const ConnectionsOverview = panel(async () => (await admin()).ConnectionsOverview);
export const ConnectorPage = panel(async () => (await admin()).ConnectorPage);

export const PagesView = panel(async () => (await tools()).PagesView);
export const ImportSites = panel(async () => (await tools()).ImportSites);
export const Inbox = panel(async () => (await tools()).Inbox);
export const Tasks = panel(async () => (await tools()).Tasks);
export const Experiments = panel(async () => (await tools()).Experiments);
export const Releases = panel(async () => (await tools()).Releases);
export const Visibility = panel(async () => (await visibility()).Visibility);

export function Panel({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status">Opening section…</p>}>{children}</Suspense>;
}
