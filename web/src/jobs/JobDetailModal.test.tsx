import { MantineProvider } from "@mantine/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JobDetailModal } from "./JobDetailModal";
import type { JobDetail } from "./jobsApi";

const job: JobDetail = {
  id: 1,
  showName: "番組A",
  day: "2026-10-11",
  part: 0,
  state: "done",
  attempts: 1,
  nextAttemptAt: "2026-10-12T05:00:00Z",
  deadline: "2026-10-18T05:00:00Z",
  retryable: false,
  settled: false,
  byPerson: false,
  live: false,
  skippable: false,
  recordable: false,
  rerecordable: false,
  chapters: "added",
  outputPath: "",
  missingCount: 0,
  lastFailedStage: "",
  lastError: "",
  stations: [{ stationId: "TBS", start: "2026-10-11T01:00:00Z", end: "2026-10-11T02:00:00Z" }],
  airings: [{ stationId: "TBS", start: "2026-10-11T01:00:00Z", end: "2026-10-11T02:00:00Z", title: "番組A", performer: "", description: "", missing: false }],
  attemptLog: [{ startedAt: "2026-10-11T02:05:00Z", endedAt: "2026-10-11T02:06:00Z", failedStage: "", error: "", durationSeconds: 3600 }],
  durationSeconds: 3600,
};

function mockJob(body: JobDetail) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      if (key !== "GET /api/jobs/1") throw new Error(`想定外の呼び出し: ${key}`);
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}

const renderModal = () =>
  render(
    <MantineProvider env="test">
      <JobDetailModal id={1} onClose={() => {}} onChanged={() => {}} />
    </MantineProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("JobDetailModal のチャプターの書き込みの履歴", () => {
  it("書き込みのたびの行を、時刻・誰が・結果（件数・理由）で、試行の履歴とは別の欄に出す", async () => {
    mockJob({
      ...job,
      chapterWrites: [
        { at: "2026-10-11T02:40:00Z", by: "refetch", result: "failed", count: 0, error: "保存先にファイルが無い" },
        { at: "2026-10-11T03:10:00Z", by: "refetch", result: "not_fetched", count: 0, error: "" },
        { at: "2026-10-11T03:40:00Z", by: "redo", result: "written", count: 12, error: "" },
      ],
    });
    renderModal();
    const rows = await screen.findAllByTestId("chapter-write");
    expect(screen.getByText("チャプターの履歴")).toBeInTheDocument();
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("10/11(日) 11:40 ・ チャプターの取り直し ・ 書き込めませんでした（ファイルは変わっていません）")).toBeInTheDocument();
    expect(within(rows[0]).getByText("保存先にファイルが無い")).toBeInTheDocument();
    expect(within(rows[1]).getByText("10/11(日) 12:10 ・ チャプターの取り直し ・ チャプターを取得できなかったため、書き込みませんでした")).toBeInTheDocument();
    expect(within(rows[2]).getByText("10/11(日) 12:40 ・ チャプターの書き込み直し ・ 12 件を書き込みました")).toBeInTheDocument();
    // 試した履歴の行には混ざらない。
    expect(screen.getAllByTestId("attempt")).toHaveLength(1);
  });

  it("履歴が無ければ（空の配列・古い serve で欄が無い）欄を出さない", async () => {
    for (const body of [{ ...job, chapterWrites: [] }, job]) {
      mockJob(body);
      const { unmount } = renderModal();
      await screen.findAllByTestId("attempt");
      expect(screen.queryByText("チャプターの履歴")).toBeNull();
      expect(screen.queryByTestId("chapter-write")).toBeNull();
      unmount();
    }
  });
});

describe("JobDetailModal の放送回の局", () => {
  const renderWithStations = (stationNames: Record<string, string>) =>
    render(
      <MantineProvider env="test">
        <JobDetailModal id={1} onClose={() => {}} onChanged={() => {}} stationNames={stationNames} />
      </MantineProvider>,
    );

  it("局の名前が分かれば、ID ではなく名前を出す", async () => {
    mockJob(job);
    renderWithStations({ TBS: "TBSラジオ" });
    const row = (await screen.findAllByTestId("airing"))[0];
    expect(within(row).getByText(/^TBSラジオ ・ /)).toBeInTheDocument();
    expect(within(row).queryByText(/^TBS ・ /)).toBeNull();
  });

  it("局の名前に無い局は ID を出す", async () => {
    mockJob(job);
    renderWithStations({ QRR: "文化放送" });
    const row = (await screen.findAllByTestId("airing"))[0];
    expect(within(row).getByText(/^TBS ・ /)).toBeInTheDocument();
  });

  it("局の名前を渡されなければ（局の一覧を読めない）ID を出す", async () => {
    mockJob(job);
    renderModal();
    const row = (await screen.findAllByTestId("airing"))[0];
    expect(within(row).getByText(/^TBS ・ /)).toBeInTheDocument();
  });
});

