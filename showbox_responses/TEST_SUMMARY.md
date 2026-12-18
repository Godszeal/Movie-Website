# ShowBox API test results

| File | Route | Result |
|------|-------|--------|
| 00_catalog.json | GET / | full catalog |
| 01_h5_home.json | /h5/home | 47 sections |
| 02_h5_trending.json | /h5/trending | 12 titles |
| 03_h5_filter.json | /h5/filter | catalog page |
| 04_h5_suggest.json | /h5/suggest | typeahead |
| 05_h5_search.json | /h5/search | search |
| 06_sports_leagues.json | /h5/sports/leagues | 14 leagues |
| 07_sports_live.json | /h5/sports/live | live matches |
| 08_h5_detail.json | /h5/detail/:id | metadata |
| 09_h5_play.json | /h5/play/:id | stream payload |
| 10_h5_download.json | /h5/download/:id | download payload |
| 11_sports_stream.json | /h5/sports/match/:id/stream | streams |
| 12–15_mob_*.json | /mob/* | 403 geo (needs PROXY) |
| 16_h5_recommend.json | /h5/recommend | ok |
| 17_sports_aggregate.json | /h5/sports/aggregate | ok |
| 18_sports_rankings.json | /h5/sports/rankings | PL table |

H5 fully verified. Mobile signed client is implemented; run with PROXY in an allowed region.
