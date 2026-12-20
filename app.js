import { CONFIG } from "./config.js";

// ── Les boutons d'alerte rapide ──────────────────────────────
const ALERT_TYPES = [
  { kind: "papier",     emoji: "🧻", short: "Papier toilette", label: "Plus de papier toilette" },
  { kind: "pain",       emoji: "🥖", short: "Pain",            label: "Besoin de pain" },
  { kind: "eau",        emoji: "💧", short: "Eau",             label: "Besoin d'eau" },
  { kind: "croquettes", emoji: "🐈‍⬛", short: "Repas Granou",    label: "Plus à manger pour Granou" },
  { kind: "litiere",    emoji: "🪣", short: "Litière Granou",  label: "Plus de litière pour Granou" },
  { kind: "autre",      emoji: "✏️", short: "Autre…",          label: null },
];

const DEMO = !CONFIG.SUPABASE_URL || CONFIG.SUPABASE_URL.includes("XXXX");
const $ = (s) => document.querySelector(s);
const state = { user: null, alerts: [], items: [], lastHeart: null };
let store;

// ── Utilitaires ──────────────────────────────────────────────
const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
function ago(iso) {
  const s = (new Date(iso) - Date.now()) / 1000;
  const abs = Math.abs(s);
  if (abs < 60) return "à l'instant";
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of children) n.append(c);
  return n;
}
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}
function myName() { return state.user?.user_metadata?.name || "Quelqu'un"; }
function urlB64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function haptic() { try { navigator.vibrate?.(15); } catch {} }

// ── Stockage : Supabase (partagé) ───────────────────────────
async function supabaseStore() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "schlaghouse-auth" },
  });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async getUser() { return (await sb.auth.getSession()).data.session?.user ?? null; },
    async signIn(email, password) { return ok(await sb.auth.signInWithPassword({ email, password })).user; },
    async signOut() { await sb.auth.signOut(); },
    async setName(name) { return ok(await sb.auth.updateUser({ data: { name } })).user; },

    async listAlerts() { return ok(await sb.from("alerts").select("*").order("created_at")); },
    async addAlert(a) { return ok(await sb.from("alerts").insert(a).select().single()); },
    async removeAlert(id) { ok(await sb.from("alerts").delete().eq("id", id)); },

    async listItems() { return ok(await sb.from("shopping_items").select("*").order("created_at")); },
    async addItem(i) { return ok(await sb.from("shopping_items").insert(i).select().single()); },
    async setDone(id, done) { ok(await sb.from("shopping_items").update({ done }).eq("id", id)); },
    async deleteItem(id) { ok(await sb.from("shopping_items").delete().eq("id", id)); },
    async clearDone() { ok(await sb.from("shopping_items").delete().eq("done", true)); },

    async addHeart(h) { ok(await sb.from("hearts").insert(h)); },
    async lastHeart(uid) {
      return ok(await sb.from("hearts").select("*").neq("author_id", uid)
        .order("created_at", { ascending: false }).limit(1).maybeSingle());
    },

    async addSpin(x) { ok(await sb.from("spins").insert(x)); },
    async listSpins() { return ok(await sb.from("spins").select("*").order("created_at", { ascending: false }).limit(5)); },

    async addCleaning(x) { ok(await sb.from("cleanings").insert(x)); },
    async listCleanings() { return ok(await sb.from("cleanings").select("*").order("created_at", { ascending: false }).limit(5)); },

    async notify(payload) {
      const { error } = await sb.functions.invoke("notify", { body: payload });
      if (error) console.warn("notify:", error);
      return !error;
    },
    async saveSubscription(sub) {
      const j = sub.toJSON();
      ok(await sb.from("push_subscriptions").upsert(
        { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth },
        { onConflict: "endpoint" }
      ));
    },
    async removeSubscription(endpoint) { await sb.from("push_subscriptions").delete().eq("endpoint", endpoint); },

    subscribe(onChange, onHeart, onSpin) {
      sb.channel("schlaghouse")
        .on("postgres_changes", { event: "*", schema: "public", table: "alerts" }, () => onChange())
        .on("postgres_changes", { event: "*", schema: "public", table: "shopping_items" }, () => onChange())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "hearts" }, (p) => onHeart(p.new))
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "spins" }, (p) => onSpin(p.new))
        .on("postgres_changes", { event: "*", schema: "public", table: "cleanings" }, () => loadCleanings())
        .subscribe();
    },
  };
}

