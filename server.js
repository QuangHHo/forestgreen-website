/*
  Forest Green website and admin portal.

  Run: node server.js
  Site: http://localhost:3000/
  Admin: http://localhost:3000/admin
*/

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOCK_MS = 10 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const UPLOAD_NAME = /^[A-Za-z0-9_-]+\.(jpe?g|png|gif|webp)$/;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function hashPassword(password) {
  const N = 16384;
  const r = 8;
  const p = 1;
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

function normalizePassword(value) {
  if (typeof value !== "string") return "";
  let password = value
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .trim();
  const wrapped = password.match(/^(?:`([\s\S]+)`|"([\s\S]+)"|'([\s\S]+)'|\u201C([\s\S]+)\u201D|\u2018([\s\S]+)\u2019)$/);
  if (wrapped) password = wrapped.slice(1).find(Boolean).trim();
  return password;
}

function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || N < 2 || r < 1 || p < 1) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], "hex");
    expected = Buffer.from(parts[5], "hex");
  } catch {
    return false;
  }
  if (!salt.length || !expected.length || parts[4].length % 2 || parts[5].length % 2) return false;
  const actual = crypto.scryptSync(String(password), salt, expected.length, { N, r, p });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function squash(value) {
  if (value == null) return "";
  if (typeof value !== "string") throw httpError(400, "That field isn't text.");
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
}

function requiredText(value, max, emptyMessage, longMessage) {
  const text = squash(value);
  if (!text) throw httpError(400, emptyMessage);
  if (text.length > max) throw httpError(400, longMessage);
  return text;
}

function optionalText(value, max, longMessage) {
  const text = squash(value);
  if (text.length > max) throw httpError(400, longMessage);
  return text;
}

function isRealDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function cleanTicket(value) {
  const text = squash(value);
  if (!text) return "";
  if (text.length > 300) throw httpError(400, "That ticket link is too long.");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw httpError(400, "Enter a full ticket link, starting with https://.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw httpError(400, "Enter a full ticket link, starting with https://.");
  }
  return url.href;
}

function cleanShow(input) {
  if (!input || typeof input !== "object") throw httpError(400, "That show wasn't valid.");
  if (!isRealDate(input.date)) throw httpError(400, "Enter a real date.");
  return {
    date: input.date,
    venue: requiredText(input.venue, 120, "Add a venue.", "Keep the venue under 120 characters."),
    city: optionalText(input.city, 80, "Keep the city under 80 characters."),
    time: optionalText(input.time, 40, "Keep the time under 40 characters."),
    note: optionalText(input.note, 200, "Keep the note under 200 characters."),
    ticketUrl: cleanTicket(input.ticketUrl),
  };
}

function sniffImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg", ...jpegSize(buffer) };
  }
  if (buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { ext: "png", mime: "image/png", ...pngSize(buffer) };
  }
  const gif = buffer.toString("ascii", 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") {
    return { ext: "gif", mime: "image/gif", width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return { ext: "webp", mime: "image/webp", ...webpSize(buffer) };
  }
  return null;
}

function jpegSize(buffer) {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return {};
    const marker = buffer[offset + 1];
    if (marker === 0xd8) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return {};
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > buffer.length) return {};
    const isStart = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStart) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return {};
}

function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString("ascii", 12, 16) !== "IHDR") return {};
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function webpSize(buffer) {
  const chunk = buffer.toString("ascii", 12, 16);
  if (chunk === "VP8X" && buffer.length >= 30) {
    return {
      width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
      height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
    };
  }
  if (chunk === "VP8 " && buffer.length >= 30 && (buffer[20] & 1) === 0) {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === "VP8L" && buffer.length >= 25 && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return {};
}

function decodeImage(dataBase64) {
  if (typeof dataBase64 !== "string" || !dataBase64.trim()) {
    throw httpError(400, "Choose a photo.");
  }
  if (dataBase64.length > MAX_BODY_BYTES) {
    throw httpError(413, "That photo is too big. Keep it under 8 MB.");
  }
  const cleaned = dataBase64.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw httpError(400, "That photo couldn't be read. Use a JPEG, PNG, WEBP or GIF.");
  }
  const buffer = Buffer.from(cleaned, "base64");
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    throw httpError(413, "That photo is too big. Keep it under 8 MB.");
  }
  const image = sniffImage(buffer);
  if (!image) throw httpError(400, "Use a JPEG, PNG, WEBP or GIF.");
  return { buffer, ...image };
}

