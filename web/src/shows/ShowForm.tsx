import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { dayLabel } from "../guide/format";
import { stationLabel } from "../keywords/keywordsApi";
import { joinName } from "../ui/text";
import { deleteOnce, getShow, suggestShowName, type Once, type Show, type Station } from "./api";
import {
  airingStartLabel,
  broadcastClockErrors,
  fromBroadcastClock,
  groupWeekly,
  notAreaFreeShowMessage,
  outOfAreaStations,
  toBroadcastClock,
  ungroupWeekly,
  weekdayNames,
  type WeeklyGroup,
} from "./format";

/** フォームに並べる曜日のボタン（月曜始まり）。 */
const weekdayButtons = [1, 2, 3, 4, 5, 6, 0].map((i) => ({ value: i, label: weekdayNames[i] }));

export const emptyShow = (): Show => ({
  name: "",
  enabled: true,
  split: "none",
  check_title: true,
  weekly: [],
});

function newCard(station: string): WeeklyGroup {
  return { station, weekdays: [], start: "" };
}

function StationInput({
  value,
  onChange,
  stations,
}: {
  value: string;
  onChange: (v: string) => void;
  stations: Station[] | null;
}) {
  // 局の一覧を取れなければ、局 ID を手で打つ。
  if (!stations || stations.length === 0) {
    return (
      <TextInput
        label="局 ID"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder="TBS"
        required
      />
    );
  }
  // 自分のエリアの外の局には局のエリアの名前を添える（stationLabel。例: 「MBSラジオ（大阪府）（MBS）」）。
  const data = stations.map((s) => ({ value: s.id, label: `${stationLabel(s)}（${s.id}）` }));
  if (value && !stations.some((s) => s.id === value)) data.push({ value, label: value });
  return (
    <Select
      label="局"
      data={data}
      value={value || null}
      onChange={(v) => onChange(v ?? "")}
      searchable
      required
    />
  );
}

/**
 * 番組の 1 回の予約の一覧と、消すボタン。無効なら、当たらないことを知らせる。onItems があれば、読んだ・消した後の
 * 1 回の予約を渡す（フォームが、自分のエリアの外の局の予約を持つかを決める）。
 */
