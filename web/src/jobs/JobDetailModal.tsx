import { Alert, Anchor, Button, Divider, Group, Loader, Modal, Progress, Select, Stack, Text } from "@mantine/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { broadcastRange, dayLabel } from "../guide/format";
import { listShows, type Station } from "../shows/api";
import { airingGuideHref } from "../shows/format";
import { RecordAsButton } from "../ui/RecordAsButton";
import { notifySuccess } from "../ui/toast";
import { formatDateTime, formatDuration, progressPercent, progressText, stageLabel } from "./format";
import {
  chapterWriteByLabels,
  chapterWriteResultText,
  chaptersLabels,
  getJob,
  jobAudioError,
  jobAudioUrl,
  moveJob,
  outputMoveResultLabels,
  recordJob,
  redoJobChapters,
  rerecordJob,
  retryJob,
  skipJob,
  viewState,
  type JobDetail,
} from "./jobsApi";
import { StateBadge } from "./StateBadge";

/** skipped のジョブを、誰がなぜ録らないと決めたか（ADR 0019）。 */
export function skipReason(job: JobDetail): string {
  const what = viewState(job) === "skip_planned" ? "録らない予定です" : "録りませんでした";
  if (job.byPerson) return `「録らない」の操作により、${what}。`;
  const titles = [...new Set(job.airings.map((a) => a.title))].map((t) => `「${t}」`).join("");
  return `番組表の番組名${titles}が番組「${job.showName}」の名前で始まらないため、${what}。`;
}

/** 「録り直す」を押したときの確かめの文。 */
export const rerecordConfirm = "radiko から録り直します。前に保存したファイルと同じ名前なら上書きします。よろしいですか？";

// ジョブの一覧と開いている詳細を読み直す間隔。録音の状態が変わっても知らせは出さず、表示を最新にするだけ
// （完了と失敗は通知の画面と通知先に出る）。録音中かどうかでは変えない。
export const jobsPollInterval = 10_000;

/**
 * 画面が見えている間（`document.visibilityState` が `visible`）だけ、`jobsPollInterval` ごとに `tick` を呼ぶ。
 * 裏にある間は止め、表に戻ったらすぐ 1 回呼んで間隔を数え直す。`active` が false の間は何もしない。
 */
export function useVisiblePolling(tick: () => void, active = true) {
  const latest = useRef(tick);
  latest.current = tick;
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = setInterval(() => latest.current(), jobsPollInterval);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        latest.current();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active]);
}

/**
 * 録音を聴く `<audio>`。再生・シーク・音量はブラウザの機能だけ。再生できなかった（`error` イベント）ときだけ、
 * 同じ URL を読み直して、API が断った理由を下に出す。詳細の読み直しで作り直さないよう、保存先ごとに `key` を付けて使う。
 */
function JobAudio({ id }: { id: number }) {
  const [reason, setReason] = useState<string | null>(null);
  return (
    <Stack gap={4}>
      <audio
        controls
        preload="none"
        src={jobAudioUrl(id)}
        style={{ width: "100%" }}
        data-testid="job-audio"
        onError={() => {
          void jobAudioError(id).then(setReason);
        }}
        onPlay={() => setReason(null)}
      />
      {reason && (
        <Text size="sm" c="red" role="alert" style={{ overflowWrap: "anywhere" }}>
          {reason}
        </Text>
      )}
    </Stack>
  );
}

interface Props {
  /** 開くジョブの ID。null なら閉じる。 */
  id: number | null;
  onClose: () => void;
  /** 再試行・録らない・録る・録り直す・チャプターを書き込み直す・保存先を移動をしたとき、一覧を読み直すために呼ぶ。 */
  onChanged: () => void;
  /** 局 ID ごとの局の名前（ジョブの画面が読んだ局の一覧）。放送回に出す。引けない局（一覧を読めない、一覧に無い）は局 ID を出す。 */
  stationNames?: Record<string, string>;
  /** 局の一覧。「番組表で開く」の URL に、自分のエリアの外の局のエリアを付けるのに使う。 */
  stations?: Station[];
  /** 「番組表で開く」で、画面を読み込み直さずに番組表へ移る。無ければ普通のリンクとして開く。 */
  onOpenGuide?: (href: string) => void;
}

