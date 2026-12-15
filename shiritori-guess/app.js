// しりとり推測（2人オンライン）
// 対戦の中身はCloudflare Workersのサーバーが持つ。この画面は数秒ごとに読みにいく。
const API = "https://shiritori-guess.usagi-binky.workers.dev";
const POLL_MS = 1500;

/* ---------------- 小さな道具 ---------------- */
const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(msg, err = false) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "on" + (err ? " err" : "");
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = err ? "err" : ""), 2800);
}
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem("shiritori-guess:" + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem("shiritori-guess:" + k, JSON.stringify(v)); } catch {} },
};

// サーバーと同じ「ことばのそろえ方」
const SMALL = { "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お", "っ": "つ", "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "ゎ": "わ", "ゕ": "か", "ゖ": "け" };
const norm = (s) => String(s ?? "").normalize("NFC").replace(/[\s　]/g, "")
  .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[ｰ−‐－～〜]/g, "ー");
const isKana = (w) => /^[ぁ-ゖー]{2,20}$/.test(w) && w[0] !== "ー";
const tail = (w) => { const t = w.replace(/ー+$/, ""); const c = t[t.length - 1]; return SMALL[c] || c; };
const head = (w) => SMALL[w[0]] || w[0];

async function api(path, body) {
  const opt = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
  let res;
  try { res = await fetch(API + path, opt); } catch { throw new Error("通信できなかったよ。電波を確かめてもう一度押してね"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) { const e = new Error(data.error || "うまくいかなかったよ"); e.status = res.status; throw e; }
  return data;
}

const TOPIC_IDEAS = ["食べもの", "動物", "国・地名", "学校にあるもの", "静岡にあるもの", "3文字の言葉"];

/* ---------------- 状態 ---------------- */
const app = { code: null, token: null, s: null, busy: false, draft: { word: "", guess: "" } };
const params = new URLSearchParams(location.search);
const roomUrl = (code) => `${location.origin}${location.pathname}?room=${code}`;

function enterRoom(code, token, state) {
  app.code = code; app.token = token; app.s = state;
  store.set("room:" + code, token);
  store.set("last", code);
  if (params.get("room") !== code) history.replaceState(null, "", "?room=" + code);
  render(true);
  startPolling();
}
function leaveRoom() {
  stopPolling();
  app.code = app.token = app.s = null;
  history.replaceState(null, "", location.pathname);
  renderHome();
}

let pollTimer = null;
function startPolling() { stopPolling(); pollTimer = setInterval(poll, POLL_MS); }
function stopPolling() { clearInterval(pollTimer); pollTimer = null; }
async function poll() {
  if (!app.code || document.hidden || app.busy) return;
  try {
    const { state } = await api(`/api/state?code=${app.code}&token=${encodeURIComponent(app.token)}`);
    if (!app.s || state.rev !== app.s.rev) { app.s = state; render(); }
  } catch (e) {
    if (e.status === 403 || e.status === 404) { toast("この部屋はもう使えないみたい", true); leaveRoom(); }
  }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });

/* ---------------- ホーム ---------------- */
function renderHome(joinCode = "") {
  const name = store.get("name") || "";
  const last = store.get("last");
  const lastToken = last ? store.get("room:" + last) : null;
  $app.innerHTML = `
    <h1 class="logo">しりとり<span>推測</span></h1>
    <p class="tag">相手の次の言葉、読めるかな</p>
    <div class="card">
      <ul class="rules">
        <li><i>1</i><span>しりとりの言葉を1つ出す</span></li>
        <li><i>2</i><span>同時に、<b>相手が次に出しそうな言葉</b>をこっそり予想する</span></li>
        <li><i>3</i><span>相手の言葉が予想どおりだったら、<b>読まれた相手の負け</b></span></li>
      </ul>
      <p class="hint" style="margin-top:.6rem">「ん」で終わる言葉と、同じ言葉をもう一度出すのも負け。言葉はひらがなで入れてね。</p>
    </div>
    <label class="field"><span>あなたの名前</span>
      <input class="input" id="name" maxlength="10" placeholder="ゆづき" value="${esc(name)}" autocomplete="nickname"></label>
    ${joinCode ? `
      <div class="card soft tc"><div class="lbl">招待された部屋</div><div class="code-big">${esc(joinCode)}</div></div>
      <button class="btn cyan" id="join">この部屋に入る</button>
      <button class="linkbtn" id="home">自分で部屋をつくる</button>
    ` : `
      <label class="field"><span>お題（なしでもOK）</span>
        <input class="input" id="topic" maxlength="20" placeholder="例：食べもの" value="${esc(store.get("topic") || "")}" autocomplete="off">
        <span class="chips">${TOPIC_IDEAS.map((t) => `<button type="button" class="chip" data-t="${esc(t)}">${esc(t)}</button>`).join("")}</span>
        <span class="hint">お題があると、相手が「お題に合ってる？」を判定するよ。NGが${3}回で負け</span></label>
      <button class="btn" id="create">部屋をつくる</button>
      <div class="or">あいことばで入る</div>
      <div class="row">
        <input class="input code" id="code" inputmode="numeric" maxlength="4" placeholder="0000" pattern="[0-9]*">
        <button class="btn cyan" id="join" style="flex:0 0 7rem">入る</button>
      </div>
      ${lastToken ? `<button class="btn ghost" id="resume">さっきの部屋にもどる（${esc(last)}）</button>` : ""}
    `}
    <div class="grow"></div>`;
  const nameOf = () => { const v = document.getElementById("name").value.trim(); store.set("name", v); return v; };
  const need = () => { const v = nameOf(); if (!v) { toast("名前を入れてね", true); document.getElementById("name").focus(); } return v; };
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  document.querySelectorAll(".chip").forEach((c) => (c.onclick = () => {
    const el = document.getElementById("topic"); el.value = c.dataset.t; store.set("topic", c.dataset.t);
  }));
  on("create", () => busy(async () => {
    const n = need(); if (!n) return;
    const topic = document.getElementById("topic").value.trim(); store.set("topic", topic);
    const r = await api("/api/create", { name: n, topic });
    enterRoom(r.state.code, r.token, r.state);
  }));
  on("join", () => busy(async () => {
    const n = need(); if (!n) return;
    const code = joinCode || document.getElementById("code").value.replace(/\D/g, "");
    if (code.length !== 4) return toast("あいことばは4けたの数字だよ", true);
    const r = await api("/api/join", { code, name: n, token: store.get("room:" + code) || "" });
    enterRoom(code, r.token, r.state);
  }));
  on("resume", () => busy(async () => {
    const r = await api(`/api/state?code=${last}&token=${encodeURIComponent(lastToken)}`);
    enterRoom(last, lastToken, r.state);
  }));
  on("home", () => { history.replaceState(null, "", location.pathname); renderHome(); });
}

async function busy(fn) {
  if (app.busy) return;
  app.busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { toast(e.message, true); }
  app.busy = false;
  document.querySelectorAll("button").forEach((b) => (b.disabled = false));
}

/* ---------------- 部屋の中 ---------------- */
function render(force = false) {
  const s = app.s;
  if (!s) return;
  const ngs = (s.ng || [0, 0]).join("-");
  const key = `${s.status}:${s.turn}:${s.history.length}:${s.players.length}:${s.pending ? "p" + s.pending.by : ""}:${ngs}`;
  if (!force && render.key === key && s.status === "playing" && s.turn === s.me) return; // 入力中は書き換えない
  if (render.key !== key) app.draft = { word: "", guess: "" };
  render.key = key;
  if (s.status === "lobby") return renderLobby(s);
  if (s.status === "over") return renderOver(s);
  return renderPlay(s);
}

function topbar(s) {
  const me = s.me, op = 1 - me;
  return `<div class="top">
    <div class="score"><span class="nm">${esc(s.players[me])}</span><span class="n">${s.scores[me]}</span>
      <span class="sub">-</span><span class="n">${s.scores[op] ?? 0}</span><span class="nm">${esc(s.players[op] ?? "")}</span></div>
    <button class="linkbtn" id="exit">出る</button></div>`;
}
function bindExit() {
  const b = document.getElementById("exit");
  if (b) b.onclick = () => { if (confirm("部屋から出る？（あとで「さっきの部屋にもどる」で戻れるよ）")) leaveRoom(); };
}