// ── Stockage : démo (local, pour essayer l'interface) ────────
function demoStore() {
  const load = (k) => JSON.parse(localStorage.getItem("demo-" + k) || "[]");
  const save = (k, v) => localStorage.setItem("demo-" + k, JSON.stringify(v));
  const id = () => Math.random().toString(36).slice(2);
  const now = () => new Date().toISOString();
  const user = { id: "demo", user_metadata: { name: localStorage.getItem("demo-name") || "" } };
  return {
    async getUser() { return user; },
    async signIn() { return user; },
    async signOut() { localStorage.clear(); location.reload(); },
    async setName(n) { localStorage.setItem("demo-name", n); user.user_metadata.name = n; return user; },
    async listAlerts() { return load("alerts"); },
    async addAlert(a) { const r = { ...a, id: id(), author_id: "demo", created_at: now() }; save("alerts", [...load("alerts"), r]); return r; },
    async removeAlert(i) { save("alerts", load("alerts").filter((a) => a.id !== i)); },
    async listItems() { return load("items"); },
    async addItem(it) { const r = { ...it, id: id(), done: false, author_id: "demo", created_at: now() }; save("items", [...load("items"), r]); return r; },
    async setDone(i, done) { save("items", load("items").map((x) => (x.id === i ? { ...x, done } : x))); },
    async deleteItem(i) { save("items", load("items").filter((x) => x.id !== i)); },
    async clearDone() { save("items", load("items").filter((x) => !x.done)); },
    async addHeart() {},
    async lastHeart() { return null; },
    async addSpin(x) { save("spins", [{ ...x, id: id(), author_id: "demo", created_at: now() }, ...load("spins")].slice(0, 5)); },
    async listSpins() { return load("spins"); },
    async addCleaning(x) { save("cleanings", [{ ...x, id: id(), author_id: "demo", created_at: now() }, ...load("cleanings")].slice(0, 5)); },
    async listCleanings() { return load("cleanings"); },
    async notify(p) { console.log("(démo) notification :", p); return true; },
    async saveSubscription() {},
    async removeSubscription() {},
    subscribe() {},
  };
}

// ── Rendu ────────────────────────────────────────────────────
function renderAlerts() {
  const ul = $("#active-alerts");
  ul.replaceChildren(
    ...state.alerts.map((a) =>
      el("li", { class: "alert" },
        el("span", { class: "emoji" }, a.emoji || "🔔"),
        el("div", { class: "txt" },
          el("div", { class: "title" }, a.label),
          el("div", { class: "meta" }, `${a.author_name || "?"} · ${ago(a.created_at)}`)
        ),
        el("button", { class: "done", onclick: () => resolveAlert(a) }, "✓ Réglé")
      )
    )
  );
  $("#no-alerts").hidden = state.alerts.length > 0;

  const active = new Set(state.alerts.map((a) => a.kind));
  $("#alert-grid").replaceChildren(
    ...ALERT_TYPES.map((t) =>
      el("button", { class: "quick" + (t.kind !== "autre" && active.has(t.kind) ? " on" : ""), onclick: () => onQuick(t) },
        el("span", { class: "e" }, t.emoji),
        el("span", {}, t.short)
      )
    )
  );
  const n = state.alerts.length;
  $("#home-count").hidden = n === 0;
  $("#home-count").textContent = n;
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch {}

  const h = state.lastHeart;
  $("#last-heart").textContent = h ? `Dernier ❤️ de ${h.author_name || "?"} ${ago(h.created_at)}` : "";
}

