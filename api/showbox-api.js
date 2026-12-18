/**
 * ShowBox / MovieBox Official API Server
 * ======================================
 * Reverse-engineered from ShowBox.apk (com.community.moviebox / showbox)
 *
 * Covers:
 *  - H5 BFF   (h5-api.aoneroom.com/wefeed-h5api-bff) — no mobile signature
 *  - Mobile BFF (api3–api8.aoneroom.com/wefeed-mobile-bff) — signed
 *
 * Every subject/movie, shorts, live-TV, and sports path found in the APK
 * is exposed as its own route on 0.0.0.0.
 *
 * Usage:
 *   PORT=8800 HOST=0.0.0.0 node showbox-api.js
 *   PROXY=http://host:port node showbox-api.js   # if mobile geo-blocked
 *
 * curl http://127.0.0.1:8800/
 */

"use strict";

const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 8800);
const HOST = process.env.HOST || "0.0.0.0";
const H5 = "https://h5-api.aoneroom.com/wefeed-h5api-bff";
const MHOST = process.env.MHOST || "api3.aoneroom.com";
const PROXY = process.env.PROXY || null;
const DEFAULT_WEB_HOST = process.env.MOVIEBOX_HOST || "moviebox.ph";
const SECRET_B64 = "NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==";

const UA_WEB =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UA_APP =
  "com.community.mbox.in/50020130 (Linux; U; Android 14; en_IN; Pixel 8; Build/UD1A.230803.041; Cronet/145.0.7582.0)";

// --------------- crypto / signing (mobile BFF) ---------------

function b64decode(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Buffer.from(s, "base64");
}
function getSecret() {
  return b64decode(b64decode(SECRET_B64).toString("utf8"));
}
function md5hex(buf) {
  return crypto.createHash("md5").update(buf).digest("hex");
}
function xClientToken(ts) {
  const s = String(ts);
  return s + "," + md5hex(Buffer.from(s.split("").reverse().join("")));
}
function buildCanonical(method, accept, contentType, url, body, ts) {
  const u = new URL(url);
  let path = u.pathname || "/";
  if (u.search && u.search.length > 1) {
    const pairs = [];
    for (const part of u.search.slice(1).split("&")) {
      if (!part) continue;
      const i = part.indexOf("=");
      pairs.push(i === -1 ? [part, ""] : [part.slice(0, i), part.slice(i + 1)]);
    }
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    path += "?" + pairs.map(([k, v]) => k + "=" + v).join("&");
  }
  let bodyLength = "",
    bodyHash = "";
  if (body) {
    const buf = Buffer.from(body);
    bodyLength = String(buf.length);
    bodyHash = md5hex(buf.slice(0, 102400));
  }
  return [method.toUpperCase(), accept || "", contentType || "", bodyLength, String(ts), bodyHash, path].join(
    "\n"
  );
}
function xTrSignature(method, accept, contentType, url, body, ts) {
  const canonical = buildCanonical(method, accept, contentType, url, body, ts);
  const dig = crypto.createHmac("md5", getSecret()).update(canonical).digest();
  return ts + "|2|" + dig.toString("base64");
}

// --------------- raw HTTP (optional proxy) ---------------

