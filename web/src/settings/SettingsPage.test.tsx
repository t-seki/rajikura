import { MantineProvider } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsBanners } from "./SettingsBanners";
import { SettingsPage } from "./SettingsPage";
import type { IdpView } from "./idpApi";
import type { SettingsView } from "./settingsApi";

const base: SettingsView = {
  settings: {
    library: "/library",
    preset: "jellyfin",
    truncate_artist: true,
    membership: "free",
    max_attempts_free: 10,
    keyword_max_pending: 10,
    muxer: "ffmpeg",
    ffmpeg: "",
    ffprobe: "",
    chapters: true,
    backup_dir: "/backups",
    backup_keep: 7,
    radiko: { program_cache_mb: 64 },
    notify: { channel: "discord", success: true, smtp: { host: "", port: 0, username: "", from: "", to: [] } },
    jellyfin: { url: "", library: "" },
  },
  secrets: {
    "notify.discord_webhook": { set: true, unreadable: false },
    "notify.slack_webhook": { set: false, unreadable: false },
    "notify.smtp.password": { set: false, unreadable: false },
    "jellyfin.api_key": { set: false, unreadable: false },
    "radiko.password": { set: false, unreadable: false },
  },
  library_set: true,
  unreadable_secrets: [],
  last_backup_at: null,
  radiko_login: null,
};

const idpBase: IdpView = {
  issuer: "",
  client_id: "",
  web_url: "",
  client_secret_set: false,
  client_secret_unreadable: false,
  redirect_url: "",
  web_host: "",
  web_host_allowed: true,
  binding: null,
};

interface Call {
  method: string;
  body: unknown;
}

// GET は view を返し、PATCH は handler（既定は 200 で view をそのまま返す）に任せる。
function mockApi(
  view: SettingsView,
  patch?: (body: unknown) => { status: number; body: unknown },
  folders?: (path: string) => { status: number; body: unknown },
  idp?: (method: string, url: string, body: unknown) => { status: number; body: unknown },
  testNotify?: () => { status: number; body: unknown },
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (folders && url.startsWith("/api/folders?path=")) {
        const path = decodeURIComponent(url.slice("/api/folders?path=".length));
        calls.push({ method: "GET folders", body: path });
        const r = folders(path);
        return new Response(JSON.stringify(r.body), { status: r.status });
      }
      if (url.startsWith("/api/idp")) {
        const b = init?.body ? JSON.parse(init.body as string) : undefined;
        calls.push({ method: `${method} ${url}`, body: b });
        const r = idp ? idp(method, url, b) : { status: 200, body: idpBase };
        return new Response(JSON.stringify(r.body), { status: r.status });
      }
      if (url === "/api/notifications/test") {
        calls.push({ method: `${method} ${url}`, body: init?.body });
        const r = testNotify ? testNotify() : { status: 200, body: { sent: true, sentAt: "2026-10-15T04:00:00Z", notification: {} } };
        return new Response(JSON.stringify(r.body), { status: r.status });
      }
      if (url !== "/api/settings") throw new Error(`想定外の呼び出し: ${method} ${url}`);
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ method, body });
      if (method === "GET") return new Response(JSON.stringify(view), { status: 200 });
      const r = patch ? patch(body) : { status: 200, body: view };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }),
  );
  return calls;
}

const renderPage = (onChanged = vi.fn(), onTestSent?: () => void) => {
  render(
    <MantineProvider env="test">
      <Notifications />
      <SettingsPage onChanged={onChanged} onTestSent={onTestSent} />
    </MantineProvider>,
  );
  return onChanged;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  notifications.clean();
  window.history.replaceState(null, "", "/");
});

