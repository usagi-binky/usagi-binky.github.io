// 「ちょうだい」のサーバー（Cloudflare Workers）
// 1部屋 = 1 Durable Object。宝箱の場所と終わるターンはここだけが知っていて、画面には送らない。
import { DurableObject } from "cloudflare:workers";

const ORIGINS = ["https://usagi-binky.github.io"];
const ROOM_TTL = 24 * 60 * 60 * 1000;
export const MIN = 2, MAX = 9, GOAL = 3;                 // 2人の時だけ、GOAL点先取の2人用ルールになる
const rnd = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const goldFor = (n) => (n >= 7 ? 3 : n >= 5 ? 2 : 1);       // 宝箱の数。5人からは2個、7人からは3個
const held = (room) => room.treasures || [room.treasure];   // 宝箱を持っている人の番号（前の版で始まった部屋も読める）

/* ---------- ルール（純粋な関数） ---------- */
export function newGame(room) {
  const n = room.players.length;
  room.status = "playing";
  room.first = room.first == null ? rnd(n) : (room.first + 1) % n;
  const seats = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = rnd(i + 1); [seats[i], seats[j]] = [seats[j], seats[i]]; }
  room.duo = n === 2;
  room.score = [0, 0];
  room.treasures = seats.slice(0, goldFor(n));
  room.starts = [...room.treasures];
  room.turn = 1;
  room.endAt = n + 2 + rnd(n);   // 突然終わる。幅をちょうど人数分にすると、席の有利不利が消える（4人なら6〜9）
  room.log = [];
  beginTurn(room);
}
function beginTurn(room) {
  room.holder = (room.first + room.turn - 1) % room.players.length;
  room.phase = "look";           // look → ask → pick（言った人がいる時） → done
  room.want = {};
  room.askers = null;
  if (room.duo) { room.treasures = [rnd(2)]; room.took = null; } // 2人用は、毎回配り直す
}
// 2人用：見ていない方が決めたら、すぐ箱を開けて1点
function openDuo(room, take) {
  if (take) room.treasures = [1 - room.treasures[0]];
  const w = room.treasures[0];
  room.took = take; room.score[w] += 1; room.phase = "open";
  if (room.score[w] >= GOAL) { room.status = "over"; room.players[w].wins += 1; }
}
export function act(room, me, a) {
  const E = (error) => ({ error });
  if (a.type === "start") {
    if (me !== 0) return E("始められるのは、部屋をつくった人だけだよ");
    if (room.status === "playing") return { ok: true };
    if (room.players.length < MIN) return E(MIN + "人そろったら始められるよ");
    newGame(room); return { ok: true };
  }
  if (a.type === "reset") {
    if (me !== 0) return E("やめられるのは、部屋をつくった人だけだよ");
    room.status = "lobby"; return { ok: true };
  }
  if (room.status !== "playing" || a.turn !== room.turn) return { ok: true, stale: true }; // 古い画面からの二度押しは無視
  const isH = me === room.holder;
  if (a.type === "peek") {
    if (!isH) return E("鍵を持ってる人だけが見られるよ");
    if (room.phase === "look") room.phase = "ask";
    return { ok: true };
  }
  if (a.type === "want") {
    if (isH) return E("鍵の人は言えないよ");
    if (room.phase !== "ask" || me in room.want) return { ok: true, stale: true };
    room.want[me] = !!a.yes;
    if (room.duo) { openDuo(room, !!a.yes); return { ok: true }; }
    if (Object.keys(room.want).length === room.players.length - 1) {
      room.askers = Object.keys(room.want).filter((i) => room.want[i]).map(Number);
      room.phase = room.askers.length ? "pick" : "done";
      if (!room.askers.length) room.log.push({ h: room.holder, to: null });
    }
    return { ok: true };
  }
  if (a.type === "pick") {
    if (!isH) return E("選べるのは鍵の人だけだよ");
    if (room.phase !== "pick") return { ok: true, stale: true };
    const to = Number(a.to);
    if (!room.askers.includes(to)) return E("「ちょうだい」と言った人から選んでね");
    room.treasures = held(room).map((x) => (x === me ? to : x === to ? me : x));
    room.log.push({ h: me, to });
    room.phase = "done";
    return { ok: true };
  }
  if (a.type === "next" && room.duo) {
    if (room.phase !== "open") return { ok: true, stale: true };
    room.turn += 1; beginTurn(room); return { ok: true };
  }
  if (a.type === "next") {
    if (!isH) return E("鍵の人が進めるよ");
    if (room.phase !== "done") return { ok: true, stale: true };
    if (room.turn >= room.endAt) {
      room.status = "over"; room.phase = null;
      held(room).forEach((i) => { room.players[i].wins += 1; });
    } else { room.turn += 1; beginTurn(room); }
    return { ok: true };
  }
  return E("わからない操作だよ");
}
// その人が見ていいものだけを返す
export function view(room, me) {
  const v = { code: room.code, rev: room.rev, me, status: room.status, min: MIN, max: MAX, gold: goldFor(room.players.length),
    players: room.players.map((p) => ({ name: p.name, wins: p.wins })) };
  if (room.duo && room.status !== "lobby") {
    v.duo = true; v.score = room.score; v.goal = GOAL;
    if (room.phase === "open") { v.open = room.treasures[0]; v.took = room.took; v.decider = 1 - room.holder; } // 開けたあとだけ送る
  }
  if (room.status === "playing") {
    v.turn = room.turn; v.holder = room.holder; v.phase = room.phase;
    v.waiting = room.players.length - 1 - Object.keys(room.want).length;
    v.said = me in room.want ? room.want[me] : null;
    v.askers = room.askers;
    // 中身は鍵の人だけ。交換したあとは、本人にも送らない
    if (me === room.holder && room.phase !== "done" && room.phase !== "open") v.mine = held(room).includes(me);
    if (me === room.holder && room.phase === "done") v.swapped = room.log[room.log.length - 1].to != null; // 相手の名前は、本人の画面にも残さない（のぞき見対策）
  }
  if (room.status === "over") { v.winners = held(room); v.starts = room.starts || [room.start]; v.winner = v.winners[0]; v.start = v.starts[0]; v.log = room.log; }
  return v;
}

