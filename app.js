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

    subscribe(onChange, onHeart) {
      sb.channel("schlaghouse")
        .on("postgres_changes", { event: "*", schema: "public", table: "alerts" }, () => onChange())
        .on("postgres_changes", { event: "*", schema: "public", table: "shopping_items" }, () => onChange())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "hearts" }, (p) => onHeart(p.new))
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
    (h) => { if (h.author_id !== state.user.id) { flyHearts(12); toast(`❤️ de ${h.author_name}`); refresh(); } }
  );
  if (!DEMO && pushSupported() && Notification.permission === "granted") registerPush().catch(console.warn);
  setInterval(renderAlerts, 60_000); // met à jour « il y a X min »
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
      $("#tab-home").hidden = b.dataset.tab !== "home";
      $("#tab-list").hidden = b.dataset.tab !== "list";
      window.scrollTo(0, 0);
    })
  );

  $("#btn-heart").addEventListener("click", sendHeart);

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
    if (document.visibilityState === "visible" && state.user) refresh();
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
