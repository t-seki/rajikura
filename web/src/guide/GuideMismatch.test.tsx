// 番組名の食い違いで録らない予定・録らなかったの放送回の、番組表での選択と予約（ADR 0047「画面」）。
import { MantineProvider } from "@mantine/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Show } from "../shows/api";
import type { GuideAiring } from "./api";
import { broadcastDayOf } from "./format";
import { GuidePage } from "./GuidePage";

type Reply = { status: number; body?: unknown };

function mockApi(routes: Record<string, () => Reply>) {
  const calls: { key: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const h = routes[key];
      if (!h) throw new Error(`想定外の呼び出し: ${key}`);
      const { status, body } = h();
      return new Response(status === 204 ? null : JSON.stringify(body ?? {}), { status });
    }),
  );
  return calls;
}

const today = broadcastDayOf(new Date());
const at = (hhmm: string) => `${today}T${hhmm}:00+09:00`;

function airing(over: Partial<GuideAiring> & Pick<GuideAiring, "title" | "start" | "end">): GuideAiring {
  return {
    stationId: "LFR",
    stationName: "ニッポン放送",
    performer: "",
    description: "",
    descriptionParts: [],
    state: "none",
    notAvailable: false,
    timeFree30Excluded: false,
    ...over,
  };
}

/** 番組 A の毎週の予約が当たる Part1（番組名の食い違いで録らない予定）と、予約の当たらない Part2・Part3。 */
const skip = { state: "skip_planned", skipBy: "title", showName: "番組A", jobId: 7, weeklyShowName: "番組A" } as const;
const p1 = airing({ title: "特番スペシャル Part1", start: at("13:00"), end: at("14:00"), ...skip });
const p2 = airing({ title: "特番スペシャル Part2", start: at("14:00"), end: at("15:00") });
const p3 = airing({ title: "特番スペシャル Part3", start: at("15:00"), end: at("16:00") });
const skipped1 = airing({ ...p1, state: "skipped" });
const byPerson = airing({ title: "人が止めた番組", start: at("17:00"), end: at("18:00"), ...skip, skipBy: "person" });
const plain = airing({ title: "ただの番組", start: at("18:00"), end: at("19:00") });

const showA: Show = { name: "番組A", enabled: true, split: "none", check_title: true, weekly: [{ station: "LFR", weekday: 0, start: "13:00" }] };

const enc = encodeURIComponent;
const onces = (name: string) => `POST /api/shows/${enc(name)}/onces`;

function routes(airings: GuideAiring[], shows: Show[] = [showA], extra: Record<string, () => Reply> = {}): Record<string, () => Reply> {
  return {
    [`GET /api/guide?day=${today}`]: () => ({ status: 200, body: { day: today, stations: [{ id: "LFR", name: "ニッポン放送", airings }] } }),
    "GET /api/shows": () => ({ status: 200, body: shows }),
    ...extra,
  };
}

function setup(airings: GuideAiring[], shows?: Show[], extra?: Record<string, () => Reply>, onOpenShow?: (n: string) => void) {
  const calls = mockApi(routes(airings, shows, extra));
  const user = userEvent.setup();
  render(
    <MantineProvider env="test">
      <GuidePage onOpenShow={onOpenShow} />
    </MantineProvider>,
  );
  return { calls, user };
}

