// SchechterHub for students: a small single-page app. No build step, no libraries.
// Helpers (esc, dates, api) started from ~/Projects/blackbaud-mobile/web/app.js on 2026-12-01.
//
// Rules that shape this file (see PLAN.md):
//  * What to do (Today, Plan) comes before how you're doing.
//  * Check marks, "I'll do it on" and "last looked" are the student's own notes. They
//    live in this browser only (localStorage), are cleared on sign-out, and the page
//    says so. Nothing here ever writes them to the server.
//  * The page only ever gets plain text from the server, and escapes it anyway.
//  * No overall number, no comparison, no red/green by grade, no notifications.

"use strict";

const view = document.querySelector("#view");
const pageQuery = new URLSearchParams(location.search);

// ── Helpers ─────────────────────────────────────────────────────────

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let freshOnce = false;

class SignInNeeded extends Error {}
// kind: "unavailable" (Blackbaud is down), "signin" (the connection expired),
// "denied" (Blackbaud won't show this), "server" (this app's server can't be reached).
class ApiError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function api(path) {
  // Every data route is /api/me/…: it names no student, because the server knows who is signed in.
  const url = new URL("api/me/" + path, location.href);
  // ?now=2026-12-01T09:10 on the page pretends it is that moment (demo only).
  if (pageQuery.get("now")) url.searchParams.set("now", pageQuery.get("now"));
  // The Refresh button: the first data call asks the server to look in Blackbaud again.
  if (freshOnce && path !== "meta") {
    url.searchParams.set("fresh", "1");
    freshOnce = false;
  }
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new ApiError("server", "Can't reach the app.");
  }
  if (res.status === 401) throw new SignInNeeded();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status === 502 ? body.code || "unavailable" : "other",
      `The server answered ${res.status}`);
  }
  return res.json();
}

const parseDay = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const isoDay = (dt) =>
  `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
const addDays = (iso, n) => {
  const d = parseDay(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const fmtDay = (iso, opts) => parseDay(iso).toLocaleDateString("en-US", opts);
const longDay = (iso) => fmtDay(iso, { weekday: "long", month: "long", day: "numeric" });
const shortDay = (iso) => fmtDay(iso, { weekday: "short", month: "short", day: "numeric" });
const dayLabel = (iso, today) =>
  iso === today ? "today" : iso === addDays(today, 1) ? "tomorrow" : shortDay(iso);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtTime = (hm) => {
  let [h, m] = hm.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${ap}`;
};
const fmtNum = (n) => String(Math.round(Number(n) * 100) / 100);

const BACK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';

// ── The student's own notes, kept on this device only ───────────────
//
//   done     {assignment id: true}      "I did it"
//   planned  {assignment id: "YYYY-MM-DD"}  "I'll do it on…"
//   seen     [assignment ids]           graded work already looked at
//   looked   "YYYY-MM-DD"               when How I'm doing was last opened
//   owner    which student these belong to (so a different student on the same
//            browser never sees them)

const NOTES_PREFIX = "schechterhub-student:";
const NOTES_KEY = NOTES_PREFIX + "notes:v1";
let notes = null;
let notesCanSave = true;

function loadNotes() {
  if (notes) return notes;
  try {
    notes = JSON.parse(localStorage.getItem(NOTES_KEY));
  } catch {
    notes = null;
  }
  if (!notes || typeof notes !== "object") notes = {};
  notes.done ||= {};
  notes.planned ||= {};
  notes.seen ||= [];
  return notes;
}

function saveNotes() {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
  } catch {
    notesCanSave = false;   // private browsing, or storage is full: keep going, say so
  }
}

