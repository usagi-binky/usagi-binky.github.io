// みんなでワードウルフ（Lovable版をGitHub Pages用に移植）
// データはLovable Cloud（Supabase）の rooms / players テーブルをそのまま使う。
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { GENRES, genreLabel, pickPair } from "./words.js";

// 公開用のキー（ブラウザに配られる前提のキー。書き込みはDB側のルールで制限されている）
const SUPABASE_URL = "https://c--82c5ff58-3926-4c78-99b9-749357ebedd2-prod.lovable.cloud";
const SUPABASE_KEY = "sb_publishable_Ix7mXsLE74PJFSMtMY9UiQ_09LRPzJf";
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

const MAX_PLAYERS = 8;
const MIN_PLAYERS = 3;

/* ---------------- 小さな道具 ---------------- */
const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(msg, err = false) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "on" + (err ? " err" : "");
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = err ? "err" : ""), 2800);
}
const fail = (e) => toast(e && e.message ? e.message : "うまく保存できませんでした。もう一度押してください", true);
async function run(q) { const { data, error } = await q; if (error) throw new Error(friendly(error)); return data; }
function friendly(error) {
  const m = String(error.message || "");
  if (/fetch|network|Failed/i.test(m)) return "通信できませんでした。電波を確認してもう一度押してください";
  if (/row-level security|violates/i.test(m)) return "保存できませんでした（ルールに合わない操作でした）";
  return "保存できませんでした：" + m.slice(0, 60);
}
const key = (code) => `wordwolf:player:${code}`;
const getSavedPlayerId = (code) => { try { return localStorage.getItem(key(code)); } catch { return null; } };
const savePlayerId = (code, id) => { try { localStorage.setItem(key(code), id); } catch {} };
function shuffle(arr) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const roomUrl = (code) => `${location.origin}${location.pathname}?room=${code}`;

/* ---------------- データの読み書き（Lovable版 src/lib/game.ts と同じ） ---------------- */
async function findRoom(code) {
  const { data } = await sb.from("rooms").select("*").eq("code", code).maybeSingle();
  return data;
}
async function joinRoom(room, name) {
  const { count } = await sb.from("players").select("id", { count: "exact", head: true }).eq("room_id", room.id);
  if ((count ?? 0) >= MAX_PLAYERS) throw new Error("この部屋は満員です（最大8人）");
  const p = await run(sb.from("players").insert({ room_id: room.id, name: name.trim().slice(0, 12) }).select().single());
  savePlayerId(room.code, p.id);
  return p;
}
async function createRoom(hostName) {
  for (let i = 0; i < 6; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const { data: room, error } = await sb.from("rooms").insert({ code }).select().single();
    if (error) { if (error.code === "23505") continue; throw new Error(friendly(error)); }
    const player = await joinRoom(room, hostName);
    await run(sb.from("rooms").update({ host_player_id: player.id }).eq("id", room.id));
    return { code, playerId: player.id };
  }
  throw new Error("部屋を作れませんでした。もう一度お試しください。");
}
const updateRoom = (id, patch, onlyStatus) => {
  let q = sb.from("rooms").update(patch).eq("id", id);
  if (onlyStatus) q = q.eq("status", onlyStatus); // 二重に進めないための条件
  return run(q.select());
};
const updatePlayer = (id, patch) => run(sb.from("players").update(patch).eq("id", id).select());

async function startRound(room, players) {
  const [citizen, wolf] = pickPair(room.genre);
  const wolfCount = Math.min(room.wolf_count, Math.max(1, Math.floor((players.length - 1) / 2)));
  const wolves = new Set(shuffle(players.map((p) => p.id)).slice(0, wolfCount));
  await Promise.all(players.map((p) =>
    updatePlayer(p.id, { is_wolf: wolves.has(p.id), word: wolves.has(p.id) ? wolf : citizen, ready: false, vote_for: null })));
  await updateRoom(room.id, { status: "reveal", round: room.round + 1, citizen_word: citizen, wolf_word: wolf, ends_at: null, wolf_guess: null, wolf_guess_correct: null });
}