/* ---------- 部屋 ---------- */
const GONE = { error: "この部屋の参加者じゃないみたい", status: 403 };
export class Room extends DurableObject {
  async load() { return (await this.ctx.storage.get("room")) || null; }
  async save(room) {
    room.rev = (room.rev || 0) + 1;
    await this.ctx.storage.put("room", room);
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL);
  }
  async alarm() { await this.ctx.storage.deleteAll(); }
  async create(code, name) {
    if (await this.load()) return { taken: true };
    const token = crypto.randomUUID();
    const room = { code, rev: 0, status: "lobby", first: null, players: [{ name, token, wins: 0 }] };
    await this.save(room);
    return { token, state: view(room, 0) };
  }
  async join(name, token) {
    const room = await this.load();
    if (!room) return { error: "その部屋は見つからないよ。あいことばを確かめてね", status: 404 };
    const i = room.players.findIndex((p) => p.token === token);
    if (i >= 0) return { token, state: view(room, i) };
    if (room.status === "playing") return { error: "今ゲーム中だよ。終わったら入れるよ", status: 409 };
    if (room.players.length >= MAX) return { error: "この部屋は" + MAX + "人でいっぱいだよ", status: 409 };
    if (room.players.some((p) => p.name === name)) return { error: "同じ名前の人がいるよ。ちがう名前にしてね", status: 409 };
    const t = crypto.randomUUID();
    room.players.push({ name, token: t, wins: 0 });
    room.status = "lobby";
    await this.save(room);
    return { token: t, state: view(room, room.players.length - 1) };
  }
  async state(token) {
    const room = await this.load();
    const me = room ? room.players.findIndex((p) => p.token === token) : -1;
    return me < 0 ? GONE : { state: view(room, me) };
  }
  async act(token, a) {
    const room = await this.load();
    const me = room ? room.players.findIndex((p) => p.token === token) : -1;
    if (me < 0) return GONE;
    const r = act(room, me, a);
    if (r.error) return { error: r.error, status: 400 };
    if (!r.stale) await this.save(room);
    return { state: view(room, me) };
  }
}

/* ---------- 入口 ---------- */
const cleanName = (s) => String(s ?? "").trim().slice(0, 8);
const cleanCode = (s) => String(s ?? "").replace(/\D/g, "").slice(0, 4);
export default {
  async fetch(req, env) {
    const o = req.headers.get("Origin");
    const h = { "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0], "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" };
    if (req.method === "OPTIONS") return new Response(null, { headers: h });
    const json = ({ status, ...obj }) => new Response(JSON.stringify(obj), { status: status || (obj.error ? 400 : 200),
      headers: { ...h, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    const url = new URL(req.url);
    const room = (code) => env.ROOM.get(env.ROOM.idFromName(code));
    try {
      if (req.method === "GET" && url.pathname === "/api/state") {
        const code = cleanCode(url.searchParams.get("code"));
        if (code.length !== 4) return json(GONE);
        return json(await room(code).state(url.searchParams.get("token") || ""));
      }
      if (req.method !== "POST") return json({ error: "見つからないよ", status: 404 });
      const b = await req.json();
      if (url.pathname === "/api/create" || url.pathname === "/api/join") {
        const name = cleanName(b.name);
        if (!name) return json({ error: "名前を入れてね" });
        if (url.pathname === "/api/join") {
          const code = cleanCode(b.code);
          if (code.length !== 4) return json({ error: "あいことばは4けたの数字だよ" });
          return json(await room(code).join(name, String(b.token || "")));
        }
        for (let i = 0; i < 12; i++) {
          const code = String(1000 + rnd(9000));
          const r = await room(code).create(code, name);
          if (!r.taken) return json(r);
        }
        return json({ error: "部屋がいっぱいみたい。少し待ってね", status: 503 });
      }
      if (url.pathname === "/api/act") {
        const code = cleanCode(b.code);
        if (code.length !== 4) return json(GONE);
        return json(await room(code).act(String(b.token || ""), { type: b.type, turn: b.turn, yes: b.yes, to: b.to }));
      }
      return json({ error: "見つからないよ", status: 404 });
    } catch (e) {
      return json({ error: "うまくいかなかったよ。もう一度押してね", status: 500 });
    }
  },
};
