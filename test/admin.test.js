"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createServer, hashPassword } = require("../server");

const PASSWORD = "test-password-123";
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const SHOW = {
  date: "2026-12-18",
  venue: "The Tote",
  city: "Collingwood, VIC",
  time: "Doors 8pm",
  note: "Late set",
  ticketUrl: "https://tickets.example/tote",
};

describe("admin portal", { concurrency: 1 }, () => {
  let server;
  let port;
  let tmp;
  let contentFile;
  let uploadDir;
  let cookie;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fg-admin-"));
    contentFile = path.join(tmp, "site.json");
    uploadDir = path.join(tmp, "uploads");
    const authFile = path.join(tmp, "auth.json");
    fs.writeFileSync(contentFile, JSON.stringify({ shows: [], gallery: [] }));
    fs.writeFileSync(authFile, JSON.stringify({ passwordHash: hashPassword(PASSWORD) }));
    server = createServer({ contentFile, authFile, uploadDir });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => new Promise((resolve) => {
    server.close(() => {
      fs.rmSync(tmp, { recursive: true, force: true });
      resolve();
    });
  }));

  function resetContent(content) {
    fs.writeFileSync(contentFile, JSON.stringify(content || { shows: [], gallery: [] }));
  }

  async function request(method, pathname, { body, auth = false, header = method !== "GET" } = {}) {
    const headers = {};
    if (header) headers["X-Forest-Admin"] = "1";
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth && cookie) headers.Cookie = cookie;
    const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json, text, headers: response.headers };
  }

  it("serves the site, the admin page, and hides the password hash and server", async () => {
    const home = await request("GET", "/");
    assert.equal(home.status, 200);
    assert.match(home.text, /Site admin/);
    assert.match(home.text, /forest green/i);

    const admin = await request("GET", "/admin");
    assert.equal(admin.status, 200);
    assert.match(admin.text, /Add a show/);
    assert.match(admin.text, /Add a photo/);
    assert.match(admin.text, /id="password"[^>]*autocomplete="current-password"/);
    assert.match(admin.text, />Password</);
    assert.match(admin.text, />Sign in</);
    assert.match(admin.text, /id="signed-in-label">Admin</);
    assert.doesNotMatch(admin.text, /id="email"/);
    assert.doesNotMatch(admin.text, /type="email"/);
    assert.doesNotMatch(admin.text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);

    assert.equal((await request("GET", "/server.js")).status, 404);
    assert.equal((await request("GET", "/data/auth.json")).status, 404);
    assert.equal((await request("GET", "/package.json")).status, 404);
    assert.equal((await request("GET", "/test/admin.test.js")).status, 404);
  });

  it("rejects a wrong password and blocks writes until login", async () => {
    resetContent();
    const wrong = await request("POST", "/api/login", { body: { password: "nope" } });
    assert.equal(wrong.status, 401);

    const denied = await request("POST", "/api/admin/shows", { body: SHOW });
    assert.equal(denied.status, 401);

    const login = await request("POST", "/api/login", {
      body: { password: " \u201C" + PASSWORD.replace(/-/g, "\u2013") + "\u201D\n" },
    });
    assert.equal(login.status, 200);
    const setCookie = login.headers.getSetCookie();
    assert.ok(setCookie.length >= 1);
    cookie = setCookie[0].split(";")[0];
    assert.match(cookie, /^fg_session=/);

    const loggedOut = await request("GET", "/api/session");
    assert.equal(loggedOut.status, 200);
    assert.equal(loggedOut.json.ok, false);

    const session = await request("GET", "/api/session", { auth: true });
    assert.equal(session.status, 200);
    assert.equal(session.json.ok, true);
  });

  it("rejects a signed-in write that did not come from the admin page", async () => {
    const response = await request("POST", "/api/admin/shows", { body: SHOW, auth: true, header: false });
    assert.equal(response.status, 403);
  });

  it("adds, edits and removes a show, and the public content follows", async () => {
    resetContent();
    const created = await request("POST", "/api/admin/shows", { body: SHOW, auth: true });
    assert.equal(created.status, 201);
    assert.equal(created.json.shows.length, 1);
    assert.equal(created.json.shows[0].venue, "The Tote");
    assert.equal(created.json.shows[0].ticketUrl, "https://tickets.example/tote");
    const id = created.json.shows[0].id;

    const badDate = await request("POST", "/api/admin/shows", { body: { ...SHOW, date: "2026-02-31" }, auth: true });
    assert.equal(badDate.status, 400);

    const badLink = await request("POST", "/api/admin/shows", {
      body: { ...SHOW, ticketUrl: "javascript:alert(1)" },
      auth: true,
    });
    assert.equal(badLink.status, 400);

    const updated = await request("PATCH", "/api/admin/shows/" + id, {
      body: { ...SHOW, venue: "The Tote Hotel", note: "" },
      auth: true,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.shows[0].venue, "The Tote Hotel");
    assert.equal(updated.json.shows[0].note, "");

    const listed = await request("GET", "/content/site.json");
    assert.equal(listed.json.shows[0].venue, "The Tote Hotel");

    const removed = await request("DELETE", "/api/admin/shows/" + id, { auth: true });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json.shows, []);
  });

  it("adds, edits, reorders and removes gallery photos without deleting bundled images", async () => {
    const bundled = path.join(__dirname, "..", "assets", "images", "live-01.jpg");
    resetContent({
      shows: [],
      gallery: [{ id: "bundled-photo", src: "assets/images/live-01.jpg", alt: "Bundled photo", width: 1024, height: 682 }],
    });

    const first = await request("POST", "/api/admin/gallery", {
      body: { alt: "First uploaded photo", dataBase64: PNG_BASE64 },
      auth: true,
    });
    assert.equal(first.status, 201);
    const uploaded = first.json.gallery.find((photo) => photo.alt === "First uploaded photo");
    assert.ok(uploaded);
    assert.equal(uploaded.width, 1);
    assert.equal(uploaded.height, 1);
    assert.match(uploaded.src, /^assets\/images\/uploads\/.+\.png$/);
    const storedName = path.basename(uploaded.src);
    assert.equal(fs.existsSync(path.join(uploadDir, storedName)), true);

    const second = await request("POST", "/api/admin/gallery", {
      body: { alt: "Second uploaded photo", dataBase64: PNG_BASE64 },
      auth: true,
    });
    const secondPhoto = second.json.gallery.find((photo) => photo.alt === "Second uploaded photo");
    const order = await request("POST", "/api/admin/gallery/order", {
      body: { ids: [secondPhoto.id, uploaded.id, "bundled-photo"] },
      auth: true,
    });
    assert.deepEqual(order.json.gallery.map((photo) => photo.id), [secondPhoto.id, uploaded.id, "bundled-photo"]);

    const edited = await request("PATCH", "/api/admin/gallery/" + uploaded.id, {
      body: { alt: "Updated caption", dataBase64: PNG_BASE64 },
      auth: true,
    });
    const editedPhoto = edited.json.gallery.find((photo) => photo.id === uploaded.id);
    assert.equal(editedPhoto.alt, "Updated caption");
    assert.notEqual(editedPhoto.src, uploaded.src);
    assert.equal(fs.existsSync(path.join(uploadDir, storedName)), false);
    assert.equal(fs.existsSync(path.join(uploadDir, path.basename(editedPhoto.src))), true);

    const text = await request("POST", "/api/admin/gallery", {
      body: { alt: "Not a photo", dataBase64: Buffer.from("hello").toString("base64") },
      auth: true,
    });
    assert.equal(text.status, 400);

    const removedUpload = await request("DELETE", "/api/admin/gallery/" + editedPhoto.id, { auth: true });
    assert.equal(removedUpload.json.gallery.some((photo) => photo.id === editedPhoto.id), false);
    assert.equal(fs.existsSync(path.join(uploadDir, path.basename(editedPhoto.src))), false);

    const removedBundled = await request("DELETE", "/api/admin/gallery/bundled-photo", { auth: true });
    assert.equal(removedBundled.json.gallery.some((photo) => photo.id === "bundled-photo"), false);
    assert.equal(fs.existsSync(bundled), true);

    await request("DELETE", "/api/admin/gallery/" + secondPhoto.id, { auth: true });
  });

  it("changes the password and keeps the old one from working", async () => {
    const next = "a-new-password";
    const changed = await request("POST", "/api/admin/password", {
      body: { current: PASSWORD, password: next },
      auth: true,
    });
    assert.equal(changed.status, 200);
    cookie = "";
    assert.equal((await request("POST", "/api/login", { body: { password: PASSWORD } })).status, 401);
    const login = await request("POST", "/api/login", { body: { password: next } });
    assert.equal(login.status, 200);
  });
});

describe("login lockout", { concurrency: 1 }, () => {
  let server;
  let port;
  let tmp;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fg-lock-"));
    const contentFile = path.join(tmp, "site.json");
    const authFile = path.join(tmp, "auth.json");
    fs.writeFileSync(contentFile, JSON.stringify({ shows: [], gallery: [] }));
    fs.writeFileSync(authFile, JSON.stringify({ passwordHash: hashPassword(PASSWORD) }));
    server = createServer({
      contentFile,
      authFile,
      uploadDir: path.join(tmp, "uploads"),
      loginLimit: 2,
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => new Promise((resolve) => {
    server.close(() => {
      fs.rmSync(tmp, { recursive: true, force: true });
      resolve();
    });
  }));

  it("locks the portal after repeated wrong passwords", async () => {
    async function login(password) {
      const response = await fetch(`http://127.0.0.1:${port}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forest-Admin": "1" },
        body: JSON.stringify({ password }),
      });
      return response.status;
    }

    assert.equal(await login("nope"), 401);
    assert.equal(await login("nope"), 401);
    assert.equal(await login(PASSWORD), 429);
  });
});