function clearNotes() {
  notes = null;
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(NOTES_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch { /* nothing to clear */ }
}

const isDone = (id) => !!loadNotes().done[id];

// The day a student planned to do an item, if it is still a sensible day: between
// today and the due date, and inside the two weeks the Plan shows.
function plannedDay(a, plan) {
  const day = loadNotes().planned[a.id];
  if (!day || day < plan.today || (a.due >= plan.today && day > a.due)) return null;
  return plan.days.some((d) => d.date === day) ? day : null;
}

// The days an item can be planned for: today up to its due date. Work that is
// already past due can be planned for any day in the first week.
function planOptions(a, plan) {
  const last = a.due >= plan.today ? a.due : addDays(plan.today, 6);
  return plan.days.filter((d) => d.date >= plan.today && d.date <= last);
}

const DEVICE_NOTE = "Your check marks and plans are your own notes. They're saved only on this " +
  "device, so they won't show up on another computer or phone. They don't change anything in " +
  "Blackbaud, and your teachers can't see them.";

const DEVICE_SHORT = "Your check marks are saved only on this device. They don't change anything " +
  "in Blackbaud, and your teachers can't see them.";

// ── Pieces used by several screens ──────────────────────────────────

function itemChips(a) {
  const chips = [];
  if (a.state === "missing") chips.push('<span class="chip missing">Missing</span>');
  else if (a.state === "pastdue") chips.push('<span class="chip pastdue">Still open</span>');
  else if (a.state === "done") chips.push(`<span class="chip done">${a.score ? "Graded" : "Marked done in Blackbaud"}</span>`);
  return chips.join("");
}

// One assignment: a check box (the student's own note), and a link to its details.
// opts.plan (a Plan payload) adds the "I'll do it on" menu; opts.echo marks the
// copy that shows under the day the student planned to do it.
function itemHTML(a, today, opts = {}) {
  const ticked = isDone(a.id);
  const plan = opts.plan;
  const when = plan ? plannedDay(a, plan) : null;
  const classes = ["item", ticked ? "ticked" : "", a.state === "done" ? "blackbaud-done" : "",
    opts.echo ? "echo" : ""].join(" ");
  const dueText = opts.echo ? `Due ${esc(dayLabel(a.due, today))}` : `Due ${esc(dayLabel(a.due, today))}`;
  const planned = !opts.echo && when
    ? `<span class="chip plan">You'll do it ${esc(dayLabel(when, today))}</span>` : "";
  const echoNote = opts.echo ? '<span class="chip plan">Your plan</span>' : "";
  const next = a.state === "missing"
    ? '<div class="nextstep">Missing. Ask your teacher what to do next.</div>' : "";
  let menu = "";
  if (plan && a.state !== "done" && a.state !== "missing" && !ticked) {
    const options = planOptions(a, plan);
    if (options.length) {
      menu = `<div class="plan-row"><label class="when-select">I'll do it on
        <select data-plan="${esc(a.id)}" aria-label="I'll do it on: ${esc(a.title)}">
          <option value="">Not planned</option>
          ${options.map((d) => `<option value="${d.date}"${d.date === when ? " selected" : ""}>${
            esc(cap(dayLabel(d.date, today)))}</option>`).join("")}
        </select></label></div>`;
    }
  }
  return `<div class="${classes}" data-item="${esc(a.id)}">
    <label class="check"><input type="checkbox" data-tick="${esc(a.id)}"${ticked ? " checked" : ""}
      aria-label="I did it: ${esc(a.title)}"><span class="box"></span></label>
    <a class="body" href="#/assignment/${encodeURIComponent(a.id)}">
      <span class="class">${esc(a.class)}</span>
      <span class="title">${esc(a.title)}</span>
      <span class="meta">${itemChips(a)}${echoNote}${planned}<span>${dueText}</span><span>${esc(a.type)}</span></span>
      ${next}</a>${menu}</div>`;
}

// "9:05–9:55 AM", or "11:50 AM–12:30 PM" when the two sides differ.
function fmtRange(start, end) {
  const [a, b] = [fmtTime(start), fmtTime(end)];
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}

// Today's classes as a compact strip of tiles.
function blocksHTML(blocks) {
  return `<div class="tiles">${blocks.map((b) => `<div class="tile ${esc(b.kind)}${b.current ? " current" : ""}">
      <div class="t">${esc(fmtRange(b.start, b.end))}</div>
      <div class="n">${esc(b.title)}${b.current ? ' <span class="chip now">Now</span>' : ""}</div>
      ${b.room ? `<div class="r">${esc(b.room)}</div>` : ""}</div>`).join("")}</div>`;
}

function footerHTML(data) {
  return `<p class="updated small muted">${data.updated ? `Updated ${fmtTime(data.updated)}` : ""}
    <button class="pill" id="refresh" type="button">Refresh</button></p>`;
}

// What the screen on show can redraw from the data it already has (set by each screen).
let redraw = null;
let focusAfter = null;

function drawWith(fn) {
  const y = window.scrollY;
  fn();
  window.scrollTo(0, y);
  if (focusAfter) {
    view.querySelector(focusAfter)?.focus();
    focusAfter = null;
  }
}

// One handler for every check box and "I'll do it on" menu on any screen.
view.addEventListener("change", (event) => {
  const el = event.target;
  const n = loadNotes();
  if (el.matches("[data-tick]")) {
    const id = el.dataset.tick;
    if (el.checked) n.done[id] = true; else delete n.done[id];
    saveNotes();
    // Mark every copy of this item at once, without redrawing (so nothing jumps).
    view.querySelectorAll(`[data-tick]`).forEach((box) => {
      if (box.dataset.tick !== id) return;
      box.checked = el.checked;
      box.closest(".item")?.classList.toggle("ticked", el.checked);
    });
    const mine = view.querySelector("#mine-tick");
    if (mine) mine.checked = el.checked;
  } else if (el.matches("[data-plan]")) {
    const id = el.dataset.plan;
    if (el.value) n.planned[id] = el.value; else delete n.planned[id];
    saveNotes();
    if (redraw) {
      focusAfter = `[data-plan="${CSS.escape(id)}"]`;
      drawWith(redraw);
    }
  }
});

view.addEventListener("click", (event) => {
  if (event.target.closest("#refresh")) {
    event.target.closest("#refresh").disabled = true;
    event.target.closest("#refresh").textContent = "Refreshing…";
    freshOnce = true;
    render();
  }
});

// ── Today ───────────────────────────────────────────────────────────

async function today() {
  const data = await api("home");
  const greeting = Number(data.now.split(":")[0]) < 12 ? "Good morning"
    : Number(data.now.split(":")[0]) < 17 ? "Good afternoon" : "Good evening";

  redraw = () => {
    const n = loadNotes();
    const open = data.still_open.filter((a) => !n.done[a.id]);
    const stillOpen = [...open, ...data.missing];
    const big = data.big_things.filter((a) => !n.done[a.id]);
    const nextLabel = data.next_day.label === "Tomorrow" ? "tomorrow" : data.next_day.label;

    const notice = data.school_day ? "" : `<div class="notice"><strong>No school today${
      data.closed ? `: ${esc(data.closed)}` : ""}</strong>
      Classes start again ${esc(longDay(data.resumes))}.</div>`;

    const left = `
      ${stillOpen.length ? `<section><h2>Still open</h2>
        <p class="hint">Due before today, and Blackbaud doesn't show them as done.
          Not sure? Ask your teacher.</p>
        ${stillOpen.map((a) => itemHTML(a, data.today)).join("")}</section>` : ""}
      <section><h2>Due today</h2>
        ${data.due_today.length ? data.due_today.map((a) => itemHTML(a, data.today)).join("")
          : `<p class="empty">${data.school_day ? "Nothing is due today." : "Nothing is due today."}</p>`}</section>
      <section><h2>Due ${esc(nextLabel)}</h2>
        ${data.due_next.length ? data.due_next.map((a) => itemHTML(a, data.today)).join("")
          : `<p class="empty">Nothing is due ${esc(nextLabel)}.</p>`}</section>`;

    const day = data.classes_day;
    const right = `
      <section><h2>${esc(cap(day.label))}'s classes</h2>
        ${day.blocks.length ? blocksHTML(day.blocks)
          : '<p class="empty">No classes to show.</p>'}</section>
      <section><h2>Big things coming up</h2>
        <p class="hint">Tests, quizzes, projects and essays due in the next two weeks.</p>
        ${big.length ? big.map((a) => {
          const n = Math.round((parseDay(a.due) - parseDay(data.today)) / 864e5);
          const count = n <= 1 ? `<b>${n === 0 ? "Today" : "Tomorrow"}</b>` : `<b>${n}</b><span>days</span>`;
          return `<a class="card big" href="#/assignment/${encodeURIComponent(a.id)}">
          <div class="count">${count}</div>
          <div><div class="small muted">${esc(a.class)}</div>
            <div><strong>${esc(a.title)}</strong></div>
            <div class="small muted">${esc(a.type)} · due ${esc(shortDay(a.due))}</div></div></a>`;
        }).join("")
          : '<p class="empty">Nothing big in the next two weeks.</p>'}</section>`;

    view.innerHTML = `
      <p class="eyebrow">${esc(longDay(data.today))}</p>
      <h1>${greeting}, ${esc(data.student.first_name)}</h1>
      ${notice}
      <div class="cols"><div>${left}</div><div>${right}</div></div>
      <p class="small muted mt">${esc(DEVICE_SHORT)}</p>
      ${footerHTML(data)}`;
  };
  drawWith(redraw);
}

// ── Plan ────────────────────────────────────────────────────────────

let pickedDay = null;

async function plan() {
  const data = await api("assignments");
  const byId = new Map(data.assignments.map((a) => [a.id, a]));
  // Forget notes about days that are gone: a plan for a day already past means nothing.
  const n = loadNotes();
  let changed = false;
  for (const [id, day] of Object.entries(n.planned)) {
    if (day < data.today || !byId.has(id)) { delete n.planned[id]; changed = true; }
  }
  if (changed) saveNotes();

  redraw = () => {
    const notes = loadNotes();
    const today = data.today;
    const itemsOn = (date) => {
      const due = data.days.find((d) => d.date === date).ids.map((id) => byId.get(id));
      const echoes = Object.entries(notes.planned)
        .filter(([id, day]) => day === date && byId.has(id) && byId.get(id).due !== date
          && plannedDay(byId.get(id), data) === date)
        .map(([id]) => byId.get(id));
      return { due, echoes };
    };
    const strip = data.days.map((d) => {
      const { due } = itemsOn(d.date);
      const open = due.filter((a) => a.state === "todo" && !notes.done[a.id]).length;
      const dots = '<span class="dot"></span>'.repeat(Math.min(open, 4)) +
        (open > 4 ? '<span class="dot more">+</span>' : "");
      const cls = [d.school_day ? "" : "off", d.date === today ? "today" : "",
        d.date === pickedDay ? "on" : ""].join(" ");
      return `<button type="button" class="${cls}" data-day="${d.date}"
        aria-label="${esc(longDay(d.date))}: ${open} to do${d.closed ? ", " + esc(d.closed) : ""}">
        <span class="dow">${esc(fmtDay(d.date, { weekday: "short" }))}</span>
        <span class="num">${parseDay(d.date).getDate()}</span>
        <span class="dots">${dots}</span></button>`;
    }).join("");

    const openIds = data.still_open.filter((id) => !notes.done[id]);
    const stillOpen = [...openIds, ...data.missing].map((id) => byId.get(id));

    const groups = data.groups.map((g) => {
      const days = g.dates.map((date) => {
        const d = data.days.find((x) => x.date === date);
        const { due, echoes } = itemsOn(date);
        // A one-day group (Today, Tomorrow) has its date in the group heading already.
        const single = g.dates.length === 1;
        const head = `<div class="day-head${date === pickedDay ? " picked" : ""}" id="day-${date}"${single ? " hidden" : ""}>${
          esc(cap(dayLabel(date, today)))}
          ${d.closed ? `<span class="closed">· ${esc(d.closed)}, no school</span>` : ""}${
          !d.school_day && !d.closed ? '<span class="closed">· weekend</span>' : ""}${
          !due.length && !echoes.length ? '<span class="closed"> · nothing due</span>' : ""}</div>`;
        if (single && !due.length && !echoes.length) {
          return `<p class="empty">Nothing due ${esc(dayLabel(date, today))}.</p>`;
        }
        return head + echoes.map((a) => itemHTML(a, today, { plan: data, echo: true })).join("")
          + due.map((a) => itemHTML(a, today, { plan: data })).join("");
      }).join("");
      return `<section class="group"><h2>${esc(g.label)}${
        g.key === "today" || g.key === "tomorrow"
          ? `<span class="date">${esc(shortDay(g.dates[0]))}</span>` : ""}</h2>${days}</section>`;
    }).join("");

    view.innerHTML = `
      <p class="eyebrow">The next two weeks</p>
      <h1>Plan</h1>
      <p class="notice device">${esc(DEVICE_NOTE)}</p>
      <div class="plan-cols">
        <div><div class="strip" role="group" aria-label="The next two weeks">${strip}</div>
          <p class="small muted">Each dot is something due that day.</p></div>
        <div>
          ${stillOpen.length ? `<section><h2>Still open</h2>
            <p class="hint">Due before today and not shown as done in Blackbaud. Ask your teacher if you're not sure.</p>
            ${stillOpen.map((a) => itemHTML(a, today, { plan: data })).join("")}</section>` : ""}
          ${groups}
        </div>
      </div>
      ${footerHTML(data)}`;
  };
  drawWith(redraw);
}

// The two-week strip: tapping a day scrolls to it.
view.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-day]");
  if (!btn) return;
  pickedDay = btn.dataset.day;
  view.querySelectorAll("[data-day]").forEach((b) => b.classList.toggle("on", b === btn));
  view.querySelectorAll(".day-head").forEach((h) =>
    h.classList.toggle("picked", h.id === `day-${pickedDay}`));
  let target = document.getElementById(`day-${pickedDay}`);
  if (target?.hidden) target = target.closest(".group");   // a one-day group: scroll to its heading
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
});

