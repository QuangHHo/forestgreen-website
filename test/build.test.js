"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { buildSite } = require("../scripts/build");

const ROOT = path.join(__dirname, "..");
const BACKEND_URL = "https://forestgreen.example.backend.test";
const KEY = "hpk_v1.build-test-key";

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function loadPage(source) {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  };
  const window = {
    localStorage,
    sessionStorage: localStorage,
    location: { origin: "https://forestgreen.example", href: "https://forestgreen.example/", protocol: "https:" },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    navigator: { userAgent: "node-test" },
    document: { cookie: "" },
  };
  window.window = window;
  Object.assign(window, {
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    crypto: globalThis.crypto,
    fetch,
    Headers,
    Request,
    Response,
    AbortController,
    AbortSignal,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
  });
  vm.runInNewContext(source, window, { timeout: 3000 });
  return window;
}

function loadClient(source) {
  return loadPage(source).forestBackend;
}

describe("amplify static build", () => {
  let tmp;

  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fg-build-"));
  });

  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("writes the public site and leaves private files out", () => {
    const outDir = path.join(tmp, "plain");
    buildSite({ root: ROOT, outDir, env: {} });
    for (const relative of [
      "index.html",
      "admin/index.html",
      "assets/favicon.svg",
      "content/site.json",
      "css/styles.css",
      "js/main.js",
      "js/admin.js",
      "js/data.js",
      "js/backend-client.js",
    ]) {
      assert.equal(fs.existsSync(path.join(outDir, relative)), true, relative);
    }
    for (const banned of ["data", "test", "server.js", "package.json", "package-lock.json", "node_modules", "migrations"]) {
      assert.equal(fs.existsSync(path.join(outDir, banned)), false, banned);
    }
    const names = new Set(walk(outDir).map((file) => path.basename(file)));
    assert.equal(names.has("server.js"), false);
    assert.equal(names.has("auth.json"), false);
    assert.equal(names.has("package.json"), false);
    assert.equal(names.has("backend-client.entry.js"), false);
    const client = fs.readFileSync(path.join(outDir, "js/backend-client.js"), "utf8");
    assert.equal(client.includes(KEY), false);
    assert.equal(client.includes("data/auth.json"), false);
    assert.equal(loadClient(client), null);
    assert.equal(loadPage(client).forestAdminEmail, "admin@forestgreen.com.au");
    const stub = fs.readFileSync(path.join(ROOT, "js/backend-client.js"), "utf8");
    assert.match(stub, /window\.forestBackend = null/);
  });

  it("inlines the Amplify backend URL and publishable key for createClient", () => {
    const outDir = path.join(tmp, "live");
    const result = buildSite({
      root: ROOT,
      outDir,
      env: { AMPLIFY_BACKEND_URL: BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY: KEY },
    });
    assert.equal(result.backendConfigured, true);
    const client = fs.readFileSync(path.join(outDir, "js/backend-client.js"), "utf8");
    assert.equal(client.includes(BACKEND_URL), true);
    assert.equal(client.includes(KEY), true);
    assert.match(client, /@aws-amplifygen3\/backend-client-js/);
    const entry = fs.readFileSync(path.join(ROOT, "js/backend-client.entry.js"), "utf8");
    assert.match(entry, /createClient\(url, key\)/);
    const page = loadPage(client);
    const backend = page.forestBackend;
    assert.equal(typeof backend, "object");
    assert.equal(typeof backend.auth.signIn.email, "function");
    assert.equal(typeof backend.auth.getSession, "function");
    assert.equal(typeof backend.auth.signOut, "function");
    assert.equal(typeof backend.from, "function");
    assert.equal(page.forestAdminEmail, "admin@forestgreen.com.au");
    assert.equal(result.adminEmail, "admin@forestgreen.com.au");
    const admin = fs.readFileSync(path.join(outDir, "admin/index.html"), "utf8");
    assert.match(admin, /backend-client\.js/);
    assert.match(admin, /id="password"[^>]*autocomplete="current-password"/);
    assert.match(admin, /id="signed-in-label">Admin</);
    assert.doesNotMatch(admin, /id="email"/);
    assert.doesNotMatch(admin, /type="email"/);
    assert.equal(admin.includes(KEY), false);
    assert.equal(admin.includes("admin@forestgreen.com.au"), false);
    assert.equal(fs.readFileSync(path.join(outDir, "index.html"), "utf8").includes(KEY), false);
    const adminScript = fs.readFileSync(path.join(outDir, "js/admin.js"), "utf8");
    assert.match(adminScript, /Enter password/);
    assert.match(adminScript, /Invalid password/);
    assert.match(adminScript, /signIn\.email/);
    assert.match(adminScript, /adminEmail\(\)/);
    assert.doesNotMatch(adminScript, /\$\("email"\)/);
    assert.doesNotMatch(adminScript, /Enter your email/);
  });

  it("inlines AMPLIFY_ADMIN_EMAIL and leaves passwords out of the bundle", () => {
    const outDir = path.join(tmp, "email-override");
    const override = "editor@forestgreen.com.au";
    const secret = "super-secret-password";
    const result = buildSite({
      root: ROOT,
      outDir,
      env: {
        AMPLIFY_BACKEND_URL: BACKEND_URL,
        AMPLIFY_BACKEND_PUBLISHABLE_KEY: KEY,
        AMPLIFY_ADMIN_EMAIL: "  " + override + "  ",
        AMPLIFY_ADMIN_PASSWORD: secret,
        SERVICE_ROLE_KEY: "service_role_secret_value",
      },
    });
    assert.equal(result.adminEmail, override);
    const client = fs.readFileSync(path.join(outDir, "js/backend-client.js"), "utf8");
    assert.equal(loadPage(client).forestAdminEmail, override);
    const published = Buffer.concat(
      walk(outDir)
        .filter((file) => !file.includes(`${path.sep}assets${path.sep}`))
        .map((file) => fs.readFileSync(file))
    ).toString("utf8");
    assert.equal(published.includes(secret), false);
    assert.equal(published.includes("service_role_secret_value"), false);
    assert.equal(published.includes("passwordHash"), false);
    for (const banned of ["data", "test", "server.js", "package.json"]) {
      assert.equal(fs.existsSync(path.join(outDir, banned)), false, banned);
    }
  });

  it("refuses an admin email that is not an email address", () => {
    assert.throws(
      () => buildSite({
        root: ROOT,
        outDir: path.join(tmp, "bad-email"),
        env: { AMPLIFY_ADMIN_EMAIL: "not-an-email" },
      }),
      /AMPLIFY_ADMIN_EMAIL/
    );
  });

  it("documents the single admin user command", () => {
    const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
    assert.match(
      readme,
      /aws amplifygen3 backend user create --env production --email admin@forestgreen\.com\.au --email-verified/
    );
    assert.doesNotMatch(readme, /--password\b/);
    assert.doesNotMatch(readme, /service_role|hpk_v1|passwordHash/);
  });

  it("refuses a half-set backend environment", () => {
    assert.throws(
      () => buildSite({ root: ROOT, outDir: path.join(tmp, "half"), env: { AMPLIFY_BACKEND_URL: BACKEND_URL } }),
      /both/i
    );
  });
});