describe("SettingsPage", () => {
  it("画面の見出しは、ナビの文字と同じ「設定」", async () => {
    mockApi(base);
    renderPage();
    expect(await screen.findByRole("heading", { level: 2, name: "設定" })).toBeInTheDocument();
  });

  it("保存先・radiko の会員種別・通知・Jellyfin との連携・バックアップ・詳細設定・IdP のログイン・Web UI のパスワードの 8 つの区切りを出す", async () => {
    mockApi(base);
    renderPage();
    expect(await screen.findByRole("region", { name: "保存先" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "radiko の会員種別" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "通知" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Jellyfin との連携" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "バックアップ" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "詳細設定" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "IdP のログイン" })).toBeInTheDocument();
    // 最後の区切りは、ダイアログではなくフォームをそのまま出し、「保存」は付けない
    const pw = screen.getByRole("region", { name: "Web UI のパスワード" });
    expect(within(pw).getByLabelText(/今のパスワード/)).toBeInTheDocument();
    expect(within(pw).getByRole("button", { name: "パスワードを変える" })).toBeInTheDocument();
    expect(within(pw).queryByRole("button", { name: "保存" })).toBeNull();
    // プリセットは画面に出さない
    expect(screen.queryByText(/プリセット/)).toBeNull();
  });

  it("画面の上に、8 つの区切りへの目次のリンクを今の並びで出す", async () => {
    mockApi(base);
    renderPage();
    const heading = await screen.findByRole("heading", { level: 2, name: "設定" });
    const nav = screen.getByRole("navigation", { name: "設定の区切り" });
    expect(heading.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "保存先",
      "radiko の会員種別",
      "通知",
      "Jellyfin との連携",
      "バックアップ",
      "詳細設定",
      "IdP のログイン",
      "Web UI のパスワード",
    ]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual(
      ["library", "membership", "notify", "jellyfin", "backup", "advanced", "idp", "password"].map((n) => `/settings#${n}`),
    );
    const first = await screen.findByRole("region", { name: "保存先" });
    expect(nav.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // 区切りの頭の位置（画面の上からの px）を差し替える。tops に無い区切りは、画面の下の方にある。
  function placeSections(tops: Record<string, number>) {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = tops[this.id] ?? 5000;
      return { top, bottom: top + 300, left: 0, right: 800, width: 800, height: 300, x: 0, y: top, toJSON() {} } as DOMRect;
    });
  }
  const scrollNow = () => act(() => void fireEvent.scroll(window));

  it("画面を進めると、今いる区切りの目次のリンクが移る", async () => {
    mockApi(base);
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    const current = () =>
      within(nav)
        .getAllByRole("link")
        .filter((l) => l.getAttribute("aria-current") === "location")
        .map((l) => l.textContent);
    placeSections({ library: 80, membership: 400, notify: 800 });
    scrollNow();
    await waitFor(() => expect(current()).toEqual(["保存先"]));
    placeSections({ library: -500, membership: -100, notify: 90, jellyfin: 500 });
    scrollNow();
    await waitFor(() => expect(current()).toEqual(["通知"]));
    expect(within(nav).getByRole("link", { name: "保存先" })).not.toHaveAttribute("aria-current");
  });

  // ページの一番下まで進めた状態にする（画面の高さは jsdom の 768）
  function scrollTo(y: number, pageHeight: number) {
    vi.stubGlobal("scrollY", y);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(pageHeight);
  }

  it("手で一番下まで進めると、頭が上まで来ない最後の区切りが今いる区切りになり、少し戻ると位置で決め直す", async () => {
    mockApi(base);
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    const current = () => within(nav).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "location").map((l) => l.textContent);
    // 一番下: 詳細設定の頭だけが上の線を越え、IdP とパスワードの頭は下にある
    placeSections({ library: -2000, membership: -1700, notify: -1300, jellyfin: -900, backup: -500, advanced: 60, idp: 300, password: 480 });
    scrollTo(1300, 1300 + 768);
    scrollNow();
    await waitFor(() => expect(current()).toEqual(["Web UI のパスワード"]));
    // 少し戻る（一番下ではない）
    scrollTo(1000, 1300 + 768);
    scrollNow();
    await waitFor(() => expect(current()).toEqual(["詳細設定"]));
  });

  it("目次で上の区切りへ進んだ後に、手で一番下まで進めると、最後の区切りが今いる区切りになる", async () => {
    mockApi(base);
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(nav).getByRole("link", { name: "バックアップ" }));
    await waitFor(() => expect(within(nav).getByRole("link", { name: "バックアップ" })).toHaveAttribute("aria-current", "location"));
    // 進んだ先（一番下ではない）
    placeSections({ library: -1600, membership: -1300, notify: -900, jellyfin: -500, backup: 72, advanced: 600, idp: 800, password: 1000 });
    scrollTo(1000, 1300 + 768);
    scrollNow();
    await waitFor(() => expect(within(nav).getByRole("link", { name: "バックアップ" })).toHaveAttribute("aria-current", "location"));
    // 手で一番下まで進める
    placeSections({ library: -1900, membership: -1600, notify: -1200, jellyfin: -800, backup: -228, advanced: 60, idp: 300, password: 480 });
    scrollTo(1300, 1300 + 768);
    scrollNow();
    await waitFor(() => expect(within(nav).getByRole("link", { name: "Web UI のパスワード" })).toHaveAttribute("aria-current", "location"));
  });

  it("ページが画面に収まる（スクロールしていない）ときは、一番下として数えず、位置で決める", async () => {
    mockApi(base);
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    placeSections({ library: 80, membership: 300, notify: 500 });
    scrollTo(0, 700);
    scrollNow();
    await waitFor(() => expect(within(nav).getByRole("link", { name: "保存先" })).toHaveAttribute("aria-current", "location"));
  });

  it("URL のハッシュで区切りへ進んだときも、進んだ区切りが今いる区切りになり、一番下にいる間はそのまま", async () => {
    mockApi(base);
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    window.history.replaceState(null, "", "/settings#idp");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(within(nav).getByRole("link", { name: "IdP のログイン" })).toHaveAttribute("aria-current", "location"));
    // 進んだ先は一番下（IdP の頭は上の線まで来ない）。一番下にいる間は、進んだ区切りのまま
    placeSections({ backup: -500, advanced: 60, idp: 300, password: 480 });
    scrollTo(1300, 1300 + 768);
    scrollNow();
    expect(within(nav).getByRole("link", { name: "IdP のログイン" })).toHaveAttribute("aria-current", "location");
  });

  it("画面の幅が変わると、今いる区切りを決め直す", async () => {
    mockApi(base);
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    placeSections({ library: -500, membership: -100, notify: 90, jellyfin: 500 });
    act(() => void fireEvent(window, new Event("resize")));
    await waitFor(() => expect(within(nav).getByRole("link", { name: "通知" })).toHaveAttribute("aria-current", "location"));
  });

  it("目次のリンクを押すと、押した区切りのリンクが今いる区切りになる", async () => {
    mockApi(base);
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(nav).getByRole("link", { name: "バックアップ" }));
    expect(within(nav).getByRole("link", { name: "バックアップ" })).toHaveAttribute("aria-current", "location");
    expect(within(nav).getByRole("link", { name: "保存先" })).not.toHaveAttribute("aria-current");
  });

  it("広い画面（1200px 以上）では、目次が本文の右の列に出る", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }));
    mockApi(base);
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    const last = await screen.findByRole("region", { name: "Web UI のパスワード" });
    expect(nav.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(nav.style.position).toBe("sticky");
  });

  it("目次のリンクを押すと、URL が /settings#<区切り> になり、その区切りへ進む", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(nav).getByRole("link", { name: "バックアップ" }));
    expect(window.location.pathname + window.location.hash).toBe("/settings#backup");
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.contexts.at(-1)).toBe(screen.getByRole("region", { name: "バックアップ" }));
  });

  it("目次の「詳細設定」を押すと、畳みを開いて中身へ進む", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(nav).getByRole("link", { name: "詳細設定" }));
    expect(window.location.pathname + window.location.hash).toBe("/settings#advanced");
    await waitFor(() => expect(screen.getByRole("button", { name: "詳細設定" })).toHaveAttribute("aria-expanded", "true"));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect((spy.mock.contexts.at(-1) as HTMLElement).id).toBe("advanced");
  });

  it("/settings#jellyfin で開くと、設定を読み込んだ後にその区切りへ進む", async () => {
    mockApi(base);
    window.history.replaceState(null, "", "/settings#jellyfin");
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.contexts.at(-1)).toBe(screen.getByRole("region", { name: "Jellyfin との連携" }));
  });

  it("/settings#advanced で開くと、畳みが開いて中身へ進む", async () => {
    mockApi(base);
    window.history.replaceState(null, "", "/settings#advanced");
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await waitFor(() => expect(screen.getByRole("button", { name: "詳細設定" })).toHaveAttribute("aria-expanded", "true"));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect((spy.mock.contexts.at(-1) as HTMLElement).id).toBe("advanced");
  });

  it("/settings#password で開くと、設定を読み込んで上の区切りが出た後に進む", async () => {
    mockApi(base);
    window.history.replaceState(null, "", "/settings#password");
    const loadedAtCall: boolean[] = [];
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {
      loadedAtCall.push(document.getElementById("library") !== null);
    });
    renderPage();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(loadedAtCall).toEqual([true]);
    expect(spy.mock.contexts.at(-1)).toBe(screen.getByRole("region", { name: "Web UI のパスワード" }));
  });

  it("/settings#password で開くと、IdP の設定が後から読めても、その中身が出た後に進む", async () => {
    mockApi(base);
    const inner = globalThis.fetch;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith("/api/idp")) await gate;
        return inner(url, init);
      }),
    );
    window.history.replaceState(null, "", "/settings#password");
    const idpShownAtCall: boolean[] = [];
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {
      idpShownAtCall.push(screen.queryByRole("textbox", { name: "issuer" }) !== null);
    });
    renderPage();
    await screen.findByRole("region", { name: "保存先" });
    expect(spy).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(idpShownAtCall).toEqual([true]);
    expect(spy.mock.contexts.at(-1)).toBe(screen.getByRole("region", { name: "Web UI のパスワード" }));
  });

  it("/settings#idp で開くと、IdP の設定が後から読めても、その中身が出た後に進む", async () => {
    mockApi(base);
    const inner = globalThis.fetch;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith("/api/idp")) await gate;
        return inner(url, init);
      }),
    );
    window.history.replaceState(null, "", "/settings#idp");
    const idpShownAtCall: boolean[] = [];
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {
      idpShownAtCall.push(screen.queryByRole("textbox", { name: "issuer" }) !== null);
    });
    renderPage();
    await screen.findByRole("region", { name: "保存先" });
    expect(spy).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(idpShownAtCall).toEqual([true]);
    expect(spy.mock.contexts.at(-1)).toBe(screen.getByRole("region", { name: "IdP のログイン" }));
  });

  it("目次のリンクで進むと、フォーカスがその区切りへ移る", async () => {
    mockApi(base);
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    within(nav).getByRole("link", { name: "バックアップ" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "バックアップ" })));
  });

  it("同じ目次のリンクをもう一度押しても、同じ履歴を積まない", async () => {
    mockApi(base);
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    const push = vi.spyOn(window.history, "pushState");
    await userEvent.click(within(nav).getByRole("link", { name: "バックアップ" }));
    await userEvent.click(within(nav).getByRole("link", { name: "バックアップ" }));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("知らない名前のハッシュでは、何もしない", async () => {
    mockApi(base);
    window.history.replaceState(null, "", "/settings#unknown");
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await screen.findByRole("region", { name: "保存先" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("開いたままハッシュが変わる（hashchange）と、その区切りへ進み、フォーカスも移る", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await screen.findByRole("region", { name: "バックアップ" });
    spy.mockClear();
    window.history.replaceState(null, "", "/settings#backup");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const region = screen.getByRole("region", { name: "バックアップ" });
    expect(spy.mock.contexts.at(-1)).toBe(region);
    expect(document.activeElement).toBe(region);
  });

  it("戻る・進む（popstate）で /settings#advanced へ移ると、畳みが開いて中身へ進む", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await screen.findByRole("region", { name: "バックアップ" });
    expect(screen.getByRole("button", { name: "詳細設定" })).toHaveAttribute("aria-expanded", "false");
    window.history.replaceState(null, "", "/settings#advanced");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(screen.getByRole("button", { name: "詳細設定" })).toHaveAttribute("aria-expanded", "true"));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect((spy.mock.contexts.at(-1) as HTMLElement).id).toBe("advanced");
  });

  it("戻る・進むで区切りへ進むのは、popstate の後のタスクまで待ってから（ブラウザがスクロールの位置を戻した後に進むため）", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await screen.findByRole("region", { name: "バックアップ" });
    window.history.replaceState(null, "", "/settings#backup");
    window.dispatchEvent(new PopStateEvent("popstate"));
    // popstate と同じタスクの中（microtask まで）では、まだ進まない
    await Promise.resolve();
    await Promise.resolve();
    expect(spy).not.toHaveBeenCalled();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.contexts.at(-1)).toBe(screen.getByRole("region", { name: "バックアップ" }));
  });

  it("開いたままハッシュが知らない名前・なしに変わっても、何もしない", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    await screen.findByRole("region", { name: "バックアップ" });
    window.history.replaceState(null, "", "/settings#unknown");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.history.replaceState(null, "", "/settings");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    await new Promise((r) => setTimeout(r, 400));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "詳細設定" })).toHaveAttribute("aria-expanded", "false");
  });

  it("目次のリンクを押したときに進む処理は 1 回だけ走る（後から hashchange・popstate が来ても）", async () => {
    mockApi(base);
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "設定の区切り" });
    await screen.findByRole("region", { name: "バックアップ" });
    spy.mockClear();
    await userEvent.click(within(nav).getByRole("link", { name: "バックアップ" }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    await new Promise((r) => setTimeout(r, 100));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("会員種別を非会員でないものにすると、ログイン情報の欄を出し、会員種別とログイン情報を送る", async () => {
    const calls = mockApi(base);
    renderPage();
    const region = await screen.findByRole("region", { name: "radiko の会員種別" });
    // 非会員のときは、ログイン情報の欄を出さない
    expect(within(region).queryByLabelText("radiko のメールアドレス")).toBeNull();
    await userEvent.click(within(region).getByRole("combobox", { name: "会員種別" }));
    await userEvent.click(await screen.findByRole("option", { name: "ダブルプラン（エリアフリーとタイムフリー30）", hidden: true }));
    await userEvent.type(within(region).getByLabelText("radiko のメールアドレス"), " me@example.com ");
    await userEvent.type(within(region).getByLabelText("radiko のパスワード"), "pass");
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({
      membership: "double",
      radiko: { mail: "me@example.com", password: "pass" },
    });
    expect(await screen.findByText("radiko の会員種別を保存しました。")).toBeInTheDocument();
    expect(within(region).getByLabelText("radiko のパスワード")).toHaveValue("");
  });

  it("radiko のパスワードは設定済みかだけを出し、空のまま保存したら送らない", async () => {
    const calls = mockApi({
      ...base,
      settings: { ...base.settings, membership: "areafree", radiko: { program_cache_mb: 64, mail: "me@example.com" } },
      secrets: { ...base.secrets, "radiko.password": { set: true, unreadable: false } },
    });
    renderPage();
    const region = await screen.findByRole("region", { name: "radiko の会員種別" });
    expect(within(region).getByLabelText("radiko のメールアドレス")).toHaveValue("me@example.com");
    const password = within(region).getByLabelText("radiko のパスワード");
    expect(password).toHaveValue("");
    expect(password).toHaveAttribute("placeholder", "設定済み（変更するときだけ入力してください）");
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ membership: "areafree", radiko: { mail: "me@example.com" } });
  });

  it("会員種別がログイン情報を使っているときに radiko のパスワードを消すと、非会員にして消す", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const calls = mockApi({
      ...base,
      settings: { ...base.settings, membership: "timefree30", radiko: { program_cache_mb: 64, mail: "me@example.com" } },
      secrets: { ...base.secrets, "radiko.password": { set: true, unreadable: false } },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "radiko のパスワードを削除" }));
    expect(confirm.mock.calls[0][0]).toContain("非会員にして削除します");
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ membership: "free", radiko: { password: "" } });
  });

  it("ログイン情報がそろっていないと断られたら、理由を会員種別の区切りに出す", async () => {
    mockApi(base, () => ({ status: 400, body: { error: "membership = \"areafree\" なのに、radiko のログインに使うログイン情報（radiko.password）が無い" } }));
    renderPage();
    const region = await screen.findByRole("region", { name: "radiko の会員種別" });
    await userEvent.click(within(region).getByRole("combobox", { name: "会員種別" }));
    await userEvent.click(await screen.findByRole("option", { name: "エリアフリー", hidden: true }));
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("radiko.password");
  });

  // 会員種別とログイン情報を入れて保存する（保存の時点のログインの結果の試験の準備）。
  async function saveMembership() {
    const region = await screen.findByRole("region", { name: "radiko の会員種別" });
    await userEvent.click(within(region).getByRole("combobox", { name: "会員種別" }));
    await userEvent.click(await screen.findByRole("option", { name: "エリアフリー", hidden: true }));
    await userEvent.type(within(region).getByLabelText("radiko のメールアドレス"), "me@example.com");
    await userEvent.type(within(region).getByLabelText("radiko のパスワード"), "wrong-pass");
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    return region;
  }

  it("radiko がログインを拒んで保存を断られたら、エラーを会員種別の区切りに出し、入れたパスワードは残す", async () => {
    mockApi(base, () => ({
      status: 400,
      body: { error: "radiko がログインを拒んだので、保存しなかった。radiko のメールアドレスとパスワードを確かめる" },
    }));
    renderPage();
    const region = await saveMembership();
    expect(await within(region).findByRole("alert")).toHaveTextContent("radiko がログインを拒んだので、保存しなかった");
    expect(within(region).getByLabelText("radiko のパスワード")).toHaveValue("wrong-pass");
    expect(within(region).queryByRole("status")).toBeNull();
  });

  it("radiko に接続できずログインを確認できなかったら（unchecked）、保存したうえでオレンジの警告を出す", async () => {
    mockApi(base, () => ({ status: 200, body: { ...base, radiko_login: "unchecked" } }));
    renderPage();
    const region = await saveMembership();
    expect(await screen.findByText("radiko の会員種別を保存しました。")).toBeInTheDocument();
    const warning = await within(region).findByRole("status");
    expect(warning).toHaveTextContent("radiko に接続できず");
    expect(warning).toHaveTextContent("次に radiko の認証が必要になったとき");
    expect(within(region).queryByRole("alert")).toBeNull();
  });

  it("ログインは通ったがエリアフリーの値が食い違うなら（mismatch）、保存したうえでオレンジの警告を出す", async () => {
    mockApi(base, () => ({ status: 200, body: { ...base, radiko_login: "mismatch" } }));
    renderPage();
    const region = await saveMembership();
    const warning = await within(region).findByRole("status");
    expect(warning).toHaveTextContent("一致しません");
    expect(warning).toHaveTextContent("会員種別と radiko の契約を確かめてください");
  });

  it("ログインが通ったら（ok）、警告は出さない", async () => {
    mockApi(base, () => ({ status: 200, body: { ...base, radiko_login: "ok" } }));
    renderPage();
    const region = await saveMembership();
    expect(await screen.findByText("radiko の会員種別を保存しました。")).toBeInTheDocument();
    expect(within(region).queryByRole("status")).toBeNull();
    expect(within(region).queryByRole("alert")).toBeNull();
  });

  it("保存先を変えて保存すると、library だけを送る", async () => {
    const calls = mockApi(base);
    const onChanged = renderPage();
    const input = await screen.findByLabelText("保存先のフォルダ");
    expect(input).toHaveValue("/library");
    await userEvent.clear(input);
    await userEvent.type(input, "/music");
    await userEvent.click(within(screen.getByRole("region", { name: "保存先" })).getByRole("button", { name: "保存" }));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ library: "/music" });
    expect(onChanged).toHaveBeenCalled();
    expect(await screen.findByText("保存先を保存しました。")).toBeInTheDocument();
  });

  it("保存に失敗したら、400 の理由を画面に出す", async () => {
    mockApi(base, () => ({ status: 400, body: { error: "保存先に書けない: /nope" } }));
    renderPage();
    await screen.findByLabelText("保存先のフォルダ");
    const region = screen.getByRole("region", { name: "保存先" });
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("保存先に書けない: /nope");
  });

  it("秘密の欄は設定済みと出し、空のまま保存したら送らない。入れたときだけ送る", async () => {
    const calls = mockApi(base);
    renderPage();
    const field = await screen.findByLabelText("Discord の Webhook の URL");
    expect(field).toHaveValue("");
    expect(screen.getByText("設定済み")).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "通知" });
    const save = () => region.querySelectorAll("button")[region.querySelectorAll("button").length - 1] as HTMLElement;
    await userEvent.click(save());
    expect(calls.filter((c) => c.method === "PATCH")[0].body).toEqual({ notify: { channel: "discord", success: true } });
    await userEvent.type(field, "https://discord.example/hook");
    await userEvent.click(save());
    expect(calls.filter((c) => c.method === "PATCH")[1].body).toEqual({
      notify: { channel: "discord", success: true, discord_webhook: "https://discord.example/hook" },
    });
  });

  it("今の通知先が使っている秘密を消すときは、確かめで通知先を「なし」にすると伝え、通知先も一緒に送る（確かめに答えたときだけ）", async () => {
    const calls = mockApi(base);
    renderPage();
    const del = await screen.findByRole("button", { name: "Discord の Webhook の URL を削除" });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    await userEvent.click(del);
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
    expect(confirm.mock.calls[0][0]).toBe("Discord の Webhook の URL を削除しますか？ 今の通知先が使っているため、通知先を「なし」にして削除します。");
    confirm.mockReturnValueOnce(true);
    await userEvent.click(del);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ notify: { channel: "none", discord_webhook: "" } });
  });

  it("SMTP のパスワードも、メールが今の通知先なら、通知先を「なし」にして消す", async () => {
    const calls = mockApi({
      ...base,
      settings: { ...base.settings, notify: { channel: "email", success: true, smtp: { host: "h", port: 587, username: "u", from: "a@example.com", to: ["b@example.com"] } } },
      secrets: { ...base.secrets, "notify.smtp.password": { set: true, unreadable: false } },
    });
    renderPage();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(await screen.findByRole("button", { name: "SMTP のパスワードを削除" }));
    expect(confirm.mock.calls[0][0]).toBe("SMTP のパスワードを削除しますか？ 今の通知先が使っているため、通知先を「なし」にして削除します。");
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ notify: { channel: "none", smtp: { password: "" } } });
  });

  it("今の通知先が使っていない秘密は、秘密だけを送って消す", async () => {
    const calls = mockApi({ ...base, secrets: { ...base.secrets, "notify.slack_webhook": { set: true, unreadable: false } } });
    renderPage();
    // 通知先の選び直しは保存していないので、保存してある通知先（Discord）は変わらない
    await userEvent.click(await screen.findByRole("combobox", { name: "通知先" }));
    await userEvent.click(await screen.findByRole("option", { name: "Slack", hidden: true }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(await screen.findByRole("button", { name: "Slack の Webhook の URL を削除" }));
    expect(confirm.mock.calls[0][0]).toBe("Slack の Webhook の URL を削除しますか？");
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ notify: { slack_webhook: "" } });
  });

  it("保存してある Jellyfin の連携の API キーを消すときは、連携をやめて、url・library・api_key を全部空にして送る", async () => {
    const calls = mockApi({
      ...base,
      settings: { ...base.settings, jellyfin: { url: "http://jf:8096", library: "ラジオ" } },
      secrets: { ...base.secrets, "jellyfin.api_key": { set: true, unreadable: false } },
    });
    renderPage();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(await screen.findByRole("button", { name: "Jellyfin の API キーを削除" }));
    expect(confirm.mock.calls[0][0]).toContain("Jellyfin との連携を解除して");
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ jellyfin: { url: "", library: "", api_key: "" } });
  });

  it("連携を使っていないときの Jellyfin の API キーは、キーだけを送って消す", async () => {
    const calls = mockApi({ ...base, secrets: { ...base.secrets, "jellyfin.api_key": { set: true, unreadable: false } } });
    renderPage();
    await userEvent.click(await screen.findByRole("switch", { name: "Jellyfin と連携する" }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Jellyfin の API キーを削除" }));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ jellyfin: { api_key: "" } });
  });

  it("「消す」の後の保存が断られたら、その理由を出す", async () => {
    mockApi(base, () => ({ status: 400, body: { error: "消せない" } }));
    renderPage();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(await screen.findByRole("button", { name: "Discord の Webhook の URL を削除" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("消せない");
  });

  it("保存の通信が失敗したら、通信を確かめてほしいと出す", async () => {
    const calls = mockApi(base);
    renderPage();
    await screen.findByLabelText("保存先のフォルダ");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network");
      }),
    );
    void calls;
    await userEvent.click(within(screen.getByRole("region", { name: "保存先" })).getByRole("button", { name: "保存" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("サーバーにつながりませんでした。通信を確かめてください。");
  });

  it("最初の設定を読めなかったら、その理由を出す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "読めない" }), { status: 500 })));
    renderPage();
    // 設定と IdP のログインの区切りの両方が読めない
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent("読めない");
  });

  it("設定を読めなくても、「Web UI のパスワード」の区切りは出す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "読めない" }), { status: 500 })));
    renderPage();
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent("読めない");
    expect(screen.getByRole("region", { name: "Web UI のパスワード" })).toBeInTheDocument();
  });

  it("復号できない秘密は、そのことを欄に出す", async () => {
    mockApi({
      ...base,
      secrets: { ...base.secrets, "notify.discord_webhook": { set: true, unreadable: true } },
      unreadable_secrets: ["notify.discord_webhook"],
    });
    renderPage();
    expect(await screen.findByText("保存してある値を読み取れないため、未設定として扱っています。")).toBeInTheDocument();
  });

  it("通知先をメールにすると SMTP の欄を出し、送るときに宛先を分ける", async () => {
    const calls = mockApi({ ...base, settings: { ...base.settings, notify: { channel: "email", success: false, smtp: { host: "h", port: 587, username: "u", from: "a@example.com", to: ["b@example.com", "c@example.com"] } } } });
    renderPage();
    expect(await screen.findByLabelText("SMTP のホスト")).toHaveValue("h");
    expect(screen.getByLabelText("宛先のアドレス")).toHaveValue("b@example.com\nc@example.com");
    const region = screen.getByRole("region", { name: "通知" });
    const buttons = region.querySelectorAll("button");
    await userEvent.click(buttons[buttons.length - 1]);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({
      notify: { channel: "email", success: false, smtp: { host: "h", port: 587, username: "u", from: "a@example.com", to: ["b@example.com", "c@example.com"] } },
    });
  });

  it("Jellyfin は使うと決めたときだけ欄を開く。使わないと決めて保存すると、連携の値を全部空にする", async () => {
    const calls = mockApi({ ...base, settings: { ...base.settings, jellyfin: { url: "http://jf:8096", library: "ラジオ" } }, secrets: { ...base.secrets, "jellyfin.api_key": { set: true, unreadable: false } } });
    renderPage();
    expect(await screen.findByLabelText("Jellyfin の URL")).toHaveValue("http://jf:8096");
    await userEvent.click(screen.getByRole("switch", { name: "Jellyfin と連携する" }));
    expect(screen.queryByLabelText("Jellyfin の URL")).toBeNull();
    const region = screen.getByRole("region", { name: "Jellyfin との連携" });
    await userEvent.click(region.querySelector("button")!);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ jellyfin: { url: "", library: "", api_key: "" } });
  });

  it("Jellyfin の欄は、使わない設定では閉じている", async () => {
    mockApi(base);
    renderPage();
    await screen.findByRole("region", { name: "Jellyfin との連携" });
    expect(screen.queryByLabelText("Jellyfin の URL")).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: "Jellyfin と連携する" }));
    expect(screen.getByLabelText("Jellyfin の URL")).toBeInTheDocument();
  });

  it("詳細設定で、チャプターを入れるか（chapters）を切り替えて送れる", async () => {
    const calls = mockApi(base);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "詳細設定" }));
    // Collapse は開き始めるまで中身を隠している（React の Activity）ので、見えるようになるのを待ってから押す。
    // Switch の label は説明の文も含むので、前方一致で探す。
    const sw = await screen.findByLabelText(/^タイムフリーの録音にチャプターを入れる/);
    await waitFor(() => expect(sw).toBeVisible());
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    const region = screen.getByRole("region", { name: "詳細設定" });
    await userEvent.click(region.querySelector("button")!);
    expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({ chapters: false });
  });

  it("詳細設定は畳んであり、開くと keyword_max_pending などを送れる。番組表のキャッシュは再起動が要ると出す", async () => {
    const calls = mockApi(base);
    renderPage();
    const toggle = await screen.findByRole("button", { name: "詳細設定" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("保存しても、サーバーを再起動するまで効きません。")).toBeInTheDocument();
    const kw = screen.getByLabelText("キーワードごとの、録音を終えていない放送回の上限");
    // Collapse は開き始めるまで中身を隠している（React の Activity）ので、見えるようになるのを待ってから打つ。
    await waitFor(() => expect(kw).toBeVisible());
    await userEvent.clear(kw);
    await userEvent.type(kw, "5");
    const region = screen.getByRole("region", { name: "詳細設定" });
    await userEvent.click(region.querySelector("button")!);
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({
      muxer: "ffmpeg",
      ffmpeg: "",
      ffprobe: "",
      truncate_artist: true,
      chapters: true,
      max_attempts_free: 10,
      keyword_max_pending: 5,
      radiko: { program_cache_mb: 64 },
    });
  });
});

