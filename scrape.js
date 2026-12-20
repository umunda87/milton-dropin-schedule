#!/usr/bin/env node
// Pulls Town of Milton drop-in sports + swimming from the PerfectMind BookMe4 API
// and writes data.json. No browser needed: the page's own XHR endpoint is used.

const ORIGIN = 'https://townofmilton.perfectmind.com';
const WIDGET = '15f6af07-39c5-473e-b053-96653f77a406';
const CALENDARS = [
  { key: 'sports', id: '609b9164-19cb-4055-83e7-cb43fa6cbda9', label: 'Drop-in Sports' },
  { key: 'swim',   id: 'ee623f9d-91e7-4cdf-a62a-27b7bf50bad0', label: 'Drop-in Swimming' },
];

const DAYS_AHEAD = 21;          // how far forward to pull
const MAX_PAGES  = 40;          // pagination safety stop
const UA = 'milton-dropin-schedule/1.0 (static site generator)';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const ymd = d => d.toISOString().slice(0, 10);

function cookieHeader(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}
function absorb(res, jar) {
  const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const line of raw) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
}

async function getToken(calendarId, jar) {
  const url = `${ORIGIN}/23453/Clients/BookMe4BookingPages/Classes`
    + `?calendarId=${calendarId}&widgetId=${WIDGET}&embed=False`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html' } });
  if (!res.ok) throw new Error(`token page ${res.status} for ${calendarId}`);
  absorb(res, jar);
  const html = await res.text();
  const m = html.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)
         || html.match(/value="([^"]+)"[^>]*name="__RequestVerificationToken"/);
  if (!m) throw new Error('no anti-forgery token in page HTML');
  return m[1];
}

function body({ calendarId, token, dateString, after, from, to }) {
  const p = new URLSearchParams();
  p.set('calendarId', calendarId);
  p.set('widgetId', WIDGET);
  p.set('page', '0');
  p.set('dateString', dateString);
  const vals = [
    ['Keyword', '', '', '9'],
    ['Date Range', `${from}T00:00:00.000Z`, `${to}T00:00:00.000Z`, '6'],
    ['Time Range', '', '', '7'],
    ['Age', '0', '1188', '0'],
  ];
  vals.forEach(([name, v1, v2, kind], i) => {
    p.set(`values[${i}][Name]`, name);
    p.set(`values[${i}][Value]`, v1);
    p.set(`values[${i}][Value2]`, v2);
    p.set(`values[${i}][ValueKind]`, kind);
  });
  if (after) p.set('after', after);
  p.set('__RequestVerificationToken', token);
  return p.toString();
}

