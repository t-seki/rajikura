import { Alert, Anchor, Badge, Button, Group, Loader, Modal, Stack, Switch, Table, Text, Title } from "@mantine/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getGuideAreas } from "../guide/api";
import { listJobs } from "../jobs/jobsApi";
import { SortableTh } from "../ui/SortableTh";
import type { SortState } from "../ui/sort";
import { joinName } from "../ui/text";
import { notifySuccess } from "../ui/toast";
import {
  createShow,
  deleteShow,
  getShow,
  listShows,
  listStations,
  replaceShow,
  setShowEnabled,
  type Show,
  type Station,
} from "./api";
import {
  nextAiringLabel,
  notAreaFreeShowMessage,
  outOfAreaStations,
  UNMATCHED_TITLED_PREFIX,
  unmatchedDayLines,
  unmatchedGuideHref,
  unmatchedGuideLinkLabel,
  unmatchedRange,
  weeklySummaries,
} from "./format";
import { ShowForm } from "./ShowForm";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

type SortKey = "name" | "next";

// 次の放送予定の時刻（ミリ秒）。無効な番組と、当たる放送回が無い番組は null。
const nextTime = (r: Show) => (r.enabled && r.next_airing ? new Date(r.next_airing).getTime() : null);
const byName = (a: Show, b: Show) => a.name.localeCompare(b.name, "ja");

// 既定は次の放送予定の近い順。次の放送予定が無い番組は、向きによらず下に置き、その中は名前順。
function sortShows(list: Show[], sort: SortState<SortKey>): Show[] {
  const out = [...list];
  if (sort?.key === "name") {
    out.sort((a, b) => (sort.dir === "asc" ? byName(a, b) : byName(b, a)));
    return out;
  }
  const dir = sort?.dir === "desc" ? -1 : 1;
  out.sort((a, b) => {
    const ta = nextTime(a);
    const tb = nextTime(b);
    if (ta === null && tb === null) return byName(a, b);
    if (ta === null) return 1;
    if (tb === null) return -1;
    return ta === tb ? byName(a, b) : dir * (ta - tb);
  });
  return out;
}

/**
 * 番組の画面。一覧・作成・編集・削除・有効／無効。
 * onOpenEdit があれば、編集を開く番組は URL（`/shows/{名前}`）で決まる: 一覧を読んだ後に openName の番組の編集を開き、
 * 編集を開く・閉じる操作は onOpenEdit・onCloseEdit に頼む（ADR 0024）。openName の番組が一覧に無ければ、編集を開かずに
 * 「見つからない」を出して onMissingEdit を呼ぶ（一覧の URL に置き換える。閉じるボタンの onCloseEdit と違い、戻らない）。
 * 一覧を読めなかったときは、エラーを出したまま開かない（URL もそのまま）。作るダイアログは URL にしない。
 * onOpenEdit が無ければ、編集はこの画面の中だけで開く。
 * 当たらない日の番組名の合う放送回は、番組表のその放送回を開くリンクにする。ふつうに押したら onOpenGuide で画面の中で移り
 * （履歴に積む）、中クリック・Ctrl+クリックなどはブラウザに任せる（別タブで開く）。onOpenGuide が無ければブラウザに任せる。
 */