// GET /api/settings は base を返し、GET /api/backup は backup（既定は 200 の写し）に任せる。
function mockBackupApi(backup?: () => Response) {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      if (url === "/api/settings") return new Response(JSON.stringify(base), { status: 200 });
      if (url === "/api/idp") return new Response(JSON.stringify(idpBase), { status: 200 });
      if (url === "/api/backup") {
        return backup
          ? backup()
          : new Response("SQLite format 3\0", {
              status: 200,
              headers: { "Content-Type": "application/vnd.sqlite3", "Content-Disposition": 'attachment; filename="rajikura-20261018-120405.db"' },
            });
      }
      throw new Error(`想定外の呼び出し: ${url}`);
    }),
  );
  return urls;
}

// URL.createObjectURL と、リンクの click（ブラウザに保存させる）を差し替え、保存させたファイルの名前と中身を集める。
function captureDownloads() {
  const saved: { name: string; blob: Blob }[] = [];
  const blobs = new Map<string, Blob>();
  class TestURL extends URL {
    static createObjectURL(b: Blob) {
      const u = `blob:test/${blobs.size}`;
      blobs.set(u, b);
      return u;
    }
    static revokeObjectURL() {}
  }
  vi.stubGlobal("URL", TestURL);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob: blobs.get(this.getAttribute("href") ?? "")! });
  });
  return saved;
}

