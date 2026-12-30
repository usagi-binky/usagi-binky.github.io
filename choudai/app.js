// ちょうだい：宝箱の場所はサーバーだけが知っている。この画面は、自分が見ていいものだけを受け取る。
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const API = LOCAL ? location.origin : "https://choudai.usagi-binky.workers.dev";
const POLL_MS = 1500;
const $app = document.getElementById("app");
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem("choudai:" + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem("choudai:" + k, JSON.stringify(v)); } catch {} },
};
function toast(m) { const t = $("toast"); t.textContent = m; t.className = "on"; clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ""), 2800); }
async function api(path, body) {
  let res;
  try { res = await fetch(API + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error("通信できなかったよ。電波を確かめてもう一度押してね"); }
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw Object.assign(new Error(d.error || "うまくいかなかったよ"), { status: res.status });
  return d;
}

/* ---------- 絵 ---------- */
const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><linearGradient id="w1" x2="0" y2="1"><stop stop-color="#8a5130"/><stop offset="1" stop-color="#3f2013"/></linearGradient><linearGradient id="w2" x2="0" y2="1"><stop stop-color="#a86b41"/><stop offset="1" stop-color="#63371f"/></linearGradient></defs></svg>`;
const COINS = [[98,112],[222,112],[130,102],[192,101],[160,94],[114,120],[206,120],[160,114]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="19" ry="8" fill="#d9ab5e" stroke="#7d5422" stroke-width="2"/><ellipse cx="${x - 4}" cy="${y - 2}" rx="8" ry="2.5" fill="#fbe6b4"/>`).join("");
function box(open, treasure, cls = "box") {
  const top = open
    ? `<path d="M52 92L74 22H246L268 92Z" fill="url(#w2)" stroke="#1d0f09" stroke-width="3"/><path d="M70 82L86 34H234L250 82Z" fill="#5b2324"/><ellipse cx="160" cy="112" rx="106" ry="22" fill="#2a0f10"/>${treasure ? COINS : ""}`
    : `<path d="M46 122V84Q46 58 74 58H246Q274 58 274 84V122Z" fill="url(#w2)"/><path d="M54 84Q56 66 76 65H244" stroke="#d9a878" stroke-opacity=".55" stroke-width="3" fill="none"/>`;
  const y = open ? 124 : 106;
  return `<svg class="${cls}" viewBox="0 10 320 236" role="img" aria-label="${open ? (treasure ? "宝箱" : "空箱") : "閉じた箱"}"><ellipse cx="160" cy="226" rx="140" ry="14" fill="#0d0604" opacity=".6"/>${top}<path d="M46 118H274V206Q274 222 256 222H64Q46 222 46 206Z" fill="url(#w1)"/><path d="M50 150Q120 144 180 152T270 148M50 184Q110 190 170 182T270 188" stroke="#2c150c" stroke-opacity=".45" stroke-width="2" fill="none"/><path d="M46 118H74V146Q60 146 46 160ZM274 118H246V146Q260 146 274 160Z" fill="#a37b45"/><rect x="136" y="${y}" width="48" height="56" rx="9" fill="#b48a50"/><rect x="140" y="${y}" width="40" height="4" rx="2" fill="#ecd09a"/><circle cx="160" cy="${y + 24}" r="6" fill="#24110a"/><path d="M157 ${y + 26}h6l3 15h-12z" fill="#24110a"/></svg>`;
}
const LAMP = `${DEFS}<svg class="lamp" width="100" height="112" viewBox="0 0 100 112" aria-hidden="true"><path d="M50 0V44" stroke="#120805" stroke-width="3"/><path d="M14 94Q18 44 50 44T86 94Z"/><ellipse cx="50" cy="94" rx="36" ry="7" fill="#ffe7b0"/></svg>`;
const draw = (html, open = false) => { $app.className = open ? "open" : ""; $app.innerHTML = LAMP + html; };
const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };

/* ---------- 状態と通信 ---------- */
const app = { code: null, token: null, s: null, busy: false, holding: false, key: "", opened: null };
const roomUrl = (c) => `${location.origin}${location.pathname}?room=${c}`;
let timer = null;
function enter(code, token, state) {
  Object.assign(app, { code, token, key: "" });
  store.set("room:" + code, token); store.set("last", code);
  history.replaceState(null, "", "?room=" + code);
  take(state);
  clearInterval(timer); timer = setInterval(poll, POLL_MS);
}
function leave() { clearInterval(timer); Object.assign(app, { code: null, token: null, s: null, key: "", holding: false }); history.replaceState(null, "", location.pathname); home(); }
function take(s) { if (app.s && app.code === app.s.code && s.rev < app.s.rev) return; app.s = s; if (!app.holding) render(); }
async function poll() {
  if (!app.code || document.hidden || app.busy) return;
  const code = app.code;
  try { const { state } = await api(`/api/state?code=${code}&token=${encodeURIComponent(app.token)}`); if (app.code === code) take(state); }
  catch (e) { if (app.code === code && (e.status === 403 || e.status === 404)) { toast("この部屋はもう使えないみたい"); leave(); } }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
async function busy(fn) {
  if (app.busy) return; app.busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { toast(e.message); }
  app.busy = false; document.querySelectorAll("button").forEach((b) => (b.disabled = false));
}
const send = (type, more = {}) => busy(async () => take((await api("/api/act", { code: app.code, token: app.token, type, turn: app.s.turn, ...more })).state));

/* ---------- はじめの画面 ---------- */
const DUO_RULES = `<ul class="rules" style="margin-top:.6rem">
      <li><i>1</i><span>箱は1人1つ。宝箱はどっちか1つだけ</span></li>
      <li><i>2</i><span>鍵が来た方だけ、自分の箱をこっそり見る</span></li>
      <li><i>3</i><span>顔を見ながらおしゃべり。<b>ウソもあり</b></span></li>
      <li><i>4</i><span>見てない方が、<b>「ちょうだい」</b>（交換）か<b>「いらない」</b>を決める</span></li>
      <li><i>5</i><span>すぐ箱を開けて、宝箱を持ってた方が1点。<b>先に3点で勝ち</b></span></li></ul>`;
function home(join = "") {
  const last = store.get("last"), lt = last && store.get("room:" + last);
  draw(`<h1>宝箱ちょうだい</h1><p class="s">2〜6人。人数でルールが変わるよ</p>
    <details class="panel log"><summary>2人のルール</summary>${DUO_RULES}</details>
    <details class="panel log" open><summary>3人からのルール</summary><ul class="rules" style="margin-top:.6rem">
      <li><i>1</i><span>1人1箱。宝箱は1個だけ（5人からは2個）。自分の中身もまだ知らない</span></li>
      <li><i>2</i><span>鍵が来た人だけ、自分の箱をこっそり見る。<b>顔に出さないで</b></span></li>
      <li><i>3</i><span>ほしかったら、声に出して<b>「ちょうだい！」</b></span></li>
      <li><i>4</i><span>言われたら、その中の1人と必ず交換。誰と交換したかは秘密</span></li>
      <li><i>5</i><span>ゲームは突然終わって、宝箱を持ってた人の勝ち</span></li></ul></details>
    <label>あなたの名前<input class="in" id="name" maxlength="8" value="${esc(store.get("name") || "")}" autocomplete="nickname"></label>
    ${join ? `<div class="panel"><p class="xs">招待された部屋</p><div class="big">${esc(join)}</div></div><button class="btn" id="join">この部屋に入る</button><button class="link" id="home">自分で部屋をつくる</button>`
      : `<button class="btn" id="create">部屋をつくる</button><p class="xs">または、あいことばで入る</p>
      <div class="row"><input class="in code" id="code" inputmode="numeric" maxlength="4" placeholder="0000" aria-label="あいことば"><button class="btn g" id="join">入る</button></div>
      ${lt ? `<button class="link" id="resume">さっきの部屋にもどる（${esc(last)}）</button>` : ""}`}`);
  const name = () => { const v = $("name").value.trim(); store.set("name", v); if (!v) { toast("名前を入れてね"); $("name").focus(); } return v; };
  on("create", () => { const n = name(); if (n) busy(async () => { const r = await api("/api/create", { name: n }); enter(r.state.code, r.token, r.state); }); });
  on("join", () => { const n = name(); if (!n) return; const c = join || $("code").value.replace(/\D/g, ""); if (c.length !== 4) return toast("あいことばは4けたの数字だよ");
    busy(async () => { const r = await api("/api/join", { code: c, name: n, token: store.get("room:" + c) || "" }); enter(c, r.token, r.state); }); });
  on("resume", () => busy(async () => enter(last, lt, (await api(`/api/state?code=${last}&token=${encodeURIComponent(lt)}`)).state)));
  on("home", () => { history.replaceState(null, "", location.pathname); home(); });
}

/* ---------- 部屋の中 ---------- */
const nm = (i) => esc(app.s.players[i].name);
const names = (s) => `<div class="names">${s.players.map((p, i) => `<span class="n ${i === s.holder ? "on" : ""}">${esc(p.name)}${s.duo ? `　${s.score[i]}点` : ""}</span>`).join("")}</div>`;
const exitBtn = (s) => `<button class="link" id="exit">${s.me === 0 && s.status === "playing" ? "ゲームをやめる" : "部屋を出る"}</button>`;
function bindExit(s) {
  on("exit", () => {
    if (s.me === 0 && s.status === "playing") { if (confirm("ゲームをやめて、待ち合わせの画面にもどる？")) send("reset"); }
    else if (confirm("部屋から出る？（「さっきの部屋にもどる」で戻れるよ）")) leave();
  });
}
function render() {
  const s = app.s; if (!s) return;
  const key = [s.status, s.turn, s.phase, s.said, s.phase === "ask" && s.me !== s.holder && s.said !== null ? s.waiting : "", s.players.length, s.status === "lobby" ? s.rev : ""].join("|");
  if (key === app.key) { const w = $("wait"); if (w && s.phase === "ask") w.textContent = waitText(s); return; }
  app.key = key; window.scrollTo(0, 0);
  if (s.status === "lobby") lobby(s); else if (s.duo && s.open != null) duoOpen(s); else if (s.status === "over") over(s); else if (s.me === s.holder) mine(s); else others(s);
  bindExit(s);
}
const waitText = (s) => (s.duo ? (s.waiting ? `${nm(1 - s.holder)}が迷い中。しゃべって揺さぶって` : "") : s.waiting ? `あと${s.waiting}人が迷い中` : "");
function lobby(s) {
  const text = `「宝箱ちょうだい」で遊ぼう！あいことばは ${s.code}\n${roomUrl(s.code)}`, need = s.min - s.players.length;
  draw(`<div class="panel"><p class="xs">あいことば</p><div class="big">${esc(s.code)}</div></div>
    <ul class="plist">${s.players.map((p, i) => `<li><span>${esc(p.name)}${i === s.me ? "（あなた）" : ""}</span>${p.wins ? `<span>${p.wins}勝</span>` : ""}</li>`).join("")}</ul>
    ${s.players.length === 2 ? `<div class="panel"><b>2人だから、2人用のルール</b>${DUO_RULES}</div>` : need <= 0 ? `<p class="s">${s.players.length}人だから、<b>宝箱は${s.gold || 1}個</b></p>` : ""}<p class="s">${need > 0 ? `あと${need}人で始められるよ` : s.me === 0 ? "全員そろったら始めてね" : `${nm(0)}が始めるのを待ってるよ`}</p><div class="grow"></div>
    <a class="btn line" href="https://line.me/R/share?text=${encodeURIComponent(text)}" target="_blank" rel="noreferrer">LINEで招待する</a>
    <button class="btn g" id="copy">招待リンクをコピー</button>
    ${s.me === 0 && need <= 0 ? `<button class="btn" id="start">${s.players.length}人で始める</button>` : ""}${exitBtn(s)}`);
  on("copy", async () => { try { await navigator.clipboard.writeText(text); toast("コピーしたよ"); } catch { prompt("このリンクを送ってね", roomUrl(s.code)); } });
  if (need <= 0) on("start", () => send("start"));
}
function mine(s) {
  if (s.phase === "pick") {
    draw(`${names(s)}<h2>「ちょうだい！」</h2><p class="s">言った人から1人選んで、必ず交換。<br>だれにしたかは秘密</p>${box(false)}<div class="grow"></div>
      ${s.askers.map((i) => `<button class="btn" data-to="${i}">${nm(i)}と交換</button>`).join("")}${exitBtn(s)}`);
    document.querySelectorAll("[data-to]").forEach((b) => (b.onclick = () => send("pick", { to: +b.dataset.to })));
    return;
  }
  if (s.phase === "done") {
    draw(`${names(s)}<h2>${s.swapped ? "交換した" : "誰も言わなかった"}</h2>
      <p class="s">${s.swapped ? "新しい中身は、次に鍵が来るまで秘密" : "箱はそのまま"}</p>${box(false)}<div class="grow"></div>
      <button class="btn" id="next">鍵を次の人へ</button>${exitBtn(s)}`);
    on("next", () => send("next")); return;
  }
  const seen = s.phase === "ask";
  draw(`${names(s)}<h2>鍵が来た</h2><p class="s">中身は、あなただけの秘密</p><div id="bx" style="display:contents">${box(false)}</div>
    <div class="what" id="what"></div><div class="grow"></div><p class="s" id="wait">${seen ? waitText(s) : "ほかの人に画面が見えないようにしてね"}</p>
    <button class="btn hold" id="hold">押してる間だけ見える</button>${exitBtn(s)}`);
  const h = $("hold");
  const show = (v) => { if (v === app.holding) return; app.holding = v; $("bx").innerHTML = box(v, s.mine); $("what").textContent = v ? (s.mine ? "宝箱" : "からっぽ") : ""; };
  const down = (e) => { if (h.disabled) return; e.preventDefault(); try { h.setPointerCapture(e.pointerId); } catch {} show(true); };
  const up = () => {
    if (!app.holding) return; show(false);
    if (app.s.turn === s.turn && app.s.phase === "look") send("peek"); else render();
  };
  h.onpointerdown = down; h.onpointerup = h.onpointercancel = h.onlostpointercapture = up; h.oncontextmenu = (e) => e.preventDefault();
  h.onkeydown = (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); show(true); } }; h.onkeyup = h.onblur = up;
}
function others(s) {
  const H = nm(s.holder), top = names(s);
  if (s.phase === "look") return draw(`${top}<h2>${H}に鍵が来た</h2><p class="s">顔をよく見て</p>${box(false)}<div class="grow"></div><p class="s">箱を見るのを待ってるよ</p>${exitBtn(s)}`);
  if (s.duo && s.phase === "ask") {
    draw(`${top}<h2>${H}が、見た</h2><p class="s">しゃべって、顔を見て、決めて</p>${box(false)}<div class="grow"></div>
      <button class="btn" id="yes">ちょうだい！（交換する）</button><button class="btn g" id="no">いらない（そのまま）</button>${exitBtn(s)}`);
    on("yes", () => send("want", { yes: true })); on("no", () => send("want", { yes: false })); return;
  }
  if (s.phase === "ask" && s.said === null) {
    draw(`${top}<h2>${H}が、見た</h2><p class="s">言うと、自分の箱を手放すかも</p>${box(false)}<div class="grow"></div>
      <button class="btn" id="yes">ちょうだいって言う</button><button class="btn g" id="no">だまっておく</button><p class="xs">まだ声に出さないで。全員が決めたら合図が出るよ</p>${exitBtn(s)}`);
    on("yes", () => send("want", { yes: true })); on("no", () => send("want", { yes: false })); return;
  }
  if (s.phase === "ask") return draw(`${top}<h2>${s.said ? "ちょうだいって言う" : "だまっておく"}</h2><p class="s">に決めた。合図まで、まだ秘密</p>${box(false)}<div class="grow"></div><p class="s" id="wait">${waitText(s)}</p>${exitBtn(s)}`);
  // 交換の相手は、選ばれた本人にも知らせない（言った人の画面は全員同じ）
  const who = `言ったのは、${s.askers.map(nm).join("、")}`;
  if (s.phase === "pick") return draw(`${top}<h2 class="${s.said ? "shout" : ""}">${s.said ? "ちょうだい！" : "せーの！"}</h2><p class="s">${s.said ? "今、声に出して言って" : "だれが言うか、聞いて"}</p>${box(false)}<div class="grow"></div>
    <p class="s">${who}</p><p class="s">${H}が、1人とこっそり交換するよ</p>${exitBtn(s)}`);
  draw(`${top}<h2>${s.askers.length ? "交換が終わった" : "誰も言わなかった"}</h2><p class="s">${s.askers.length ? "だれとしたかは、言わない" : "交換なし"}</p>${box(false)}<div class="grow"></div>
    ${s.askers.length ? `<p class="s">${who}</p>` : ""}<p class="s">${H}が鍵を次の人に渡すよ</p>${exitBtn(s)}`);
}
// 2人用：箱を開けた画面（3点目なら、そのまま決着の画面）
function duoOpen(s) {
  const w = s.open, end = s.status === "over", who = w === s.me ? "あなた" : nm(w);
  draw(`${names(s)}<h2>${end ? `${who}の勝ち！` : `${who}に1点`}</h2><p class="s">${nm(s.decider)}は「${s.took ? "ちょうだい！" : "いらない"}」と言った</p>
    <div class="boxes">${s.players.map((p, i) => `<div class="${i === w ? "" : "lose"}">${box(true, i === w)}${esc(p.name)}</div>`).join("")}</div>
    ${end ? `<p class="s">${s.players.map((p) => `<span class="nw">${esc(p.name)} ${p.wins}勝</span>`).join("　")}</p>` : ""}<div class="grow"></div>
    ${!end ? `<button class="btn" id="next">次の勝負</button>` : s.me === 0 ? `<button class="btn" id="again">もう一回</button>` : `<p class="s">${nm(0)}が「もう一回」を押すのを待ってるよ</p>`}${exitBtn(s)}`);
  on("next", () => send("next")); on("again", () => send("start"));
}
function over(s) {
  const W = s.winners || [s.winner], starts = s.starts || [s.start]; let T = [...starts];
  const log = s.log.map((l, i) => {
    let mv = "";
    if (l.to != null) {
      const a = T.includes(l.h), b = T.includes(l.to);
      if (a && b) mv = "<b>　宝箱どうし！</b>"; else if (a || b) mv = `<b>　宝箱が${nm(a ? l.to : l.h)}へ</b>`;
      T = T.map((x) => (x === l.h ? l.to : x === l.to ? l.h : x));
    }
    return `<li>${i + 1}　${nm(l.h)}${l.to == null ? "　交換なし" : ` ⇄ ${nm(l.to)}`}${mv}</li>`;
  }).join("");
  const id = `${s.code}:${s.rev}`, again = app.opened === id;
  draw(`<h2 id="ttl">${again ? "" : "おしまい。箱が開く…"}</h2>
    <div class="boxes ${s.players.length !== 4 ? "many" : ""}">${s.players.map((p, i) => `<div class="${W.includes(i) ? "" : "lose"}">${box(false, false, "cl")}${box(true, W.includes(i), "op")}${esc(p.name)}</div>`).join("")}</div>
    <div class="late"><p class="s">${s.players.map((p) => `<span class="nw">${esc(p.name)} ${p.wins}勝</span>`).join("　")}</p>
    <details class="panel log"><summary>宝箱がどう動いたか見る</summary><ol><li>はじめ　<b>${starts.map(nm).join("と")}が宝箱</b></li>${log}</ol></details><div class="grow"></div>
    ${s.me === 0 ? `<button class="btn" id="again">もう一回</button>` : `<p class="s">${nm(0)}が「もう一回」を押すのを待ってるよ</p>`}${exitBtn(s)}</div>`, again);
  const open = () => { if (app.s !== s && app.s?.status !== "over") return; app.opened = id; $app.className = "open"; $("ttl").textContent = [...W].sort((a, b) => (b === s.me) - (a === s.me)).map((i) => (i === s.me ? "あなた" : s.players[i].name)).join("と") + (W.includes(s.me) ? "の勝ち！" : "の勝ち"); };
  if (again) open(); else setTimeout(open, 2200);
  on("again", () => send("start"));
}

/* ---------- はじまり ---------- */
(() => {
  const code = (new URLSearchParams(location.search).get("room") || "").replace(/\D/g, "").slice(0, 4);
  if (code.length !== 4) return home();
  const token = store.get("room:" + code);
  if (!token) return home(code);
  api(`/api/state?code=${code}&token=${encodeURIComponent(token)}`).then((r) => enter(code, token, r.state)).catch(() => home(code));
})();
