// 番組の管理の API（internal/server/shows.go）を呼ぶ。

import { ApiError, apiErrorOf, apiFetch } from "../api";

/**
 * 毎週の予約。weekday は放送日の曜日（0 = 日曜）、start は HH:MM、from は開始日、until は終了日（どちらも放送日の YYYY-MM-DD で、
 * その放送日を含む。省くか空なら制限なし）。
 */
export type Weekly = { station: string; weekday: number; start: string; from?: string; until?: string };

/**
 * 番組の分割番組の設定（ADR 0003）。"none" は分割番組でない（同じ日に 2 回当たっても別々のファイル）、"join" は分割番組で
 * パートを 1 つのファイルにつなぐ、"separate" は分割番組でパートごとに -1・-2 のファイルにする。
 */
export type SplitMode = "none" | "join" | "separate";

export type Show = {
  name: string;
  enabled: boolean;
  split: SplitMode;
  check_title: boolean;
  weekly: Weekly[];
  /** 次の放送予定（その番組の waiting のジョブの放送回のうち、開始時刻が今より後のいちばん早いものの開始時刻）。一覧でだけ付き、無効な番組には付かない。 */
  next_airing?: string;
  /** 当たらない日（枠の開始時刻が今より後のもの。枠の開始時刻の順）。一覧でだけ付き、無い番組と無効な番組には付かない。 */
  unmatched_days?: UnmatchedDay[];
};

/** 当たらない日に添える放送回（番組名・開始・終了）。 */
export type UnmatchedAiring = { title: string; start: string; end: string };

/**
 * 当たらない日（毎週の予約の枠に、その開始時刻で始まる放送回が番組表に無い放送日）。day は放送日（YYYY-MM-DD）、start は枠の開始時刻。
 * covering はその時刻を含む放送回（無ければ null）、titled は同じ局・同じ放送日で番組名の合う放送回。
 */
export type UnmatchedDay = { day: string; station: string; start: string; covering: UnmatchedAiring | null; titled: UnmatchedAiring[] };

/**
 * radiko の局（GET /api/stations）。areaName は局のエリアの名前（都道府県名）、areaId は局のエリアの ID、outOfArea は自分のエリアの外の局か
 * （今日の放送日の、自分のエリアの番組表の局一覧に無いか）。どれも、サーバーが分からないときは付かない。
 */
export type Station = { id: string; name: string; areaName?: string; areaId?: string; outOfArea?: boolean };

export type ShowName = { found: boolean; day: string; name?: string; title?: string };

/** 失敗の応答を ApiError にして投げる。what は「〜できませんでした。」で終わる 1 文で、サーバーの error があればその前に付く。 */
async function fail(res: Response, what: string): Promise<never> {
  throw await apiErrorOf(res, what);
}

/**
 * 毎週の予約の重なりの 409（reason: weekly_overlap。ADR 0047）なら、画面に出す ApiError にする。それ以外は null。
 * サーバーの文は「〜できませんでした。」まで言うので、操作の名前は付けない。文の局 ID は局名に置き換える（局の一覧を読めなければ ID のまま）。
 */
async function weeklyOverlapOf(res: Response): Promise<ApiError | null> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown; reason?: unknown; station?: unknown };
  if (body.reason !== "weekly_overlap" || typeof body.error !== "string") return null;
  let text = body.error;
  if (typeof body.station === "string") {
    const id = body.station;
    const name = await listStations().then(
      (ss) => ss.find((s) => s.id === id)?.name,
      () => undefined,
    );
    // 番組の名前に同じ並びがあっても置き換えないように、いちばん後ろの「（局 ID 」だけを置き換える。
    const at = text.lastIndexOf(`（${id} `);
    if (name && at >= 0) text = `${text.slice(0, at)}（${name} ${text.slice(at + id.length + 2)}`;
  }
  return new ApiError(text, `HTTP ${res.status}`);
}

async function call<T>(method: string, path: string, what: string, body?: unknown): Promise<T> {
  const res = await apiFetch(path, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 409) {
    const overlap = await weeklyOverlapOf(res.clone());
    if (overlap) throw overlap;
  }
  if (!res.ok) return fail(res, what);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const showPath = (name: string) => `/api/shows/${encodeURIComponent(name)}`;

export const listShows = () => call<Show[]>("GET", "/api/shows", "番組の一覧を読み込めませんでした。");

export const createShow = (show: Show) => call<Show>("POST", "/api/shows", "番組を作成できませんでした。", show);

/** 名前が name の番組を show で丸ごと置き換える。show.name が name と違えば名前の変更。 */
export const replaceShow = (name: string, show: Show) => call<Show>("PUT", showPath(name), "番組を保存できませんでした。", show);

export const deleteShow = (name: string) => call<void>("DELETE", showPath(name), "番組を削除できませんでした。");

export const setShowEnabled = (name: string, enabled: boolean) =>
  call<{ enabled: boolean }>("PUT", `${showPath(name)}/enabled`, "有効・無効を切り替えられませんでした。", { enabled });

export const listStations = () => call<Station[]>("GET", "/api/stations", "局の一覧を読み込めませんでした。");

/** 局・曜日（放送日の曜日。0 = 日曜）・開始時刻（HH:MM）から、番組表の番組名を探す。 */
export const suggestShowName = (station: string, weekday: number, start: string) =>
  call<ShowName>(
    "GET",
    `/api/show-name?${new URLSearchParams({ station, weekday: String(weekday), start })}`,
    "番組表を検索できませんでした。",
  );

/** 番組に属する 1 回の予約（GET /api/shows/{name} の onces）。title などは番組表から引けたときだけ付く。 */
export type Once = {
  id: number;
  stationId: string;
  stationName?: string;
  start: string;
  end?: string;
  title?: string;
  /** 番組表の範囲の放送日なのに、その放送回が番組表に無い（開始時刻が変わった・消えた）。 */
  missing: boolean;
  /** この 1 回の予約を足したキーワードの ID と語。人が足したもの、キーワードを消した後は無い。 */
  keywordId?: number;
  keywordWords?: string;
};

/** GET /api/shows/{name} の応答。 */
export type ShowDetail = Show & { onces?: Once[] };

/** 番組を 1 つ読む。1 回の予約の一覧（onces）が付く。 */
export const getShow = (name: string) => call<ShowDetail>("GET", showPath(name), "番組を読み込めませんでした。");

export const deleteOnce = (name: string, id: number) =>
  call<void>("DELETE", `${showPath(name)}/onces/${id}`, "1 回の予約を削除できませんでした。");