describe("SettingsPage のバックアップ", () => {
  it("「バックアップ」の欄に「ダウンロード」と、鍵を含まない旨を出す", async () => {
    mockBackupApi();
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    expect(region).toHaveTextContent("この PC にファイルとして保存します。秘密の鍵は含みません。");
    expect(screen.getByRole("button", { name: "ダウンロード" })).toBeInTheDocument();
  });

  it("「ダウンロード」を押すと、GET /api/backup の写しを答えの名前でブラウザに保存させ、トーストで知らせる", async () => {
    const urls = mockBackupApi();
    const saved = captureDownloads();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "ダウンロード" }));
    expect(await screen.findByText("バックアップ（rajikura-20261018-120405.db）をダウンロードしました。")).toBeInTheDocument();
    expect(urls).toContain("/api/backup");
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("rajikura-20261018-120405.db");
    expect(await saved[0].blob.text()).toBe("SQLite format 3\0");
  });

  it("API が断ったら、その理由を欄に出し、保存させない", async () => {
    mockBackupApi(() => new Response(JSON.stringify({ error: "内部エラー" }), { status: 500 }));
    const saved = captureDownloads();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "ダウンロード" }));
    const region = screen.getByRole("region", { name: "バックアップ" });
    expect(await within(region).findByRole("alert")).toHaveTextContent("内部エラー");
    expect(saved).toHaveLength(0);
  });

  it("通信に失敗したら、通信を確かめてほしいと出す", async () => {
    mockBackupApi(() => {
      throw new TypeError("Failed to fetch");
    });
    captureDownloads();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "ダウンロード" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("サーバーにつながりませんでした。通信を確かめてください。");
  });
});

