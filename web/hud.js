"use strict";
const $ = (s) => document.querySelector(s);

// ---------- access key (comes in the link/QR code, then remembered on this device) ----------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const params = new URLSearchParams(location.search);
const KEY = params.get("key") || store.get("jarvis-key") || "";
if (params.get("key")) { store.set("jarvis-key", KEY); history.replaceState(null, "", location.pathname); }

// ---------- theme: "mark" (suit red & gold) or "jarvis" (blue hologram) ----------
function applyTheme(name) {
  document.documentElement.dataset.theme = name;
  const btn = document.getElementById("btn-theme");
  if (btn) btn.textContent = name === "mark" ? "THEME: MARK" : "THEME: JARVIS";
  store.set("jarvis-theme", name);
}
applyTheme(store.get("jarvis-theme") || "mark");
document.getElementById("btn-theme").onclick = () =>
  applyTheme(document.documentElement.dataset.theme === "mark" ? "jarvis" : "mark");

// ---------- view: "clean" (just the reactor, the conversation and the command line) or "full" (every panel) ----------
function applyView(name) {
  document.body.classList.toggle("clean", name === "clean");
  const btn = document.getElementById("btn-view");
  if (btn) btn.textContent = name === "clean" ? "VIEW: CLEAN" : "VIEW: FULL";
  store.set("jarvis-view", name);
}
applyView(store.get("jarvis-view") || "clean");
document.getElementById("btn-view").onclick = () =>
  applyView(document.body.classList.contains("clean") ? "full" : "clean");

// ---------- elements ----------
const reactor = $("#reactor"), stateLabel = $("#state-label"), subtitle = $("#subtitle");
const logEl = $("#log"), activityEl = $("#activity"), input = $("#input"), micBtn = $("#btn-mic");
const voiceBtn = $("#tg-voice"), handsBtn = $("#tg-hands");

let ws = null, myId = null, retry = 0, greeted = false;
let state = "idle";
let voiceOn = store.get("jarvis-voice") !== "off";
let handsFree = false;
let spokenText = "";
let activeTab = "comms";
let wakeWords = ["jarvis"];
let userName = "sir";

const LABELS = { idle: "STANDBY", listening: "LISTENING", thinking: "PROCESSING", speaking: "SPEAKING" };
function setState(s) {
  state = s;
  document.body.dataset.state = s;
  stateLabel.textContent = LABELS[s];
  duckSong();
}

// ---------- the activation song (a clap, or a clap + "Wake up, daddy's home") ----------
// The music file on the PC (data/activation-song.mp3) plays in the background, with nothing on screen. It's
// quieter while Jarvis is speaking or listening, so you can hear each other, and stops at the end of the song or
// when you say "stop the music".
let hasActivationSong = false, song = null;

const songPlaying = () => !!song && !song.paused;

function playActivationSong() {
  if (!hasActivationSong || songPlaying()) return;  // already playing: let it carry on
  initAudio();
  song = song || new Audio(`/api/activation-song?key=${encodeURIComponent(KEY)}`);
  song.currentTime = 0;
  duckSong();
  song.play().catch(() => addActivity("Couldn't play the activation song.", true));
}

function stopSong() {
  if (song) song.pause();
}

function duckSong() {
  if (song) song.volume = state === "speaking" || state === "listening" ? 0.12 : 0.45;
}

// ---------- boot sequence (also replayed by "Wake up, daddy's home") ----------
// The first boot of each day is the full cold start, with real readings from the PC.
async function cinematicBoot() {
  store.set("jarvis-boot-day", new Date().toDateString());
  const out = $("#boot-log");
  out.textContent = "";
  $("#boot").classList.remove("done");
  $("#boot").classList.add("long");
  let s = null;
  try { s = await (await fetch(`/api/stats?key=${encodeURIComponent(KEY)}`)).json(); } catch {}
  const pad = (a, b) => `${a} ${".".repeat(Math.max(3, 31 - a.length - b.length))} ${b}`;
  const h = new Date().getHours(), part = h < 12 ? "MORNING" : h < 18 ? "AFTERNOON" : "EVENING";
  const lines = [
    "J.A.R.V.I.S. // COLD START", "",
    pad("POWER CELLS", s ? (s.battery != null ? `${s.battery}%${s.charging ? " CHARGING" : ""}` : "MAINS") : "OK"),
    pad("PROCESSORS", s ? `${Math.round(s.cpu)}% LOAD` : "OK"),
    pad("MEMORY", s ? `${Math.round(s.ram)}% IN USE` : "OK"),
    pad("STORAGE", s ? `${Math.round(s.disk)}% USED` : "OK"),
    pad("NEURAL INTERFACE", "ONLINE"),
    pad("VOICE SYNTHESIS", "ONLINE"),
    pad("HOLO PROJECTOR", "READY"),
    pad("SECURE UPLINK", navigator.onLine ? "ESTABLISHED" : "OFFLINE"),
    pad("AI CORE", s?.spend?.model ? s.spend.model.replace("claude-", "").replace(/-(\d)-(\d)$/, " $1.$2").toUpperCase() : "ONLINE"),
    "", `ALL SYSTEMS ONLINE. GOOD ${part}, SIR.`,
  ];
  sfx.boot();
  lines.forEach((l, i) => setTimeout(() => { out.textContent += l + "\n"; if (l) sfx.tick(); }, 250 + i * 220));
  setTimeout(() => { $("#boot").classList.add("done"); $("#boot").classList.remove("long"); }, 250 + lines.length * 220 + 900);
}

function boot(first = true) {
  if (first && store.get("jarvis-boot-day") !== new Date().toDateString()) { cinematicBoot(); return; }
  const lines = [
    first ? "INITIALIZING J.A.R.V.I.S. ......... OK" : "WAKING J.A.R.V.I.S. ................ OK",
    "NEURAL INTERFACE ................... OK",
    "VOICE SYNTHESIS .................... OK",
    "SYSTEM DIAGNOSTICS ................. OK",
    "SECURE UPLINK ...................... OK",
    "", first ? "ALL SYSTEMS ONLINE" : "WELCOME BACK",
  ];
  const out = $("#boot-log");
  out.textContent = "";
  $("#boot").classList.remove("done");
  lines.forEach((l, i) => setTimeout(() => { out.textContent += l + "\n"; }, 140 + i * 160));
  setTimeout(() => $("#boot").classList.add("done"), 140 + lines.length * 160 + 450);
}
boot();

