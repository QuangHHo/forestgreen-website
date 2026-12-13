"use strict";

const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const PUBLIC_FILES = ["index.html"];
const PUBLIC_DIRS = ["admin", "assets", "content", "css", "js"];
const SKIP_NAMES = new Set(["backend-client.entry.js"]);
const FORBIDDEN = new Set([
  "data",
  "test",
  "server.js",
  "package.json",
  "package-lock.json",
  "node_modules",
  "migrations",
  "scripts",
  ".secrets",
  ".git",
  "auth.json",
]);
const DEFAULT_ADMIN_EMAIL = "admin@forestgreen.com.au";

function adminEmailFrom(env) {
  const raw = env.AMPLIFY_ADMIN_EMAIL;
  const email = raw == null || String(raw).trim() === "" ? DEFAULT_ADMIN_EMAIL : String(raw).trim();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("AMPLIFY_ADMIN_EMAIL must be an email address.");
  }
  return email;
}

function buildSite(options = {}) {
  const root = path.resolve(options.root || path.join(__dirname, ".."));
  const outDir = path.resolve(options.outDir || path.join(root, "dist"));
  if (outDir === root) throw new Error("Refusing to build into the project root.");

  const env = options.env || process.env;
  const url = env.AMPLIFY_BACKEND_URL || "";
  const key = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY || "";
  if (Boolean(url) !== Boolean(key)) {
    throw new Error("Set both AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY, or leave both unset.");
  }
  const adminEmail = adminEmailFrom(env);

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const file of PUBLIC_FILES) {
    fs.copyFileSync(path.join(root, file), path.join(outDir, file));
  }
  for (const dir of PUBLIC_DIRS) {
    fs.cpSync(path.join(root, dir), path.join(outDir, dir), {
      recursive: true,
      filter(src) {
        return !SKIP_NAMES.has(path.basename(src));
      },
    });
  }

  esbuild.buildSync({
    absWorkingDir: root,
    entryPoints: [path.join(root, "js", "backend-client.entry.js")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["es2022"],
    minify: true,
    legalComments: "none",
    outfile: path.join(outDir, "js", "backend-client.js"),
    define: {
      __AMPLIFY_BACKEND_URL__: JSON.stringify(url),
      __AMPLIFY_BACKEND_PUBLISHABLE_KEY__: JSON.stringify(key),
      __AMPLIFY_ADMIN_EMAIL__: JSON.stringify(adminEmail),
    },
  });

  const leaked = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (FORBIDDEN.has(entry.name)) leaked.push(path.relative(outDir, path.join(dir, entry.name)));
      else if (entry.isDirectory()) walk(path.join(dir, entry.name));
    }
  }
  walk(outDir);
  if (leaked.length) {
    throw new Error("Build published files that must stay private: " + leaked.join(", "));
  }

  return { outDir, backendConfigured: Boolean(url && key), adminEmail };
}

module.exports = { buildSite };

if (require.main === module) {
  try {
    const result = buildSite();
    const where = path.relative(path.join(__dirname, ".."), result.outDir) || ".";
    if (result.backendConfigured) {
      console.log("Built " + where + "/ with the Amplify backend URL, publishable key, and admin email inlined.");
    } else {
      console.log("Built " + where + "/ without Amplify backend variables. Hosted /admin cannot sign in until a build injects them.");
    }
  } catch (error) {
    console.error(error.message || error);
    process.exit(1);
  }
}