const grid = () => screen.findByTestId("guide-grid");
const cell = (g: HTMLElement, name: RegExp) => within(g).getByRole("button", { name });
const pressedCount = (g: HTMLElement) => g.querySelectorAll("[data-selected]").length;

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia = ((query: string) => ({
    matches: query.includes("min-width"),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("番組名の食い違う放送回の選択", () => {
  it.each([/Part1/, /Part2/, /Part3/])(
    "Given Part1 だけが番組名の食い違いで録らない予定、When Part1〜3 のどれか（%s）を普通に押す、Then 3 つとも選ばれた詳細が開く",
    async (name) => {
      const { user } = setup([p1, p2, p3]);
      const g = await grid();
      await user.click(cell(g, name));
      await waitFor(() => expect(pressedCount(g)).toBe(3));
      const parts = within(screen.getByRole("dialog")).getByRole("group", { name: "選んだ放送回" });
      expect(within(parts).getAllByRole("checkbox")).toHaveLength(3);
    },
  );

  it.each([
    ["Ctrl+Click", "{Control>}", "{/Control}", 2],
    ["Shift+Click", "{Shift>}", "{/Shift}", 3],
  ])(
    "Given 番組名の食い違いで録らない予定の放送回、When %s で選ぶ、Then 予約なしの放送回と同じように選択に入る",
    async (_, down, up, count) => {
      const other = airing({ ...plain, title: "間の番組", start: at("14:00"), end: at("15:00") });
      const { user } = setup([p1, other, plain]);
      const g = await grid();
      await user.keyboard("{Control>}");
      await user.click(cell(g, /ただの番組/));
      await user.keyboard("{/Control}");
      await user.keyboard(down);
      await user.click(cell(g, /Part1/));
      await user.keyboard(up);
      await waitFor(() => expect(pressedCount(g)).toBe(count));
      expect(cell(g, /Part1/)).toHaveAttribute("data-selected");
    },
  );

  it("Given 人が「録らない」を選んだ放送回、When 押す、Then 選択には入らず、「番組「…」として録る」のある今の詳細が開く", async () => {
    const { user } = setup([byPerson]);
    const g = await grid();
    await user.click(cell(g, /人が止めた番組/));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /として録る/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "この回を録音" })).toBeNull();
    expect(pressedCount(g)).toBe(0);
  });
});

const REASON = "この時間には、番組「番組A」の毎週の予約があります。番組名が違うため、このままでは録音されません。";
const NO_WEEKLY = "毎週の予約が重なるため、「毎週録音」は使えません。番組が入れ替わった場合は、番組「番組A」の毎週の予約に終了日を付けてください。";

async function open(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(cell(await grid(), name));
  const dialog = await screen.findByRole("dialog");
  // 番組の一覧と自動の組を読み終えるまで（読み込み中のボタンは disabled でもある）
  const once = await within(dialog).findByRole("button", { name: "この回を録音" });
  await waitFor(() => expect(once).toBeEnabled());
  return dialog;
}

