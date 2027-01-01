import { Alert, Button, Card, Group, Loader, MultiSelect, Stack, Table, Text, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listStations, type Station } from "../shows/api";
import { SortableTh } from "../ui/SortableTh";
import { joinName } from "../ui/text";
import type { SortState } from "../ui/sort";
import { dayLabel } from "../guide/format";
import { formatDateTime, formatTime, progressText, stageLabel, truncate } from "./format";
import { JobDetailModal, useVisiblePolling } from "./JobDetailModal";
import { getJob, jobStates, JobsApiError, listJobs, type JobState, type JobSummary } from "./jobsApi";
import { nextOrDeadline, sortJobs, type JobSortKey } from "./jobsSort";
import { ChaptersBadge } from "./ChaptersBadge";
import { LiveBadge } from "./LiveBadge";
import { StateBadge } from "./StateBadge";

const jobTitle = (j: JobSummary) => `${j.showName}${j.part > 0 ? `（パート ${j.part}）` : ""}`;

/** 最後の失敗の本文（段階だけ。エラー文は内部情報なので failureDetail で小さく添える）。 */
const failureReason = (j: JobSummary) =>
  j.lastFailedStage || j.lastError ? (j.lastFailedStage ? `${stageLabel(j.lastFailedStage)}に失敗しました。` : "失敗しました。") : "";

/** 最後の失敗の詳細（radiko などが返したエラー文。長いときは切る）。 */
const failureDetail = (j: JobSummary) => (j.lastError ? truncate(j.lastError) : "");

/** 一覧の最後の失敗。本文は段階だけにして、エラー文は下に小さく薄い赤で添える。失敗が無ければ何も出さない。 */
function FailureText({ job }: { job: JobSummary }) {
  const reason = failureReason(job);
  if (!reason) return null;
  const detail = failureDetail(job);
  return (
    <Stack gap={0}>
      <Text size="sm" c="red" style={{ overflowWrap: "anywhere" }}>
        {reason}
      </Text>
      {detail && (
        <Text size="xs" c="red.4" style={{ overflowWrap: "anywhere" }} data-testid="job-failure-detail">
          {detail}
        </Text>
      )}
    </Stack>
  );
}

/** 録音中のジョブの進捗を、状態の横に文字だけで出す（一覧にはプログレスバーを置かない）。進捗が無ければ何も出さない。 */
function ProgressText({ job }: { job: JobSummary }) {
  if (job.state !== "running" || !job.progress) return null;
  return (
    <Text size="sm" data-testid="job-progress">
      {progressText(job.progress)}
    </Text>
  );
}

/** 局と時刻の組を縦に並べる。時刻はジョブの放送日を基準にした放送日の時刻。局名が引けなければ局 ID を出す。 */
function StationTimes({ job, names }: { job: JobSummary; names: Record<string, string> }) {
  return (
    <Stack gap={0}>
      {job.stations.map((s) => (
        <Text key={s.stationId} size="sm">
          {names[s.stationId] ?? s.stationId} {formatTime(s.start, job.day)}〜{formatTime(s.end, job.day)}
        </Text>
      ))}
    </Stack>
  );
}

/**
 * ジョブの画面。
 * onOpenJob があれば、詳細を開くジョブは URL（`/jobs/{id}`）で決まる: openId のジョブの詳細を開き、詳細を開く・閉じる操作は
 * onOpenJob・onCloseJob に頼む（ADR 0024）。openId が数でなければ、詳細を開かずに onMissingJob を呼ぶ。数なら詳細を開いて読み、
 * ジョブが無い（404）と分かったら onMissingJob を呼ぶ（詳細は一度開いてから閉じる）。404 でなく読めないだけのときは、詳細に
 * エラーを出したままにする。onMissingJob は一覧の URL に置き換える（閉じるボタンの onCloseJob と違い、戻らない）。
 * onOpenJob が無ければ、詳細はこの画面の中だけで開く。
 */