function renderLobby(s) {
  const url = roomUrl(s.code);
  const text = `しりとり推測しよう！${s.topic ? "お題は「" + s.topic + "」。" : ""}あいことばは ${s.code}\n${url}`;
  $app.innerHTML = `
    <h1 class="logo" style="font-size:1.6rem">しりとり<span>推測</span></h1>
    <p class="tag">部屋をつくったよ</p>
    <div class="card tc"><div class="lbl">あいことば</div><div class="code-big">${esc(s.code)}</div></div>
    ${s.topic ? `<div class="card soft tc"><div class="lbl">お題</div><div class="b">${esc(s.topic)}</div></div>` : ""}
    <ul class="plist">
      <li><span class="dot"></span>${esc(s.players[0])}（あなた）</li>
      <li class="wait"><span class="dot"></span>相手を待っています…</li>
    </ul>
    <div class="dots"><i></i><i></i><i></i></div>
    <div class="grow"></div>
    <a class="btn line" href="https://line.me/R/share?text=${encodeURIComponent(text)}" target="_blank" rel="noreferrer">LINEで招待する</a>
    <button class="btn ghost" id="copy">招待リンクをコピー</button>
    <button class="linkbtn" id="exit">やめる</button>`;
  document.getElementById("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast("コピーしたよ"); } catch { prompt("このリンクを送ってね", url); }
  };
  document.getElementById("exit").onclick = () => leaveRoom();
}

function topicPill(s) {
  if (!s.topic) return "";
  const me = s.me, op = 1 - me;
  return `<div class="topicbar"><span class="pill">お題：${esc(s.topic)}</span>
    <span class="ngs">NG あなた ${s.ng[me]}/${s.ngLimit}・${esc(s.players[op] ?? "")} ${s.ng[op]}/${s.ngLimit}</span></div>`;
}

function chain(s) {
  const items = [`<span class="start">${esc(s.startWord)}</span>`]
    .concat(s.history.map((h) => `<span class="${h.by === s.me ? "me" : ""}">${esc(h.word)}</span>`));
  return `<div class="chain">${items.join("<em>›</em>")}</div>`;
}

function checkCard(s) {
  const c = s.lastCheck;
  if (!c) return "";
  const me = s.me;
  if (c.by === me) {
    return `<div class="card check"><div class="mark">はずれ</div>
      <p>あなたの予想は「<b>${esc(c.guess)}</b>」。<br>${esc(s.players[1 - me])}は「<b>${esc(c.word)}</b>」だった</p></div>`;
  }
  return `<div class="card check"><div class="mark">セーフ</div>
    <p>${esc(s.players[c.by])}の予想は「<b>${esc(c.guess)}</b>」。<br>読まれなかったよ</p></div>`;
}

