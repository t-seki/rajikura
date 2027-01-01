// pnpm dev:mock（vite --mode mock）のときだけ、/api をダミーのデータで答える Vite のプラグイン。
// rajikura serve にも radiko にもつながらない。読み出し（GET）に答え、書き込みは、番組表からの予約とその取り消しに使うもの
// （番組の追加・差し替え・削除と、1 回の予約の追加・削除。開発サーバーを止めるまでメモリに覚える。本物の断り方はまねない）と
// POST /api/notifications/read（通知の画面が開くたびに呼ぶ。何もせず本物と同じ形（{"marked": 0}）で答える）だけを受け付け、ほかは 405 で断る。
// GET の口の応答は `satisfies <src の *Api.ts の応答の型>` で型を突き合わせる（形が食い違うと pnpm typecheck が落ちる）。GET の口を足すときも同じにする。
// 型を付けないのは、src が応答の形を読まない POST /api/notifications/read の { marked: 0 } と、エラーの { error }。
// pnpm build の成果物には入らない（vite.config.ts が mode が mock のときだけ足し、apply も serve に限る）。
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type { MeBody } from "../src/api.ts";
import type { GuideAreas, GuideResult, SearchResult } from "../src/guide/api.ts";
import type { JobDetail, JobList } from "../src/jobs/jobsApi.ts";
import type { Keyword, KeywordAiring } from "../src/keywords/keywordsApi.ts";
import type { NotificationList, NotificationStatus } from "../src/notifications/notificationsApi.ts";
import type { SettingsView } from "../src/settings/settingsApi.ts";
import type { Show, ShowDetail, Station } from "../src/shows/api.ts";
import type { ApiToken } from "../src/tokens/tokensApi.ts";
import {
  addMockOnces,
  deleteMockOnce,
  deleteMockShow,
  guideOf,
  jobDetail,
  jobs,
  keywordAirings,
  keywords,
  mockImage,
  oncesOf,
  saveMockShow,
  shows,
  stations,
  tokens,
} from "./data.ts";

function json(res: ServerResponse, body: unknown, status = 200) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/** 要求の本文の JSON を読んで handle に渡す。 */
function withBody<T>(req: IncomingMessage, handle: (body: T) => void) {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk: string) => (raw += chunk));
  req.on("end", () => handle(JSON.parse(raw) as T));
}

/** 番組の追加・差し替え・削除と、1 回の予約の追加・削除。ほかの書き込みなら false。 */
function write(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  if (req.method === "POST" && path === "/api/shows") {
    withBody<Show>(req, (s) => {
      saveMockShow(s);
      json(res, s, 201);
    });
    return true;
  }
  const m = /^\/api\/shows\/([^/]+)(\/onces(?:\/(\d+))?)?$/.exec(path);
  if (!m) return false;
  const name = decodeURIComponent(m[1]);
  if (req.method === "PUT" && !m[2]) {
    withBody<Show>(req, (s) => {
      saveMockShow(s);
      json(res, s);
    });
  } else if (req.method === "DELETE" && !m[2]) {
    deleteMockShow(name);
    res.statusCode = 204;
    res.end();
  } else if (req.method === "POST" && m[2] === "/onces") {
    withBody<{ airings: { station: string; start: string }[] }>(req, ({ airings }) => json(res, { onces: addMockOnces(name, airings) }, 201));
  } else if (req.method === "DELETE" && m[3]) {
    deleteMockOnce(Number(m[3]));
    res.statusCode = 204;
    res.end();
  } else return false;
  return true;
}

function answer(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const img = /^\/mock-images\/(\d+)\.svg$/.exec(path);
  if (img) {
    res.setHeader("Content-Type", "image/svg+xml");
    res.end(mockImage(img[1]));
    return true;
  }
  if (!path.startsWith("/api/")) return false;
  if (req.method === "POST" && path === "/api/notifications/read") return json(res, { marked: 0 }), true;
  if (req.method !== "GET") {
    if (write(req, res, path)) return true;
    json(res, { error: "ダミーのデータの口はこの書き込みを受け付けない" }, 405);
    return true;
  }
  if (path === "/api/me") return json(res, { version: "0.0.0-mock" } satisfies MeBody), true;
  if (path === "/api/guide") {
    const day = url.searchParams.get("day") ?? "";
    return json(res, { day, stations: guideOf(day) } satisfies GuideResult), true;
  }
  if (path === "/api/guide/areas") {
    // 切り替えられない会員種別（非会員）の応答。READMEのスクリーンショットにエリアの切り替えを出さないため
    return json(res, { own: "JP13", switchable: false, pastDays: 7, areas: [{ id: "JP13", name: "東京都" }, { id: "JP27", name: "大阪府" }] } satisfies GuideAreas), true;
  }
  if (path === "/api/guide/search") {
    // 全国の検索（scope=all）は、本物と同じく scope と failedStations を足す（結果はどちらも空）
    const all = url.searchParams.get("scope") === "all" ? ({ scope: "all", failedStations: 0 } as const) : {};
    return json(res, { q: url.searchParams.get("q") ?? "", airings: [], truncated: false, ...all } satisfies SearchResult), true;
  }
  if (path === "/api/stations") return json(res, stations satisfies Station[]), true;
  if (path === "/api/shows") return json(res, shows satisfies Show[]), true;
  const show = /^\/api\/shows\/([^/]+)$/.exec(path);
  if (show) {
    const s = shows.find((x) => x.name === decodeURIComponent(show[1]));
    return s ? (json(res, { ...s, onces: oncesOf(s.name) } satisfies ShowDetail), true) : (json(res, { error: "番組が見つかりません。" }, 404), true);
  }
  if (path === "/api/jobs") {
    const states = (url.searchParams.get("state") ?? "").split(",").filter(Boolean);
    return json(res, { jobs: states.length === 0 ? jobs : jobs.filter((j) => states.includes(j.state)) } satisfies JobList), true;
  }
  const job = /^\/api\/jobs\/(\d+)$/.exec(path);
  if (job) {
    const j = jobs.find((x) => x.id === Number(job[1]));
    return j ? (json(res, jobDetail(j) satisfies JobDetail), true) : (json(res, { error: "ジョブが見つかりません。" }, 404), true);
  }
  if (path === "/api/keywords") return json(res, { keywords } satisfies { keywords: Keyword[] }), true;
  const kwAirings = /^\/api\/keywords\/(\d+)\/airings$/.exec(path);
  if (kwAirings) return json(res, { airings: keywordAirings[Number(kwAirings[1])] ?? [] } satisfies { airings: KeywordAiring[] }), true;
  if (path === "/api/tokens") return json(res, { tokens } satisfies { tokens: ApiToken[] }), true;
  if (path === "/api/settings") {
    return json(res, { settings: { library: "D:\\Radio", preset: "jellyfin" }, secrets: {}, library_set: true, unreadable_secrets: [], last_backup_at: null } satisfies SettingsView), true;
  }
  if (path === "/api/notifications/status") return json(res, { unread: 0, failed: 0, anomalies: [], channel: "none" } satisfies NotificationStatus), true;
  if (path === "/api/notifications") return json(res, { notifications: [] } satisfies NotificationList), true;
  json(res, { error: "ダミーのデータの口に無い API" }, 404);
  return true;
}

export function mockApi(): Plugin {
  return {
    name: "rajikura-mock-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!answer(req, res)) next();
      });
    },
  };
}