function renderItems() {
  const sorted = [...state.items].sort((a, b) => a.done - b.done || a.created_at.localeCompare(b.created_at));
  $("#items").replaceChildren(
    ...sorted.map((it) =>
      el("li", { class: "item" + (it.done ? " done" : "") },
        el("button", { class: "check", "aria-label": it.done ? "Décocher" : "Cocher", onclick: () => toggleItem(it) }, it.done ? "✓" : ""),
        el("div", { class: "name", onclick: () => toggleItem(it) }, it.name, el("div", { class: "by" }, it.author_name || "")),
        el("button", { class: "del", "aria-label": "Supprimer", onclick: () => deleteItem(it) }, "×")
      )
    )
  );
  const todo = state.items.filter((i) => !i.done).length;
  $("#no-items").hidden = state.items.length > 0;
  $("#btn-clear-done").hidden = !state.items.some((i) => i.done);
  $("#list-count").hidden = todo === 0;
  $("#list-count").textContent = todo;
}

async function refresh() {
  try {
    const [alerts, items, lastHeart] = await Promise.all([
      store.listAlerts(), store.listItems(), store.lastHeart(state.user.id),
    ]);
    Object.assign(state, { alerts, items, lastHeart });
    renderAlerts();
    renderItems();
  } catch (e) {
    console.error(e);
    toast("Connexion impossible pour le moment");
  }
}

// ── Actions ──────────────────────────────────────────────────
async function onQuick(t) {
  if (t.kind === "autre") {
    $("#other-input").value = "";
    $("#dlg-other").showModal();
    return;
  }
  if (state.alerts.some((a) => a.kind === t.kind)) return toast("Déjà signalé 👍");
  await createAlert(t.kind, t.emoji, t.label);
}

async function createAlert(kind, emoji, label) {
  haptic();
  try {
    const a = await store.addAlert({ kind, emoji, label, author_name: myName() });
    state.alerts.push(a);
    renderAlerts();
    const sent = await store.notify({
      title: `${emoji} ${label}`, body: `Signalé par ${myName()}`, tag: "alert-" + a.id, badge: state.alerts.length,
    });
    toast(sent ? "Alerte envoyée" : "Alerte ajoutée (notification non envoyée)");
  } catch (e) { console.error(e); toast("Oups, l'alerte n'a pas pu être créée"); }
}

async function resolveAlert(a) {
  haptic();
  try {
    await store.removeAlert(a.id);
    state.alerts = state.alerts.filter((x) => x.id !== a.id);
    renderAlerts();
    store.notify({ title: `✅ ${a.label} : c'est réglé`, body: `par ${myName()}`, tag: "alert-" + a.id, badge: state.alerts.length });
  } catch (e) { console.error(e); toast("Impossible de retirer l'alerte"); }
}

async function addItem(name) {
  try {
    const it = await store.addItem({ name, author_name: myName() });
    state.items.push(it);
    renderItems();
  } catch (e) { console.error(e); toast("Impossible d'ajouter l'article"); }
}
async function toggleItem(it) {
  haptic();
  it.done = !it.done;
  renderItems();
  try { await store.setDone(it.id, it.done); } catch (e) { it.done = !it.done; renderItems(); toast("Erreur de synchro"); }
}
async function deleteItem(it) {
  state.items = state.items.filter((x) => x.id !== it.id);
  renderItems();
  try { await store.deleteItem(it.id); } catch { refresh(); }
}

