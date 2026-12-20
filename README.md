# Milton kids drop-in schedule

Town of Milton drop-in sports and swimming, filtered to the ages that can actually
attend, as one page you can bookmark.

**Live page:** https://umunda87.github.io/milton-dropin-schedule/

## Why this exists

The Town's booking system shows one long list across every age group, and the
availability only loads after JavaScript runs. Working out which sessions a
10-year-old can join means reading every entry. This page does that filtering once.

## How it stays current

`scrape.js` calls the booking system's own data endpoint
(`BookMe4BookingPagesV2/ClassesV2`) for both the sports and the swimming calendar,
pulls 21 days ahead, keeps the sessions an 8–13 year old is eligible for, and writes
`data.json`. A GitHub Actions cron runs it every morning, commits `data.json` if it
changed, and redeploys the page.

The page cannot fetch the booking system directly. That host sends
`access-control-allow-origin: https://townofmilton.perfectmind.com`, so a browser on
any other domain is blocked from reading the response. The scrape therefore has to
happen server-side, which is what the Action is for. The page's **Refresh** button
re-fetches `data.json` from this site — it picks up a newer build, it does not
re-scrape the Town.

## Age handling

The API's `MinAge` / `MaxAge` are incomplete: `Basketball (12 & under with Adult)`
reports `6+` with no upper bound. `ageBounds()` in `scrape.js` therefore also parses
the age written into the session name, so a 13-year-old is correctly excluded from
"12 & under" sessions and a 12-year-old from "Youth & Adult" ones (which the API
confirms are 13+).

## Running it locally

```bash
node scrape.js && python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` as a `file://` URL will not
work, because `fetch` of `data.json` needs an HTTP origin.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page. No build step, no dependencies. |
| `data.json` | Generated. Do not hand-edit; the Action overwrites it. |
| `scrape.js` | The scraper. Node 20+, no npm dependencies. |
| `.github/workflows/refresh.yml` | Daily cron, commit, and Pages deploy. |

## Caveats

- Spot counts are only published by the Town a few days out, so later dates show
  times but no availability.
- Every "12 & under" and "Family" session needs an adult to register and actively
  play; unregistered parents wait outside the gym.
- If the Town changes its booking platform or the endpoint's parameters, the scrape
  fails and the Action exits non-zero rather than publishing an empty schedule. The
  last good `data.json` stays live.

Schedule data belongs to the Town of Milton. Always confirm on the Town's own
booking pages before heading out.