// ---------- clock ----------
function tickClock() {
  const d = new Date();
  $("#clock").textContent = d.toLocaleTimeString([], { hour12: false });
  $("#date").textContent = d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
tickClock(); setInterval(tickClock, 1000);

// ---------- rendering ----------
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function md(text) {
  const blocks = [];
  let s = esc(text).replace(/```\w*\n?([\s\S]*?)```/g, (_, code) => { blocks.push(code); return `\u0000${blocks.length - 1}\u0000`; });
  s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/^\s*[-*] (.+)$/gm, "&#9656; $1")
    .replace(/^#+ (.+)$/gm, "<b>$1</b>")
    .replace(/\n/g, "<br>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<pre><code>${blocks[i]}</code></pre>`);
}
const plain = (t) => t.replace(/```[\s\S]*?```/g, " [code] ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*_#`>]/g, "").replace(/\s+/g, " ").trim();
const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

function addMsg(kind, text) {
  const who = { user: "YOU", jarvis: "JARVIS", alert: "ALERT" }[kind];
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  el.innerHTML = `<div class="who"><span>${who}</span><time>${now()}</time></div><div>${md(text)}</div>`;
  logEl.appendChild(el);
  while (logEl.children.length > 120) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
}

// "Got it" on a repeating (important) reminder, under its alert in the comms log.
function addAckButton(id) {
  const card = logEl.lastElementChild;
  if (!card) return;
  const row = document.createElement("div");
  row.className = "suggest-actions";
  row.innerHTML = `<button data-accept="1">GOT IT</button>`;
  row.querySelector("button").onclick = (e) => { send({ type: "ack_reminder", id }); e.target.disabled = true; };
  card.appendChild(row);
}

function showSuggestion(id, text, routine) {
  if (document.querySelector(`.msg.suggest[data-id="${id}"]`)) return;  // already shown (reconnect)
  const el = document.createElement("div");
  el.className = "msg suggest";
  el.dataset.id = id;
  if (routine) el.dataset.routine = "1";
  el.innerHTML = `<div class="who"><span>SUGGESTION</span><time>${now()}</time></div><div>${esc(text)}</div>
    <div class="suggest-actions"><button data-accept="1">APPROVE</button><button data-accept="0">DISMISS</button></div>`;
  el.querySelectorAll("button").forEach((b) => (b.onclick = () => {
    send({ type: "suggestion_reply", id, accept: b.dataset.accept === "1" });
    el.querySelectorAll("button").forEach((x) => (x.disabled = true));
  }));
  logEl.appendChild(el);
  logEl.scrollTop = logEl.scrollHeight;
  blip(780, 0.08);
  if (activeTab !== "comms") document.querySelector('.tabs [data-tab="comms"]').classList.add("ping");
}

// Something Jarvis added (calendar event, draft, reminder, note, memory): an UNDO button for 10 minutes.
function showUndo(id, text, seconds) {
  const el = document.createElement("div");
  el.className = "msg suggest undo";
  el.dataset.undo = id;
  el.innerHTML = `<div class="who"><span>DONE</span><time>${now()}</time></div><div>${esc(text)}</div>
    <div class="suggest-actions"><button data-accept="0">UNDO</button></div>`;
  const btn = el.querySelector("button");
  btn.onclick = () => { send({ type: "undo", id }); btn.disabled = true; };
  logEl.appendChild(el);
  logEl.scrollTop = logEl.scrollHeight;
  setTimeout(() => undoDone(id), seconds * 1000);
}
function undoDone(id) {
  const el = document.querySelector(`.msg.undo[data-undo="${id}"]`);
  if (el) el.querySelector(".suggest-actions")?.remove();
}

function addActivity(text, sys = false) {
  const li = document.createElement("li");
  if (sys) li.className = "sys";
  li.innerHTML = `<time>${now()}</time><span>${esc(text)}</span>`;
  activityEl.prepend(li);
  while (activityEl.children.length > 60) activityEl.lastChild.remove();
}

let typeTimer = null;
function showSubtitle(text, dim = false) {
  clearInterval(typeTimer);
  subtitle.classList.toggle("dim", dim);
  let full = plain(text);
  if (full.length > 260) full = full.slice(0, 257) + "...";
  if (dim) { subtitle.textContent = full; return; }
  let i = 0;
  subtitle.textContent = "";
  typeTimer = setInterval(() => {
    i += 2;
    subtitle.textContent = full.slice(0, i);
    if (i >= full.length) clearInterval(typeTimer);
  }, 18);
}

// ---------- audio: Jarvis's voice drives the reactor glow ----------
let actx = null, analyser = null, suitFilter = null, currentSrc = null, level = 0;
let filterOn = store.get("jarvis-filter") !== "off";
const wave = new Uint8Array(256);

function initAudio() {
  if (!actx) {
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = actx.createAnalyser();
      analyser.fftSize = 256;
      analyser.connect(actx.destination);
      suitFilter = buildSuitFilter();
    } catch { return; }
  }
  if (actx.state === "suspended") actx.resume().catch(() => {});
}

// The "suit filter": the polished, slightly synthetic sound of the AI in the films.
// Voice -> clean up lows -> presence & air boost -> compressor -> (dry + metallic shimmer + small room echo)
function buildSuitFilter() {
  const input = actx.createGain();
  const lowCut = Object.assign(actx.createBiquadFilter(), { type: "highpass" });
  lowCut.frequency.value = 140;
  const presence = Object.assign(actx.createBiquadFilter(), { type: "peaking" });
  presence.frequency.value = 3200; presence.Q.value = 0.9; presence.gain.value = 4;
  const air = Object.assign(actx.createBiquadFilter(), { type: "highshelf" });
  air.frequency.value = 8000; air.gain.value = 3;
  const comp = actx.createDynamicsCompressor();
  comp.threshold.value = -22; comp.ratio.value = 3;
  input.connect(lowCut).connect(presence).connect(air).connect(comp);

  const dry = actx.createGain();
  dry.gain.value = 0.9;
  comp.connect(dry).connect(analyser);

  // Shimmer: a very short, slowly wobbling delay (a gentle flanger) gives the metallic, digital edge.
  const delay = actx.createDelay(0.05);
  delay.delayTime.value = 0.006;
  const lfo = actx.createOscillator(), depth = actx.createGain();
  lfo.frequency.value = 0.25; depth.gain.value = 0.0015;
  lfo.connect(depth).connect(delay.delayTime);
  lfo.start();
  const feedback = actx.createGain(), shimmer = actx.createGain();
  feedback.gain.value = 0.25; shimmer.gain.value = 0.22;
  comp.connect(delay);
  delay.connect(feedback).connect(delay);
  delay.connect(shimmer).connect(analyser);

  // Room: a short synthetic echo, like a voice coming from all around the lab.
  const room = actx.createConvolver(), wet = actx.createGain();
  const len = Math.floor(actx.sampleRate * 0.6), ir = actx.createBuffer(2, len, actx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  room.buffer = ir;
  wet.gain.value = 0.16;
  comp.connect(room).connect(wet).connect(analyser);
  return input;
}
document.addEventListener("pointerdown", initAudio);
document.addEventListener("keydown", initAudio);

function stopSrc() {
  if (currentSrc) { const s = currentSrc; currentSrc = null; try { s.stop(); } catch {} }
}

// Interrupting Jarvis (barge-in, tapping the reactor, the mic): stop talking, but remember what he hadn't
// said yet, so "continue" picks up from the sentence he was on.
function stopAudio() {
  if (speaking) resumable = [speaking, ...speechQueue];
  speechQueue = []; speaking = null; replyDone = false;
  stopSrc();
}

// ---------- speech queue: replies arrive sentence by sentence and are played in order ----------
let speechQueue = [], speaking = null, resumable = [], replyDone = false;

function queueSpeech(audio, text) {
  speechQueue.push({ audio, text });
  if (!speaking) playNextSpeech();
}

function playNextSpeech() {
  speaking = speechQueue.shift() || null;
  if (!speaking) {
    if (replyDone) { replyDone = false; afterSpeaking(); }
    return;
  }
  spokenText = speaking.text;
  setState("speaking");
  showSubtitle(speaking.text);
  const item = speaking;
  play(item.audio, () => { if (speaking === item) playNextSpeech(); });
}

async function play(b64, after) {
  initAudio();
  if (!actx) return after && after();
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const buffer = await actx.decodeAudioData(bytes.buffer);
    stopSrc();
    // In hands-free mode keep listening while he talks, so you can cut in with "Jarvis..." or "stop".
    if (!handsFree) stopListening();
    else if (!rec) startListening("hands");
    const src = actx.createBufferSource();
    src.buffer = buffer;
    src.connect(filterOn && suitFilter ? suitFilter : analyser);
    src.onended = () => { if (currentSrc === src) { currentSrc = null; after && after(); } };
    currentSrc = src;
    src.start();
  } catch { after && after(); }
}

function blip(freq = 880, dur = 0.06, vol = 0.04) {
  if (!actx || actx.state !== "running") return;
  const o = actx.createOscillator(), g = actx.createGain();
  o.frequency.value = freq; o.type = "sine";
  g.gain.setValueAtTime(vol, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
  o.connect(g).connect(actx.destination);
  o.start(); o.stop(actx.currentTime + dur);
}

// ---------- the HUD's sound language (synthesised here, nothing recorded) ----------
function tone(freq, dur, { vol = 0.05, type = "sine", at = 0, glide = 0 } = {}) {
  if (!actx || actx.state !== "running") return;
  const t = actx.currentTime + at, o = actx.createOscillator(), g = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(actx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function sweep(from, to, dur, vol = 0.035) {  // a filtered noise "whoosh" for scans
  if (!actx || actx.state !== "running") return;
  const n = actx.createBuffer(1, actx.sampleRate * dur, actx.sampleRate), d = n.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain(), t = actx.currentTime;
  src.buffer = n; f.type = "bandpass"; f.Q.value = 8;
  f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(actx.destination); src.start(t);
}
const sfx = {
  boot() { sweep(200, 4000, 1.1, 0.03); [330, 495, 660, 990].forEach((f, i) => tone(f, 0.18, { at: 0.25 + i * 0.12, vol: 0.04 })); },
  ack() { tone(880, 0.06, { vol: 0.035 }); tone(1320, 0.08, { at: 0.07, vol: 0.035 }); },
  tick() { tone(1500, 0.03, { vol: 0.02, type: "triangle" }); },
  scan() { sweep(600, 3000, 0.9); },
  lock() { tone(700, 0.05, { vol: 0.04, type: "square" }); tone(1400, 0.12, { at: 0.08, vol: 0.04 }); },
  alert(level) {
    if (level === "note") tone(988, 0.25, { vol: 0.035 });
    else if (level === "caution") { tone(660, 0.14, { vol: 0.045 }); tone(880, 0.2, { at: 0.16, vol: 0.045 }); }
    else if (level === "warning") [523, 659, 784].forEach((f, i) => tone(f, 0.16, { at: i * 0.15, vol: 0.05, type: "triangle" }));
    else if (level === "critical") for (let i = 0; i < 3; i++) { tone(880, 0.22, { at: i * 0.5, vol: 0.06, type: "sawtooth", glide: 620 }); }
    else blip(660, 0.08);
  },
};

// System status on the reactor: amber for caution, orange for warning, red for critical. Fades back after a while.
let vitalsTimer = null;
function setVitals(level) {
  document.body.dataset.vitals = level || "nominal";
  clearTimeout(vitalsTimer);
  if (level && level !== "nominal" && level !== "note") vitalsTimer = setTimeout(() => setVitals("nominal"), 10 * 60 * 1000);
}

// Progress readouts: named phases and a percentage for multi-step jobs (sweeps, protocols, indexing)
function showProgress(ev) {
  let box = document.getElementById("progress");
  if (!box || box.dataset.id !== ev.id) {
    box?.remove();
    box = document.createElement("div");
    box.id = "progress";
    box.dataset.id = ev.id;
    document.body.appendChild(box);
  }
  const pct = ev.pct || 0;
  box.dataset.level = ev.level || "nominal";
  box.innerHTML = `<div class="pg-head"><b>${esc(ev.title)}</b><span>${pct}%</span></div><div class="pg-bar"><i style="width:${pct}%"></i></div>
    <ol>${ev.steps.map((s, i) => `<li class="${i < ev.current ? "done" : i === ev.current ? "now" : ""}">${esc(s)}${i === ev.current && ev.detail ? `<em>${esc(ev.detail)}</em>` : ""}</li>`).join("")}</ol>
    ${ev.done && ev.detail ? `<p>${esc(ev.detail)}</p>` : ""}`;
  if (ev.done) { sfx.ack(); setTimeout(() => { if (box.dataset.id === ev.id) box.classList.add("gone"); }, 4000); setTimeout(() => box.dataset.id === ev.id && box.remove(), 4600); }
  else if (ev.current >= 0) sfx.tick();
}

// Mood mode: the blue JARVIS look and dimmer, then back to how it was
let themeBeforeMood = null;
function setMood(on) {
  document.body.classList.toggle("mood", on);
  if (on) { themeBeforeMood = document.documentElement.dataset.theme; applyTheme("jarvis"); }
  else if (themeBeforeMood) { applyTheme(themeBeforeMood); themeBeforeMood = null; }
}

(function animate() {
  let target = 0;
  if (analyser && currentSrc) {
    analyser.getByteTimeDomainData(wave);
    let sum = 0;
    for (const v of wave) { const d = (v - 128) / 128; sum += d * d; }
    target = Math.min(1, Math.sqrt(sum / wave.length) * 4.5);
  }
  level += (target - level) * 0.35;
  reactor.style.setProperty("--level", level.toFixed(3));
  requestAnimationFrame(animate);
})();

reactor.addEventListener("click", () => {
  if (currentSrc) { stopAudio(); afterSpeaking(); }
});

function afterSpeaking() {
  setState("idle");
  if (handsFree) { followUpUntil = Date.now() + 7000; startListening("hands"); }
}

// ---------- connection ----------
function setLink(online) {
  const el = $("#link");
  el.classList.toggle("online", online);
  el.querySelector("b").textContent = online ? "ONLINE" : "OFFLINE";
}

// Each device has its own id, so a phone on plain Wi-Fi only has to be approved on the PC once
function deviceId() {
  let id = store.get("jarvis-device");
  if (!id) { id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join(""); store.set("jarvis-device", id); }
  return id;
}
function deviceLabel() {
  const ua = navigator.userAgent;
  const what = /iPhone/.test(ua) ? "an iPhone" : /iPad/.test(ua) ? "an iPad" : /Android/.test(ua) ? "an Android phone" : /Windows/.test(ua) ? "a Windows PC" : /Mac/.test(ua) ? "a Mac" : "a device";
  return what;
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws?key=${encodeURIComponent(KEY)}&dev=${deviceId()}&label=${encodeURIComponent(deviceLabel())}`);
  ws.onopen = () => { retry = 0; setLink(true); };
  ws.onclose = (e) => {
    setLink(false);
    if (e.code === 4003) { $("#locked").hidden = false; return; }
    addActivity("Uplink lost. Reconnecting...", true);
    setTimeout(connect, Math.min(1000 * 2 ** retry++, 10000));
  };
  ws.onmessage = (e) => handle(JSON.parse(e.data));
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(obj)); return true; }
  addActivity("Not connected. Is Jarvis running on the PC?", true);
  return false;
}

// spoken = it came from the mic. A spoken "Wake up, daddy's home" also needs a clap (see clap to wake).
function submit(text, spoken = false) {
  text = text.trim();
  if (!text) return;
  if (confirmId && yesNo(text) !== null) {  // the answer to an approval pop-up, spoken or typed
    input.value = ""; cancelCapture(); stopListening(); setState("idle");
    answerConfirm(yesNo(text));
    return;
  }
  if (songPlaying() && ["stop the music", "stop music", "music off", "turn off the music", "stop the song",
                             "turn the music off"].includes(bareWords(text))) {
    stopSong(); input.value = ""; cancelCapture(); setState("idle");
    return;
  }
  // "Continue" after interrupting him: finish what he was saying, right here (no need to ask the PC again).
  if (resumable.length && ["continue", "go on", "carry on", "keep going", "continue please"].includes(bareWords(text))) {
    input.value = "";
    cancelCapture();
    speechQueue = resumable; resumable = []; replyDone = true;
    playNextSpeech();
    return;
  }
  cancelCapture();
  cancelClapWait();
  initAudio();
  if (spoken && clapToWake && isActivation(text)) {
    input.value = "";
    if (Date.now() - lastClap < CLAP_WINDOW_MS) { lastClap = 0; submit(text); return; }  // clapped first
    stopListening();
    waitForClap(text);
    return;
  }
  if (send({ type: "message", text })) {
    blip(1200, 0.05);
    stopListening();
    followUpUntil = 0;
    input.value = "";
    setState("thinking");
    showSubtitle(isActivation(text) ? "Waking up..." : "Thinking...", true);
  }
}

// ---------- clap to wake ----------
// A spoken "Wake up, daddy's home" only counts with a clap, in either order, within a few seconds of each
// other. Whenever Jarvis is listening (or waiting for that clap), a clap detector runs alongside and
// remembers the last clap. It all happens quietly: no prompts on screen.
// A clap is (1) instant: quiet to loud within one ~20 ms frame, (2) a crack: lots of high-pitched energy,
// where voices are mostly low, and (3) short: gone within ~120 ms. Speech can pass one test, rarely all three.
const CLAP_WINDOW_MS = 5000;
let clapToWake = true, clapWait = null, clapEar = null, lastClap = 0;

function heardClap() {
  lastClap = Date.now();
  if (!clapWait && typeof Holo !== "undefined" && Holo.onClap()) return;  // a hologram is open: the clap expands it
  if (!clapWait) {
    playActivationSong();  // a clap on its own starts the music; "Wake up, daddy's home" within 5 s powers him up too
    return;
  }
  const text = clapWait.text;
  cancelClapWait();
  lastClap = 0;
  submit(text);
}

function waitForClap(text) {
  setState("listening");
  clapWait = { text, timer: setTimeout(() => {
    cancelClapWait();
    setState("idle");
    if (handsFree) startListening("hands");
  }, CLAP_WINDOW_MS) };
  syncClapEar();
}

function cancelClapWait() {
  if (!clapWait) return;
  clearTimeout(clapWait.timer);
  clapWait = null;
  syncClapEar();
}

// Keep the clap detector running exactly while it's needed.
function syncClapEar() {
  const needed = canRecord && ((clapToWake && activation.length && (handsFree || rec || clapWait))
    || (typeof Holo !== "undefined" && Holo.wantsClaps()));  // holograms: a clap expands them
  if (needed && !clapEar) startClapEar();
  else if (!needed && clapEar) { clapEar.stop(); clapEar = null; }
}

function startClapEar() {
  const ear = clapEar = { stopped: false, stop() { this.stopped = true; this.release?.(); } };
  // Raw sound (no noise suppression), which would otherwise soften the clap.
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    .then((stream) => {
      if (ear.stopped) return stream.getTracks().forEach((t) => t.stop());
      const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(1024, 1, 1);
      ear.release = () => { node.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); };
      let floor = 0.01, prev = 0, prev2 = 0, peak = 0, peakAt = 0, frame = 0;
      node.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0);
        let sum = 0, dsum = 0;
        for (let i = 0; i < x.length; i++) { sum += x[i] * x[i]; if (i) dsum += (x[i] - x[i - 1]) ** 2; }
        const rms = Math.sqrt(sum / x.length), frameMs = x.length / ctx.sampleRate * 1000;
        // How "crackly" the sound is: sample-to-sample change vs. loudness (high pitch changes fast).
        const crack = Math.sqrt(dsum / x.length) / (rms || 1);
        frame++;
        if (peak) {
          if (rms > peak) { peak = rms; return; }
          if (rms < peak * 0.25) { peak = 0; heardClap(); }      // died away fast: a clap
          if ((frame - peakAt) * frameMs > 120) peak = 0;         // still loud: a voice or music, not a clap
        } else if (frame > 3 && rms > Math.max(0.04, floor * 8) && Math.min(prev, prev2) < rms / 4 && crack > 0.25) {
          peak = rms; peakAt = frame;  // (the frame before may hold the clap's first few ms, so check two back)
        } else {
          floor = floor * 0.95 + rms * 0.05;
        }
        prev2 = prev; prev = rms;
      };
      src.connect(node);
      node.connect(ctx.destination);
    })
    .catch(() => { if (clapEar === ear) clapEar = null; });
}

// Whether this screen should speak a reply: the one that asked, or (for standing orders, which nobody asked out
// loud) the PC's screen rather than the phone.
const PC_ORIGINS = new Set(["standing", "tour", "browser"]);  // nobody spoke these out loud: the PC answers
const forMe = (origin) => origin === myId || (PC_ORIGINS.has(origin) && matchMedia("(pointer: fine)").matches);

function handle(ev) {
  switch (ev.type) {
    case "hello":
      myId = ev.id; wakeWords = ev.wake_words || wakeWords; userName = ev.user || userName;
      activation = (ev.activation || []).map(bareWords);
      hasActivationSong = !!ev.activation_song;
      clapToWake = ev.clap_to_wake !== false;
      if (ev.local_voice) useLocalEars();
      document.body.classList.toggle("demo", !!ev.demo);
      if (typeof Holo !== "undefined") Holo.handle({ type: "holo", action: "presence", on: !!ev.presence });
      if (ev.hotkey && canListen) micBtn.title = `Push to talk (or press ${ev.hotkey.toUpperCase()} in any app)`;
      addActivity("Secure uplink established.", true);
      break;
    case "greeting":  // weather + agenda greeting from Jarvis (spoken only when he first starts up)
      if (greeted) break;  // reconnects after a network blip don't greet again
      greeted = true;
      addMsg("jarvis", ev.text); showSubtitle(ev.text);
      if (ev.audio && voiceOn) { spokenText = ev.text; setState("speaking"); play(ev.audio, afterSpeaking); }
      break;
    case "user":
      addMsg("user", ev.text);
      if (ev.origin !== myId) { setState("thinking"); showSubtitle("Thinking...", true); }
      break;
    case "state":
      setState(ev.state);
      if (ev.audio && voiceOn && forMe(ev.origin)) { spokenText = "thinking"; play(ev.audio); }
      break;
    case "status":
      addActivity(ev.text);
      showSubtitle("▸ " + ev.text, true);
      break;
    case "speech":  // one sentence of a reply that's still being written: speak it straight away
      if (voiceOn && forMe(ev.origin)) {
        if (!speaking && !speechQueue.length) resumable = [];  // a new answer replaces the old "continue"
        queueSpeech(ev.audio, ev.text);
      }
      break;
    case "reply":
    case "announce": {
      const alert = ev.type === "announce";
      addMsg(alert ? "alert" : "jarvis", ev.text);
      if (!alert && ev.cost) {  // what this reply cost, and how much came from the (cheaper) cache
        const c = document.createElement("div");
        c.className = "msg-cost";
        c.textContent = ev.cost;
        c.title = "What this reply cost. 'Cached' is the share that came from Claude's prompt cache, at a tenth of the price.";
        logEl.lastElementChild?.appendChild(c);
      }
      if (alert) logEl.lastElementChild?.classList.add(`lvl-${ev.level || "caution"}`);
      if (ev.ack) addAckButton(ev.ack);
      if (!ev.streamed) showSubtitle(ev.text);
      if (alert) {
        sfx.alert(ev.level || "caution");
        if (ev.level === "critical") { document.body.classList.add("red-alert"); setTimeout(() => document.body.classList.remove("red-alert"), 6000); }
        if (ev.level && ev.level !== "note") setVitals(ev.level);
      } else blip(990, 0.08);
      const mine = alert || forMe(ev.origin);
      if (activeTab !== "comms") document.querySelector('.tabs [data-tab="comms"]').classList.add("ping");
      if (voiceOn && mine && ev.audio) { replyDone = true; queueSpeech(ev.audio, ev.text); }
      else if (ev.streamed && mine && (speaking || speechQueue.length)) replyDone = true;  // afterSpeaking once the last sentence ends
      else if (!currentSrc) afterSpeaking();
      break;
    }
    case "privacy":  // presence: someone else sat down while you're away, so the private panels are hidden
      document.body.classList.toggle("private-hide", !!ev.hide);
      if (ev.hide) addActivity("Someone else is at the desk: private panels hidden until you're back.", true);
      break;
    case "demo":  // guest / demo mode: clear the conversation off the screen, hide the private panels
      document.body.classList.toggle("demo", !!ev.on);
      if (ev.on) logEl.replaceChildren();
      break;
    case "local_voice":  // "all local voice on/off": listen with Whisper on the PC instead of the browser's service
      if (ev.on) useLocalEars();
      // (local voice off: listening stays on the PC, the default, since it works offline too)
      break;
    case "latency": {  // how long from the request to Jarvis's first word
      if (ev.origin !== myId) break;
      const el = document.getElementById("latency");
      if (el) { el.textContent = `${(ev.ms / 1000).toFixed(1)} s`; el.title = `Time from your request to Jarvis's first word: ${(ev.ms / 1000).toFixed(2)} s`; }
      break;
    }
    case "pairing":  // a new device on plain Wi-Fi, waiting for approval on the PC
      addActivity(ev.text, true);
      showSubtitle(ev.text, true);
      break;
    case "network":  // the PC changed network: the phone needs a new QR code
      if (!$("#phone").hidden) showPhone(ev, true);
      else if (ev.online) phoneBtn.classList.add("ping");
      addActivity(ev.online ? `Network changed to ${ev.network}. New phone code ready.` : "Network lost.", true);
      break;
    case "suggestion":  // a proactive suggestion: Approve sets the reminder it offers
      showSuggestion(ev.id, ev.text, ev.routine);
      break;
    case "suggestion_done": {
      const card = document.querySelector(`.msg.suggest[data-id="${ev.id}"]`);
      if (card) {
        card.querySelector(".suggest-actions").textContent = { approved: card.dataset.routine ? "✓ Routine saved" : "✓ Reminder set", dismissed: "Dismissed", expired: "Expired" }[ev.status] || ev.status;
        card.classList.add("answered");
      }
      break;
    }
    case "activate":  // "Wake up, daddy's home"
      boot(false);
      // On the screen you said it to (or the PC's, if it came from Telegram), not on every device at once.
      if (ev.origin === myId || (ev.origin === "telegram" && !document.hidden)) playActivationSong();
      blip(440, 0.12); setTimeout(() => blip(660, 0.12), 140); setTimeout(() => blip(990, 0.18), 280);
      break;
    case "listen":  // global hotkey pressed: same as tapping the mic
      micBtn.onclick();
      break;
    case "confirm":
      showConfirm(ev.id, ev.question);
      // Asked out loud, then listening for "yes" or "no" (the buttons still work)
      if (ev.audio && voiceOn) { spokenText = "awaiting your authorization " + ev.question; setTimeout(() => play(ev.audio, listenForAnswer), 500); }
      else listenForAnswer();
      break;
    case "confirm_done":
      if (confirmId === ev.id) hideConfirm();
      break;
    case "progress":  // a multi-step job's readout (sweep, protocol, indexing)
      showProgress(ev);
      break;
    case "vitals":  // status report: tints the reactor
      setVitals(ev.level);
      break;
    case "mood":
      setMood(!!ev.on);
      break;
    case "meeting":  // "start meeting" / "end meeting"
      setMeeting(!!ev.on);
      break;
    case "power":  // "low power mode on/off"
      setLowPower(!!ev.low);
      break;
    case "listening":  // "pause listening" / "resume listening"
      setHandsFree(!ev.paused);
      addActivity(ev.paused ? "Listening paused." : "Listening resumed.", true);
      break;
    case "undo_offer":
      showUndo(ev.id, ev.text, ev.seconds || 600);
      break;
    case "undo_done":
      undoDone(ev.id);
      break;
    case "nowplaying":  // what's playing on the PC, in any app (jarvis/media.py)
      showNowPlaying(ev);
      break;
    case "holo":  // open, change or close a hologram (see holo.js)
      if (typeof Holo !== "undefined") Holo.handle(ev);
      break;
  }
  if (typeof Bot !== "undefined") Bot.react(ev);  // the workshop bot in the corner (bot.js)
}

// ---------- now playing: a small strip in the top bar for whatever's playing on the PC ----------
const npEl = document.getElementById("np");
function showNowPlaying(ev) {
  if (!npEl) return;
  const on = !!ev.title && ev.status !== "none" && ev.status !== "stopped";
  npEl.hidden = !on;
  document.body.dataset.music = on && ev.status === "playing" ? "playing" : "";
  if (!on) return;
  npEl.querySelector("b").textContent = ev.title;
  npEl.querySelector("small").textContent = [ev.artist, ev.app].filter(Boolean).join(" · ");
  npEl.classList.toggle("playing", ev.status === "playing");
  npEl.querySelector(".np-pp").innerHTML = ev.status === "playing" ? "&#10074;&#10074;" : "&#9654;";
}
npEl?.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-a]");
  if (b) { send({ type: "media", action: b.dataset.a }); blip(880, 0.04); }
});