describe("SettingsPage の自動のバックアップ", () => {
  it("取る先と残す数を出し、最後に自動で取れた日時を出す（取れていなければ、まだ取れていませんと出す）", async () => {
    mockApi({ ...base, last_backup_at: "2026-10-18T03:05:00Z" });
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    expect(within(region).getByLabelText("自動のバックアップを取る先のフォルダ")).toHaveValue("/backups");
    expect(within(region).getByLabelText("残す数")).toHaveValue("7");
    expect(region).toHaveTextContent("最後に自動で取れた日時: 10/18(日) 12:05");
  });

  it("まだ取れていなければ「まだ取れていません」と出す", async () => {
    mockApi(base);
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    expect(region).toHaveTextContent("最後に自動で取れた日時: まだ取れていません");
  });

  it("取る先と残す数を変えて保存すると、backup_dir と backup_keep を送る", async () => {
    const calls = mockApi(base);
    const onChanged = renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    const dir = within(region).getByLabelText("自動のバックアップを取る先のフォルダ");
    await userEvent.clear(dir);
    await userEvent.type(dir, "/mnt/backups");
    const keep = within(region).getByLabelText("残す数");
    await userEvent.clear(keep);
    await userEvent.type(keep, "3");
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ backup_dir: "/mnt/backups", backup_keep: 3 });
    expect(onChanged).toHaveBeenCalled();
    expect(await screen.findByText("バックアップの設定を保存しました。")).toBeInTheDocument();
  });

  it("取る先を空にして保存すると、空の backup_dir を送る（自動では取らない）", async () => {
    const calls = mockApi(base);
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.clear(within(region).getByLabelText("自動のバックアップを取る先のフォルダ"));
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ backup_dir: "", backup_keep: 7 });
  });

  it("保存に失敗したら、400 の理由を欄に出す", async () => {
    mockApi(base, () => ({ status: 400, body: { error: "バックアップの取る先 /nope に書けない" } }));
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("バックアップの取る先 /nope に書けない");
  });

  it("保存の通信が失敗したら、通信を確かめてほしいと出す", async () => {
    mockApi(base);
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network");
      }),
    );
    await userEvent.click(within(region).getByRole("button", { name: "保存" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("サーバーにつながりませんでした。通信を確かめてください。");
  });
});