describe("amplify.jsonc and site content migration", () => {
  it("publishes dist and keeps email/password sign-in on", () => {
    const text = fs.readFileSync(path.join(ROOT, "amplify.jsonc"), "utf8");
    assert.match(text, /"name": "forestgreen-website"/);
    assert.match(text, /"install": "npm install"/);
    assert.match(text, /"build": "npm run build"/);
    assert.match(text, /"output_directory": "dist"/);
    assert.match(text, /"emailAndPassword": \{[^}]*"enabled": true/s);
    assert.match(text, /"disableSignUp": true/);
    assert.doesNotMatch(text, /hpk_v1|service_role|passwordHash|BEGIN /);
  });

  it("lets anon and authenticated read, and only authenticated write, under row level security", () => {
    const files = fs.readdirSync(path.join(ROOT, "migrations")).filter((name) => name.endsWith(".sql"));
    assert.equal(files.length, 1);
    assert.match(files[0], /^\d{14}_[a-z0-9_]+\.sql$/);
    const sql = fs.readFileSync(path.join(ROOT, "migrations", files[0]), "utf8");
    for (const table of ["public.shows", "public.gallery_items"]) {
      assert.match(sql, new RegExp("alter table " + table.replace(".", "\\.") + " enable row level security"));
      assert.match(sql, new RegExp("grant select on " + table.replace(".", "\\.") + " to anon, authenticated"));
      assert.match(sql, new RegExp("grant insert, update, delete on " + table.replace(".", "\\.") + " to authenticated"));
    }
    assert.match(sql, /create policy "shows_select_public"/);
    assert.match(sql, /create policy "gallery_items_insert_authenticated"/);
    assert.match(sql, /for insert to authenticated/);
    assert.match(sql, /for update to authenticated/);
    assert.match(sql, /for delete to authenticated/);
    for (const line of sql.split("\n")) {
      if (/grant\s+(insert|update|delete)/i.test(line)) assert.doesNotMatch(line, /\bto anon\b/);
    }
    assert.doesNotMatch(sql, /disable row level security/i);
    assert.doesNotMatch(sql, /service_role|hpk_v1|passwordHash/);
    assert.match(sql, /assets\/images\/live-01\.jpg/);
  });
});