// ---------- permission pop-up ----------
// Answering an approval by voice: "yes" / "go ahead" or "no" / "cancel". Short answers only, and never
// something with both in it ("yes or no" is Jarvis's own question coming back through the mic).
function yesNo(text) {
  const t = text.toLowerCase().replace(wakeRe(), " ").replace(/['’]/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.split(" ").length > 6 || (/\byes\b/.test(t) && /\bno\b/.test(t))) return null;
  if (/^(yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|go for it|allow|authori[sz]e|approve|approved|confirm|confirmed|affirmative|please do)\b/.test(t)) return true;
  if (/^(no|nope|nah|dont|do not|deny|denied|cancel|stop|negative|decline|never mind|nevermind)\b/.test(t)) return false;
  return null;
}
function listenForAnswer() {
  if (!confirmId || !canListen || rec) return;  // hands-free is already listening: it hears the answer
  startListening("ptt");
}

let confirmId = null;
function showConfirm(id, question) {
  confirmId = id;
  $("#confirm-q").textContent = question;
  $("#confirm").hidden = false;
  blip(520, 0.15, 0.06); setTimeout(() => blip(520, 0.15, 0.06), 220);
}
function hideConfirm() { confirmId = null; $("#confirm").hidden = true; }
function answerConfirm(answer) {
  if (confirmId) send({ type: "confirm_reply", id: confirmId, answer });
  addActivity(answer ? "Action authorized." : "Action denied.", true);
  hideConfirm();
}
$("#allow").onclick = () => answerConfirm(true);
$("#deny").onclick = () => answerConfirm(false);

// ---------- speech recognition ----------
// Two engines: the browser's own (Edge and Chrome send your voice to an online service), or Jarvis's
// (the browser records you and Whisper transcribes it on the PC). If the browser's fails, we switch for good.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const canRecord = !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
// Jarvis's own listening (Moonshine or Whisper on the PC, with Smart Turn) is the default: it works offline, nothing
// goes to an online speech service, and it doesn't break on PCs where Edge's service is blocked. The browser's own
// recognition is the backup: used if this page can't record (no HTTPS), or if the PC's recognition keeps failing.
let engine = canRecord ? "local" : SR ? "browser" : "local";
let localFailures = 0;
const canListen = window.isSecureContext && (!!SR || canRecord);
let rec = null, followUpUntil = 0;

let speechReady = false;
// The all-local voice: listen with Whisper on the PC (nothing goes to an online speech service)
function useLocalEars() {
  if (engine === "local" || !canRecord) return;
  engine = "local"; store.set("jarvis-stt", "local");  // used from the next time listening starts
  warmLocalSpeech();
}
function warmLocalSpeech() {
  addActivity("Loading Jarvis's speech recognition (the first time downloads about 75 MB)...", true);
  fetch(`/api/transcribe?key=${encodeURIComponent(KEY)}`, { method: "POST" })
    .then((r) => {
      speechReady = r.ok;
      addActivity(r.ok ? "Speech recognition ready." : "Speech recognition failed to load. Check the internet connection and restart Jarvis.", true);
    })
    .catch(() => {});
}
if (canListen && engine === "local") warmLocalSpeech();

// Jarvis's own speech recognition. It records only while you're talking (plus a moment before, so the
// first word isn't clipped) and sends each phrase to the PC. To the rest of the code it looks just like
// the browser's SpeechRecognition: start(), abort(), onresult, onerror, onend.
const PRE_ROLL_MS = 400, PHRASE_END_MS = 950, MAX_PHRASE_MS = 25000;
// Smart Turn (jarvis/smart_turn.py): after a short pause, ask the PC whether you sounded finished. If so the phrase
// goes straight away; if you were mid-thought ("remind me to, um...") it waits longer for you to carry on.
const TURN_ASK_MS = 400, TURN_WAIT_MS = 2200;
let turnAvailable = true;  // until the PC says the model isn't there

function to16k(input, rate) {
  const ratio = rate / 16000, out = new Int16Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(input.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += input[j];
    out[i] = Math.max(-1, Math.min(1, s / Math.max(1, b - a))) * 32767;
  }
  return out;
}

class LocalRecognition {
  start() {
    this.live = true; this.pending = 0; this.queue = Promise.resolve();
    this.preroll = []; this.phrase = null; this.levels = []; this.lastEmit = 0;
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then((stream) => {
        this.stream = stream;
        if (!this.live) return this.release();
        this.ctx = new AudioContext();
        this.ctx.resume();
        this.src = this.ctx.createMediaStreamSource(stream);
        this.node = this.ctx.createScriptProcessor(2048, 1, 1);
        this.node.onaudioprocess = (e) => this.process(e.inputBuffer.getChannelData(0));
        this.src.connect(this.node);
        this.node.connect(this.ctx.destination);  // outputs silence; needed for it to run
        this.onaudiostart?.();
      })
      .catch((err) => {
        this.onerror?.({ error: /NotAllowed|Security/.test(err.name) ? "not-allowed" : "audio-capture" });
        this.abort();
      });
  }
  process(input) {
    if (!this.live) return;
    const now = performance.now(), chunkMs = input.length / this.ctx.sampleRate * 1000;
    let sum = 0;
    for (const v of input) sum += v * v;
    const rms = Math.sqrt(sum / input.length);
    // The room's background level is the quietest moment of the last 3 seconds (there are always little gaps
    // between words), so a fan or a noisy room doesn't count as you talking forever.
    this.levels.push(rms);
    if (this.levels.length * chunkMs > 3000) this.levels.shift();
    this.floor = Math.min(...this.levels);
    const loud = rms > Math.max(0.012, this.floor * 2.5 + 0.004);
    const chunk = to16k(input, this.ctx.sampleRate);
    if (!this.phrase) {
      this.preroll.push(chunk);
      if (this.preroll.length * chunkMs > PRE_ROLL_MS) this.preroll.shift();
      if (loud) { this.phrase = this.preroll; this.preroll = []; this.started = this.lastLoud = now; }
    } else {
      this.phrase.push(chunk);
      if (loud) this.lastLoud = now;
      const quiet = now - this.lastLoud;
      if (turnAvailable && quiet > TURN_ASK_MS && this.turnFor !== this.lastLoud) this.askTurn(this.lastLoud);
      const verdict = this.turn && this.turn.for === this.lastLoud ? this.turn : null;
      const limit = !turnAvailable || !verdict ? PHRASE_END_MS : verdict.complete ? TURN_ASK_MS : TURN_WAIT_MS;
      if (quiet > limit || now - this.started > MAX_PHRASE_MS) this.finishPhrase();
    }
    // While you're talking or a phrase is being transcribed, keep the command open (like the browser's
    // interim results) and say what's happening.
    if ((this.phrase || this.pending) && now - this.lastEmit > 250) {
      this.lastEmit = now;
      this.emit(this.phrase ? "(hearing you…)"
        : speechReady ? "(transcribing…)" : "(speech recognition still loading - first time only…)", false);
    }
  }
  askTurn(at) {
    this.turnFor = at;
    const parts = this.phrase, pcm = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((o, p) => (pcm.set(p, o), o + p.length), 0);
    const tail = pcm.subarray(Math.max(0, pcm.length - 8 * 16000));  // the model only looks at the last 8 s
    fetch(`/api/turn?key=${encodeURIComponent(KEY)}`, { method: "POST", body: tail.slice().buffer })
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((r) => {
        if (!r.available) { if (r.usable === false) turnAvailable = false; return; }  // off or no model: fixed pause
        this.turn = { for: at, complete: r.complete };
      })
      .catch(() => {});
  }
  finishPhrase() {
    this.turn = null; this.turnFor = null;
    const parts = this.phrase, pcm = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => (pcm.set(p, at), at + p.length), 0);
    this.phrase = null;
    this.pending++;
    const result = fetch(`/api/transcribe?key=${encodeURIComponent(KEY)}`, { method: "POST", body: pcm.buffer })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`error ${r.status}`))))
      .then((r) => { speechReady = true; return r; })
      .then((r) => { localFailures = 0; return r; })
      .catch((e) => {
        addActivity(`Couldn't transcribe that (${e.message}). Is Jarvis still running?`, true);
        // twice in a row: fall back to the browser's online recognition for the rest of this session
        if (++localFailures >= 2 && SR && engine === "local") {
          engine = "browser";
          addActivity("Switched to the browser's speech recognition for now.", true);
        }
        return { text: "" };
      });
    // Deliver phrases in the order you said them, even if a short one finishes transcribing first.
    this.queue = this.queue.then(() => result).then(({ text }) => {
      this.pending--;
      if (this.live && text) this.emit(text + " ", true);
    });
  }
  emit(transcript, isFinal) {
    const alt = [{ transcript }];
    alt.isFinal = isFinal;
    this.onresult?.({ resultIndex: 0, results: [alt] });
  }
  release() {
    this.node?.disconnect(); this.src?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
  }
  abort() {
    if (!this.live) return;
    this.live = false;
    this.release();
    this.onend?.();
  }
}

