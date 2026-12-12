(function () {
  "use strict";

  const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
  const state = { shows: [], gallery: [], editingId: null };

  const $ = (id) => document.getElementById(id);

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
  }

  function status(message) {
    setText("status", message || "");
  }

  const SERVER_UNREACHABLE = "Can't reach the admin server. In the site folder, run npm start, then open http://localhost:3000/admin.";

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
      const error = new Error(SERVER_UNREACHABLE);
      error.status = 0;
      throw error;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || SERVER_UNREACHABLE);
      error.status = response.status;
      throw error;
    }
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
    return typeof src === "string" && /^assets\/images\/[A-Za-z0-9_./-]+$/.test(src) && !src.includes("..");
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
    list.replaceChildren(
      ...state.gallery.map((photo, index) => {
        const src = safeSrc(photo.src) ? "/" + photo.src : "";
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

  async function refresh() {
    const content = await api("/api/content");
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
    if (file.size > MAX_IMAGE_BYTES) throw new Error("That photo is too big. Keep it under 8 MB.");
    return file;
  }

  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    await withButton(button, async () => {
      try {
        await api("/api/login", { method: "POST", body: { password: normalizePassword($("password").value) } });
        $("password").value = "";
        await refresh();
        showApp();
        status("");
      } catch (error) {
        setText("login-error", error.message);
      }
    });
  });

  $("toggle-password").addEventListener("click", () => {
    const input = $("password");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("toggle-password").textContent = show ? "Hide" : "Show";
    input.focus();
  });

  $("logout").addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST" });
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
          await api("/api/admin/shows/" + encodeURIComponent(state.editingId), { method: "PATCH", body });
          status("Show updated.");
        } else {
          await api("/api/admin/shows", { method: "POST", body });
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
        await api("/api/admin/shows/" + encodeURIComponent(remove.dataset.removeShow), { method: "DELETE" });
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
        if (!file) throw new Error("Choose a photo.");
        const dataBase64 = await fileToBase64(file);
        await api("/api/admin/gallery", {
          method: "POST",
          body: { alt: $("photo-alt").value, dataBase64 },
        });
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
          const body = { alt: card.querySelector("[data-alt-for]").value };
          if (file) body.dataBase64 = await fileToBase64(file);
          await api("/api/admin/gallery/" + encodeURIComponent(save.dataset.savePhoto), { method: "PATCH", body });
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
          await api("/api/admin/gallery/order", { method: "POST", body: { ids: next } });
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
        await api("/api/admin/gallery/" + encodeURIComponent(remove.dataset.removePhoto), { method: "DELETE" });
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
        await api("/api/admin/password", {
          method: "POST",
          body: { current: normalizePassword($("password-current").value), password: normalizePassword(next) },
        });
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