/** 一番票が多い1人が選ばれる。同票なら誰も選ばれない（ウルフの勝ち） */
function tallyVotes(players) {
  const counts = {};
  for (const p of players) counts[p.id] = 0;
  for (const p of players) if (p.vote_for && p.vote_for in counts) counts[p.vote_for]++;
  const max = Math.max(0, ...Object.values(counts));
  const topIds = max === 0 ? [] : Object.keys(counts).filter((id) => counts[id] === max);
  const chosenId = topIds.length === 1 ? topIds[0] : null;
  const wolfCaught = !!chosenId && !!players.find((p) => p.id === chosenId)?.is_wolf;
  return { counts, topIds, chosenId, wolfCaught };
}
function decideWinner(tally, reverseRule, wolfGuessCorrect) {
  if (!tally.wolfCaught) return "wolf";
  if (!reverseRule) return "citizen";
  if (wolfGuessCorrect === null || wolfGuessCorrect === undefined) return "pending";
  return wolfGuessCorrect ? "wolf" : "citizen";
}

/* ---------------- 状態 ---------------- */
const S = {
  view: "home",            // home | room
  homeMode: "none",        // none | create | join
  code: null, room: null, players: [], myId: null,
  loading: false, notFound: false,
  busy: {},                // 押した直後のボタン（二度押し防止）
  showWord: false, wordShown: false, selected: null,
  resultStart: {},         // 結果発表の演出が始まった時刻（ラウンドごと）
  movedKey: "", finishedKey: "",
};
const inputs = {};        // 入力欄の中身（画面を描き直しても消えないように）
window.__S = S;

const participants = () => S.players.filter((p) => p.word);
const me = () => S.players.find((p) => p.id === S.myId);
const isHost = () => !!S.room && S.room.host_player_id === S.myId;
const hostName = () => (S.players.find((p) => p.id === S.room?.host_player_id) || {}).name || "ホスト";