if (!canListen) {
  micBtn.classList.add("off");
  micBtn.title = "Voice input needs Chrome or Edge on the PC. On a phone, use your keyboard's microphone.";
  handsBtn.hidden = true;
  input.placeholder = /Mobi|Android|iPhone/i.test(navigator.userAgent)
    ? "Type, or tap your keyboard's mic to talk..."
    : "Type a command...";
}

const wakeRe = () => new RegExp(`\\b(?:hey |ok |okay )?(${wakeWords.join("|")})\\b[\\s,.!?]*`, "i");

// "Wake up, daddy's home" and the other power-up phrases (sent by the PC). Compared without punctuation or
// the wake word, the same way the PC does (briefing.is_activation), so they work without saying "Jarvis" first.
let activation = [];
function bareWords(text) {
  const words = text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean);
  const skip = new Set([...wakeWords, "hey", "ok", "okay"]);
  while (words.length && skip.has(words[0])) words.shift();
  while (words.length && skip.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}
const isActivation = (text) => activation.includes(bareWords(text));

function startListening(mode) {
  if (!canListen) return;
  stopListening();
  const r = engine === "local" ? new LocalRecognition() : new SR();
  let switchEngine = false;
  // Start the "waiting for your first words" clock once the mic is actually on (not while Edge asks for permission).
  r.onaudiostart = () => { if (capture && !capture.text) armCapture(FIRST_WORDS_MS); };
  r.lang = navigator.language || "en-GB";
  r.interimResults = true;
  r.continuous = true;  // keep going through pauses; we decide when you've finished (see capture below)
  r.mode = mode;
  r.onresult = (e) => {
    let final = "", interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      e.results[i].isFinal ? (final += t) : (interim += t);
    }
    mode === "ptt" ? onPushToTalk(final, interim) : onHandsFree(final, interim);
  };
  r.onerror = (e) => {
    if (engine === "browser" && canRecord && (e.error === "network" || e.error === "service-not-allowed")) {
      // The browser's online speech service isn't available on this PC (or, in Opera, doesn't exist): use Jarvis's own.
      switchEngine = true;
      engine = "local"; store.set("jarvis-stt", "local");
      addActivity("Browser speech service unavailable. Switched to Jarvis's own speech recognition.", true);
      warmLocalSpeech();
    } else if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture") {
      handsFree = false; updateToggles();
      const msg = e.error === "audio-capture"
        ? "No microphone found. Plug one in, or check Windows Settings → System → Sound → Input."
        : "Microphone blocked. Click ⋯ (top right) → Site permissions, set Microphone to Allow, and reload. Running fix-mic.bat in the Jarvis folder checks everything.";
      addActivity(msg, true);
      showSubtitle(msg, true);
    }
  };
  r.onend = () => {
    if (rec !== r) return;  // replaced or stopped on purpose
    rec = null;
    micBtn.classList.remove("active");
    syncClapEar();
    if (switchEngine) { startListening(mode); return; }  // carry on with the same command on the new engine
    if (capture) {
      // The browser stopped listening while you were mid-command.
      if (mode === "ptt") sendCapture();
      else { startListening("hands"); return; }  // hands-free: pick straight back up and keep collecting
    }
    if (state === "listening") setState("idle");
    const resume = () => handsFree && !rec && (state === "idle" || state === "speaking");
    if (resume()) setTimeout(() => { if (resume()) startListening("hands"); }, 300);
  };
  rec = r;
  try { r.start(); } catch { rec = null; return; }
  syncClapEar();
  if (mode === "ptt") { micBtn.classList.add("active"); if (!capture) startCapture(""); }
}

