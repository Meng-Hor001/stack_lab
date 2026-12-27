// Landing page: the docker run reader, the sample request, and the camera that moves around the StackLab window.
(() => {
  const $ = s => document.querySelector(s);

  // Reads a docker run line. It only looks at text; nothing is sent or run.
  const box = $("#run"), out = $("#read");
  const takesValue = new Set("-p --publish -e --env -v --volume --name --network --net --restart -w --workdir -u --user -m --memory --cpus --env-file --entrypoint --hostname -h --mount -l --label --platform --pull --add-host --cap-add --cap-drop --device --dns --gpus --health-cmd --ip --log-driver --log-opt --security-opt --shm-size --tmpfs --ulimit".split(" "));
  function read(line) {
    const words = (line.replace(/\\\r?\n/g, " ").match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []).map(w => w.replace(/["']/g, ""));
    const at = words.indexOf("run");
    if (!/^(docker|podman)$/.test(words[at - 1] ?? "") && words[at - 1] !== "container") return null;
    const seen = {name: "", image: "", ports: [], volumes: [], env: 0};
    for (let i = at + 1; i < words.length; i++) {
      let flag = words[i], value;
      if (!flag.startsWith("-")) { seen.image = flag; break; }
      if (flag.includes("=") && flag.startsWith("--")) { value = flag.slice(flag.indexOf("=") + 1); flag = flag.slice(0, flag.indexOf("=")); }
      else if (/^-[pev]./.test(flag) && !flag.startsWith("--")) { value = flag.slice(2); flag = flag.slice(0, 2); }
      else if (takesValue.has(flag)) value = words[++i];
      if (value === undefined) continue;
      if (flag === "--name") seen.name = value;
      if (flag === "-p" || flag === "--publish") seen.ports.push(value);
      if (flag === "-v" || flag === "--volume") seen.volumes.push(value);
      if (flag === "-e" || flag === "--env") seen.env++;
    }
    return seen.image ? seen : null;
  }
  function show() {
    const seen = read(box.value);
    out.replaceChildren();
    if (!seen) {
      const p = document.createElement("div");
      p.className = "none";
      p.textContent = "Start with docker run and end with an image, such as nginx:alpine.";
      out.append(p); return;
    }
    const port = p => { const n = p.replace(/\/\w+$/, "").split(":"); return n.length > 1 ? `127.0.0.1:${n.at(-2)} to ${n.at(-1)}` : `${n[0]}, any free port`; };
    const rows = [["Name", seen.name || "Chosen for you"], ["Image", seen.image]];
    if (seen.ports.length) rows.push(["Port", seen.ports.map(port).join(", ")]);
    if (seen.volumes.length) rows.push(["Volume", seen.volumes.map(v => v.split(":").slice(0, 2).join(" at ")).join(", ")]);
    if (seen.env) rows.push(["Variables", String(seen.env)]);
    for (const [k, v] of rows) {
      const div = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = k; dd.textContent = v; div.append(dt, dd); out.append(div);
    }
  }
  box.addEventListener("input", show);

  // ---- camera
  const root = document.documentElement, bar = $(".bar"), film = $(".film"), lens = $(".lens"), win = $(".win"), answer = $("#answer");
  const calm = matchMedia("(prefers-reduced-motion: reduce)"), upright = matchMedia("(max-aspect-ratio:11/10),(max-width:900px)");
  const W = 1360, H = 850, K = 1.5; // The screenshots show a 1360 by 850 window. The page draws it 1.5 times larger to stay sharp up close.
  let tour = "images", sent = false;

  // Where the camera stands. at: section and how far through it. see: the part of the window to look at.
  // wide, tall: the part of the screen it should fill (left, top, right, bottom) on landscape and upright screens.
  // near: a closer look for smaller screens.
  // On upright screens the window starts right under the words of its section, so tall[1] is only a minimum there.
  const panel = [960, 64, 400, 470], side = [.5, .102, .95, .95], low = [.04, .46, .96, 1];
  const shots = [
    {at: ["top", 0], state: "list", see: [0, 0, W, H], wide: [.34, .31, 1.1, 1.27], tall: [.02, .56, 1.5, 1.02], turn: [38, -8, 24], lift: 1, day: 1},
    {at: ["top", .3], state: "list", see: [0, 0, W, H], wide: [.35, .3, 1.11, 1.24], tall: [.02, .56, 1.5, 1.02], turn: [34, -8, 20], lift: .8, day: 1},
    {at: ["find", .3], state: "list", see: [262, 108, 790, 450], wide: [.42, .22, 1, .95], tall: [.04, .46, 1.5, 1]},
    {at: ["find", .74], state: "list", see: [262, 108, 790, 450], wide: [.4, .21, 1, .96], tall: [-.3, .46, 1.16, 1]},
    {at: ["open", .24], state: "detail", see: panel, wide: side, tall: low},
    {at: ["open", .46], state: "detail", see: panel, wide: side, tall: low},
    {at: ["open", .6], state: "logs", see: panel, wide: side, tall: low},
    {at: ["open", .82], state: "logs", see: panel, wide: side, tall: low},
    {at: ["why", .3], state: "failed", see: panel, wide: side, tall: low},
    {at: ["why", .76], state: "failed", see: panel, wide: side, tall: low},
    {at: ["paste", .2], state: "list", see: [0, 0, W, H], wide: [.36, .1, 1.04, .96], tall: low, dim: 1},
    {at: ["paste", .5], state: "list", see: [0, 0, W, H], wide: [.36, .1, 1.04, .96], tall: low, dim: 1},
    {at: ["paste", .68], state: "created", see: panel, wide: side, tall: low},
    {at: ["paste", .88], state: "created", see: panel, wide: side, tall: low},
    {at: ["request", .24], state: "request", see: [545, 60, 815, 740], near: [925, 184, 435, 560], wide: [.42, .17, .99, 1.02], tall: [.04, .6, .96, 1.14]},
    {at: ["request", .84], state: "request", see: [545, 60, 815, 740], near: [925, 184, 435, 560], wide: [.42, .17, .99, 1.02], tall: [.04, .6, .96, 1.14]},
    {at: ["tour", .28], state: "tour", see: [250, 0, 1110, 700], near: [250, 0, 440, 560], wide: [.4, .14, .98, .94], tall: low},
    {at: ["tour", .8], state: "tour", see: [250, 0, 1110, 700], near: [250, 0, 440, 560], wide: [.4, .14, .98, .94], tall: low},
    {at: ["download", .42], state: "list", see: [0, 0, W, H], wide: [.2, .12, .8, .74], tall: [.06, .12, .94, .6], turn: [14, 0, 0], day: 1},
    {at: ["download", 1], state: "list", see: [0, 0, W, H], wide: [.26, .1, .74, .5], tall: [.06, .1, .94, .5], turn: [20, 0, 0], day: 1},
  ];
  const real = state => state === "request" ? (sent ? "sent" : "api") : state === "tour" ? tour : state;

  const clamp = n => Math.min(1, Math.max(0, n)), ease = n => n * n * (3 - 2 * n), mix = (a, b, t) => a + (b - a) * t;
  const range = (text, p) => { const [a, b] = text.split(",").map(Number); return ease(clamp((p - a) / (b - a))); };
  const sections = [...film.querySelectorAll(":scope > section")].map(el => ({el, parts: [...el.querySelectorAll("[data-in],[data-out]")]}));

  // The window: one picture for each state, and the container rows of the first one as loose pieces.
  const pictures = {}, rows = [], gaps = [];
  function build() {
    if (win.children.length) return;
    const shade = document.createElement("div"); shade.className = "shade"; win.append(shade);
    for (const name of ["list", "detail", "logs", "failed", "created", "api", "sent", "images", "volumes", "networks"]) {
      const img = new Image(); img.alt = ""; img.decoding = "async"; img.style.opacity = 0; img.style.visibility = "hidden";
      pictures[name] = img; win.append(img);
    }
    pictures.list.src = "images/app/list.webp";
    const rest = () => { for (const [name, img] of Object.entries(pictures)) if (!img.src) img.src = `images/app/${name}.webp`; };
    if (document.readyState === "complete") rest(); else addEventListener("load", rest);
    for (const [y, h] of [[160, 55], [272, 56], [328, 56], [384, 56], [440, 56], [496, 55]]) {
      // A blank strip hides the printed row while the loose one is in the air.
      const gap = document.createElement("b"), row = document.createElement("i");
      Object.assign(gap.style, {left: 256 * K + "px", top: (y + 1) * K + "px", width: 1096 * K + "px", height: (h - 2) * K + "px"});
      gaps.push(gap); win.append(gap);
      Object.assign(row.style, {left: 256 * K + "px", top: y * K + "px", width: 1096 * K + "px", height: h * K + "px", backgroundPosition: `${-256 * K}px ${-y * K}px`});
      rows.push(row); win.append(row);
    }
  }

  let view, wide, titleAt = 0, size = [0, 0], at = scrollY, frame = 0;
  function measure() {
    // Short screens have no room for words and window together, so they get the plain page.
    // Phones change height a little when their address bar hides. That must not switch the layout.
    let on = !calm.matches && innerHeight >= 600;
    if (!calm.matches && innerWidth === size[0] && Math.abs(innerHeight - size[1]) < 120) on = root.classList.contains("film-on"); else size = [innerWidth, innerHeight];
    root.classList.toggle("film-on", on);
    if (on) build();
    view = on ? lens.offsetHeight : innerHeight; wide = film.offsetWidth;
    for (const s of sections) { s.top = s.el.offsetTop + film.offsetTop; s.height = s.el.offsetHeight; }
    for (const s of shots) {
      const box = sections.find(x => x.el.id === s.at[0]), words = box.el.querySelector(".say");
      s.y = spot(box, s.at[1]); s.under = words ? words.offsetTop + words.offsetHeight + 28 : 0;
    }
    // The last view stays above the download title, whatever the height of the screen.
    const end = sections.at(-1), title = $("#download-title").getBoundingClientRect().top + scrollY;
    titleAt = title;
    shots.at(-1).wide[3] = Math.max(.3, 1 - (end.top + end.height - title) / view - .035);
    at = scrollY; wake();
  }
  // Each section owns the scroll from half a screen before it to half a screen before the next one.
  const ends = s => [s === sections[0] ? 0 : s.top - view * .5, s.top + s.height - (s === sections.at(-1) ? view : view * .5)];
  const spot = (s, p) => { const [a, b] = ends(s); return a + (b - a) * p; };
  const part = s => { const [a, b] = ends(s); return clamp((at - a) / (b - a)); };

  function stand(s) {
    const tall = upright.matches, [x, y, w, h] = (tall || wide < 1200) && s.near || s.see;
    let [l, t, r, b] = tall ? s.tall : s.wide, scale;
    if (tall && s.at[0] !== "download") {
      t = s.day ? s.under / view + .02 : s.under / view;
      scale = Math.min((r - l) * wide / w, 1.5);
      if (s.day) scale = Math.min(scale, .85);
      b = t + h * scale / view;
    } else scale = Math.min((r - l) * wide / w, (b - t) * view / h);
    return {edge: tall ? s.under : 0, scale, x: (l + r) / 2 * wide + (W / 2 - x - w / 2) * scale, y: (t + b) / 2 * view + (H / 2 - y - h / 2) * scale, turn: s.turn ?? [0, 0, 0], lift: s.lift ?? 0, day: s.day ?? 0, dim: s.dim ?? 0};
  }
  function draw() {
    let n = shots.findLastIndex(s => at >= s.y); if (n < 0) n = 0;
    const a = shots[n], b = shots[Math.min(n + 1, shots.length - 1)], raw = b === a ? 0 : clamp((at - a.y) / (b.y - a.y)), t = b === shots.at(-1) ? 1 - (1 - raw) ** 3 : ease(raw), A = stand(a), B = stand(b);
    const m = k => mix(A[k], B[k], t), scale = A.scale * (B.scale / A.scale) ** t / K, turn = A.turn.map((v, i) => mix(v, B.turn[i], t));
    const day = ease(clamp((m("day") - .3) / .4)), lift = m("lift"), dim = m("dim");
    // On upright screens the download title pushes the window up and away.
    const push = upright.matches && b.at[0] === "download" ? Math.min(0, titleAt - at - 28 - view * .53) * (a === b ? 1 : t) : 0;
    win.style.transform = `translate3d(${m("x") - W * K / 2}px,${m("y") - H * K / 2 + push}px,0) scale(${scale}) rotateX(${turn[0]}deg) rotateY(${turn[1]}deg) rotateZ(${turn[2]}deg)`;
    win.style.opacity = 1 - dim * .72;
    lens.style.backgroundColor = `color-mix(in srgb,var(--fog) ${day * 100}%,var(--night))`;
    lens.style.setProperty("--edge", m("edge") + "px");
    lens.style.setProperty("--veil", (1 - day) ** 3 * (1 - dim));
    const over = real(b.state), under = real(a.state), fade = over === under ? 0 : ease(clamp((raw - .3) / .35));
    for (const [name, img] of Object.entries(pictures)) {
      const o = name === under ? 1 : name === over ? fade : 0;
      img.style.opacity = o; img.style.visibility = o ? "" : "hidden"; img.style.zIndex = name === over ? 2 : 1;
    }
    rows.forEach((row, i) => { row.style.visibility = lift > .002 ? "" : "hidden"; row.style.transform = `translate3d(${lift * i * 14}px,0,${lift * (70 + (5 - i) * 62)}px)`; });
    for (const gap of gaps) gap.style.opacity = clamp(lift * 8);
    for (const s of sections) {
      const p = part(s);
      for (const el of s.parts) {
        const shown = el.dataset.in ? range(el.dataset.in, p) : 1, gone = el.dataset.out ? range(el.dataset.out, p) : 0, o = shown * (1 - gone);
        if (el.o === o) continue;
        el.o = o; el.style.setProperty("--o", o.toFixed(3)); el.style.setProperty("--y", ((1 - shown) * 28 - gone * 28).toFixed(1) + "px");
        el.style.pointerEvents = o < .5 ? "none" : "";
      }
    }
    const light = day > .5;
    bar.classList.toggle("solid", upright.matches && light && scrollY > view * 2);
    bar.classList.toggle("is-day", light); bar.style.setProperty("--ink-now", light ? "var(--day)" : "var(--pale)");
  }
  function tick() {
    const gap = scrollY - at;
    at = Math.abs(gap) < .5 || Math.abs(gap) > view * 2.5 ? scrollY : at + gap * .16;
    draw();
    frame = at === scrollY ? 0 : requestAnimationFrame(tick);
  }
  const wake = () => {
    if (root.classList.contains("film-on")) { if (!frame) frame = requestAnimationFrame(tick); return; }
    const now = sections.findLast(s => scrollY + 38 >= s.top) ?? sections[0], light = now.el.classList.contains("day");
    bar.classList.toggle("is-day", light); bar.style.setProperty("--ink-now", light ? "var(--day)" : "var(--pale)");
  };

  $("#send").addEventListener("click", () => {
    sent = false; answer.textContent = "Sending"; wake();
    setTimeout(() => { sent = true; answer.textContent = "200 OK, 23 ms"; wake(); }, 380);
  });
  const picks = [...document.querySelectorAll(".picks button")], still = $("#tour .still img");
  for (const button of picks) button.addEventListener("click", () => {
    for (const b of picks) b.setAttribute("aria-pressed", b === button);
    tour = button.dataset.state; $("#view-say").textContent = button.dataset.say;
    still.src = `images/app/${tour}.webp`; still.alt = `The ${button.textContent} page in StackLab.`; wake();
  });

  // The phone menu closes after a choice, a tap elsewhere or Escape.
  const menu = $(".menu");
  document.addEventListener("click", e => { if (menu.open && !e.target.closest(".menu summary")) menu.open = false; });
  addEventListener("keydown", e => { if (e.key === "Escape" && menu.open) { menu.open = false; menu.querySelector("summary").focus(); } });

  // Links inside the page land where the words are readable.
  const jump = id => {
    const s = sections.find(s => s.el.id === id); if (!s) return false;
    const words = s.parts.find(p => p.dataset.in);
    let to = s.top;
    if (words && root.classList.contains("film-on")) to = spot(s, Number(words.dataset.in.split(",")[1]) + .04);
    if (id === "download") to = Math.min(s.top + s.height - view, $("#download-title").getBoundingClientRect().top + scrollY - (upright.matches ? 104 : 280));
    scrollTo({top: to}); return true;
  };
  document.addEventListener("click", e => {
    const link = e.target.closest('a[href^="#"]'), id = link?.getAttribute("href").slice(1);
    if (!id || id === "main" || e.metaKey || e.ctrlKey || !jump(id)) return;
    e.preventDefault(); history.pushState(null, "", "#" + id);
    const title = document.getElementById(id).querySelector("h1,h2"); title.tabIndex = -1; title.style.outline = "none"; title.focus({preventScroll: true});
  });
  // Tabbing to a control that is not on screen yet moves the page to it.
  film.addEventListener("focusin", e => {
    const words = e.target.closest("[data-in],[data-out]");
    if (words && words.o < .9 && e.target.matches(":focus-visible")) jump(words.closest("section").id);
  });

  addEventListener("scroll", wake, {passive: true});
  addEventListener("resize", measure); calm.addEventListener("change", measure);
  addEventListener("load", () => { measure(); if (location.hash.length > 1) jump(location.hash.slice(1)); });
  document.fonts?.ready.then(measure);
  measure();
})();
