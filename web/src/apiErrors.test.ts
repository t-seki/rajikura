import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, changePassword, fetchMe, loggedOutMessage, networkMessage, serverFailedMessage } from "./api";
import { addOnces, getGuide } from "./guide/api";
import { listKeywords } from "./keywords/keywordsApi";
import { listJobs } from "./jobs/jobsApi";
import { fetchIdp } from "./settings/idpApi";
import { listFolders } from "./settings/foldersApi";
import { listShows } from "./shows/api";
import { createToken, deleteToken, listTokens } from "./tokens/tokensApi";
import { fetchNotificationStatus, listNotifications, markNotificationRead, markNotificationsRead } from "./notifications/notificationsApi";

// 画面から API を呼ぶ層のエラー文が、ファイルによらず 1 つの形になること（message に HTTP ステータスや /api/ のパスを入れず、detail に持つ）。
const calls: [string, () => Promise<unknown>][] = [
  ["api.ts の fetchMe", fetchMe],
  ["api.ts の changePassword", () => changePassword("a", "b")],
  ["shows/api.ts", listShows],
  ["guide/api.ts の getJSON", () => getGuide("2026-01-01")],
  ["guide/api.ts の addOnces", () => addOnces("番組", [{ station: "TBS", start: "20260101050000" }])],
  ["keywordsApi.ts", listKeywords],
  ["jobsApi.ts", () => listJobs([])],
  ["idpApi.ts", fetchIdp],
  ["foldersApi.ts", () => listFolders("")],
  ["tokensApi.ts の listTokens", listTokens],
  ["tokensApi.ts の createToken", () => createToken("手元の CLI")],
  ["tokensApi.ts の deleteToken", () => deleteToken(1)],
  ["notificationsApi.ts の listNotifications", listNotifications],
  ["notificationsApi.ts の markNotificationsRead", markNotificationsRead],
  ["notificationsApi.ts の markNotificationRead", () => markNotificationRead(1)],
  ["notificationsApi.ts の fetchNotificationStatus", fetchNotificationStatus],
];

function respond(status: number, body?: string) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body ?? "", { status })));
}

afterEach(() => vi.unstubAllGlobals());

describe.each(calls)("%s", (name, call) => {
  it("本文が JSON でない 500 は、既定の文で、HTTP ステータスは detail にだけ持つ", async () => {
    respond(500, "<html>oops</html>");
    const e = await call().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).message).toBe(serverFailedMessage);
    expect((e as ApiError).message).not.toMatch(/500|\/api\//);
    expect((e as ApiError).detail).toBe("HTTP 500");
  });

  // fetchMe の 401 は「ログインしていない」という状態で、エラーにしない
  it.skipIf(name === "api.ts の fetchMe")("401 は、ログインが切れた文 1 つにする", async () => {
    respond(401, JSON.stringify({ error: "unauthorized" }));
    const e = await call().catch((x: unknown) => x);
    expect((e as ApiError).message).toBe("ログインが切れました。ログインし直してください。");
    expect((e as ApiError).message).toBe(loggedOutMessage);
  });

  it("fetch が TypeError を投げたら、通信の文にして、英語の文は message に出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const e = await call().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).message).toBe("サーバーにつながりませんでした。通信を確かめてください。");
    expect((e as ApiError).message).toBe(networkMessage);
  });
});

describe("サーバーが error を返したとき", () => {
  it("操作の名前（what）の後ろに、サーバーの文を 2 文目として続ける", async () => {
    respond(400, JSON.stringify({ error: "名前が重なっています。" }));
    const e = await listShows().catch((x: unknown) => x);
    expect((e as ApiError).message).toBe("番組の一覧を読み込めませんでした。名前が重なっています。");
    expect((e as ApiError).detail).toBe("HTTP 400");
  });
});

describe("トークンと通知の API（操作の名前の連結）", () => {
  it("トークンの発行が理由つきで失敗したら、「発行できませんでした。」の後ろに理由を続ける。ステータスとパスは message に出さない", async () => {
    respond(400, JSON.stringify({ error: "名前を入れてください。" }));
    const e = (await createToken("x").catch((x: unknown) => x)) as ApiError;
    expect(e.message).toBe("API トークンを発行できませんでした。名前を入れてください。");
    expect(e.message).not.toMatch(/400|\/api\//);
    expect(e.detail).toBe("HTTP 400");
  });

  it("通知の既読が理由つきで失敗したら、「既読にできませんでした。」の後ろに理由を続ける", async () => {
    respond(404, JSON.stringify({ error: "通知がありません。" }));
    const e = (await markNotificationRead(9).catch((x: unknown) => x)) as ApiError;
    expect(e.message).toBe("通知を既読にできませんでした。通知がありません。");
  });

  it("理由が空なら、操作の名前を付けず、サーバーが処理できなかった文にする", async () => {
    respond(500, JSON.stringify({ error: "" }));
    const e = (await listTokens().catch((x: unknown) => x)) as ApiError;
    expect(e.message).toBe(serverFailedMessage);
  });
});