describe("SettingsBanners", () => {
  it("バックアップの取る先（backup_dir）が空なら「自動のバックアップが止まっています」を出し、設定を開ける", async () => {
    const open = vi.fn();
    render(
      <MantineProvider env="test">
        <SettingsBanners view={{ ...base, settings: { ...base.settings, backup_dir: "" } }} onOpenSettings={open} />
      </MantineProvider>,
    );
    expect(screen.getByText("自動のバックアップが止まっています")).toBeInTheDocument();
    expect(screen.queryByText("保存先が未設定です")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "設定を開く" }));
    expect(open).toHaveBeenCalled();
  });


  it("保存先が決まっていて、復号できない秘密も無ければ、何も出さない", () => {
    const { container } = render(
      <MantineProvider env="test">
        <SettingsBanners view={base} onOpenSettings={() => {}} />
      </MantineProvider>,
    );
    expect(container.querySelector('[data-testid="settings-banners"]')).toBeNull();
  });

  it("保存先が無ければ「保存先が未設定です」、復号できない秘密があれば「保存済みの認証情報を入力し直してください」を出し、設定を開ける", async () => {
    const open = vi.fn();
    render(
      <MantineProvider env="test">
        <SettingsBanners view={{ ...base, library_set: false, unreadable_secrets: ["jellyfin.api_key"] }} onOpenSettings={open} />
      </MantineProvider>,
    );
    expect(screen.getByText("保存先が未設定です")).toBeInTheDocument();
    expect(screen.getByText("保存済みの認証情報を入力し直してください")).toBeInTheDocument();
    expect(screen.getByText(/Jellyfin の API キー/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "設定を開く" })[0]);
    expect(open).toHaveBeenCalled();
  });
});