export function JobDetailModal({ id, onClose, onChanged, stationNames = {}, stations, onOpenGuide }: Props) {
  const [job, setJob] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 「保存先を移動」の移動先に選べる番組の名前（今ある番組。保存先を移せるジョブを開いたときに 1 度だけ読む）と、選んだ番組。
  const [showNames, setShowNames] = useState<string[] | null>(null);
  const [moveTo, setMoveTo] = useState<string | null>(null);

  const load = useCallback(async (jobId: number) => {
    try {
      setJob(await getJob(jobId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ジョブを読み込めませんでした。しばらくしてから、もう一度開いてください。");
    }
  }, []);

  useEffect(() => {
    setJob(null);
    setError(null);
    setMoveTo(null);
    if (id !== null) void load(id);
  }, [id, load]);

  const movable = job?.movable ?? false;
  useEffect(() => {
    if (!movable || showNames !== null) return;
    // 読めなければ、移動先はジョブの今の番組だけにする。
    listShows()
      .then((shows) => setShowNames(shows.map((s) => s.name)))
      .catch(() => setShowNames([]));
  }, [movable, showNames]);

  // 開いている間は詳細も読み直す。操作の最中は読み直さず、読み直しの失敗は表示もエラーも変えない
  // （操作の失敗の Alert を上書きしないため）。
  const jobRef = useRef(job);
  jobRef.current = job;
  const currentId = useRef(id);
  currentId.current = id;
  useVisiblePolling(() => {
    if (id === null || busy) return;
    getJob(id)
      .then((j) => {
        if (currentId.current !== id) return;
        // 最初の読み込みが失敗して詳細が無いままのときだけ、読み直しの成功でそのエラーを消す
        // （操作の失敗の Alert は、詳細が出ているので残す）。
        if (!jobRef.current) setError(null);
        setJob(j);
      })
      .catch(() => {});
  }, id !== null);

  async function act(op: typeof retryJob, done: string) {
    if (id === null) return;
    setBusy(true);
    try {
      await op(id);
      notifySuccess(done);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作できませんでした。もう一度試してください。");
    } finally {
      setBusy(false);
    }
    // 失敗しても、状態が変わっているかもしれないので読み直す（エラーの表示は残す）
    try {
      setJob(await getJob(id));
    } catch {
      // 読み直せなくても、上のエラーか前の表示を残す
    }
  }

  // 録らない予定・録らなかったのジョブは「再試行」の代わりに「番組「…」として録る」を出す。
  const canRetry = job !== null && job.retryable && job.state !== "skipped";
  // 番組名の食い違いで止まったジョブを、ほかの番組として録るための、番組表で開くリンク（最初の放送回）。録れる間だけ出す。
  const guideHref =
    job && job.state === "skipped" && !job.byPerson && job.recordable && job.airings.length > 0
      ? airingGuideHref(job.day, job.airings[0], stations)
      : null;

  return (
    <Modal opened={id !== null} onClose={onClose} title={job ? `${job.showName} ${dayLabel(job.day)}` : "ジョブ"} size="lg">
      <Stack>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {!job && !error && <Loader size="sm" />}
        {job && (
          <>
            <Group justify="space-between">
              <StateBadge job={job} />
              <Text size="sm" c="dimmed">
                録音期限 {formatDateTime(job.deadline)}
              </Text>
            </Group>
            {job.state === "running" && job.progress && (
              <Stack gap={4} data-testid="job-progress">
                <Text size="sm">{progressText(job.progress)}</Text>
                {progressPercent(job.progress) !== null && (
                  <Progress value={progressPercent(job.progress) ?? 0} aria-label="入手の進捗" />
                )}
              </Stack>
            )}
            {job.live && (
              <Text size="sm">
                ライブ録音のジョブです。放送中に録るため、放送の時刻に rajikura が起動している必要があります。
              </Text>
            )}
            {job.state === "skipped" && <Text size="sm">{skipReason(job)}</Text>}
            {job.saveRetryUntil && (
              <Text size="sm">録れた分を保存できなかったため、{formatDateTime(job.saveRetryUntil)} まで自動で保存をやり直しています。</Text>
            )}
            {job.keepUntil && (
              <Text size="sm">
                録れた分を {formatDateTime(job.keepUntil)} まで残しています。保存先などの原因を直してから「再試行」を押すと、保存からやり直します。
              </Text>
            )}
            {job.recordedByShowName && <Text size="sm">この回は、番組「{job.recordedByShowName}」で録音しています。</Text>}
            {(canRetry || job.skippable || job.recordable || job.rerecordable || job.chaptersRedoable || job.movable) && (
              <Group>
                {canRetry && (
                  <Button disabled={busy} onClick={() => act(retryJob, "再試行を受け付けました。")}>
                    再試行
                  </Button>
                )}
                {job.recordable && (
                  <RecordAsButton
                    showName={job.showName}
                    disabled={busy}
                    onClick={() => act(recordJob, viewState(job) === "skip_planned" ? "録音予定に戻しました。" : "再試行を受け付けました。")}
                  />
                )}
                {job.skippable && (
                  <Button variant="default" disabled={busy} onClick={() => act(skipJob, "録らないようにしました。")}>
                    録らない
                  </Button>
                )}
                {job.rerecordable && (
                  <Button
                    variant="default"
                    disabled={busy}
                    onClick={() => {
                      // 前のファイルを上書きしうる操作なので、確かめてから呼ぶ（ADR 0036）。
                      if (!window.confirm(rerecordConfirm)) return;
                      void act(rerecordJob, "録り直しを受け付けました。");
                    }}
                  >
                    録り直す
                  </Button>
                )}
                {job.chaptersRedoable && (
                  <Button
                    variant="default"
                    disabled={busy}
                    onClick={() => act(redoJobChapters, "チャプターの書き込み直しを受け付けました。結果は「チャプターの履歴」に表示されます。")}
                  >
                    チャプターを書き込み直す
                  </Button>
                )}
                {job.movable && (
                  <Group align="flex-end" gap="xs">
                    <Select
                      label="移動先の番組"
                      size="sm"
                      data={[...new Set([job.showName, ...(showNames ?? [])])]}
                      value={moveTo ?? job.showName}
                      onChange={(v) => setMoveTo(v)}
                      allowDeselect={false}
                      searchable
                    />
                    <Button
                      variant="default"
                      disabled={busy}
                      onClick={() => {
                        // 今の番組なら番組を渡さない（ほかの番組なら、ジョブをその番組に付け替えてから移す。ADR 0039）。
                        const show = moveTo && moveTo !== job.showName ? moveTo : undefined;
                        void act((jobId) => moveJob(jobId, show), "保存先の移動を受け付けました。結果は「保存先の移動の履歴」に表示されます。");
                        setMoveTo(null);
                      }}
                    >
                      保存先を移動
                    </Button>
                  </Group>
                )}
              </Group>
            )}

            {guideHref && <Text size="sm">ほかの番組として録る場合は、番組表から予約してください。</Text>}
            {guideHref && (
              <Anchor
                href={guideHref}
                size="sm"
                style={{ alignSelf: "flex-start" }}
                onClick={(e: React.MouseEvent<HTMLAnchorElement>) => {
                  if (!onOpenGuide || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  onOpenGuide(guideHref);
                }}
              >
                番組表で開く
              </Anchor>
            )}

            <Divider label="結果" />
            <Text size="sm" style={{ overflowWrap: "anywhere" }}>
              保存先: {job.outputPath || "-"}
            </Text>
            {job.outputPath && <JobAudio key={`${job.id}:${job.outputPath}`} id={job.id} />}
            <Text size="sm">長さ: {job.durationSeconds > 0 ? formatDuration(job.durationSeconds) : "記録なし"}</Text>
            {job.chapters && <Text size="sm">チャプター: {chaptersLabels[job.chapters]}</Text>}
            {job.chaptersRedoRequested && <Text size="sm">チャプターの書き込み直しを待っています。</Text>}
            {job.moveRequested && <Text size="sm">保存先の移動を待っています。</Text>}

            <Divider label="放送回" />
            {job.airings.map((a) => (
              <Stack key={`${a.stationId}@${a.start}`} gap={0} data-testid="airing">
                <Text size="sm" fw={600} style={{ overflowWrap: "anywhere" }}>
                  {a.title}
                  {a.missing && "（欠落）"}
                </Text>
                <Text size="xs" c="dimmed">
                  {stationNames[a.stationId] ?? a.stationId} ・ {broadcastRange(a)}
                </Text>
              </Stack>
            ))}

            <Divider label="試した履歴" />
            {job.attemptLog.length === 0 && (
              <Text size="sm" c="dimmed">
                まだ試していません。
              </Text>
            )}
            {job.attemptLog.map((a) => (
              <Stack key={a.startedAt} gap={0} data-testid="attempt">
                <Text size="sm">
                  {formatDateTime(a.startedAt)} ・ {a.failedStage ? `失敗（${stageLabel(a.failedStage)}）` : "成功"}
                </Text>
                {a.error && (
                  <Text size="xs" c="red" style={{ overflowWrap: "anywhere" }}>
                    {a.error}
                  </Text>
                )}
              </Stack>
            ))}

            {(job.chapterWrites ?? []).length > 0 && (
              <>
                <Divider label="チャプターの履歴" />
                {(job.chapterWrites ?? []).map((w, i) => (
                  <Stack key={`${w.at}:${i}`} gap={0} data-testid="chapter-write">
                    <Text size="sm">
                      {formatDateTime(w.at)} ・ {chapterWriteByLabels[w.by] ?? w.by} ・ {chapterWriteResultText(w)}
                    </Text>
                    {w.error && (
                      <Text size="xs" c="red" style={{ overflowWrap: "anywhere" }}>
                        {w.error}
                      </Text>
                    )}
                  </Stack>
                ))}
              </>
            )}

            {(job.outputMoves ?? []).length > 0 && (
              <>
                <Divider label="保存先の移動の履歴" />
                {(job.outputMoves ?? []).map((m, i) => (
                  <Stack key={`${m.at}:${i}`} gap={0} data-testid="output-move">
                    <Text size="sm">
                      {formatDateTime(m.at)} ・ {outputMoveResultLabels[m.result] ?? m.result}
                    </Text>
                    <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                      {m.from}
                      {m.to && m.to !== m.from && ` → ${m.to}`}
                    </Text>
                    {m.error && (
                      <Text size="xs" c="red" style={{ overflowWrap: "anywhere" }}>
                        {m.error}
                      </Text>
                    )}
                  </Stack>
                ))}
              </>
            )}
          </>
        )}
      </Stack>
    </Modal>
  );
}
