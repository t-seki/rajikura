import { Alert, Button, Group, Loader, MultiSelect, ScrollArea, Stack, Switch, Text, TextInput } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { broadcastDayOf, broadcastRange, dayLabel } from "../guide/format";
import type { Station } from "../shows/api";
import {
  notAreaFreeMessage,
  outOfAreaLabels,
  previewKeyword,
  stationLabel,
  type Keyword,
  type KeywordInput,
  type KeywordPreview,
} from "./keywordsApi";

// 入力が止まってから当たる放送回を調べるまでの間。
const previewDelay = 400;

/** 対象になる放送回の件数つきの一覧。 */
function Preview({ preview, error, loading, empty }: { preview: KeywordPreview | null; error: string | null; loading: boolean; empty: boolean }) {
  if (empty) return <Text size="sm" c="dimmed">語句を入力すると、対象になる、まだ始まっていない放送回がここに出ます。</Text>;
  return (
    <Stack gap="xs" aria-label="対象になる放送回">
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {loading && <Loader size="xs" />}
      {preview && (
        <>
          <Text size="sm" fw={500}>
            対象になる、まだ始まっていない放送回: {preview.airings.length} 件
          </Text>
          {preview.truncated && (
            <Alert color="yellow" role="status">
              対象が 500 件を超えました。語句を絞ってください。
            </Alert>
          )}
          {preview.airings.length > 0 && (
            <ScrollArea.Autosize mah={240}>
              <Stack gap={4}>
                {preview.airings.map((a) => (
                  <Text key={`${a.stationId}${a.start}`} size="sm" data-testid="preview-airing">
                    {dayLabel(broadcastDayOf(a.start))} {broadcastRange(a)} {a.stationName}
                    {a.stationAreaName ? `（${a.stationAreaName}）` : ""} {a.title}
                  </Text>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          )}
        </>
      )}
    </Stack>
  );
}

/**
 * キーワードを作る・変えるフォーム。initial があれば変える。initialWords は作るときの語の初期値（番組表の検索から来たとき）。
 * areaFree は会員種別がエリアフリー・ダブルプランか（null なら分からない）。false のとき、選んだ局に自分のエリアの外の局があれば、
 * そこには当てない旨を出す。
 */
export function KeywordForm({
  initial,
  initialWords = "",
  stations,
  areaFree = null,
  onSubmit,
  onCancel,
}: {
  initial?: Keyword;
  initialWords?: string;
  stations: Station[] | null;
  areaFree?: boolean | null;
  onSubmit: (input: KeywordInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [words, setWords] = useState(initial?.words ?? initialWords);
  const [exclude, setExclude] = useState(initial?.exclude ?? "");
  const [picked, setPicked] = useState<string[]>(initial?.stations ?? []);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [preview, setPreview] = useState<KeywordPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const seq = useRef(0);

  const stationKey = picked.join(",");
  useEffect(() => {
    const my = ++seq.current;
    if (words.trim() === "") {
      setPreview(null);
      setPreviewError(null);
      setPreviewing(false);
      return;
    }
    setPreviewing(true);
    const id = setTimeout(() => {
      previewKeyword(words.trim(), exclude.trim(), picked).then(
        (p) => {
          if (my !== seq.current) return;
          setPreview(p);
          setPreviewError(null);
          setPreviewing(false);
        },
        (e) => {
          if (my !== seq.current) return;
          setPreview(null);
          setPreviewError(e instanceof Error ? e.message : "対象になる放送回を調べられませんでした。");
          setPreviewing(false);
        },
      );
    }, previewDelay);
    return () => clearTimeout(id);
    // picked は stationKey の変化で見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, exclude, stationKey]);

  const stationData = (stations ?? []).map((s) => ({ value: s.id, label: stationLabel(s) }));
  const outOfArea = areaFree === false ? outOfAreaLabels(picked, stations) : [];
  for (const id of picked) if (!stationData.some((d) => d.value === id)) stationData.push({ value: id, label: id });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ words: words.trim(), exclude: exclude.trim(), stations: picked, enabled });
    } catch (err) {
      setError(err instanceof Error ? err.message : "キーワードを保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <Stack>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <TextInput
          label="語句"
          description="空白で区切った語句がすべて、番組名・出演者・説明のどれかに含まれる放送回が対象になります。"
          value={words}
          onChange={(e) => setWords(e.currentTarget.value)}
          required
        />
        <TextInput
          label="除外する語句"
          description="空白で区切った語句のどれか 1 つでも含まれる放送回は、対象から外します。"
          value={exclude}
          onChange={(e) => setExclude(e.currentTarget.value)}
        />
        <MultiSelect
          label="局"
          description="選ばない場合は、自分のエリアの全局が対象です。"
          data={stationData}
          value={picked}
          onChange={setPicked}
          searchable
          clearable
        />
        {outOfArea.length > 0 && (
          <Alert color="yellow" role="status" data-testid="not-area-free">
            {notAreaFreeMessage(outOfArea)}
          </Alert>
        )}
        <Switch label="有効" checked={enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} />
        <Preview preview={preview} error={previewError} loading={previewing} empty={words.trim() === ""} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            キャンセル
          </Button>
          <Button type="submit" loading={busy} disabled={words.trim() === ""}>
            {initial ? "保存" : "作成"}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
