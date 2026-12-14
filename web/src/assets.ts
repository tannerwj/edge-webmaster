export interface Asset { path: string; integrity: string }

// The manifest is compiled into the signed parent bundle. Check the downloaded bytes
// before insertion, then let the document's exact script hashes authorize execution.
export async function source(asset: Asset) {
  const res = await fetch(asset.path, { mode: "same-origin", redirect: "error", integrity: asset.integrity });
  if (!res.ok || !res.headers.get("content-type")?.startsWith("text/javascript")) throw new Error("Unavailable dashboard resource.");
  return res.text();
}

export function install(code: string) {
  const script = document.createElement("script");
  script.textContent = code;
  document.head.append(script);
  script.remove();
}