// ---------- collecting a spoken command ----------
// Browsers split speech into chunks at every little pause. Instead of sending the first chunk,
// we keep adding chunks and only send once you've been quiet for SILENCE_MS.
// How long you can pause before the command is sent. Short when what you said sounds finished, long when it
// ends mid-thought ("remind me to call mum and...", "open the..."), so you aren't cut off.
const SILENCE_MS = 1000, SILENCE_MID_MS = 2200;
const UNFINISHED = /\b(and|or|but|to|the|a|an|of|for|with|my|your|in|on|at|about|from|is|are|that|this|then|so|um+|uh+|like|please|jarvis)$/i;
// Jarvis's own engine already waited for a pause (PHRASE_END_MS) and then for Whisper, so a short wait is enough.
const silenceMs = () => {
  const said = ((capture?.text || "") + " " + (capture?.interim || "")).trim().replace(/[\s,.!?]+$/, "");
  const unfinished = UNFINISHED.test(said) || /,$/.test((capture?.text || "").trim());
  if (engine === "local") return unfinished ? 1200 : 450;
  return unfinished ? SILENCE_MID_MS : SILENCE_MS;
};
const FIRST_WORDS_MS = 7000;  // after "Jarvis" alone (or tapping the mic), how long to wait for you to start
let capture = null;           // { text, timer } while a command is being collected

