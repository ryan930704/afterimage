(() => {
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");
  const overlay = document.getElementById("overlay");
  const startBtn = document.getElementById("start");
  const howBtn = document.getElementById("how");
  const hud = document.getElementById("hud");
  const scoreEl = document.getElementById("score");
  const comboEl = document.getElementById("combo");
  const livesEl = document.getElementById("lives");
  const levelEl = document.getElementById("level");
  const hintEl = document.getElementById("hint");

  const SHAPES = ["circle", "triangle", "diamond", "plus"];
  const HIGH_KEY = "afterimage-high";
  const params = new URLSearchParams(location.search);
  const DEMO = params.has("demo");
  const RECORD = params.has("record");

  let audioCtx = null;
  let recDest = null;
  let master = null;
  let state = "menu";
  let score = 0;
  let combo = 0;
  let lives = 3;
  let round = 1;
  let grid = null;
  let cursor = 0;
  let flashMs = 800;
  let flashUntil = 0;
  let flashStarted = 0;
  let judged = false;
  let lastResult = null;
  let shake = 0;
  let flashes = [];
  let particles = [];
  let rngState = 1;
  let demoSteps = [];
  let recorder = null;
  let recordedChunks = [];
  let howMode = false;

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  let randf = Math.random;
  function rand(n) { return Math.floor(randf() * n); }
  function pick(arr) { return arr[rand(arr.length)]; }

  function ensureAudio() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    master = audioCtx.createGain();
    master.gain.value = 0.85;
    recDest = audioCtx.createMediaStreamDestination();
    master.connect(audioCtx.destination);
    master.connect(recDest);
  }

  function beep(freq, dur, type = "sine", gain = 0.05, slide) {
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(master);
    o.start();
    o.stop(t0 + dur + 0.02);
  }

  function makeRound(level) {
    const size = Math.min(6, 3 + Math.floor((level - 1) / 3));
    const n = size * size;
    const base = pick(SHAPES);
    let odd = pick(SHAPES);
    if (odd === base) odd = SHAPES[(SHAPES.indexOf(base) + 1) % SHAPES.length];
    const oddIndex = rand(n);
    const marks = Array.from({ length: n }, (_, i) => (i === oddIndex ? odd : base));
    const ghosts = Array(n).fill(null);
    // True afterimage of the odd mark always remains, plus a few honest remnants.
    ghosts[oddIndex] = { shape: odd, fake: false, jx: 0, jy: 0 };
    const trueCount = Math.min(n - 1, 1 + Math.floor(level / 2));
    let placed = 0;
    let guard = 0;
    while (placed < trueCount && guard++ < 80) {
      const i = rand(n);
      if (ghosts[i]) continue;
      ghosts[i] = { shape: marks[i], fake: false, jx: 0, jy: 0 };
      placed++;
    }
    const fakeCount = level <= 2 ? 0 : Math.min(3, Math.floor((level - 1) / 2));
    for (let f = 0; f < fakeCount; f++) {
      let i = rand(n);
      let g2 = 0;
      while ((i === oddIndex || (ghosts[i] && ghosts[i].fake)) && g2++ < 30) i = rand(n);
      if (i === oddIndex) continue;
      let fs = pick(SHAPES);
      // Early on, fakes are clearly not the odd mark. Later they may impersonate it.
      if (level < 6 && fs === odd) fs = base;
      if (fs === marks[i] && level < 8) fs = odd === base ? pick(SHAPES) : odd;
      ghosts[i] = {
        shape: fs,
        fake: true,
        jx: (randf() - 0.5) * (level >= 7 ? 0.16 : 0.08),
        jy: (randf() - 0.5) * (level >= 7 ? 0.16 : 0.08),
      };
    }
    return { size, marks, oddIndex, ghosts, base, odd };
  }

  function drawShape(x, y, r, shape, color, alpha, line) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    if (shape === "circle") ctx.arc(0, 0, r, 0, Math.PI * 2);
    else if (shape === "triangle") {
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.9, r * 0.8);
      ctx.lineTo(-r * 0.9, r * 0.8);
      ctx.closePath();
    } else if (shape === "diamond") {
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.85, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.85, 0);
      ctx.closePath();
    } else {
      ctx.moveTo(-r, 0); ctx.lineTo(r, 0);
      ctx.moveTo(0, -r); ctx.lineTo(0, r);
    }
    ctx.stroke();
    ctx.restore();
  }

  function cellBox(i, size) {
    const pad = 40;
    const gap = 12;
    const usable = canvas.width - pad * 2;
    const cell = (usable - gap * (size - 1)) / size;
    const col = i % size;
    const row = Math.floor(i / size);
    const x = pad + col * (cell + gap);
    const y = pad + row * (cell + gap);
    return { x, y, cell };
  }

  function paint(now) {
    const ox = shake ? (randf() - 0.5) * shake : 0;
    const oy = shake ? (randf() - 0.5) * shake : 0;
    shake *= 0.86;
    if (shake < 0.3) shake = 0;
    ctx.fillStyle = "#0b0d14";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(ox, oy);

    if (!grid) {
      ctx.fillStyle = "#8b93ad";
      ctx.font = "22px 'Avenir Next', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(howMode ? "" : "Press Play when your eyes are ready.", canvas.width / 2, canvas.height / 2);
      ctx.restore();
      return;
    }

    const { size, marks, ghosts } = grid;
    const phase = state;
    const flashAge = now - flashStarted;
    const flashLeft = flashUntil - now;

    for (let i = 0; i < size * size; i++) {
      const { x, y, cell } = cellBox(i, size);
      const selected = i === cursor && (phase === "recall" || phase === "result");
      ctx.strokeStyle = selected ? "#7ee0ff" : "#1c2233";
      ctx.lineWidth = selected ? 2.5 : 2;
      ctx.strokeRect(x, y, cell, cell);
      const cx = x + cell / 2;
      const cy = y + cell / 2;
      const r = cell * 0.28;

      if (phase === "flash") {
        const fadeIn = Math.min(1, flashAge / 80);
        const fadeOut = flashLeft < 120 ? Math.max(0, flashLeft / 120) : 1;
        drawShape(cx, cy, r, marks[i], "#eef2ff", fadeIn * fadeOut, 3);
      } else if (phase === "recall") {
        const g = ghosts[i];
        if (g) {
          const t = Math.min(1, (now - flashUntil) / 2200);
          const alpha = g.fake ? 0.26 * (1 - t * 0.35) : 0.46 * (1 - t * 0.5);
          const color = g.fake ? "#c4b5fd" : "#7ee0ff";
          drawShape(cx + g.jx * cell, cy + g.jy * cell, r, g.shape, color, Math.max(0.07, alpha), 2);
        }
      } else if (phase === "result" && lastResult) {
        const okCell = i === grid.oddIndex;
        const picked = i === lastResult.pick;
        if (okCell) drawShape(cx, cy, r, marks[i], "#7ee0ff", 1, 3.2);
        else drawShape(cx, cy, r, marks[i], "#4a5370", picked ? 0.7 : 0.28, 3);
      }
    }

    for (const p of particles) {
      p.x += p.vx; p.y += p.vy; p.life -= 1; p.vy += 0.04;
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, 2, 2);
      ctx.globalAlpha = 1;
    }
    particles = particles.filter((p) => p.life > 0);

    ctx.fillStyle = "#8b93ad";
    ctx.font = "16px 'Avenir Next', sans-serif";
    ctx.textAlign = "center";
    if (phase === "flash") ctx.fillText("Watch.", canvas.width / 2, canvas.height - 16);
    if (phase === "recall") ctx.fillText("Which mark did not belong?", canvas.width / 2, canvas.height - 16);
    if (phase === "result" && lastResult) {
      ctx.fillStyle = lastResult.ok ? "#7ee0ff" : "#ff8b8b";
      ctx.font = "20px 'Avenir Next', sans-serif";
      ctx.fillText(lastResult.ok ? (combo > 1 ? `Seen. Chain ${combo}.` : "Seen.") : "The ghost lied.", canvas.width / 2, canvas.height - 16);
    }
    ctx.restore();
  }

  function loop(now) {
    if (state === "flash" && now >= flashUntil) {
      state = "recall";
      beep(220, 0.07, "triangle", 0.03);
    }
    paint(now);
    requestAnimationFrame(loop);
  }

  function paintHud() {
    scoreEl.textContent = String(score);
    comboEl.textContent = String(combo);
    livesEl.textContent = "●".repeat(lives) + "○".repeat(Math.max(0, 3 - lives));
    levelEl.textContent = String(round);
    hud.hidden = false;
  }

  function burst(i, ok) {
    if (!grid) return;
    const b = cellBox(i, grid.size);
    const cx = b.x + b.cell / 2;
    const cy = b.y + b.cell / 2;
    for (let n = 0; n < 18; n++) {
      const a = (Math.PI * 2 * n) / 18;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(a) * (1.2 + randf()),
        vy: Math.sin(a) * (1.2 + randf()),
        life: 24 + rand(10), max: 34,
        color: ok ? "#7ee0ff" : "#ff8b8b",
      });
    }
  }

  function startRound() {
    judged = false;
    lastResult = null;
    grid = makeRound(round);
    cursor = grid.oddIndex;
    if (!DEMO) cursor = 0;
    flashMs = Math.max(260, 900 - (round - 1) * 38);
    state = "flash";
    flashStarted = performance.now();
    flashUntil = flashStarted + flashMs;
    paintHud();
    hintEl.textContent = round === 1
      ? "The pattern is on screen now. Remember the mark that does not match the others."
      : "Trust the flash, not the ghost.";
    beep(660, 0.06, "sine", 0.035);
  }

  function gameOver() {
    state = "over";
    const high = Math.max(score, Number(localStorage.getItem(HIGH_KEY) || 0));
    localStorage.setItem(HIGH_KEY, String(high));
    overlay.hidden = false;
    overlay.querySelector("h1").textContent = "AFTERIMAGE";
    overlay.querySelector("p").textContent = `The light fades. Score ${score}. Best ${high}.`;
    overlay.querySelector(".fine").textContent = "The odd mark was highlighted on the last board. Play again when your eyes are ready.";
    startBtn.textContent = "Play again";
    howBtn.hidden = true;
    if (DEMO) setTimeout(() => stopRecording("demo-complete"), 1400);
  }

  function judge(i) {
    if (state !== "recall" || judged || i < 0) return;
    judged = true;
    const ok = i === grid.oddIndex;
    lastResult = { ok, pick: i };
    state = "result";
    burst(i, ok);
    if (ok) {
      combo += 1;
      const bonus = 100 + round * 20 + combo * 15 + Math.max(0, Math.round((flashMs - 200) / 8));
      score += bonus;
      beep(880, 0.09, "sine", 0.05, 1320);
      round += 1;
    } else {
      combo = 0;
      lives -= 1;
      shake = 10;
      beep(160, 0.22, "sawtooth", 0.04, 90);
    }
    paintHud();
    setTimeout(() => {
      if (lives <= 0) gameOver();
      else startRound();
    }, ok ? 720 : 980);
  }

  function hitIndex(ev) {
    if (!grid) return -1;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const x = ((ev.clientX ?? ev.touches?.[0]?.clientX) - rect.left) * scale;
    const y = ((ev.clientY ?? ev.touches?.[0]?.clientY) - rect.top) * scale;
    const { size } = grid;
    for (let i = 0; i < size * size; i++) {
      const b = cellBox(i, size);
      if (x >= b.x && x <= b.x + b.cell && y >= b.y && y <= b.y + b.cell) return i;
    }
    return -1;
  }

  canvas.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    canvas.focus();
    const i = hitIndex(ev);
    if (i >= 0) {
      cursor = i;
      judge(i);
    }
  });

  window.addEventListener("keydown", (ev) => {
    if (!grid || (state !== "recall" && state !== "result")) {
      if (ev.key === "Enter" && state === "menu") startBtn.click();
      return;
    }
    const size = grid.size;
    const col = cursor % size;
    const row = Math.floor(cursor / size);
    if (ev.key === "ArrowLeft") { cursor = row * size + Math.max(0, col - 1); ev.preventDefault(); }
    if (ev.key === "ArrowRight") { cursor = row * size + Math.min(size - 1, col + 1); ev.preventDefault(); }
    if (ev.key === "ArrowUp") { cursor = Math.max(0, row - 1) * size + col; ev.preventDefault(); }
    if (ev.key === "ArrowDown") { cursor = Math.min(size - 1, row + 1) * size + col; ev.preventDefault(); }
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); judge(cursor); }
  });

  let gameStarted = false;
  function beginGame() {
    if (gameStarted && state !== "over" && state !== "menu") return;
    gameStarted = true;
    ensureAudio();
    if (audioCtx.state === "suspended") audioCtx.resume();
    overlay.hidden = true;
    howMode = false;
    howBtn.hidden = false;
    score = 0; combo = 0; lives = 3; round = 1;
    if (DEMO) {
      rngState = 20261202;
      randf = mulberry32(rngState);
    } else {
      randf = Math.random;
    }
    startRound();
    if (RECORD) startRecording();
    if (DEMO) runDemo();
  }

  startBtn.addEventListener("click", beginGame);
  howBtn.addEventListener("click", () => {
    howMode = true;
    overlay.querySelector("h1").textContent = "How to play";
    overlay.querySelector("p").textContent = "A board of identical marks appears for a short flash — except one. After it vanishes, faint afterimages linger. Some are true remnants. Some are liars. Click the mark that did not belong in the flash. You have three lives. Later rounds are faster, and the ghosts get less honest.";
    overlay.querySelector(".fine").textContent = "Keyboard: arrow keys to move, Enter to confirm. High score is saved on this device.";
    startBtn.textContent = "Play";
  });

  function startRecording() {
    ensureAudio();
    const canvasStream = canvas.captureStream(30);
    const mixed = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...recDest.stream.getAudioTracks(),
    ]);
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : "video/webm";
    recorder = new MediaRecorder(mixed, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
    recordedChunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) recordedChunks.push(e.data); };
    recorder.start(200);
  }

  async function stopRecording(reason) {
    if (!recorder || recorder.state === "inactive") {
      window.__afterimageRecorded = { reason, size: 0 };
      return;
    }
    const done = new Promise((res) => { recorder.onstop = res; });
    recorder.stop();
    await done;
    const blob = new Blob(recordedChunks, { type: recorder.mimeType || "video/webm" });
    window.__afterimageRecorded = { reason, size: blob.size, type: blob.type };
    try {
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      // Upload to the local record server if present.
      await fetch("/__save-recording", {
        method: "POST",
        headers: { "Content-Type": blob.type || "video/webm" },
        body: blob,
      });
    } catch (err) {
      window.__afterimageRecorded.error = String(err);
    }
  }

  async function runDemo() {
    hintEl.textContent = "Demo play — a short walkthrough of Afterimage.";
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitState = async (name, timeout = 8000) => {
      const t0 = performance.now();
      while (state !== name && performance.now() - t0 < timeout) await wait(40);
    };
    // Play several successful rounds, then one miss, then recover until a clean ending card.
    let plays = 0;
    while (state !== "over" && plays < 8) {
      await waitState("recall");
      await wait(420);
      // Move cursor visibly toward the odd cell, then confirm.
      if (grid) {
        const target = (plays === 4) ? (grid.oddIndex + 1) % (grid.size * grid.size) : grid.oddIndex;
        cursor = target;
        await wait(280);
        judge(cursor);
      }
      plays++;
      await wait(200);
      if (lives <= 0) break;
    }
    if (state !== "over") {
      await wait(600);
      overlay.hidden = false;
      overlay.querySelector("h1").textContent = "AFTERIMAGE";
      overlay.querySelector("p").textContent = `A memory puzzle. Score in this demo: ${score}.`;
      overlay.querySelector(".fine").textContent = "Play it in your browser. Trust the flash, not the ghost.";
      startBtn.hidden = true;
      howBtn.hidden = true;
      await wait(1800);
      await stopRecording("demo-end-card");
    }
  }

  window.__afterimage = {
    snapshot: () => ({ state, score, lives, round, combo, odd: grid && grid.oddIndex, size: grid && grid.size }),
  };

  requestAnimationFrame(loop);
  if (DEMO) {
    // Auto-start after a title hold so the recording includes the menu.
    setTimeout(() => startBtn.click(), 2200);
  }
})();