function dimensions(image) {
  const extra = {};
  if (Number.isInteger(image.width) && image.width > 0 && image.width < 20000) extra.width = image.width;
  if (Number.isInteger(image.height) && image.height > 0 && image.height < 20000) extra.height = image.height;
  return extra;
}

function createServer(options = {}) {
  const root = options.root || ROOT;
  const contentFile = options.contentFile || path.join(root, "content", "site.json");
  const authFile = options.authFile || path.join(root, "data", "auth.json");
  const uploadDir = options.uploadDir || path.join(root, "assets", "images", "uploads");
  const loginLimit = options.loginLimit || 8;
  const sessions = new Map();
  const attempts = new Map();
  let queue = Promise.resolve();

  fs.mkdirSync(uploadDir, { recursive: true });

  function withLock(fn) {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => {},
      () => {}
    );
    return run;
  }

  function readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT" && arguments.length > 1) return fallback;
      if (error.code === "ENOENT") throw httpError(500, "The site content isn't available.");
      throw httpError(500, "The site content couldn't be read.");
    }
  }

  function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
    fs.renameSync(tmp, file);
  }

  function readContent() {
    const parsed = readJson(contentFile, { shows: [], gallery: [] });
    return {
      shows: Array.isArray(parsed.shows) ? parsed.shows : [],
      gallery: Array.isArray(parsed.gallery) ? parsed.gallery : [],
    };
  }

  function publicContent(content) {
    return {
      shows: content.shows.map((show) => ({
        id: show.id,
        date: show.date,
        venue: show.venue,
        city: show.city || "",
        time: show.time || "",
        note: show.note || "",
        ticketUrl: show.ticketUrl || "",
      })),
      gallery: content.gallery.map((photo) => {
        const item = { id: photo.id, src: photo.src, alt: photo.alt };
        if (Number.isInteger(photo.width) && photo.width > 0) item.width = photo.width;
        if (Number.isInteger(photo.height) && photo.height > 0) item.height = photo.height;
        return item;
      }),
    };
  }

  function writeContent(content) {
    writeJson(contentFile, publicContent(content));
  }

  function readAuth() {
    const parsed = readJson(authFile);
    if (!parsed || typeof parsed.passwordHash !== "string") {
      throw httpError(500, "Admin sign-in isn't set up.");
    }
    return parsed;
  }

  function cookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || "").split(";")) {
      const index = part.indexOf("=");
      if (index === -1) continue;
      const key = part.slice(0, index).trim();
      try {
        out[key] = decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        out[key] = "";
      }
    }
    return out;
  }

  function currentSession(req) {
    const token = cookies(req).fg_session;
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expires <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function requireSession(req) {
    if (!currentSession(req)) throw httpError(401, "Log in to do that.");
  }

  function assertBrowserWrite(req) {
    if (req.headers["x-forest-admin"] !== "1") {
      throw httpError(403, "This request was rejected.");
    }
  }

  function clientKey(req) {
    return req.socket.remoteAddress || "unknown";
  }

  function assertLoginAllowed(req) {
    const attempt = attempts.get(clientKey(req));
    if (attempt && attempt.lockedUntil > Date.now()) {
      throw httpError(429, "Too many tries. Wait a few minutes and try again.");
    }
  }

  function recordFailure(req) {
    const key = clientKey(req);
    const attempt = attempts.get(key) || { fails: 0, lockedUntil: 0 };
    if (attempt.lockedUntil <= Date.now() && attempt.fails >= loginLimit) attempt.fails = 0;
    attempt.fails += 1;
    if (attempt.fails >= loginLimit) {
      attempt.lockedUntil = Date.now() + LOCK_MS;
      attempt.fails = 0;
    }
    attempts.set(key, attempt);
  }

  function clearFailures(req) {
    attempts.delete(clientKey(req));
  }

  function cookie(req, token, maxAge) {
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    return `fg_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
  }

  function startSession(req, res) {
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, { expires: Date.now() + SESSION_MS });
    res.setHeader("Set-Cookie", cookie(req, token, Math.floor(SESSION_MS / 1000)));
  }

  function clearSession(req, res) {
    const session = currentSession(req);
    if (session) sessions.delete(session.token);
    res.setHeader("Set-Cookie", cookie(req, "", 0));
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw httpError(413, "That photo is too big. Keep it under 8 MB.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  function readPayload(buffer) {
    if (!buffer.length) throw httpError(400, "The request was empty.");
    try {
      return JSON.parse(buffer.toString("utf8"));
    } catch {
      throw httpError(400, "That request wasn't valid.");
    }
  }

  function saveUpload(image) {
    const name = `${crypto.randomUUID()}.${image.ext}`;
    fs.writeFileSync(path.join(uploadDir, name), image.buffer);
    return `assets/images/uploads/${name}`;
  }

  function deleteUpload(src) {
    const prefix = "assets/images/uploads/";
    if (typeof src !== "string" || !src.startsWith(prefix)) return;
    const name = src.slice(prefix.length);
    if (!UPLOAD_NAME.test(name)) return;
    fs.rmSync(path.join(uploadDir, name), { force: true });
  }

  function findShow(content, id) {
    const show = content.shows.find((item) => item.id === id);
    if (!show) throw httpError(404, "That show is no longer on the site.");
    return show;
  }

  function findPhoto(content, id) {
    const photo = content.gallery.find((item) => item.id === id);
    if (!photo) throw httpError(404, "That photo is no longer in the gallery.");
    return photo;
  }

  async function login(req, res) {
    assertBrowserWrite(req);
    assertLoginAllowed(req);
    const payload = readPayload(await readBody(req));
    const password = normalizePassword(payload && payload.password);
    const auth = readAuth();
    if (!password || !verifyPassword(password, auth.passwordHash)) {
      recordFailure(req);
      throw httpError(401, "That password isn't right.");
    }
    clearFailures(req);
    startSession(req, res);
    sendJson(res, 200, { ok: true });
  }

  async function changePassword(req, res) {
    assertBrowserWrite(req);
    requireSession(req);
    const payload = readPayload(await readBody(req));
    const current = normalizePassword(payload && payload.current);
    const next = normalizePassword(payload && payload.password);
    if (next.length < 10 || next.length > 200) {
      throw httpError(400, "Use at least 10 characters for the new password.");
    }
    await withLock(async () => {
      const auth = readAuth();
      if (!verifyPassword(current, auth.passwordHash)) {
        throw httpError(401, "The current password isn't right.");
      }
      writeJson(authFile, { passwordHash: hashPassword(next) });
    });
    sessions.clear();
    clearSession(req, res);
    sendJson(res, 200, { ok: true });
  }

  async function createShow(req, res) {
    assertBrowserWrite(req);
    requireSession(req);
    const fields = cleanShow(readPayload(await readBody(req)));
    const content = await withLock(async () => {
      const next = readContent();
      if (next.shows.length >= 100) throw httpError(400, "Remove an old show before adding another.");
      next.shows.push({ id: crypto.randomUUID(), ...fields });
      writeContent(next);
      return next;
    });
    sendJson(res, 201, publicContent(content));
  }

  async function updateShow(req, res, id) {
    assertBrowserWrite(req);
    requireSession(req);
    if (!ID_PATTERN.test(id)) throw httpError(404, "That show is no longer on the site.");
    const fields = cleanShow(readPayload(await readBody(req)));
    const content = await withLock(async () => {
      const next = readContent();
      const show = findShow(next, id);
      Object.assign(show, fields);
      writeContent(next);
      return next;
    });
    sendJson(res, 200, publicContent(content));
  }

  async function deleteShow(req, res, id) {
    assertBrowserWrite(req);
    requireSession(req);
    if (!ID_PATTERN.test(id)) throw httpError(404, "That show is no longer on the site.");
    const content = await withLock(async () => {
      const next = readContent();
      findShow(next, id);
      next.shows = next.shows.filter((show) => show.id !== id);
      writeContent(next);
      return next;
    });
    sendJson(res, 200, publicContent(content));
  }

  async function createPhoto(req, res) {
    assertBrowserWrite(req);
    requireSession(req);
    const payload = readPayload(await readBody(req));
    const alt = requiredText(payload && payload.alt, 300, "Describe the photo.", "Keep the description under 300 characters.");
    const image = decodeImage(payload && payload.dataBase64);
    const content = await withLock(async () => {
      const next = readContent();
      if (next.gallery.length >= 200) throw httpError(400, "Remove a photo before adding another.");
      const src = saveUpload(image);
      next.gallery.push({ id: crypto.randomUUID(), src, alt, ...dimensions(image) });
      writeContent(next);
      return next;
    });
    sendJson(res, 201, publicContent(content));
  }

  async function updatePhoto(req, res, id) {
    assertBrowserWrite(req);
    requireSession(req);
    if (!ID_PATTERN.test(id)) throw httpError(404, "That photo is no longer in the gallery.");
    const payload = readPayload(await readBody(req));
    const alt = requiredText(payload && payload.alt, 300, "Describe the photo.", "Keep the description under 300 characters.");
    const image = payload && payload.dataBase64 ? decodeImage(payload.dataBase64) : null;
    const content = await withLock(async () => {
      const next = readContent();
      const photo = findPhoto(next, id);
      photo.alt = alt;
      if (image) {
        const src = saveUpload(image);
        deleteUpload(photo.src);
        photo.src = src;
        delete photo.width;
        delete photo.height;
        Object.assign(photo, dimensions(image));
      }
      writeContent(next);
      return next;
    });
    sendJson(res, 200, publicContent(content));
  }

  async function deletePhoto(req, res, id) {
    assertBrowserWrite(req);
    requireSession(req);
    if (!ID_PATTERN.test(id)) throw httpError(404, "That photo is no longer in the gallery.");
    const content = await withLock(async () => {
      const next = readContent();
      const photo = findPhoto(next, id);
      deleteUpload(photo.src);
      next.gallery = next.gallery.filter((item) => item.id !== id);
      writeContent(next);
      return next;
    });
    sendJson(res, 200, publicContent(content));
  }

  async function orderGallery(req, res) {
    assertBrowserWrite(req);
    requireSession(req);
    const payload = readPayload(await readBody(req));
    const ids = payload && Array.isArray(payload.ids) ? payload.ids : null;
    if (!ids || ids.some((id) => typeof id !== "string" || !ID_PATTERN.test(id))) {
      throw httpError(400, "The gallery order wasn't valid.");
    }
    const content = await withLock(async () => {
      const next = readContent();
      const current = next.gallery.map((photo) => photo.id);
      const unique = new Set(ids);
      const same = ids.length === current.length && unique.size === ids.length && current.every((id) => unique.has(id));
      if (!same) throw httpError(400, "The gallery order wasn't valid.");
      const byId = new Map(next.gallery.map((photo) => [photo.id, photo]));
      next.gallery = ids.map((id) => byId.get(id));
      writeContent(next);
      return next;
    });
    sendJson(res, 200, publicContent(content));
  }

  function pathnameOf(req) {
    const raw = String(req.url || "/").split("?")[0];
    let decoded;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      throw httpError(400, "That address isn't valid.");
    }
    if (!decoded.startsWith("/") || decoded.includes("\0")) throw httpError(400, "That address isn't valid.");
    return decoded.length > 1 ? decoded.replace(/\/+$/, "") : decoded;
  }

  function sendJson(res, status, body, extra) {
    if (res.headersSent || res.writableEnded) return;
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(payload),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": contentSecurityPolicy(),
      ...extra,
    });
    res.end(payload);
  }

  function contentSecurityPolicy() {
    return [
      "default-src 'self'",
      "img-src 'self' blob:",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "script-src 'self'",
      "frame-src https://open.spotify.com",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
    ].join("; ");
  }

  function isBlocked(relative) {
    const parts = relative.split("/");
    if (parts.some((part) => !part || part === ".." || part.startsWith("."))) return true;
    if (parts[0] === "data" || parts[0] === "test" || parts[0] === "node_modules") return true;
    const base = parts[parts.length - 1];
    return base === "server.js" || base === "package.json" || base === "package-lock.json";
  }

  function serveFile(res, file, extension, directory) {
    let realDirectory;
    let realFile;
    try {
      realDirectory = fs.realpathSync(directory);
      realFile = fs.realpathSync(file);
    } catch {
      throw httpError(404, "Not found.");
    }
    if (realFile !== realDirectory && !realFile.startsWith(realDirectory + path.sep)) {
      throw httpError(404, "Not found.");
    }
    const stat = fs.statSync(realFile);
    if (!stat.isFile()) throw httpError(404, "Not found.");
    const type = TYPES[extension.toLowerCase()];
    if (!type) throw httpError(404, "Not found.");
    const cache = extension === ".html" || extension === ".js" || extension === ".css" || extension === ".json" ? "no-store" : "public, max-age=86400";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": stat.size,
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": contentSecurityPolicy(),
    });
    fs.createReadStream(realFile).pipe(res);
  }

  function serveStatic(res, pathname) {
    let relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    if (pathname === "/admin") relative = "admin/index.html";
    if (isBlocked(relative)) throw httpError(404, "Not found.");
    if (relative.startsWith("assets/images/uploads/")) {
      const name = relative.slice("assets/images/uploads/".length);
      if (!UPLOAD_NAME.test(name)) throw httpError(404, "Not found.");
      return serveFile(res, path.join(uploadDir, name), path.extname(name), uploadDir);
    }
    return serveFile(res, path.resolve(root, relative), path.extname(relative), root);
  }

  async function route(req, res) {
    const pathname = pathnameOf(req);

    if (pathname === "/api/login" && req.method === "POST") return login(req, res);
    if (pathname === "/api/logout" && req.method === "POST") {
      assertBrowserWrite(req);
      clearSession(req, res);
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === "/api/session" && req.method === "GET") {
      return sendJson(res, 200, { ok: Boolean(currentSession(req)) });
    }
    if ((pathname === "/api/content" || pathname === "/content/site.json") && req.method === "GET") {
      return sendJson(res, 200, publicContent(readContent()));
    }
    if (pathname === "/api/admin/password" && req.method === "POST") return changePassword(req, res);
    if (pathname === "/api/admin/shows" && req.method === "POST") return createShow(req, res);
    if (pathname === "/api/admin/gallery" && req.method === "POST") return createPhoto(req, res);
    if (pathname === "/api/admin/gallery/order" && req.method === "POST") return orderGallery(req, res);

    const showMatch = /^\/api\/admin\/shows\/([^/]+)$/.exec(pathname);
    if (showMatch && req.method === "PATCH") return updateShow(req, res, showMatch[1]);
    if (showMatch && req.method === "DELETE") return deleteShow(req, res, showMatch[1]);

    const photoMatch = /^\/api\/admin\/gallery\/([^/]+)$/.exec(pathname);
    if (photoMatch && req.method === "PATCH") return updatePhoto(req, res, photoMatch[1]);
    if (photoMatch && req.method === "DELETE") return deletePhoto(req, res, photoMatch[1]);

    if (pathname.startsWith("/api/")) throw httpError(404, "Not found.");
    if (req.method !== "GET") throw httpError(405, "That action isn't available.");
    return serveStatic(res, pathname);
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((error) => {
      const status = error.status || 500;
      if (status >= 500 && !error.status) console.error(error);
      sendJson(res, status, { error: error.status ? error.message : "Something went wrong. Try again." });
    });
  });

  return server;
}

if (require.main === module) {
  const authFile = path.join(ROOT, "data", "auth.json");
  if (!fs.existsSync(authFile)) {
    console.error("Missing data/auth.json. The admin portal needs a password hash before it can start.");
    process.exit(1);
  }
  const server = createServer();
  server.listen(PORT, HOST, () => {
    const address = server.address();
    console.log(`Forest Green site at http://localhost:${address.port}/`);
    console.log(`Admin portal at http://localhost:${address.port}/admin`);
  });
}

module.exports = { createServer, hashPassword, normalizePassword };