function rawRequest(urlStr, { method = "GET", headers = {}, body = null, proxy = null, timeout = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = body != null ? Buffer.from(body) : null;
    const timer = setTimeout(() => reject(new Error("timeout")), timeout);
    const finish = (res, chunks) => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      let json = null;
      try {
        json = JSON.parse(buf.toString("utf8"));
      } catch (_) {}
      resolve({ status: res.statusCode, headers: res.headers, body: buf, json });
    };
    const doHttps = (agentSocket) => {
      const hdrs = { ...headers };
      if (payload) hdrs["Content-Length"] = String(payload.length);
      const opts = {
        host: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method,
        headers: hdrs,
        rejectUnauthorized: false,
        servername: u.hostname,
      };
      if (agentSocket) {
        opts.socket = agentSocket;
        opts.agent = false;
      }
      const req = https.request(opts, (r) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("end", () => finish(r, chunks));
      });
      req.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      if (payload) req.write(payload);
      req.end();
    };
    if (proxy) {
      const pu = new URL(proxy.includes("://") ? proxy : "http://" + proxy);
      const connectReq = http.request({
        host: pu.hostname,
        port: pu.port || 80,
        method: "CONNECT",
        path: u.hostname + ":" + (u.port || 443),
        headers: { Host: u.hostname + ":" + (u.port || 443) },
        timeout,
      });
      connectReq.on("connect", (res, socket) => {
        if (res.statusCode !== 200) {
          clearTimeout(timer);
          socket.destroy();
          return reject(new Error("proxy CONNECT " + res.statusCode));
        }
        doHttps(socket);
      });
      connectReq.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      connectReq.end();
    } else {
      doHttps(null);
    }
  });
}

// --------------- H5 helpers ---------------

async function h5Get(path, query = {}) {
  const q = { host: DEFAULT_WEB_HOST, ...query };
  const qs = Object.entries(q)
    .map(([k, v]) => k + "=" + encodeURIComponent(String(v)))
    .join("&");
  const res = await rawRequest(H5 + path + "?" + qs, {
    headers: {
      "User-Agent": UA_WEB,
      Accept: "application/json",
      Referer: `https://${DEFAULT_WEB_HOST}/`,
      Origin: `https://${DEFAULT_WEB_HOST}`,
      "X-Request-Lang": "en",
      "X-Client-Info": JSON.stringify({ timezone: "Africa/Lagos" }),
    },
  });
  return res;
}

async function h5Post(path, body, query = {}) {
  const q = { host: DEFAULT_WEB_HOST, ...query };
  const qs = Object.entries(q)
    .map(([k, v]) => k + "=" + encodeURIComponent(String(v)))
    .join("&");
  const bodyStr = typeof body === "string" ? body : JSON.stringify(body);
  const res = await rawRequest(H5 + path + "?" + qs, {
    method: "POST",
    headers: {
      "User-Agent": UA_WEB,
      Accept: "application/json",
      "Content-Type": "application/json",
      Referer: `https://${DEFAULT_WEB_HOST}/`,
      Origin: `https://${DEFAULT_WEB_HOST}`,
      "X-Request-Lang": "en",
      "X-Client-Info": JSON.stringify({ timezone: "Africa/Lagos" }),
    },
    body: bodyStr,
  });
  return res;
}

// --------------- Mobile BFF helpers ---------------

let mobToken = null;

async function mobile(path, { query = {}, method = "GET", body = null, token = null } = {}) {
  const qsRaw = Object.entries(query)
    .map(([k, v]) => k + "=" + String(v))
    .join("&");
  const urlForSign = "https://" + MHOST + "/wefeed-mobile-bff" + path + (qsRaw ? "?" + qsRaw : "");
  const qs = Object.entries(query)
    .map(([k, v]) => k + "=" + encodeURIComponent(String(v)))
    .join("&");
  const url = "https://" + MHOST + "/wefeed-mobile-bff" + path + (qs ? "?" + qs : "");
  const ts = Date.now();
  const accept = "application/json";
  const contentType = "application/json";
  const bodyStr = body != null ? (typeof body === "string" ? body : JSON.stringify(body)) : null;
  const headers = {
    "user-agent": UA_APP,
    accept,
    "content-type": contentType,
    "x-client-token": xClientToken(ts),
    "x-tr-signature": xTrSignature(method, accept, contentType, urlForSign, bodyStr, ts),
    "x-client-info": JSON.stringify({
      package_name: "com.community.mbox.in",
      version_name: "4.0.03.0920.03",
      version_code: 50020130,
      os: "android",
      os_version: "14",
      device_id: crypto.randomBytes(16).toString("hex"),
      brand: "Google",
      model: "Pixel 8",
      system_language: "en",
      net: "NETWORK_WIFI",
      region: "IN",
      timezone: "Asia/Calcutta",
      sp_code: "",
    }),
    "x-client-status": "0",
  };
  if (token || mobToken) headers.authorization = "Bearer " + (token || mobToken);
  return rawRequest(url, { method, headers, body: bodyStr, proxy: PROXY });
}

