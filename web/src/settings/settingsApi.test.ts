import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, loggedOutMessage, networkMessage, serverFailedMessage } from "../api";
import { downloadBackup } from "./backupApi";
import { fetchSettings, patchSettings } from "./settingsApi";

afterEach(() => vi.unstubAllGlobals());

function stub(res: Response | Error) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (res instanceof Error) throw res;
      return res;
    }),
  );
}

async function fail(p: Promise<unknown>): Promise<ApiError> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
}

describe("設定の API のエラー文", () => {
  it("理由が JSON でない 500 は、共通の文にする（HTTP ステータスと API のパスを本文に出さない）。ステータスは詳細に残す", async () => {
    stub(new Response("oops", { status: 500 }));
    const e = await fail(fetchSettings());
    expect(e.message).toBe(serverFailedMessage);
    expect(e.message).not.toMatch(/500|\/api\//);
    expect(e.detail).toBe("HTTP 500");
  });

  it("401 はログインが切れた文にする", async () => {
    stub(new Response("{}", { status: 401 }));
    expect((await fail(patchSettings({ library: "/x" }))).message).toBe(loggedOutMessage);
  });

  it("サーバーが理由を返したら、頭の文（what）の後ろに続ける。既定の頭の文は「設定を保存できませんでした。」", async () => {
    stub(new Response(JSON.stringify({ error: "保存先は絶対パスで指定してください。" }), { status: 400 }));
    expect((await fail(patchSettings({ library: "x" }))).message).toBe("設定を保存できませんでした。保存先は絶対パスで指定してください。");
    stub(new Response(JSON.stringify({ error: "理由" }), { status: 400 }));
    expect((await fail(patchSettings({ library: "x" }, "保存先を保存できませんでした。"))).message).toBe("保存先を保存できませんでした。理由");
  });

  it("通信の失敗は共通の通信失敗の文にする", async () => {
    stub(new TypeError("Failed to fetch"));
    expect((await fail(fetchSettings())).message).toBe(networkMessage);
  });
});

describe("バックアップの API のエラー文", () => {
  it("理由が JSON でない 502 は、共通の文にする（ステータスと API のパスを本文に出さない）", async () => {
    stub(new Response("bad gateway", { status: 502 }));
    const e = await fail(downloadBackup());
    expect(e.message).toBe(serverFailedMessage);
    expect(e.message).not.toMatch(/502|\/api\//);
    expect(e.detail).toBe("HTTP 502");
  });

  it("サーバーが理由を返したら、「バックアップをダウンロードできませんでした。」の後ろに続ける", async () => {
    stub(new Response(JSON.stringify({ error: "理由" }), { status: 500 }));
    expect((await fail(downloadBackup())).message).toBe("バックアップをダウンロードできませんでした。理由");
  });

  it("401 と通信の失敗は共通の文にする", async () => {
    stub(new Response("{}", { status: 401 }));
    expect((await fail(downloadBackup())).message).toBe(loggedOutMessage);
    stub(new TypeError("Failed to fetch"));
    expect((await fail(downloadBackup())).message).toBe(networkMessage);
  });
});