export function JobsPage({
  openId = null,
  onOpenJob,
  onCloseJob,
  onMissingJob,
  onOpenGuide,
}: { openId?: string | null; onOpenJob?: (id: number) => void; onCloseJob?: () => void; onMissingJob?: () => void; onOpenGuide?: (href: string) => void } = {}) {
  const [filter, setFilter] = useState<JobState[]>([]);
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ownSelected, setOwnSelected] = useState<number | null>(null);
  const routed = onOpenJob !== undefined;
  const routedId = openId !== null && /^[1-9][0-9]*$/.test(openId) ? Number(openId) : null;
  const selected = routed ? routedId : ownSelected;
  const setSelected = (id: number | null) => {
    if (!routed) setOwnSelected(id);
    else if (id === null) onCloseJob?.();
    else onOpenJob(id);
  };
  const [sort, setSort] = useState<SortState<JobSortKey>>(null);
  const [stations, setStations] = useState<Station[]>([]);
  const stationNames = useMemo(() => Object.fromEntries(stations.map((s) => [s.id, s.name])), [stations]);
  const wide = useMediaQuery("(min-width: 48em)", false, { getInitialValueInEffect: false });

  // 読み直しが飛んでいる間に絞り込みを変えても、古い要求の応答で新しい一覧を上書きしないよう、最新の要求の応答だけを使う。
  const requestSeq = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      const list = await listJobs(filter);
      if (seq !== requestSeq.current) return;
      setJobs(list);
      setError(null);
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof Error ? e.message : "ジョブを読み込めませんでした。しばらくしてから、もう一度開いてください。");
    }
  }, [filter]);

  useEffect(() => {
    setJobs(null);
    void reload();
  }, [reload]);

  // URL の id が数でなければ、詳細を開かずに一覧の URL に置き換える。数なら（詳細を開いたまま）読み、404 なら一覧の URL に置き換える
  // （詳細は閉じる）。404 でなく読めないだけのときは、詳細にエラーを出したままにする。
  const missingRef = useRef(onMissingJob);
  missingRef.current = onMissingJob;
  useEffect(() => {
    if (!routed || openId === null) return;
    if (routedId === null) {
      missingRef.current?.();
      return;
    }
    let live = true;
    getJob(routedId).catch((e) => {
      if (live && e instanceof JobsApiError && e.status === 404) missingRef.current?.();
    });
    return () => {
      live = false;
    };
  }, [routed, openId, routedId]);

  // 一覧は見えている間だけ読み直す。ローディングは出さず、失敗は reload と同じく Alert を出して前の行を残す。
  useVisiblePolling(() => void reload());

  // 局名は引けなくても（番組表の取得元が無い、失敗した）局 ID を出せばよいので、失敗は黙って捨てる。
  useEffect(() => {
    let live = true;
    listStations()
      .then((list) => live && Array.isArray(list) && setStations(list))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // 表は見出しで選んだ列、カードは既定の並び（見出しが無いので並べ替えは無い）。
  const rows = useMemo(() => (jobs ? sortJobs(jobs, wide ? sort : null) : null), [jobs, sort, wide]);

  return (
    <Stack>
      <Title order={2}>ジョブ</Title>
      <MultiSelect
        label="状態で絞り込み"
        placeholder={filter.length === 0 ? "すべて" : undefined}
        data={jobStates}
        value={filter}
        onChange={(v) => setFilter(v as JobState[])}
        clearable
      />
      <Text size="sm" c="dimmed">
        放送日が 120 日前以降のジョブだけを表示しています。
      </Text>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {jobs === null && !error && <Loader size="sm" />}
      {jobs?.length === 0 && <Text c="dimmed">該当するジョブはありません。</Text>}
      {rows && rows.length > 0 && wide && (
        <Table.ScrollContainer minWidth={860}>
          <Table highlightOnHover verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <SortableTh label="状態" sortKey="state" sort={sort} onSort={setSort} />
                <SortableTh label="放送日" sortKey="day" sort={sort} onSort={setSort} />
                <SortableTh label="番組の名前" sortKey="name" sort={sort} onSort={setSort} />
                <Table.Th>局と時刻</Table.Th>
                <SortableTh label="試した回数" sortKey="attempts" sort={sort} onSort={setSort} />
                <SortableTh label="次に試す時刻・録音期限" sortKey="next" sort={sort} onSort={setSort} />
                <Table.Th>最後の失敗</Table.Th>
                <Table.Th w={32} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((j) => (
                <Table.Tr key={j.id} data-testid="job" style={{ cursor: "pointer" }} onClick={() => setSelected(j.id)}>
                  <Table.Td>
                    <Group gap={4}>
                      <StateBadge job={j} />
                      {j.live && <LiveBadge />}
                      <ChaptersBadge chapters={j.chapters} />
                      <ProgressText job={j} />
                    </Group>
                  </Table.Td>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>{dayLabel(j.day)}</Table.Td>
                  <Table.Td style={{ overflowWrap: "anywhere" }}>{jobTitle(j)}</Table.Td>
                  <Table.Td>
                    <StationTimes job={j} names={stationNames} />
                  </Table.Td>
                  <Table.Td style={{ whiteSpace: "nowrap" }}>{j.attempts} 回</Table.Td>
                  <Table.Td>{formatDateTime(nextOrDeadline(j))}</Table.Td>
                  <Table.Td>
                    <FailureText job={j} />
                  </Table.Td>
                  <Table.Td w={32} p={0}>
                    <Button
                      size="compact-sm"
                      variant="subtle"
                      px={0}
                      w={32}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelected(j.id);
                      }}
                      aria-label={joinName(j.showName, "の詳細")}
                    >
                      ›
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {!wide &&
        rows?.map((j) => (
          <Card key={j.id} withBorder padding="sm" data-testid="job">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={2} style={{ minWidth: 0 }}>
                <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                  {jobTitle(j)}
                </Text>
                <Text size="sm">放送日 {dayLabel(j.day)}</Text>
                <StationTimes job={j} names={stationNames} />
                <Text size="sm" c="dimmed">
                  試した回数 {j.attempts} 回
                  {(j.state === "waiting" || j.state === "retrying") && ` ・ 次に試す時刻 ${formatDateTime(j.nextAttemptAt)}`}
                </Text>
                <Text size="sm" c="dimmed">
                  録音期限 {formatDateTime(j.deadline)}
                </Text>
                <FailureText job={j} />
              </Stack>
              <Stack gap="xs" align="flex-end" data-testid="job-side" style={{ minWidth: 108 }}>
                <StateBadge job={j} />
                {j.live && <LiveBadge />}
                <ChaptersBadge chapters={j.chapters} />
                <ProgressText job={j} />
                <Button size="compact-sm" variant="default" onClick={() => setSelected(j.id)} aria-label={joinName(j.showName, "の詳細")}>
                  詳細
                </Button>
              </Stack>
            </Group>
          </Card>
        ))}
      <JobDetailModal
        id={selected}
        onClose={() => setSelected(null)}
        onChanged={reload}
        stationNames={stationNames}
        stations={stations}
        onOpenGuide={onOpenGuide}
      />
    </Stack>
  );
}