describe("JobDetailModal の「保存先を移動」", () => {
  const movable: JobDetail = { ...job, showName: "古い名前", outputPath: "/lib/TBS/古い名前/古い名前 2026-10-11.m4a", movable: true };

  function mockMove(requests: { key: string; body: string | null }[], answer?: Response) {
    let requested = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        if (key === "GET /api/jobs/1") return new Response(JSON.stringify({ ...movable, moveRequested: requested }), { status: 200 });
        if (key === "GET /api/shows") {
          return new Response(JSON.stringify([{ name: "今の番組" }, { name: "別の番組" }]), { status: 200 });
        }
        if (key === "POST /api/jobs/1/move") {
          requests.push({ key, body: typeof init?.body === "string" ? init.body : null });
          if (answer) return answer;
          requested = true;
          return new Response(JSON.stringify({ ...movable, moveRequested: true }), { status: 200 });
        }
        throw new Error(`想定外の呼び出し: ${key}`);
      }),
    );
  }

  it("受け付けるジョブでは、押すと POST /api/jobs/{id}/move で今の番組への移しを頼み、読み直した詳細に待っていることを出す", async () => {
    const requests: { key: string; body: string | null }[] = [];
    mockMove(requests);
    const onChanged = vi.fn();
    render(
      <MantineProvider env="test">
        <JobDetailModal id={1} onClose={() => {}} onChanged={onChanged} />
      </MantineProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "保存先を移動" }));
    expect(await screen.findByText("保存先の移動を待っています。")).toBeInTheDocument();
    // 今の番組のままなら、番組を渡さない。
    expect(requests).toEqual([{ key: "POST /api/jobs/1/move", body: null }]);
    expect(onChanged).toHaveBeenCalled();
  });

  it("移し先にほかの番組を選ぶと、その番組を body の show で渡す", async () => {
    const requests: { key: string; body: string | null }[] = [];
    mockMove(requests);
    renderModal();
    const select = await screen.findByRole("combobox", { name: "移動先の番組" });
    expect(select).toHaveValue("古い名前");
    await userEvent.click(select);
    await userEvent.click(await screen.findByRole("option", { name: "今の番組", hidden: true }));
    await userEvent.click(screen.getByRole("button", { name: "保存先を移動" }));
    await screen.findByText("保存先の移動を待っています。");
    expect(requests).toEqual([{ key: "POST /api/jobs/1/move", body: JSON.stringify({ show: "今の番組" }) }]);
  });

  it("受け付けないジョブ（保存先が無い・録音中・古い serve）では出さず、API が断ったら理由を出す", async () => {
    for (const body of [job, { ...movable, state: "running" as const, movable: false }]) {
      mockJob(body);
      const { unmount } = renderModal();
      await screen.findAllByTestId("attempt");
      expect(screen.queryByRole("button", { name: "保存先を移動" })).toBeNull();
      unmount();
    }
    mockMove([], new Response(JSON.stringify({ error: "録音中のジョブは、保存先を移せない（録音が終わってから頼む）" }), { status: 409 }));
    renderModal();
    await userEvent.click(await screen.findByRole("button", { name: "保存先を移動" }));
    expect(await screen.findByText("録音中のジョブは、保存先を移せない（録音が終わってから頼む）")).toBeInTheDocument();
  });

  it("保存先の移動の履歴を、時刻・結果・移す前と移し先・理由で、ほかの履歴とは別の欄に出す。無ければ欄を出さない", async () => {
    mockJob({
      ...job,
      outputMoves: [
        { at: "2026-10-11T02:40:00Z", from: "/lib/a/a 2026-10-11.m4a", to: "/lib/b/b 2026-10-11.m4a", result: "target_exists", error: "" },
        { at: "2026-10-11T03:10:00Z", from: "/lib/a.m4a", to: "", result: "not_show_path", error: "" },
        { at: "2026-10-11T03:40:00Z", from: "/lib/a/a 2026-10-11.m4a", to: "/lib/b/b 2026-10-11.m4a", result: "failed", error: "書けない" },
        { at: "2026-10-11T04:10:00Z", from: "/lib/a/a 2026-10-11.m4a", to: "/lib/b/b 2026-10-11.m4a", result: "moved", error: "" },
        { at: "2026-10-11T04:40:00Z", from: "/lib/b/b 2026-10-11.m4a", to: "/lib/b/b 2026-10-11.m4a", result: "album_rewritten", error: "" },
      ],
    });
    const { unmount } = renderModal();
    const rows = await screen.findAllByTestId("output-move");
    expect(screen.getByText("保存先の移動の履歴")).toBeInTheDocument();
    expect(rows).toHaveLength(5);
    expect(within(rows[0]).getByText("10/11(日) 11:40 ・ 移動先に同じ名前のファイルがあるため、移動しませんでした")).toBeInTheDocument();
    expect(within(rows[0]).getByText("/lib/a/a 2026-10-11.m4a → /lib/b/b 2026-10-11.m4a")).toBeInTheDocument();
    expect(within(rows[1]).getByText("10/11(日) 12:10 ・ 保存先が番組名のフォルダになっていないため、移動しませんでした")).toBeInTheDocument();
    expect(within(rows[1]).getByText("/lib/a.m4a")).toBeInTheDocument();
    expect(within(rows[2]).getByText("書けない")).toBeInTheDocument();
    expect(within(rows[3]).getByText("10/11(日) 13:10 ・ 移動しました")).toBeInTheDocument();
    expect(within(rows[4]).getByText("10/11(日) 13:40 ・ 保存先は同じなので、アルバム名だけ書き換えました")).toBeInTheDocument();
    // 移す前と移し先が同じ行は、パスを 1 回だけ出す。
    expect(within(rows[4]).getByText("/lib/b/b 2026-10-11.m4a")).toBeInTheDocument();
    expect(rows[4].textContent).not.toContain("→");
    expect(within(rows[3]).getByText("/lib/a/a 2026-10-11.m4a → /lib/b/b 2026-10-11.m4a")).toBeInTheDocument();
    expect(screen.getAllByTestId("attempt")).toHaveLength(1);
    unmount();
    for (const body of [{ ...job, outputMoves: [] }, job]) {
      mockJob(body);
      const r = renderModal();
      await screen.findAllByTestId("attempt");
      expect(screen.queryByText("保存先の移動の履歴")).toBeNull();
      r.unmount();
    }
  });
});