function flyHearts(n = 9) {
  const layer = $("#hearts-layer");
  for (let i = 0; i < n; i++) {
    const h = el("span", { class: "fly" }, ["❤️", "💕", "💗", "💖"][i % 4]);
    h.style.left = 20 + Math.random() * 60 + "%";
    h.style.animationDelay = i * 0.08 + "s";
    h.style.setProperty("--r", (Math.random() * 60 - 30).toFixed(0) + "deg");
    layer.append(h);
    setTimeout(() => h.remove(), 2400);
  }
}
let lastHeartSent = 0;
async function sendHeart() {
  haptic();
  flyHearts();
  if (Date.now() - lastHeartSent < 3000) return; // évite l'avalanche si on tapote
  lastHeartSent = Date.now();
  try {
    await store.addHeart({ author_name: myName() });
    const sent = await store.notify({ title: "❤️", body: `${myName()} pense à toi`, tag: "heart" });
    toast(sent ? "Cœur envoyé ❤️" : "Cœur envoyé (sans notification)");
  } catch (e) { console.error(e); toast("Le cœur n'est pas parti 💔"); }
}


// ── La roue du Granou ────────────────────────────────────────
const SVG_NS = "http://www.w3.org/2000/svg";
const WHEEL_COLORS = ["#E8574A", "#F2A541", "#5B9BD5", "#6BBF8A"];
let wheelRotation = 0;
let spinning = false;

const WHEEL_NAMES = ["Père", "Mère"];
const wheelNames = () => WHEEL_NAMES;
function drawWheel() {
  const names = wheelNames();
  const n = names.length;
  const svg = $("#wheel");
  svg.replaceChildren();
  const pt = (a, r) => [r * Math.sin(a), -r * Math.cos(a)];
  names.forEach((name, i) => {
    const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI;
    const [x0, y0] = pt(a0, 96), [x1, y1] = pt(a1, 96);
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", `M0 0 L${x0} ${y0} A96 96 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1} Z`);
    path.setAttribute("fill", WHEEL_COLORS[i % WHEEL_COLORS.length]);
    path.setAttribute("stroke", "#fff");
    path.setAttribute("stroke-width", "2");
    svg.append(path);
    const mid = (a0 + a1) / 2, deg = (mid * 180) / Math.PI;
    const [tx, ty] = pt(mid, 60);
    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", tx); t.setAttribute("y", ty);
    t.setAttribute("text-anchor", "middle"); t.setAttribute("dominant-baseline", "middle");
    t.setAttribute("transform", `rotate(${deg <= 180 ? deg - 90 : deg - 270} ${tx} ${ty})`);
    t.textContent = name.length > 11 ? name.slice(0, 10) + "…" : name;
    svg.append(t);
  });
}
async function loadSpins() {
  try {
    const spins = await store.listSpins();
    $("#spin-history").replaceChildren(
      ...spins.map((sp) => el("li", {}, "🐾 ", el("b", {}, sp.result), sp.question ? ` · ${sp.question}` : "", ` · ${ago(sp.created_at)}`))
    );
  } catch (e) { console.warn(e); }
}
function openWheel() {
  if (!$("#wheel").childElementCount) drawWheel();
  loadSpins();
}
async function spinWheel() {
  if (spinning) return;
  spinning = true;
  $("#btn-spin").disabled = true;
  const names = wheelNames();
  const n = names.length, slice = 360 / n;
  const idx = crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const target = idx * slice + slice / 2 + (Math.random() - 0.5) * slice * 0.7;
  const current = ((wheelRotation % 360) + 360) % 360;
  const delta = (((360 - target - current) % 360) + 360) % 360;

  const res = $("#wheel-result");
  res.classList.remove("win");
  res.textContent = "Granou donne un coup de patte…";
  const cat = $("#granou");
  cat.classList.remove("swipe"); void cat.getBBox(); cat.classList.add("swipe");
  await new Promise((r) => setTimeout(r, 450)); // la patte touche la roue
  haptic();
  wheelRotation += 360 * 6 + delta;
  $("#wheel").style.transform = `rotate(${wheelRotation}deg)`;
  await new Promise((r) => setTimeout(r, 4700));

  const result = names[idx];
  const q = $("#wheel-question").value.trim();
  res.textContent = `🐾 Granou a choisi : ${result} !`;
  res.classList.add("win");
  haptic();
  spinning = false;
  $("#btn-spin").disabled = false;
  try {
    await store.addSpin({ question: q || null, result, author_name: myName() });
    store.notify({
      title: `🐾 ${q ? q.charAt(0).toUpperCase() + q.slice(1) : "La roue du Granou"}`,
      body: `Granou a choisi : ${result} !`,
      tag: "spin",
    });
    loadSpins();
  } catch (e) { console.error(e); toast("Résultat non partagé"); }
}