function startCapture(initial, prompt = "Listening...") {
  capture = { text: initial.trim(), timer: null };
  setState("listening");
  armCapture(capture.text ? silenceMs() : FIRST_WORDS_MS);
  showCapture("", prompt);
}
function armCapture(ms) {
  clearTimeout(capture.timer);
  capture.timer = setTimeout(sendCapture, ms);
}
function feedCapture(final, interim) {
  if (final) capture.text = (capture.text + " " + final).trim();
  capture.interim = interim || "";
  showCapture(interim);
  armCapture(capture.text || interim ? silenceMs() : FIRST_WORDS_MS);
}
function showCapture(interim, prompt = "Listening...") {
  const live = (capture.text + " " + (interim || "")).trim();
  input.value = live;
  showSubtitle(live || prompt, true);
}
function sendCapture() {
  if (!capture) return;
  clearTimeout(capture.timer);
  const text = capture.text.replace(/^[\s,.!?]+|[\s,.!?]+$/g, "");
  capture = null;
  if (text) submit(text, true);
  else {
    if (rec && rec.mode === "ptt") stopListening();
    if (state === "listening") setState("idle");
  }
}
function cancelCapture() {
  if (capture) { clearTimeout(capture.timer); capture = null; }
}

function stopListening() {
  if (!rec) return;
  const r = rec; rec = null;
  micBtn.classList.remove("active");
  try { r.abort(); } catch {}
  syncClapEar();
}

function onPushToTalk(final, interim) {
  if (!capture) startCapture("");
  feedCapture(final, interim);
}

const STOP_RE = /^\s*(?:ok(?:ay)? )?(stop|wait|hold on|quiet|enough|cancel|shut up|be quiet)\b/i;
const words = (t) => t.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);

// The mic also hears Jarvis through the speakers. Treat a phrase as his own echo if it's mostly words he's saying.
function isEcho(text) {
  if (!currentSrc || !spokenText) return false;
  const heard = words(text);
  if (!heard.length) return true;
  const said = new Set(words(spokenText));
  return heard.filter((w) => said.has(w)).length / heard.length >= 0.7;
}

function onHandsFree(final, interim) {
  const text = final || interim;
  if (confirmId && final && !isEcho(final) && yesNo(final) !== null) {  // answering an approval, no wake word needed
    stopAudio(); cancelCapture(); setState("idle");
    answerConfirm(yesNo(final));
    return;
  }
  // Meeting mode: everything heard goes into the minutes, except "Jarvis, ..." commands and his own voice
  if (meetingOn && final && !capture && !wakeRe().test(final) && !isEcho(final)) {
    send({ type: "meeting_text", text: final.trim() });
    showSubtitle(final.trim(), true);
    return;
  }
  if (currentSrc) {
    // Jarvis is talking: only "Jarvis..." or "stop" interrupts him.
    if (isEcho(text) || !(wakeRe().test(text) || STOP_RE.test(text))) return;
    stopAudio();
    setState("listening");
    addActivity("Interrupted.", true);
    if (!final) { showSubtitle(text, true); return; }
  }
  if (final && !capture && isActivation(final)) { submit(final, true); return; }
  if (capture) {
    // Mid-command: everything you say counts until you pause.
    feedCapture(final.replace(wakeRe(), " "), interim);
    return;
  }
  if (final && STOP_RE.test(final) && !wakeRe().test(final)) {
    followUpUntil = 0;
    setState("idle");
    return;
  }
  const awaiting = Date.now() < followUpUntil;
  if (!final) {
    if (wakeRe().test(text) || awaiting) { setState("listening"); showSubtitle(text, true); }
    return;
  }
  if (wakeRe().test(final)) {
    const command = final.replace(wakeRe(), " ").replace(/^[\s,.!?]+|[\s,.!?]+$/g, "");
    if (!command) blip(1000, 0.06);
    startCapture(command, "Yes?");
  } else if (awaiting && final.trim()) {
    startCapture(final);
  } else if (state === "listening") {
    setState("idle");
  }
}

micBtn.onclick = () => {
  initAudio();
  cancelClapWait();
  if (!canListen) { input.focus(); return; }
  if (currentSrc) stopAudio();
  if (capture) { sendCapture(); return; }  // tap again while talking = send now, don't wait for the pause
  startListening("ptt");
};

