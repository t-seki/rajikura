import { Alert, Badge, Button, Card, Group, Loader, Modal, Stack, Switch, Text, Title } from "@mantine/core";
import { useCallback, useEffect, useState } from "react";
import { getGuideAreas } from "../guide/api";
import { broadcastDayOf, broadcastRange, dayLabel } from "../guide/format";
import { listStations, type Station } from "../shows/api";
import { joinName } from "../ui/text";
import { notifySuccess } from "../ui/toast";
import { KeywordForm } from "./KeywordForm";
import {
  createKeyword,
  deleteKeyword,
  listKeywordAirings,
  listKeywords,
  notAreaFreeMessage,
  outOfAreaLabels,
  stateColors,
  stationLabel,
  stateLabels,
  updateKeyword,
  type Keyword,
  type KeywordAiring,
  type KeywordInput,
} from "./keywordsApi";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** キーワードが追加した放送回（新しい順）。押すと番組を開く。 */
function AddedAirings({ keyword, onOpenShow }: { keyword: Keyword; onOpenShow: (name: string) => void }) {
  const [items, setItems] = useState<KeywordAiring[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listKeywordAirings(keyword.id).then(
      (a) => live && setItems(a),
      (e) => live && setError(message(e, "追加した放送回を読み込めませんでした。")),
    );
    return () => {
      live = false;
    };
  }, [keyword.id]);

  return (
    <Stack gap={4} aria-label="追加した放送回">
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {items === null ? (
        !error && <Loader size="sm" />
      ) : items.length === 0 ? (
        <Text size="sm" c="dimmed">
          追加した放送回はありません。
        </Text>
      ) : (
        items.map((a) => (
          <Group key={`${a.stationId}${a.start}`} gap="xs" data-testid="added-airing">
            <Text size="sm">
              {a.title}（{dayLabel(broadcastDayOf(a.start))} {broadcastRange(a)} {a.stationName}）
            </Text>
            <Button size="compact-xs" variant="subtle" onClick={() => onOpenShow(a.showName)} aria-label={`番組「${a.showName}」を開く`}>
              {a.showName}
            </Button>
            <Badge color={stateColors[a.state]}>{stateLabels[a.state] ?? a.state}</Badge>
          </Group>
        ))
      )}
    </Stack>
  );
}

/**
 * キーワードの画面。一覧・作成・編集・削除・有効／無効、追加した放送回。
 * draftWords があれば、一覧を読んだ後にその語を入れた作るダイアログを開き、onDraftHandled を呼ぶ（番組表の検索の「このキーワードで録音」から来たとき）。
 */