function OnceList({
  showName,
  enabled,
  stations,
  onItems,
}: {
  showName: string;
  enabled: boolean;
  stations: Station[] | null;
  onItems?: (items: Once[]) => void;
}) {
  const [items, setItems] = useState<Once[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 親が毎回作り直す関数でも、読んだ・消したときだけ渡す。
  const onItemsRef = useRef(onItems);
  onItemsRef.current = onItems;
  useEffect(() => {
    if (items) onItemsRef.current?.(items);
  }, [items]);

  useEffect(() => {
    let live = true;
    getShow(showName).then(
      (s) => {
        if (live) setItems(s.onces ?? []);
      },
      (e) => {
        if (live) setError(e instanceof Error ? e.message : "1 回の予約を読み込めませんでした。");
      },
    );
    return () => {
      live = false;
    };
  }, [showName]);

  async function remove(o: Once) {
    setError(null);
    try {
      await deleteOnce(showName, o.id);
      setItems((xs) => (xs ?? []).filter((x) => x.id !== o.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "1 回の予約を削除できませんでした。");
    }
  }

  const label = (o: Once) =>
    `${airingStartLabel(o.start)} ${o.stationName ?? stations?.find((s) => s.id === o.stationId)?.name ?? o.stationId}`;

  return (
    <Stack gap="xs" aria-label="1 回の予約">
      <Text fw={500}>1 回の予約</Text>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {!enabled && items && items.length > 0 && (
        <Alert color="yellow" role="status">
          この番組は無効です。1 回の予約も、有効にするまで放送回の対象になりません。
        </Alert>
      )}
      {items === null ? (
        !error && <Loader size="sm" />
      ) : items.length === 0 ? (
        <Text size="sm" c="dimmed">
          1 回の予約はありません。
        </Text>
      ) : (
        items.map((o) => (
          <Group key={o.id} justify="space-between" wrap="nowrap">
            {/* 印の Badge は <div> なので、<p> ではなく <div> で出す */}
            <Text size="sm" component="div">
              {label(o)} {o.title} {o.missing && <Badge color="yellow">番組表になし</Badge>}{" "}
              {o.keywordId !== undefined && (
                <Badge color="indigo" variant="light">
                  キーワード『{o.keywordWords}』で追加
                </Badge>
              )}
            </Text>
            {/* 番組名が長く折り返しても、ボタンは縮めない（縮むと「削除」の文字が切れる） */}
            <Button
              size="xs"
              variant="outline"
              color="red"
              style={{ flexShrink: 0 }}
              onClick={() => remove(o)}
              aria-label={`1 回の予約 ${joinName(label(o), "を削除")}`}
            >
              削除
            </Button>
          </Group>
        ))
      )}
      <Text size="xs" c="dimmed">
        番組表の「この回を録音」で追加します。録音が済むと自動で削除されます。
      </Text>
    </Stack>
  );
}

/**
 * 番組を作る・編集するフォーム。initial があれば編集（名前の変更を知らせる）、無ければ作成（番組表から名前を探せる）。
 * areaFree は会員種別がエリアフリー・ダブルプランか（null なら分からない）。false のとき、毎週と 1 回の予約に自分のエリアの外の局が
 * あれば、その局の放送回には当てない旨を出す（予約は断らない。キーワードのフォームと同じ）。
 */
export function ShowForm({
  initial,
  stations,
  areaFree = null,
  onSubmit,
  onCancel,
}: {
  initial?: Show;
  stations: Station[] | null;
  areaFree?: boolean | null;
  onSubmit: (show: Show) => Promise<void>;
  onCancel: () => void;
}) {
  const creating = initial === undefined;
  const [show, setShow] = useState<Show>(() => {
    const s = initial ?? emptyShow();
    // 毎週の予約は下の cards が持つ。保存のときに ungroupWeekly(cards) で weekly に入れる。
    return { ...s, weekly: [], next_airing: undefined, unmatched_days: undefined };
  });
  // 毎週の予約は、局・開始時刻・開始日・終了日が同じものを 1 枚のカードにまとめて持つ。並べるのは開いたときの 1 回だけ。
  // カードの開始時刻は放送日の時刻（05:00〜28:59）で持ち、保存のときに API の値（00:00〜23:59）に戻す。
  const [cards, setCards] = useState<WeeklyGroup[]>(() =>
    groupWeekly(initial?.weekly ?? []).map((g) => ({ ...g, start: toBroadcastClock(g.start) })),
  );
  const [cardErrors, setCardErrors] = useState<Record<number, string>>({});
  const [startErrors, setStartErrors] = useState<Record<number, string>>({});
  const [untilErrors, setUntilErrors] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggest, setSuggest] = useState<{ index: number; text: string; color: string } | null>(null);
  // 1 回の予約の局（OnceList が読んだもの）。作るときは無い。
  const [onceStations, setOnceStations] = useState<string[]>([]);
  const outOfArea =
    areaFree === false ? outOfAreaStations([...cards.map((c) => c.station), ...onceStations], stations) : [];

  const renamed = !creating && show.name.trim() !== initial.name;

  function setCard(i: number, r: WeeklyGroup) {
    setCards((cs) => cs.map((x, k) => (k === i ? r : x)));
    setCardErrors((es) => {
      const { [i]: _, ...rest } = es;
      return rest;
    });
    setStartErrors((es) => {
      const { [i]: _, ...rest } = es;
      return rest;
    });
    setUntilErrors((es) => {
      const { [i]: _, ...rest } = es;
      return rest;
    });
  }

  function toggleWeekday(i: number, r: WeeklyGroup, weekday: number) {
    const on = r.weekdays.includes(weekday);
    const picked = on ? r.weekdays.filter((w) => w !== weekday) : [...r.weekdays, weekday];
    setCard(i, { ...r, weekdays: weekdayButtons.map((b) => b.value).filter((w) => picked.includes(w)) });
  }

  /**
   * 保存してよいか。開始が放送日の時刻（05:00〜28:59）でない欄、終了日が開始日より前の欄、曜日が無いカード、
   * 同じ局・開始時刻・開始日・終了日で曜日が重なるカードにエラーを付ける。
   */
  function validateCards(): boolean {
    const errors: Record<number, string> = {};
    const starts: Record<number, string> = {};
    const untils: Record<number, string> = {};
    cards.forEach((c, i) => {
      const got = fromBroadcastClock(c.start);
      if (!got.ok) starts[i] = broadcastClockErrors[got.reason];
      if (c.from && c.until && c.until < c.from) untils[i] = "終了日は、開始日と同じ日かそれより後の日にしてください。";
    });
    cards.forEach((c, i) => {
      if (c.weekdays.length === 0) {
        errors[i] = "曜日を 1 つ以上選んでください。";
        return;
      }
      const clash = cards.slice(0, i).some(
        (o) =>
          o.station === c.station &&
          o.start === c.start &&
          (o.from || "") === (c.from || "") &&
          (o.until || "") === (c.until || "") &&
          o.weekdays.some((w) => c.weekdays.includes(w)),
      );
      if (clash) errors[i] = "同じ局・曜日・開始時刻の予約が重なっています。";
    });
    setCardErrors(errors);
    setStartErrors(starts);
    setUntilErrors(untils);
    return Object.keys(errors).length === 0 && Object.keys(starts).length === 0 && Object.keys(untils).length === 0;
  }

  async function findName(i: number, r: WeeklyGroup) {
    setSuggest(null);
    if (r.weekdays.length === 0) {
      setSuggest({ index: i, text: "曜日を選んでください。", color: "yellow" });
      return;
    }
    if (!r.station || !/^\d\d:\d\d$/.test(r.start)) {
      setSuggest({ index: i, text: "局と開始時刻（HH:MM）を入力してください。", color: "yellow" });
      return;
    }
    const start = fromBroadcastClock(r.start);
    if (!start.ok) {
      setSuggest({ index: i, text: broadcastClockErrors[start.reason], color: "yellow" });
      return;
    }
    try {
      const got = await suggestShowName(r.station, r.weekdays[0], start.start);
      if (got.found && got.name) {
        setShow((s) => ({ ...s, name: got.name! }));
        setSuggest({ index: i, text: `${dayLabel(got.day)} の番組表の「${got.title}」から名前を入れました。必要なら直してください。`, color: "blue" });
      } else {
        setSuggest({
          index: i,
          text: `${dayLabel(got.day)} の番組表に、開始時刻が ${r.start} の放送回はありません。名前は手で入力してください。`,
          color: "yellow",
        });
      }
    } catch (e) {
      setSuggest({ index: i, text: e instanceof Error ? e.message : "番組表を検索できませんでした。", color: "red" });
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!validateCards()) return;
    setBusy(true);
    setError(null);
    try {
      // validateCards で確かめたので、開始時刻はどれも戻せる
      const toApi = cards.map((c) => {
        const got = fromBroadcastClock(c.start);
        return got.ok ? { ...c, start: got.start } : c;
      });
      await onSubmit({ ...show, name: show.name.trim(), weekly: ungroupWeekly(toApi) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  const firstStation = cards[0]?.station ?? "";

  return (
    <form onSubmit={submit}>
      <Stack>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <TextInput
          label="番組の名前"
          description="保存先のフォルダ名になります。radiko の番組表の番組名から、末尾の記号と放送回ごとの副題を除いた名前にします。"
          value={show.name}
          onChange={(e) => {
            const name = e.currentTarget.value;
            setShow((s) => ({ ...s, name }));
          }}
          required
        />
        {renamed && (
          <Alert color="yellow" title="名前の変更">
            録音済みを含む全部のジョブが、新しい名前に付け替わります。保存済みのファイルも新しい名前のフォルダへ移りますが、移せなかったときは、ジョブの詳細の「保存先の移動の履歴」に理由が出ます。
          </Alert>
        )}
        <Switch
          label="有効"
          description="無効の間は、どの予約も放送回の対象になりません。"
          checked={show.enabled}
          onChange={(e) => {
            const enabled = e.currentTarget.checked;
            setShow((s) => ({ ...s, enabled }));
          }}
        />
        <Group>
          <Stack gap={4}>
            <Checkbox
              label="分割番組"
              description="1 回の放送が、番組表で複数のパートに分かれて載る番組です。オンなら、同じ日のパートを 1 回の放送として扱います。"
              checked={show.split !== "none"}
              onChange={(e) => {
                const split = e.currentTarget.checked ? "join" : "none";
                setShow((s) => ({ ...s, split }));
              }}
            />
            {show.split !== "none" && (
              <Checkbox
                ml="xl"
                label="パートを 1 つのファイルにつなぐ"
                description="オフなら、パートごとに別のファイルにします。"
                checked={show.split === "join"}
                onChange={(e) => {
                  const split = e.currentTarget.checked ? "join" : "separate";
                  setShow((s) => ({ ...s, split }));
                }}
              />
            )}
          </Stack>
          <Checkbox
            label="番組名が変わった回は録らない"
            description="番組名が食い違う放送回は録音せず、通知で知らせます。対象は、毎週の予約だけで対象になった放送回です（1 回の予約の放送回は確かめません）。"
            checked={show.check_title}
            onChange={(e) => {
              const check_title = e.currentTarget.checked;
              setShow((s) => ({ ...s, check_title }));
            }}
          />
        </Group>

        <Text fw={500}>毎週の予約</Text>
        <Text size="sm" c="dimmed">
          曜日は放送日の曜日です。開始時刻は 05:00〜28:59 で、深夜 1 時の放送は前の曜日の 25:00 です。
        </Text>
        {cards.map((r, i) => (
          <Card key={i} withBorder padding="sm" aria-label={`予約 ${i + 1}`}>
            <Stack gap="xs">
              <StationInput value={r.station} onChange={(station) => setCard(i, { ...r, station })} stations={stations} />
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  曜日（放送日）
                </Text>
                <Group gap="xs">
                  {weekdayButtons.map((b) => (
                    <Button
                      key={b.value}
                      size="xs"
                      variant={r.weekdays.includes(b.value) ? "filled" : "default"}
                      aria-pressed={r.weekdays.includes(b.value)}
                      onClick={() => toggleWeekday(i, r, b.value)}
                    >
                      {b.label}
                    </Button>
                  ))}
                </Group>
              </Stack>
              <Group grow align="flex-end">
                <TextInput
                  label="開始時刻（HH:MM）"
                  value={r.start}
                  placeholder="08:30"
                  onChange={(e) => setCard(i, { ...r, start: e.currentTarget.value })}
                  error={startErrors[i]}
                  required
                />
                <TextInput
                  label="開始日（放送日）"
                  description="空欄なら制限しません。入力すると、この日より前の放送日の放送回は対象になりません。"
                  type="date"
                  value={r.from ?? ""}
                  onChange={(e) => setCard(i, { ...r, from: e.currentTarget.value })}
                />
                <TextInput
                  label="終了日（放送日）"
                  description="空欄なら制限しません。入力すると、この日より後の放送日の放送回は対象になりません（この日の放送回は対象です）。"
                  type="date"
                  value={r.until ?? ""}
                  onChange={(e) => setCard(i, { ...r, until: e.currentTarget.value })}
                  error={untilErrors[i]}
                />
              </Group>
              {cardErrors[i] && (
                <Alert color="red" role="alert">
                  {cardErrors[i]}
                </Alert>
              )}
              {suggest?.index === i && (
                <Alert color={suggest.color} role="status">
                  {suggest.text}
                </Alert>
              )}
              <Group justify="flex-end">
                {creating && (
                  <Button variant="light" size="xs" onClick={() => findName(i, r)}>
                    番組表から名前を入れる
                  </Button>
                )}
                <Button
                  variant="outline"
                  color="red"
                  size="xs"
                  onClick={() => {
                    setSuggest(null);
                    setCardErrors({});
                    setStartErrors({});
                    setUntilErrors({});
                    setCards((cs) => cs.filter((_, k) => k !== i));
                  }}
                >
                  予約を削除
                </Button>
              </Group>
            </Stack>
          </Card>
        ))}
        <Group>
          <Button variant="default" size="xs" onClick={() => setCards((cs) => [...cs, newCard(firstStation)])}>
            毎週の予約を追加
          </Button>
        </Group>

        {!creating && (
          <OnceList
            showName={initial.name}
            enabled={show.enabled}
            stations={stations}
            onItems={(items) => setOnceStations(items.map((o) => o.stationId))}
          />
        )}

        {outOfArea.length > 0 && (
          <Alert color="yellow" role="status" data-testid="not-area-free">
            {notAreaFreeShowMessage(outOfArea)}
          </Alert>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            キャンセル
          </Button>
          <Button type="submit" loading={busy}>
            保存
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