// ---------- controls ----------
const filterBtn = $("#tg-filter");
function updateToggles() {
  voiceBtn.classList.toggle("on", voiceOn);
  filterBtn.classList.toggle("on", filterOn);
  handsBtn.classList.toggle("on", handsFree);
}
filterBtn.onclick = () => {
  filterOn = !filterOn;
  store.set("jarvis-filter", filterOn ? "on" : "off");
  updateToggles();
};
voiceBtn.onclick = () => {
  voiceOn = !voiceOn;
  store.set("jarvis-voice", voiceOn ? "on" : "off");
  if (!voiceOn) stopAudio();
  updateToggles();
};
handsBtn.onclick = () => {
  initAudio();
  handsFree = !handsFree;
  updateToggles();
  syncClapEar();
  if (handsFree) {
    addActivity(`Hands-free on. Say "${wakeWords[0][0].toUpperCase() + wakeWords[0].slice(1)}, ..."`, true);
    if (state === "idle") startListening("hands");
  } else {
    stopListening();
    if (state === "listening") setState("idle");
  }
};
$("#form").addEventListener("submit", (e) => { e.preventDefault(); submit(input.value); });
$("#btn-reset").onclick = () => submit("new session");

// ---------- Low Power Mode & pausing the mic ----------
// Low power: no always-on listening, hand tracking or animations, slower stats. Typing, the mic button and the
// hotkey still work. Pausing the mic just stops always-on listening (for a call), until you resume it.
let lowPower = store.get("jarvis-lowpower") === "on";
function setHandsFree(on) {
  if (handsFree === on) return;
  handsBtn.onclick();  // the same as tapping HANDS-FREE
}
function setLowPower(on) {
  lowPower = on;
  store.set("jarvis-lowpower", on ? "on" : "off");
  document.body.classList.toggle("low-power", on);
  $("#btn-power").classList.toggle("on", on);
  $("#btn-power").textContent = on ? "LOW POWER" : "POWER";
  if (on) {
    setHandsFree(false);
    if (typeof Holo !== "undefined") { Holo.handle({ action: "gestures_off" }); Holo.handle({ action: "close" }); }
  }
  syncClapEar();
}
// Meeting mode ("start meeting"): always listening while it runs, back to how it was afterwards
let meetingOn = false, handsBeforeMeeting = false;
function setMeeting(on) {
  if (meetingOn === on) return;
  meetingOn = on;
  document.body.classList.toggle("meeting", on);
  if (on) { handsBeforeMeeting = handsFree; setHandsFree(true); }
  else if (!handsBeforeMeeting) setHandsFree(false);
  addActivity(on ? "Meeting mode: taking notes." : "Meeting mode off.", true);
}

$("#btn-power").onclick = () => {
  const on = !lowPower;
  setLowPower(on);
  addActivity(on ? "Low Power Mode on." : "Low Power Mode off.", true);
};
setLowPower(lowPower);
document.querySelectorAll("#quick button").forEach((b) => (b.onclick = () => submit(b.dataset.say)));

// ---------- phone pairing (QR code follows the PC between networks) ----------
const phoneBtn = $("#btn-phone");
function showPhone(p, changed = false) {
  const qr = $("#phone-qr");
  if (!p.online) {
    qr.innerHTML = "";
    $("#phone-net").textContent = "NO NETWORK";
    $("#phone-note").textContent = "This PC isn't connected to a network right now. The code will appear as soon as it is.";
    return;
  }
  qr.innerHTML = p.svg;
  if (changed) { qr.classList.remove("flash"); void qr.offsetWidth; qr.classList.add("flash"); }
  $("#phone-net").textContent = (changed ? "NEW NETWORK: " : "") + p.network.toUpperCase() + (p.secure ? " · SECURE" : "");
  $("#phone-note").textContent = p.secure
    ? "Scan with your phone's camera, then tap ⋮ → Install app (or Add to Home screen). Works anywhere while Tailscale is on, including the microphone."
    : p.tailscale
    ? "Scan with your phone's camera. This link works anywhere, as long as Tailscale is on on your phone."
    : `Scan with your phone's camera. Your phone must be on the same Wi-Fi (${p.network}). If the PC changes network, this code updates by itself.`;
}
phoneBtn.onclick = async () => {
  phoneBtn.classList.remove("ping");
  $("#phone").hidden = false;
  try { showPhone(await (await fetch(`/api/phone?key=${encodeURIComponent(KEY)}`)).json()); }
  catch { $("#phone-note").textContent = "Couldn't get the phone link."; }
};
$("#phone-close").onclick = () => { $("#phone").hidden = true; };
// NEW KEY: only on the PC itself. Makes a fresh access key and disconnects every other device.
const onThisPC = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
$("#phone-newkey").hidden = !onThisPC;
$("#phone-newkey").onclick = () => {
  if (!confirm("Make a new access key? Every other device (your phone too) is disconnected and has to scan the new QR code.")) return;
  send({ type: "rotate_key" });
  $("#phone").hidden = true;
};updateToggles();

// ---------- SETUP: every part of Jarvis with a light, the fix, and buttons that do it (PC only) ----------
const setupBtn = $("#btn-setup");
if (setupBtn && !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) setupBtn.hidden = true;
async function setupApi(body) {
  const r = await fetch(`/api/setup?key=${encodeURIComponent(KEY)}`, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return r.json();
}
function setupRow(row) {
  const el = document.createElement("details");
  el.className = `setup-row ${row.state}`;
  if (row.state === "fail") el.open = true;
  el.innerHTML = `<summary><i></i><b></b><span></span></summary><div class="setup-body"><p class="setup-fix"></p><ol></ol><div class="setup-actions"></div><p class="setup-msg"></p></div>`;
  el.querySelector("b").textContent = row.name;
  el.querySelector("span").textContent = row.found;
  el.querySelector(".setup-fix").textContent = row.fix || "";
  const ol = el.querySelector("ol");
  for (const step of row.guide || []) {
    const li = document.createElement("li");
    if (typeof step === "string") li.textContent = step;
    else {
      const a = document.createElement("a");
      a.textContent = step.text + " \u2197"; a.href = "#";
      a.onclick = (e) => { e.preventDefault(); setupApi({ action: "open", value: step.url }).catch(() => {}); };
      li.appendChild(a);
    }
    ol.appendChild(li);
  }
  const msg = el.querySelector(".setup-msg"), box = el.querySelector(".setup-actions");
  let input = null;
  for (const act of row.actions || []) {
    if (act.input && !input) {
      input = document.createElement(act.input === "file" ? "textarea" : "input");
      if (act.input !== "file") input.type = act.input;
      input.placeholder = act.placeholder || "";
      input.autocomplete = "off"; input.spellcheck = false;
      if (act.input === "file") {  // drop the downloaded JSON file on it, or paste its contents
        input.rows = 2;
        input.addEventListener("dragover", (e) => e.preventDefault());
        input.addEventListener("drop", async (e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) input.value = await f.text();
        });
      }
      box.appendChild(input);
    }
    const b = document.createElement("button");
    b.type = "button"; b.textContent = act.label;
    b.onclick = async () => {
      b.disabled = true; msg.textContent = "Working...";
      try {
        const r = await setupApi({ action: act.id, value: act.input ? input.value : "" });
        msg.textContent = r.message;
        if (act.input && act.input !== "file") input.value = "";
      } catch (e) { msg.textContent = `Couldn't do that: ${e.message}`; }
      b.disabled = false;
    };
    box.appendChild(b);
  }
  if (!row.guide?.length && !row.fix && !(row.actions || []).length) el.querySelector(".setup-body").remove();
  return el;
}
async function loadSetup() {
  const rows = $("#setup-rows");
  rows.textContent = "Checking everything (about 20 seconds)...";
  try {
    const data = await setupApi();
    rows.textContent = "";
    const order = { fail: 0, warn: 1, ok: 2 };
    data.rows.sort((a, b) => order[a.state] - order[b.state]).forEach((r) => rows.appendChild(setupRow(r)));
  } catch (e) { rows.textContent = `Couldn't run the checks: ${e.message}`; }
}
if (setupBtn) setupBtn.onclick = () => { $("#setup").hidden = false; loadSetup(); };
$("#setup-again").onclick = loadSetup;
$("#setup-close").onclick = () => { $("#setup").hidden = true; };

// ---------- diagnostics ----------
function setGauge(id, value) {
  const g = $(id);
  if (value == null) return;
  g.querySelector(".val").style.strokeDashoffset = 213.6 * (1 - value / 100);
  g.querySelector("b").textContent = Math.round(value) + "%";
  g.classList.toggle("warn", value >= 75 && value < 90);
  g.classList.toggle("crit", value >= 90);
}

async function pollStats() {
  try {
    const r = await fetch(`/api/stats?key=${encodeURIComponent(KEY)}`);
    if (!r.ok) return;
    const s = await r.json();
    setGauge("#g-cpu", s.cpu); setGauge("#g-ram", s.ram); setGauge("#g-disk", s.disk);
    if (s.battery != null) {
      $("#bat-text").textContent = `${s.battery}%${s.charging ? " ⚡" : ""}`;
      $("#bat-fill").style.width = s.battery + "%";
    } else {
      $("#bat-text").textContent = "AC POWER";
      $("#bat-fill").style.width = "100%";
    }
    $("#uptime").textContent = s.uptime;
    $("#procs").textContent = s.processes;
    const money = (usd) => "$" + (usd < 10 ? usd.toFixed(2) : usd.toFixed(0));
    const sp = s.spend, over = sp.budget && sp.today >= sp.budget;
    $("#spend-today").textContent = money(sp.today) + (sp.budget ? ` / ${money(sp.budget)}` : "");
    $("#spend-today").classList.toggle("warn", !!sp.budget && sp.today >= 0.8 * sp.budget);
    $("#spend-today").title = over ? "Budget used up: cheapest model, email watch paused until midnight" : `${sp.calls_today} API calls today`;
    $("#spend-month").textContent = money(sp.month);
    $("#mini-stats").textContent = `CPU ${Math.round(s.cpu)}%  ·  RAM ${Math.round(s.ram)}%` + (s.battery != null ? `  ·  PWR ${s.battery}%` : "") + `  ·  API ${money(sp.today)}`;
  } catch {}
}
let statsTick = 0;
pollStats(); setInterval(() => { if (!lowPower || ++statsTick % 5 === 0) pollStats(); }, 3000);  // low power: every 15 s