// ── Schlagitude ──────────────────────────────────────────────
const SCHLAG_MAX = 15; // jours
const SCHLAG_MOODS = [
  [0, "✨ Étincelante ! On pourrait manger par terre."],
  [3, "🙂 Propre, rien à dire."],
  [5, "🤏 Quelques grains de poussière se baladent."],
  [7, "💩 Ça commence à sentir le caca."],
  [9, "🕸️ Les araignées emménagent."],
  [11, "🤧 Ça commence à piquer le nez."],
  [13, "😾 Granou fait ses valises."],
  [15, "🚨 SCHLAG TOTALE ! Dépoussiérage obligatoire."],
];
let cleanings = [];

function buildGauge() {
  const g = $("#gauge-arc");
  if (g.childElementCount) return;
  const cx = 120, cy = 118, r = 92, seg = SCHLAG_MAX;
  const pt = (deg, rad) => [cx + rad * Math.cos((deg * Math.PI) / 180), cy - rad * Math.sin((deg * Math.PI) / 180)];
  for (let i = 0; i < seg; i++) {
    const a0 = 180 - (i / seg) * 180, a1 = 180 - ((i + 1) / seg) * 180;
    const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r), [x2, y2] = pt(a1, r - 20), [x3, y3] = pt(a0, r - 20);
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", `M${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1} L${x2} ${y2} A${r - 20} ${r - 20} 0 0 0 ${x3} ${y3} Z`);
    const hue = 135 - (i / (seg - 1)) * 115;
    path.setAttribute("fill", `hsl(${hue} 60% ${52 - i * 1.2}%)`);
    path.setAttribute("stroke", "var(--card)");
    path.setAttribute("stroke-width", "1.5");
    g.append(path);
  }
  for (const d of [0, 5, 10, 15]) {
    const [tx, ty] = pt(180 - (d / seg) * 180, r + 11);
    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", tx); t.setAttribute("y", ty + 3); t.setAttribute("text-anchor", "middle");
    t.textContent = d + " j";
    g.append(t);
  }
}