// ── An assignment's details ─────────────────────────────────────────

async function assignment(id) {
  id = decodeURIComponent(id);
  const data = await api("assignments");
  const a = data.assignments.find((x) => x.id === id);
  if (!a) throw new ApiError("gone", "That assignment isn't on the list any more.");
  redraw = null;
  const n = loadNotes();
  const when = plannedDay(a, data);
  const facts = [
    ["Class", a.class],
    ["Type", a.type],
    ["Given out", a.assigned && longDay(a.assigned)],
    ["Due", a.due && longDay(a.due)],
    ["Score", a.score && `${fmtNum(a.score.earned)} of ${fmtNum(a.score.possible)}`],
    ["Notes from Blackbaud", a.note],
  ].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("");
  const options = planOptions(a, data);
  const state = { todo: "To do", done: "Marked done in Blackbaud", pastdue: "Still open", missing: "Missing" }[a.state];
  view.innerHTML = `<a class="back" href="${esc(lastTab)}">${BACK_ICON} Back</a>
    <h1>${esc(a.title)}</h1>
    <p><span class="chip ${esc(a.state)}">${esc(state)}</span></p>
    ${a.state === "missing" ? '<p class="notice"><strong>Ask your teacher</strong>Your teacher marked this as missing. They can tell you what to do next.</p>' : ""}
    ${a.state === "pastdue" ? '<p class="hint">This was due earlier and Blackbaud doesn\'t show it as done. Sometimes that\'s fine. Not sure? Ask your teacher.</p>' : ""}
    <div class="mine">
      <label class="tick"><span class="check"><input type="checkbox" id="mine-tick" data-tick="${esc(a.id)}"${n.done[a.id] ? " checked" : ""}><span class="box"></span></span> I did it</label>
      ${options.length && a.state !== "done" && a.state !== "missing" ? `<div class="row2"><label class="when-select">I'll do it on
        <select data-plan="${esc(a.id)}"><option value="">Not planned</option>${options.map((d) =>
          `<option value="${d.date}"${d.date === when ? " selected" : ""}>${esc(cap(dayLabel(d.date, data.today)))}</option>`).join("")}</select></label></div>` : ""}
      <p class="small muted mt-s">${esc(DEVICE_NOTE)}</p>
    </div>
    <dl class="facts">${facts}</dl>
    ${a.description ? `<h2>From your teacher</h2><div class="description">${esc(a.description)}</div>` : ""}`;
}

