(function () {
  "use strict";

  const LOCAL_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
  const AMPLIFY_MAX_IMAGE_BYTES = 6 * 1024 * 1024;
  const DEFAULT_ADMIN_EMAIL = "admin@forestgreen.com.au";
  const SHOW_COLUMNS = "id,show_date,venue,city,show_time,note,ticket_url";
  const GALLERY_COLUMNS = "id,src,alt,width,height,sort_order";
  const state = { shows: [], gallery: [], editingId: null };

  const $ = (id) => document.getElementById(id);

  function amplifyClient() {
    return window.forestBackend || null;
  }

  function adminEmail() {
    const configured = window.forestAdminEmail;
    if (typeof configured === "string" && configured.trim()) return configured.trim();
    return DEFAULT_ADMIN_EMAIL;
  }

  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "hidden") node.hidden = Boolean(value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function setText(id, message) {
    $(id).textContent = message || "";
  }

  function showLogin(message) {
    document.body.dataset.state = "login";
    $("login-view").hidden = false;
    $("app-view").hidden = true;
    setText("login-error", message || "");
  }

  function showApp() {
    document.body.dataset.state = "app";
    $("login-view").hidden = true;
    $("app-view").hidden = false;
    setText("login-error", "");
    setText("signed-in-label", "Admin");
  }

  function status(message) {
    setText("status", message || "");
  }

  const SERVER_UNREACHABLE = "Can't reach the admin server. In the site folder, run npm start, then open http://localhost:3000/admin.";
  const BACKEND_UNREACHABLE = "Can't reach the Amplify backend. Check the connection and try again.";

  function normalizePassword(value) {
    let password = String(value || "")
      .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212\uFE58\uFE63\uFF0D]/g, "-")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .trim();
    const wrapped = password.match(/^(?:`([\s\S]+)`|"([\s\S]+)"|'([\s\S]+)'|\u201C([\s\S]+)\u201D|\u2018([\s\S]+)\u2019)$/);
    if (wrapped) password = wrapped.slice(1).find(Boolean).trim();
    return password;
  }

  function authMessage(error) {
    if (!error || error.status === 0) return BACKEND_UNREACHABLE;
    const known = {
      INVALID_EMAIL_OR_PASSWORD: "Invalid password",
      PASSWORD_TOO_SHORT: "Use at least 10 characters for the new password.",
      PASSWORD_TOO_LONG: "That password is too long.",
      EMAIL_PASSWORD_DISABLED: "Email sign-in is turned off on the backend.",
      VALIDATION_ERROR: "Check the password and try again.",
      MISSING_FIELD: "Enter password",
    };
    if (known[error.code]) return known[error.code];
    if (error.status === 401) return "Invalid password";
    console.warn(error.code, error.message);
    return "Something went wrong. Try again.";
  }

  function loginErrorMessage(error) {
    if (!error || error.status === 0) return BACKEND_UNREACHABLE;
    if (error.code === "MISSING_FIELD") return "Enter password";
    if (
      error.code === "INVALID_EMAIL_OR_PASSWORD" ||
      error.code === "VALIDATION_ERROR" ||
      error.status === 401
    ) {
      return "Invalid password";
    }
    return authMessage(error);
  }

  function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  async function amplifyCall(promise, fallback) {
    let result;
    try {
      result = await promise;
    } catch {
      throw fail(0, BACKEND_UNREACHABLE);
    }
    if (!result || result.error) {
      const cause = result && result.error;
      const status = (cause && cause.status) || 0;
      if (status === 401) throw fail(401, "Log in to do that.");
      if (cause) console.warn(cause.code, cause.message);
      throw fail(status === 409 ? 400 : status, fallback || "Something went wrong. Try again.");
    }
    return result.data;
  }

  function mapShow(row) {
    return {
      id: String(row.id),
      date: row.show_date,
      venue: row.venue,
      city: row.city || "",
      time: row.show_time || "",
      note: row.note || "",
      ticketUrl: row.ticket_url || "",
    };
  }

  function mapPhoto(row) {
    const photo = {
      id: String(row.id),
      src: row.src,
      alt: row.alt || "",
      sortOrder: Number.isInteger(row.sort_order) ? row.sort_order : 0,
    };
    if (Number.isInteger(row.width) && row.width > 0) photo.width = row.width;
    if (Number.isInteger(row.height) && row.height > 0) photo.height = row.height;
    return photo;
  }

  function squash(value) {
    return String(value == null ? "" : value).replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  }

  function requiredText(value, max, emptyMessage, longMessage) {
    const text = squash(value);
    if (!text) throw new Error(emptyMessage);
    if (text.length > max) throw new Error(longMessage);
    return text;
  }

  function optionalText(value, max, longMessage) {
    const text = squash(value);
    if (text.length > max) throw new Error(longMessage);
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
    if (text.length > 300) throw new Error("That ticket link is too long.");
    let url;
    try {
      url = new URL(text);
    } catch {
      throw new Error("Enter a full ticket link, starting with https://.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Enter a full ticket link, starting with https://.");
    }
    return url.href;
  }

  function cleanShow(input) {
    if (!isRealDate(input.date)) throw new Error("Enter a real date.");
    return {
      date: input.date,
      venue: requiredText(input.venue, 120, "Add a venue.", "Keep the venue under 120 characters."),
      city: optionalText(input.city, 80, "Keep the city under 80 characters."),
      time: optionalText(input.time, 40, "Keep the time under 40 characters."),
      note: optionalText(input.note, 200, "Keep the note under 200 characters."),
      ticketUrl: cleanTicket(input.ticketUrl),
    };
  }

  function showRow(fields) {
    return {
      show_date: fields.date,
      venue: fields.venue,
      city: fields.city,
      show_time: fields.time,
      note: fields.note,
      ticket_url: fields.ticketUrl,
    };
  }

  function cleanImageUrl(value) {
    const text = squash(value);
    if (!text) return "";
    if (text.length > 2000) throw new Error("That image link is too long.");
    let url;
    try {
      url = new URL(text);
    } catch {
      throw new Error("Enter a full image link, starting with https://.");
    }
    if (url.protocol !== "https:") throw new Error("Enter a full image link, starting with https://.");
    return url.href;
  }

  function u16be(bytes, offset) {
    return (bytes[offset] << 8) | bytes[offset + 1];
  }

  function u16le(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function u32be(bytes, offset) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  }

  function u32le(bytes, offset) {
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  }

  function jpegSize(bytes) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return {};
      const marker = bytes[offset + 1];
      if (marker === 0xd8) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return {};
      const length = u16be(bytes, offset + 2);
      if (length < 2 || offset + 2 + length > bytes.length) return {};
      const isStart = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isStart) return { height: u16be(bytes, offset + 5), width: u16be(bytes, offset + 7) };
      offset += 2 + length;
    }
    return {};
  }

  function pngSize(bytes) {
    if (bytes.length < 24) return {};
    const ihdr = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (ihdr !== "IHDR") return {};
    return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
  }

  function webpSize(bytes) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8X" && bytes.length >= 30) {
      return {
        width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
        height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
      };
    }
    if (chunk === "VP8 " && bytes.length >= 30 && (bytes[20] & 1) === 0) {
      return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
    }
    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = u32le(bytes, 21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    return {};
  }

  function sniffImage(bytes) {
    if (!bytes || bytes.length < 12) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return Object.assign({ mime: "image/jpeg" }, jpegSize(bytes));
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return Object.assign({ mime: "image/png" }, pngSize(bytes));
    }
    const gif = String.fromCharCode.apply(null, bytes.subarray(0, 6));
    if (gif === "GIF87a" || gif === "GIF89a") {
      return { mime: "image/gif", width: u16le(bytes, 6), height: u16le(bytes, 8) };
    }
    const riff = String.fromCharCode.apply(null, bytes.subarray(0, 4));
    const webp = String.fromCharCode.apply(null, bytes.subarray(8, 12));
    if (riff === "RIFF" && webp === "WEBP") return Object.assign({ mime: "image/webp" }, webpSize(bytes));
    return null;
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const size = 0x2000;
    for (let index = 0; index < bytes.length; index += size) {
      binary += String.fromCharCode.apply(null, bytes.subarray(index, index + size));
    }
    return btoa(binary);
  }

  function measureImage(src) {
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth || null, height: image.naturalHeight || null });
      image.onerror = () => resolve({});
      image.src = src;
    });
  }

  function sizeFields(image) {
    const fields = { src: image.src };
    if (Number.isInteger(image.width) && image.width > 0 && image.width < 20000) fields.width = image.width;
    if (Number.isInteger(image.height) && image.height > 0 && image.height < 20000) fields.height = image.height;
    return fields;
  }

  async function readUpload(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length || bytes.length > AMPLIFY_MAX_IMAGE_BYTES) {
      throw new Error("That photo is too big. Keep it under 6 MB.");
    }
    const image = sniffImage(bytes);
    if (!image) throw new Error("Use a JPEG, PNG, WEBP or GIF.");
    const src = "data:" + image.mime + ";base64," + bytesToBase64(bytes);
    if (src.length > 9500000) throw new Error("That photo is too big. Keep it under 6 MB.");
    let width = image.width;
    let height = image.height;
    if (!width || !height) {
      const measured = await measureImage(src);
      width = measured.width;
      height = measured.height;
    }
    return sizeFields({ src, width, height });
  }

  async function imageFields(file, imageUrl) {
    if (file) return readUpload(file);
    const link = cleanImageUrl(imageUrl);
    if (!link) return null;
    const measured = await measureImage(link);
    return sizeFields({ src: link, width: measured.width, height: measured.height });
  }

  async function api(path, { method = "GET", body } = {}) {
    let response;
    try {
      response = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: {
          "X-Forest-Admin": "1",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw fail(0, SERVER_UNREACHABLE);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw fail(response.status, payload.error || SERVER_UNREACHABLE);
    return payload;
  }

  function parseDate(value) {
    const [year, month, day] = String(value).split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  const dateFormat = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" });

  function orderedShows(shows) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const upcoming = [];
    const past = [];
    shows.forEach((show) => {
      const when = parseDate(show.date);
      if (Number.isNaN(when.getTime())) return;
      (when >= today ? upcoming : past).push(show);
    });
    upcoming.sort((a, b) => a.date.localeCompare(b.date));
    past.sort((a, b) => b.date.localeCompare(a.date));
    return [
      ...upcoming.map((show) => ({ ...show, past: false })),
      ...past.map((show) => ({ ...show, past: true })),
    ];
  }

  function safeSrc(src) {
    if (typeof src !== "string" || src.includes("..")) return "";
    if (/^assets\/images\/[A-Za-z0-9_./-]+$/.test(src)) return "/" + src;
    if (/^data:image\/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) return src;
    try {
      const url = new URL(src);
      if (url.protocol === "https:") return url.href;
    } catch {
      return "";
    }
    return "";
  }

  function renderShows() {
    const list = $("show-list");
    const shows = orderedShows(state.shows);
    if (!shows.length) {
      list.replaceChildren(h("li", { class: "empty-row" }, "No shows yet."));
      return;
    }
    list.replaceChildren(
      ...shows.map((show) => {
        const when = parseDate(show.date);
        const meta = [show.city, show.time].filter(Boolean).join(" · ");
        return h("li", { class: "admin-show" },
          h("div", { class: "admin-show-main" },
            h("p", { class: "show-when" },
              h("time", { datetime: show.date }, dateFormat.format(when)),
              " ",
              h("span", { class: show.past ? "tag tag-past" : "tag" }, show.past ? "Past" : "Upcoming")
            ),
            h("h3", null, show.venue),
            meta ? h("p", null, meta) : null,
            show.note ? h("p", { class: "muted" }, show.note) : null,
            show.ticketUrl ? h("p", { class: "muted" }, show.ticketUrl) : null
          ),
          h("div", { class: "row-actions" },
            h("button", { class: "button button-ghost button-small", type: "button", "data-edit-show": show.id }, "Edit"),
            h("button", { class: "button button-danger button-small", type: "button", "data-remove-show": show.id }, "Remove")
          )
        );
      })
    );
  }

  function renderGallery() {
    const list = $("gallery-list");
    if (!state.gallery.length) {
      list.replaceChildren(h("li", { class: "empty-row" }, "No photos yet."));
      return;
    }
    const live = Boolean(amplifyClient());
    list.replaceChildren(
      ...state.gallery.map((photo, index) => {
        const src = safeSrc(photo.src);
        return h("li", { class: "photo-card" },
          src ? h("img", { src, alt: photo.alt || "", width: photo.width || null, height: photo.height || null }) : h("p", null, "Photo missing"),
          h("label", { class: "field" },
            "Description",
            h("input", { type: "text", value: photo.alt || "", maxlength: "300", "data-alt-for": photo.id, autocomplete: "off" })
          ),
          h("label", { class: "field" },
            "Replace image",
            h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif", "data-file-for": photo.id })
          ),
          live ? h("label", { class: "field" },
            "Or image link",
            h("input", { type: "url", placeholder: "https://", maxlength: "2000", "data-url-for": photo.id, autocomplete: "off" })
          ) : null,
          h("div", { class: "row-actions" },
            h("button", { class: "button button-primary button-small", type: "button", "data-save-photo": photo.id }, "Save photo"),
            h("button", { class: "button button-ghost button-small", type: "button", "data-move-photo": photo.id, "data-delta": "-1", disabled: index === 0 }, "Earlier"),
            h("button", { class: "button button-ghost button-small", type: "button", "data-move-photo": photo.id, "data-delta": "1", disabled: index === state.gallery.length - 1 }, "Later"),
            h("button", { class: "button button-danger button-small", type: "button", "data-remove-photo": photo.id }, "Remove")
          )
        );
      })
    );
  }

  function render() {
    renderShows();
    renderGallery();
  }

  async function loadContent() {
    const backend = amplifyClient();
    if (!backend) return api("/api/content");
    const shows = await amplifyCall(
      backend.from("shows").select(SHOW_COLUMNS).order("show_date", { ascending: true }),
      "The shows couldn't be loaded."
    );
    const gallery = await amplifyCall(
      backend.from("gallery_items").select(GALLERY_COLUMNS).order("sort_order", { ascending: true }),
      "The gallery couldn't be loaded."
    );
    return {
      shows: (shows || []).map(mapShow),
      gallery: (gallery || []).map(mapPhoto),
    };
  }

  async function refresh() {
    const content = await loadContent();
    state.shows = content.shows || [];
    state.gallery = content.gallery || [];
    render();
  }

  function showFields() {
    return {
      date: $("show-date").value,
      venue: $("show-venue").value,
      city: $("show-city").value,
      time: $("show-time").value,
      note: $("show-note").value,
      ticketUrl: $("show-ticket").value,
    };
  }

  async function saveShow(id, fields) {
    const backend = amplifyClient();
    if (!backend) {
      if (id) return api("/api/admin/shows/" + encodeURIComponent(id), { method: "PATCH", body: fields });
      return api("/api/admin/shows", { method: "POST", body: fields });
    }
    const cleaned = cleanShow(fields);
    if (id) {
      const rows = await amplifyCall(
        backend.from("shows").update(showRow(cleaned)).eq("id", id).select("id"),
        "That show wasn't valid."
      );
      if (!rows || !rows.length) throw fail(404, "That show is no longer on the site.");
      return;
    }
    if (state.shows.length >= 100) throw new Error("Remove an old show before adding another.");
    await amplifyCall(
      backend.from("shows").insert(showRow(cleaned)).select("id"),
      "That show wasn't valid."
    );
  }

  async function removeShow(id) {
    const backend = amplifyClient();
    if (!backend) return api("/api/admin/shows/" + encodeURIComponent(id), { method: "DELETE" });
    const rows = await amplifyCall(
      backend.from("shows").delete().eq("id", id).select("id"),
      "That show is no longer on the site."
    );
    if (!rows || !rows.length) throw fail(404, "That show is no longer on the site.");
  }

  function nextSortOrder() {
    const orders = state.gallery.map((photo) => Number(photo.sortOrder) || 0);
    return orders.length ? Math.max.apply(null, orders) + 1 : 0;
  }

  async function addPhoto(alt, file, imageUrl) {
    const backend = amplifyClient();
    if (!backend) {
      if (!file) throw new Error("Choose a photo.");
      const dataBase64 = await fileToBase64(file);
      return api("/api/admin/gallery", { method: "POST", body: { alt, dataBase64 } });
    }
    const description = requiredText(alt, 300, "Describe the photo.", "Keep the description under 300 characters.");
    const image = await imageFields(file, imageUrl);
    if (!image) throw new Error("Choose a photo or paste an https image link.");
    if (state.gallery.length >= 200) throw new Error("Remove a photo before adding another.");
    await amplifyCall(
      backend.from("gallery_items").insert(Object.assign({ alt: description, sort_order: nextSortOrder() }, image)).select("id"),
      "That photo couldn't be saved."
    );
  }

  async function savePhoto(id, alt, file, imageUrl) {
    const backend = amplifyClient();
    if (!backend) {
      const body = { alt };
      if (file) body.dataBase64 = await fileToBase64(file);
      return api("/api/admin/gallery/" + encodeURIComponent(id), { method: "PATCH", body });
    }
    const description = requiredText(alt, 300, "Describe the photo.", "Keep the description under 300 characters.");
    const body = { alt: description };
    const image = await imageFields(file, imageUrl);
    if (image) Object.assign(body, image);
    const rows = await amplifyCall(
      backend.from("gallery_items").update(body).eq("id", id).select("id"),
      "That photo couldn't be saved."
    );
    if (!rows || !rows.length) throw fail(404, "That photo is no longer in the gallery.");
  }

  async function removePhoto(id) {
    const backend = amplifyClient();
    if (!backend) return api("/api/admin/gallery/" + encodeURIComponent(id), { method: "DELETE" });
    const rows = await amplifyCall(
      backend.from("gallery_items").delete().eq("id", id).select("id"),
      "That photo is no longer in the gallery."
    );
    if (!rows || !rows.length) throw fail(404, "That photo is no longer in the gallery.");
  }

  async function orderGallery(ids) {
    const backend = amplifyClient();
    if (!backend) return api("/api/admin/gallery/order", { method: "POST", body: { ids } });
    const current = state.gallery.map((photo) => photo.id);
    const unique = new Set(ids);
    const same = ids.length === current.length && unique.size === ids.length && current.every((id) => unique.has(id));
    if (!same) throw new Error("The gallery order wasn't valid.");
    for (let index = 0; index < ids.length; index += 1) {
      const rows = await amplifyCall(
        backend.from("gallery_items").update({ sort_order: index }).eq("id", ids[index]).select("id"),
        "The gallery order wasn't valid."
      );
      if (!rows || !rows.length) throw new Error("The gallery order wasn't valid.");
    }
  }

  function resetShowForm() {
    state.editingId = null;
    $("show-form").reset();
    $("show-form-title").textContent = "Add a show";
    $("show-submit").textContent = "Add show";
    $("show-cancel").hidden = true;
    setText("show-error", "");
  }

  function fillShowForm(show) {
    state.editingId = show.id;
    $("show-date").value = show.date;
    $("show-venue").value = show.venue || "";
    $("show-city").value = show.city || "";
    $("show-time").value = show.time || "";
    $("show-note").value = show.note || "";
    $("show-ticket").value = show.ticketUrl || "";
    $("show-form-title").textContent = "Edit show";
    $("show-submit").textContent = "Save show";
    $("show-cancel").hidden = false;
    setText("show-error", "");
    $("show-venue").focus();
  }

  async function withButton(button, fn) {
    if (button) button.disabled = true;
    try {
      await fn();
    } finally {
      if (button) button.disabled = false;
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        resolve(result.slice(result.indexOf(",") + 1));
      };
      reader.onerror = () => reject(new Error("That photo couldn't be read."));
      reader.readAsDataURL(file);
    });
  }

  function chosenFile(input) {
    const file = input && input.files && input.files[0];
    if (!file) return null;
    const max = amplifyClient() ? AMPLIFY_MAX_IMAGE_BYTES : LOCAL_MAX_IMAGE_BYTES;
    if (file.size > max) {
      throw new Error("That photo is too big. Keep it under " + (max === AMPLIFY_MAX_IMAGE_BYTES ? "6" : "8") + " MB.");
    }
    return file;
  }

  function configureLogin() {
    const live = Boolean(amplifyClient());
    $("photo-file").required = !live;
    $("photo-url-field").hidden = !live;
    if (live) {
      $("gallery-intro").textContent = "JPEG, PNG, WEBP or GIF, up to 6 MB, or an https image link. Uploaded photos are stored in the database, so a large gallery is slower to open. Photos already on the site stay as files.";
    }
  }

  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    await withButton(button, async () => {
      try {
        const password = normalizePassword($("password").value);
        if (!password) throw new Error("Enter password");
        const backend = amplifyClient();
        if (backend) {
          let result;
          try {
            result = await backend.auth.signIn.email({
              email: adminEmail(),
              password,
            });
          } catch {
            throw new Error(BACKEND_UNREACHABLE);
          }
          const data = result && result.data;
          const error = result && result.error;
          if (error || !data || !data.session) throw new Error(loginErrorMessage(error));
        } else {
          try {
            await api("/api/login", { method: "POST", body: { password } });
          } catch (error) {
            if (error.status === 401) throw new Error("Invalid password");
            throw error;
          }
        }
        $("password").value = "";
        await refresh();
        showApp();
        status("");
      } catch (error) {
        setText("login-error", error.message);
      }
    });
  });

  $("logout").addEventListener("click", async () => {
    try {
      const backend = amplifyClient();
      if (backend) await backend.auth.signOut();
      else await api("/api/logout", { method: "POST" });
    } catch {
      // Clearing the form still leaves the portal if the request failed.
    }
    resetShowForm();
    showLogin();
  });

  $("show-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("show-submit");
    await withButton(button, async () => {
      try {
        const body = showFields();
        if (state.editingId) {
          await saveShow(state.editingId, body);
          status("Show updated.");
        } else {
          await saveShow(null, body);
          status("Show added.");
        }
        resetShowForm();
        await refresh();
      } catch (error) {
        if (error.status === 401) showLogin(error.message);
        else setText("show-error", error.message);
      }
    });
  });

  $("show-cancel").addEventListener("click", resetShowForm);

  $("show-list").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-edit-show]");
    if (edit) {
      const show = state.shows.find((item) => item.id === edit.dataset.editShow);
      if (show) fillShowForm(show);
      $("show-form").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const remove = event.target.closest("[data-remove-show]");
    if (!remove) return;
    if (remove.dataset.armed !== "1") {
      remove.dataset.armed = "1";
      remove.textContent = "Confirm remove";
      return;
    }
    await withButton(remove, async () => {
      try {
        await removeShow(remove.dataset.removeShow);
        if (state.editingId === remove.dataset.removeShow) resetShowForm();
        status("Show removed.");
        await refresh();
      } catch (error) {
        if (error.status === 401) showLogin(error.message);
        else status(error.message);
      }
    });
  });

  $("photo-file").addEventListener("change", () => {
    const preview = $("photo-preview");
    preview.replaceChildren();
    const file = $("photo-file").files && $("photo-file").files[0];
    if (!file) {
      preview.hidden = true;
      return;
    }
    const image = h("img", { src: URL.createObjectURL(file), alt: "" });
    image.onload = () => URL.revokeObjectURL(image.src);
    preview.append(image);
    preview.hidden = false;
  });

  $("photo-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("photo-submit");
    await withButton(button, async () => {
      try {
        const file = chosenFile($("photo-file"));
        await addPhoto($("photo-alt").value, file, $("photo-url").value);
        $("photo-form").reset();
        $("photo-preview").hidden = true;
        $("photo-preview").replaceChildren();
        setText("photo-error", "");
        status("Photo added.");
        await refresh();
      } catch (error) {
        if (error.status === 401) showLogin(error.message);
        else setText("photo-error", error.message);
      }
    });
  });

  $("gallery-list").addEventListener("click", async (event) => {
    const save = event.target.closest("[data-save-photo]");
    if (save) {
      const card = save.closest(".photo-card");
      await withButton(save, async () => {
        try {
          const file = chosenFile(card.querySelector("[data-file-for]"));
          const urlInput = card.querySelector("[data-url-for]");
          await savePhoto(save.dataset.savePhoto, card.querySelector("[data-alt-for]").value, file, urlInput ? urlInput.value : "");
          status(file ? "Photo replaced." : "Photo updated.");
          await refresh();
        } catch (error) {
          if (error.status === 401) showLogin(error.message);
          else status(error.message);
        }
      });
      return;
    }

    const move = event.target.closest("[data-move-photo]");
    if (move && !move.disabled) {
      const ids = state.gallery.map((photo) => photo.id);
      const index = ids.indexOf(move.dataset.movePhoto);
      const target = index + Number(move.dataset.delta);
      if (index < 0 || target < 0 || target >= ids.length) return;
      const next = ids.slice();
      const [id] = next.splice(index, 1);
      next.splice(target, 0, id);
      await withButton(move, async () => {
        try {
          await orderGallery(next);
          status("Gallery order saved.");
          await refresh();
        } catch (error) {
          if (error.status === 401) showLogin(error.message);
          else status(error.message);
        }
      });
      return;
    }

    const remove = event.target.closest("[data-remove-photo]");
    if (!remove) return;
    if (remove.dataset.armed !== "1") {
      remove.dataset.armed = "1";
      remove.textContent = "Confirm remove";
      return;
    }
    await withButton(remove, async () => {
      try {
        await removePhoto(remove.dataset.removePhoto);
        status("Photo removed.");
        await refresh();
      } catch (error) {
        if (error.status === 401) showLogin(error.message);
        else status(error.message);
      }
    });
  });

  $("password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const next = $("password-next").value;
    const confirm = $("password-confirm").value;
    if (next !== confirm) {
      setText("password-error", "Those new passwords don't match.");
      return;
    }
    const button = event.target.querySelector("button");
    await withButton(button, async () => {
      try {
        const backend = amplifyClient();
        if (backend) {
          const { error } = await backend.auth.changePassword({
            currentPassword: normalizePassword($("password-current").value),
            newPassword: normalizePassword(next),
          });
          if (error) {
            if (error.status === 401) throw new Error("The current password isn't right.");
            throw new Error(authMessage(error));
          }
          try {
            await backend.auth.signOut();
          } catch {
            // The password is already changed. Signing in again is the recovery.
          }
        } else {
          await api("/api/admin/password", {
            method: "POST",
            body: { current: normalizePassword($("password-current").value), password: normalizePassword(next) },
          });
        }
        event.target.reset();
        resetShowForm();
        showLogin("Password updated. Log in with the new one.");
      } catch (error) {
        if (error.status === 401 && /log in/i.test(error.message)) showLogin(error.message);
        else setText("password-error", error.message);
      }
    });
  });

  async function init() {
    configureLogin();
    const backend = amplifyClient();
    if (backend) {
      try {
        const { data, error } = await backend.auth.getSession();
        if (error) {
          showLogin(error.status === 0 ? BACKEND_UNREACHABLE : "");
          return;
        }
        if (!data || !data.session) {
          showLogin();
          return;
        }
        await refresh();
        showApp();
      } catch (error) {
        if (error.status === 401) showLogin(error.message);
        else showLogin(error.status === 0 ? BACKEND_UNREACHABLE : "");
      }
      return;
    }

    try {
      const response = await fetch("/api/session", {
        credentials: "same-origin",
        headers: { "X-Forest-Admin": "1" },
      });
      const session = await response.json().catch(() => ({}));
      if (!response.ok || !session.ok) {
        showLogin();
        return;
      }
      await refresh();
      showApp();
    } catch {
      showLogin("The admin portal isn't reachable. Start the site and try again.");
    }
  }

  init();
})();