async function pull(cal) {
  const jar = {};
  const token = await getToken(cal.id, jar);
  const today = new Date();
  const from = ymd(today);
  const to = ymd(new Date(today.getTime() + DAYS_AHEAD * 864e5));

  const seen = new Map();          // EventId+date -> record
  let cursorDate = from;
  let after = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetch(`${ORIGIN}/23453/Clients/BookMe4BookingPagesV2/ClassesV2`, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'Referer': `${ORIGIN}/23453/Clients/BookMe4BookingPages/Classes?calendarId=${cal.id}&widgetId=${WIDGET}&embed=False`,
        'Origin': ORIGIN,
        'Cookie': cookieHeader(jar),
      },
      body: body({ calendarId: cal.id, token, dateString: cursorDate, after, from, to }),
    });
    if (!res.ok) throw new Error(`${cal.key} page ${page}: HTTP ${res.status}`);
    absorb(res, jar);

    const json = await res.json();
    const list = Array.isArray(json.classes) ? json.classes : [];
    if (!list.length) break;

    let maxDate = null, fresh = 0;
    for (const c of list) {
      const d = String(c.OccurrenceDate || '');
      if (d.length !== 8) continue;
      const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      if (iso > to) { maxDate = maxDate && maxDate > iso ? maxDate : iso; continue; }
      const k = `${c.EventId}|${iso}`;
      if (!seen.has(k)) {
        fresh++;
        seen.set(k, {
          id: c.CourseIdTrimmed || c.CourseId || '',
          date: iso,
          name: (c.EventName || '').trim(),
          start: c.FormattedStartTime || '',
          end: c.FormattedEndTime || '',
          time: c.EventTimeDescription || '',
          minutes: c.DurationInMinutes || null,
          location: (c.Location || '').trim(),
          facility: (c.Facility || '').trim(),
          price: (c.PriceRange || '').trim(),
          spots: (c.Spots || '').trim(),
          status: (c.BookButtonText || '').trim(),
          minAge: c.MinAge === null || c.MinAge === undefined ? null : Number(c.MinAge),
          maxAge: c.MaxAge === null || c.MaxAge === undefined ? null : Number(c.MaxAge),
          ages: (c.AgeRestrictions || '').trim(),
          kind: cal.key,
          details: (c.Details || '').replace(/\r\n/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600),
        });
      }
      if (!maxDate || iso > maxDate) maxDate = iso;
    }

    if (!maxDate || maxDate > to) break;
    if (fresh === 0 && after === maxDate) break;   // no forward progress
    after = maxDate;
    const next = new Date(`${maxDate}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    cursorDate = ymd(next);
    if (cursorDate > to) break;
    await sleep(350);                               // be polite
  }

  return [...seen.values()];
}

/* ---- classification ---------------------------------------------------- */

const SPORTS = [
  [/basketball/i, 'Basketball'], [/volleyball/i, 'Volleyball'], [/badminton/i, 'Badminton'],
  [/pickleball/i, 'Pickleball'], [/table tennis/i, 'Table tennis'], [/soccer/i, 'Soccer'],
  [/floor hockey/i, 'Floor hockey'], [/disc golf/i, 'Disc golf'],
];
function sportOf(r) {
  if (r.kind === 'swim') return 'Swimming';
  for (const [re, name] of SPORTS) if (re.test(r.name)) return name;
  return 'Other';
}
// The API's MinAge/MaxAge are not always complete: "Basketball (12 & under with
// Adult)" reports 6+ with no max. Fall back to the age written into the name.
function ageBounds(r) {
  let min = r.minAge, max = r.maxAge;
  const n = r.name;
  let m;
  if ((m = /\((\d{1,2})\s*&\s*under/i.exec(n))) max = Math.min(max ?? 99, Number(m[1]));
  else if ((m = /\((\d{1,2})\s*-\s*(\d{1,2})\s*years?\)/i.exec(n))) {
    min = Math.max(min ?? 0, Number(m[1])); max = Math.min(max ?? 99, Number(m[2]));
  } else if ((m = /\((\d{1,2})\+\s*years?\)/i.exec(n))) min = Math.max(min ?? 0, Number(m[1]));
  if (/adult leisure|adult only/i.test(n)) min = Math.max(min ?? 0, 18);
  return { min: min ?? null, max: max ?? null };
}
// Does an 8-13 year old qualify, going by the Town's own age fields plus the name?
function fitsKid(r, lo = 8, hi = 13) {
  const { min, max } = ageBounds(r);
  if (min !== null && min > hi) return false;      // 18+, 14+, youth-and-adult for an 8yo
  if (max !== null && max < lo) return false;      // toddler-only
  return true;
}
function adultPlays(r) {
  return /with adult|\(family\)/i.test(r.name)
      || /active adult participation is required/i.test(r.details);
}
// The Town's own naming is inconsistent (en dash vs hyphen, "Pre-Registration"
// glued on). Normalise the venue prefix and lift the suffixes into their own fields.
function tidy(name) {
  let n = name.replace(/[–—]/g, '-');          // en/em dash -> hyphen
  n = n.replace(/^(MSC|MLC|SCC)\s*-?\s*/, '$1 - ');      // consistent venue prefix
  n = n.replace(/\s*-?\s*Holiday Addition\s*/i, ' ');
  n = n.replace(/\s*-?\s*Pre-?\s*registration\s+(only|required|recommended)\s*/i, ' ');
  n = n.replace(/\s*-\s*$/, '');
  return n.replace(/\s{2,}/g, ' ').trim();
}
function regNote(name) {
  if (/pre-?\s*registration\s+only/i.test(name)) return 'Pre-registration only';
  if (/pre-?\s*registration\s+required/i.test(name)) return 'Pre-registration required';
  return '';   // "recommended" is true of nearly everything, so it's in the key instead
}
function genderOnly(r) {
  if (/male only|male-only/i.test(r.name) && !/female/i.test(r.name)) return 'Boys and men only';
  if (/female only|female-only/i.test(r.name)) return 'Girls and women only';
  return '';
}

/* ---- main -------------------------------------------------------------- */

(async () => {
  const all = [];
  const problems = [];
  for (const cal of CALENDARS) {
    try {
      const rows = await pull(cal);
      console.error(`${cal.key}: ${rows.length} sessions`);
      all.push(...rows);
    } catch (e) {
      problems.push(`${cal.key}: ${e.message}`);
      console.error(`${cal.key} FAILED: ${e.message}`);
    }
  }
  if (!all.length) {
    console.error('No sessions pulled; leaving existing data.json untouched.');
    process.exit(1);
  }

  const kept = all
    .filter(r => fitsKid(r))
    // Emit only the fields the page renders: the descriptions are long and unused,
    // and this file is fetched by every visitor.
    .map(r => {
      const b = ageBounds(r);
      return {
        id: r.id,
        date: r.date,
        name: tidy(r.name),
        time: r.time,
        start: r.start,
        location: r.location,
        facility: r.facility,
        price: r.price,
        spots: r.spots,
        kind: r.kind,
        sport: sportOf(r),
        adult: adultPlays(r),
        gender: genderOnly(r),
        note: regNote(r.name),
        holiday: /holiday addition/i.test(r.name),
        ageMin: b.min,
        ageMax: b.max,
        ageLabel: b.min !== null && b.max !== null ? `${b.min}–${b.max}`
                : b.max !== null ? `${b.max} & under`
                : b.min !== null ? `${b.min}+`
                : 'All ages',
        // "Full" means the session is booked out; "Closed" means booking has shut
        // (normally because the session has already started). They read differently.
        full: /^full$/i.test(r.spots),
        closed: /^closed$/i.test(r.status) && !/^full$/i.test(r.spots),
        free: /^no fee$/i.test(r.price) || /^free /i.test(r.name),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date)
      || toMin(a.start) - toMin(b.start)
      || a.name.localeCompare(b.name));

  const byDate = {};
  for (const r of kept) (byDate[r.date] ||= []).push(r);

  const out = {
    generatedAt: new Date().toISOString(),
    source: 'Town of Milton PerfectMind booking system',
    ageBand: '8-13',
    counts: { pulled: all.length, kept: kept.length, days: Object.keys(byDate).length },
    problems,
    days: Object.keys(byDate).sort().map(d => ({ date: d, sessions: byDate[d] })),
  };

  const fs = require('fs');
  fs.writeFileSync(`${__dirname}/data.json`, JSON.stringify(out, null, 1));
  console.error(`wrote data.json: ${kept.length} kid-eligible of ${all.length} across ${out.counts.days} days`);
})();

function toMin(t) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec((t || '').trim());
  if (!m) return 0;
  let h = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) h += 12;
  return h * 60 + Number(m[2]);
}