// ── How I'm doing ───────────────────────────────────────────────────

async function doing() {
  const data = await api("classes");
  redraw = null;
  const n = loadNotes();
  // Graded work not looked at yet, worked out once so it stays marked while this
  // screen is open. It counts as looked at from now on.
  const seen = new Set(n.seen);
  const newIds = new Set(data.recent_ids.filter((id) => !seen.has(id)));
  const firstTime = !n.looked;
  const lastLooked = n.looked;
  n.seen = [...new Set([...n.seen, ...data.recent_ids])].slice(-300);
  n.looked = data.today;
  saveNotes();

  const all = data.classes.flatMap((c) => c.recent.map((a) => ({ a, c })))
    .filter(({ a }) => newIds.has(a.id));
  const score = (a) => `${fmtNum(a.score.earned)} of ${fmtNum(a.score.possible)}`;

  const newBlock = !data.classes.some((c) => c.recent.length) ? "" : `<section>
    <h2>New since you last looked</h2>
    ${all.length ? `<ul class="scores card">${all.map(({ a }) => `<li><span class="t"><span class="chip new">New</span>
      <a href="#/assignment/${encodeURIComponent(a.id)}">${esc(a.title)}</a>
      <span class="sub">${esc(a.class)}</span></span><span class="s">${score(a)}</span></li>`).join("")}</ul>`
      : `<p class="empty">Nothing new${lastLooked ? ` since ${esc(shortDay(lastLooked))}` : ""}.</p>`}
    ${firstTime && all.length ? '<p class="small muted">This is the first time you\'ve looked here, so everything from the last two weeks counts as new.</p>' : ""}
  </section>`;

  const cards = data.classes.map((c) => {
    const pct = data.grades_available && data.show_percent && c.grade_pct != null;
    const detail = [c.teacher, c.room].filter(Boolean).map(esc).join(" · ");
    return `<div class="card cls">
      <div class="head"><span class="name">${esc(c.name)}</span>
        ${pct ? `<span><span class="pct">${esc(c.grade_pct.toFixed(1))}%</span></span>` : ""}</div>
      <div class="small muted">${detail}</div>
      ${pct ? '<div class="pct-note">Right now, worked out by this app</div>' : ""}
      ${c.recent.length ? `<h4>Graded in the last two weeks</h4><ul class="scores">${c.recent.map((a) => `<li>
        <span class="t">${newIds.has(a.id) ? '<span class="chip new">New</span>' : ""}<a href="#/assignment/${encodeURIComponent(a.id)}">${esc(a.title)}</a></span>
        <span class="s">${score(a)}</span></li>`).join("")}</ul>`
        : (data.grades_available ? '<p class="small muted mt">Nothing graded in the last two weeks.</p>' : "")}
      ${c.missing.length ? `<h4>Missing</h4>${c.missing.map((a) => `<p class="missing-line"><a href="#/assignment/${encodeURIComponent(a.id)}">${esc(a.title)}</a>.
        Ask your teacher what to do next.</p>`).join("")}` : ""}
      ${c.categories.length ? `<details><summary>What counts in this class</summary>
        <ul class="cats">${c.categories.map((k) => `<li>${esc(k.name)}: ${esc(fmtNum(k.weight))}%</li>`).join("")}</ul>
        <p class="small muted">Categories with a bigger percent move your grade more.</p></details>` : ""}
    </div>`;
  }).join("");

  view.innerHTML = `
    <p class="eyebrow">Check in</p>
    <h1>How I'm doing</h1>
    <p class="hint">A look at each class, to help you decide what to work on. Your classes aren't added together,
      on purpose.</p>
    ${!data.grades_available ? `<div class="notice"><strong>${esc(data.grades_message || "Grades aren't available here yet.")}</strong>
      You can still see what's missing below. Your grades are in Blackbaud.</div>` : ""}
    ${newBlock}
    <h2>Your classes</h2>
    <div class="cards">${cards || '<p class="empty">No classes found.</p>'}</div>
    ${data.grades_disclaimer ? `<p class="small muted">${esc(data.grades_disclaimer)}</p>` : ""}
    ${footerHTML(data)}`;
}

// ── Calendar ────────────────────────────────────────────────────────

async function calendar() {
  const data = await api("calendar");
  redraw = null;
  const events = data.events.filter((e) => e.date >= data.today);
  const byDay = new Map();
  for (const e of events) {
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e);
  }
  const days = [...byDay].map(([date, list]) => `<div class="agenda-day">
    <div class="date ${date === data.today ? "today" : ""}">
      <span class="dow">${esc(fmtDay(date, { weekday: "short" }))}</span>
      <span class="num">${parseDay(date).getDate()}</span></div>
    <div class="list">${list.map((e) => `<div class="event ${esc(e.category)}">
      <div class="title">${esc(e.title)}${e.groups ? `<div class="groups">${esc(e.groups.join(", "))}</div>` : ""}</div>
      <div class="time">${e.start ? `${fmtTime(e.start)}<br>${fmtTime(e.end)}` : "All day"}</div>
    </div>`).join("")}</div></div>`).join("");
  view.innerHTML = `
    <p class="eyebrow">The next few weeks</p>
    <h1>Calendar</h1>
    <p class="hint">School-wide events, and events for your grade.</p>
    ${days || '<p class="empty">Nothing on the calendar yet.</p>'}`;
}

// ── Sign in, sign out, errors ───────────────────────────────────────

function showSignIn(message = "") {
  document.body.classList.add("signed-out");
  redraw = null;
  view.innerHTML = `
    <h1 class="spaced">Sign in</h1>
    <p class="muted">Use your own Blackbaud login, the one you use for school.
      You'll only see your own classes and work.</p>
    ${message ? `<p class="notice">${esc(message)}</p>` : ""}
    <form action="connect" method="get">
      <p><label class="small"><input type="checkbox" name="keep" value="1">
        Keep me signed in on this device for 14 days</label><br>
        <span class="small muted">Leave this unticked on a school or shared computer. Then you're signed out when you close the browser.</span></p>
      <p><button class="primary" type="submit">Sign in with Blackbaud</button></p>
    </form>`;
}

async function signOut() {
  try {
    await fetch("api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  } catch { /* the notes are cleared below either way */ }
  clearNotes();
  location.hash = "#/today";
  location.reload();   // start clean, so nothing already loaded stays in memory
}

function showError(err) {
  let title = "Something went wrong";
  let message = "Try again in a minute.";
  if (err.kind === "unavailable") {
    title = "Can't reach Blackbaud right now";
  } else if (err.kind === "gone") {
    title = "That isn't on your list any more";
    message = "It may have been changed or removed in Blackbaud.";
  } else if (err.kind === "denied") {
    title = "Blackbaud doesn't show this to your account";
    message = "The rest of the app may still work.";
  } else if (err.kind === "signin") {
    return showSignIn("Your sign-in ran out. Please sign in again.");
  } else if (err.kind === "server") {
    title = "Can't reach the app";
    message = "Check that you're online, then try again.";
  }
  redraw = null;
  view.innerHTML = `<h1 class="spaced">${esc(title)}</h1>
    <p class="muted">${esc(message)}</p>
    <p><button class="primary" id="retry" type="button">Try again</button></p>
    <p><a href="#/today">Back to Today</a></p>`;
  view.querySelector("#retry").addEventListener("click", render);
}

// ── Router ──────────────────────────────────────────────────────────

const routes = { today, plan, doing, calendar, assignment };
const tabFor = { today: "today", plan: "plan", doing: "doing", calendar: "calendar", assignment: "plan" };
let lastTab = "#/today";
let ready = false;

async function render() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const name = routes[parts[0]] ? parts[0] : "today";
  if (name !== "assignment") lastTab = `#/${name}`;
  document.querySelectorAll(".tabs a").forEach((a) =>
    a.classList.toggle("on", a.dataset.tab === tabFor[name]));
  // Say so if it takes more than a moment, rather than showing a blank page.
  const slow = setTimeout(() => {
    view.innerHTML = '<p class="loading" role="status">Loading…</p>';
  }, 150);
  try {
    await routes[name](...parts.slice(1));
    document.body.classList.remove("signed-out");
    document.querySelector("#signout").hidden = false;
    if (!notesCanSave) {
      view.insertAdjacentHTML("afterbegin", '<p class="notice">This browser won\'t save your notes, so your check marks will be gone when you close it.</p>');
    }
  } catch (err) {
    if (err instanceof SignInNeeded) showSignIn(); else showError(err);
  } finally {
    clearTimeout(slow);
  }
  window.scrollTo(0, 0);
}

async function boot() {
  document.querySelector("#signout").addEventListener("click", signOut);
  let session = { login_required: false, signed_in: true, mode: "demo" };
  try {
    session = await (await fetch("api/session")).json();
  } catch { /* render() will show "can't reach the app" */ }
  document.querySelector("#demo").hidden = session.mode !== "demo";
  // The online copy is a frozen snapshot of the demo (tools/build_static_demo.py): say so.
  if (session.frozen) document.querySelector("#demo").textContent += ` · frozen at ${session.frozen}`;
  if (session.login_required && !session.signed_in) {
    showSignIn();
  } else {
    // Whose notes are these? If a different student has signed in on this browser
    // since, their notes go. (The owner is an opaque tag, not an id.)
    try {
      const me = await api("meta");
      const n = loadNotes();
      if (n.owner && n.owner !== me.owner) { clearNotes(); loadNotes(); }
      loadNotes().owner = me.owner;
      saveNotes();
    } catch (err) {
      if (err instanceof SignInNeeded) { showSignIn(); return; }
    }
    await render();
  }
  ready = true;
  window.addEventListener("hashchange", () => { if (ready) render(); });
}

boot();