// ---------- tabs (tablet & phone) ----------
function selectTab(name) {
  activeTab = name;
  document.querySelectorAll("[data-card]").forEach((c) => c.classList.toggle("active", c.dataset.card === name));
  document.querySelectorAll(".tabs button").forEach((b) => {
    b.classList.toggle("on", b.dataset.tab === name);
    if (b.dataset.tab === name) b.classList.remove("ping");
  });
  if (name === "weather" && radarMap) setTimeout(() => radarMap.invalidateSize(), 60);
  if (name === "comms") logEl.scrollTop = logEl.scrollHeight;
  store.set("jarvis-tab", name);
}
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => selectTab(b.dataset.tab)));
window.addEventListener("resize", () => radarMap && radarMap.invalidateSize());

// ---------- weather & radar ----------
const DAY = (iso) => new Date(iso + "T12:00").toLocaleDateString([], { weekday: "short" }).toUpperCase();
let radarMap = null, radarLayers = [], radarTimer = null;

async function loadWeather() {
  try {
    const r = await fetch(`/api/weather?key=${encodeURIComponent(KEY)}`);
    if (!r.ok) throw new Error();
    const w = await r.json(), c = w.current, u = w.units;
    $("#wx-temp").textContent = `${c.temp}°`;
    $("#wx-text").textContent = c.text;
    $("#wx-loc").textContent = w.location.name;
    $("#wx-detail").textContent = `Feels ${c.feels}° · Wind ${c.wind} ${u.wind} · Humidity ${c.humidity}%`;
    $("#wx-days").innerHTML = w.daily.map((d, i) =>
      `<div><em>${i === 0 ? "TODAY" : DAY(d.date)}</em><b>${d.high}° <span>${d.low}°</span></b><span>☂ ${d.rain ?? 0}%</span></div>`
    ).join("");
    if (!radarMap) initRadar(w.location.lat, w.location.lon);
  } catch {
    $("#wx-text").textContent = "Weather offline";
  }
}

function initRadar(lat, lon) {
  if (!window.L) return;  // map library didn't load (no internet)
  radarMap = L.map("radar", { zoomControl: false, scrollWheelZoom: false, attributionControl: true }).setView([lat, lon], 6);
  // Esri's dark grey basemap: free, no API key (CARTO's dark tiles now need one and show "API KEY REQUIRED").
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 10, className: "basemap",
    attribution: 'Tiles &copy; <a href="https://www.esri.com">Esri</a>',
  }).addTo(radarMap);
  L.circleMarker([lat, lon], { radius: 4, color: "#ff9a1f", weight: 2, fillColor: "#ff9a1f", fillOpacity: 1 }).addTo(radarMap);
  loadRadar();
  setInterval(loadRadar, 10 * 60 * 1000);
}

async function loadRadar() {
  try {
    const data = await (await fetch("https://api.rainviewer.com/public/weather-maps.json")).json();
    const frames = data.radar.past.slice(-8);
    radarLayers.forEach((l) => radarMap.removeLayer(l));
    radarLayers = frames.map((f) => L.tileLayer(`${data.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, {
      opacity: 0, maxNativeZoom: 7, maxZoom: 10, attribution: 'Radar &copy; <a href="https://www.rainviewer.com">RainViewer</a>',
    }).addTo(radarMap));
    let i = 0;
    clearInterval(radarTimer);
    radarTimer = setInterval(() => {
      radarLayers[i].setOpacity(0);
      i = (i + 1) % radarLayers.length;
      radarLayers[i].setOpacity(0.8);
      const t = new Date(frames[i].time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
      $("#radar-time").textContent = `RADAR ${t}`;
    }, 650);
  } catch {
    $("#radar-time").textContent = "RADAR OFFLINE";
  }
}

// ---------- news ticker ----------
async function loadNews() {
  try {
    const { items } = await (await fetch(`/api/news?key=${encodeURIComponent(KEY)}`)).json();
    if (!items.length) return;
    const html = items.map((n) =>
      `<a class="tk" href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}<small>${esc(n.source)}</small></a>`
    ).join("");
    const track = $("#ticker-items");
    track.innerHTML = html + html;  // doubled so the scroll loops seamlessly
    const chars = items.reduce((n, i) => n + i.title.length, 0);
    track.style.setProperty("--dur", `${Math.max(60, chars * 0.2)}s`);
  } catch {}
}

// ---------- agenda timeline ----------
const dayKey = (d) => d.toLocaleDateString("en-CA");  // YYYY-MM-DD in local time
const hhmm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

async function loadAgenda() {
  const box = $("#agenda");
  let data;
  try { data = await (await fetch(`/api/calendar?key=${encodeURIComponent(KEY)}`)).json(); }
  catch { return; }
  if (!data.connected) {
    box.innerHTML = `<p class="agenda-empty">Google Calendar isn't connected yet. On the PC, run <code>jarvis.bat --connect-google</code></p>`;
    return;
  }
  const now = new Date(), today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const days = { [today]: [], [tomorrow]: [] };
  for (const e of data.events) {
    const start = e.all_day ? new Date(e.start + "T00:00") : new Date(e.start);
    const end = e.all_day ? new Date(e.end + "T00:00") : new Date(e.end);
    const key = dayKey(start) < today ? today : dayKey(start);  // multi-day events that started earlier show today
    if (days[key]) days[key].push({ ...e, s: start, f: end });
  }
  let html = "";
  for (const [key, events] of Object.entries(days)) {
    html += `<div class="agenda-day">${key === today ? "TODAY" : "TOMORROW"}</div>`;
    if (!events.length) { html += `<p class="agenda-empty">Nothing scheduled.</p>`; continue; }
    let nowShown = key !== today;
    for (const e of events) {
      if (!nowShown && !e.all_day && e.s > now) {
        html += `<div class="now-line"><span>NOW ${hhmm(now)}</span><i></i></div>`;
        nowShown = true;
      }
      const cls = e.all_day ? "" : e.f < now ? "past" : e.s <= now ? "now" : "";
      const sub = [e.all_day ? "All day" : `${hhmm(e.s)}–${hhmm(e.f)}`, e.location].filter(Boolean).join(" · ");
      html += `<div class="ev ${cls}"><time>${e.all_day ? "ALL" : hhmm(e.s)}</time>` +
        `<div class="body"><div class="title">${esc(e.title)}</div><div class="sub">${esc(sub)}</div></div></div>`;
    }
    if (!nowShown) html += `<div class="now-line"><span>NOW ${hhmm(now)}</span><i></i></div>`;
  }
  box.innerHTML = html;
}

selectTab(store.get("jarvis-tab") || "comms");
loadWeather(); setInterval(loadWeather, 10 * 60 * 1000);
loadNews(); setInterval(loadNews, 10 * 60 * 1000);
loadAgenda(); setInterval(loadAgenda, 2 * 60 * 1000);

// Lets phones install JARVIS as an app (only works over https, i.e. the Tailscale link).
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});

// ---------- ALERTS: notifications on this device (reminders, important emails, security alerts) ----------
const alertsBtn = $("#tg-alerts");
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
const b64ToBytes = (b64) => Uint8Array.from(atob((b64 + "=".repeat((4 - b64.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const api = (path, body) => fetch(`${path}?key=${encodeURIComponent(KEY)}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});

async function refreshAlerts() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  alertsBtn.classList.toggle("on", !!sub && Notification.permission === "granted");
  if (sub && Notification.permission === "granted") api("/api/push/subscribe", sub.toJSON());  // keep the PC's list fresh
}

if (canPush) {
  alertsBtn.hidden = false;
  refreshAlerts().catch(() => {});
  alertsBtn.onclick = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing && alertsBtn.classList.contains("on")) {
        await api("/api/push/unsubscribe", { endpoint: existing.endpoint });
        await existing.unsubscribe();
        addActivity("Alerts turned off on this device.", true);
      } else {
        if (await Notification.requestPermission() !== "granted") {
          addActivity("Notifications are blocked. Allow them in this app's settings.", true);
          return;
        }
        const { key } = await (await api("/api/push/key")).json();
        const sub = existing || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
        await api("/api/push/subscribe", sub.toJSON());
        addActivity("Alerts on: reminders, important emails and security alerts will notify this device.", true);
      }
    } catch (e) {
      addActivity("Couldn't change alerts: " + e.message, true);
    }
    refreshAlerts().catch(() => {});
  };
}

connect();