function currentLevel() {
  const last = cleanings[0];
  if (!last) return null;
  const days = Math.max(0, (Date.now() - new Date(last.created_at)) / 86400000);
  return Math.min(1, (last.level_after || 0) + days / SCHLAG_MAX);
}
function renderSchlag() {
  buildGauge();
  const last = cleanings[0];
  const level = currentLevel() ?? 0;
  const days = level * SCHLAG_MAX; // « jours de saleté » équivalents
  $("#needle").style.transform = `translate(120px, 118px) rotate(${-90 + level * 180}deg)`;
  $("#schlag-pct").textContent = Math.round(level * 100) + " %";
  $("#grime").setAttribute("opacity", (level * 0.35).toFixed(2));
  document.querySelectorAll("#house .dirt").forEach((d) => d.classList.toggle("on", !!last && days >= +d.dataset.day));
  const mood = [...SCHLAG_MOODS].reverse().find(([d]) => days >= d);
  $("#schlag-mood").textContent = last ? mood[1] : "Pas encore de ménage enregistré.";
  if (!last) $("#schlag-meta").textContent = "Appuie sur « Tout ! » après votre prochain ménage pour lancer le compteur.";
  else {
    const left = Math.ceil((1 - level) * SCHLAG_MAX);
    const what = last.amount >= 1 ? "grand ménage" : `−${Math.round(last.amount * 100)} %`;
    $("#schlag-meta").textContent =
      `Dernier ménage ${ago(last.created_at)} (${last.author_name || "?"}, ${what}) · ` +
      (level < 1 ? `schlag totale dans ${left} jour${left > 1 ? "s" : ""}` : "c'est le moment !");
  }
  $("#schlag-count").hidden = !(last && level >= 1);
  $("#clean-history").replaceChildren(
    ...cleanings.slice(0, 5).map((c) => el("li", {}, "🧹 ", el("b", {}, c.author_name || "?"),
      ` · ${c.amount >= 1 ? "grand ménage" : "−" + Math.round(c.amount * 100) + " %"}`,
      ` · ${new Date(c.created_at).toLocaleDateString("fr-BE", { weekday: "short", day: "numeric", month: "short" })}`))
  );
}
async function loadCleanings() {
  try { cleanings = await store.listCleanings(); renderSchlag(); } catch (e) { console.warn(e); }
}
async function markCleaned(amount) {
  const before = currentLevel() ?? 1;
  const after = Math.max(0, before - amount);
  const label = amount >= 1 ? "un grand ménage" : `−${Math.round(amount * 100)} %`;
  if (!confirm(`Confirmer ${label} ? Schlagitude : ${Math.round(before * 100)} % → ${Math.round(after * 100)} %`)) return;
  haptic();
  try {
    await store.addCleaning({ author_name: myName(), amount, level_after: after });
    await loadCleanings();
    flyHearts(amount >= 1 ? 9 : 4);
    toast(`Schlagitude : ${Math.round(after * 100)} % ✨`);
    store.notify({
      title: amount >= 1 ? "🧹 Grand ménage !" : "🧹 Petit coup de ménage",
      body: `${myName()} a dépoussiéré (${label}). Schlagitude : ${Math.round(after * 100)} %`,
      tag: "schlag",
    });
  } catch (e) { console.error(e); toast("Impossible d'enregistrer le ménage"); }
}

// ── Notifications push ───────────────────────────────────────
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

function updateNotifUI() {
  const status = $("#notif-status");
  let text, showBanner = false;
  if (DEMO) text = "Notifications indisponibles en mode démo.";
  else if (!pushSupported()) {
    text = isStandalone()
      ? "Ce téléphone ne gère pas les notifications web (iOS 16.4 minimum)."
      : "Pour les notifications : dans Safari, touche Partager → « Sur l'écran d'accueil », puis ouvre l'app depuis son icône.";
  } else if (Notification.permission === "granted") text = "✅ Notifications activées sur cet appareil.";
  else if (Notification.permission === "denied") text = "Notifications refusées. Réactive-les dans Réglages iPhone → Notifications → Schlaghouse.";
  else { text = "Notifications pas encore activées."; showBanner = true; }
  status.textContent = text;
  $("#btn-enable-notif").hidden = DEMO || !pushSupported() || Notification.permission !== "default";
  $("#btn-test-notif").hidden = DEMO || !pushSupported() || Notification.permission !== "granted";
  $("#notif-banner").hidden = !showBanner;
}

async function enablePush() {
  if (!pushSupported()) return updateNotifUI();
  const perm = await Notification.requestPermission();
  if (perm === "granted") {
    try { await registerPush(); toast("Notifications activées 🔔"); }
    catch (e) { console.error(e); toast("Erreur : vérifie la clé VAPID dans config.js"); }
  }
  updateNotifUI();
}
async function registerPush() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlB64ToUint8Array(CONFIG.VAPID_PUBLIC_KEY),
    });
  }
  await store.saveSubscription(sub);
}