describe("JobDetailModal の「チャプターを書き込み直す」", () => {
  it("受け付けるジョブでは、押すと POST /api/jobs/{id}/chapters で頼み、読み直した詳細に待っていることを出す", async () => {
    let requested = false;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        calls.push(key);
        if (key === "GET /api/jobs/1") {
          return new Response(JSON.stringify({ ...job, chaptersRedoable: true, chaptersRedoRequested: requested }), { status: 200 });
        }
        if (key === "POST /api/jobs/1/chapters") {
          requested = true;
          return new Response(JSON.stringify({ ...job, chaptersRedoable: true, chaptersRedoRequested: true }), { status: 200 });
        }
        throw new Error(`想定外の呼び出し: ${key}`);
      }),
    );
    const onChanged = vi.fn();
    render(
      <MantineProvider env="test">
        <JobDetailModal id={1} onClose={() => {}} onChanged={onChanged} />
      </MantineProvider>,
    );
    // チャプターが入ったジョブにも出す（ファイルのチャプターを置き換える）。
    expect(await screen.findByText("チャプター: あり")).toBeInTheDocument();
    expect(screen.queryByText("チャプターの書き込み直しを待っています。")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "チャプターを書き込み直す" }));
    expect(await screen.findByText("チャプターの書き込み直しを待っています。")).toBeInTheDocument();
    expect(calls).toContain("POST /api/jobs/1/chapters");
    expect(onChanged).toHaveBeenCalled();
  });

  it("受け付けないジョブ（ライブ録音・録音済みでない・古い serve）では出さず、API が断ったら理由を出す", async () => {
    for (const body of [{ ...job, live: true, chaptersRedoable: false }, { ...job, state: "retrying" as const }]) {
      mockJob(body);
      const { unmount } = renderModal();
      await screen.findAllByTestId("attempt");
      expect(screen.queryByRole("button", { name: "チャプターを書き込み直す" })).toBeNull();
      unmount();
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        if (key === "GET /api/jobs/1") return new Response(JSON.stringify({ ...job, chaptersRedoable: true }), { status: 200 });
        if (key === "POST /api/jobs/1/chapters") {
          return new Response(JSON.stringify({ error: "ライブ録音のジョブにはチャプターを入れ直せない" }), { status: 409 });
        }
        throw new Error(`想定外の呼び出し: ${key}`);
      }),
    );
    renderModal();
    await userEvent.click(await screen.findByRole("button", { name: "チャプターを書き込み直す" }));
    expect(await screen.findByText("ライブ録音のジョブにはチャプターを入れ直せない")).toBeInTheDocument();
  });
});