/* ---------------- 部屋の同期 ---------------- */
let channel = null, pollTimer = null, refreshing = false, refreshAgain = false;
async function refresh() {
  if (!S.code) return null;
  if (refreshing) { refreshAgain = true; return S.room; }
  refreshing = true;
  try {
    const { data: r, error } = await sb.from("rooms").select("*").eq("code", S.code).maybeSingle();
    if (error) return S.room;
    if (!r) { S.notFound = true; S.loading = false; render(); return null; }
    const { data: ps } = await sb.from("players").select("*").eq("room_id", r.id).order("joined_at");
    S.room = r; S.players = ps ?? S.players; S.loading = false; S.notFound = false;
    render();
    return r;
  } finally {
    refreshing = false;
    if (refreshAgain) { refreshAgain = false; refresh(); }
  }
}
async function openRoom(code) {
  leaveRoomSync();
  Object.assign(S, { view: "room", code, room: null, players: [], loading: true, notFound: false, myId: getSavedPlayerId(code), showWord: false, selected: null });
  render();
  const r = await refresh();
  if (!r || S.code !== code) return;
  channel = sb.channel(`room-${r.id}-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `id=eq.${r.id}` }, (payload) => {
      if (payload.eventType === "UPDATE" && payload.new) { S.room = payload.new; render(); }
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "players", filter: `room_id=eq.${r.id}` }, () => refresh())
    .subscribe();
  // リアルタイム通知を取りこぼしたとき用の保険
  pollTimer = setInterval(refresh, 5000);
}
function leaveRoomSync() {
  if (channel) { try { sb.removeChannel(channel); } catch {} channel = null; }
  clearInterval(pollTimer); pollTimer = null;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.view === "room") refresh(); });

function route() {
  const code = new URLSearchParams(location.search).get("room");
  if (code && /^\d{4}$/.test(code)) openRoom(code);
  else { leaveRoomSync(); Object.assign(S, { view: "home", code: null, room: null, players: [] }); render(); }
}
function go(code) {
  history.pushState(null, "", code ? `?room=${code}` : location.pathname);
  route();
}
window.addEventListener("popstate", route);

/* ---------------- 画面 ---------------- */
const btn = (cls, act, label, extra = "") => `<button class="${cls}" data-a="${act}" ${extra}>${label}</button>`;
const busyAttr = (k) => (S.busy[k] ? "disabled" : "");

function homeView() {
  let body = "";
  if (S.homeMode === "none") body = `<div class="stack">
      ${btn("btn-pop", "mode-create", "＋ 部屋を作る")}
      ${btn("btn-sub", "mode-join", "🚪 部屋に入る")}</div>`;
  if (S.homeMode === "create") body = `<div class="card-pop stack">
      <label class="lb" for="name">あなたの名前</label>
      <input class="input-pop" id="name" maxlength="12" placeholder="例：パパ" autocomplete="off">
      ${btn("btn-pop", "create", S.busy.create ? "作成中…" : "部屋を作る", busyAttr("create"))}
      ${btn("link-btn", "mode-none", "もどる")}</div>`;
  if (S.homeMode === "join") body = `<div class="card-pop stack">
      <label class="lb" for="code">部屋コード（4桁）</label>
      <input class="input-pop code" id="code" inputmode="numeric" maxlength="4" placeholder="0000" autocomplete="off">
      ${btn("btn-pop", "find", S.busy.find ? "さがし中…" : "つぎへ", busyAttr("find"))}
      ${btn("link-btn", "mode-none", "もどる")}</div>`;
  return `<main class="home">
    <header class="tc"><div class="emoji-xl float">🐺</div>
      <h1 class="title">みんなで<br>ワードウルフ</h1>
      <p class="mt2 b muted">ひとりだけ、お題がちがう…？</p></header>
    ${body}
    <details class="card-pop howto"><summary>📖 遊び方</summary><ol>
      <li>ひとりが「部屋を作る」で部屋を作り、LINEでリンクを送ります。</li>
      <li>みんなは名前を入れて参加。3〜8人で遊べます。</li>
      <li>みんなに「お題」が配られます。でも<b>1人（ウルフ）だけ少しちがうお題</b>！自分がウルフかどうかは分かりません。</li>
      <li>時間内にお題について話し合い、ちがうお題の人をさがします。</li>
      <li>最後に「ウルフだと思う人」に投票。ウルフを当てたら市民の勝ち！</li>
      <li>当てられても、ウルフが市民のお題を当てれば<b>逆転勝ち</b>（設定でON/OFF）。</li>
    </ol></details></main>`;
}

const center = (html) => `<main class="center">${html}</main>`;

function joinView() {
  return `<main class="join">
    <div class="tc"><div class="emoji-l float">🐺</div>
      <h1 class="ttl x2">部屋 ${esc(S.code)} に参加</h1>
      <p class="mt1 b muted">いま ${S.players.length} 人が参加中</p></div>
    <div class="card-pop stack">
      <label class="lb" for="jname">あなたの名前</label>
      <input class="input-pop" id="jname" maxlength="12" placeholder="例：ゆうと" autocomplete="off">
      ${btn("btn-pop", "join", S.busy.join ? "参加中…" : "参加する", busyAttr("join"))}
    </div>
    ${btn("link-btn", "home", "トップへもどる")}</main>`;
}

function title(emoji, text, sub) {
  return `<div class="tc"><div class="emoji-m">${emoji}</div><h2 class="ttl">${text}</h2>${sub ? `<p class="mt1 b muted">${sub}</p>` : ""}</div>`;
}

function lobbyView() {
  const r = S.room, host = isHost(), ps = S.players;
  const canStart = ps.length >= MIN_PLAYERS;
  const url = roomUrl(r.code);
  const lineText = `ワードウルフであそぼう！🐺\n部屋コード：${r.code}\n${url}`;
  const chip = (on, act, val, label) => `<button class="chip ${on ? "on" : ""}" data-a="${act}" data-v="${esc(val)}" ${host ? "" : "disabled"}>${label}</button>`;
  return `
    <div class="card-pop tc">
      <p class="b muted">部屋コード</p>
      <p class="room-code">${esc(r.code)}</p>
      <div class="stack-s mt4">
        <a class="btn-pop line" href="https://line.me/R/share?text=${encodeURIComponent(lineText)}" target="_blank" rel="noreferrer">💬 LINEで送る</a>
        ${btn("btn-sub", "copy", "📋 URLをコピー")}
      </div>
    </div>
    <div class="card-pop">
      <h3 class="lg xb mb3">参加者（${ps.length}/8人）</h3>
      <ul class="plist">${ps.map((p) => `<li><span class="ic">${p.id === r.host_player_id ? "👑" : "🙂"}</span>${esc(p.name)}${p.id === S.myId ? '<span class="you">あなた</span>' : ""}</li>`).join("")}</ul>
      ${canStart ? "" : `<p class="mt3 tc b muted">あと ${MIN_PLAYERS - ps.length} 人で始められます</p>`}
    </div>
    <div class="card-pop stack">
      <h3 class="lg xb">⚙️ 設定 ${host ? "" : `<span class="sm muted">（ホストの${esc(hostName())}さんが決めます）</span>`}</h3>
      <div><p class="mb2 b">話し合い時間</p><div class="grid5">${[1, 2, 3, 4, 5].map((m) => chip(r.discussion_seconds === m * 60, "set-time", m * 60, `${m}分`)).join("")}</div></div>
      <div><p class="mb2 b">ウルフの人数</p><div class="grid2">${[1, 2].map((n) => chip(r.wolf_count === n, "set-wolf", n, `${n}人`)).join("")}</div>
        ${r.wolf_count === 2 && ps.length < 5 ? '<p class="mt2 sm b muted">※5人未満のときはウルフ1人になります</p>' : ""}</div>
      <div><p class="mb2 b">お題のジャンル</p><div class="grid2">${GENRES.map((g) => chip(r.genre === g.id, "set-genre", g.id, `${g.emoji} ${g.label}`)).join("")}</div></div>
      <div><p class="mb2 b">逆転ルール（ウルフがお題を当てたら逆転）</p><div class="grid2">${chip(r.reverse_rule, "set-rev", "1", "ON")}${chip(!r.reverse_rule, "set-rev", "0", "OFF")}</div></div>
    </div>
    ${host
      ? btn("btn-pop", "start", S.busy.start ? "準備中…" : "ゲームスタート！", !canStart || S.busy.start ? "disabled" : "")
      : `<p class="tc lg b muted">ホストの${esc(hostName())}さんがスタートするのを待っています…</p>`}`;
}

function wordCard(word) {
  return `<button class="card-pop wordcard" data-a="toggle-card">${S.wordShown
    ? `<p class="b muted">あなたのお題</p><p class="word pop-in">${esc(word)}</p><p class="sm b muted">🙈 タップでかくす</p>`
    : `<div class="emoji-m">👀</div><p class="xl xb">タップしてお題を見る</p><p class="sm b muted">となりの人に見られないように！</p>`}</button>`;
}

function revealView() {
  const r = S.room, m = me(), ps = participants();
  const readyCount = ps.filter((p) => p.ready).length;
  return `${title("🤫", "お題を確認しよう", `ジャンル：${esc(genreLabel(r.genre))}`)}
    ${wordCard(m.word)}
    <p class="tc sm b muted">あなたが市民かウルフかは、まだひみつ…</p>
    ${!m.ready ? btn("btn-yellow", "ready", S.busy.ready ? "送信中…" : "✔ 確認した！", busyAttr("ready")) : '<p class="tc lg xb okc">✅ 確認済み</p>'}
    <div class="card-pop"><p class="mb2 b">確認した人 ${readyCount}/${ps.length}</p>
      <div class="pills">${ps.map((p) => `<span class="pill ${p.ready ? "done" : ""}">${esc(p.name)}</span>`).join("")}</div></div>
    ${isHost()
      ? btn("btn-pop", "to-discussion", S.busy["to-discussion"] ? "準備中…" : `話し合いスタート！${readyCount < ps.length ? "（全員まだ）" : ""}`, busyAttr("to-discussion"))
      : `<p class="tc b muted">全員が確認したらホストの${esc(hostName())}さんが始めます</p>`}`;
}

function remaining() {
  if (!S.room?.ends_at) return 0;
  return Math.max(0, Math.ceil((new Date(S.room.ends_at).getTime() - Date.now()) / 1000));
}
function discussionView() {
  const rem = remaining(), m = me();
  return `${title("💬", "話し合いタイム", "お題について話して、ちがう人をさがそう！")}
    <div class="card-pop tc" id="timer-card">
      <p class="timer" id="timer">${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")}</p>
      <p class="mt2 xl xb" id="timeup" ${rem === 0 ? "" : "hidden"}>時間切れ！</p>
    </div>
    ${btn("btn-sub", "toggle-word", S.showWord ? "🙈 お題をかくす" : "👀 自分のお題を見る")}
    ${S.showWord ? `<div class="card-pop pop-in tc"><p class="b muted">あなたのお題</p><p class="x4 xb deep">${esc(m.word)}</p></div>` : ""}
    ${isHost() ? `<div class="grid2 big mt2">${btn("btn-yellow", "extend", "＋ 1分延長", busyAttr("extend"))}${btn("btn-pop", "to-voting", "🗳️ 投票へ", busyAttr("to-voting"))}</div>` : ""}`;
}

function votingView() {
  const m = me(), ps = participants();
  const votedCount = ps.filter((p) => p.vote_for).length;
  let body;
  if (!m.vote_for) {
    body = `<div class="stack-s">${ps.filter((p) => p.id !== m.id).map((p) =>
      `<button class="vote-btn ${S.selected === p.id ? "on" : ""}" data-a="select" data-v="${p.id}"><span class="x2">${S.selected === p.id ? "🐺" : "🙂"}</span>${esc(p.name)}</button>`).join("")}</div>
      ${btn("btn-pop", "vote", S.busy.vote ? "送信中…" : "この人に投票する", !S.selected || S.busy.vote ? "disabled" : "")}`;
  } else {
    body = `<div class="card-pop tc"><p class="emoji-s">✅</p><p class="mt2 lg xb">投票しました！</p><p class="muted">みんなの投票を待っています…</p></div>`;
  }
  return `${title("🗳️", "投票タイム", "ウルフだと思う人を1人えらんでね")}
    ${body}
    <div class="card-pop"><p class="mb2 b">投票済み ${votedCount}/${ps.length}</p>
      <div class="pills">${ps.map((p) => `<span class="pill ${p.vote_for ? "done" : ""}">${p.vote_for ? "✓ " : ""}${esc(p.name)}</span>`).join("")}</div></div>
    ${isHost() && votedCount > 0 && votedCount < ps.length
      ? `${btn("btn-sub", "close-vote", S.busy["close-vote"] ? "集計中…" : `投票を締め切る（${votedCount}/${ps.length}人）`, busyAttr("close-vote"))}
         <p class="tc sm b muted">投票しない人がいて進まないときに使ってね</p>` : ""}`;
}

function resultStage() {
  const k = S.room.round;
  if (!S.resultStart[k]) S.resultStart[k] = Date.now();
  const t = Date.now() - S.resultStart[k];
  return t < 2200 ? 0 : t < 4200 ? 1 : 2;
}
function resultView() {
  const r = S.room, m = me(), ps = participants();
  const tally = tallyVotes(ps);
  const winner = decideWinner(tally, r.reverse_rule, r.wolf_guess_correct);
  const wolves = ps.filter((p) => p.is_wolf);
  const chosen = ps.find((p) => p.id === tally.chosenId);
  const stage = resultStage();
  if (stage === 0) return `<div class="drum"><div class="emoji drumroll">🥁</div><p class="mt6 x2 xb">投票結果は…</p></div>`;
  const sorted = [...ps].sort((a, b) => (tally.counts[b.id] ?? 0) - (tally.counts[a.id] ?? 0));
  let html = `
    <div class="card-pop tc"><p class="b muted">いちばん票を集めたのは</p>
      ${chosen ? `<p class="mt1 x4 xb">${esc(chosen.name)}</p>` : '<p class="mt1 x2 xb">同票で決まらず…！</p>'}</div>
    <div class="card-pop"><ul class="bars">${sorted.map((p) => `<li><span class="nm">${esc(p.name)}</span>
      <div class="track"><div class="fill" style="width:${ps.length ? ((tally.counts[p.id] ?? 0) / ps.length) * 100 : 0}%"></div></div>
      <span class="n">${tally.counts[p.id] ?? 0}票</span></li>`).join("")}</ul></div>`;
  if (stage < 2) return html;
  html += `<div class="card-pop tc"><p class="b muted">ウルフは…</p>
      <p class="mt1 x4 xb wolfc">🐺 ${wolves.map((w) => esc(w.name)).join("・")}</p>
      <div class="words2"><div class="c"><p class="sm b muted">市民のお題</p><p class="x2 xb deep">${esc(r.citizen_word)}</p></div>
        <div class="w"><p class="sm b muted">ウルフのお題</p><p class="x2 xb wolfc">${esc(r.wolf_word)}</p></div></div></div>`;
  if (winner === "pending") {
    let inner;
    if (r.wolf_guess) {
      inner = `<p class="lg b">ウルフの答え：<span class="x2 xb wolfc">「${esc(r.wolf_guess)}」</span></p>
        ${isHost() ? `<div class="grid2 big">${btn("btn-yellow", "judge", "⭕ 正解", `data-v="1" ${busyAttr("judge")}`)}${btn("btn-sub", "judge", "❌ ハズレ", `data-v="0" ${busyAttr("judge")}`)}</div>`
          : `<p class="b muted">ホストの${esc(hostName())}さんが判定中…</p>`}`;
    } else if (m.id === chosen?.id) {
      inner = `<input class="input-pop tc" id="guess" placeholder="市民のお題は？" maxlength="30" autocomplete="off">
        ${btn("btn-pop", "guess", S.busy.guess ? "送信中…" : "答える", busyAttr("guess"))}`;
    } else inner = `<p class="b muted">${esc(chosen?.name)}さんが考えています…</p>`;
    html += `<div class="card-pop stack-s tc"><p class="xl xb">⚡ ウルフの逆転チャンス！</p><p class="muted">ウルフが市民のお題を当てたら逆転勝ち</p>${inner}</div>`;
  } else {
    html += `<div class="winner ${winner} pop-in"><p class="emoji-l">${winner === "citizen" ? "🎉" : "🐺"}</p>
        <p class="mt2 x3 xb">${winner === "citizen" ? "市民の勝ち！" : "ウルフの勝ち！"}</p>
        ${r.wolf_guess_correct === true ? '<p class="mt1 b">お題を当てて大逆転！</p>' : ""}
        ${!tally.wolfCaught ? '<p class="mt1 b">ウルフはにげきった！</p>' : ""}</div>
      ${isHost()
        ? `<div class="stack-s">${btn("btn-pop", "again", S.busy.again ? "準備中…" : "👑 もう一回遊ぶ", busyAttr("again"))}${btn("btn-sub", "to-lobby", "設定を変える（待機画面へ）", busyAttr("to-lobby"))}</div>`
        : `<p class="tc b muted">ホストの${esc(hostName())}さんが次のラウンドを始めるのを待っています</p>`}`;
    confettiOnce(`${r.round}-${winner}`);
  }
  return html;
}

let confettiKey = "";
function confettiOnce(k) {
  if (confettiKey === k) return; confettiKey = k;
  const box = document.getElementById("confetti"); box.innerHTML = "";
  for (let i = 0; i < 40; i++) {
    const s = document.createElement("span");
    s.textContent = ["🎉", "✨", "⭐", "🎊"][i % 4];
    s.style.left = Math.random() * 100 + "%";
    s.style.animation = `confetti-fall ${2.5 + Math.random() * 2}s ${Math.random() * 1.5}s ease-in forwards`;
    box.appendChild(s);
  }
  setTimeout(() => { if (confettiKey === k) box.innerHTML = ""; }, 6500);
}

function roomView() {
  if (S.loading) return center(`<div class="emoji-l float">🐺</div><p class="mt4 b muted">読み込み中…</p>`);
  if (S.notFound || !S.room) return center(`<p class="x5">🤔</p><p class="mt4 xl xb">部屋が見つかりません</p><div class="mt6" style="width:100%">${btn("btn-pop", "home", "トップへ")}</div>`);
  const m = me();
  if (!m) return joinView();
  const r = S.room;
  let body;
  if (r.status !== "lobby" && !m.word) body = `<div class="card-pop tc"><p class="emoji-s">⏳</p><p class="mt3 lg xb">ゲーム中です</p><p class="mt1 muted">次のラウンドから参加できます</p></div>`;
  else if (r.status === "lobby") body = lobbyView();
  else if (r.status === "reveal") body = revealView();
  else if (r.status === "discussion") body = discussionView();
  else if (r.status === "voting") body = votingView();
  else body = resultView();
  return `<main><div class="topbar"><span>🐺 部屋 ${esc(r.code)}</span><span>${esc(m.name)}${isHost() ? "（ホスト）" : ""}</span></div>${body}</main>`;
}

/* ---------------- 描画（入力欄の文字とフォーカスは残す） ---------------- */
let lastHtml = "", lastPhase = "";
function render() {
  const html = S.view === "home" ? homeView() : roomView();
  const phase = `${S.view}|${S.code}|${S.room?.status}|${S.room?.round}`;
  if (phase !== lastPhase) { // 画面が切り替わったらその画面用の表示状態を戻す
    if (lastPhase) { S.showWord = false; S.wordShown = false; S.selected = null; document.getElementById("confetti").innerHTML = ""; confettiKey = ""; }
    lastPhase = phase;
  }
  if (html === lastHtml) return;
  const active = document.activeElement && document.activeElement.id;
  const sel = active ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  $app.innerHTML = html; lastHtml = html;
  for (const el of $app.querySelectorAll("input[id]")) if (inputs[el.id] != null) el.value = inputs[el.id];
  if (active) { const el = document.getElementById(active); if (el) { el.focus(); try { el.setSelectionRange(sel[0], sel[1]); } catch {} } }
}

/* ---------------- タイマー（時間切れは誰の画面からでも投票へ） ---------------- */
setInterval(() => {
  const r = S.room;
  if (S.view === "room" && r) {
    if (r.status === "discussion") {
      const rem = remaining();
      const t = document.getElementById("timer"), card = document.getElementById("timer-card"), up = document.getElementById("timeup");
      if (t) { t.textContent = `${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")}`; t.classList.toggle("urgent", rem <= 10); }
      if (card) card.classList.toggle("urgent-card", rem <= 10);
      if (up) up.hidden = rem !== 0;
      const k = `${r.id}|${r.round}|${r.ends_at}`;
      if (rem === 0 && r.ends_at && S.movedKey !== k && me()?.word) {
        S.movedKey = k;
        updateRoom(r.id, { status: "voting" }, "discussion").catch(() => { S.movedKey = ""; });
      }
    }
    if (r.status === "voting") {
      const ps = participants();
      const k = `${r.id}|${r.round}`;
      if (ps.length > 0 && ps.every((p) => p.vote_for) && S.finishedKey !== k) {
        S.finishedKey = k;
        updateRoom(r.id, { status: "result" }, "voting").catch(() => { S.finishedKey = ""; });
      }
    }
    if (r.status === "result") render(); // 結果発表の演出を進める
  }
}, 250);

