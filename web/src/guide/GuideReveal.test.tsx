// URL の `?airing=` で開いた放送回まで、番組表を送る（Shell を通す）。

import { MantineProvider } from "@mantine/core";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../Shell";
import type { GuideAiring } from "./api";
import { addDays, airingParam, broadcastDayOf } from "./format";

const today = broadcastDayOf(new Date());
const tomorrow = addDays(today, 1);
const airing = (day: string, stationId: string, title: string, hour: number): GuideAiring => ({
  stationId,
  stationName: stationId,
  title,
  start: `${day}T${hour}:00:00+09:00`,
  end: `${day}T${hour + 1}:00:00+09:00`,
  performer: "",
  description: "",
  descriptionParts: [],
  notAvailable: false,
  timeFree30Excluded: false,
  state: "none",
});
const stationsOf = (day: string) =>
  ["TBS", "QRR", "LFR"].map((id) => ({ id, name: id, airings: [airing(day, id, `${id}の昼`, 14), airing(day, id, `${id}の夜`, 21)] }));
const target = airing(tomorrow, "LFR", "LFRの夜", 21);
const link = (a: GuideAiring, day?: string) => `/?${new URLSearchParams({ ...(day ? { day } : {}), airing: airingParam(a) })}`;
// 5:00 から 21:00 までの 16 時間（1 分 1.6px）から、上に 40px 空ける
const TOP_21 = 16 * 60 * 1.6 - 40;

const narrow = window.matchMedia;
const scrolledTo: (string | null)[] = [];

beforeEach(() => {
  window.localStorage.clear();
  scrolledTo.length = 0;
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scrolledTo.push(this.getAttribute("aria-label"));
  });
  const bodies: Record<string, unknown> = {
    [`/api/guide?day=${today}`]: { day: today, stations: stationsOf(today) },
    [`/api/guide?day=${tomorrow}`]: { day: tomorrow, stations: stationsOf(tomorrow) },
    "/api/shows": [],
    "/api/stations": [],
    "/api/notifications/status": { unread: 0, failed: 0, anomalies: [] },
    "/api/settings": { settings: {}, secrets: {} },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!(url in bodies)) throw new Error(`想定外の呼び出し: ${url}`);
      return new Response(JSON.stringify(bodies[url]), { status: 200 });
    }),
  );
});
afterEach(() => {
  window.matchMedia = narrow;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(url: string, wide: boolean) {
  if (wide) window.matchMedia = ((q: string) => ({ ...narrow(q), matches: q.includes("min-width") })) as typeof window.matchMedia;
  window.history.replaceState(null, "", url);
  render(
    <MantineProvider env="test">
      <Shell onLogout={async () => {}} version="v0.0.0" />
    </MantineProvider>,
  );
}

describe("?airing= で開いた放送回まで番組表を送る", () => {
  it("グリッドを、その放送回の時刻と局まで送る。送った後は、描き直しても送り直さない", async () => {
    open(link(target, tomorrow), true);
    await screen.findByRole("dialog");
    const grid = await screen.findByTestId("guide-grid");
    await waitFor(() => expect(grid.scrollTop).toBe(TOP_21));
    // 3 つ目の局の列（時刻の列 48 + 150 × 2）。jsdom は幅が 0 なので、列の真ん中を画面の真ん中に合わせた値になる
    expect(grid.scrollLeft).toBe(48 + 150 * 2 + 75);

    grid.scrollTop = 10;
    await userEvent.setup().click(within(grid).getByRole("button", { name: "QRR を隠す", hidden: true }));
    expect(grid.scrollTop).toBe(10);
  });

  it("今日の放送回なら、今の時刻でなくその放送回まで送る", async () => {
    open(link(airing(today, "TBS", "TBSの夜", 21)), true);
    await screen.findByRole("dialog");
    await waitFor(() => expect(screen.getByTestId("guide-grid").scrollTop).toBe(TOP_21));
  });

  it("番組表を開いたまま URL が別の放送日の放送回に変わっても、その放送日の番組表で送る", async () => {
    open("/", true);
    await screen.findByTestId("guide-grid");
    act(() => {
      window.history.pushState(null, "", link(target, tomorrow));
    });
    await screen.findByRole("dialog");
    await waitFor(() => expect(screen.getByTestId("guide-grid").scrollTop).toBe(TOP_21));
  });

  it("番組表で放送回を押して詳細を開いたときは送らない", async () => {
    open(`/?day=${tomorrow}`, true);
    const grid = await screen.findByTestId("guide-grid");
    grid.scrollTop = 123;
    await userEvent.setup().click(within(grid).getByRole("button", { name: /LFRの夜/ }));
    await screen.findByRole("dialog");
    expect(grid.scrollTop).toBe(123);
  });

  it("隠した局の放送回は、送らずに詳細だけを開く", async () => {
    window.localStorage.setItem("rajikura.guide.hiddenStations", JSON.stringify(["LFR"]));
    open(link(target, tomorrow), true);
    expect(await screen.findByRole("dialog")).toHaveTextContent("LFRの夜");
    expect(screen.getByTestId("guide-grid").scrollTop).toBe(0);
  });

  it("1 局の表は、その局にして放送回の行まで送る。覚えた局は変えない", async () => {
    window.localStorage.setItem("rajikura.guide.view", "station");
    window.localStorage.setItem("rajikura.guide.station", "TBS");
    // jsdom にはレイアウトが無いので、行の位置を番号 × 100 とする
    vi.spyOn(HTMLTableRowElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLTableRowElement) {
      return { top: this.sectionRowIndex * 100 } as DOMRect;
    });
    open(link(target, tomorrow), true);
    await screen.findByRole("dialog");
    const table = await screen.findByTestId("guide-station-table");
    expect(table).toHaveTextContent("LFRの夜");
    await waitFor(() => expect(table.scrollTop).toBeGreaterThan(0));
    expect(window.localStorage.getItem("rajikura.guide.station")).toBe("TBS");
  });

  it("スマホのリストは、その局にして放送回の行まで画面を送る。覚えた局は変えない", async () => {
    window.localStorage.setItem("rajikura.guide.station", "TBS");
    open(link(target, tomorrow), false);
    await screen.findByRole("dialog");
    expect(screen.getByTestId("guide-list")).toHaveTextContent("LFRの夜");
    await waitFor(() => expect(scrolledTo.filter((l) => l?.includes("LFRの夜"))).toHaveLength(1));
    expect(window.localStorage.getItem("rajikura.guide.station")).toBe("TBS");
  });
});