const skipped: JobDetail = { ...job, state: "skipped", settled: true, recordable: true, retryable: true };
const recordAs = { name: "番組「番組A」として録る" };
const heading = "ほかの番組として録る場合は、番組表から予約してください。";

describe("JobDetailModal の「番組「…」として録る」（ADR 0047）", () => {
  it("Given 録らない予定のジョブ、When 詳細を開く、Then 「番組「A」として録る」が出る", async () => {
    mockJob({ ...skipped, settled: false, retryable: false, byPerson: true });
    renderModal();
    expect(await screen.findByRole("button", recordAs)).toBeInTheDocument();
  });

  it("Given 録音期限の前の録らなかったのジョブ、When 詳細を開く、Then 「再試行」ではなく「番組「A」として録る」が出る", async () => {
    mockJob(skipped);
    renderModal();
    expect(await screen.findByRole("button", recordAs)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "再試行" })).toBeNull();
  });

  it("Given 録音期限の前の録らなかったのジョブ、When 「番組「A」として録る」を押す、Then record を呼ぶ（retry は呼ばない）", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        return new Response(JSON.stringify(url === "/api/jobs/1" ? skipped : { ...skipped, state: "retrying" }), { status: 200 });
      }),
    );
    renderModal();
    await userEvent.click(await screen.findByRole("button", recordAs));
    await vi.waitFor(() => expect(calls).toContain("POST /api/jobs/1/record"));
    expect(calls).not.toContain("POST /api/jobs/1/retry");
  });

  it("Given 期限切れや再試行待ちのジョブ、When 詳細を開く、Then 「再試行」は今までどおり使える", async () => {
    for (const state of ["expired", "retrying"] as const) {
      mockJob({ ...job, state, retryable: true });
      const { unmount } = renderModal();
      expect(await screen.findByRole("button", { name: "再試行" })).toBeInTheDocument();
      expect(screen.queryByRole("button", recordAs)).toBeNull();
      unmount();
    }
  });

  it("番組名の食い違いで止まったジョブには、番組表から予約する案内と、最初の放送回を開くリンクを出す", async () => {
    mockJob(skipped);
    renderModal();
    expect(await screen.findByText(heading)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "番組表で開く" })).toHaveAttribute("href", "/?day=2026-10-11&airing=TBS_20261011100000");
  });

  it("人が決めたジョブと、録れないジョブには、番組表の案内を出さない", async () => {
    for (const over of [{ byPerson: true }, { recordable: false, retryable: false }]) {
      mockJob({ ...skipped, ...over });
      const { unmount } = renderModal();
      await screen.findByText(/録りませんでした/);
      expect(screen.queryByText(heading)).toBeNull();
      expect(screen.queryByRole("link", { name: "番組表で開く" })).toBeNull();
      unmount();
    }
  });

  it("Given B が録る・録り終えた A のジョブ、When 詳細を開く、Then ボタンとリンクは出ず、「この回は、番組「B」で録音しています。」と出る", async () => {
    mockJob({ ...skipped, recordable: false, retryable: false, recordedByShowName: "番組B" });
    renderModal();
    expect(await screen.findByText("この回は、番組「番組B」で録音しています。")).toBeInTheDocument();
    expect(screen.queryByRole("button", recordAs)).toBeNull();
    expect(screen.queryByRole("link", { name: "番組表で開く" })).toBeNull();
  });
});