describe("SettingsPage のフォルダを選ぶダイアログ", () => {
  const ok = (path: string, parent: string, names: string[]) => ({
    status: 200,
    body: { path, parent, folders: names.map((n) => ({ name: n, path: `${path}/${n}` })) },
  });
  const folderCalls = (calls: Call[]) => calls.filter((c) => c.method === "GET folders").map((c) => c.body);

  it("選んだパスを欄に入れ、保存はしない", async () => {
    const calls = mockApi(base, undefined, (p) => (p === "/library" ? ok("/library", "/", ["jazz", "news"]) : ok(p, "/library", [])));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "保存先のフォルダを選ぶ" }));
    await userEvent.click(await screen.findByRole("button", { name: "news" }));
    await waitFor(() => expect(screen.getByLabelText("場所")).toHaveValue("/library/news"));
    await userEvent.click(screen.getByRole("button", { name: "選ぶ" }));
    await waitFor(() => expect(screen.getByLabelText("保存先のフォルダ")).toHaveValue("/library/news"));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("欄の値が無いフォルダなら、在る先祖を開き、理由を出す", async () => {
    const calls = mockApi(base, undefined, (p) =>
      p === "/library" ? ok("/library", "/", ["a"]) : { status: 400, body: { error: `フォルダを開けない: ${p}` } },
    );
    renderPage();
    const input = await screen.findByLabelText("保存先のフォルダ");
    await userEvent.clear(input);
    await userEvent.type(input, "/library/new/deeper");
    await userEvent.click(screen.getByRole("button", { name: "保存先のフォルダを選ぶ" }));
    await waitFor(() => expect(screen.getByLabelText("場所")).toHaveValue("/library"));
    expect(await screen.findByRole("alert")).toHaveTextContent("フォルダを開けない: /library/new/deeper");
    expect(folderCalls(calls)).toEqual(["/library/new/deeper", "/library/new", "/library"]);
  });

  it("UNC の共有の下の値は、400 を繰り返さずに根の一覧を開く", async () => {
    const unc = String.raw`\\server\share\new`;
    const calls = mockApi(base, undefined, (p) =>
      p === "" ? ok("", "", ["C:"]) : { status: 400, body: { error: `開けない: ${p}` } },
    );
    renderPage();
    const input = await screen.findByLabelText("保存先のフォルダ");
    await userEvent.clear(input);
    await userEvent.click(input);
    await userEvent.paste(unc);
    await userEvent.click(screen.getByRole("button", { name: "保存先のフォルダを選ぶ" }));
    expect(await screen.findByRole("button", { name: "C:" })).toBeInTheDocument();
    expect(folderCalls(calls)).toEqual([unc, String.raw`\\server\share`, ""]);
  });

  const netFail = "フォルダを読み込めませんでした。通信を確かめてください。";

  it("開いたときに通信が失敗したら、通信を確かめてほしいと出す", async () => {
    mockApi(base, undefined, () => {
      throw new TypeError("network");
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "保存先のフォルダを選ぶ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(netFail);
  });

  it("「開く」・上のフォルダ・一覧のフォルダで通信が失敗したら、通信を確かめるよう出し、一覧は前のまま残る", async () => {
    let down = false;
    mockApi(base, undefined, (p) => {
      if (down) throw new TypeError("network");
      return ok(p, "/", ["jazz"]);
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "保存先のフォルダを選ぶ" }));
    const jazz = await screen.findByRole("button", { name: "jazz" });
    down = true;
    await userEvent.click(jazz);
    expect(await screen.findByRole("alert")).toHaveTextContent(netFail);
    expect(screen.getByRole("button", { name: "jazz" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "上のフォルダ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(netFail);
    await userEvent.click(screen.getByRole("button", { name: "開く" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(netFail);
    expect(screen.getByRole("button", { name: "jazz" })).toBeInTheDocument();
  });

  it("根の一覧まで 400 なら、最初に開けなかった理由を出す", async () => {
    mockApi(base, undefined, (p) => ({ status: 400, body: { error: `開けない: ${p}` } }));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "保存先のフォルダを選ぶ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("開けない: /library");
  });

  it("欄が空で根の一覧が 400 なら、その理由を出す", async () => {
    mockApi({ ...base, settings: { ...base.settings, backup_dir: "" } }, undefined, () => ({
      status: 400,
      body: { error: "根の一覧を読めない" },
    }));
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(region).getByRole("button", { name: "自動のバックアップを取る先のフォルダを選ぶ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("根の一覧を読めない");
  });

  it("「開く」で打った先が 400 なら、理由を出し、一覧は前のまま残る", async () => {
    mockApi(base, undefined, (p) => (p === "/nope" ? { status: 400, body: { error: "フォルダを開けない: /nope" } } : ok(p, "/", ["jazz"])));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "保存先のフォルダを選ぶ" }));
    await screen.findByRole("button", { name: "jazz" });
    const where = screen.getByLabelText("場所");
    await userEvent.clear(where);
    await userEvent.type(where, "/nope");
    await userEvent.click(screen.getByRole("button", { name: "開く" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("フォルダを開けない: /nope");
    expect(screen.getByRole("button", { name: "jazz" })).toBeInTheDocument();
  });

  it("欄が空なら根の一覧を開く", async () => {
    const calls = mockApi({ ...base, settings: { ...base.settings, backup_dir: "" } }, undefined, () => ok("", "", ["x"]));
    renderPage();
    const region = await screen.findByRole("region", { name: "バックアップ" });
    await userEvent.click(within(region).getByRole("button", { name: "自動のバックアップを取る先のフォルダを選ぶ" }));
    expect(await screen.findByRole("button", { name: "x" })).toBeInTheDocument();
    expect(folderCalls(calls)).toEqual([""]);
  });

  it("一覧の先頭の .. で親へ上がる。根の一覧では .. を出さない", async () => {
    const calls = mockApi(base, undefined, (p) => (p === "" ? ok("", "", ["C:"]) : ok(p, "", [])));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "保存先のフォルダを選ぶ" }));
    const up = await screen.findByRole("button", { name: "上のフォルダ" });
    expect(up).toHaveTextContent("..");
    expect(screen.getByText("フォルダはありません。")).toBeInTheDocument();
    await userEvent.click(up);
    expect(await screen.findByRole("button", { name: "C:" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上のフォルダ" })).toBeNull();
    expect(folderCalls(calls)).toEqual(["/library", ""]);
  });

  describe("IdP のログイン", () => {
    const configured: IdpView = {
      ...idpBase,
      issuer: "https://idp.example",
      client_id: "rajikura",
      web_url: "https://rajikura.example",
      redirect_url: "https://rajikura.example/api/idp/callback",
      web_host: "rajikura.example",
    };

    afterEach(() => {
      window.history.replaceState(null, "", "/");
    });

    it("IdP の設定を保存でき、リダイレクト URL をコピーできる形で出す", async () => {
      let saved: IdpView = idpBase;
      const calls = mockApi(base, undefined, undefined, (method, _url, body) => {
        if (method === "PUT") {
          const b = body as { issuer: string; client_id: string; web_url: string };
          saved = { ...configured, ...b, client_secret_set: true };
        }
        return { status: 200, body: saved };
      });
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await within(region).findByLabelText("issuer");
      expect(within(region).queryByText("https://rajikura.example/api/idp/callback")).toBeNull();
      await userEvent.type(within(region).getByLabelText("issuer"), "https://idp.example");
      await userEvent.type(within(region).getByLabelText("client id"), "rajikura");
      await userEvent.type(within(region).getByLabelText("client secret"), "s3cret");
      await userEvent.type(within(region).getByLabelText(/Web UI の URL/), "https://rajikura.example");
      await userEvent.click(within(region).getByRole("button", { name: "保存" }));
      expect(await within(region).findByText("https://rajikura.example/api/idp/callback")).toBeInTheDocument();
      expect(within(region).getByRole("button", { name: "コピー" })).toBeInTheDocument();
      expect(calls.find((c) => c.method === "PUT /api/idp")?.body).toEqual({
        issuer: "https://idp.example",
        client_id: "rajikura",
        web_url: "https://rajikura.example",
        client_secret: "s3cret",
      });
      // 保存した後、client secret の欄は空に戻り、「削除」を出す
      expect(within(region).getByLabelText("client secret")).toHaveValue("");
      expect(within(region).getByRole("button", { name: "client secret を削除" })).toBeInTheDocument();
    });

    it("client secret を空のまま保存したら送らず、「削除」を押したときだけ空の文字列を送る", async () => {
      const calls = mockApi(base, undefined, undefined, () => ({ status: 200, body: { ...configured, client_secret_set: true } }));
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await userEvent.click(await within(region).findByRole("button", { name: "保存" }));
      await userEvent.click(within(region).getByRole("button", { name: "client secret を削除" }));
      const puts = calls.filter((c) => c.method === "PUT /api/idp").map((c) => c.body);
      expect(puts).toHaveLength(2);
      expect(puts[0]).not.toHaveProperty("client_secret");
      expect(puts[1]).toHaveProperty("client_secret", "");
    });

    it("Given 復号できない client secret がある、When 画面を開く、Then 欄に「入力し直してください」と出る", async () => {
      mockApi(base, undefined, undefined, () => ({ status: 200, body: { ...configured, client_secret_set: true, client_secret_unreadable: true } }));
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(await within(region).findByPlaceholderText("復号できません。入力し直してください")).toBeInTheDocument();
    });

    it("保存を断られたら理由を区切りに出す", async () => {
      mockApi(base, undefined, undefined, (method) =>
        method === "PUT" ? { status: 400, body: { error: "issuer が URL ではない" } } : { status: 200, body: idpBase },
      );
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await userEvent.click(await within(region).findByRole("button", { name: "保存" }));
      expect(await within(region).findByRole("alert")).toHaveTextContent("issuer が URL ではない");
    });

    it("IdP の設定を読めなかった（API の答えではない失敗）ときは、英語のエラー文でなく固定の文を出す", async () => {
      mockApi(base, undefined, undefined, () => {
        throw new TypeError("Failed to fetch");
      });
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(await within(region).findByRole("alert")).toHaveTextContent("IdP の設定を読み込めませんでした。通信を確かめてください。");
      expect(within(region).queryByText(/Failed to fetch/)).toBeNull();
    });

    it("Web UI の URL の名前が 許すホスト名に入っていなければ知らせる", async () => {
      mockApi(base, undefined, undefined, () => ({ status: 200, body: { ...configured, web_host_allowed: false } }));
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(await within(region).findByRole("status")).toHaveTextContent("rajikura.example");
      expect(within(region).getByRole("status")).toHaveTextContent("許すホスト名");
    });

    it("Web UI の URL の名前が 許すホスト名に入っていれば知らせを出さない", async () => {
      mockApi(base, undefined, undefined, () => ({ status: 200, body: configured }));
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await within(region).findByText("https://rajikura.example/api/idp/callback");
      expect(within(region).queryByRole("status")).toBeNull();
    });

    it("今のパスワードを入れて連携を始めると、返った URL へ移る", async () => {
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign, href: window.location.href });
      const calls = mockApi(base, undefined, undefined, (method, url) =>
        method === "POST" && url === "/api/idp/link"
          ? { status: 200, body: { url: "https://idp.example/authorize?x=1" } }
          : { status: 200, body: configured },
      );
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await userEvent.type(await within(region).findByLabelText(/今のパスワード/), "pw");
      await userEvent.click(within(region).getByRole("button", { name: "IdP と連携する" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://idp.example/authorize?x=1"));
      expect(calls.find((c) => c.method === "POST /api/idp/link")?.body).toEqual({ password: "pw" });
    });

    it("パスワードが違えば理由を出して移らない。Web UI の URL で開き直すよう求められたら、そのリンクを出す", async () => {
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign, href: window.location.href });
      let status = 403;
      mockApi(base, undefined, undefined, (method, url) => {
        if (method === "POST" && url === "/api/idp/link") {
          return status === 403
            ? { status, body: { error: "今のパスワードが違う" } }
            : { status, body: { error: "Web UI の URL で開いてほしい", web_url: "https://rajikura.example" } };
        }
        return { status: 200, body: configured };
      });
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await userEvent.type(await within(region).findByLabelText(/今のパスワード/), "bad");
      await userEvent.click(within(region).getByRole("button", { name: "IdP と連携する" }));
      expect(await within(region).findByRole("alert")).toHaveTextContent("今のパスワードが違う");
      status = 409;
      await userEvent.click(within(region).getByRole("button", { name: "IdP と連携する" }));
      expect(await within(region).findByRole("link", { name: "https://rajikura.example" })).toHaveAttribute(
        "href",
        "https://rajikura.example/settings",
      );
      expect(assign).not.toHaveBeenCalled();
    });

    it("IdP の設定を保存するまで、連携は始められない", async () => {
      mockApi(base);
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      await within(region).findByRole("button", { name: "保存" });
      expect(within(region).queryByRole("button", { name: "IdP と連携する" })).toBeNull();
    });

    it("連携中のアカウント（preferred_username）を出し、外せる。外すときパスワードは求めない", async () => {
      let view: IdpView = { ...configured, binding: { issuer: "https://idp.example", subject: "sub-1", email: "me@example.com", preferred_username: "me-name" } };
      const calls = mockApi(base, undefined, undefined, (method) => {
        if (method === "DELETE") view = { ...view, binding: null };
        return { status: 200, body: view };
      });
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(await within(region).findByText("me-name")).toBeInTheDocument();
      expect(within(region).queryByLabelText(/今のパスワード/)).toBeNull();
      await userEvent.click(within(region).getByRole("button", { name: "連携を解除" }));
      expect(await within(region).findByRole("button", { name: "IdP と連携する" })).toBeInTheDocument();
      expect(within(region).queryByText("me-name")).toBeNull();
      expect(calls.find((c) => c.method === "DELETE /api/idp/link")?.body).toBeUndefined();
    });

    it("preferred_username が無ければ email を出す", async () => {
      mockApi(base, undefined, undefined, () => ({
        status: 200,
        body: { ...configured, binding: { issuer: "https://idp.example", subject: "sub-1", email: "me@example.com", preferred_username: "" } },
      }));
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(await within(region).findByText("me@example.com")).toBeInTheDocument();
    });

    it("preferred_username も email も無ければ sub を出す", async () => {
      mockApi(base, undefined, undefined, () => ({
        status: 200,
        body: { ...configured, binding: { issuer: "https://idp.example", subject: "sub-only", email: "", preferred_username: "" } },
      }));
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(await within(region).findByText("sub-only")).toBeInTheDocument();
    });

    it("連携して戻ってきた（?idp_linked=1）ら知らせ、URL からそのキーだけを消す", async () => {
      window.history.replaceState(null, "", "/settings?idp_linked=1&x=1");
      mockApi(base);
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(within(region).getByRole("status")).toHaveTextContent("IdP と連携しました。");
      expect(window.location.pathname + window.location.search).toBe("/settings?x=1");
    });

    it("連携に失敗して戻ってきた（?idp_error=）ら理由を出す", async () => {
      window.history.replaceState(null, "", "/settings?idp_error=denied");
      mockApi(base);
      renderPage();
      const region = await screen.findByRole("region", { name: "IdP のログイン" });
      expect(within(region).getByRole("alert")).toHaveTextContent("IdP がログインを拒否しました。");
      expect(window.location.search).toBe("");
    });
  });
});

describe("SettingsPage のテスト通知", () => {
  const sentBody = { sent: true, sentAt: "2026-10-15T04:00:00Z", notification: { id: 3, kind: "test", message: "", createdAt: "2026-10-15T04:00:00Z", failed: false, read: true } };

  it("「通知」の区切りの、通知先の欄の下に、ボタンと「保存した通知先に送ります。」を出す", async () => {
    mockApi(base);
    renderPage();
    const region = await screen.findByRole("region", { name: "通知" });
    const select = within(region).getByRole("combobox", { name: "通知先" });
    const button = within(region).getByRole("button", { name: "テスト通知を送る" });
    expect(within(region).getByText("保存した通知先に送ります。")).toBeInTheDocument();
    expect(select.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("押すと POST /api/notifications/test を 1 回だけ呼び、送っている間は押せず、送れたら結果と onTestSent", async () => {
    let release: () => void = () => {};
    const calls = mockApi(base, undefined, undefined, undefined, () => ({ status: 200, body: sentBody }));
    const f = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/notifications/test") await new Promise<void>((r) => (release = r));
        return f(url, init);
      }),
    );
    const onTestSent = vi.fn();
    renderPage(vi.fn(), onTestSent);
    const region = await screen.findByRole("region", { name: "通知" });
    await userEvent.click(within(region).getByRole("button", { name: "テスト通知を送る" }));
    expect(await within(region).findByRole("button", { name: "送っています…" })).toBeDisabled();
    release();
    expect(await within(region).findByText("送りました（10/15(木) 13:00）。通知先に届いたかを確かめてください。")).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "テスト通知を送る" })).toBeEnabled();
    expect(calls.filter((c) => c.method === "POST /api/notifications/test")).toHaveLength(1);
    expect(onTestSent).toHaveBeenCalledTimes(1);
  });

  it("送れなかったら通知先のエラーを出す", async () => {
    mockApi(base, undefined, undefined, undefined, () => ({ status: 200, body: { sent: false, error: "slack: 状態 404 が返った", notification: {} } }));
    const onTestSent = vi.fn();
    renderPage(vi.fn(), onTestSent);
    const region = await screen.findByRole("region", { name: "通知" });
    await userEvent.click(within(region).getByRole("button", { name: "テスト通知を送る" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent(`送れませんでした。通知先の設定を確かめてください。slack: 状態 404 が返った`);
    expect(onTestSent).toHaveBeenCalledTimes(1);
  });

  it.each([
    [409, "テスト通知を送る口がつながっていない"],
    [500, "内部エラー"],
  ])("API が %i を返したら、そのエラーを出し、onTestSent は呼ばない", async (status, error) => {
    mockApi(base, undefined, undefined, undefined, () => ({ status, body: { error } }));
    const onTestSent = vi.fn();
    renderPage(vi.fn(), onTestSent);
    const region = await screen.findByRole("region", { name: "通知" });
    await userEvent.click(within(region).getByRole("button", { name: "テスト通知を送る" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent(`送れませんでした。通知先の設定を確かめてください。${error}`);
    expect(within(region).getByRole("button", { name: "テスト通知を送る" })).toBeEnabled();
    expect(onTestSent).not.toHaveBeenCalled();
  });

  it("例外のメッセージが空でも、見出しの文だけにせず、原因は不明ですと添える", async () => {
    mockApi(base);
    const f = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/notifications/test") throw new Error("");
        return f(url, init);
      }),
    );
    renderPage();
    const region = await screen.findByRole("region", { name: "通知" });
    await userEvent.click(within(region).getByRole("button", { name: "テスト通知を送る" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("送れませんでした。通知先の設定を確かめてください。原因は不明です。");
  });

  it("通知先なしの結果（noChannel）は「履歴に追加しました」と出す", async () => {
    mockApi(base, undefined, undefined, undefined, () => ({ status: 200, body: { sent: false, noChannel: true, notification: {} } }));
    const onTestSent = vi.fn();
    renderPage(vi.fn(), onTestSent);
    const region = await screen.findByRole("region", { name: "通知" });
    await userEvent.click(within(region).getByRole("button", { name: "テスト通知を送る" }));
    expect(await within(region).findByRole("status")).toHaveTextContent("履歴に追加しました。トレイには 1 分以内に届きます。");
    expect(within(region).queryByRole("alert")).toBeNull();
    expect(onTestSent).toHaveBeenCalledTimes(1);
  });

  it("通知先の欄を変えて保存しないまま押しても、POST /api/notifications/test だけで、設定は保存せず、欄の値も送らない", async () => {
    const calls = mockApi(base);
    renderPage();
    const region = await screen.findByRole("region", { name: "通知" });
    await userEvent.click(within(region).getByRole("combobox", { name: "通知先" }));
    await userEvent.click(await screen.findByRole("option", { name: "Slack", hidden: true }));
    await userEvent.click(within(region).getByRole("button", { name: "テスト通知を送る" }));
    await within(region).findByText(/送りました/);
    expect(calls.filter((c) => !c.method.startsWith("GET"))).toEqual([{ method: "POST /api/notifications/test", body: undefined }]);
  });
});