export function KeywordsPage({
  draftWords,
  onDraftHandled,
  onOpenShow = () => {},
}: {
  draftWords?: string | null;
  onDraftHandled?: () => void;
  onOpenShow?: (name: string) => void;
} = {}) {
  const [keywords, setKeywords] = useState<Keyword[] | null>(null);
  const [stations, setStations] = useState<Station[] | null>(null);
  // 会員種別がエリアフリー・ダブルプランか（番組表のエリアの一覧の switchable。読めなければ null で、当てない旨を出さない）。
  const [areaFree, setAreaFree] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  // editing は、変える途中のキーワード（undefined なら作る、null ならダイアログを閉じている）。
  const [editing, setEditing] = useState<Keyword | undefined | null>(null);
  // 作るダイアログの語の初期値
  const [initialWords, setInitialWords] = useState("");
  const [deleting, setDeleting] = useState<Keyword | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<number | null>(null);

  const reload = useCallback(async () => {
    try {
      setKeywords(await listKeywords());
    } catch (e) {
      setError(message(e, "キーワードの一覧を読み込めませんでした。"));
    }
  }, []);

  useEffect(() => {
    void reload();
    listStations().then(setStations, () => setStations([]));
    getGuideAreas().then(
      (a) => setAreaFree(a.switchable),
      () => setAreaFree(null),
    );
  }, [reload]);

  useEffect(() => {
    if (draftWords === undefined || draftWords === null) return;
    setInitialWords(draftWords);
    setEditing(undefined);
    onDraftHandled?.();
  }, [draftWords, onDraftHandled]);

  const stationName = (id: string) => {
    const s = stations?.find((x) => x.id === id);
    return s ? stationLabel(s) : id;
  };

  async function save(input: KeywordInput) {
    const creating = editing === undefined;
    if (creating) await createKeyword(input);
    else if (editing) await updateKeyword(editing.id, input);
    notifySuccess(creating ? `キーワード「${input.words}」を作成しました` : `キーワード「${input.words}」を保存しました`);
    setEditing(null);
    setError(null);
    await reload();
  }

  async function toggle(k: Keyword, enabled: boolean) {
    setError(null);
    try {
      await updateKeyword(k.id, { words: k.words, exclude: k.exclude, stations: k.stations, enabled });
      notifySuccess(enabled ? `キーワード「${k.words}」を有効にしました` : `キーワード「${k.words}」を無効にしました`);
      await reload();
    } catch (e) {
      setError(message(e, "有効／無効を切り替えられませんでした。"));
    }
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    setError(null);
    try {
      await deleteKeyword(deleting.id);
      setDeleting(null);
      if (shown === deleting.id) setShown(null);
      notifySuccess(`キーワード「${deleting.words}」を削除しました`);
      await reload();
    } catch (e) {
      setDeleting(null);
      setError(message(e, "キーワードを削除できませんでした。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>キーワード</Title>
        <Button
          onClick={() => {
            setInitialWords("");
            setEditing(undefined);
          }}
        >
          キーワードを作成
        </Button>
      </Group>
      <Text size="sm" c="dimmed">
        キーワードで録音は、番組表から対象になる放送回を探し、1 回の予約として自動で追加します。追加先は、放送回の番組名から決まる番組です。
      </Text>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {keywords === null ? (
        !error && <Loader />
      ) : keywords.length === 0 ? (
        <Text c="dimmed">キーワードはありません。</Text>
      ) : (
        keywords.map((k) => (
          <Card key={k.id} withBorder padding="sm" data-testid="keyword">
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Group gap="xs">
                    <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                      {k.words}
                    </Text>
                    {!k.enabled && <Badge color="gray">無効</Badge>}
                  </Group>
                  {k.exclude && (
                    <Text size="sm" c="dimmed">
                      除外: {k.exclude}
                    </Text>
                  )}
                  <Text size="sm" c="dimmed">
                    局: {k.stations.length === 0 ? "自分のエリアの全局" : k.stations.map(stationName).join("・")}
                  </Text>
                  {areaFree === false && outOfAreaLabels(k.stations, stations).length > 0 && (
                    <Text size="sm" c="yellow.8" data-testid="not-area-free">
                      {notAreaFreeMessage(outOfAreaLabels(k.stations, stations))}
                    </Text>
                  )}
                  <Text size="sm" c="dimmed">
                    録音が終わっていない追加した放送回: {k.pending} 件
                  </Text>
                </Stack>
                <Group gap="xs" wrap="nowrap">
                  <Switch aria-label={joinName(k.words, "を有効にする")} checked={k.enabled} onChange={(e) => toggle(k, e.currentTarget.checked)} />
                  <Button size="xs" variant="default" onClick={() => setShown(shown === k.id ? null : k.id)} aria-label={joinName(k.words, "が追加した放送回")}>
                    追加した放送回
                  </Button>
                  <Group gap="xl" wrap="nowrap">
                    <Button size="xs" variant="default" onClick={() => setEditing(k)} aria-label={joinName(k.words, "を編集")}>
                      編集
                    </Button>
                    <Button size="xs" variant="outline" color="red" onClick={() => setDeleting(k)} aria-label={joinName(k.words, "を削除")}>
                      削除
                    </Button>
                  </Group>
                </Group>
              </Group>
              {shown === k.id && <AddedAirings keyword={k} onOpenShow={onOpenShow} />}
            </Stack>
          </Card>
        ))
      )}

      <Modal opened={editing !== null} onClose={() => setEditing(null)} title={editing === undefined ? "キーワードを作成" : "キーワードを編集"} size="lg">
        {editing !== null && (
          <KeywordForm
            key={editing?.id ?? "new"}
            initial={editing}
            initialWords={initialWords}
            stations={stations}
            areaFree={areaFree}
            onSubmit={save}
            onCancel={() => setEditing(null)}
          />
        )}
      </Modal>

      <Modal opened={deleting !== null} onClose={() => setDeleting(null)} title="キーワードを削除">
        <Stack>
          <Text>キーワード「{deleting?.words}」を削除しますか？ 追加済みの 1 回の予約と、作成された番組は残ります。</Text>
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
