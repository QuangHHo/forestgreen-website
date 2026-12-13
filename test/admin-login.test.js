"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "js", "admin.js"), "utf8");
const DEFAULT_EMAIL = "admin@forestgreen.com.au";

function element(id) {
  const node = {
    nodeType: 1,
    id,
    hidden: false,
    required: false,
    value: "",
    textContent: "",
    className: "",
    disabled: false,
    dataset: {},
    files: null,
    children: [],
    _listeners: {},
    _button: null,
    setAttribute(name, value) {
      this[name] = value;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener(type, fn) {
      this._listeners[type] = fn;
    },
    querySelector(selector) {
      if (selector === "button") return this._button;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    reset() {},
    focus() {},
  };
  return node;
}

function chain() {
  const query = {
    select() { return query; },
    insert() { return query; },
    update() { return query; },
    delete() { return query; },
    eq() { return query; },
    order() { return Promise.resolve({ data: [], error: null }); },
  };
  return query;
}

async function loadAdmin(options = {}) {
  const elements = new Map();
  const lookups = [];
  function get(id) {
    lookups.push(id);
    if (!elements.has(id)) {
      const node = element(id);
      if (id === "login-form") node._button = element("submit-button");
      elements.set(id, node);
    }
    return elements.get(id);
  }

  const calls = [];
  const fetchCalls = [];
  const backend = options.local ? null : {
    calls,
    auth: {
      async getSession() {
        return { data: null, error: null };
      },
      signIn: {
        async email(body) {
          calls.push(body);
          if (options.signIn) return options.signIn(body);
          return { data: { session: { token: "jwt" } }, error: null };
        },
      },
      async signOut() {},
      async changePassword() {
        return { error: null };
      },
    },
    from() {
      return chain();
    },
  };

  const document = {
    getElementById: get,
    createElement: (tag) => element(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    body: { dataset: {} },
  };

  async function fetchImpl(url, init) {
    fetchCalls.push({ url, init });
    if (options.fetchImpl) return options.fetchImpl(url, init);
    throw new Error("unexpected fetch " + url);
  }

  const sandbox = {
    document,
    console: { warn() {}, log() {} },
    fetch: fetchImpl,
    Intl,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    forestBackend: backend,
  };
  if (options.adminEmail !== undefined) sandbox.forestAdminEmail = options.adminEmail;
  sandbox.window = sandbox;

  vm.runInContext(SOURCE, vm.createContext(sandbox), { timeout: 3000 });

  const deadline = Date.now() + 1000;
  while (document.body.dataset.state !== "login") {
    if (Date.now() > deadline) {
      throw new Error("admin did not show the login form (state=" + document.body.dataset.state + ")");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  return {
    get,
    lookups,
    calls,
    fetchCalls,
    document,
    async submit() {
      const form = get("login-form");
      const handler = form._listeners.submit;
      assert.equal(typeof handler, "function");
      await handler({ preventDefault() {}, target: form });
    },
  };
}

describe("password-only admin login", () => {
  it("signs in to Amplify with the fixed admin email and a password", async () => {
    const page = await loadAdmin();
    page.get("password").value = "  \u201Csecret-pass\u201D\n";
    await page.submit();
    assert.equal(page.calls.length, 1);
    assert.equal(page.calls[0].email, DEFAULT_EMAIL);
    assert.equal(page.calls[0].password, "secret-pass");
    assert.equal(page.fetchCalls.length, 0);
    assert.equal(page.document.body.dataset.state, "app");
    assert.equal(page.get("signed-in-label").textContent, "Admin");
    assert.equal(page.get("password").value, "");
    assert.equal(page.get("login-error").textContent, "");
    assert.equal(page.lookups.includes("email"), false);
  });

  it("uses AMPLIFY_ADMIN_EMAIL when the build inlined one", async () => {
    const page = await loadAdmin({ adminEmail: "editor@forestgreen.com.au" });
    page.get("password").value = "another-password";
    await page.submit();
    assert.equal(page.calls[0].email, "editor@forestgreen.com.au");
    assert.equal(page.calls[0].password, "another-password");
  });

  it("asks for a password when the field is empty", async () => {
    const page = await loadAdmin();
    page.get("password").value = "   ";
    await page.submit();
    assert.equal(page.calls.length, 0);
    assert.equal(page.get("login-error").textContent, "Enter password");
    assert.equal(page.document.body.dataset.state, "login");
  });

  it("shows Invalid password when Amplify rejects the password", async () => {
    const page = await loadAdmin({
      signIn() {
        return {
          data: null,
          error: { status: 401, code: "INVALID_EMAIL_OR_PASSWORD", message: "invalid email or password" },
        };
      },
    });
    page.get("password").value = "wrong-password";
    await page.submit();
    assert.equal(page.calls[0].email, DEFAULT_EMAIL);
    assert.equal(page.get("login-error").textContent, "Invalid password");
    assert.equal(page.get("password").value, "wrong-password");
    assert.equal(page.document.body.dataset.state, "login");
    assert.equal(page.get("signed-in-label").textContent.includes("@"), false);
  });

  it("signs in to the local server with a password and no email", async () => {
    const seen = [];
    const page = await loadAdmin({
      local: true,
      fetchImpl(url, init) {
        seen.push({ url, body: init && init.body });
        if (url === "/api/session") return { ok: true, status: 200, json: async () => ({ ok: false }) };
        if (url === "/api/login") return { ok: true, status: 200, json: async () => ({ ok: true }) };
        if (url === "/api/content") return { ok: true, status: 200, json: async () => ({ shows: [], gallery: [] }) };
        return { ok: false, status: 404, json: async () => ({ error: "Not found." }) };
      },
    });
    page.get("password").value = "local-password";
    await page.submit();
    const login = seen.find((call) => call.url === "/api/login");
    assert.ok(login);
    assert.deepEqual(JSON.parse(login.body), { password: "local-password" });
    assert.equal(page.document.body.dataset.state, "app");
    assert.equal(page.get("signed-in-label").textContent, "Admin");
    assert.equal(page.lookups.includes("email"), false);
  });

  it("shows Invalid password when the local server rejects it", async () => {
    const page = await loadAdmin({
      local: true,
      fetchImpl(url) {
        if (url === "/api/session") return { ok: true, status: 200, json: async () => ({ ok: false }) };
        if (url === "/api/login") {
          return { ok: false, status: 401, json: async () => ({ error: "That password isn't right." }) };
        }
        return { ok: false, status: 404, json: async () => ({ error: "Not found." }) };
      },
    });
    page.get("password").value = "nope";
    await page.submit();
    assert.equal(page.get("login-error").textContent, "Invalid password");
    assert.equal(page.document.body.dataset.state, "login");
  });
});