export function ShowsPage({
  openName = null,
  onOpenEdit,
  onCloseEdit,
  onMissingEdit,
  onOpenGuide,
}: {
  openName?: string | null;
  onOpenEdit?: (name: string) => void;
  onCloseEdit?: () => void;
  onMissingEdit?: () => void;
  onOpenGuide?: (href: string) => void;
} = {}) {
  const [shows, setShows] = useState<Show[] | null>(null);
  const [stations, setStations] = useState<Station[] | null>(null);
  // 会員種別がエリアフリー・ダブルプランか（番組表のエリアの一覧の switchable。読めなければ null で、当てない旨を出さない。
  // キーワードの画面と同じ）。
  const [areaFree, setAreaFree] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  // editing は、編集中の番組（undefined なら作成、null ならフォームを閉じている）。
  const [editing, setEditing] = useState<Show | undefined | null>(null);
  const [deleting, setDeleting] = useState<Show | null>(null);
  const [busy, setBusy] = useState(false);
  // 無効にする件数を取っている間は、スイッチ・編集・削除を押せなくする（別の番組の確かめや Modal の重なりを防ぐ）
  const [checking, setChecking] = useState(false);
  const [sort, setSort] = useState<SortState<SortKey>>(null);
  // 無効にする確かめ。count は消える録音予定のジョブの数（取れなければ null）
  const [disabling, setDisabling] = useState<{ show: Show; count: number | null } | null>(null);
  const sorted = useMemo(() => (shows ? sortShows(shows, sort) : null), [shows, sort]);
  // 一覧を最初に読み終えた（読めなかったときも）。openName を片付ける合図
  const [loaded, setLoaded] = useState(false);
  // 毎週の予約が無い番組ごとの、1 回の予約の数（番組を 1 つ読んで数える）。読めなかった番組は入らない。
  const [onceCounts, setOnceCounts] = useState<Record<string, number>>({});
  // 毎週の予約が無い番組ごとの、1 回の予約の局（1 回の予約の数と一緒に読む）。当てない旨を出すのに使う。
  const [onceStations, setOnceStations] = useState<Record<string, string[]>>({});
  const [showIdle, setShowIdle] = useState(false);
  // 予約の無い番組（毎週も 1 回も持たない）の名前。1 回の予約の数が分かった番組だけ。
  const idle = useMemo(
    () => new Set((shows ?? []).filter((r) => r.weekly.length === 0 && onceCounts[r.name] === 0).map((r) => r.name)),
    [shows, onceCounts],
  );

  const reload = useCallback(async () => {
    try {
      setShows(await listShows());
    } catch (e) {
      setError(message(e, "番組の一覧を読み込めませんでした。"));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    reload();
    // 局の一覧は、取れなければ局 ID を手で打つ（フォームが TextInput にする）。
    listStations().then(setStations, () => setStations([]));
    getGuideAreas().then(
      (a) => setAreaFree(a.switchable),
      () => setAreaFree(null),
    );
  }, [reload]);

  // 一覧は 1 回の予約の数を持たないので、毎週が無い番組だけ 1 つずつ読んで数える（読めなければ分けずに一覧に残す）。
  useEffect(() => {
    // 編集ダイアログが開いている間は読まない。閉じたときに読み直す（ダイアログで 1 回の予約を足す・消すだけでも数が変わる）。
    if (!shows || editing !== null) return;
    let live = true;
    for (const r of shows) {
      if (r.weekly.length > 0) continue;
      getShow(r.name).then(
        (d) => {
          if (!live) return;
          setOnceCounts((c) => ({ ...c, [r.name]: (d.onces ?? []).length }));
          setOnceStations((c) => ({ ...c, [r.name]: (d.onces ?? []).map((o) => o.stationId) }));
        },
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [shows, editing]);

  const routed = onOpenEdit !== undefined;
  // URL の番組の編集を開く・閉じる。一覧を読み直しても（保存の後など）開き直さないよう、URL が変わったときと最初に読み終えたときだけ見る。
  const missingRef = useRef(onMissingEdit);
  missingRef.current = onMissingEdit;
  useEffect(() => {
    if (!routed) return;
    if (openName === null) {
      // 作るダイアログ（undefined）は URL によらない
      setEditing((cur) => (cur === undefined ? cur : null));
      return;
    }
    // 一覧を読めなかったときは、エラーはもう出ているので開かない
    if (!loaded || shows === null) return;
    const target = shows.find((s) => s.name === openName);
    if (target) setEditing(target);
    else {
      setError(`番組「${openName}」が見つかりませんでした。`);
      missingRef.current?.();
    }
  }, [routed, openName, loaded]);

  /** 編集を開く。 */
  const startEdit = (r: Show) => (routed ? onOpenEdit(r.name) : setEditing(r));
  /** 作る・編集のダイアログを閉じる。編集なら URL も一覧に戻す。 */
  const closeForm = () => {
    const wasEditing = editing !== null && editing !== undefined;
    setEditing(null);
    if (routed && wasEditing) onCloseEdit?.();
  };

  async function save(show: Show) {
    if (editing === undefined) await createShow(show);
    else if (editing) await replaceShow(editing.name, show);
    notifySuccess(editing === undefined ? `番組「${show.name}」を作成しました。` : `番組「${show.name}」を保存しました。`);
    closeForm();
    setError(null);
    await reload();
  }

  async function setEnabled(show: Show, enabled: boolean, count: number | null) {
    setError(null);
    setBusy(true);
    try {
      await setShowEnabled(show.name, enabled);
      setDisabling(null);
      notifySuccess(
        enabled
          ? "有効にしました。今日から先の録音予定のジョブを作成します。"
          : count === null
            ? "無効にしました。録音予定のジョブを削除しました。"
            : `無効にしました。録音予定のジョブ ${count} 件を削除しました。`,
      );
      await reload();
    } catch (e) {
      setDisabling(null);
      setError(message(e, "有効・無効を切り替えられませんでした。"));
    } finally {
      setBusy(false);
    }
  }

  // 無効にするときだけ確かめる。消える件数は waiting のジョブをその番組の名前で数える（取れなくても止めない）。
  async function toggle(show: Show, enabled: boolean) {
    if (enabled) {
      await setEnabled(show, true, null);
      return;
    }
    if (checking) return;
    setChecking(true);
    let count: number | null = null;
    try {
      count = (await listJobs(["waiting"])).filter((j) => j.showName === show.name).length;
    } catch {
      count = null;
    } finally {
      setChecking(false);
    }
    setDisabling({ show, count });
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    setError(null);
    try {
      await deleteShow(deleting.name);
      setDeleting(null);
      notifySuccess(`番組「${deleting.name}」を削除しました。`);
      await reload();
    } catch (e) {
      setDeleting(null);
      setError(message(e, "番組を削除できませんでした。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>番組</Title>
        <Button onClick={() => setEditing(undefined)}>番組を作る</Button>
      </Group>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {shows === null ? (
        !error && <Loader />
      ) : shows.length === 0 ? (
        <Text c="dimmed">番組はまだありません。</Text>
      ) : (
        ([false, true] as const).map((idleGroup) => {
          const rows = (sorted ?? []).filter((r) => idle.has(r.name) === idleGroup);
          // 予約の無い番組は、分けて畳んで出す
          // 行の無い表（見出しだけ）は出さない
          if (rows.length === 0) return null;
          return (
        <Stack key={String(idleGroup)} gap="xs">
        {idleGroup && (
          <Button
            variant="subtle"
            size="xs"
            style={{ alignSelf: "flex-start" }}
            onClick={() => setShowIdle((v) => !v)}
            aria-expanded={showIdle}
          >
            {showIdle ? "▾" : "▸"} 予約していない番組（{rows.length} 件）
          </Button>
        )}
        {(!idleGroup || showIdle) && (
        <Table.ScrollContainer minWidth={640}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <SortableTh label="名前" sortKey="name" sort={sort} onSort={setSort} />
                <Table.Th>有効</Table.Th>
                <Table.Th>予約</Table.Th>
                <SortableTh label="次の放送予定" sortKey="next" sort={sort} onSort={setSort} />
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((s) => (
                <Table.Tr key={s.name}>
                  <Table.Td>
                    {s.name} {!s.enabled && <Badge color="gray">無効</Badge>}
                  </Table.Td>
                  <Table.Td>
                    <Switch
                      aria-label={joinName(s.name, "を有効にする")}
                      checked={s.enabled}
                      disabled={checking}
                      onChange={(e) => toggle(s, e.currentTarget.checked)}
                    />
                  </Table.Td>
                  <Table.Td>
                    {s.weekly.length === 0 ? (
                      <Text c="dimmed" size="sm">
                        {onceCounts[s.name] ? `1 回の予約が ${onceCounts[s.name]} 件` : "なし"}
                      </Text>
                    ) : (
                      weeklySummaries(s.weekly, stations ?? []).map((text, i) => (
                        <Text key={i} size="sm">
                          {text}
                        </Text>
                      ))
                    )}
                    {/* 自分のエリアの外の局の予約は、エリアフリー・ダブルプランでなければ当てない（#32）。1 回の予約の局は、
                        毎週の予約が無い番組だけ分かる（一覧は 1 回の予約を持たない）。 */}
                    {areaFree === false &&
                      (() => {
                        const labels = outOfAreaStations(
                          [...s.weekly.map((r) => r.station), ...(onceStations[s.name] ?? [])],
                          stations,
                        );
                        return (
                          labels.length > 0 && (
                            <Text size="sm" c="yellow.8" data-testid="not-area-free">
                              {notAreaFreeShowMessage(labels)}
                            </Text>
                          )
                        );
                      })()}
                  </Table.Td>
                  <Table.Td>
                    {nextAiringLabel(s.next_airing, s.enabled)}
                    {/* 当たらない日は、次の放送予定の有無によらず、その下に放送日の順に全部出す（無効な番組には付かない）。 */}
                    {s.enabled &&
                      (s.unmatched_days ?? []).map((u) => (
                        <Text key={`${u.station}@${u.start}`} size="xs" c="orange">
                          {unmatchedDayLines(u).map((line, i) =>
                            // 番組名の合う放送回は、時刻ごとに番組表のその放送回を開くリンクにする（文はリンクにしない時と同じ）
                            i === 1 && u.titled.length > 0 ? (
                              <span key={i} style={{ display: "block" }}>
                                {UNMATCHED_TITLED_PREFIX}
                                {u.titled.map((a, j) => {
                                  const href = unmatchedGuideHref(u, a, stations ?? []);
                                  return (
                                    <span key={a.start}>
                                      {j > 0 && "、"}
                                      <Anchor
                                        href={href}
                                        inherit
                                        aria-label={unmatchedGuideLinkLabel(u, a, stations ?? [])}
                                        onClick={(e: React.MouseEvent<HTMLAnchorElement>) => {
                                          if (!onOpenGuide || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                                          e.preventDefault();
                                          onOpenGuide(href);
                                        }}
                                      >
                                        {unmatchedRange(u, a)}
                                      </Anchor>
                                    </span>
                                  );
                                })}
                              </span>
                            ) : (
                              <span key={i} style={{ display: "block" }}>
                                {line}
                              </span>
                            ),
                          )}
                        </Text>
                      ))}
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xl" wrap="nowrap">
                      <Button size="xs" variant="default" disabled={checking} onClick={() => startEdit(s)} aria-label={joinName(s.name, "を編集")}>
                        編集
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        color="red"
                        disabled={checking}
                        onClick={() => setDeleting(s)}
                        aria-label={joinName(s.name, "を削除")}
                      >
                        削除
                      </Button>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        )}
        </Stack>
          );
        })
      )}

      <Modal
        opened={editing !== null}
        onClose={closeForm}
        title={editing === undefined ? "番組を作る" : "番組を編集する"}
        size="lg"
      >
        {editing !== null && (
          <ShowForm
            key={editing?.name ?? ""}
            initial={editing}
            stations={stations}
            areaFree={areaFree}
            onSubmit={save}
            onCancel={closeForm}
          />
        )}
      </Modal>

      <Modal opened={disabling !== null} onClose={() => setDisabling(null)} title="番組を無効化">
        <Stack>
          <Text>
            番組「{disabling?.show.name}」を無効にしますか？{" "}
            {disabling?.count === null
              ? "録音予定のジョブが削除されます。"
              : disabling?.count === 0
                ? "削除される録音予定のジョブはありません。"
                : `録音予定のジョブ ${disabling?.count} 件が削除されます。`}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDisabling(null)}>
              キャンセル
            </Button>
            <Button
              color="red"
              loading={busy}
              onClick={() => disabling && setEnabled(disabling.show, false, disabling.count)}
            >
              無効にする
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={deleting !== null} onClose={() => setDeleting(null)} title="番組を削除">
        <Stack>
          <Text>
            番組「{deleting?.name}」と、その予約を削除しますか？{" "}
            {"保存済みのファイルとジョブは残りますが、まだ試していない録音予定のジョブは削除されます。"}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleting(null)}>
              キャンセル
            </Button>
            <Button color="red" loading={busy} onClick={remove}>
              削除
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
