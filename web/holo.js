"use strict";
// ---------- Holograms: Iron Man-style 3D views you control with your hands ----------
// Opened by voice ("show me a hologram of a jet engine", "expand the weather") or with your hands: point at a
// HUD panel and clap. Three kinds:
//   panel   the weather, news, agenda, system, Spotify or reminders, blown up full-screen
//   object  built-in 3D models (globe, solar system, atom, DNA, jet engine) that come apart into labelled parts
//   topic   anything else: a 3D map whose parts burst into their own parts (the AI works them out)
// Hands (webcam, tracked by MediaPipe inside this browser; no video leaves the device):
//   move your hand      cursor                   pinch thumb + index    click / pick (pinch a picked part again to expand it)
//   pinch and drag      rotate                   pinch with both hands, pull apart / together    zoom
//   clap, or spread both open hands apart    expand / pull apart      flick an open hand sideways    throw it away
// Mouse and touch work too: drag to rotate, wheel or two fingers to zoom, click to pick, double-click to expand.

const Holo = (() => {
  const THREE_URL = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";
  const MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  const HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
  const HINTS = {
    topic: "PINCH a part to pick it · CLAP or SPREAD HANDS to expand it · PINCH + DRAG to rotate · FLICK to dismiss",
    object: "CLAP or SPREAD HANDS to pull it apart · PINCH a part for details · PINCH + DRAG to rotate · FLICK to dismiss",
    panel: "PINCH to press · CLAP to fan the cards out · BOTH HANDS PINCH to zoom · FLICK to dismiss",
    scan: "CLAP or SPREAD HANDS to break it down in 3D · FLICK to dismiss",
    sculpt: "BOTH HANDS PINCH + PULL to stretch · PINCH + DRAG to turn · PINCH a piece to pick it · CLAP for the next piece",
  };

  // ---------- page elements (built on first use) ----------
  let el = null;
  function build() {
    if (el) return;
    const box = document.createElement("div");
    box.id = "holo";
    box.hidden = true;
    box.innerHTML = `
      <div class="holo-stage"></div>
      <div class="holo-cards"><div class="holo-sheet"></div></div>
      <div class="holo-head"><span class="holo-kind"></span><h2 class="holo-title"></h2><div class="holo-path"></div></div>
      <div class="holo-busy" hidden><i></i><span></span></div>
      <div class="holo-info" hidden><b></b><p></p></div>
      <div class="holo-hint"></div>
      <button class="holo-close" type="button">CLOSE</button>`;
    document.body.appendChild(box);
    const cursors = document.createElement("div");
    cursors.id = "hand-cursors";
    cursors.innerHTML = `<i class="hand-cursor"></i><i class="hand-cursor second"></i>`;
    document.body.appendChild(cursors);
    const cam = document.createElement("div");
    cam.id = "hand-cam";
    cam.hidden = true;
    cam.innerHTML = `<video playsinline muted></video><canvas width="192" height="144"></canvas><span>HAND TRACKING</span>`;
    document.body.appendChild(cam);
    el = {
      box, stage: box.querySelector(".holo-stage"), cards: box.querySelector(".holo-cards"),
      sheet: box.querySelector(".holo-sheet"), kind: box.querySelector(".holo-kind"),
      title: box.querySelector(".holo-title"), path: box.querySelector(".holo-path"),
      busy: box.querySelector(".holo-busy"), info: box.querySelector(".holo-info"), hint: box.querySelector(".holo-hint"),
      cursors: [...cursors.children], cam, video: cam.querySelector("video"), camCanvas: cam.querySelector("canvas"),
    };
    box.querySelector(".holo-close").onclick = () => close();
    setupPointer();
  }

  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#3fc8ff";
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (k) => 1 - Math.pow(1 - k, 3);
  const easeBack = (k) => 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
  const beep = (f, d) => { try { blip(f, d, 0.035); } catch {} };

  function showBusy(text) { el.busy.hidden = !text; el.busy.querySelector("span").textContent = text || ""; }
  function showInfo(name, detail) {
    el.info.hidden = !name;
    el.info.querySelector("b").textContent = name || "";
    el.info.querySelector("p").textContent = detail || "";
  }

  // ---------- the 3D engine (three.js, loaded the first time a hologram opens) ----------
  let threeLoading = null;
  function loadThree() {
    if (window.THREE) return Promise.resolve();
    return threeLoading ||= new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = THREE_URL;
      s.onload = ok;
      s.onerror = () => { threeLoading = null; s.remove(); fail(new Error("Couldn't load the 3D engine. Is the internet on?")); };
      document.head.appendChild(s);
    });
  }

  let R = null;  // renderer, scene, camera...
  function setupThree() {
    if (R) return;
    const T = THREE;
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    el.stage.appendChild(renderer.domElement);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 200);
    camera.position.set(0, 0.4, 10);
    const pivot = new T.Group();    // turned and zoomed by your hands
    const content = new T.Group();  // shifted so the picked part sits in the middle
    pivot.add(content);
    scene.add(pivot);
    const deco = new T.Group();     // projector rings and floating dust, always there
    scene.add(deco);
    R = { T, renderer, scene, camera, pivot, content, deco, ray: new T.Raycaster(), clock: new T.Clock(), focus: new T.Vector3() };
    const resize = () => {
      const w = innerWidth, h = innerHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.z = w < h ? 14 : 10;  // phones (portrait) need to stand back
      camera.updateProjectionMatrix();
    };
    resize();
    addEventListener("resize", resize);
  }

  const M = {  // glowing hologram materials
    line: (color, opacity = 0.6) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }),
    glow: (color, opacity = 0.2) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    wire: (color, opacity = 0.5) => new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }),
  };

  // A solid shape drawn the hologram way: faint fill + bright edges (or a wireframe for round things)
  function shape(geometry, color, { fill = 0.1, edges = 0.75, wire = false } = {}) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geometry, M.glow(color, fill)));
    g.add(wire ? new THREE.Mesh(geometry, M.wire(color, edges * 0.6))
               : new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), M.line(color, edges)));
    return g;
  }

  function label(text, color, height = 0.36) {
    const c = document.createElement("canvas"), ctx = c.getContext("2d");
    const font = "600 40px Orbitron, Rajdhani, sans-serif";
    text = String(text).toUpperCase();
    ctx.font = font;
    c.width = Math.ceil(ctx.measureText(text).width) + 40;
    c.height = 64;
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    ctx.fillText(text, 20, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sprite.scale.set(height * c.width / c.height, height, 1);
    return sprite;
  }

  function lineBetween(color, opacity = 0.45) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    return new THREE.Line(geo, M.line(color, opacity));
  }
  function setLine(line, a, b) {
    const p = line.geometry.attributes.position;
    p.setXYZ(0, a.x, a.y, a.z);
    p.setXYZ(1, b.x, b.y, b.z);
    p.needsUpdate = true;
    line.geometry.computeBoundingSphere();
  }

  function dispose(obj) {
    obj.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
    });
    obj.parent?.remove(obj);
  }

  function buildDeco(color) {
    while (R.deco.children.length) dispose(R.deco.children[0]);
    const base = new THREE.Group();
    base.position.y = -3.3;
    base.rotation.x = -Math.PI / 2;
    [[2.6, 2.64, 0.5], [3.4, 3.46, 0.25], [4.4, 4.43, 0.15]].forEach(([a, b, o]) =>
      base.add(new THREE.Mesh(new THREE.RingGeometry(a, b, 96), M.glow(color, o))));
    const ticks = new THREE.Mesh(new THREE.RingGeometry(3.0, 3.25, 64, 1, 0, Math.PI * 2), M.wire(color, 0.18));
    base.add(ticks);
    R.deco.add(base);
    R.decoSpin = ticks;
    const n = 260, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 22;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 12;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 10 - 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const dust = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.04, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    R.deco.add(dust);
    R.dust = dust;
  }

  // ---------- view controls (shared by hands, mouse and voice) ----------
  const ctl = { x: 0.25, y: 0, tx: 0.25, ty: 0, z: 1, tz: 1, spin: true, idleUntil: 0 };
  function resetView() { Object.assign(ctl, { tx: 0.25, ty: 0, tz: 1, spin: true }); if (model?.kind === "topic") select(model.root); }
  function rotateBy(dx, dy) {
    ctl.ty += dx;
    ctl.tx = clamp(ctl.tx + dy, -1.3, 1.3);
    ctl.idleUntil = performance.now() + 4000;  // stop the slow spin for a while after you've turned it
  }
  function zoomTo(z) { ctl.tz = clamp(z, 0.3, 3.5); }

  // ---------- open / close ----------
  let isOpen = false, current = null, model = null, raf = 0, tweens = [];
  function tween(ms, fn, done) { tweens.push({ t0: performance.now(), ms, fn, done }); }

  async function open(kind, subject, parts, image, saved = {}) {
    build();
    if (isOpen) clearModel();
    current = { kind, subject };
    isOpen = true;
    el.box.hidden = false;
    el.box.className = "show kind-" + kind;
    el.kind.textContent = { topic: "ANALYSIS", object: "3D MODEL", panel: "EXPANDED VIEW", scan: "DESK SCANNER", data: "DATA VIEW", sculpt: "WORKSHOP" }[kind];
    el.title.textContent = subject;
    el.path.textContent = "";
    el.hint.textContent = HINTS[kind];
    showInfo("");
    showBusy("");
    el.sheet.innerHTML = "";
    el.sheet.classList.remove("spread");
    Object.assign(ctl, { x: 0.9, tx: kind === "object" && subject === "solar system" ? 0.55 : 0.25, y: -1.2, ty: 0, z: 0.2, tz: 1, spin: true });
    beep(520, 0.08); setTimeout(() => beep(980, 0.1), 90);
    send({ type: "holo_state", open: true, kind, subject });
    if (!lowPowerOn()) startHands();  // (mouse and touch still work in Low Power Mode)
    updateBin();
    syncClapEar();
    const token = ++openCount;
    // A scan is plain page content: show it now, so a result that arrives quickly is never missed while the
    // 3D engine is still loading
    if (kind === "scan") { buildScan(image); if (saved.result) fillScan(saved.result); }
    try {
      await loadThree();
      if (token !== openCount) return;  // another hologram was opened meanwhile
      setupThree();
      buildDeco(css("--cyan"));
      if (!raf) { R.clock.getDelta(); raf = requestAnimationFrame(frame); }
    } catch (e) {
      if (kind !== "panel" && kind !== "scan") { showInfo("3D unavailable", e.message); return; }
    }
    if (token !== openCount) return;
    if (kind === "panel") await buildPanel(subject);
    else if (kind === "object") buildObject(subject, saved);
    else if (kind === "data") buildObject("data", saved);
    else if (kind === "topic") buildTopic(subject, parts, saved.tree);
    else if (kind === "sculpt") buildSculpt(saved);
  }
  let openCount = 0;

  // What's on screen, so it can be saved to the workspace or thrown to the phone and rebuilt exactly
  function spec() {
    if (!isOpen || !current) return null;
    const s = { kind: current.kind, subject: current.subject };
    if (model?.kind === "topic") {
      const ser = (n) => ({ name: n.name, detail: n.detail, children: n.children.map(ser) });
      s.tree = ser(model.root);
    }
    if (current.kind === "data") Object.assign(s, { bars: model.bars, unit: model.unit });
    if (model?.arcs) s.arcs = model.arcs;
    if (model?.kind === "sculpt") s.shapes = model.parts.map(shapeSpec);
    if (model?.kind === "scan") {
      s.image = el.sheet.querySelector(".scan-photo img")?.src;
      s.result = model.result;
    }
    return s;
  }
  const isMainScreen = () => matchMedia("(pointer: fine)").matches;  // the PC, not the phone

  // Workshop looks: wireframe, x-ray, a new colour, or back to normal
  const COLORS = { red: "#ff3b30", blue: "#3fc8ff", green: "#39ff88", gold: "#ffc23d", white: "#ffffff",
                   purple: "#b36bff", orange: "#ff9a1f", cyan: "#3fe8ff", yellow: "#ffe14d", pink: "#ff6bd5" };
  function restyle(mode, color) {
    if (!model?.group) return;
    model.group.traverse((o) => {
      if (o.isSprite) return;  // labels stay readable
      for (const m of [].concat(o.material || [])) {
        m.userData.orig ||= { opacity: m.opacity, color: m.color ? m.color.getHex() : null };
        const orig = m.userData.orig, fill = o.isMesh && !m.wireframe;
        if (mode === "solid") { m.opacity = orig.opacity; if (m.color && orig.color != null) m.color.setHex(orig.color); }
        else if (mode === "wireframe") m.opacity = fill ? 0 : Math.min(1, orig.opacity * 1.4);
        else if (mode === "xray") m.opacity = fill ? 0.04 : orig.opacity * 0.45;
        else if (mode === "color" && m.color) m.color.set(color);
      }
    });
    beep(mode === "solid" ? 520 : 880, 0.06);
  }

  // A video in a floating holographic pane ("play the trailer for...")
  function showVideo(id, title) {
    closeVideo();
    const box = document.createElement("div");
    box.id = "holo-video";
    box.innerHTML = `<div class="hv-head"><span>${esc(title || "VIDEO")}</span><button type="button">CLOSE</button></div>
      <div class="hv-frame"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&modestbranding=1"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="${esc(title || "Video")}"></iframe></div>`;
    box.querySelector("button").onclick = closeVideo;
    document.body.appendChild(box);
    beep(660, 0.06); setTimeout(() => beep(990, 0.08), 80);
  }
  function closeVideo() { document.getElementById("holo-video")?.remove(); }

  function clearModel() {
    if (model?.group) dispose(model.group);
    if (R) while (R.content.children.length) dispose(R.content.children[0]);
    model = null;
    if (R) R.focus.set(0, 0, 0);
  }

  function close(direction = 0) {
    if (!isOpen) return;
    isOpen = false;
    beep(700, 0.06); setTimeout(() => beep(380, 0.1), 70);
    el.box.className = direction === "bin" ? "to-bin" : direction < 0 ? "fly-left" : direction > 0 ? "fly-right" : "hide";
    updateBin();
    setTimeout(() => {
      if (isOpen) return;  // reopened meanwhile
      el.box.hidden = true;
      clearModel();
      el.sheet.innerHTML = "";
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }, 380);
    send({ type: "holo_state", open: false });
    if (!handsWanted()) stopHands();
    syncClapEar();
  }

  // ---------- the animation loop ----------
  function frame() {
    raf = isOpen ? requestAnimationFrame(frame) : 0;
    if (!raf) return;
    const dt = Math.min(R.clock.getDelta(), 0.05), t = R.clock.elapsedTime, now = performance.now();
    if (ctl.spin && now > ctl.idleUntil && !drag && model?.kind !== "panel") ctl.ty += dt * 0.12;
    const k = Math.min(1, dt * 7);
    ctl.x += (ctl.tx - ctl.x) * k;
    ctl.y += (ctl.ty - ctl.y) * k;
    ctl.z += (ctl.tz - ctl.z) * Math.min(1, dt * 5);
    R.pivot.rotation.set(ctl.x, ctl.y, 0);
    R.pivot.scale.setScalar(ctl.z);
    R.content.position.lerp(R.focus.clone().negate(), Math.min(1, dt * 4));
    if (R.decoSpin) R.decoSpin.rotation.z += dt * 0.2;
    if (R.dust) R.dust.rotation.y += dt * 0.01;
    for (const tw of tweens.slice()) {
      const p = Math.min(1, (now - tw.t0) / tw.ms);
      tw.fn(p);
      if (p >= 1) { tweens.splice(tweens.indexOf(tw), 1); tw.done?.(); }
    }
    if (model?.update) model.update(t, dt);
    if (model?.kind === "panel" || model?.kind === "scan") {
      el.sheet.style.transform = `rotateX(${(-ctl.x + 0.25) * 25}deg) rotateY(${ctl.y * 25}deg) scale(${ctl.z})`;
    }
    R.renderer.render(R.scene, R.camera);
  }

  // Which part of the 3D model is under a screen point
  function pick(x, y) {
    if (!R || !model?.pickables) return null;
    R.ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), R.camera);
    const hit = R.ray.intersectObjects(model.pickables, true)[0];
    let o = hit?.object;
    while (o && !o.userData.item) o = o.parent;
    return o?.userData.item || null;
  }

  // ================= TOPIC: a 3D map that expands =================
  function growTree(node, tree) {  // rebuild a saved map, part by part, with no AI calls
    if (!tree?.children?.length) return;
    addChildren(node, tree.children.map((c) => ({ name: c.name, detail: c.detail })));
    node.children.forEach((child, i) => growTree(child, tree.children[i]));
  }

  function buildTopic(subject, parts, tree) {
    const color = css("--cyan"), hi = css("--cyan-hi"), accent = css("--amber");
    const group = new THREE.Group();
    R.content.add(group);
    model = { kind: "topic", group, nodes: [], pickables: [], colors: [hi, color, accent] };
    const root = makeNode(subject, "", null);
    model.root = root;
    model.update = (t) => {
      for (const n of model.nodes) {
        n.core.rotation.y = t * (n.depth ? 0.6 : 0.3);
        n.core.rotation.x = t * 0.2;
        const sel = n === model.selected;
        n.ring.visible = sel || n.loading;
        n.ring.rotation.z = t * (n.loading ? 6 : 1.2);
        n.ring.lookAt(R.camera.position);
        n.glow.material.opacity = (sel ? 0.45 : 0.22) + Math.sin(t * 3 + n.depth) * 0.05;
        if (n.line) setLine(n.line, n.parent.group.position, n.group.position);
      }
    };
    select(root);
    if (tree) growTree(root, tree);
    else if (parts?.length) addChildren(root, parts);
    else expandNode(root);
  }

  function makeNode(name, detail, parent) {
    const depth = parent ? parent.depth + 1 : 0;
    const color = model.colors[Math.min(depth, 2)];
    const r = depth ? Math.max(0.24, 0.42 - depth * 0.06) : 0.75;
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), M.wire(color, 0.6));
    const glow = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 16, 12), M.glow(color, 0.3));
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.35, r * 1.45, 48, 1, 0, Math.PI * 1.6), M.glow(color, 0.8));
    const tag = label(name, color, depth ? 0.3 : 0.44);
    tag.position.y = -(r + 0.32);
    g.add(core, glow, ring, tag);
    // home: where it ends up (it flies out from its parent, so it isn't there yet while it's animating)
    const node = { name, detail, parent, depth, group: g, core, glow, ring, children: [], expanded: false, loading: false,
                   home: parent ? parent.home.clone() : new THREE.Vector3() };
    g.userData.item = node;
    if (parent) {
      node.line = lineBetween(color, 0.4);
      model.group.add(node.line);
      g.position.copy(parent.group.position);
      g.scale.setScalar(0.01);
    }
    model.group.add(g);
    model.nodes.push(node);
    model.pickables.push(g);
    return node;
  }

  // Where a node's children go: around a ring for the centre, in a cone pointing outwards for the rest
  function childSpots(node, n) {
    const p = node.home, spots = [];
    if (!node.parent) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.3;
        spots.push(new THREE.Vector3(Math.cos(a) * 3.3, Math.sin(a) * 2.1, Math.sin(a * 2) * 0.9));
      }
      return spots;
    }
    const out = p.clone().sub(node.parent.home).normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(out);
    if (u.lengthSq() < 0.01) u.set(1, 0, 0);
    u.normalize();
    const v = out.clone().cross(u).normalize();
    const dist = Math.max(1.5, 2.3 - node.depth * 0.25);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const dir = out.clone().add(u.clone().multiplyScalar(Math.cos(a) * 1.1)).add(v.clone().multiplyScalar(Math.sin(a) * 1.1)).normalize();
      spots.push(p.clone().add(dir.multiplyScalar(dist)));
    }
    return spots;
  }

  function addChildren(node, parts) {
    const spots = childSpots(node, parts.length);
    parts.forEach((part, i) => {
      const child = makeNode(part.name, part.detail, node);
      node.children.push(child);
      const from = node.home.clone(), to = spots[i];
      child.home.copy(to);
      setTimeout(() => {
        beep(700 + i * 90, 0.04);
        tween(750, (k) => {
          child.group.position.lerpVectors(from, to, easeBack(k));
          child.group.scale.setScalar(Math.max(0.01, ease(k)));
        });
      }, i * 70);
    });
    node.expanded = true;
  }

  function pathOf(node) { const p = []; for (let n = node; n; n = n.parent) p.unshift(n.name); return p; }

  function select(node) {
    if (!model || model.kind !== "topic") return;
    model.selected = node;
    R.focus.copy(node.home);  // the view glides over to centre it (see frame())
    el.path.textContent = pathOf(node).join("  ›  ").toUpperCase();
    showInfo(node.name, node.detail || (node.expanded ? "" : "Clap, spread your hands or pinch it again to expand."));
    beep(1100, 0.04);
  }

  async function expandNode(node) {
    if (!node || node.loading) return;
    if (node.expanded) { select(node); return; }
    node.loading = true;
    showBusy(`ANALYSING ${node.name.toUpperCase()}`);
    try {
      const r = await api("/api/holo/expand", { path: pathOf(node) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || "Couldn't work that out.");
      if (!model || !model.nodes.includes(node)) return;  // closed meanwhile
      if (!data.parts.length) { showInfo(node.name, "Nothing more to break down here."); return; }
      addChildren(node, data.parts);
      if (model.selected === node) showInfo(node.name, node.detail || "");
    } catch (e) {
      showInfo(node.name, e.message || "Couldn't reach Jarvis.");
    } finally {
      node.loading = false;
      showBusy("");
    }
  }

  function collapseNode(node) {
    if (!node.children.length && node.parent) node = node.parent;
    const drop = (n) => {
      for (const c of n.children) {
        drop(c);
        dispose(c.group);
        if (c.line) dispose(c.line);
        model.nodes.splice(model.nodes.indexOf(c), 1);
        model.pickables.splice(model.pickables.indexOf(c.group), 1);
      }
      n.children = [];
      n.expanded = false;
    };
    drop(node);
    select(node);
  }

  // ================= OBJECTS: built-in 3D models that come apart =================
  const OBJECTS = {
    "globe": buildGlobe, "solar system": buildSolar, "atom": buildAtom, "dna": buildDNA, "jet engine": buildEngine,
    "data": buildBars,
  };

  function buildObject(name, saved = {}) {
    const group = new THREE.Group();
    R.content.add(group);
    model = { kind: "object", group, parts: [], pickables: [], explode: 0, explodeTo: 0, spins: [] };
    (OBJECTS[name] || buildGlobe)(group, css("--cyan"), css("--cyan-hi"), css("--amber"), saved);
    model.update = (t, dt) => {
      model.explode += (model.explodeTo - model.explode) * Math.min(1, dt * 3.5);
      const e = ease(model.explode);
      for (const p of model.parts) {
        p.obj.position.copy(p.base).addScaledVector(p.offset, e);
        if (p.tag) p.tag.material.opacity = 0.25 + e * 0.75;
        const sel = p === model.selected;
        p.obj.scale.setScalar(sel ? 1.08 + Math.sin(t * 5) * 0.03 : 1);
      }
      for (const [obj, axis, speed] of model.spins) obj.rotation[axis] += dt * speed;
      model.tick?.(t, dt, e);
    };
  }

  // One named piece of a model. offset: where it moves to when the model is pulled apart.
  function part(group, obj, name, detail, offset, tagColor, tagAt) {
    group.add(obj);
    const p = { obj, name, detail, base: obj.position.clone(), offset: offset || new THREE.Vector3() };
    if (tagColor) {
      p.tag = label(name, tagColor, 0.3);
      p.tag.position.copy(tagAt || new THREE.Vector3(0, 1.2, 0));
      obj.add(p.tag);
    }
    obj.userData.item = p;
    model.parts.push(p);
    model.pickables.push(obj);
    return p;
  }

  function toggleExplode(force) {
    if (!model || model.kind !== "object") return;
    model.explodeTo = force ?? (model.explodeTo > 0.5 ? 0 : 1);
    if (model.explodeTo && model.onExplode) { model.onExplode(); return; }
    beep(model.explodeTo ? 880 : 440, 0.08);
    showInfo(model.explodeTo ? "Pulled apart" : "Assembled", model.explodeTo ? "Pinch a part for details. Clap again to put it back together." : "");
  }

  function selectPart(p) {
    model.selected = p;
    showInfo(p.name, p.detail);
    beep(1100, 0.04);
  }

  function buildGlobe(group, c, hi, a, saved = {}) {
    const layers = [
      ["Crust", "The thin rocky shell we live on: 5 to 70 km thick.", 2, c, -3.8],
      ["Mantle", "Hot rock that flows very slowly, about 2,900 km deep.", 1.55, a, 0],
      ["Outer core", "Liquid iron and nickel. Its swirling makes Earth's magnetic field.", 1.0, hi, 2.9],
      ["Inner core", "A solid iron ball about 5,400 °C, as hot as the Sun's surface.", 0.5, a, 4.7],
    ];
    layers.forEach(([name, detail, r, color, x], i) => {  // pulled apart, the layers line up side by side
      const obj = i === 0
        ? shape(new THREE.SphereGeometry(r, 28, 18), color, { fill: 0.05, edges: 0.7, wire: true })
        : shape(new THREE.SphereGeometry(r, 20, 14), color, { fill: 0.18 - i * 0.02, edges: 0.4, wire: true });
      part(group, obj, name, detail, new THREE.Vector3(x, 0, 0), color, new THREE.Vector3(0, -(r + 0.35), 0));
      model.spins.push([obj, "y", 0.15 + i * 0.1]);
    });
    if (saved.arcs?.length) drawArcs(group.children[0], saved.arcs, a, hi);
    // Where you are, with the current weather (from the HUD's weather feed)
    api("/api/weather").then((r) => r.ok && r.json()).then((w) => {
      if (!w || model?.parts[0]?.obj !== group.children[0]) return;
      const lat = THREE.MathUtils.degToRad(w.location.lat), lon = THREE.MathUtils.degToRad(w.location.lon);
      const pos = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon)).multiplyScalar(2.02);
      const pin = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), M.glow(a, 0.95));
      pin.position.copy(pos);
      const beam = lineBetween(a, 0.9);
      setLine(beam, pos, pos.clone().multiplyScalar(1.35));
      const tag = label(`${w.location.name.split(",")[0]} ${w.current.temp}${w.units.temp}`, a, 0.26);
      tag.position.copy(pos.clone().multiplyScalar(1.45));
      group.children[0].add(pin, beam, tag);
    }).catch(() => {});
  }

  // Trip arcs: from home to the destination, lifted off the surface, with a dot travelling along
  function drawArcs(crust, arcs, a, hi) {
    const at = (p) => {
      const la = THREE.MathUtils.degToRad(p.lat), lo = THREE.MathUtils.degToRad(p.lon);
      return new THREE.Vector3(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
    };
    model.arcs = arcs;
    const dots = [];
    for (const arc of arcs) {
      const A = at(arc.from), B = at(arc.to), pts = [];
      for (let i = 0; i <= 64; i++) {
        const t = i / 64;
        pts.push(A.clone().lerp(B, t).normalize().multiplyScalar(2.03 + Math.sin(Math.PI * t) * 0.9));
      }
      crust.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.035, 6, false), M.glow(hi, 1)));
      for (const [p, name] of [[A, arc.from.name], [B, arc.to.name]]) {
        const pin = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), M.glow(hi, 0.95));
        pin.position.copy(p.clone().multiplyScalar(2.03));
        const tag = label(name || "", hi, 0.26);
        tag.position.copy(p.clone().multiplyScalar(2.45));
        crust.add(pin, tag);
      }
      const mid = label(arc.label || "", a, 0.24);
      mid.position.copy(pts[32].clone().multiplyScalar(1.12));
      crust.add(mid);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), M.glow(a, 1));
      crust.add(dot);
      dots.push([dot, pts]);
      const midLon = Math.atan2(-(A.z + B.z), A.x + B.x);  // turn the globe so the trip faces you
      crust.rotation.y = -Math.PI / 2 - midLon;
      const midLat = Math.asin(Math.max(-1, Math.min(1, (A.y + B.y) / Math.max(1e-6, A.clone().add(B).length()))));
      Object.assign(ctl, { tx: midLat, tz: 1.8, spin: false });  // zoom in and tilt onto the route
    }
    model.spins = model.spins.filter((s) => s[0] !== crust);
    const prev = model.tick;
    model.tick = (t, dt, e) => {
      prev?.(t, dt, e);
      for (const [dot, pts] of dots) dot.position.copy(pts[Math.floor(t * 14) % pts.length]);
    };
  }

  // Data views: 3D bars in an arc (spend, calories); a clap pulls the biggest one out
  function buildBars(group, c, hi, a, saved = {}) {
    const bars = saved.bars || [], unit = saved.unit || "";
    const max = Math.max(1e-9, ...bars.map((b) => b.value));
    const fmt = (v) => (unit === "$" ? `$${v.toFixed(2)}` : `${Math.round(v)} ${unit}`);
    model.bars = bars;
    model.unit = unit;
    let biggest = null;
    bars.forEach((b, i) => {
      const ang = (i / Math.max(1, bars.length - 1) - 0.5) * Math.PI * 0.85;
      const h = Math.max(0.06, (b.value / max) * 3.2), top = b.value === max && b.value > 0;
      const geo = new THREE.BoxGeometry(0.34, h, 0.34);
      geo.translate(0, h / 2, 0);
      const bar = shape(geo, top ? a : c, { fill: 0.28, edges: 0.85 });
      bar.position.set(Math.sin(ang) * 4.4, -2.1, 1.2 - Math.cos(ang) * 2.6);
      const day = label(b.label, c, 0.17);
      day.position.set(0, -0.28, 0);
      bar.add(day);
      const val = label(fmt(b.value), top ? a : hi, 0.2);
      val.position.set(0, h + 0.3, 0);
      bar.add(val);
      const p = part(group, bar, b.label, fmt(b.value), top ? new THREE.Vector3(0, 0.8, 1.6) : new THREE.Vector3());
      if (top) biggest = p;
      bar.scale.y = 0.01;
      setTimeout(() => tween(650, (k) => { bar.scale.y = Math.max(0.01, easeBack(k)); }), 200 + i * 45);
    });
    const total = bars.reduce((sum, b) => sum + b.value, 0);
    showInfo(saved.title || "Data", `Total ${fmt(total)}. Clap to pull out the biggest day.`);
    model.onExplode = () => { if (biggest) selectPart(biggest); };
    ctl.tz = 0.9;
  }

  // ================= SCULPT: simple shapes you stretch and turn with your hands =================
  // Both hands pinching: pull apart sideways to widen the picked piece, up and down to make it taller. Pinch and
  // drag with one hand to turn the whole sculpture; pinch a piece to pick it. Voice does the rest ("add a sphere",
  // "make it taller", "move it up", "save it as rocket").
  const SHAPES = {
    cube: () => new THREE.BoxGeometry(1.6, 1.6, 1.6),
    sphere: () => new THREE.SphereGeometry(1, 22, 16),
    cylinder: () => new THREE.CylinderGeometry(0.8, 0.8, 1.8, 28),
    cone: () => new THREE.ConeGeometry(0.95, 1.9, 28),
    torus: () => new THREE.TorusGeometry(0.9, 0.3, 12, 36),
    pyramid: () => new THREE.ConeGeometry(1.15, 1.7, 4),
  };
  const ROUND = new Set(["sphere", "torus"]);
  const MAX_PIECES = 8;

  function buildSculpt(saved = {}) {
    const group = new THREE.Group();
    R.content.add(group);
    model = { kind: "sculpt", group, parts: [], pickables: [], active: null, history: [] };
    const restoring = !!saved.shapes?.length;
    (restoring ? saved.shapes : [{ type: "cube" }]).slice(0, MAX_PIECES).forEach((sh) => addShape(sh, restoring));
    selectShape(model.parts[model.parts.length - 1], true);
    centre();
    model.update = (t) => {
      for (const p of model.parts) p.edge.material.opacity = p === model.active ? 0.75 + Math.sin(t * 5) * 0.2 : 0.55;
    };
    Object.assign(ctl, { spin: false, tz: 0.85 });
  }

  function addShape(sh, restoring) {
    if (model.parts.length >= MAX_PIECES) { showInfo("Bench full", `Up to ${MAX_PIECES} pieces. Remove one first.`); return null; }
    const type = SHAPES[sh.type] ? sh.type : "cube";
    const obj = shape(SHAPES[type](), css("--cyan"), { fill: 0.12, edges: 0.75, wire: ROUND.has(type) });
    if (sh.pos) obj.position.fromArray(sh.pos);
    else if (model.active) obj.position.copy(model.active.obj.position).add(new THREE.Vector3(0, 1.7, 0));  // on top
    if (sh.scale) obj.scale.fromArray(sh.scale);
    if (sh.rot) obj.rotation.set(sh.rot[0] || 0, sh.rot[1] || 0, sh.rot[2] || 0);
    model.group.add(obj);
    const p = { obj, type, name: type, fill: obj.children[0], edge: obj.children[1] };
    obj.userData.item = p;
    model.parts.push(p);
    model.pickables.push(obj);
    if (!restoring) {  // pops in (finished at once if you change it before the animation ends: see settle)
      p.pop = obj.scale.clone();
      obj.scale.setScalar(0.01);
      tween(500, (k) => { if (p.pop) obj.scale.copy(p.pop).multiplyScalar(Math.max(0.01, easeBack(k))); }, () => settle(p));
      selectShape(p);
      centre();
    }
    return p;
  }
  function settle(p) { if (p.pop) { p.obj.scale.copy(p.pop); p.pop = null; } }

  function selectShape(p, quiet) {
    if (!p) return;
    model.active = p;
    const c = css("--cyan"), a = css("--amber");
    for (const q of model.parts) {
      q.edge.material.color.set(q === p ? a : c);
      q.fill.material.color.set(q === p ? a : c);
      q.fill.material.opacity = q === p ? 0.2 : 0.1;
    }
    sculptInfo();
    if (!quiet) beep(1100, 0.04);
  }

  function sculptInfo() {
    const p = model?.active;
    if (!p) return showInfo("Empty bench", "Say 'add a cube'.");
    const s = p.obj.scale, i = model.parts.indexOf(p) + 1;
    showInfo(`${p.type} · piece ${i} of ${model.parts.length}`,
      `Width ${s.x.toFixed(2)}× · height ${s.y.toFixed(2)}× · depth ${s.z.toFixed(2)}×`);
  }

  function centre() {  // keep the whole sculpture in the middle of the view
    const box = new THREE.Box3().setFromObject(model.group);
    if (!box.isEmpty()) box.getCenter(R.focus);
  }

  function shapeSpec(p) {
    const r = p.obj.rotation, round = (v) => Math.round(v * 1000) / 1000;
    return { type: p.type, pos: p.obj.position.toArray().map(round), scale: (p.pop || p.obj.scale).toArray().map(round),
             rot: [round(r.x), round(r.y), round(r.z)] };
  }

  function remember() {  // for "undo"
    model.history.push(model.parts.map(shapeSpec));
    if (model.history.length > 20) model.history.shift();
  }

  const STRETCH = { taller: [1, 1.25], longer: [1, 1.25], shorter: [1, 0.8], wider: [0, 1.25], thinner: [0, 0.8],
                    narrower: [0, 0.8], deeper: [2, 1.25], flatter: [1, 0.8], bigger: [-1, 1.2], smaller: [-1, 0.83] };
  const MOVES = { up: [0, 0.5, 0], down: [0, -0.5, 0], left: [-0.5, 0, 0], right: [0.5, 0, 0], forward: [0, 0, 0.5], back: [0, 0, -0.5] };

  function sculptAction(op, target) {
    if (model?.kind !== "sculpt") return;
    model.parts.forEach(settle);
    const p = model.active, t = (target || "").toLowerCase();
    if (op === "undo") {
      const last = model.history.pop();
      if (!last) { showInfo("Nothing to undo", ""); return; }
      for (const q of model.parts) dispose(q.obj);
      model.parts = []; model.pickables = []; model.active = null;
      last.forEach((sh) => addShape(sh, true));
      selectShape(model.parts[model.parts.length - 1], true);
      centre();
      beep(520, 0.06);
      return;
    }
    if (op === "add") { remember(); if (!addShape({ type: t })) model.history.pop(); return; }
    if (!p) return;
    if (op === "next") { selectShape(model.parts[(model.parts.indexOf(p) + 1) % model.parts.length]); return; }
    if (op === "select") { const q = model.parts.find((x) => x.type === t); if (q) selectShape(q); return; }
    remember();
    if (op === "remove") {
      if (model.parts.length === 1) { model.history.pop(); showInfo("Last piece", "Add another before removing this one."); return; }
      const i = model.parts.indexOf(p);
      model.parts.splice(i, 1);
      model.pickables.splice(model.pickables.indexOf(p.obj), 1);
      dispose(p.obj);
      selectShape(model.parts[Math.max(0, i - 1)]);
      centre();
      beep(440, 0.08);
      return;
    }
    if (op === "stretch" && STRETCH[t]) {
      const [axis, k] = STRETCH[t], s = p.obj.scale, from = s.clone(), to = s.clone();
      if (axis < 0) to.multiplyScalar(k);
      else to.setComponent(axis, from.getComponent(axis) * k);
      to.set(clamp(to.x, 0.15, 5), clamp(to.y, 0.15, 5), clamp(to.z, 0.15, 5));
      tween(300, (e) => { s.lerpVectors(from, to, ease(e)); sculptInfo(); });
    } else if (op === "move" && MOVES[t]) {
      const from = p.obj.position.clone(), to = from.clone().add(new THREE.Vector3(...MOVES[t]));
      tween(300, (e) => p.obj.position.lerpVectors(from, to, ease(e)), centre);
    } else if (op === "turn") {
      const axis = t === "over" ? "x" : "y", from = p.obj.rotation[axis];
      const to = from + (t === "left" ? -1 : 1) * Math.PI / 4;
      tween(350, (e) => { p.obj.rotation[axis] = from + (to - from) * ease(e); });
    } else { model.history.pop(); return; }
    beep(880, 0.05);
  }

  // Both hands pinching: the gap between them, sideways and up-down, sets the piece's width and height
  function stretchByHands(a, b) {
    const o = model.active.obj, dx = Math.abs(a.cx - b.cx), dy = Math.abs(a.cy - b.cy), MIN = 60;
    if (!hand.stretch) {
      settle(model.active);
      remember();
      hand.stretch = { dx: Math.max(MIN, dx), dy: Math.max(MIN, dy), s: o.scale.clone() };
      beep(700, 0.04);
      return;
    }
    const st = hand.stretch;
    o.scale.x = clamp(st.s.x * Math.max(MIN, dx) / st.dx, 0.15, 5);
    o.scale.y = clamp(st.s.y * Math.max(MIN, dy) / st.dy, 0.15, 5);
    sculptInfo();
  }
  function endStretch() { hand.stretch = null; if (model?.kind === "sculpt") { centre(); beep(990, 0.04); } }


  function buildSolar(group, c, hi, a) {
    const sun = shape(new THREE.SphereGeometry(0.75, 20, 14), a, { fill: 0.35, edges: 0.6, wire: true });
    part(group, sun, "Sun", "A star 109 times wider than Earth. It holds 99.8% of the solar system's mass.", null, a, new THREE.Vector3(0, -1.1, 0));
    model.spins.push([sun, "y", 0.2]);
    const planets = [
      ["Mercury", 1.4, 0.07, 4.1, "Smallest planet and closest to the Sun. A year lasts 88 days."],
      ["Venus", 1.85, 0.12, 1.6, "Hottest planet: thick clouds trap heat at about 465 °C."],
      ["Earth", 2.35, 0.13, 1.0, "Home. The only planet known to have life."],
      ["Mars", 2.8, 0.09, 0.53, "The red planet, with the solar system's tallest volcano."],
      ["Jupiter", 3.7, 0.32, 0.084, "The giant: more than twice the mass of all the other planets combined."],
      ["Saturn", 4.6, 0.27, 0.034, "Famous for its rings of ice and rock."],
      ["Uranus", 5.3, 0.19, 0.012, "An ice giant that spins on its side."],
      ["Neptune", 5.9, 0.18, 0.006, "Windiest planet, with storms over 2,000 km/h."],
    ];
    const orbits = [];
    planets.forEach(([name, r, size, speed, detail], i) => {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.006, r + 0.006, 128), M.glow(c, 0.35));
      ring.rotation.x = -Math.PI / 2;
      group.add(ring);
      const planet = shape(new THREE.SphereGeometry(size, 14, 10), i === 2 ? hi : c, { fill: 0.4, edges: 0.6, wire: true });
      if (name === "Saturn") {
        const rings = new THREE.Mesh(new THREE.RingGeometry(size * 1.4, size * 2.1, 48), M.glow(c, 0.45));
        rings.rotation.x = -Math.PI / 2.4;
        planet.add(rings);
      }
      const p = part(group, planet, name, detail, null, c, new THREE.Vector3(0, size + 0.25, 0));
      orbits.push({ p, ring, r, speed, angle: i * 1.7 });
    });
    ctl.tz = 0.8;
    model.tick = (t, dt, e) => {
      const spread = 1 + e * 0.45;  // pulled apart = orbits spread out, so the inner planets are easier to see
      for (const o of orbits) {
        o.angle += dt * o.speed * 0.6;
        o.p.base.set(Math.cos(o.angle) * o.r * spread, 0, Math.sin(o.angle) * o.r * spread);
        o.ring.scale.setScalar(spread);
      }
    };
  }

  function buildAtom(group, c, hi, a) {
    const nucleus = new THREE.Group(), protons = new THREE.Group(), neutrons = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), M.glow(i % 2 ? c : a, 0.55));
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(0.28 * Math.cbrt(Math.random() + 0.2));
      ball.position.copy(d);
      (i % 2 ? neutrons : protons).add(ball);
    }
    nucleus.add(protons, neutrons);
    group.add(nucleus);
    part(nucleus, protons, "Protons", "Positive particles in the nucleus. Their number decides the element: 6 means carbon.", new THREE.Vector3(-1.4, 0, 0), a, new THREE.Vector3(0, 0.7, 0));
    part(nucleus, neutrons, "Neutrons", "Particles with no charge that help hold the nucleus together.", new THREE.Vector3(1.4, 0, 0), c, new THREE.Vector3(0, 0.7, 0));
    const shells = new THREE.Group();
    const electrons = [];
    [[2.0, 0, 2.2], [2.6, 1.0, 1.6], [3.1, -1.0, 1.2]].forEach(([r, tilt, speed], i) => {
      const orbit = new THREE.Group();
      orbit.rotation.set(tilt, i * 0.8, tilt * 0.5);
      orbit.add(new THREE.Mesh(new THREE.TorusGeometry(r, 0.008, 6, 128), M.glow(c, 0.5)));
      for (let k = 0; k < 2; k++) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), M.glow(hi, 0.95));
        orbit.add(e);
        electrons.push({ e, r, speed, angle: k * Math.PI + i });
      }
      shells.add(orbit);
    });
    part(group, shells, "Electrons", "Tiny negative particles whizzing around the nucleus in shells.", new THREE.Vector3(0, 0, 0), hi, new THREE.Vector3(0, 3.4, 0));
    model.tick = (t, dt, e) => {
      for (const x of electrons) {
        x.angle += dt * x.speed;
        x.e.position.set(Math.cos(x.angle) * x.r, Math.sin(x.angle) * x.r, 0);
      }
      shells.scale.setScalar(1 + e * 0.35);
      nucleus.rotation.y += dt * 0.6;
    };
  }

  function buildDNA(group, c, hi, a) {
    const strandA = new THREE.Group(), strandB = new THREE.Group(), bases = new THREE.Group();
    const steps = 22, colors = [a, hi];
    const ptsA = [], ptsB = [];
    for (let i = 0; i < steps; i++) {
      const y = -3.3 + i * 0.31, ang = i * 0.55;
      const pa = new THREE.Vector3(Math.cos(ang) * 1.1, y, Math.sin(ang) * 1.1);
      const pb = new THREE.Vector3(Math.cos(ang + Math.PI) * 1.1, y, Math.sin(ang + Math.PI) * 1.1);
      ptsA.push(pa); ptsB.push(pb);
      for (const [p, s] of [[pa, strandA], [pb, strandB]]) {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), M.glow(c, 0.8));
        ball.position.copy(p);
        s.add(ball);
      }
      const rung = lineBetween(colors[i % 2], 0.75);
      setLine(rung, pa.clone().multiplyScalar(0.9), pb.clone().multiplyScalar(0.9));
      bases.add(rung);
    }
    strandA.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.CatmullRomCurve3(ptsA).getPoints(200)), M.line(c, 0.8)));
    strandB.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.CatmullRomCurve3(ptsB).getPoints(200)), M.line(c, 0.8)));
    part(group, strandA, "Backbone", "A chain of sugar and phosphate that holds the code in order.", new THREE.Vector3(-1.6, 0, 0), c, new THREE.Vector3(0, 3.8, 0));
    part(group, strandB, "Partner strand", "The matching strand. Each base pairs with its partner: A with T, C with G.", new THREE.Vector3(1.6, 0, 0), c, new THREE.Vector3(0, 3.8, 0));
    part(group, bases, "Base pairs", "The letters of the genetic code. About 3 billion pairs in every human cell.", null, a, new THREE.Vector3(0, -3.9, 0));
    model.spins.push([group, "y", 0.35]);
    model.tick = (t, dt, e) => { for (const r of bases.children) r.material.opacity = 0.75 * (1 - e * 0.8); };
  }

  function buildEngine(group, c, hi, a) {
    const along = (geo) => { geo.rotateZ(Math.PI / 2); return geo; };  // turn shapes to lie along the engine
    const blades = (n, r, color, w = 0.1) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(along(new THREE.CylinderGeometry(r * 0.25, r * 0.25, 0.25, 20)), M.glow(color, 0.4)));
      for (let i = 0; i < n; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.04, r * 0.75, w), M.glow(color, 0.5));
        b.position.y = r * 0.6;
        const holder = new THREE.Group();
        holder.rotation.x = (i / n) * Math.PI * 2;
        b.rotation.y = 0.5;
        holder.add(b);
        g.add(holder);
      }
      return g;
    };
    const fan = blades(18, 1.25, hi, 0.25);
    fan.add(new THREE.Mesh(along(new THREE.ConeGeometry(0.35, 0.6, 20)).rotateZ(Math.PI), M.glow(hi, 0.5)));
    fan.position.x = -2.7;
    part(group, fan, "Fan", "Sucks in huge amounts of air. Most flows around the core and makes most of the thrust.", new THREE.Vector3(-2.2, 0, 0), hi, new THREE.Vector3(0, 1.6, 0));
    const comp = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const stage = blades(14, 0.95 - i * 0.06, c, 0.12);
      stage.position.x = -1.7 + i * 0.22;
      comp.add(stage);
    }
    part(group, comp, "Compressor", "Rows of spinning blades squeeze the air to about 40 times its pressure.", new THREE.Vector3(-1.1, 0, 0), c, new THREE.Vector3(-1, 1.3, 0));
    const burner = shape(along(new THREE.CylinderGeometry(0.7, 0.7, 1.0, 24, 1, true)), a, { fill: 0.25, edges: 0.6 });
    burner.position.x = 0.4;
    const flame = new THREE.Mesh(along(new THREE.CylinderGeometry(0.45, 0.45, 0.9, 20)), M.glow(a, 0.4));
    burner.add(flame);
    part(group, burner, "Combustion chamber", "Fuel is sprayed into the squeezed air and burns at about 2,000 °C.", new THREE.Vector3(0, 0, 0), a, new THREE.Vector3(0, 1.1, 0));
    const turb = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const stage = blades(16, 0.8, a, 0.12);
      stage.position.x = 1.2 + i * 0.25;
      turb.add(stage);
    }
    part(group, turb, "Turbine", "The hot gas spins these blades, which turn the fan and compressor through the shaft.", new THREE.Vector3(1.1, 0, 0), a, new THREE.Vector3(1.4, 1.2, 0));
    const nozzle = shape(along(new THREE.CylinderGeometry(0.45, 0.8, 1.1, 24, 1, true)), c, { fill: 0.12, edges: 0.7 });
    nozzle.position.x = 2.5;
    part(group, nozzle, "Exhaust nozzle", "Narrows to speed up the hot gas as it leaves: the core's push.", new THREE.Vector3(2.2, 0, 0), c, new THREE.Vector3(0, 1.1, 0));
    const shaft = new THREE.Mesh(along(new THREE.CylinderGeometry(0.06, 0.06, 5.6, 10)), M.glow(hi, 0.6));
    part(group, shaft, "Shaft", "Links the turbine at the back to the fan and compressor at the front.", new THREE.Vector3(0, -2.1, 0), hi, new THREE.Vector3(0, -0.4, 0));
    const casing = shape(along(new THREE.CylinderGeometry(1.45, 1.35, 6.2, 36, 4, true)), c, { fill: 0.04, edges: 0.3, wire: true });
    casing.position.x = -0.2;
    part(group, casing, "Casing", "The outer shell. It guides the bypass air and contains a broken blade if one snaps.", new THREE.Vector3(0, 2.6, 0), c, new THREE.Vector3(0, 1.8, 0));
    model.spins.push([fan, "x", 6], [comp, "x", 9], [turb, "x", 12]);
    model.tick = (t) => { flame.material.opacity = 0.3 + Math.random() * 0.25; };
    ctl.tz = 0.95;
  }

  // ================= PANELS: HUD panels blown up full-screen =================
  const api = (path, body) => fetch(`${path}${path.includes("?") ? "&" : "?"}key=${encodeURIComponent(KEY)}`,
    body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});

  function card(html, cls = "", say = "") {
    return `<div class="hc ${cls}"${say ? ` data-say="${esc(say)}"` : ""}>${html}</div>`;
  }

  async function buildPanel(name) {
    model = { kind: "panel", update: null };
    el.sheet.innerHTML = `<div class="hc wide"><p class="dim">Loading...</p></div>`;
    let html = "";
    try {
      if (name === "weather") {
        const w = await (await api("/api/weather")).json();
        const u = w.units.temp;
        html = card(`<small>${esc(w.location.name)}</small><div class="big">${w.current.temp}${u}</div><b>${esc(w.current.text)}</b>
          <p>Feels like ${w.current.feels}${u} · Humidity ${w.current.humidity}% · Wind ${w.current.wind} ${w.units.wind}</p>`, "wide hero");
        for (const d of w.daily) {
          html += card(`<small>${DAY(d.date)}</small><div class="mid">${d.high}${u}</div><p>Low ${d.low}${u}</p><b>${esc(d.text)}</b><p>Rain ${d.rain ?? 0}%</p>`);
        }
      } else if (name === "news") {
        const { items } = await (await api("/api/news")).json();
        html = items.slice(0, 12).map((n) => card(`<small>${esc(n.source)}</small><b>${esc(n.title)}</b>`, "news",
          `Tell me more about this news story: "${n.title}"`)).join("") || card("<p>No headlines right now.</p>", "wide");
      } else if (name === "agenda") {
        const data = await (await api("/api/calendar")).json();
        if (!data.connected) html = card(`<b>Google Calendar isn't connected.</b><p>On the PC, run jarvis.bat --connect-google</p>`, "wide");
        else {
          html = data.events.map((e) => {
            const s = e.all_day ? null : new Date(e.start);
            return card(`<small>${e.all_day ? "ALL DAY" : `${s.toLocaleDateString([], { weekday: "short" }).toUpperCase()} ${hhmm(s)}`}</small>
              <b>${esc(e.title)}</b>${e.location ? `<p>${esc(e.location)}</p>` : ""}`);
          }).join("") || card("<b>Nothing scheduled today or tomorrow.</b>", "wide");
        }
      } else if (name === "system") {
        const s = await (await api("/api/stats")).json();
        const g = (label, v) => card(`<small>${label}</small><div class="big">${Math.round(v)}%</div><div class="bar"><i style="width:${v}%"></i></div>`);
        html = g("CPU", s.cpu) + g("MEMORY", s.ram) + g("DISK", s.disk) +
          (s.battery != null ? g(s.charging ? "BATTERY · CHARGING" : "BATTERY", s.battery) : "") +
          card(`<small>UPTIME</small><div class="mid">${esc(String(s.uptime))}</div><p>${s.processes} processes</p>`) +
          card(`<small>API SPEND</small><div class="mid">$${s.spend.today.toFixed(2)}</div><p>today · $${s.spend.month.toFixed(2)} this month</p>`);
      } else if (name === "spotify") {
        const { text } = await (await api("/api/holo/panel?name=spotify")).json();
        html = card(`<small>NOW PLAYING</small><div class="mid">${esc(text.replace(/\s*\(.*\)\.?$/, ""))}</div>`, "wide hero") +
          card(`<div class="mid">⏮</div><p>Previous</p>`, "btn", "previous song") +
          card(`<div class="mid">⏯</div><p>Play / pause</p>`, "btn", "pause") +
          card(`<div class="mid">⏭</div><p>Next</p>`, "btn", "next song");
      } else if (name === "situation") {
        const { items } = await (await api("/api/holo/panel?name=situation")).json();
        html = items.map((i) => card(`<small>${esc(i.name.toUpperCase())}</small><div class="mid">${esc(i.level.toUpperCase())}</div>
          <p>${esc(i.detail)}</p>`, `sit lvl-${i.level}`)).join("") || card("<b>All quiet, sir.</b>", "wide");
      } else if (name === "reminders") {
        const { items } = await (await api("/api/holo/panel?name=reminders")).json();
        html = items.map((r) => card(`<small>${new Date(r.due).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }).toUpperCase()}</small>
          <b>${esc(r.message)}</b>${r.important ? "<p>IMPORTANT</p>" : ""}`)).join("") || card("<b>No reminders set.</b>", "wide");
      }
    } catch {
      html = card("<b>Couldn't load this panel.</b><p>Is Jarvis running on the PC?</p>", "wide");
    }
    if (!isOpen || current?.subject !== name) return;
    el.sheet.innerHTML = html;
    const cards = [...el.sheet.children];
    cards.forEach((c, i) => { c.style.setProperty("--i", i); c.style.setProperty("--n", cards.length); c.style.animationDelay = `${i * 45}ms`; });
    for (const c of el.sheet.querySelectorAll("[data-say]")) {
      c.onclick = () => {
        submit(c.dataset.say);
        beep(1000, 0.05);
        if (name === "spotify") setTimeout(() => isOpen && current?.subject === "spotify" && buildPanel("spotify"), 1800);
      };
    }
  }

  // ================= SCAN: what the desk scanner saw =================
  function buildScan(image) {
    model = { kind: "scan", result: null };
    el.title.textContent = "Scanning";
    el.sheet.innerHTML = `<div class="hc wide scan">
      <div class="scan-photo">${image ? `<img alt="Desk camera photo" src="${image}">` : ""}<i class="scan-line"></i>
        <div class="reticle"><i></i><i></i><i></i><i></i><span></span></div></div>
      <div class="scan-result"><small>IDENTIFYING</small><h3>...</h3><p class="what"></p><dl></dl><p class="tip"></p></div></div>`;
    showBusy("SCANNING OBJECT");
    if (typeof sfx !== "undefined") sfx.scan(); else beep(300, 0.3);
  }

  // Target lock: brackets close in on where the object is, with its name and how sure Jarvis is
  function lockOn(r) {
    const ret = el.sheet.querySelector(".reticle");
    if (!ret) return;
    const nothing = /^(nothing|scan failed)/i.test(r.name || "");
    const b = Array.isArray(r.box) && r.box.length === 4 && r.box[2] > r.box[0] && r.box[3] > r.box[1]
      ? r.box.map((v) => Math.max(0, Math.min(1000, v)) / 10) : [30, 25, 70, 75];
    Object.assign(ret.style, { left: `${b[0]}%`, top: `${b[1]}%`, width: `${b[2] - b[0]}%`, height: `${b[3] - b[1]}%` });
    const conf = r.confidence ? ` · ${r.confidence.toUpperCase()} CONFIDENCE` : "";
    ret.querySelector("span").textContent = nothing ? "NO TARGET" : `${r.name}${conf}`;
    ret.classList.add(nothing ? "miss" : "locked");
    if (!nothing && typeof sfx !== "undefined") sfx.lock();
  }

  function fillScan(r) {
    if (!isOpen || model?.kind !== "scan") return;
    model.result = r;
    showBusy("");
    const box = el.sheet.querySelector(".scan");
    box.classList.add("done");
    el.title.textContent = r.name;
    box.querySelector("small").textContent = r.name.toLowerCase().startsWith("nothing") || r.name === "Scan failed" ? "NO MATCH" : "IDENTIFIED";
    box.querySelector("h3").textContent = r.name;
    box.querySelector(".what").textContent = r.what || "";
    box.querySelector("dl").innerHTML = (r.details || []).map((d) => `<div><dt>${esc(d.label)}</dt><dd>${esc(d.value)}</dd></div>`).join("");
    box.querySelector(".tip").textContent = r.tip || "";
    lockOn(r);
    beep(990, 0.08); setTimeout(() => beep(1320, 0.1), 90);
  }

  // ================= actions (from hands, mouse and voice) =================
  function expand(target) {
    if (!isOpen) return false;
    if (model?.kind === "topic") {
      let node = model.selected;
      if (target) {
        const t = target.toLowerCase();
        node = model.nodes.find((n) => n.name.toLowerCase() === t) || model.nodes.find((n) => n.name.toLowerCase().includes(t) || t.includes(n.name.toLowerCase())) || node;
        if (node !== model.selected) select(node);
      }
      expandNode(node);
    } else if (model?.kind === "object") {
      if (target) {
        const t = target.toLowerCase(), p = model.parts.find((x) => x.name.toLowerCase().includes(t) || t.includes(x.name.toLowerCase()));
        if (p) { toggleExplode(1); selectPart(p); return true; }
      }
      toggleExplode();
    } else if (model?.kind === "panel") {
      el.sheet.classList.toggle("spread");
      beep(880, 0.08);
    } else if (model?.kind === "sculpt") {
      sculptAction(target ? "select" : "next", target);
    } else if (model?.kind === "scan") {  // break the scanned object down into a 3D map of its parts
      const name = model.result?.name;
      if (name && !/^(nothing|scan failed)/i.test(name)) open("topic", name);
    }
    return true;
  }

  function collapse() {
    if (model?.kind === "topic") collapseNode(model.selected);
    else if (model?.kind === "object") toggleExplode(0);
    else if (model?.kind === "panel") el.sheet.classList.remove("spread");
  }

  // A pick (pinch or click) at a screen point
  function tap(x, y) {
    const hit = document.elementFromPoint(x, y);
    if (isOpen) {
      const button = hit?.closest?.("#holo button, #holo [data-say], #holo-bin");
      if (button) { button.click(); return; }
      const item = pick(x, y);
      if (!item) return;
      if (model.kind === "topic") {
        if (item === model.selected) expandNode(item);
        else select(item);
      } else if (model.kind === "object") selectPart(item);
      else if (model.kind === "sculpt") selectShape(item);
      return;
    }
    // On the normal HUD (or the desk's PIN / CLEAR / DRAW buttons): press buttons, or open a panel as a hologram
    const target = hit?.closest?.("button, a, input, [data-say]");
    if (!target && labels.on) { const b = labelAt(x, y); if (b) { cropToDesk(b); beep(1000, 0.04); return; } }
    if (target) { target.click(); beep(1000, 0.04); return; }
    const panel = panelAt(hit);
    if (panel) openPanel(panel);
  }

  const CARD_PANELS = { weather: "weather", agenda: "agenda", system: "system" };
  function panelAt(node) {
    if (node?.closest?.(".ticker")) return "news";
    const c = node?.closest?.("[data-card]");
    return c ? CARD_PANELS[c.dataset.card] || null : null;
  }

  function openPanel(name) { open("panel", name); }

  // ---------- mouse and touch ----------
  let drag = null;
  function setupPointer() {
    const box = el.box, pts = new Map();
    box.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, [data-say]")) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [p, q] = [...pts.values()];
        drag = { pinch: Math.hypot(p.x - q.x, p.y - q.y), z: ctl.tz };
      } else drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
      box.setPointerCapture(e.pointerId);
    });
    box.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId) || !drag) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (drag.pinch && pts.size === 2) {
        const [p, q] = [...pts.values()];
        zoomTo(drag.z * Math.hypot(p.x - q.x, p.y - q.y) / drag.pinch);
        return;
      }
      if (drag.pinch) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true;
      if (drag.moved) { rotateBy(dx * 0.008, dy * 0.006); armBin(overBin(e.clientX, e.clientY)); }
    });
    const end = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (drag && !drag.pinch && !drag.moved && e.type === "pointerup") tap(e.clientX, e.clientY);
      else if (drag && !drag.pinch && drag.moved && e.type === "pointerup" && overBin(e.clientX, e.clientY)) trashHolo();
      armBin(false);
      if (!pts.size) drag = null;
    };
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
    box.addEventListener("dblclick", (e) => { if (!e.target.closest("button, [data-say]")) expand(); });
    box.addEventListener("wheel", (e) => { e.preventDefault(); zoomTo(ctl.tz * Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
    addEventListener("keydown", (e) => {
      if (!isOpen || e.target.closest?.("input, textarea")) return;
      if (e.key === "Escape") close();
      else if (e.key === "e" || e.key === " ") { e.preventDefault(); expand(); }
    });
  }

  // ================= HANDS: webcam hand tracking =================
  const hand = { on: false, starting: false, landmarker: null, stream: null, lastRun: 0, lastTime: -1,
                 slots: [null, null], history: [], cooldown: 0, lastClap: 0, hover: null };
  const handsWanted = () => store.get("jarvis-gestures") === "on";
  const lowPowerOn = () => typeof lowPower !== "undefined" && lowPower;  // Low Power Mode (hud.js)
  const canTrackHands = () => !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

  async function startHands() {
    build();
    if (hand.on || hand.starting || !canTrackHands()) return;
    hand.starting = true;
    hand.cancelled = false;
    try {
      // 640x480 is plenty for the tracker (it shrinks every frame to ~224px anyway); asking for a high frame rate is
      // what makes the cursor keep up with your hand
      hand.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        width: { ideal: deskWanted() ? 1280 : 640 }, height: { ideal: deskWanted() ? 720 : 480 },
        frameRate: { ideal: 60 }, facingMode: "user" } });
      applyDesk();
      el.video.srcObject = hand.stream;
      await el.video.play();
      el.cam.hidden = false;
      el.cam.classList.add("loading");
      if (!hand.landmarker) {
        const vision = await import(`${MP}/vision_bundle.mjs`);
        const files = await vision.FilesetResolver.forVisionTasks(`${MP}/wasm`);
        hand.vision = vision; hand.files = files;  // (the live labels' object detector reuses these)
        const make = (delegate) => vision.HandLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: HAND_MODEL, delegate }, runningMode: "VIDEO", numHands: 2,
          // 0.7 to find a new hand keeps "ghost hands" in a busy room away; 0.5 to keep one lets a fast, blurry hand
          // stay tracked instead of being dropped and re-found (idea from the barehands project)
          minHandDetectionConfidence: 0.7, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
        });
        hand.landmarker = await make("GPU").catch(() => make("CPU"));
      }
      if (hand.cancelled) return;  // turned off while loading
      el.cam.classList.remove("loading");
      hand.on = true;
      send({ type: "camera_busy", busy: true });  // presence (jarvis/presence.py) waits for the camera
      updateGestureButton();
      scheduleDetect();
      if (!hand.drawing) { hand.drawing = true; requestAnimationFrame(drawCursors); }
      syncClapEar();
    } catch (e) {
      if (hand.cancelled) return;
      addActivity(`Hand control couldn't start: ${e.name === "NotAllowedError" ? "camera permission was denied" : e.message || e}`, true);
      stopHands();
    } finally {
      hand.starting = false;
    }
  }

  function stopHands() {
    hand.cancelled = hand.starting;
    hand.on = false;
    send({ type: "camera_busy", busy: false });
    hand.stream?.getTracks().forEach((t) => t.stop());
    hand.stream = null;
    if (el) {
      el.cam.hidden = true;
      el.video.srcObject = null;
      for (const c of el.cursors) c.classList.remove("show");
    }
    setHover(null);
    hand.slots = [null, null];
    updateGestureButton();
    syncClapEar();
  }

  // Look for hands once per NEW camera frame (requestVideoFrameCallback), not on a fixed timer: no wasted work on
  // repeated frames and no waiting for the next timer tick. Low Power Mode checks ~15 times a second.
  function scheduleDetect() {
    if (!hand.on) return;
    const v = el.video;
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(detect);
    else requestAnimationFrame(detect);
  }
  function detect() {
    if (!hand.on) return;
    scheduleDetect();
    const now = performance.now(), v = el.video;
    if (v.readyState < 2 || v.currentTime === hand.lastTime) return;
    // Hand tracking is the expensive part (much more than showing the camera). So: with no hand in view for a
    // couple of seconds it only looks about 7 times a second, and goes back to full speed as soon as one appears.
    const resting = now - (hand.lastSeen || 0) > 2000;
    const gap = lowPowerOn() ? 66 : resting ? 140 : 0;
    if (gap && now - hand.lastRun < gap) return;
    hand.lastRun = now;
    hand.lastTime = v.currentTime;
    let res;
    try { res = hand.landmarker.detectForVideo(trackingFrame(v), now); } catch { return; }
    if (res.landmarks?.length) hand.lastSeen = now;
    coach(v, res.landmarks || [], now);
    presenceFrame(v, now);
    detectLabels(v, now);
    track(res.landmarks || [], now);
    drawCam(res.landmarks || []);
    drawDeskHands(res.landmarks || []);
  }

  // ---- live labels on the holodesk ("show labels"): everyday objects in the camera view get a label ----
  // Google's MediaPipe object detector (Apache-2.0, ~4.6 MB, runs in the browser like the hand tracker) looks at
  // the camera about 2-3 times a second while the holodesk is on. People aren't labelled. Pinch a label (or click
  // it) to drop a close-up of that thing onto the desk as a glass card. Off by default; "hide labels" stops it.
  const OBJECT_MODEL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite";
  const labels = { on: store.get("jarvis-labels") === "on", detector: null, loading: false, at: 0, boxes: [], cv: null, ctx: null };
  function labelsCanvas() {
    if (labels.cv) return labels.cv;
    labels.cv = document.createElement("canvas");
    labels.cv.id = "desk-labels";
    document.body.appendChild(labels.cv);
    labels.ctx = labels.cv.getContext("2d");
    const size = () => {
      const r = devicePixelRatio || 1;
      labels.cv.width = innerWidth * r; labels.cv.height = innerHeight * r;
      labels.ctx.setTransform(r, 0, 0, r, 0, 0);
    };
    addEventListener("resize", size); size();
    return labels.cv;
  }
  async function loadDetector() {
    if (labels.detector || labels.loading || !hand.vision) return;
    labels.loading = true;
    const make = (delegate) => hand.vision.ObjectDetector.createFromOptions(hand.files, {
      baseOptions: { modelAssetPath: OBJECT_MODEL, delegate }, runningMode: "VIDEO", maxResults: 8, scoreThreshold: 0.42 });
    // On the CPU: at 2-3 looks a second it's light, and it leaves the graphics chip to the hand tracker
    try { labels.detector = await make("CPU"); }
    catch (e) { addActivity(`Live labels couldn't start: ${e.message || e}`, true); labels.on = false; }
    labels.loading = false;
  }
  function setLabels(on) {
    labels.on = on;
    store.set("jarvis-labels", on ? "on" : "off");
    if (!on) { labels.boxes = []; labels.ctx?.clearRect(0, 0, innerWidth, innerHeight); }
    document.body.classList.toggle("labels-on", on);
    beep(on ? 990 : 520, 0.05);
  }
  function detectLabels(v, now) {
    if (!labels.on || !document.body.classList.contains("holodesk") || lowPowerOn()) return;
    if (!labels.detector) { loadDetector(); return; }
    if (now - labels.at < 380) return;
    labels.at = now;
    const frame = v, fw = v.videoWidth, fh = v.videoHeight;  // (only 2-3 times a second, so the full frame is fine)
    let res;
    try { res = labels.detector.detectForVideo(frame, now); labels.err = null; } catch (e) { labels.err = String(e.message || e); return; }
    labels.boxes = (res.detections || []).filter((d) => d.categories[0].categoryName !== "person").slice(0, 6).map((d) => {
      const b = d.boundingBox, c = d.categories[0];
      // camera pixels -> mirrored 0-1 -> screen (same mapping as the hands)
      const p1 = toScreen({ x: 1 - (b.originX + b.width) / fw, y: b.originY / fh });
      const p2 = toScreen({ x: 1 - b.originX / fw, y: (b.originY + b.height) / fh });
      return { x: p1.x, y: p1.y, w: p2.x - p1.x, h: p2.y - p1.y, name: c.categoryName, score: c.score,
               src: { x: b.originX / fw, y: b.originY / fh, w: b.width / fw, h: b.height / fh } };
    });
    drawLabels();
  }
  function drawLabels() {
    labelsCanvas();
    const ctx = labels.ctx;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.lineWidth = 2; ctx.strokeStyle = "rgba(255, 255, 255, 0.9)"; ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)"; ctx.shadowBlur = 4;
    ctx.font = "600 11px Rajdhani, Orbitron, sans-serif";
    for (const b of labels.boxes) {
      const k = Math.min(18, b.w / 4, b.h / 4);  // corner brackets, like a target lock
      ctx.beginPath();
      for (const [x, y, dx, dy] of [[b.x, b.y, 1, 1], [b.x + b.w, b.y, -1, 1], [b.x, b.y + b.h, 1, -1], [b.x + b.w, b.y + b.h, -1, -1]]) {
        ctx.moveTo(x + dx * k, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * k);
      }
      ctx.stroke();
      ctx.fillText(`${b.name.toUpperCase()}  ${Math.round(b.score * 100)}%`, b.x + 4, Math.max(12, b.y - 6));
    }
    ctx.shadowBlur = 0;
  }
  document.body.classList.toggle("labels-on", labels.on);
  // A click on a label (anywhere that isn't a button, a card, a hologram or the bars) drops it on the desk
  addEventListener("click", (e) => {
    if (!labels.on || !document.body.classList.contains("holodesk")) return;
    if (e.target.closest?.("button, a, input, textarea, .holo-img, #holo, .console, .topbar, .modal")) return;
    const b = labelAt(e.clientX, e.clientY);
    if (b) cropToDesk(b);
  });
  function labelAt(x, y) {
    return labels.boxes.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || null;
  }
  // A close-up of a labelled thing, as a glass card on the desk (from the camera picture, so nothing leaves the PC)
  function cropToDesk(b) {
    const v = el.video, W = v.videoWidth, H = v.videoHeight;
    if (!W) return;
    const pad = 0.15, sx = Math.max(0, (b.src.x - b.src.w * pad) * W), sy = Math.max(0, (b.src.y - b.src.h * pad) * H);
    const sw = Math.min(W - sx, b.src.w * (1 + 2 * pad) * W), sh = Math.min(H - sy, b.src.h * (1 + 2 * pad) * H);
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(sw), height: Math.round(sh) });
    const g = c.getContext("2d");
    g.translate(c.width, 0); g.scale(-1, 1);  // mirrored, like the camera view
    g.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    showImages([{ src: c.toDataURL("image/jpeg", 0.9), title: b.name, credit: "camera" }], false, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  }

  // ---- presence: while hand tracking has the webcam, Jarvis's presence check gets a small picture every 2 s ----
  let presenceOn = false, presenceAt = 0, presenceCv = null;
  function presenceFrame(v, now) {
    if (!presenceOn || now - presenceAt < 2000 || !isMainScreen()) return;
    presenceAt = now;
    presenceCv ||= Object.assign(document.createElement("canvas"), { width: 320, height: 240 });
    presenceCv.getContext("2d").drawImage(v, 0, 0, 320, 240);
    send({ type: "face_frame", jpeg: presenceCv.toDataURL("image/jpeg", 0.7).split(",")[1] });
  }

  // ---- camera coaching: tracking works best in good light with your hands 40-80 cm away ----
  // Every few seconds Jarvis checks how bright the camera picture is and how big your hands look, and if it's
  // consistently too dark, or your hands are too near or too far, says so once (then not again for a while).
  const coachState = { at: 0, dark: 0, small: 0, big: 0, said: {}, cv: null };
  function coach(v, landmarks, now) {
    if (now - coachState.at < 3000) return;
    coachState.at = now;
    try {
      coachState.cv ||= Object.assign(document.createElement("canvas"), { width: 32, height: 18 });
      const c = coachState.cv.getContext("2d", { willReadFrequently: true });
      c.drawImage(v, 0, 0, 32, 18);
      const d = c.getImageData(0, 0, 32, 18).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      coachState.dark = sum / (d.length / 4) < 55 ? coachState.dark + 1 : 0;
    } catch {}
    const sizes = landmarks.map((lm) => Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y));
    const size = sizes.length ? Math.max(...sizes) : null;
    coachState.small = size !== null && size < 0.09 ? coachState.small + 1 : size === null ? coachState.small : 0;
    coachState.big = size !== null && size > 0.36 ? coachState.big + 1 : size === null ? coachState.big : 0;
    const say = (key, text) => {
      if (now - (coachState.said[key] || -1e9) < 120000) return;
      coachState.said[key] = now;
      deskToast(text, true);
    };
    if (coachState.dark >= 3) say("dark", "A BIT DARK FOR HAND TRACKING: LIGHT YOUR FACE AND HANDS FROM THE FRONT");
    else if (coachState.small >= 3) say("small", "COME A LITTLE CLOSER TO THE CAMERA");
    else if (coachState.big >= 3) say("big", "SIT BACK A LITTLE FROM THE CAMERA");
  }

  // The tracker only needs a small picture (it shrinks it to about 200 pixels inside anyway). On the holodesk the
  // camera runs at 1280x720 for a sharp background, so it gets a 640-wide copy: less to copy around each frame.
  function trackingFrame(v) {
    if (v.videoWidth <= 640) return v;
    const w = 640, h = Math.round(640 * v.videoHeight / v.videoWidth);
    if (!hand.small) { hand.small = document.createElement("canvas"); hand.smallCtx = hand.small.getContext("2d", { alpha: false }); }
    if (hand.small.width !== w || hand.small.height !== h) { hand.small.width = w; hand.small.height = h; }
    hand.smallCtx.drawImage(v, 0, 0, w, h);
    return hand.small;
  }

  // The cursors are drawn every screen refresh (60-144 times a second), gliding towards where the filtered hand
  // is heading, so they move smoothly between camera frames instead of jumping 30 times a second
  function drawCursors(t) {
    if (!hand.on) { hand.drawing = false; return; }
    requestAnimationFrame(drawCursors);
    const dt = Math.min(0.05, (t - (hand.lastDraw || t)) / 1000);
    hand.lastDraw = t;
    hand.slots.forEach((s, i) => {
      const c = el.cursors[i];
      if (!s || s.cx == null) return;
      const lead = 0.035;  // aim slightly ahead along the hand's motion, to hide the camera's own delay
      const tx = s.cx + clamp(s.vx * lead, -60, 60), ty = s.cy + clamp(s.vy * lead, -60, 60);
      if (s.dx == null) { s.dx = tx; s.dy = ty; }
      const k = 1 - Math.exp(-dt * 28);
      s.dx += (tx - s.dx) * k;
      s.dy += (ty - s.dy) * k;
      c.style.transform = `translate3d(${s.dx.toFixed(1)}px, ${s.dy.toFixed(1)}px, 0)`;
    });
  }

  // One Euro filter (Casiez et al.): heavy smoothing when the hand is nearly still (no jitter), light smoothing when
  // it moves fast (no lag). Works in pixels.
  function euro(prev, x, dt, minCut = 1.4, beta = 0.006) {
    const alpha = (cut) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1); };
    if (!prev) return { x, d: 0 };
    const d = prev.d + alpha(1.0) * ((x - prev.x) / dt - prev.d);
    const cut = minCut + beta * Math.abs(d);
    return { x: prev.x + alpha(cut) * (x - prev.x), d };
  }

  // Measurements of one hand. Camera x is mirrored so moving your hand right moves the cursor right.
  function measure(lm) {
    const d = (a, b) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
    const size = d(0, 9) || 0.1;
    const ext = (tip, pip) => d(0, tip) > d(0, pip) * 1.12;
    return {
      size,
      pinchD: d(4, 8) / size,
      open: ext(8, 6) && ext(12, 10) && ext(16, 14) && ext(20, 18),
      pointing: ext(8, 6) && !ext(12, 10) && !ext(16, 14) && !ext(20, 18),  // one finger out: draws in draw mode
      fist: !ext(8, 6) && !ext(12, 10) && !ext(16, 14) && !ext(20, 18),
      tip: { x: 1 - lm[8].x, y: lm[8].y },
      wrist: { x: 1 - lm[0].x, y: lm[0].y },
      palm: { x: 1 - (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3 },
      point: { x: 1 - (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 },
    };
  }

  // Keep each hand in the same slot from frame to frame (the tracker doesn't keep them in order)
  function assign(found) {
    const slots = [null, null], used = new Set();
    for (let s = 0; s < 2; s++) {
      const prev = hand.slots[s];
      if (!prev) continue;
      let best = -1, bestD = 0.25;
      found.forEach((f, i) => {
        if (used.has(i)) return;
        const dd = Math.hypot(f.wrist.x - prev.m.wrist.x, f.wrist.y - prev.m.wrist.y);
        if (dd < bestD) { best = i; bestD = dd; }
      });
      if (best >= 0) { used.add(best); slots[s] = { ...prev, m: found[best] }; }
    }
    found.forEach((f, i) => {
      if (used.has(i)) return;
      const s = slots[0] ? 1 : 0;
      if (!slots[s]) slots[s] = { m: f, since: performance.now(), pinch: false, cx: null, cy: null, trail: [] };
    });
    if (!slots[0] && slots[1]) { slots[0] = slots[1]; slots[1] = null; }
    return slots;
  }

  function toScreen(p) {
    if (document.body.classList.contains("holodesk")) {  // match the full-screen video (object-fit: cover)
      const vw = el.video.videoWidth || 1280, vh = el.video.videoHeight || 720;
      const k = Math.max(innerWidth / vw, innerHeight / vh), w = vw * k, h = vh * k;
      return { x: clamp(p.x * w - (w - innerWidth) / 2, 0, innerWidth), y: clamp(p.y * h - (h - innerHeight) / 2, 0, innerHeight) };
    }
    return { x: clamp((p.x - 0.12) / 0.76, 0, 1) * innerWidth, y: clamp((p.y - 0.1) / 0.7, 0, 1) * innerHeight };
  }

  function track(landmarks, now) {
    const found = landmarks.map(measure);
    const before = hand.slots.filter(Boolean).length;
    const slots = hand.slots = assign(found);
    const count = slots.filter(Boolean).length;

    // Cursors, smoothed (more smoothing when the hand is still, less when it moves fast)
    slots.forEach((s, i) => {
      const c = el.cursors[i];
      if (!s) { c.classList.remove("show"); return; }
      const target = toScreen(s.m.point);
      const dt = clamp((now - (s.t || now - 33)) / 1000, 0.008, 0.1);
      s.t = now;
      s.fx = euro(s.fx, target.x, dt);
      s.fy = euro(s.fy, target.y, dt);
      s.cx = s.fx.x; s.cy = s.fy.x;
      s.vx = s.fx.d; s.vy = s.fy.d;
      const speed = Math.hypot(s.vx, s.vy) / innerWidth;  // screen widths per second
      const wasPinch = s.pinch;
      s.pinch = wasPinch ? s.m.pinchD < 0.5 : s.m.pinchD < 0.32;  // hysteresis, so it doesn't flicker
      if (s.pinch && !wasPinch) {
        s.pinchStart = { t: now, x: s.cx, y: s.cy, lx: s.cx, ly: s.cy };
        s.dragging = false;
        // A "pinch" that appears while the hand is sweeping fast is usually motion blur, not a real pinch: it
        // does nothing until the hand slows down (then it counts from there)
        s.ghost = speed > 1.6;
        s.pinchStart.grab = s.ghost ? null : imageAt(s.cx, s.cy);
      } else if (s.pinch && s.ghost && speed < 0.5) {
        s.ghost = false;
        s.pinchStart = { t: now, x: s.cx, y: s.cy, lx: s.cx, ly: s.cy, grab: imageAt(s.cx, s.cy) };
      }
      s.ghostRelease = !s.pinch && wasPinch && s.ghost;
      (s.vh ||= []).push({ t: now, vx: s.vx, vy: s.vy });
      while (s.vh.length && now - s.vh[0].t > 200) s.vh.shift();
      if (!s.pinch) s.ghost = false;
      s.wasPinch = wasPinch;
      c.classList.add("show");
      c.classList.toggle("pinch", s.pinch);
      s.trail.push({ t: now, x: s.m.palm.x, open: s.m.open && !s.pinch });
      while (s.trail.length && now - s.trail[0].t > 300) s.trail.shift();
    });

    const a = slots[0], b = slots[1];

    // Drawing comes first: the pointing hand draws even when the other hand is in view too
    // (not while a hand is carrying a picture, so letting go of it is never missed)
    const carrying = (a && a.pinchStart?.grab) || (b && b.pinchStart?.grab);
    const drawer = [a, b].find((h) => h && h.m.pointing && !h.pinch) || a;
    if (!carrying && drawer && inkHand(drawer, now)) { setHover(null); return; }

    // Two hands
    if (a && b) {
      const size = (a.m.size + b.m.size) / 2;
      const apart = Math.hypot(a.m.palm.x - b.m.palm.x, a.m.palm.y - b.m.palm.y) / size;
      hand.history.push({ t: now, apart, open: a.m.open && b.m.open });
      while (hand.history.length && now - hand.history[0].t > 900) hand.history.shift();
      const held = (a.pinch && a.pinchStart?.grab) || (b.pinch && b.pinchStart?.grab);
      if (a.pinch && b.pinch && held && imgs.includes(held)) {  // both hands pinching a picture: stretch it
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        if (hand.imgZoom?.it !== held) { hand.imgZoom = { it: held, d, s: held.s }; liftImg(held); }
        else { held.s = clamp(hand.imgZoom.s * d / Math.max(30, hand.imgZoom.d), 0.3, 4); placeImg(held); }
        a.dragging = b.dragging = true;
        return;
      }
      if (hand.imgZoom) { dropImg(hand.imgZoom.it); hand.imgZoom = null; }
      if (a.pinch && b.pinch && model?.kind === "sculpt" && model.active) {  // sculpting: pull to stretch the piece
        stretchByHands(a, b);
        return;
      }
      if (a.pinch && b.pinch) {  // both hands pinching: stretch to zoom
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        if (!hand.zoom) hand.zoom = { d, z: ctl.tz };
        else if (isOpen) zoomTo(hand.zoom.z * d / Math.max(30, hand.zoom.d));
        return;
      }
      hand.zoom = null;
      if (hand.stretch) endStretch();
      // Clap: hands were apart a moment ago and have just met
      const wasApart = hand.history.some((h) => now - h.t < 500 && h.apart > 2.4);
      if (apart < 1.1 && wasApart) return gesture("clap");
      // Spread: both open hands start close together and pull apart
      const wasTogether = hand.history.some((h) => now - h.t < 800 && h.apart < 1.8 && h.open);
      if (apart > 3.8 && a.m.open && b.m.open && wasTogether) return gesture("spread");
      return;
    }
    hand.zoom = null;
    if (hand.imgZoom) { dropImg(hand.imgZoom.it); hand.imgZoom = null; }
    if (hand.stretch) endStretch();
    // Two hands that were closing in fast merged into one blob: that was a clap too
    if (before === 2 && count === 1) {
      const recent = hand.history.filter((h) => now - h.t < 250);
      if (recent.length >= 2 && recent[recent.length - 1].apart < 1.7 && recent[0].apart > recent[recent.length - 1].apart + 0.4) return gesture("clap");
    }
    hand.history = [];
    if (!a) { setHover(null); if (ink.cur) penUp(); return; }
    const onDesk = document.body.classList.contains("holodesk");
    if (onDesk && poseShortcuts(a, now)) { setHover(null); return; }

    // One hand: hover, pinch to tap, pinch and drag to rotate, flick to dismiss
    const hit = document.elementFromPoint(a.cx, a.cy);
    const overImg = hit?.closest?.(".holo-img");
    setHover(overImg || (isOpen ? null : panelAt(hit) ? hit.closest("[data-card], .ticker") : null));
    if (a.pinchStart?.grab && !imgs.includes(a.pinchStart.grab)) a.pinchStart.grab = null;  // closed meanwhile
    if (a.pinch && a.pinchStart && !a.ghost && a.pinchStart.grab) {  // carrying a picture
      const p = a.pinchStart, it = p.grab;
      if (!a.dragging && Math.hypot(a.cx - p.x, a.cy - p.y) > innerWidth * 0.015) { a.dragging = true; liftImg(it); }
      if (a.dragging) { it.x += a.cx - p.lx; it.y += a.cy - p.ly; placeImg(it); armBin(overBin(a.cx, a.cy)); }
      p.lx = a.cx; p.ly = a.cy;
      return;
    }
    if (!a.pinch && a.wasPinch && a.pinchStart?.grab) {
      const it = a.pinchStart.grab;
      a.pinchStart = null;
      dropImg(it);
      if (a.ghostRelease) return;
      if (a.dragging && overBin(a.cx, a.cy)) { trashImg(it); return; }
      const peak = (a.vh || []).reduce((m, v) => (Math.hypot(v.vx, v.vy) > Math.hypot(m.vx, m.vy) ? v : m), { vx: 0, vy: 0 });
      if (!a.dragging) togglePresent(it);
      else if (Math.hypot(peak.vx, peak.vy) > innerWidth * 1.3) throwImg(it, peak.vx, peak.vy);
      return;
    }
    if (a.pinch && a.pinchStart && !a.ghost) {
      const p = a.pinchStart;
      if (!a.dragging && Math.hypot(a.cx - p.x, a.cy - p.y) > innerWidth * 0.03) a.dragging = true;
      if (a.dragging && isOpen) { rotateBy((a.cx - p.lx) * 0.009, (a.cy - p.ly) * 0.007); armBin(overBin(a.cx, a.cy)); }
      p.lx = a.cx; p.ly = a.cy;
    }
    if (!a.pinch && a.wasPinch && a.pinchStart) {
      if (!a.dragging && !a.ghostRelease && now - a.pinchStart.t < 700) tap(a.pinchStart.x, a.pinchStart.y);
      else if (a.dragging && isOpen && !a.ghostRelease && overBin(a.cx, a.cy)) trashHolo();
      armBin(false);
      a.pinchStart = null;
    }
    const tr = a.trail;
    if ((isOpen || (onDesk && !ink.on && !imgs.some((i) => i.presented))) && tr.length > 3 && now - a.since > 400 && tr.every((p) => p.open)) {
      const vx = (tr[tr.length - 1].x - tr[0].x) / Math.max(0.05, (tr[tr.length - 1].t - tr[0].t) / 1000);
      if (Math.abs(vx) > 2.0 && Math.abs(tr[tr.length - 1].x - tr[0].x) > 0.22) return gesture(vx > 0 ? "flick-right" : "flick-left");
    }
  }

  function gesture(kind) {
    const now = performance.now();
    if (now < hand.cooldown) return;
    hand.cooldown = now + 1100;
    hand.history = [];
    if (kind === "clap" || kind === "spread") {
      if (!isOpen && !hand.hover) return;  // not aimed at anything: a clap stays a clap (e.g. for the music)
      hand.lastClap = Date.now();
      flash();
      if (isOpen) expand();
      else openPanel(panelAt(hand.hover));
    } else if (kind.startsWith("flick") && isOpen) {
      close(kind === "flick-left" ? -1 : 1);
    } else if (kind.startsWith("flick") && document.body.classList.contains("holodesk")) {
      send({ type: "media", action: kind === "flick-right" ? "next" : "previous" });
      deskToast(kind === "flick-right" ? "NEXT TRACK" : "PREVIOUS TRACK");
    }
  }

  function flash() {
    for (const c of el.cursors) { c.classList.remove("burst"); void c.offsetWidth; c.classList.add("burst"); }
  }

  function setHover(node) {
    if (hand.hover === node) return;
    hand.hover?.classList.remove("holo-target");
    hand.hover = node;
    node?.classList.add("holo-target");
  }

  // ---------- the holodesk's hand model: your hands drawn clearly over the camera ----------
  // On the holodesk your own hands get a clean glowing outline (bones, joints, fingertips) right on top of them in
  // the video, so it's easy to see what Jarvis sees. A pinch lights up between thumb and finger. While your hands
  // are up, the top bar and the command line fade away so it's just you, the camera and the glass.
  const deskHands = { cv: null, ctx: null, prev: [], seenAt: 0 };
  function deskHandsCanvas() {
    if (deskHands.cv) return deskHands.cv;
    deskHands.cv = document.createElement("canvas");
    deskHands.cv.id = "desk-hands";
    document.body.appendChild(deskHands.cv);
    deskHands.ctx = deskHands.cv.getContext("2d");
    const size = () => {
      const r = devicePixelRatio || 1;
      deskHands.cv.width = innerWidth * r; deskHands.cv.height = innerHeight * r;
      deskHands.ctx.setTransform(r, 0, 0, r, 0, 0);
    };
    addEventListener("resize", size);
    size();
    return deskHands.cv;
  }
  function drawDeskHands(landmarks) {
    // On the holodesk always; on the normal HUD whenever a hologram, a picture or a drawing is up, so your hands
    // show right on the main screen where you're working (not just in the little camera preview)
    const onScreen = document.body.classList.contains("holodesk") || isOpen || imgs.length > 0 || ink.on;
    document.body.classList.toggle("hands-on-screen", onScreen);
    if (!onScreen) {
      if (deskHands.ctx) deskHands.ctx.clearRect(0, 0, innerWidth, innerHeight);
      document.body.classList.remove("hands-up");
      return;
    }
    deskHandsCanvas();
    const ctx = deskHands.ctx, now = performance.now();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    // screen points for each hand, lightly smoothed against the last frame so the outline doesn't shimmer
    const hands = landmarks.map((lm, h) => {
      const pts = lm.map((p) => toScreen({ x: 1 - p.x, y: p.y }));
      const before = deskHands.prev[h];
      if (before && Math.hypot(before[0].x - pts[0].x, before[0].y - pts[0].y) < innerWidth * 0.08) {
        for (let i = 0; i < pts.length; i++) {
          pts[i] = { x: before[i].x + (pts[i].x - before[i].x) * 0.65, y: before[i].y + (pts[i].y - before[i].y) * 0.65 };
        }
      }
      return pts;
    });
    deskHands.prev = hands;
    if (hands.length) deskHands.seenAt = now;
    document.body.classList.toggle("hands-up", now - deskHands.seenAt < 1500);
    const onDesk = document.body.classList.contains("holodesk");
    for (let pts of hands) {
      // On the normal HUD the camera is stretched across the whole screen, which would make your hands enormous:
      // keep them a natural size, centred on the pinch point (where the cursor is). On the holodesk they're
      // drawn true to size, right on top of your real hands.
      // (HAND_SCALE makes them a little smaller than life, so they don't hide the pictures and holograms)
      const size = Math.hypot(pts[0].x - pts[9].x, pts[0].y - pts[9].y) || 1, cap = innerHeight * 0.11;
      const k = onDesk ? HAND_SCALE : Math.min(1, cap / size) * HAND_SCALE;
      if (k !== 1) {
        const cx = (pts[4].x + pts[8].x) / 2, cy = (pts[4].y + pts[8].y) / 2;
        pts = pts.map((p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k }));
      }
      drawRealHand(ctx, pts);
    }
  }

  // A realistic hand: a filled palm and tapered fingers (one shape), lit from above with soft shading, darker
  // creases at the knuckles and pale fingernails, plus a soft shadow under it so it sits above the screen.
  // Skin tone: localStorage "jarvis-hand-tone" (light, medium, tan, brown, dark), medium by default.
  const HAND_SCALE = 0.85;  // the hands are drawn at 85% size (around the pinch point, so grabbing still lines up)
  const HAND_TONES = { light: [246, 214, 190], medium: [222, 176, 140], tan: [192, 140, 100], brown: [150, 102, 70], dark: [102, 68, 46] };
  const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
  const FINGER_W = [0.30, 0.25, 0.26, 0.24, 0.20];  // base widths (of the palm length) for thumb .. little finger
  let handLayer = null;
  function handTone() {
    let t = "medium";
    try { t = localStorage.getItem("jarvis-hand-tone") || t; } catch {}
    return HAND_TONES[t] || HAND_TONES.medium;
  }
  function drawRealHand(ctx, pts) {
    const size = Math.hypot(pts[0].x - pts[9].x, pts[0].y - pts[9].y) || 80;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const pad = size * 0.45;
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    const W = Math.ceil(x1 - x0), H = Math.ceil(y1 - y0);
    if (W < 4 || H < 4 || W > 4000 || H > 4000) return;
    handLayer ||= document.createElement("canvas");
    if (handLayer.width < W || handLayer.height < H) { handLayer.width = Math.max(W, handLayer.width); handLayer.height = Math.max(H, handLayer.height); }
    const c = handLayer.getContext("2d");
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, handLayer.width, handLayer.height);
    c.translate(-x0, -y0);
    const [r, g, b] = handTone();
    const skin = `rgb(${r}, ${g}, ${b})`;
    c.lineCap = c.lineJoin = "round";
    // 1. the silhouette: palm (a rounded polygon) and each finger as tapered segments
    const palm = [0, 1, 2, 5, 9, 13, 17];
    c.fillStyle = c.strokeStyle = skin;
    c.beginPath();
    palm.forEach((i, n) => (n ? c.lineTo(pts[i].x, pts[i].y) : c.moveTo(pts[i].x, pts[i].y)));
    c.closePath();
    c.fill();
    c.lineWidth = size * 0.26;
    c.stroke();
    // the heel of the hand, a little wider than the wrist point
    c.beginPath(); c.arc(pts[0].x, pts[0].y, size * 0.2, 0, Math.PI * 2); c.fill();
    FINGERS.forEach((f, k) => {
      const base = FINGER_W[k] * size;
      for (let j = 0; j < 3; j++) {
        const a = pts[f[j]], q = pts[f[j + 1]];
        c.lineWidth = base * (1 - j * 0.13);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(q.x, q.y); c.stroke();
      }
    });
    // 2. shading, kept inside the hand: light from the top, darker towards the wrist and the edges
    c.globalCompositeOperation = "source-atop";
    const light = c.createLinearGradient(pts[12].x, pts[12].y - size * 0.3, pts[0].x, pts[0].y + size * 0.3);
    light.addColorStop(0, "rgba(255, 245, 235, 0.28)");
    light.addColorStop(0.55, "rgba(255, 240, 225, 0)");
    light.addColorStop(1, "rgba(60, 30, 20, 0.28)");
    c.fillStyle = light;
    c.fillRect(x0, y0, W, H);
    const centre = { x: (pts[0].x + pts[9].x) / 2, y: (pts[0].y + pts[9].y) / 2 };
    const rim = c.createRadialGradient(centre.x, centre.y, size * 0.2, centre.x, centre.y, size * 1.4);
    rim.addColorStop(0, "rgba(0, 0, 0, 0)");
    rim.addColorStop(1, "rgba(50, 25, 15, 0.35)");
    c.fillStyle = rim;
    c.fillRect(x0, y0, W, H);
    // knuckle creases
    c.strokeStyle = `rgba(${r * 0.55 | 0}, ${g * 0.45 | 0}, ${b * 0.4 | 0}, 0.45)`;
    FINGERS.forEach((f, k) => {
      for (const j of [1, 2]) {
        const p = pts[f[j]], n = pts[f[j + 1]], prev = pts[f[j - 1]];
        const dx = n.x - prev.x, dy = n.y - prev.y, len = Math.hypot(dx, dy) || 1;
        const half = FINGER_W[k] * size * 0.32 * (1 - j * 0.1);
        c.lineWidth = Math.max(1, size * 0.012);
        c.beginPath();
        c.moveTo(p.x - (dy / len) * half, p.y + (dx / len) * half);
        c.lineTo(p.x + (dy / len) * half, p.y - (dx / len) * half);
        c.stroke();
      }
    });
    // fingernails: pale, slightly shiny ovals near each tip, along the finger
    FINGERS.forEach((f, k) => {
      const tip = pts[f[3]], dip = pts[f[2]];
      const ang = Math.atan2(tip.y - dip.y, tip.x - dip.x);
      const nl = FINGER_W[k] * size * 0.36, nw = FINGER_W[k] * size * 0.26;
      const cx = tip.x - Math.cos(ang) * nl * 0.55, cy = tip.y - Math.sin(ang) * nl * 0.55;
      c.save();
      c.translate(cx, cy); c.rotate(ang);
      const nail = c.createLinearGradient(-nl, 0, nl, 0);
      nail.addColorStop(0, `rgba(${Math.min(255, r + 25)}, ${Math.min(255, g + 30)}, ${Math.min(255, b + 35)}, 0.75)`);
      nail.addColorStop(1, "rgba(255, 250, 245, 0.85)");
      c.fillStyle = nail;
      c.beginPath(); c.ellipse(0, 0, nl, nw, 0, 0, Math.PI * 2); c.fill();
      c.restore();
    });
    c.globalCompositeOperation = "source-over";
    // 3. onto the screen, with a soft shadow underneath
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)"; ctx.shadowBlur = size * 0.25; ctx.shadowOffsetY = size * 0.08;
    ctx.globalAlpha = document.body.classList.contains("holodesk") ? 0.92 : 0.97;
    ctx.drawImage(handLayer, 0, 0, W, H, x0, y0, W, H);
    ctx.restore();
    // a pinch: a soft ring of light between thumb and index finger
    const pinch = Math.hypot(pts[4].x - pts[8].x, pts[4].y - pts[8].y) / size;
    if (pinch < 0.45) {
      const mx = (pts[4].x + pts[8].x) / 2, my = (pts[4].y + pts[8].y) / 2;
      ctx.save();
      ctx.shadowBlur = 20; ctx.shadowColor = "rgba(170, 225, 255, 1)";
      ctx.strokeStyle = `rgba(255, 255, 255, ${clamp(1.3 - pinch * 2.4, 0.3, 0.9)})`;
      ctx.lineWidth = Math.max(2, size * 0.035);
      ctx.beginPath(); ctx.arc(mx, my, size * 0.22, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }

  // The little camera preview, with your hand's joints drawn on it
  const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
                 [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
  function drawCam(landmarks) {
    const cv = el.camCanvas, ctx = cv.getContext("2d"), w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);
    if (!hand.colors || performance.now() - hand.colors.t > 1000) {  // reading CSS every frame is slow; once a second is enough
      hand.colors = { t: performance.now(), line: css("--cyan"), dot: css("--cyan-hi") };
    }
    ctx.strokeStyle = hand.colors.line;
    ctx.fillStyle = hand.colors.dot;
    ctx.lineWidth = 1.5;
    for (const lm of landmarks) {
      ctx.beginPath();
      for (const [p, q] of BONES) { ctx.moveTo((1 - lm[p].x) * w, lm[p].y * h); ctx.lineTo((1 - lm[q].x) * w, lm[q].y * h); }
      ctx.stroke();
      for (const p of lm) { ctx.beginPath(); ctx.arc((1 - p.x) * w, p.y * h, 1.8, 0, 7); ctx.fill(); }
    }
  }

  // ---------- the GESTURE button ----------
  function updateGestureButton() {
    const btn = document.getElementById("tg-gesture");
    if (!btn) return;
    btn.classList.toggle("on", hand.on || handsWanted());
    btn.hidden = !canTrackHands();
  }
  function setGestures(on) {
    store.set("jarvis-gestures", on ? "on" : "off");
    if (!on && deskWanted()) { store.set("jarvis-holodesk", "off"); applyDesk(); }
    if (on) startHands();
    else if (!isOpen) stopHands();
    updateGestureButton();
  }
  document.getElementById("tg-gesture")?.addEventListener("click", () => setGestures(!(hand.on || handsWanted())));
  updateGestureButton();
  if (handsWanted() && !lowPowerOn()) setTimeout(startHands, 1500);

  // ================= THE BIN: drag pictures and holograms into it to throw them away =================
  // It shows while a hologram or a picture is up. Drop something on it (pinch-drag with a hand, or drag with the
  // mouse) and it's sucked in; tap the bin to bring back the last thing thrown away.
  let bin = null, lastTrashed = null;
  function binEl() {
    if (bin) return bin;
    bin = document.createElement("button");
    bin.id = "holo-bin";
    bin.type = "button";
    bin.title = "Drag a picture or a hologram here to throw it away. Tap to bring the last one back.";
    bin.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M10 14h28M19 14v-4h10v4M13 14l2 26h18l2-26M20 20v14M24 20v14M28 20v14"/></svg><span>BIN</span>`;
    bin.onclick = restoreTrashed;
    document.body.appendChild(bin);
    return bin;
  }
  function updateBin() {
    const b = binEl();
    b.classList.toggle("show", isOpen || imgs.length > 0);
    b.classList.toggle("has", !!lastTrashed);
  }
  function overBin(x, y) {
    if (!bin?.classList.contains("show")) return false;
    const r = bin.getBoundingClientRect(), m = 40;
    return x > r.left - m && x < r.right + m && y > r.top - m && y < r.bottom + m;
  }
  function armBin(on) { bin?.classList.toggle("armed", !!on); }
  function binCentre() {
    const r = binEl().getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function gulp() {
    armBin(false);
    bin.classList.remove("gulp"); void bin.offsetWidth; bin.classList.add("gulp");
    beep(300, 0.08); setTimeout(() => beep(180, 0.12), 80);
  }

  function trashImg(it) {
    forgetNote(it);
    lastTrashed = { kind: "image", images: [it.data] };
    if (it.presented) togglePresent(it);
    const c = binCentre();
    it.el.classList.add("anim", "binned");
    it.x = c.x; it.y = c.y; it.s = 0.08;
    placeImg(it);
    const i = imgs.indexOf(it);
    if (i >= 0) imgs.splice(i, 1);
    setTimeout(() => it.el.remove(), 450);
    gulp();
    updateBin();
  }

  function trashHolo() {
    const s = spec();
    if (!s) return;
    lastTrashed = { kind: "holo", spec: s };
    gulp();
    close("bin");
  }

  function restoreTrashed() {
    const t = lastTrashed;
    if (!t) { beep(220, 0.05); return; }
    lastTrashed = null;
    if (t.kind === "image") showImages(t.images, false);
    else open(t.spec.kind, t.spec.subject, null, t.spec.image, t.spec);
    updateBin();
  }

  // ================= IMAGES: pictures floating over the HUD as glass cards =================
  // "Show me a picture of..." puts the picture on a glass card over the HUD (it doesn't take over the screen).
  // Hands: pinch a card and move to carry it, a quick pinch spotlights it (again to put it back), both hands
  // pinching stretch it, and pinch-and-throw flings it away. Mouse: drag, wheel to resize, click to spotlight.
  // (The glass-card feel was inspired by the barehands project by Jared Rhodenizer; this code is our own.)
  const imgs = [];
  let imgLayer = null, imgZ = 1;
  function imageLayer() {
    if (imgLayer) return imgLayer;
    imgLayer = document.createElement("div");
    imgLayer.id = "holo-images";
    imgLayer.innerHTML = `<div class="hi-dim"></div>`;
    imgLayer.querySelector(".hi-dim").onclick = () => { const p = imgs.find((i) => i.presented); if (p) togglePresent(p); };
    document.body.appendChild(imgLayer);
    return imgLayer;
  }
  function placeImg(it) {
    it.el.style.transform = `translate3d(${it.x}px, ${it.y}px, 0) translate(-50%, -50%) scale(${it.s})`;
    it.el.style.zIndex = it.presented ? 500 : it.z;
  }
  function liftImg(it) { it.el.classList.add("held"); it.el.classList.remove("anim"); it.z = ++imgZ; placeImg(it); }
  function dropImg(it) { it.el.classList.remove("held"); }
  function imageAt(x, y) {
    const f = document.elementFromPoint(x, y)?.closest?.(".holo-img");
    return f ? imgs.find((i) => i.el === f) || null : null;
  }

  function showImages(list, replace, at) {
    build();
    const layer = imageLayer();
    if (replace) closeImages(true, true);
    const n = Math.min(list.length, 4);
    list.slice(0, n).forEach((im, i) => {
      const f = document.createElement("figure");
      f.className = "holo-img anim arriving mat";
      f.innerHTML = `<button type="button" class="hi-x" title="Close">&times;</button><div class="hi-pic"><img alt="" draggable="false"></div>
        <figcaption><b></b><span></span></figcaption>`;
      const img = f.querySelector("img");
      img.alt = im.title || "Picture";
      img.src = im.src;
      f.querySelector("b").textContent = im.title || "";
      f.querySelector("span").textContent = im.credit || "";
      const gap = Math.min(0.3, 0.94 / n);  // share the width out, so several pictures sit side by side
      f.style.setProperty("--hi-w", `${Math.round((n === 1 ? 0.4 : gap - 0.035) * 100)}vw`);
      if (im.note) rememberNote(im);
      const it = { data: im, el: f, x: innerWidth * (0.5 + (i - (n - 1) / 2) * gap),
                   y: innerHeight * 0.46 + (imgs.length % 3) * 24, s: 1, z: ++imgZ, presented: false };
      if (at && i === 0) { it.x = at.x; it.y = at.y; }  // a pinned drawing lands where it was drawn
      img.onerror = () => { removeImg(it); addActivity(`Couldn't load the picture "${im.title || "picture"}".`, true); };
      f.querySelector(".hi-x").onclick = (e) => { e.stopPropagation(); throwImg(it, 0, -1); };
      imgPointer(it);
      layer.appendChild(f);
      imgs.push(it);
      placeImg(it);
      setTimeout(() => f.classList.remove("arriving"), 30);
      // materialize: it arrives as hologram light with a scan sweeping down, then resolves to its true colours
      const resolve = () => setTimeout(() => f.classList.remove("mat"), 650 + i * 120);
      if (img.complete) resolve(); else img.addEventListener("load", resolve, { once: true });
    });
    while (imgs.length > 6) removeImg(imgs[0]);
    updateBin();
    beep(760, 0.05); setTimeout(() => beep(1140, 0.07), 70);
    if (handsWanted() && !lowPowerOn()) startHands();
  }

  function removeImg(it) {
    forgetNote(it);
    const i = imgs.indexOf(it);
    if (i >= 0) imgs.splice(i, 1);
    it.el.remove();
    imgLayer?.classList.toggle("spot", imgs.some((x) => x.presented));
    updateBin();
  }

  function throwImg(it, vx, vy) {
    forgetNote(it);
    if (it.presented) togglePresent(it);
    it.el.classList.add("anim", "thrown");
    const sp = Math.hypot(vx, vy) || 1;
    it.x += (vx / sp) * innerWidth * 0.8;
    it.y += (vy / sp) * innerWidth * 0.8;
    placeImg(it);
    const i = imgs.indexOf(it);
    if (i >= 0) imgs.splice(i, 1);
    setTimeout(() => it.el.remove(), 450);
    beep(500, 0.05);
    updateBin();
  }

  // Spotlight: the picture flies to the middle, big, with everything else dimmed behind it
  function togglePresent(it) {
    it.el.classList.add("anim");
    if (!it.presented) {
      for (const o of imgs) if (o.presented && o !== it) togglePresent(o);
      it.home = { x: it.x, y: it.y, s: it.s };
      const box = it.el.getBoundingClientRect(), w = box.width / it.s, h = box.height / it.s;
      it.x = innerWidth / 2; it.y = innerHeight / 2;
      it.s = clamp(Math.min(innerWidth * 0.82 / w, innerHeight * 0.82 / h), 1, 4);
      it.presented = true;
      beep(880, 0.06);
    } else {
      Object.assign(it, it.home || {}, { presented: false });
      beep(620, 0.05);
    }
    it.el.classList.toggle("presented", it.presented);
    imgLayer.classList.toggle("spot", imgs.some((x) => x.presented));
    placeImg(it);
  }

  function closeImages(quiet, keepNotes) {
    for (const it of imgs.slice()) {
      if (keepNotes && it.data?.note) continue;  // pinned notes stay on the desk when new pictures come up
      quiet ? removeImg(it) : throwImg(it, 0, 1);
    }
    imgLayer?.classList.remove("spot");
  }

  function imgPointer(it) {
    const f = it.el;
    let d = null;
    f.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".hi-x")) return;
      d = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, t: performance.now(), v: [] };
      f.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    f.addEventListener("pointermove", (e) => {
      if (!d) return;
      const now = performance.now();
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 5) { d.moved = true; liftImg(it); }
      if (!d.moved) return;
      const dt = Math.max(1, now - d.t) / 1000;
      d.v.push({ t: now, vx: (e.clientX - d.x) / dt, vy: (e.clientY - d.y) / dt });
      while (d.v.length && now - d.v[0].t > 120) d.v.shift();
      it.x += e.clientX - d.x; it.y += e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY; d.t = now;
      placeImg(it);
      armBin(overBin(e.clientX, e.clientY));
    });
    const end = (e) => {
      if (!d) return;
      dropImg(it);
      const last = d.v[d.v.length - 1];
      if (d.moved && overBin(e.clientX, e.clientY)) trashImg(it);
      else if (!d.moved) togglePresent(it);
      else if (last && performance.now() - last.t < 80 && Math.hypot(last.vx, last.vy) > 2600) throwImg(it, last.vx, last.vy);
      d = null;
    };
    f.addEventListener("pointerup", end);
    f.addEventListener("pointercancel", end);
    f.addEventListener("wheel", (e) => {
      e.preventDefault();
      it.el.classList.remove("anim");
      it.s = clamp(it.s * Math.exp(-e.deltaY * 0.0015), 0.3, 4);
      placeImg(it);
    }, { passive: false });
  }
  addEventListener("keydown", (e) => {
    const p = imgs.find((i) => i.presented);
    if (e.key === "Escape" && p) togglePresent(p);
  });

  // ================= AIR NOTES: draw in the air on the holodesk, then pin it as a glass card =================
  // "Draw mode" (or the pen button on the desk): point with one finger (the others curled) and your fingertip
  // draws glowing ink. With the mouse, just drag. "Pin this" (or the PIN button) turns the drawing into a glass
  // card that stays on the desk (it comes back next time) and is saved on the PC with a line in today's daily note.
  // "Clear the drawing" wipes it. Pinch still moves cards while you draw.
  const ink = { on: false, strokes: [], cur: null, cv: null, ctx: null, bar: null, pen: null, color: "#7fe3ff",
                held: 0, fx: null, fy: null, t: 0 };
  function inkLayer() {
    if (ink.cv) return ink.cv;
    ink.cv = document.createElement("canvas");
    ink.cv.id = "holo-ink";
    document.body.appendChild(ink.cv);
    ink.ctx = ink.cv.getContext("2d");
    ink.bar = document.createElement("div");
    ink.bar.id = "ink-bar";
    ink.bar.innerHTML = `<button type="button" data-ink="pin">PIN</button><button type="button" data-ink="clear">CLEAR</button>`;
    ink.bar.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ink]");
      if (b) b.dataset.ink === "pin" ? pinInk() : clearInk();
    });
    document.body.appendChild(ink.bar);
    // mouse / pen / touch drawing while draw mode is on
    ink.cv.addEventListener("pointerdown", (e) => { if (!ink.on) return; ink.cv.setPointerCapture(e.pointerId); penDown(e.clientX, e.clientY); });
    ink.cv.addEventListener("pointermove", (e) => { if (ink.cur) penMove(e.clientX, e.clientY); });
    const up = () => penUp();
    ink.cv.addEventListener("pointerup", up);
    ink.cv.addEventListener("pointercancel", up);
    addEventListener("resize", sizeInk);
    sizeInk();
    return ink.cv;
  }
  function sizeInk() {
    if (!ink.cv) return;
    const r = devicePixelRatio || 1;
    ink.cv.width = innerWidth * r; ink.cv.height = innerHeight * r;
    ink.ctx.setTransform(r, 0, 0, r, 0, 0);
    redrawInk();
  }
  function inkColor() {
    if (document.body.classList.contains("holodesk")) return "#f4f8ff";  // white ink on the clear-glass holodesk
    const c = getComputedStyle(document.body).getPropertyValue("--cyan-hi").trim();
    return c || "#7fe3ff";
  }
  function drawStroke(ctx, pts, color, glow) {
    if (pts.length < 2) {
      if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, 2.5, 0, 7); ctx.fillStyle = color; ctx.fill(); }
      return;
    }
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.lineCap = ctx.lineJoin = "round";
    ctx.shadowColor = color; ctx.shadowBlur = glow;
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {  // smooth through the midpoints
      const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  function redrawInk() {
    if (!ink.ctx) return;
    ink.ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const s of ink.strokes) drawStroke(ink.ctx, s, ink.color, 14);
    if (ink.cur) drawStroke(ink.ctx, ink.cur, ink.color, 14);
    placeInkBar();
  }
  function inkBox() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of ink.strokes) for (const p of s) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }
  function placeInkBar() {
    const b = inkBox();
    ink.bar.classList.toggle("show", !!b && !ink.cur);
    if (!b) return;
    ink.bar.style.left = clamp((b.x0 + b.x1) / 2, 80, innerWidth - 80) + "px";
    ink.bar.style.top = clamp(b.y1 + 28, 40, innerHeight - 60) + "px";
  }
  function penDown(x, y) { ink.cur = [{ x, y }]; redrawInk(); }
  function penMove(x, y) {
    const l = ink.cur[ink.cur.length - 1];
    if (Math.hypot(x - l.x, y - l.y) < 2.5) return;
    ink.cur.push({ x, y });
    drawStroke(ink.ctx, ink.cur.slice(-3), ink.color, 14);  // just the new bit; the whole thing is redrawn on pen up
  }
  function penUp() {
    if (!ink.cur) return;
    if (ink.cur.length) ink.strokes.push(ink.cur);
    ink.cur = null;
    redrawInk();
  }
  function setInk(on) {
    inkLayer();
    ink.on = on;
    ink.color = inkColor();
    document.body.classList.toggle("inking", on);
    ink.pen?.classList.toggle("on", on);
    if (!on) penUp();
    beep(on ? 990 : 520, 0.05);
  }
  function clearInk() {
    ink.strokes = []; ink.cur = null;
    redrawInk();
  }
  function pinInk(text) {
    penUp();
    const b = inkBox();
    if (!b) return false;
    const pad = 22, w = Math.max(60, b.x1 - b.x0 + pad * 2), h = Math.max(60, b.y1 - b.y0 + pad * 2);
    const scale = Math.min(1, 900 / Math.max(w, h)) || 1;  // the card comes out the size it was drawn
    const off = document.createElement("canvas");
    off.width = Math.round(w * scale); off.height = Math.round(h * scale);
    const c = off.getContext("2d");
    c.setTransform(scale, 0, 0, scale, (pad - b.x0) * scale, (pad - b.y0) * scale);
    for (const s of ink.strokes) drawStroke(c, s, ink.color, 10);
    const src = off.toDataURL("image/png");
    const when = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const note = { src, title: text || "Air note", credit: when, note: true };
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    showImages([note], false, { x: cx, y: cy });
    if (isMainScreen()) send({ type: "air_note", image: src, text: text || "" });
    clearInk();
    setInk(false);
    return true;
  }
  // A typed note pinned by voice ("pin a note saying call the bank"): the words written on glass
  function textNote(text) {
    const off = document.createElement("canvas"), c = off.getContext("2d");
    const words = String(text).split(/\s+/), lines = [];
    c.font = "600 34px Rajdhani, Orbitron, sans-serif";
    let line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (c.measureText(t).width > 520 && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    off.width = 600; off.height = 60 + lines.length * 44;
    c.font = "600 34px Rajdhani, Orbitron, sans-serif";
    c.fillStyle = inkColor(); c.shadowColor = c.fillStyle; c.shadowBlur = 8;
    lines.forEach((l, i) => c.fillText(l, 30, 58 + i * 44));
    const src = off.toDataURL("image/png");
    const when = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    showImages([{ src, title: "Note", credit: when, note: true }], false);
    if (isMainScreen()) send({ type: "air_note", image: src, text });
  }
  // Pinned notes stay on the desk: kept in this browser and put back when the HUD opens
  const NOTES_KEY = "jarvis-desk-notes";
  function savedNotes() { try { return JSON.parse(localStorage.getItem(NOTES_KEY) || "[]"); } catch { return []; } }
  function rememberNote(im) {
    try {
      const list = savedNotes().filter((n) => n.src !== im.src);
      list.push({ src: im.src, title: im.title, credit: im.credit, note: true });
      localStorage.setItem(NOTES_KEY, JSON.stringify(list.slice(-6)));
    } catch {}
  }
  function forgetNote(it) {
    if (!it?.data?.note) return;
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(savedNotes().filter((n) => n.src !== it.data.src))); } catch {}
  }
  function deskPen() {
    if (ink.pen) return ink.pen;
    ink.pen = document.createElement("button");
    ink.pen.id = "desk-pen";
    ink.pen.type = "button";
    ink.pen.title = "Draw mode: point one finger (or drag the mouse) to draw, then PIN it to the desk";
    ink.pen.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3"/></svg><span>DRAW</span>`;
    ink.pen.onclick = () => setInk(!ink.on);
    document.body.appendChild(ink.pen);
    return ink.pen;
  }

  // ---------- hands: drawing with a pointed finger, and pose shortcuts for music ----------
  // Returns true while the hand is drawing (so it doesn't also press or drag things).
  function inkHand(a, now) {
    // Draw mode, or anywhere on the holodesk: point one finger (others curled) to draw. On the holodesk without
    // draw mode the finger has to be held a little longer first, so an ordinary quick point doesn't leave a mark.
    const auto = !ink.on && document.body.classList.contains("holodesk");
    if (!ink.on && !auto) { ink.held = 0; if (ink.cur) penUp(); return false; }  // left the holodesk mid-stroke
    const pointing = a.m.pointing && !a.pinch;
    if (!pointing) { ink.held = 0; if (ink.cur) penUp(); return false; }
    if (auto && !ink.cv) { inkLayer(); }
    if (auto && !ink.cur && !ink.strokes.length) ink.color = inkColor();
    const p = toScreen(a.m.tip);
    // On the holodesk without draw mode, pointing at a picture or card is hovering, not drawing
    if (auto && !ink.cur && imageAt(p.x, p.y)) { ink.held = 0; return false; }
    const dt = clamp((now - (ink.t || now - 33)) / 1000, 0.008, 0.1);
    ink.t = now;
    ink.fx = euro(ink.fx, p.x, dt, 1.0, 0.004);
    ink.fy = euro(ink.fy, p.y, dt, 1.0, 0.004);
    ink.held ||= now;
    // a moment's hold before the pen touches down; on the holodesk, hovering and gestures carry on meanwhile
    if (now - ink.held < (auto ? 350 : 180)) return !auto;
    if (!ink.cur) penDown(ink.fx.x, ink.fy.x);
    else penMove(ink.fx.x, ink.fy.x);
    return true;
  }
  // A fist held still for a moment plays or pauses the music; with nothing open, a flick of an open hand skips
  // tracks (right = next, left = previous). Holodesk only, with a cool-down, so ordinary moves don't set them off.
  const shortcut = { fistSince: 0, until: 0 };
  function poseShortcuts(a, now) {
    if (now < shortcut.until || a.pinchStart?.grab || ink.on) { shortcut.fistSince = 0; return false; }
    if (a.m.fist && Math.hypot(a.vx || 0, a.vy || 0) < innerWidth * 0.25) {
      shortcut.fistSince ||= now;
      if (now - shortcut.fistSince > 750) {
        shortcut.fistSince = 0; shortcut.until = now + 2200;
        send({ type: "media", action: "playpause" });
        deskToast("PLAY / PAUSE");
        return true;
      }
      return false;
    }
    shortcut.fistSince = 0;
    return false;
  }
  function deskToast(text, long) {
    let t = document.getElementById("desk-toast");
    if (!t) { t = document.createElement("div"); t.id = "desk-toast"; document.body.appendChild(t); }
    t.textContent = text;
    t.classList.toggle("long", !!long);
    t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
    if (!long) flash();
    beep(1180, 0.05);
  }

  // ================= HOLODESK: your webcam fills the screen and the glass floats over you =================
  // Pictures, holograms, the bin and your finger cursors all sit on top of the live camera, and the cursor lands on
  // your real fingertip. Same camera stream as hand tracking, so it costs almost nothing extra.
  const deskWanted = () => store.get("jarvis-holodesk") === "on";
  let deskVideo = null;
  function deskBackground() {
    if (!deskVideo) {
      const bg = document.createElement("div");
      bg.id = "desk-bg";
      bg.innerHTML = `<video playsinline muted autoplay></video>`;
      document.body.prepend(bg);
      deskVideo = bg.querySelector("video");
    }
    if (hand.stream && deskVideo.srcObject !== hand.stream) {
      deskVideo.srcObject = hand.stream;
      deskVideo.play().catch(() => {});
    }
  }
  function applyDesk() {
    const on = deskWanted() && canTrackHands();
    document.body.classList.toggle("holodesk", on);
    document.getElementById("tg-holodesk")?.classList.toggle("on", on);
    if (on) deskBackground();
    else if (deskVideo) deskVideo.srcObject = null;
    if (on) deskPen();
    if (on && !deskNotesBack) {  // the notes pinned last time come back onto the desk
      deskNotesBack = true;
      const notes = savedNotes();
      if (notes.length) showImages(notes, false);
    }
  }
  let deskNotesBack = false;
  async function setHolodesk(on) {
    if (on && !canTrackHands()) return;
    const was = deskWanted();
    store.set("jarvis-holodesk", on ? "on" : "off");
    if (on) store.set("jarvis-gestures", "on");  // the holodesk is driven by your hands
    // the camera picture is sharper on the holodesk (1280x720): restart the camera if it's running at the small size
    if (on !== was && hand.on) { stopHands(); }
    applyDesk();
    if (on || handsWanted()) await startHands();
    applyDesk();
    updateGestureButton();
    beep(on ? 880 : 440, 0.07);
  }
  document.getElementById("tg-holodesk")?.addEventListener("click", () => setHolodesk(!deskWanted()));
  if (!canTrackHands()) document.getElementById("tg-holodesk")?.setAttribute("hidden", "");
  applyDesk();

  // ---------- from Jarvis (voice commands) ----------
  function handle(ev) {
    switch (ev.action) {
      case "open":
        if (ev.thrown && isMainScreen()) break;  // thrown from this PC: it's for the phone
        open(ev.kind, ev.subject, ev.parts, ev.image, ev);
        break;
      case "scan_result": fillScan(ev.result || {}); break;
      case "sculpt": sculptAction(ev.op, ev.target); break;
      case "wireframe": case "xray": case "solid": restyle(ev.action); break;
      case "color": restyle("color", COLORS[(ev.target || "").toLowerCase()] || ev.target || "#3fc8ff"); break;
      case "save": { const s = spec(); if (s && isMainScreen()) send({ type: "holo_save", name: ev.target || "", spec: s }); break; }
      case "throw": {
        const s = spec();
        if (s && isMainScreen()) { send({ type: "holo_throw", spec: s }); close(1); }
        break;
      }
      case "video": showVideo(ev.id, ev.title); break;
      case "video_close": closeVideo(); break;
      case "image": showImages(ev.images || [], ev.replace !== false); break;
      case "image_close": closeImages(); break;
      case "ink_mode": setInk(ev.on !== false); break;
      case "presence": presenceOn = !!ev.on; break;
      case "labels": setLabels(ev.on !== false); break;
      case "ink_pin": if (!pinInk(ev.text)) { if (ev.text) textNote(ev.text); } break;
      case "ink_clear": clearInk(); setInk(false); break;
      case "note_text": textNote(ev.text || ""); break;
      case "restore": restoreTrashed(); break;
      case "close": close(); break;
      case "expand": expand(ev.target); break;
      case "collapse": collapse(); break;
      case "zoom_in": zoomTo(ctl.tz * 1.4); break;
      case "zoom_out": zoomTo(ctl.tz / 1.4); break;
      case "rotate": rotateBy(Math.PI / 2, 0); break;
      case "reset": resetView(); break;
      case "gestures_on": setGestures(true); break;
      case "gestures_off": setGestures(false); break;
      case "holodesk_on": setHolodesk(true); break;
      case "holodesk_off": setHolodesk(false); break;
    }
  }

  // A clap heard by the microphone (see heardClap in hud.js). True if the hologram used it.
  function onClap() {
    if (Date.now() - hand.lastClap < 900) return true;  // the camera already saw this clap
    if (isOpen) { expand(); return true; }
    if (hand.on && hand.hover) { openPanel(panelAt(hand.hover)); return true; }
    return false;
  }

  // (showHands draws a given pose: used by the demo tour and the README screenshots, which have no real hands)
  return { handle, onClap, wantsClaps: () => isOpen || hand.on, isOpen: () => isOpen, showHands: drawDeskHands,
           labelsStatus: () => ({ on: labels.on, loading: labels.loading, ready: !!labels.detector, found: labels.boxes.map((b) => b.name), err: labels.err || null }) };
})();