function renderPlay(s) {
  const me = s.me;
  const prevWord = s.history.length ? s.history[s.history.length - 1].word : s.startWord;
  const need = tail(prevWord);
  const p = s.pending;
  if (p && p.by === me) {
    $app.innerHTML = `${topbar(s)}${topicPill(s)}${chain(s)}
      <div class="card tc"><div class="lbl">あなたが出した言葉</div><div class="big">${esc(p.word)}</div></div>
      <div class="card tc"><div class="lbl">あなたの予想（相手には見えない）</div><div class="big c">${esc(p.guess)}</div></div>
      <div class="grow"></div>
      <p class="tc b">${esc(s.players[1 - me])}が「お題に合ってる？」を判定中</p>
      <div class="dots"><i></i><i></i><i></i></div>
      <div style="height:1rem"></div>`;
    return bindExit();
  }
  if (p) {
    $app.innerHTML = `${topbar(s)}${topicPill(s)}${chain(s)}
      <div class="card tc judge"><div class="lbl">${esc(s.players[p.by])}が出した言葉</div><div class="big">${esc(p.word)}</div>
        <p class="b" style="margin-top:.4rem">お題「${esc(s.topic)}」に合ってる？</p></div>
      <p class="hint tc">NGにすると${esc(s.players[p.by])}は言い直し。NGが${s.ngLimit}回たまったら${esc(s.players[p.by])}の負け</p>
      <div class="grow"></div>
      <div class="row"><button class="btn cyan" id="ok">OK</button><button class="btn ghost ng" id="ng">NG 言い直して</button></div>
      <div style="height:.5rem"></div>`;
    bindExit();
    document.getElementById("ok").onclick = () => busy(async () => {
      const r = await api("/api/judge", { code: app.code, token: app.token, ok: true }); app.s = r.state; render(true);
    });
    document.getElementById("ng").onclick = () => busy(async () => {
      const r = await api("/api/judge", { code: app.code, token: app.token, ok: false }); app.s = r.state; render(true);
    });
    return;
  }
  const ngNote = (who) => s.lastNg && s.lastNg.by === who
    ? `<div class="card lose"><p>「<b>${esc(s.lastNg.word)}</b>」はNGだった${who === me ? "。言い直してね" : ""}（NG ${s.lastNg.n}/${s.ngLimit}）</p></div>` : "";
  if (s.turn !== me) {
    const mine = s.history[s.history.length - 1];
    $app.innerHTML = `${topbar(s)}${topicPill(s)}${chain(s)}
      ${ngNote(1 - me)}
      ${mine && mine.by === me ? `
        <div class="card tc"><div class="lbl">あなたが出した言葉</div><div class="big">${esc(mine.word)}</div></div>
        <div class="card tc"><div class="lbl">あなたの予想（相手には見えない）</div><div class="big c">${esc(mine.guess)}</div></div>`
      : `<div class="card soft tc"><div class="lbl">はじめの言葉</div><div class="big">${esc(s.startWord)}</div></div>`}
      ${checkCard(s)}
      <div class="grow"></div>
      <p class="tc b">${esc(s.players[1 - me])}が考え中</p>
      <div class="dots"><i></i><i></i><i></i></div>
      <div style="height:1rem"></div>`;
    return bindExit();
  }
  const first = s.history.length === 0;
  $app.innerHTML = `${topbar(s)}${topicPill(s)}${chain(s)}
    ${ngNote(me)}
    ${s.lastNg && s.lastNg.by === me ? "" : checkCard(s)}
    <div class="card tc"><div class="lbl">${first ? "はじめの言葉" : esc(s.players[1 - me]) + "の言葉"}</div><div class="big">${esc(prevWord)}</div></div>
    <p class="need"><b>${esc(need)}</b>から始まる${s.topic ? "「" + esc(s.topic) + "」の" : ""}言葉</p>
    <label class="field"><span>あなたの言葉</span>
      <input class="input" id="word" maxlength="20" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="next" value="${esc(app.draft.word)}">
      <span class="hint" id="whint">ひらがなで入れてね</span></label>
    <label class="field"><span id="glabel">${esc(s.players[1 - me])}の次の言葉を予想</span>
      <input class="input" id="guess" maxlength="20" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" value="${esc(app.draft.guess)}">
      <span class="hint">当たったら${esc(s.players[1 - me])}の負け。予想は相手に見えないよ</span></label>
    <div class="grow"></div>
    <button class="btn" id="go">決定</button>`;
  bindExit();
  const $w = document.getElementById("word"), $g = document.getElementById("guess");
  const used = [s.startWord, ...s.history.map((h) => h.word)];
  const update = () => {
    app.draft = { word: $w.value, guess: $g.value };
    const w = norm($w.value), hint = document.getElementById("whint");
    let msg = "ひらがなで入れてね", warn = false;
    if (w) {
      if (!isKana(w)) { msg = w.length < 2 ? "2文字以上にしてね" : "ひらがなで入れてね"; warn = /[^ぁ-ゖー]/.test(w); }
      else if (head(w) !== need) { msg = `「${need}」から始まる言葉にしてね`; warn = true; }
      else if (tail(w) === "ん") { msg = "「ん」で終わってるよ。出すと負けになる"; warn = true; }
      else if (used.includes(w)) { msg = "もう出た言葉だよ。出すと負けになる"; warn = true; }
      else msg = "OK";
    }
    hint.textContent = msg; hint.className = "hint" + (warn ? " warn" : "");
    const t = w && isKana(w) ? tail(w) : null;
    document.getElementById("glabel").innerHTML = t
      ? `${esc(s.players[1 - me])}の次の言葉を予想（<b>${esc(t)}</b>から）`
      : `${esc(s.players[1 - me])}の次の言葉を予想`;
  };
  $w.oninput = update; $g.oninput = update; update();
  $w.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $g.focus(); } };
  document.getElementById("go").onclick = () => {
    const w = norm($w.value), g = norm($g.value);
    if (!isKana(w)) return toast("言葉はひらがな2文字以上で入れてね", true);
    if (head(w) !== need) return toast(`「${need}」から始まる言葉にしてね`, true);
    const losing = tail(w) === "ん" ? "「ん」で終わってるよ" : used.includes(w) ? "もう出た言葉だよ" : "";
    if (losing) { if (!confirm(`${losing}。このまま出すと負けになるけど、いい？`)) return; }
    else {
      if (!isKana(g)) return toast("予想もひらがな2文字以上で入れてね", true);
      if (head(g) !== tail(w)) return toast(`予想は「${tail(w)}」から始まる言葉にしてね`, true);
    }
    busy(async () => {
      const r = await api("/api/move", { code: app.code, token: app.token, word: w, guess: g });
      app.s = r.state; render(true);
    });
  };
}

