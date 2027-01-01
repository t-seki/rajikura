import { MantineProvider } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Show } from "./api";
import { ShowsPage } from "./ShowsPage";

const show: Show = {
  name: "番組B",
  enabled: true,
  split: "none",
  check_title: true,
  weekly: [{ station: "TBS", weekday: 4, start: "00:00" }],
};

/** サーバーの 409（局は ID）。failed は、できなかった操作。 */
const overlap = (failed: string) => ({
  error: `番組「番組A」の毎週の予約（TBS 木 24:00）と期間が重なるため、${failed}。どちらかの開始日か終了日を直してください。`,
  reason: "weekly_overlap",
  showName: "番組A",
  station: "TBS",
  weekday: 4,
  start: "00:00",
});

const path = `/api/shows/${encodeURIComponent(show.name)}`;

function mockApi(enabled: boolean, stations: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
      if (key === "GET /api/shows") return json(200, [{ ...show, enabled }]);
      if (key === "GET /api/stations") return stations();
      if (key === `GET ${path}`) return json(200, { ...show, enabled, onces: [] });
      if (key === `PUT ${path}`) return json(409, overlap("保存できませんでした"));
      if (key === `PUT ${path}/enabled`) return json(409, overlap("有効にできませんでした"));
      return json(404, {});
    }),
  );
}

const stationsOK = () => new Response(JSON.stringify([{ id: "TBS", name: "TBSラジオ" }]));

const renderPage = () =>
  render(
    <MantineProvider env="test">
      <Notifications />
      <ShowsPage />
    </MantineProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  notifications.clean();
});

describe("毎週の予約の重なり", () => {
  it("Given 番組の編集の画面で重なる毎週の予約を入力した、When 保存する、Then 重なる番組の名前・局名・曜日・時刻の入った文が出て、入力は残る", async () => {
    mockApi(true, stationsOK);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /を編集$/ }));
    const dialog = await screen.findByRole("dialog");
    const start = within(dialog).getByLabelText(/開始時刻/);
    await user.clear(start);
    await user.type(start, "24:00");
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe(
      "番組「番組A」の毎週の予約（TBSラジオ 木 24:00）と期間が重なるため、保存できませんでした。どちらかの開始日か終了日を直してください。",
    );
    expect(start).toHaveValue("24:00");
  });

  it("Given 番組の画面で、重なる毎週の予約を持つ無効な番組、When 有効に戻す、Then 「有効にできませんでした。」の文が出る", async () => {
    mockApi(false, stationsOK);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("switch", { name: /を有効にする$/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "番組「番組A」の毎週の予約（TBSラジオ 木 24:00）と期間が重なるため、有効にできませんでした。どちらかの開始日か終了日を直してください。",
    );
    expect(screen.getByRole("switch")).not.toBeChecked();
  });

  it("局の一覧を読めなければ、局 ID のまま出す", async () => {
    mockApi(false, () => new Response("{}", { status: 502 }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("switch", { name: /を有効にする$/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(overlap("有効にできませんでした").error);
  });
});