const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("番組名の食い違う放送回の詳細", () => {
  it("Given 番組名の食い違いで録らない予定の放送回、When 詳細を開く、Then 理由の文と「追加先の番組」が初めから出て、「番組「…」として録る」は出ない", async () => {
    const { user } = setup([p1, p2, p3]);
    const dialog = await open(user, /Part1/);
    const reason = within(dialog).getByText(REASON);
    const dest = within(dialog).getByRole("combobox", { name: "追加先の番組" });
    const join = within(dialog).getByRole("checkbox", { name: "パートを 1 つのファイルにつなぐ" });
    const once = within(dialog).getByRole("button", { name: "この回を録音" });
    const parts = within(dialog).getByRole("group", { name: "選んだ放送回" });
    expect(before(reason, parts)).toBe(true);
    expect(before(parts, dest)).toBe(true);
    expect(before(dest, join)).toBe(true);
    expect(before(join, once)).toBe(true);
    // 初めの値は番組名から決まる番組
    expect(dest).toHaveValue("新しい番組を作る");
    expect(within(dialog).getByRole("textbox", { name: /番組の名前/ })).toHaveValue("特番スペシャル");
    expect(within(dialog).queryByRole("button", { name: /として録る/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "詳細設定" })).toBeNull();
    expect(within(dialog).queryByText(/対象になっている番組/)).toBeNull();
  });

  it("録らなかったの放送回では、理由の後の文が「録音されませんでした。」になる", async () => {
    const { user } = setup([skipped1]);
    const dialog = await open(user, /Part1/);
    expect(within(dialog).getByText("この時間には、番組「番組A」の毎週の予約があります。番組名が違うため、録音されませんでした。")).toBeInTheDocument();
  });

  it.each([
    ["特番スペシャル Part1", "Part1 の時間には"],
    ["特番スペシャル（1）", "（1）の時間には"],
    ["特番", "13:00 の時間には"],
  ])("開いたのが組の別のパートなら、当たるパート（%s）の末尾の記号か開始時刻で言う", async (title, head) => {
    const hit = airing({ ...p1, title });
    const rest = airing({ ...p2, title: title === "特番" ? "特番の続き" : "特番スペシャル Part2" });
    const { user } = setup([hit, rest]);
    const g = await grid();
    await user.click(cell(g, new RegExp(rest.title)));
    if (title === "特番") {
      // 組にならないので、Ctrl+Click で足す
      await user.keyboard("{Control>}");
      await user.click(cell(g, / 特番 13:00/));
      await user.keyboard("{/Control}");
    }
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(new RegExp(`^${head}、番組「番組A」`))).toBeInTheDocument();
  });

  it("番組名の食い違う放送回を選んでいないときは、「追加先の番組」は「詳細設定」の中のまま", async () => {
    const { user } = setup([plain]);
    const dialog = await open(user, /ただの番組/);
    expect(within(dialog).queryByRole("combobox", { name: "追加先の番組" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "詳細設定" })).toBeInTheDocument();
    expect(within(dialog).queryByText(/番組名が違うため/)).toBeNull();
  });

  it("Given weeklyShowName のある放送回を含む選択、When 詳細を見る、Then 「毎週録音」が押せず、理由と「番組の設定を開く」が出る", async () => {
    const onOpenShow = vi.fn();
    const { user } = setup([p1, p2, p3], [showA], {}, onOpenShow);
    const dialog = await open(user, /Part2/);
    expect(within(dialog).getByRole("button", { name: "毎週録音" })).toBeDisabled();
    expect(within(dialog).getByText(NO_WEEKLY)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "番組の設定を開く" }));
    expect(onOpenShow).toHaveBeenCalledWith("番組A");
  });

  it("Given 同じ選択、When その放送回のチェックを外す、Then 「毎週録音」が押せるようになり、理由が消える", async () => {
    const { user } = setup([p1, p2, p3]);
    const dialog = await open(user, /Part2/);
    await user.click(within(dialog).getByRole("checkbox", { name: /Part1/ }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "毎週録音" })).toBeEnabled());
    expect(within(dialog).queryByText(NO_WEEKLY)).toBeNull();
    expect(within(dialog).queryByText(/番組名が違うため/)).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: "追加先の番組" })).toBeNull();
  });

  it("理由の文は番組名を確かめて止めた番組を言い、「毎週録音」の理由は今の毎週の予約の番組を言う", async () => {
    // 番組A の予約に終了日を付けて、同じ枠に番組B の予約を足した後の、番組A の録らなかった
    const { user } = setup([airing({ ...skipped1, weeklyShowName: "番組B" })]);
    const dialog = await open(user, /Part1/);
    expect(within(dialog).getByText(/番組「番組A」の毎週の予約があります/)).toBeInTheDocument();
    expect(within(dialog).getByText(/番組「番組B」の毎週の予約に終了日を付けてください/)).toBeInTheDocument();
  });

  it("予約なしでも weeklyShowName があれば「毎週録音」は押せない", async () => {
    const { user } = setup([airing({ ...plain, weeklyShowName: "番組A" })]);
    const dialog = await open(user, /ただの番組/);
    expect(within(dialog).getByRole("button", { name: "毎週録音" })).toBeDisabled();
    expect(within(dialog).getByText(NO_WEEKLY)).toBeInTheDocument();
  });
});

const NAME = "特番スペシャル";
const createdOnces = (as: GuideAiring[]) => as.map((a, i) => ({ id: 10 + i, stationId: a.stationId, start: a.start, missing: false }));