// ── Démarrage ────────────────────────────────────────────────
async function showMain() {
  $("#screen-login").hidden = true;
  $("#screen-main").hidden = false;
  $("#demo-banner").hidden = !DEMO;
  if (!state.user.user_metadata?.name) $("#dlg-name").showModal();
  updateNotifUI();
  await refresh();
  store.subscribe(
    () => refresh(),
    (h) => { if (h.author_id !== state.user.id) { flyHearts(12); toast(`❤️ de ${h.author_name}`); refresh(); } },
    (sp) => { if (sp.author_id !== state.user.id) { toast(`🐾 Granou a choisi : ${sp.result}`); if (!$("#tab-wheel").hidden) loadSpins(); } }
  );
  if (!DEMO && pushSupported() && Notification.permission === "granted") registerPush().catch(console.warn);
  loadCleanings();
  setInterval(() => { renderAlerts(); renderSchlag(); }, 60_000); // met à jour « il y a X min »
}

function bindUI() {
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#login-error").hidden = true;
    try {
      state.user = await store.signIn($("#login-email").value.trim(), $("#login-password").value);
      showMain();
    } catch (err) {
      $("#login-error").textContent = "E-mail ou mot de passe incorrect.";
      $("#login-error").hidden = false;
    }
  });

  document.querySelectorAll(".tab-btn").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((x) => x.classList.toggle("active", x === b));
      document.querySelectorAll(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + b.dataset.tab));
      if (b.dataset.tab === "wheel") openWheel();
      if (b.dataset.tab === "schlag") renderSchlag();
      window.scrollTo(0, 0);
    })
  );

  $("#btn-heart").addEventListener("click", sendHeart);
  $("#btn-spin").addEventListener("click", spinWheel);
  document.querySelectorAll(".clean-btn").forEach((b) => b.addEventListener("click", () => markCleaned(+b.dataset.amount)));

  $("#add-item").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("#item-input").value.trim();
    if (!v) return;
    $("#item-input").value = "";
    addItem(v);
  });
  $("#btn-clear-done").addEventListener("click", async () => {
    state.items = state.items.filter((i) => !i.done);
    renderItems();
    try { await store.clearDone(); } catch { refresh(); }
  });

  $("#dlg-other").addEventListener("close", () => {
    const v = $("#other-input").value.trim();
    if ($("#dlg-other").returnValue === "ok" && v) createAlert("autre", "🔔", v);
  });

  $("#dlg-name").addEventListener("cancel", (e) => e.preventDefault());
  $("#name-form").addEventListener("submit", async () => {
    const v = $("#name-input").value.trim();
    if (v) state.user = await store.setName(v);
  });

  $("#btn-settings").addEventListener("click", () => {
    $("#set-name").value = myName() === "Quelqu'un" ? "" : myName();
    updateNotifUI();
    $("#dlg-settings").showModal();
  });
  $("#btn-save-name").addEventListener("click", async () => {
    const v = $("#set-name").value.trim();
    if (!v) return;
    state.user = await store.setName(v);
    toast("Prénom enregistré");
  });
  $("#btn-enable-notif").addEventListener("click", enablePush);
  $("#btn-enable-notif-banner").addEventListener("click", enablePush);
  $("#btn-test-notif").addEventListener("click", async () => {
    const ok = await store.notify({ title: "🔔 Test", body: "Les notifications fonctionnent !", self: true });
    toast(ok ? "Test envoyé, regarde tes notifications" : "Échec : vérifie la fonction « notify » dans Supabase");
  });
  $("#btn-logout").addEventListener("click", async () => {
    try {
      const reg = await navigator.serviceWorker?.ready;
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) { await store.removeSubscription(sub.endpoint); await sub.unsubscribe(); }
    } catch {}
    await store.signOut();
    location.reload();
  });

  // iOS coupe la connexion temps réel en arrière-plan : on resynchronise au retour
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.user) { refresh(); loadCleanings(); }
  });
}

(async function init() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(console.warn);
  bindUI();
  store = DEMO ? demoStore() : await supabaseStore();
  state.user = await store.getUser();
  if (state.user) showMain();
  else $("#screen-login").hidden = false;
})();
