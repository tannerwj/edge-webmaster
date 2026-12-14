import assert from "node:assert/strict";

export const base = process.env.BASE;
assert.ok(base && new URL(base).hostname === "127.0.0.1", "Use a disposable local Worker");
export const post = (path, data, headers = {}) => fetch(base + path, {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data),
});
const login = await post("/api/login", { token: process.env.SETUP_TOKEN });
assert.equal(login.status, 200);
export const cookie = login.headers.get("set-cookie").split(";")[0];

export async function admin(path, args, expected = 200) {
  const r = await post(path, args, { cookie });
  const data = await r.json();
  assert.equal(r.status, expected, path + " " + (data.error ?? r.status));
  return data;
}

export const workspace = (op, args = {}, expected = 200) => admin("/api/workspace/" + op, args, expected);

export async function token(scope, grants, extra = {}) {
  const item = await admin("/api/tokens", { name: "site tests", scope, grants, expires_in_days: 1, ...extra });
  const rpc = async (method, params, expected = 200) => {
    const r = await post("/mcp", { jsonrpc: "2.0", method, id: 1, params }, { authorization: "Bearer " + item.token });
    const data = await r.json();
    assert.equal(r.status, expected, method + " " + r.status);
    return data.result ?? { isError: true, error: data.error };
  };
  const call = (name, args, status) => rpc("tools/call", { name, arguments: args }, status);
  return {
    record: item.record, list: () => rpc("tools/list", {}), call,
    async value(name, args) {
      const result = await call(name, args);
      assert.ok(!result.isError, result.content[0].text.slice(0, 250));
      return result.structuredContent;
    },
    async execute(code, shouldFail = false) {
      const result = await call("execute", { code });
      assert.equal(!!result.isError, shouldFail, result.content[0].text.slice(0, 250));
      return shouldFail ? result.content[0].text : JSON.parse(result.content[0].text).value;
    },
  };
}
