"use strict";
const crypto = require("crypto");
const https = require("https");

const MHOST = process.env.MHOST || "api3.aoneroom.com";
const BASE = "https://" + MHOST + "/wefeed-mobile-bff";
const SECRET_B64 = "NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==";
const UA = "com.community.mbox.in/50020130 (Linux; U; Android 14; en_IN; Pixel 8; Build/UD1A.230803.041; Cronet/145.0.7582.0)";
let visitorToken = null;

function b64(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Buffer.from(s, "base64");
}
function secret() { return b64(b64(SECRET_B64).toString("utf8")); }
function md5(v) { return crypto.createHash("md5").update(v).digest("hex"); }
function clientToken(ts) { const s = String(ts); return s + "," + md5(s.split("").reverse().join("")); }
function signature(method, url, body, ts) {
  const u = new URL(url);
  let path = u.pathname || "/";
  if (u.search && u.search.length > 1) {
    const pairs = [];
    for (const part of u.search.slice(1).split("&")) {
      if (!part) continue;
      const i = part.indexOf("=");
      pairs.push(i === -1 ? [part, ""] : [part.slice(0, i), part.slice(i + 1)]);
    }
    pairs.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    path += "?" + pairs.map(([k,v]) => k + "=" + v).join("&");
  }
  const bodyText = body == null ? "" : body;
  const canonical = [
    method.toUpperCase(), "application/json", "application/json",
    bodyText ? String(Buffer.byteLength(bodyText)) : "", String(ts),
    bodyText ? md5(Buffer.from(bodyText).subarray(0, 102400)) : "", path
  ].join("\n");
  return ts + "|2|" + crypto.createHmac("md5", secret()).update(canonical).digest("base64");
}
function requestUpstream(path, { method = "GET", query = {}, body = null, token = null } = {}) {
  const qs = Object.entries(query).filter(([,v]) => v !== undefined && v !== null && v !== "")
    .map(([k,v]) => k + "=" + encodeURIComponent(String(v))).join("&");
  const url = BASE + path + (qs ? "?" + qs : "");
  const signUrl = BASE + path + (Object.keys(query).length ? "?" + Object.entries(query).filter(([,v]) => v !== undefined && v !== null && v !== "").map(([k,v]) => k + "=" + String(v)).join("&") : "");
  const ts = Date.now();
  const bodyText = body == null ? null : (typeof body === "string" ? body : JSON.stringify(body));
  const headers = {
    "user-agent": UA, "accept": "application/json", "content-type": "application/json",
    "x-client-token": clientToken(ts),
    "x-tr-signature": signature(method, signUrl, bodyText, ts),
    "x-client-info": JSON.stringify({
      package_name: "com.community.mbox.in", version_name: "4.0.03.0920.03",
      version_code: 50020130, os: "android", os_version: "14",
      device_id: crypto.randomBytes(16).toString("hex"), brand: "Google",
      model: "Pixel 8", system_language: "en", net: "NETWORK_WIFI",
      region: "IN", timezone: "Asia/Calcutta", sp_code: ""
    }),
    "x-client-status": "0"
  };
  if (token || visitorToken) headers.authorization = "Bearer " + (token || visitorToken);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = bodyText == null ? null : Buffer.from(bodyText);
    const r = https.request({
      hostname: u.hostname, port: 443, path: u.pathname + u.search, method,
      headers: { ...headers, ...(payload ? { "content-length": payload.length } : {}) },
      timeout: 25000
    }, response => {
      const chunks = [];
      response.on("data", c => chunks.push(c));
      response.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = { raw }; }
        resolve({ status: response.statusCode || 502, data: json });
      });
    });
    r.on("timeout", () => r.destroy(new Error("Mobile upstream timeout")));
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}
async function ensureToken() {
  if (visitorToken) return visitorToken;
  const login = await requestUpstream("/user-api/visitor-login", { method: "POST", body: {} , token: null });
  const t = login.data && login.data.data && login.data.data.token;
  if (t) visitorToken = t;
  return visitorToken;
}
function send(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  return res.end(typeof data === "string" ? data : JSON.stringify(data));
}
function pick(p, keys) { const o = {}; for (const k of keys) if (p[k] !== undefined) o[k] = p[k]; return o; }
async function readBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === "string") { try { return JSON.parse(req.body || "{}"); } catch (_) { return {}; } }
    return req.body || {};
  }
  return await new Promise(resolve => {
    let raw = "";
    req.on("data", c => { raw += c; if (raw.length > 1024 * 1024) raw = raw.slice(0, 1024 * 1024); });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}
async function call(res, upstreamPath, opts = {}) {
  try {
    await ensureToken();
    const r = await requestUpstream(upstreamPath, opts);
    return send(res, r.status, r.data);
  } catch (e) {
    return send(res, 502, { error: "Mobile API request failed", message: e.message });
  }
}
module.exports = async function mobileHandler(req, res, path, params) {
  if (req.method === "OPTIONS") return send(res, 204, "");
  const method = (req.method || "GET").toUpperCase();
  if (!["GET", "POST"].includes(method)) {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return send(res, 405, { error: "Method not allowed" });
  }
  const p = params || {};
  let m;
  if (path === "/mob/login") {
    visitorToken = null;
    try {
      const r = await requestUpstream("/user-api/visitor-login", { method: "POST", body: {}, token: null });
      const t = r.data && r.data.data && r.data.data.token;
      if (t) visitorToken = t;
      return send(res, r.status, r.data);
    } catch (e) { return send(res, 502, { error: e.message }); }
  }
  if (path === "/mob/bottom-tab") return call(res, "/subject-api/bottom-tab");
  if (path === "/mob/list") return call(res, "/subject-api/list", { query: pick(p, ["page","perPage","subjectType","tabId"]) });
  if (path === "/mob/filter-items") return call(res, "/subject-api/filter-items", { query: pick(p, ["tabId","subjectType"]) });
  if (path === "/mob/trending") return call(res, "/subject-api/trending/v2", { query: pick(p, ["page","perPage"]) });
  if (path === "/mob/daily-rec") return call(res, "/subject-api/daily-movie-rec");
  if (path === "/mob/search-rank") return call(res, "/subject-api/search-rank/v2");
  if (path === "/mob/search") {
    const keyword = p.q || p.keyword;
    if (!keyword) return send(res, 400, { error: "q required" });
    return call(res, "/subject-api/search/v2", { method: "POST", body: { keyword, page: Number(p.page || 1), perPage: Number(p.perPage || 20), subjectType: Number(p.subjectType || 0) } });
  }
  if (path === "/mob/suggest") {
    const keyword = p.q || p.keyword;
    if (!keyword) return send(res, 400, { error: "q required" });
    return call(res, "/subject-api/search-suggest", { query: { keyword } });
  }
  if (path === "/mob/subtitle-search") return call(res, "/subject-api/subtitle-search", { query: pick(p, ["subjectId","se","ep","keyword","page","perPage"]) });
  if ((m = path.match(/^\/mob\/subject\/([^/]+)$/))) return call(res, "/subject-api/get", { query: { subjectId: decodeURIComponent(m[1]) } });
  if ((m = path.match(/^\/mob\/play-info\/([^/]+)$/))) return call(res, "/subject-api/play-info", { query: { subjectId: decodeURIComponent(m[1]), se: p.se || "0", ep: p.ep || "0" } });
  if ((m = path.match(/^\/mob\/resource\/([^/]+)$/))) return call(res, "/subject-api/resource", { query: { subjectId: decodeURIComponent(m[1]), se: p.se || "0", epFrom: p.epFrom || p.ep || "0", epTo: p.epTo || p.ep || "0" } });
  if ((m = path.match(/^\/mob\/season-info\/([^/]+)$/))) return call(res, "/subject-api/season-info", { query: { subjectId: decodeURIComponent(m[1]) } });
  if ((m = path.match(/^\/mob\/stream-captions\/([^/]+)$/))) return call(res, "/subject-api/get-stream-captions", { query: { subjectId: decodeURIComponent(m[1]), se: p.se || "0", ep: p.ep || "0" } });
  if ((m = path.match(/^\/mob\/ext-captions\/([^/]+)$/))) return call(res, "/subject-api/get-ext-captions", { query: { subjectId: decodeURIComponent(m[1]), se: p.se || "0", ep: p.ep || "0" } });
  if ((m = path.match(/^\/mob\/dub-info\/([^/]+)$/))) return call(res, "/subject-api/dub-info", { query: { subjectId: decodeURIComponent(m[1]) } });
  if ((m = path.match(/^\/mob\/detail-rec\/([^/]+)$/))) return call(res, "/subject-api/detail-rec", { query: { subjectId: decodeURIComponent(m[1]) } });
  if ((m = path.match(/^\/mob\/play-related\/([^/]+)$/))) return call(res, "/subject-api/play-related-rec", { query: { subjectId: decodeURIComponent(m[1]) } });
  if ((m = path.match(/^\/mob\/staff\/([^/]+)\/subjects$/))) return call(res, "/subject-api/staff-subject-list", { query: { staffId: m[1], page: p.page || "1", perPage: p.perPage || "20" } });
  if ((m = path.match(/^\/mob\/staff\/([^/]+)\/related$/))) return call(res, "/subject-api/staff-related", { query: { staffId: m[1] } });
  if ((m = path.match(/^\/mob\/staff\/([^/]+)$/))) return call(res, "/subject-api/staff-info", { query: { staffId: m[1] } });
  if (path === "/mob/start-download-resource" || path === "/mob/finish-download-resource") {
    const body = await readBody(req);
    return call(res, "/subject-api/" + path.split("/").pop(), { method: "POST", body });
  }
  if (path === "/mob/shorts/trending") return call(res, "/shorts/most-trending", { query: pick(p, ["page","perPage"]) });
  if ((m = path.match(/^\/mob\/shorts\/info\/([^/]+)$/))) return call(res, "/shorts/get-info", { query: { subjectId: m[1] } });
  if ((m = path.match(/^\/mob\/shorts\/mini-list\/([^/]+)$/))) return call(res, "/shorts/mini-list", { query: { subjectId: m[1], page: p.page || "1", perPage: p.perPage || "20" } });
  if ((m = path.match(/^\/mob\/shorts\/captions\/([^/]+)$/))) return call(res, "/shorts/get-mini-captions", { query: { subjectId: m[1], ...(p.miniId ? { miniId: p.miniId } : {}) } });
  if (path === "/mob/tv/countries") return call(res, "/live/tv-country-list");
  if (path === "/mob/tv/channels") return call(res, "/live/tv-channel-list-by-country", { query: pick(p, ["countryCode","page","perPage"]) });
  if ((m = path.match(/^\/mob\/tv\/channel\/([^/]+)$/))) return call(res, "/live/tv-channel", { query: { channelId: m[1] } });
  if ((m = path.match(/^\/mob\/live\/match\/([^/]+)$/))) return call(res, "/live/match-detail", { query: { matchId: m[1] } });
  if (path === "/mob/proxy") {
    const upstreamPath = p.path;
    if (!upstreamPath || !upstreamPath.startsWith("/")) return send(res, 400, { error: "path must be an absolute mobile API path" });
    const cleanPath = upstreamPath.startsWith("/wefeed-mobile-bff") ? upstreamPath.slice("/wefeed-mobile-bff".length) : upstreamPath;
    if (!/^\/[A-Za-z0-9_./-]+$/.test(cleanPath) || cleanPath.includes("..")) return send(res, 400, { error: "invalid upstream path" });
    const query = { ...p };
    for (const k of ["path","method"]) delete query[k];
    const body = method === "POST" ? await readBody(req) : null;
    return call(res, cleanPath, { method, query, body });
  }
  return send(res, 404, { error: "Mobile endpoint not found", path });
};