/* ---------------- ボタン ---------------- */
async function busy(k, fn) {
  if (S.busy[k]) return;
  S.busy[k] = true; render();
  try { await fn(); } catch (e) { fail(e); } finally { S.busy[k] = false; render(); }
}
const A = {
  "mode-create": () => { S.homeMode = "create"; render(); document.getElementById("name")?.focus(); },
  "mode-join": () => { S.homeMode = "join"; render(); document.getElementById("code")?.focus(); },
  "mode-none": () => { S.homeMode = "none"; render(); },
  home: () => { S.homeMode = "none"; go(null); },
  create: () => {
    const name = (inputs.name || "").trim();
    if (!name) return toast("名前を入れてください", true);
    busy("create", async () => { const r = await createRoom(name); go(r.code); });
  },
  find: () => {
    const c = (inputs.code || "").trim();
    if (!/^\d{4}$/.test(c)) return toast("4桁の部屋コードを入れてください", true);
    busy("find", async () => { const room = await findRoom(c); if (!room) throw new Error("その部屋は見つかりませんでした"); go(c); });
  },
  join: () => {
    const name = (inputs.jname || "").trim();
    if (!name) return toast("名前を入れてください", true);
    busy("join", async () => {
      const room = await findRoom(S.code);
      if (!room) throw new Error("部屋が見つかりません");
      const p = await joinRoom(room, name);
      S.myId = p.id; await refresh();
    });
  },
  copy: async () => {
    try { await navigator.clipboard.writeText(roomUrl(S.room.code)); toast("URLをコピーしました"); }
    catch { toast("コピーできませんでした", true); }
  },
  "set-time": (el) => busy("set", () => updateRoom(S.room.id, { discussion_seconds: +el.dataset.v })),
  "set-wolf": (el) => busy("set", () => updateRoom(S.room.id, { wolf_count: +el.dataset.v })),
  "set-genre": (el) => busy("set", () => updateRoom(S.room.id, { genre: el.dataset.v })),
  "set-rev": (el) => busy("set", () => updateRoom(S.room.id, { reverse_rule: el.dataset.v === "1" })),
  start: () => busy("start", async () => { await startRound(S.room, S.players); await refresh(); }),
  "toggle-card": () => { S.wordShown = !S.wordShown; render(); },
  ready: () => busy("ready", async () => { await updatePlayer(S.myId, { ready: true }); await refresh(); }),
  "to-discussion": () => busy("to-discussion", () =>
    updateRoom(S.room.id, { status: "discussion", ends_at: new Date(Date.now() + S.room.discussion_seconds * 1000).toISOString() }, "reveal")),
  "toggle-word": () => { S.showWord = !S.showWord; render(); },
  extend: () => busy("extend", () => {
    const base = Math.max(Date.now(), new Date(S.room.ends_at ?? Date.now()).getTime());
    return updateRoom(S.room.id, { ends_at: new Date(base + 60000).toISOString() }, "discussion");
  }),
  "to-voting": () => busy("to-voting", () => updateRoom(S.room.id, { status: "voting" }, "discussion")),
  select: (el) => { S.selected = el.dataset.v; render(); },
  vote: () => busy("vote", async () => { if (!S.selected) return; await updatePlayer(S.myId, { vote_for: S.selected }); await refresh(); }),
  "close-vote": () => busy("close-vote", () => updateRoom(S.room.id, { status: "result" }, "voting")),
  guess: () => {
    const g = (inputs.guess || "").trim();
    if (!g) return toast("お題を入れてください", true);
    busy("guess", () => updateRoom(S.room.id, { wolf_guess: g.slice(0, 30) }));
  },
  judge: (el) => busy("judge", () => updateRoom(S.room.id, { wolf_guess_correct: el.dataset.v === "1" })),
  again: () => busy("again", async () => { await startRound(S.room, S.players); await refresh(); }),
  "to-lobby": () => busy("to-lobby", () => updateRoom(S.room.id, { status: "lobby" })),
};
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-a]");
  if (!el || el.disabled) return;
  const f = A[el.dataset.a];
  if (f) { e.preventDefault(); f(el); }
});
document.addEventListener("input", (e) => {
  const el = e.target;
  if (!el.id) return;
  if (el.id === "code") el.value = el.value.replace(/\D/g, "").slice(0, 4);
  inputs[el.id] = el.value;
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const m = { name: "create", code: "find", jname: "join", guess: "guess" }[e.target.id];
  if (m) A[m]();
});

route();
