"use strict";
const mobileHandler = require("../../../lib/showbox-mobile");

module.exports = async function showboxMobileRoute(req, res) {
  const url = new URL(req.url || "/", "https://" + (req.headers.host || "localhost"));
  const path = url.pathname.replace(/^\/api\/showbox\/mob/, "").replace(/\/+$/, "");
  const mobilePath = "/mob" + (path || "/");
  const params = Object.fromEntries(url.searchParams.entries());
  return mobileHandler(req, res, mobilePath, params);
};