describe("番組名の食い違う放送回の予約", () => {
  it("Given Part1〜3 を選んだ詳細、When 「この回を録音」を押す、Then 3 つが追加先の番組の 1 回の予約になり、番組表で録音予定になる", async () => {
    let stations = [p1, p2, p3];
    const { user, calls } = setup([], [showA], {
      [`GET /api/guide?day=${today}`]: () => ({ status: 200, body: { day: today, stations: [{ id: "LFR", name: "ニッポン放送", airings: stations }] } }),
      "POST /api/shows": () => ({ status: 201 }),
      [onces(NAME)]: () => {
        stations = [p1, p2, p3].map((a) => airing({ title: a.title, start: a.start, end: a.end, state: "planned", showName: NAME }));
        return { status: 201, body: { onces: createdOnces([p1, p2, p3]) } };
      },
    });
    const dialog = await open(user, /Part1/);
    await user.click(within(dialog).getByRole("button", { name: "この回を録音" }));
    await waitFor(() => expect(cell(screen.getByTestId("guide-grid"), /Part1/)).toHaveAccessibleName(/録音予定/));
    expect(calls.find((c) => c.key === onces(NAME))?.body).toEqual({ airings: [p1, p2, p3].map((a) => ({ station: "LFR", start: a.start })) });
  });

  it.each([
    ["番組表の API が断る", "この放送回はすでにほかの番組「番組B」の対象になっているため、追加できませんでした"],
  ])("%s（409）ときは、理由を出す", async (_, message) => {
    const { user } = setup([p1], [showA], {
      "POST /api/shows": () => ({ status: 201 }),
      [onces(NAME)]: () => ({ status: 409, body: { reason: "other_show", showName: "番組B" } }),
      [`DELETE /api/shows/${enc(NAME)}`]: () => ({ status: 204 }),
    });
    const dialog = await open(user, /Part1/);
    await user.click(within(dialog).getByRole("button", { name: "この回を録音" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });

  const toA = async (user: ReturnType<typeof userEvent.setup>) => {
    const dialog = await open(user, /Part1/);
    await user.click(within(dialog).getByRole("combobox", { name: "追加先の番組" }));
    await user.click(await screen.findByRole("option", { name: "番組A" }));
    await user.click(within(dialog).getByRole("button", { name: "この回を録音" }));
    return screen.findByRole("status", { name: "通知" });
  };
  const addToA = (a: GuideAiring) => ({ [onces("番組A")]: () => ({ status: 201, body: { onces: createdOnces([a]) } }) });

  it("Given 番組名の食い違いで録らなかったの放送回（録音期限の前）、When 詳細を開いて「この回を録音」を押す、Then 追加先の番組で予約できる", async () => {
    const { user, calls } = setup([skipped1], [showA], {
      "POST /api/shows": () => ({ status: 201 }),
      [onces(NAME)]: () => ({ status: 201, body: { onces: createdOnces([skipped1]) } }),
    });
    const dialog = await open(user, /Part1/);
    await user.click(within(dialog).getByRole("button", { name: "この回を録音" }));
    const band = await screen.findByRole("status", { name: "通知" });
    expect(band).toHaveTextContent(`番組「${NAME}」を新しく作りました`);
    expect(within(band).getByRole("button", { name: "取り消す" })).toBeInTheDocument();
    expect(calls.map((c) => c.key)).toContain(onces(NAME));
  });

  it("Given 確定した録らなかったの放送回、When 追加先に毎週の予約の番組を選んで「この回を録音」を押す、Then その番組で録音予定になり、通知に「取り消す」が出ない", async () => {
    const { user, calls } = setup([skipped1], [showA], addToA(skipped1));
    const band = await toA(user);
    expect(band).toHaveTextContent("番組「番組A」に追加しました");
    expect(within(band).queryByRole("button", { name: "取り消す" })).toBeNull();
    expect(calls.map((c) => c.key)).toContain(onces("番組A"));
  });

  it("録らない予定（確定の前）を同じ番組に足したときは「取り消す」を出す", async () => {
    const { user } = setup([p1], [showA], addToA(p1));
    expect(within(await toA(user)).getByRole("button", { name: "取り消す" })).toBeInTheDocument();
  });

  it("追加先が無効な番組なら試行しないので、「取り消す」を出す（欄が出ているので、無効の警告を出してそのまま追加する）", async () => {
    const { user } = setup([skipped1], [{ ...showA, enabled: false }], addToA(skipped1));
    const dialog = await open(user, /Part1/);
    await user.click(within(dialog).getByRole("combobox", { name: "追加先の番組" }));
    await user.click(await screen.findByRole("option", { name: "番組A" }));
    expect(within(dialog).getByText(/この番組は無効のため/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "この回を録音" }));
    const band = await screen.findByRole("status", { name: "通知" });
    expect(within(band).getByRole("button", { name: "取り消す" })).toBeInTheDocument();
  });

  it("追加先が持っていない番組名の食い違いの放送回は、追加先がもう当てている放送回に数えない", async () => {
    const elsewhere = airing({ title: "別の特番", start: at("20:00"), end: at("21:00"), ...skip });
    const { user } = setup([p2, elsewhere], [showA]);
    const g = await grid();
    await user.click(cell(g, /Part2/));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "詳細設定" }));
    await user.click(await within(dialog).findByRole("combobox", { name: "追加先の番組" }));
    await user.click(await screen.findByRole("option", { name: "番組A" }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "この回を録音" })).toBeEnabled());
    expect(within(dialog).queryByRole("checkbox", { name: "パートを 1 つのファイルにつなぐ" })).toBeNull();
  });
});