async function visitorLogin() {
  const res = await mobile("/user-api/visitor-login", { method: "POST", body: "{}" });
  if (res.json && res.json.data && res.json.data.token) {
    mobToken = res.json.data.token;
  }
  return res;
}

// --------------- HTTP server helpers ---------------

function send(res, status, body) {
  const data = typeof body === "string" ? body : JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(data);
}

function q(reqUrl) {
  const out = {};
  for (const [k, v] of reqUrl.searchParams.entries()) out[k] = v;
  return out;
}

function pick(obj, keys) {
  const o = {};
  for (const k of keys) if (obj[k] !== undefined) o[k] = obj[k];
  return o;
}

async function ensureMobToken() {
  if (!mobToken) await visitorLogin();
  return mobToken;
}

// --------------- route catalog ---------------

const CATALOG = {
  name: "ShowBox / MovieBox Official API",
  version: "1.0.0",
  apk: "ShowBox.apk (com.community.moviebox)",
  hosts: {
    h5: H5,
    mobile: "https://" + MHOST + "/wefeed-mobile-bff",
    mobileHosts: ["api3.aoneroom.com", "api4.aoneroom.com", "api5.aoneroom.com", "api6.aoneroom.com", "api7.aoneroom.com", "api8.aoneroom.com"],
  },
  endpoints: {
    h5: [
      { path: "/h5/home", upstream: "GET /home" },
      { path: "/h5/detail/:subjectId", upstream: "GET /detail" },
      { path: "/h5/play/:subjectId", upstream: "GET /subject/play?se&ep" },
      { path: "/h5/download/:subjectId", upstream: "GET /subject/download" },
      { path: "/h5/caption/:subjectId", upstream: "GET /subject/caption" },
      { path: "/h5/search?q=", upstream: "POST /subject/search" },
      { path: "/h5/suggest?q=", upstream: "POST /subject/search-suggest" },
      { path: "/h5/filter", upstream: "POST /subject/filter" },
      { path: "/h5/trending", upstream: "GET /subject/trending" },
      { path: "/h5/recommend", upstream: "GET /subject/recommend" },
      { path: "/h5/staff/:id/subjects", upstream: "GET /staff/subject-list" },
      { path: "/h5/staff/:id/related", upstream: "GET /staff/staff-related" },
      { path: "/h5/sports/leagues", upstream: "GET /live/league-tab" },
      { path: "/h5/sports/matches", upstream: "GET /live/match-list-v5" },
      { path: "/h5/sports/live", upstream: "filter MatchIng" },
      { path: "/h5/sports/match/:id", upstream: "GET /sport/detail-web" },
      { path: "/h5/sports/match/:id/stream", upstream: "detail streams" },
      { path: "/h5/sports/match/:id/events", upstream: "GET /live/match-events" },
      { path: "/h5/sports/match/:id/h2h", upstream: "GET /live/match-h2h" },
      { path: "/h5/sports/match/:id/lineup", upstream: "GET /live/match-lineup" },
      { path: "/h5/sports/match/:id/stats", upstream: "GET /live/match-stats" },
      { path: "/h5/sports/rankings", upstream: "GET /live/league-ranking-list" },
      { path: "/h5/sports/aggregate", upstream: "GET /sport/aggregate-v2" },
      { path: "/h5/sports/highlights", upstream: "GET /sport/highlight-banner" },
    ],
    mobile: [
      { path: "/mob/login", upstream: "POST /user-api/visitor-login" },
      { path: "/mob/bottom-tab", upstream: "GET /subject-api/bottom-tab" },
      { path: "/mob/subject/:id", upstream: "GET /subject-api/get" },
      { path: "/mob/list", upstream: "GET /subject-api/list" },
      { path: "/mob/search?q=", upstream: "POST /subject-api/search/v2" },
      { path: "/mob/suggest?q=", upstream: "GET /subject-api/search-suggest" },
      { path: "/mob/filter-items", upstream: "GET /subject-api/filter-items" },
      { path: "/mob/trending", upstream: "GET /subject-api/trending/v2" },
      { path: "/mob/play-info/:id", upstream: "GET /subject-api/play-info" },
      { path: "/mob/resource/:id", upstream: "GET /subject-api/resource" },
      { path: "/mob/season-info/:id", upstream: "GET /subject-api/season-info" },
      { path: "/mob/stream-captions/:id", upstream: "GET /subject-api/get-stream-captions" },
      { path: "/mob/ext-captions/:id", upstream: "GET /subject-api/get-ext-captions" },
      { path: "/mob/subtitle-search", upstream: "GET /subject-api/subtitle-search" },
      { path: "/mob/dub-info/:id", upstream: "GET /subject-api/dub-info" },
      { path: "/mob/staff/:id", upstream: "GET /subject-api/staff-info" },
      { path: "/mob/staff/:id/subjects", upstream: "GET /subject-api/staff-subject-list" },
      { path: "/mob/staff/:id/related", upstream: "GET /subject-api/staff-related" },
      { path: "/mob/daily-rec", upstream: "GET /subject-api/daily-movie-rec" },
      { path: "/mob/detail-rec/:id", upstream: "GET /subject-api/detail-rec" },
      { path: "/mob/play-related/:id", upstream: "GET /subject-api/play-related-rec" },
      { path: "/mob/search-rank", upstream: "GET /subject-api/search-rank/v2" },
      { path: "/mob/shorts/trending", upstream: "GET /shorts/most-trending" },
      { path: "/mob/shorts/info/:id", upstream: "GET /shorts/get-info" },
      { path: "/mob/shorts/mini-list/:id", upstream: "GET /shorts/mini-list" },
      { path: "/mob/shorts/captions/:id", upstream: "GET /shorts/get-mini-captions" },
      { path: "/mob/tv/countries", upstream: "GET /live/tv-country-list" },
      { path: "/mob/tv/channels", upstream: "GET /live/tv-channel-list-by-country" },
      { path: "/mob/tv/channel/:id", upstream: "GET /live/tv-channel" },
      { path: "/mob/live/match/:id", upstream: "GET /live/match-detail" },
      { path: "/mob/proxy?path=", upstream: "any mobile path" },
    ],
  },
};

