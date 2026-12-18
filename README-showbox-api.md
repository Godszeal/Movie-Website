# ShowBox API Integration Notes

This document describes the ShowBox API adapter included in Hemora's Movie-Website repository.

## Overview

The integration exposes two upstream API families:

- **H5 BFF** — used for catalog browsing, search, details, and the H5 playback metadata request.
- **Mobile BFF** — separate mobile-app endpoints for subject metadata, playback information, resources, subtitles, and related content. Availability depends on the provider's service and regional policies.

Hemora calls its own same-origin API routes. Do not put provider credentials or private tokens in browser JavaScript.

## Hemora API routes

### H5 routes

| Route | Purpose |
|---|---|
| `/api/showbox/h5/home` | Home feed |
| `/api/showbox/h5/trending` | Trending titles |
| `/api/showbox/h5/recommend` | Recommendations |
| `/api/showbox/h5/search?q=...` | Search |
| `/api/showbox/h5/suggest?q=...` | Search suggestions |
| `/api/showbox/h5/filter` | Filtered catalog |
| `/api/showbox/h5/detail/:subjectId` | Movie or series details |
| `/api/showbox/h5/play/:subjectId?se=0&ep=0` | H5 playback metadata |
| `/api/showbox/h5/download/:subjectId?se=0&ep=0` | Download metadata |
| `/api/showbox/h5/caption/:subjectId?se=0&ep=0` | Caption metadata |

### Mobile routes

| Route | Purpose |
|---|---|
| `/api/showbox/mob/login` | Visitor session |
| `/api/showbox/mob/subject/:id` | Subject details |
| `/api/showbox/mob/play-info/:id?se=0&ep=0` | Mobile playback information |
| `/api/showbox/mob/resource/:id?se=0&epFrom=0&epTo=0` | Mobile resource metadata |
| `/api/showbox/mob/season-info/:id` | Season information |
| `/api/showbox/mob/stream-captions/:id?se=0&ep=0` | Stream captions |
| `/api/showbox/mob/ext-captions/:id?se=0&ep=0` | External captions |
| `/api/showbox/mob/subtitle-search` | Subtitle search |
| `/api/showbox/mob/dub-info/:id` | Dub information |
| `/api/showbox/mob/detail-rec/:id` | Detail recommendations |
| `/api/showbox/mob/play-related/:id` | Playback-related recommendations |
| `/api/showbox/mob/trending` | Mobile trending |
| `/api/showbox/mob/list` | Mobile catalog list |
| `/api/showbox/mob/search?q=...` | Mobile search |
| `/api/showbox/mob/suggest?q=...` | Mobile search suggestions |

The mobile adapter also exposes staff, Shorts, live-TV, and live-match metadata routes as implemented in `lib/showbox-mobile.js`.

## Local health checks

- `GET /api/showbox/health` checks that Hemora's serverless route is responding and identifies the configured H5 upstream.
- `GET /api/showbox/h5/play/:subjectId?se=0&ep=0` returns the provider's H5 playback metadata response.
- `GET /api/showbox/mob/play-info/:id?se=0&ep=0` returns the mobile playback-information response when the mobile service is available.
- `GET /api/showbox/mob/resource/:id?se=0&epFrom=0&epTo=0` returns resource metadata when available.

A successful HTTP response does not guarantee that a title has a playable stream. Inspect the returned payload and provider status fields.

## Playback troubleshooting

Hemora can only offer qualities when the upstream response contains usable playback resources and the frontend adapter correctly recognises their fields.

When the player reports **“Streaming quality is not available for this title or episode”**, check:

1. The exact subject ID, season, and episode sent by the frontend.
2. The HTTP status and response body from the H5 `/subject/play` request.
3. Whether the response contains resource/stream entries or explicitly reports that no resource is available.
4. Whether the frontend's media normaliser understands the actual response structure.
5. Whether the mobile playback-info and resource endpoints are available for that title and permitted in the deployment's region.

An empty stream list is not a playable source. Do not fabricate stream URLs or treat metadata, trailer links, or download metadata as a video stream.

## Configuration and security

- Keep private API credentials and session tokens on the server.
- Do not commit secrets, visitor tokens, or private environment values.
- Use only provider endpoints and services that the deployment is authorised to access.
- Mobile endpoint availability may vary by region or provider policy. A regional denial is an upstream availability restriction, not a frontend playback-quality value.
- Avoid logging authorization headers, cookies, signatures, or full signed media URLs.

## Relevant implementation files

- `api/showbox/[...path].js` — H5 and mobile route dispatcher.
- `api/catalog.js` — catalog/media adapter used by the frontend.
- `lib/showbox-mobile.js` — mobile BFF request and route helpers.
- `showbox-api.js` — standalone API server source supplied with the integration archive.