function renderOver(s) {
  const r = s.result, me = s.me, win = r.winner === me;
  const op = esc(s.players[1 - me]);
  let headTxt, why, body = "";
  if (r.reason === "read") {
    headTxt = win ? "的中！" : "読まれた…";
    why = win ? `${op}の言葉を当てたよ` : `${op}に予想されてた`;
    body = `<div class="vs">
      <div class="card"><div class="lbl">${esc(s.players[r.loser])}の言葉</div><div class="big">${esc(r.word)}</div></div>
      <div class="card"><div class="lbl">${esc(s.players[r.winner])}の予想</div><div class="big c">${esc(r.guess)}</div></div></div>`;
  } else if (r.reason === "ng") {
    headTxt = win ? "勝ち！" : "負け…";
    why = `${win ? op + "の" : "あなたの"}NGが${s.ngLimit}回たまった（最後は「${esc(r.word)}」）`;
  } else if (r.reason === "n") {
    headTxt = win ? "勝ち！" : "負け…";
    why = `${win ? op + "が" : ""}「${esc(r.word)}」で「ん」がついた`;
  } else {
    headTxt = win ? "勝ち！" : "負け…";
    why = `${win ? op + "が" : ""}「${esc(r.word)}」をもう一度出した`;
  }
  $app.innerHTML = `${topbar(s)}${topicPill(s)}
    <div class="result ${win ? "win" : "lose"}"><div class="head">${headTxt}</div><p class="why">${why}</p></div>
    ${body}
    <div class="card soft"><div class="lbl" style="margin-bottom:.4rem">今回のしりとり</div>${chain(s)}</div>
    <div class="grow"></div>
    <button class="btn cyan" id="again">もう一回</button>`;
  bindExit();
  document.getElementById("again").onclick = () => busy(async () => {
    const res = await api("/api/rematch", { code: app.code, token: app.token });
    app.s = res.state; render(true);
  });
}

/* ---------------- はじまり ---------------- */
(function boot() {
  const code = (params.get("room") || "").replace(/\D/g, "").slice(0, 4);
  if (code.length === 4) {
    const token = store.get("room:" + code);
    if (token) {
      api(`/api/state?code=${code}&token=${encodeURIComponent(token)}`)
        .then((r) => enterRoom(code, token, r.state))
        .catch(() => renderHome(code));
      $app.innerHTML = `<div class="grow"></div><div class="dots"><i></i><i></i><i></i></div><div class="grow"></div>`;
      return;
    }
    return renderHome(code);
  }
  renderHome();
})();