// --------------- handlers ---------------

async function handleH5Home(res) {
  const r = await h5Get("/home");
  send(res, r.status, r.json);
}
async function handleH5Detail(reqUrl, res, subjectId) {
  const r = await h5Get("/detail", { subjectId, ...pick(q(reqUrl), ["se", "ep"]) });
  send(res, r.status, r.json);
}
async function handleH5Play(reqUrl, res, subjectId) {
  const p = q(reqUrl);
  const r = await h5Get("/subject/play", { subjectId, se: p.se || "0", ep: p.ep || "0" });
  send(res, r.status, r.json);
}
async function handleH5Download(reqUrl, res, subjectId) {
  const p = q(reqUrl);
  const r = await h5Get("/subject/download", { subjectId, se: p.se || "0", ep: p.ep || "0" });
  send(res, r.status, r.json);
}
async function handleH5Caption(reqUrl, res, subjectId) {
  const p = q(reqUrl);
  const r = await h5Get("/subject/caption", { subjectId, se: p.se || "0", ep: p.ep || "0" });
  send(res, r.status, r.json);
}
async function handleH5Search(reqUrl, res) {
  // harvest token from home first
  const home = await h5Get("/home");
  let token = null;
  const xu = home.headers && (home.headers["x-user"] || home.headers["X-User"]);
  if (xu) {
    try {
      token = JSON.parse(Array.isArray(xu) ? xu[0] : xu).token;
    } catch (_) {}
  }
  const p = q(reqUrl);
  const keyword = p.q || p.keyword;
  if (!keyword) return send(res, 400, { error: "q required" });
  // reuse h5Post but inject auth via custom request
  const body = {
    keyword,
    page: Number(p.page || 1),
    perPage: Number(p.perPage || 20),
  };
  const qs = "host=" + encodeURIComponent(DEFAULT_WEB_HOST);
  const headers = {
    "User-Agent": UA_WEB,
    Accept: "application/json",
    "Content-Type": "application/json",
    Referer: `https://${DEFAULT_WEB_HOST}/`,
    Origin: `https://${DEFAULT_WEB_HOST}`,
    "X-Request-Lang": "en",
    "X-Client-Info": JSON.stringify({ timezone: "Africa/Lagos" }),
  };
  if (token) {
    headers.Authorization = "Bearer " + token;
    headers.Cookie = "token=" + token;
  }
  const r = await rawRequest(H5 + "/subject/search?" + qs, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  send(res, r.status, r.json);
}
async function handleH5Suggest(reqUrl, res) {
  const p = q(reqUrl);
  const keyword = p.q || p.keyword;
  if (!keyword) return send(res, 400, { error: "q required" });
  const r = await h5Post("/subject/search-suggest", { keyword });
  send(res, r.status, r.json);
}
async function handleH5Filter(reqUrl, res) {
  const p = q(reqUrl);
  const body = {
    tabId: Number(p.tabId || 2),
    page: Number(p.page || 1),
    perPage: Number(p.perPage || 24),
    filter: {
      sort: p.sort || "RECOMMEND",
      genre: p.genre || "ALL",
      country: p.country || "ALL",
      year: p.year || "ALL",
      language: p.language || "ALL",
    },
  };
  const r = await h5Post("/subject/filter", body);
  send(res, r.status, r.json);
}
async function handleH5Trending(res) {
  const r = await h5Get("/subject/trending");
  send(res, r.status, r.json);
}
async function handleH5Recommend(res) {
  const r = await h5Get("/subject/recommend");
  send(res, r.status, r.json);
}
async function handleH5StaffSubjects(reqUrl, res, staffId) {
  const p = q(reqUrl);
  const r = await h5Get("/staff/subject-list", {
    staffId,
    page: p.page || "1",
    perPage: p.perPage || "20",
  });
  send(res, r.status, r.json);
}
async function handleH5StaffRelated(reqUrl, res, staffId) {
  const r = await h5Get("/staff/staff-related", { staffId });
  send(res, r.status, r.json);
}

// sports H5
async function handleSportsLeagues(res) {
  send(res, ...(await (async () => {
    const r = await h5Get("/live/league-tab");
    return [r.status, r.json];
  })()));
}
async function handleSportsMatches(reqUrl, res) {
  const p = q(reqUrl);
  const r = await h5Get("/live/match-list-v5", {
    page: p.page || "1",
    perPage: p.perPage || "30",
    ...(p.leagueId ? { leagueId: p.leagueId } : {}),
  });
  send(res, r.status, r.json);
}
async function handleSportsLive(reqUrl, res) {
  const p = q(reqUrl);
  const r = await h5Get("/live/match-list-v5", {
    page: p.page || "1",
    perPage: p.perPage || "50",
    ...(p.leagueId ? { leagueId: p.leagueId } : {}),
  });
  if (!r.json || r.json.code !== 0) return send(res, r.status, r.json);
  const list = ((r.json.data && r.json.data.list) || []).filter((m) => m.status === "MatchIng");
  send(res, 200, { code: 0, message: "ok", data: { list, count: list.length } });
}
async function handleSportsMatch(res, matchId) {
  const r = await h5Get("/sport/detail-web", { matchId });
  send(res, r.status, r.json);
}
async function handleSportsStream(res, matchId) {
  const r = await h5Get("/sport/detail-web", { matchId });
  if (!r.json || r.json.code !== 0) return send(res, r.status, r.json);
  const match = (r.json.data && r.json.data.match) || {};
  send(res, 200, {
    code: 0,
    data: {
      matchId: match.id || matchId,
      status: match.status,
      playPath: match.playPath,
      playSource: match.playSource || [],
      replay: match.replay || [],
      highlights: match.highlights || [],
      team1: match.team1,
      team2: match.team2,
    },
  });
}
async function handleSportsEvents(res, matchId) {
  const r = await h5Get("/live/match-events", { matchId });
  send(res, r.status, r.json);
}
async function handleSportsH2H(res, matchId) {
  const r = await h5Get("/live/match-h2h", { matchId });
  send(res, r.status, r.json);
}
async function handleSportsLineup(res, matchId) {
  const r = await h5Get("/live/match-lineup", { matchId });
  send(res, r.status, r.json);
}
async function handleSportsStats(res, matchId) {
  const r = await h5Get("/live/match-stats", { matchId });
  send(res, r.status, r.json);
}
async function handleSportsRankings(reqUrl, res) {
  const p = q(reqUrl);
  const r = await h5Get("/live/league-ranking-list", p.leagueId ? { leagueId: p.leagueId } : {});
  send(res, r.status, r.json);
}
async function handleSportsAggregate(res) {
  const r = await h5Get("/sport/aggregate-v2");
  send(res, r.status, r.json);
}
async function handleSportsHighlights(res) {
  const r = await h5Get("/sport/highlight-banner");
  send(res, r.status, r.json);
}

// mobile
async function handleMobLogin(res) {
  const r = await visitorLogin();
  send(res, r.status, r.json);
}
async function handleMob(path, opts, res) {
  try {
    await ensureMobToken();
    const r = await mobile(path, opts);
    send(res, r.status, r.json || { error: "non-json", raw: r.body && r.body.toString().slice(0, 500) });
  } catch (e) {
    send(res, 502, { error: String(e.message || e), hint: "Set PROXY=http://host:port if geo-blocked" });
  }
}

// --------------- server ---------------

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, "");
  try {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const path = reqUrl.pathname.replace(/\/+$/, "") || "/";
    const params = q(reqUrl);

    if (path === "/" || path === "/showbox") return send(res, 200, CATALOG);
    if (path === "/health") {
      return send(res, 200, {
        ok: true,
        h5: H5,
        mobile: MHOST,
        mobToken: Boolean(mobToken),
        proxy: PROXY || null,
      });
    }

    // ---- H5 movie ----
    if (path === "/h5/home") return handleH5Home(res);
    if (path === "/h5/trending") return handleH5Trending(res);
    if (path === "/h5/recommend") return handleH5Recommend(res);
    if (path === "/h5/search") return handleH5Search(reqUrl, res);
    if (path === "/h5/suggest") return handleH5Suggest(reqUrl, res);
    if (path === "/h5/filter") return handleH5Filter(reqUrl, res);
    let m;
    if ((m = path.match(/^\/h5\/detail\/([^/]+)$/))) return handleH5Detail(reqUrl, res, m[1]);
    if ((m = path.match(/^\/h5\/play\/([^/]+)$/))) return handleH5Play(reqUrl, res, m[1]);
    if ((m = path.match(/^\/h5\/download\/([^/]+)$/))) return handleH5Download(reqUrl, res, m[1]);
    if ((m = path.match(/^\/h5\/caption\/([^/]+)$/))) return handleH5Caption(reqUrl, res, m[1]);
    if ((m = path.match(/^\/h5\/staff\/([^/]+)\/subjects$/))) return handleH5StaffSubjects(reqUrl, res, m[1]);
    if ((m = path.match(/^\/h5\/staff\/([^/]+)\/related$/))) return handleH5StaffRelated(reqUrl, res, m[1]);

    // ---- H5 sports ----
    if (path === "/h5/sports/leagues") return handleSportsLeagues(res);
    if (path === "/h5/sports/matches") return handleSportsMatches(reqUrl, res);
    if (path === "/h5/sports/live") return handleSportsLive(reqUrl, res);
    if (path === "/h5/sports/rankings") return handleSportsRankings(reqUrl, res);
    if (path === "/h5/sports/aggregate") return handleSportsAggregate(res);
    if (path === "/h5/sports/highlights") return handleSportsHighlights(res);
    if ((m = path.match(/^\/h5\/sports\/match\/([^/]+)$/))) return handleSportsMatch(res, m[1]);
    if ((m = path.match(/^\/h5\/sports\/match\/([^/]+)\/stream$/))) return handleSportsStream(res, m[1]);
    if ((m = path.match(/^\/h5\/sports\/match\/([^/]+)\/events$/))) return handleSportsEvents(res, m[1]);
    if ((m = path.match(/^\/h5\/sports\/match\/([^/]+)\/h2h$/))) return handleSportsH2H(res, m[1]);
    if ((m = path.match(/^\/h5\/sports\/match\/([^/]+)\/lineup$/))) return handleSportsLineup(res, m[1]);
    if ((m = path.match(/^\/h5\/sports\/match\/([^/]+)\/stats$/))) return handleSportsStats(res, m[1]);

    // ---- Mobile ----
    if (path === "/mob/login") return handleMobLogin(res);
    if (path === "/mob/bottom-tab") return handleMob("/subject-api/bottom-tab", {}, res);
    if (path === "/mob/list")
      return handleMob(
        "/subject-api/list",
        { query: pick(params, ["page", "perPage", "subjectType", "tabId"]) },
        res
      );
    if (path === "/mob/filter-items") return handleMob("/subject-api/filter-items", {}, res);
    if (path === "/mob/trending")
      return handleMob("/subject-api/trending/v2", { query: pick(params, ["page", "perPage"]) }, res);
    if (path === "/mob/daily-rec") return handleMob("/subject-api/daily-movie-rec", {}, res);
    if (path === "/mob/search-rank") return handleMob("/subject-api/search-rank/v2", {}, res);
    if (path === "/mob/search") {
      const keyword = params.q || params.keyword;
      if (!keyword) return send(res, 400, { error: "q required" });
      return handleMob(
        "/subject-api/search/v2",
        {
          method: "POST",
          body: {
            keyword,
            page: Number(params.page || 1),
            perPage: Number(params.perPage || 20),
            subjectType: params.subjectType !== undefined ? Number(params.subjectType) : 0,
          },
        },
        res
      );
    }
    if (path === "/mob/suggest") {
      const keyword = params.q || params.keyword;
      if (!keyword) return send(res, 400, { error: "q required" });
      return handleMob("/subject-api/search-suggest", { query: { keyword } }, res);
    }
    if (path === "/mob/subtitle-search") {
      return handleMob(
        "/subject-api/subtitle-search",
        { query: pick(params, ["subjectId", "se", "ep", "keyword", "page", "perPage"]) },
        res
      );
    }
    if ((m = path.match(/^\/mob\/subject\/([^/]+)$/)))
      return handleMob("/subject-api/get", { query: { subjectId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/play-info\/([^/]+)$/)))
      return handleMob(
        "/subject-api/play-info",
        { query: { subjectId: m[1], se: params.se || "0", ep: params.ep || "0" } },
        res
      );
    if ((m = path.match(/^\/mob\/resource\/([^/]+)$/)))
      return handleMob(
        "/subject-api/resource",
        {
          query: {
            subjectId: m[1],
            se: params.se || "0",
            epFrom: params.epFrom || params.ep || "0",
            epTo: params.epTo || params.ep || "0",
          },
        },
        res
      );
    if ((m = path.match(/^\/mob\/season-info\/([^/]+)$/)))
      return handleMob("/subject-api/season-info", { query: { subjectId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/stream-captions\/([^/]+)$/)))
      return handleMob(
        "/subject-api/get-stream-captions",
        { query: { subjectId: m[1], se: params.se || "0", ep: params.ep || "0" } },
        res
      );
    if ((m = path.match(/^\/mob\/ext-captions\/([^/]+)$/)))
      return handleMob(
        "/subject-api/get-ext-captions",
        { query: { subjectId: m[1], se: params.se || "0", ep: params.ep || "0" } },
        res
      );
    if ((m = path.match(/^\/mob\/dub-info\/([^/]+)$/)))
      return handleMob("/subject-api/dub-info", { query: { subjectId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/detail-rec\/([^/]+)$/)))
      return handleMob("/subject-api/detail-rec", { query: { subjectId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/play-related\/([^/]+)$/)))
      return handleMob("/subject-api/play-related-rec", { query: { subjectId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/staff\/([^/]+)$/)))
      return handleMob("/subject-api/staff-info", { query: { staffId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/staff\/([^/]+)\/subjects$/)))
      return handleMob(
        "/subject-api/staff-subject-list",
        { query: { staffId: m[1], page: params.page || "1", perPage: params.perPage || "20" } },
        res
      );
    if ((m = path.match(/^\/mob\/staff\/([^/]+)\/related$/)))
      return handleMob("/subject-api/staff-related", { query: { staffId: m[1] } }, res);

    // shorts
    if (path === "/mob/shorts/trending")
      return handleMob("/shorts/most-trending", { query: pick(params, ["page", "perPage"]) }, res);
    if ((m = path.match(/^\/mob\/shorts\/info\/([^/]+)$/)))
      return handleMob("/shorts/get-info", { query: { subjectId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/shorts\/mini-list\/([^/]+)$/)))
      return handleMob(
        "/shorts/mini-list",
        { query: { subjectId: m[1], page: params.page || "1", perPage: params.perPage || "20" } },
        res
      );
    if ((m = path.match(/^\/mob\/shorts\/captions\/([^/]+)$/)))
      return handleMob("/shorts/get-mini-captions", { query: { subjectId: m[1], ...(params.miniId ? { miniId: params.miniId } : {}) } }, res);

    // live TV
    if (path === "/mob/tv/countries") return handleMob("/live/tv-country-list", {}, res);
    if (path === "/mob/tv/channels")
      return handleMob(
        "/live/tv-channel-list-by-country",
        { query: pick(params, ["countryCode", "page", "perPage"]) },
        res
      );
    if ((m = path.match(/^\/mob\/tv\/channel\/([^/]+)$/)))
      return handleMob("/live/tv-channel", { query: { channelId: m[1] } }, res);
    if ((m = path.match(/^\/mob\/live\/match\/([^/]+)$/)))
      return handleMob("/live/match-detail", { query: { matchId: m[1] } }, res);

    // mobile proxy
    if (path === "/mob/proxy") {
      const up = params.path;
      if (!up || !up.startsWith("/")) return send(res, 400, { error: "path=/wefeed-mobile-bff/... or /subject-api/..." });
      const pth = up.startsWith("/wefeed-mobile-bff") ? up.replace("/wefeed-mobile-bff", "") : up;
      const query = { ...params };
      delete query.path;
      delete query.method;
      return handleMob(pth, { method: (params.method || "GET").toUpperCase(), query }, res);
    }

    send(res, 404, { error: "not found", path, hint: "GET / for catalog" });
  } catch (err) {
    send(res, 502, { error: String(err && err.message ? err.message : err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ShowBox API listening on http://${HOST}:${PORT}`);
  console.log(`H5: ${H5}`);
  console.log(`Mobile: https://${MHOST}/wefeed-mobile-bff`);
  console.log(`Proxy: ${PROXY || "(none)"}`);
});
