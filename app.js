// SciLore web UI — plain ES module, no build step. Talks to the scilore core API (same origin by default).
const API = (window.SCILORE_API || "") + "/api";
const $ = (sel, el = document) => el.querySelector(sel);
const state = { meta: null, projects: [], items: [], current: null, view: null };

const TYPE_LABEL = { paper: "Papers", project: "Projects", idea: "Ideas", dataset: "Datasets", benchmark: "Benchmarks",
  code: "Code", venue: "Venues", person: "People" };

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: { "Content-Type": "application/json" }, ...opts,
    body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  const ct = res.headers.get("content-type") || "";
  return ct.includes("json") ? res.json() : res.text();
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.firstElementChild.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------- tiny markdown renderer (headings, lists, emphasis, code, links, [[wikilinks]]) ----------
function md(src, known) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, k, alias) => {
      const key = k.trim();
      const ok = known.has(key);
      return `<a class="wikilink${ok ? "" : " missing"}" href="#/e/${encodeURIComponent(key)}">${alias || key}</a>`;
    })
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = []; let list = null;
  for (const line of src.split("\n")) {
    const h = line.match(/^(#{1,4})\s+(.*)/), li = line.match(/^\s*[-*]\s+(.*)/), ol = line.match(/^\s*\d+\.\s+(.*)/);
    if (!li && !ol && list) { out.push(`</${list}>`); list = null; }
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (li || ol) {
      const tag = li ? "ul" : "ol";
      if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline((li || ol)[1])}</li>`);
    } else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join("");
}

// ---------- sidebar ----------
async function loadMeta() {
  state.meta = await api("/meta");
  state.projects = await api("/entities?type=project&limit=500");
  renderSidebar();
  const sel = $("#add-project");
  sel.innerHTML = '<option value="">→ Inbox</option>' +
    state.projects.map((p) => `<option value="${esc(p.key)}">→ ${esc(p.title)}</option>`).join("");
  $("#new-type").innerHTML = ["project", "idea", "venue", "dataset", "benchmark", "code", "person"]
    .map((t) => `<option>${t}</option>`).join("");
}

function renderSidebar() {
  const s = state.meta.stats;
  const sum = (k) => Object.values(s).reduce((a, x) => a + (x[k] || 0), 0);
  const current = state.listHash || "#/inbox";
  const link = (href, label, count, icon = "") =>
    `<a href="${href}" class="nav-link d-flex justify-content-between align-items-center ${current === href ? "active" : ""}"><span class="label">${icon ? `<span class="ico">${icon}</span>` : ""}${label}</span>${count ? `<span class="badge rounded-pill count">${count}</span>` : ""}</a>`;
  $("#sidebar").innerHTML = `<div class="nav nav-pills flex-column">
    ${link("#/inbox", "Inbox", sum("inbox"), "📥")}
    ${link("#/proposed", "Proposed by agents", sum("proposed"), "🤖")}
    ${link("#/status/reading", "Reading", state.meta.reading, "📖")}
    ${link("#/deadlines", "Deadlines", state.meta.due_soon, "⏰")}
    <h6 class="sidebar-heading">Library</h6>
    ${state.meta.entity_types.map((t) => link(`#/type/${t}`, TYPE_LABEL[t] || t, s[t]?.total || 0)).join("")}
    <h6 class="sidebar-heading">Projects</h6>
    ${state.projects.map((p) => link(`#/project/${encodeURIComponent(p.key)}`, esc(p.title))).join("") || '<div class="small text-body-secondary px-3">none yet</div>'}
    <h6 class="sidebar-heading">System</h6>
    ${link("#/journal", "Change journal", "", "🕓")}
    <a class="nav-link" href="/api/export/bibtex" target="_blank"><span class="label"><span class="ico">⤓</span>Export BibTeX</span></a></div>
    <button class="btn btn-outline-primary btn-sm new" id="new-btn">+ New project / idea / …</button>`;
  $("#new-btn").onclick = () => { renderNewFields(); $("#new-dialog").showModal(); };
}

// ---------- badges ----------
const typeBadge = (t) => `<span class="badge type-badge">${esc(t)}</span>`;
const STATUS_CLS = { "to-read": "text-bg-secondary", reading: "text-bg-primary", read: "text-bg-success", cited: "text-bg-info" };
const statusBadge = (s) => `<span class="badge ${STATUS_CLS[s] || "text-bg-light border"}">${esc(s)}</span>`;

// ---------- list ----------
function itemHtml(e) {
  const bits = summary(e);
  return `<button type="button" class="list-group-item list-group-item-action item ${state.current === e.key ? "active" : ""}" data-key="${esc(e.key)}">
    <div class="title fw-semibold">${esc(e.title)}</div>
    <div class="meta small mt-1">
      ${typeBadge(e.type)}
      ${e.read_status ? statusBadge(e.read_status) : ""}
      ${e.review === "proposed" ? '<span class="badge text-bg-warning">proposed</span>' : ""}
      ${e.pdf_path ? '<span class="badge text-bg-danger-subtle border border-danger-subtle text-danger-emphasis">PDF</span>' : ""}
      <span class="bits">${esc(bits)}</span>
    </div>
    ${e.tags?.length ? `<div class="mt-1">${e.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>` : ""}
  </button>`;
}

function renderList(title, items, extra = "") {
  state.items = items;
  $("#list").innerHTML = `<div class="list-head"><h2 class="h6 mb-0">${title}</h2><span class="small text-body-secondary">${items.length} item(s) ${extra}</span></div>` +
    (items.length ? `<div class="list-group list-group-flush border-top">${items.map(itemHtml).join("")}</div>` : '<div class="empty text-body-secondary">Nothing here yet.</div>');
  $("#list").querySelectorAll(".item").forEach((el) => (el.onclick = () => openEntity(el.dataset.key)));
}

async function renderJournal() {
  const rows = await api("/changes?limit=300");
  const batches = [];
  for (const c of rows) {
    const last = batches[batches.length - 1];
    if (last && last.batch === c.batch) last.items.push(c); else batches.push({ batch: c.batch, items: [c] });
  }
  $("#list").innerHTML = `<div class="list-head"><h2 class="h6 mb-0">Change journal</h2>
      <span class="small text-body-secondary">one action = one batch; undo reverts the whole batch</span>
      <button class="btn btn-outline-secondary btn-sm ms-auto" id="undo-last">Undo last batch</button></div>
    <div class="px-3"><table class="table table-sm table-hover align-top journal">${batches.map((b) => {
      const c = b.items[b.items.length - 1];  // oldest change of the batch
      const done = b.items.every((x) => x.reverted) || c.op === "undo";
      return `<tr class="${b.items.every((x) => x.reverted) ? "reverted" : ""}">
        <td class="small text-body-secondary nowrap">${esc(c.ts.replace("T", " ").slice(0, 16))}</td>
        <td class="nowrap ${c.actor.startsWith("agent") ? "actor-agent" : ""}">${esc(c.actor)}</td>
        <td>${b.items.slice().reverse().map((x) => `<div><code class="small">${esc(x.op)}</code> ${esc(x.summary)}</div>`).join("")}</td>
        <td>${!done ? `<button class="btn btn-outline-secondary btn-sm py-0" data-batch="${b.batch}">undo</button>` : ""}</td></tr>`;
    }).join("")}
    </table></div>`;
  $("#undo-last").onclick = () => undo();
  $("#list").querySelectorAll("[data-batch]").forEach((b) => (b.onclick = () => undo(b.dataset.batch)));
}

async function renderDeadlines() {
  const rows = await api("/upcoming?days=365");
  $("#list").innerHTML = `<div class="list-head"><h2 class="h6 mb-0">Deadlines</h2><span class="small text-body-secondary">next 12 months · venues and projects</span></div>` +
    (rows.length ? `<div class="px-3"><table class="table table-sm table-hover journal">${rows.map((r) => `<tr class="${r.in_days <= 14 ? "table-warning" : ""}">
      <td class="nowrap">${esc(r.date)}</td><td class="nowrap text-body-secondary">in ${r.in_days} d</td>
      <td class="nowrap">${esc(r.what.replace("_", " "))}</td>
      <td><a href="#/e/${encodeURIComponent(r.key)}">${esc(r.title)}</a> ${typeBadge(r.type)}
        ${r.placeholder ? '<span class="badge text-bg-warning" title="not confirmed">placeholder</span>' : ""}</td></tr>`).join("")}</table></div>`
      : '<div class="empty text-body-secondary">No dated milestones. Add deadlines to venues or projects.</div>');
}

async function undo(batch) {
  const r = await api("/undo", { method: "POST", body: { batch: batch || null } });
  toast(`Reverted ${r.reverted} change(s)`);
  await refresh();
}

// ---------- detail ----------
async function openEntity(key) {
  state.current = key;
  const want = `#/e/${encodeURIComponent(key)}`;
  if (location.hash !== want) history.replaceState(null, "", want);
  document.querySelectorAll(".item").forEach((el) => el.classList.toggle("active", el.dataset.key === key));
  let e;
  try { e = await api(`/entities/${encodeURIComponent(key)}`); }
  catch (err) { $("#detail").innerHTML = `<div class="empty text-body-secondary">${esc(err.message)}</div>`; return; }
  const known = new Set([...state.items.map((x) => x.key), ...state.projects.map((p) => p.key), e.key,
    ...e.links.outgoing.map((l) => l.entity.key), ...e.links.incoming.map((l) => l.entity.key)]);
  const d = e.data || {};
  const ids = Object.entries(e.identifiers || {}).map(([k, v]) => {
    const href = k === "doi" ? `https://doi.org/${v}` : k === "arxiv" ? `https://arxiv.org/abs/${v}` :
      k === "s2" ? `https://www.semanticscholar.org/paper/${v}` : k === "url" ? v : null;
    return href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${k}:${esc(v)}</a>` : `${k}:${esc(v)}`;
  }).join(" · ");
  const linkRow = (l, arrow) => `<li class="list-group-item d-flex gap-2 align-items-center px-2"><span class="ltype">${arrow} ${esc(l.type)}</span>
      ${typeBadge(l.entity.type)}<a class="text-truncate" href="#/e/${encodeURIComponent(l.entity.key)}">${esc(l.entity.title)}</a>
      ${Object.keys(l.data || {}).length ? `<span class="badge text-bg-light border">${esc(Object.entries(l.data).map(([k, v]) => `${k}=${v}`).join(", "))}</span>` : ""}
      ${l.type !== "mentions" ? `<button class="btn btn-sm btn-link text-danger x p-0 ms-auto" data-unlink="${l.id}" title="remove link">✕</button>` : ""}</li>`;
  const isPaper = e.type === "paper";
  const typed = [...e.links.outgoing.map((l) => [l, "→"]), ...e.links.incoming.map((l) => [l, "←"])]
    .filter(([l]) => l.type !== "mentions").sort((a, b) => a[0].type.localeCompare(b[0].type));
  const mentionsOut = e.links.outgoing.filter((l) => l.type === "mentions");
  const mentionsIn = e.links.incoming.filter((l) => l.type === "mentions");
  const chip = (l) => `<a class="badge rounded-pill text-bg-light border chip" href="#/e/${encodeURIComponent(l.entity.key)}" title="${esc(l.entity.type)}">${esc(l.entity.title)}</a>`;
  const schemaKeys = new Set(fieldsOf(e.type).map((f) => f.key));
  const hidden = new Set(["tldr", "pdf_url", "metadata_from", "published", "demo"]);
  const extraData = Object.entries(d).filter(([k]) => !schemaKeys.has(k) && !hidden.has(k));
  const nd = nextDate(e);

  $("#detail").innerHTML = `
    <div class="d-flex flex-wrap gap-2 align-items-center mb-2">${typeBadge(e.type)}
      ${e.review === "proposed" ? `<span class="badge text-bg-warning">proposed by ${esc(e.created_by)}</span><button class="btn btn-success btn-sm py-0" id="accept">Accept</button>` : ""}
      ${e.inbox ? '<span class="badge text-bg-secondary">in Inbox</span><button class="btn btn-outline-secondary btn-sm py-0" id="file-out">Mark filed</button>' : ""}
      <span class="small text-body-secondary ms-auto">key <code>${esc(e.key)}</code></span></div>
    <h1 class="h4" contenteditable="true" spellcheck="false" id="title">${esc(e.title)}</h1>
    ${isPaper ? `
      ${d.authors?.length ? `<div class="authors text-body-secondary">${esc(d.authors.join(", "))}</div>` : ""}
      <div class="small text-body-secondary">${[d.year, d.venue].filter(Boolean).map(esc).join(" · ")}${ids ? " — " + ids : ""}</div>
      ${d.tldr ? `<div class="alert alert-info py-2 my-3"><strong>TL;DR</strong> ${esc(d.tldr)}</div>` : ""}
      ${d.abstract ? `<details class="abstract" open><summary class="small text-body-secondary">Abstract</summary>${esc(d.abstract)}</details>` : ""}`
    : `<div class="small text-body-secondary">${esc(summary(e))}${d.url ? ` · <a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.url.replace(/^https?:\/\//, ""))}</a>` : ""}</div>
       ${nd ? `<div class="alert ${daysUntil(nd[1]) <= 14 ? "alert-warning" : "alert-secondary"} d-inline-block py-1 px-2 my-2">⏰ next: <strong>${esc(nd[0].replace("_", " "))}</strong> ${esc(nd[1])} — in ${daysUntil(nd[1])} days</div>` : ""}
       ${e.type === "project" ? `<div class="small"><a href="#/project/${encodeURIComponent(e.key)}">→ show everything filed in this project</a></div>` : ""}`}

    <section><h3>${isPaper ? "Reading" : "Details"}</h3>
      ${isPaper ? `<div class="d-flex flex-wrap gap-2 align-items-center mb-2">
        <select id="read-status" class="form-select form-select-sm w-auto">${state.meta.read_statuses.map((s) => `<option ${s === e.read_status ? "selected" : ""}>${s}</option>`).join("")}</select>
        ${e.pdf_path ? `<a class="btn btn-outline-danger btn-sm" href="/api/entities/${encodeURIComponent(e.key)}/pdf" target="_blank">📄 Open PDF</a>` : '<span class="small text-body-secondary">no PDF (attach: <code>scilore attach</code>)</span>'}
      </div>` : ""}
      ${isPaper ? `<details class="meta-edit"><summary class="small text-body-secondary">Edit metadata</summary>${fieldsForm(e.type, d)}</details>` : fieldsForm(e.type, d)}
      <div class="row g-2">
        <div class="col-md"><div class="input-group input-group-sm"><span class="input-group-text">Tags</span><input id="tags" class="form-control" value="${esc(e.tags.join(", "))}" placeholder="comma separated"></div></div>
        ${state.meta.has_source.includes(e.type) ? `<div class="col-md"><div class="input-group input-group-sm"><span class="input-group-text">Source</span><input id="source" class="form-control" value="${esc(e.source || "")}" placeholder="where it came from"></div></div>` : ""}
      </div>
      ${extraData.length ? `<div class="small text-body-secondary mt-2">${extraData.map(([k, v]) => `${esc(k)}: <code>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</code>`).join(" · ")}</div>` : ""}
    </section>

    <section class="links"><h3>Links</h3>
      <ul class="list-group list-group-flush mb-2">${typed.map(([l, arrow]) => linkRow(l, arrow)).join("")}</ul>
      ${mentionsOut.length ? `<div class="mentions"><span class="ltype">→ mentions</span>${mentionsOut.map(chip).join("")}</div>` : ""}
      ${mentionsIn.length ? `<div class="mentions"><span class="ltype">← mentioned in</span>${mentionsIn.map(chip).join("")}</div>` : ""}
      ${!e.links.outgoing.length && !e.links.incoming.length ? '<div class="small text-body-secondary">No links yet.</div>' : ""}
      <form class="d-flex flex-wrap gap-2 mt-2" id="link-form">
        <select id="link-type" class="form-select form-select-sm w-auto">${Object.keys(state.meta.link_types).filter((t) => t !== "mentions")
          .map((t) => `<option ${t === (DEFAULT_LINK[e.type] || "related") ? "selected" : ""}>${t}</option>`).join("")}</select>
        <input id="link-target" class="form-control form-control-sm flex-fill w-auto" list="link-options" placeholder="target: type to search…" autocomplete="off">
        <datalist id="link-options"></datalist>
        <input id="link-data" class="form-control form-control-sm" placeholder="metric=nDCG@10, value=0.61" style="width:190px" ${DEFAULT_LINK[e.type] === "evaluated_on" ? "" : "hidden"}>
        <button class="btn btn-outline-primary btn-sm">Link</button>
      </form>
    </section>

    <section><h3>Note <span class="hint">— Markdown, [[key]] links · <code>${esc(e.note_path.split("/").slice(-3).join("/"))}</code></span></h3>
      <div class="d-flex gap-2 mb-2"><button class="btn btn-outline-secondary btn-sm" id="toggle-preview">Preview</button><button class="btn btn-primary btn-sm" id="save-note">Save (⌘S)</button></div>
      <textarea class="form-control note" id="note" spellcheck="true">${esc(e.note)}</textarea>
      <div class="preview card card-body py-2" id="preview" hidden></div>
    </section>
    <section><button class="btn btn-outline-danger btn-sm" id="delete">Delete…</button></section>`;

  const patch = async (body, msg) => { await api(`/entities/${encodeURIComponent(e.key)}`, { method: "PATCH", body }); if (msg) toast(msg); refreshList(); };
  $("#title").onblur = (ev) => { const t = ev.target.textContent.trim(); if (t && t !== e.title) patch({ title: t }, "Title saved"); };
  $("#title").onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.target.blur(); } };
  $("#read-status")?.addEventListener("change", (ev) => patch({ read_status: ev.target.value }, "Status updated"));
  $("#tags").onchange = (ev) => patch({ tags: ev.target.value.split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean) }, "Tags saved");
  $("#source")?.addEventListener("change", (ev) => patch({ source: ev.target.value }, "Source saved"));
  $("#detail").querySelectorAll(".fields [data-field]").forEach((el) => (el.onchange = () =>
    patch({ data: { [el.dataset.field]: readField(el) } }, "Saved").then(() => e.type === "paper" || openEntity(e.key))));
  $("#link-type").onchange = (ev) => { $("#link-data").hidden = ev.target.value !== "evaluated_on"; };
  $("#accept")?.addEventListener("click", async () => { await api(`/entities/${encodeURIComponent(e.key)}/accept`, { method: "POST" }); toast("Accepted"); refresh(); });
  $("#file-out")?.addEventListener("click", async () => { await patch({ inbox: false }, "Removed from Inbox"); refresh(); });
  $("#delete").onclick = async () => {
    if (!confirm(`Delete "${e.title}"? (You can undo it from the journal.)`)) return;
    await api(`/entities/${encodeURIComponent(e.key)}`, { method: "DELETE" });
    toast("Deleted — undo in the journal"); state.current = null; $("#detail").innerHTML = ""; refresh();
  };
  const saveNote = async () => {
    const r = await api(`/entities/${encodeURIComponent(e.key)}/note`, { method: "PUT", body: { text: $("#note").value } });
    toast(r.unresolved_links.length ? `Saved. Unknown [[links]]: ${r.unresolved_links.join(", ")}` : "Note saved");
    openEntity(e.key);
  };
  $("#save-note").onclick = saveNote;
  $("#note").onkeydown = (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === "s") { ev.preventDefault(); saveNote(); } };
  $("#toggle-preview").onclick = () => {
    const p = $("#preview"), show = p.hidden;
    p.innerHTML = md($("#note").value, known); p.hidden = !show; $("#note").hidden = show;
    $("#toggle-preview").textContent = show ? "Edit" : "Preview";
  };
  if (e.note.trim()) $("#toggle-preview").click();
  $("#detail").querySelectorAll("[data-unlink]").forEach((b) => (b.onclick = async () => {
    await api(`/links/${b.dataset.unlink}`, { method: "DELETE" }); toast("Link removed"); openEntity(e.key); refreshList();
  }));
  // link target autocomplete via search
  const tgt = $("#link-target");
  tgt.oninput = debounce(async () => {
    if (tgt.value.length < 2) return;
    const res = await api(`/search?q=${encodeURIComponent(tgt.value)}&limit=10`);
    $("#link-options").innerHTML = res.filter((x) => x.key !== e.key)
      .map((x) => `<option value="${esc(x.key)}">${esc(x.type)}: ${esc(x.title)}</option>`).join("");
  }, 200);
  $("#link-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const data = {};
    $("#link-data").value.split(",").map((x) => x.trim()).filter(Boolean).forEach((kv) => {
      const [k, ...v] = kv.split("="); const val = v.join("=").trim();
      data[k.trim()] = val !== "" && !isNaN(Number(val)) ? Number(val) : val;
    });
    try {
      await api("/links", { method: "POST", body: { from_id: e.id, to_id: tgt.value.trim(), type: $("#link-type").value, data: Object.keys(data).length ? data : null } });
      toast("Linked"); openEntity(e.key); refreshList();
    } catch (err) { toast(err.message); }
  };
}

// ---------- typed fields (schema comes from /api/meta → type_fields) ----------
const fieldsOf = (type) => state.meta.type_fields[type] || [];
const DEFAULT_LINK = { paper: "in_project", idea: "inspired_by", project: "target_venue", code: "implements",
  dataset: "related", benchmark: "related", venue: "related", person: "related" };

function fieldInput(f, value) {
  const v = value ?? "";
  const attrs = `data-field="${f.key}" data-kind="${f.kind}" title="${esc(f.hint || f.label)}"`;
  if (f.kind === "select")
    return `<select class="form-select form-select-sm" ${attrs}><option value="">—</option>${f.options.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  if (f.kind === "textarea") return `<textarea class="form-control form-control-sm" ${attrs} rows="3" placeholder="${esc(f.hint)}">${esc(v)}</textarea>`;
  const type = { date: "date", number: "number", url: "url" }[f.kind] || "text";
  const shown = Array.isArray(v) ? v.join(", ") : v;
  return `<input class="form-control form-control-sm" ${attrs} type="${type}" value="${esc(shown)}" placeholder="${esc(f.hint)}">`;
}

function fieldsForm(type, data) {
  return `<div class="fields row g-2 mb-2">${fieldsOf(type).map((f) =>
    `<label class="${f.kind === "textarea" ? "col-12" : "col-sm-6 col-xl-4"}"><span class="form-label small text-body-secondary d-block mb-1">${esc(f.label)}</span>${fieldInput(f, data?.[f.key])}</label>`).join("")}</div>`;
}

function readField(el) {
  const raw = el.value.trim();
  if (raw === "") return null; // null removes the key on the server
  if (el.dataset.kind === "number") return Number(raw);
  if (el.dataset.kind === "list") return raw.split(",").map((x) => x.trim()).filter(Boolean);
  return raw;
}

function collectFields(root) {
  const data = {};
  root.querySelectorAll("[data-field]").forEach((el) => { const v = readField(el); if (v !== null) data[el.dataset.field] = v; });
  return data;
}

function daysUntil(iso) { return Math.round((new Date(iso + "T00:00:00") - new Date(new Date().toDateString())) / 864e5); }

function nextDate(e) {
  const dates = (state.meta.venue_dates || []).map((k) => [k, e.data?.[k]]).filter(([, v]) => v && daysUntil(v) >= 0);
  if (e.type === "project" && e.data?.deadline && daysUntil(e.data.deadline) >= 0) dates.push(["deadline", e.data.deadline]);
  dates.sort((a, b) => a[1].localeCompare(b[1]));
  return dates[0];
}

function summary(e) {
  const d = e.data || {};
  if (e.type === "paper") {
    const authors = (d.authors || []).slice(0, 3).join(", ") + ((d.authors || []).length > 3 ? " et al." : "");
    return [authors, d.year, d.venue && d.venue !== "arXiv" ? d.venue : (e.identifiers?.arxiv ? "arXiv" : "")].filter(Boolean).join(" · ");
  }
  const nd = nextDate(e);
  const due = nd ? `${nd[0].replace("_", " ")} ${nd[1]} (${daysUntil(nd[1])} d)` : "";
  const by = {
    project: [d.status, d.kind, d.goal, due],
    idea: [d.stage, d.effort && `effort ${d.effort}`, d.impact && `impact ${d.impact}`],
    venue: [d.kind, d.location, d.rank, due],
    dataset: [(d.languages || []).join("/"), d.size, d.license],
    benchmark: [(d.metrics || []).join(", "), (d.tasks || []).join(", ")],
    code: [d.language, d.license, d.url?.replace("https://github.com/", "")],
    person: [d.role, d.affiliation],
  }[e.type] || [];
  return by.filter(Boolean).join(" · ");
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------- routing ----------
async function route() {
  const [, view, arg] = location.hash.split("/");
  if (view === "e" && arg) {
    if (["#/journal", "#/deadlines"].includes(state.listHash)) state.listHash = "#/inbox";
    await renderView(state.listHash || "#/inbox");  // keep the list the user came from, refreshed
    return openEntity(decodeURIComponent(arg));
  }
  state.listHash = location.hash || "#/inbox";
  await renderView(state.listHash);
}

async function renderView(hash) {
  const [, view, arg] = hash.split("/");
  state.view = view || "inbox";
  document.querySelector(".layout").classList.toggle("wide", view === "journal" || view === "deadlines");
  if (view === "type") renderList(TYPE_LABEL[arg] || arg, await api(`/entities?type=${arg}`));
  else if (view === "project") {
    const p = await api(`/entities/${arg}`);
    renderList(`Project: ${esc(p.title)}`, await api(`/entities?project=${arg}`), `<a href="#/e/${arg}">open project note</a>`);
  } else if (view === "proposed") renderList("Proposed by agents", await api("/entities?review=proposed"));
  else if (view === "status") renderList(`Status: ${arg}`, await api(`/entities?read_status=${arg}`));
  else if (view === "search") {
    const q = decodeURIComponent(arg || "");
    $("#search").value = q;
    renderList(`Search: “${esc(q)}”`, await api(`/search?q=${encodeURIComponent(q)}`));
  } else if (view === "journal") await renderJournal();
  else if (view === "deadlines") await renderDeadlines();
  else renderList("Inbox", await api("/entities?inbox=true"));
  state.meta = await api("/meta");  // counters change after every edit
  renderSidebar();
}

async function refreshList() { await renderView(state.listHash || "#/inbox"); }
async function refresh() {
  await loadMeta();
  await renderView(state.listHash || "#/inbox");
  if (state.current) openEntity(state.current);
}

// ---------- forms ----------
$("#search-form").onsubmit = (ev) => { ev.preventDefault(); const q = $("#search").value.trim(); if (q) location.hash = `#/search/${encodeURIComponent(q)}`; };
$("#add-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = ev.target.querySelector("button"); btn.disabled = true; btn.textContent = "Adding…";
  try {
    const r = await api("/papers", { method: "POST", body: { ref: $("#add-ref").value, source: $("#add-source").value || null, project: $("#add-project").value || null } });
    toast((r.created ? "Added: " : "Already there: ") + r.entity.title + (r.messages.length ? " — " + r.messages.join("; ") : ""), 5000);
    $("#add-ref").value = ""; $("#add-source").value = "";
    state.current = r.entity.key;
    await refresh();
  } catch (err) { toast("Could not add: " + err.message, 5000); }
  finally { btn.disabled = false; btn.textContent = "Add paper"; }
};
$("#new-form").onsubmit = async (ev) => {
  if (ev.submitter?.value !== "ok") return;
  const data = collectFields($("#new-fields"));
  const e = await api("/entities", { method: "POST", body: { type: $("#new-type").value, title: $("#new-title").value, data } });
  $("#new-title").value = "";
  await refresh(); location.hash = `#/e/${encodeURIComponent(e.key)}`;
};
document.addEventListener("keydown", (ev) => {
  if (ev.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName) && !document.activeElement.isContentEditable) {
    ev.preventDefault(); $("#search").focus();
  }
});
function renderNewFields() {
  const t = $("#new-type").value;
  $("#new-fields").innerHTML = fieldsForm(t, t === "project" ? { status: "planning" } : t === "idea" ? { stage: "raw" } : {});
  $("#new-title").placeholder = { project: "e.g. RAG distractors paper", idea: "one-line idea", venue: "e.g. ACL 2027",
    person: "Full name", dataset: "e.g. MS MARCO", benchmark: "e.g. BEIR", code: "org/repo" }[t] || "";
}
$("#new-type").onchange = renderNewFields;
window.addEventListener("hashchange", route);

loadMeta().then(route).catch((err) => {
  $("#list").innerHTML = `<div class="empty text-body-secondary">Cannot reach the SciLore API (${esc(err.message)}).<br>Run <code>scilore serve --web-dir ./scilore-web</code>.</div>`;
});
