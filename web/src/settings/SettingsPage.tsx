import { Alert, Anchor, Box, Button, Card, Collapse, Flex, Group, NumberInput, PasswordInput, Select, Stack, Switch, Text, TextInput, Textarea, Title } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useCallback, useEffect, useRef, useState } from "react";
import { joinName } from "../ui/text";
import { notifySuccess } from "../ui/toast";
import { ApiError } from "../api";
import { downloadBackup } from "./backupApi";
import { formatDateTime } from "../jobs/format";
import { ChangePasswordForm } from "../ChangePasswordForm";
import { IdpSection } from "./IdpSection";
import { FolderPicker } from "./FolderPicker";
import { sendTestNotification } from "../notifications/notificationsApi";
import { fetchSettings, patchSettings, secretLabels, type SettingsValues, type SettingsView } from "./settingsApi";

// 目次。URL の名前（id）は区切りの題から作らず、英字で決めてある。並びは画面の区切りの並び。
const tocItems = [
  { id: "library", title: "保存先" },
  { id: "membership", title: "radiko の会員種別" },
  { id: "notify", title: "通知" },
  { id: "jellyfin", title: "Jellyfin との連携" },
  { id: "backup", title: "バックアップ" },
  { id: "advanced", title: "詳細設定" },
  { id: "idp", title: "IdP のログイン" },
  { id: "password", title: "Web UI のパスワード" },
];

// 目次を本文の右の列に出す幅（Mantine の lg、1200px 以上）。
const WIDE_QUERY = "(min-width: 75em)";
// 画面の上からこの px より上に区切りの頭が来たら、その区切りを「今いる区切り」とする（ヘッダーの高さ 56 の下）。
const ACTIVE_LINE = 120;

// URL のハッシュが目次の区切りの名前ならその名前、そうでなければ null。
function hashId(): string | null {
  const id = window.location.hash.replace(/^#/, "");
  return tocItems.some((t) => t.id === id) ? id : null;
}

// 設定の画面。区切りは「保存先」「radiko の会員種別」「通知」「Jellyfin との連携」「バックアップ」「詳細設定」「IdP のログイン」「Web UI のパスワード」。「IdP のログイン」は IdpSection（設定の API ではなく IdP の専用の口を使い、区切りの中で保存する）。「Web UI のパスワード」は ChangePasswordForm をそのまま出し、「保存」は付けない（フォームのボタンで送る）。ほかの区切りは区切りごとに保存し、
// 保存したらすぐに効く（番組表のキャッシュの大きさだけは、serve の再起動まで効かない）。「radiko の会員種別」は会員種別と、
// 非会員でないときの radiko のログインに使うログイン情報（メールアドレスとパスワード）を保存する。「バックアップ」は自動のバックアップの取る先と残す数を保存し、最後に自動で取れた日時を出す。DB の写しをダウンロードもさせる。
// 秘密の欄は値を返さない。空のまま保存したら変えず、「消す」を押したときだけ空の文字列を送る。
// onChanged は保存した後の設定を、画面の上の帯に渡す。onTestSent は「通知」のテスト通知を送った後に呼ぶ（ナビの未読の数と帯を読み直すため）。
export function SettingsPage({ onChanged, onTestSent }: { onChanged: (view: SettingsView) => void; onTestSent?: () => void }) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSettings().then(setView, (e) => setError(e instanceof Error ? e.message : "設定を読み込めませんでした。通信を確かめてください。"));
  }, []);

  // 今いる区切り。画面の上の方（ヘッダーの下）に見えている区切り。区切りへ進んだとき（目次のリンク・URL のハッシュ・戻る・進む）は、進んだ区切り。
  const [active, setActive] = useState<string | null>(null);
  // 最後に進んだ区切り。ページの一番下では下の方の区切りが上まで来ないので、一番下にいる間は、この区切りを今いる区切りにする。
  const pinned = useRef<string | null>(null);
  // 目次・URL のハッシュで指された区切り。読み込みが終わって区切りが出てから進む。知らない名前は何もしない。
  const [jump, setJump] = useState<string | null>(() => hashId());
  // 最後に進んだ（または開いたときに指されていた）ハッシュの区切り。目次を押した後に同じハッシュの hashchange・popstate が来ても、2 回進まないため。
  const lastHash = useRef<string | null>(jump);
  // 開いたままハッシュが変わったとき（アドレス欄の書き換え・戻る・進む）も、目次を押したときと同じ道で進む。知らない名前・ハッシュなしは何もしない。
  useEffect(() => {
    let pending: number | undefined;
    const onHash = () => {
      const id = hashId();
      if (id === lastHash.current) return;
      lastHash.current = id;
      if (id === null) return;
      // 戻る・進むでは、ブラウザが popstate の後に、履歴に覚えたスクロールの位置（目次の履歴は進む前の位置で積む）へ戻す。
      // その後で進むよう、次のタスクまで待つ（すぐ進むと、戻された位置で上書きされる）。
      window.clearTimeout(pending);
      pending = window.setTimeout(() => setJump(id), 0);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
      window.clearTimeout(pending);
    };
  }, []);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [idpLoaded, setIdpLoaded] = useState(false);
  const markIdpLoaded = useCallback(() => setIdpLoaded(true), []);
  // 「詳細設定」の畳みが開いた後にもう一度進むタイマー。次に進むときと、画面を閉じるときに止める。
  const again = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(again.current), []);
  useEffect(() => {
    if (jump === null) return;
    // 読み込み中は待つ（上に区切りが差し込まれて、進んだ先が押し出されないように）
    if (!view && !error) return;
    // 画面の上の目次と最後の 2 つの区切りは、設定を読めなくても出る
    if (!view && jump !== "idp" && jump !== "password") return;
    // 「Web UI のパスワード」は IdP の区切りのすぐ下なので、IdP の中身が出るまで待つ。
    // 「IdP のログイン」も待つ（中身の無い背の低い区切りのまま一番下で進むと、中身が出てページが伸びたときに、今いる区切りが外れるため）
    if ((jump === "idp" || jump === "password") && !idpLoaded) return;
    if (jump === "advanced" && !advancedOpen) {
      setAdvancedOpen(true);
      return;
    }
    // 進んだ区切りにフォーカスも移す（キーボードで押した後の Tab や、スクリーンリーダーの読む位置が区切りから続くように）
    const go = () => {
      const el = document.getElementById(jump);
      el?.scrollIntoView();
      el?.focus({ preventScroll: true });
    };
    window.clearTimeout(again.current);
    // どの道で進んでも（目次のリンク・URL のハッシュ・戻る・進む）、進んだ区切りを今いる区切りにする
    pinned.current = jump;
    setActive(jump);
    go();
    // 畳みが開く動きの後にも、もう一度進む
    if (jump === "advanced") again.current = window.setTimeout(go, 300);
    setJump(null);
  }, [jump, view, error, advancedOpen, idpLoaded]);

  const wide = useMediaQuery(WIDE_QUERY, false, { getInitialValueInEffect: false });
  const update = useCallback(() => {
    // 一番下まで進めたか（スクロールしていない＝ページが画面に収まるときは数えない）
    const atBottom = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    if (pinned.current !== null && atBottom) return;
    pinned.current = null;
    let current: string | null = null;
    let first: string | null = null;
    let last: string | null = null;
    for (const t of tocItems) {
      const r = document.getElementById(t.id)?.getBoundingClientRect();
      // 無い区切りと、畳まれて大きさの無い区切りは数えない
      if (!r || (r.width === 0 && r.height === 0)) continue;
      if (first === null) first = t.id;
      last = t.id;
      if (r.top <= ACTIVE_LINE) current = t.id;
    }
    // 一番下まで来たら、頭が上まで来ない下の方の区切りも選べるよう、最後の区切りにする。
    // 上の方にまだ区切りの頭が来ていないときは、見えている先頭の区切り。
    const next = atBottom && last !== null ? last : (current ?? first);
    setActive((a) => (next === null ? a : next));
  }, []);
  useEffect(() => {
    window.addEventListener("scroll", update, { passive: true });
    // 幅が変わると目次の置き場所と区切りの位置が変わるので、決め直す
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [update]);
  // 開いたときと、区切りが出そろったときにも決める
  useEffect(() => {
    update();
  }, [update, view, idpLoaded, advancedOpen, wide]);

  const follow = useCallback((e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    // 今の URL と同じなら、同じ履歴を積まない（ナビと同じ決まり）
    const url = `/settings#${id}`;
    if (window.location.pathname + window.location.hash !== url) window.history.pushState(window.history.state, "", url);
    lastHash.current = id;
    setJump(id);
  }, []);

  const changed = useCallback(
    (v: SettingsView) => {
      setView(v);
      onChanged(v);
    },
    [onChanged],
  );

  // 設定を読めない間（読み込み中・失敗）も、パスワードの変更は設定とは別の API なので、最後の区切りは出す。
  // 読み込みが終わってもフォームが作り直されないよう、最後の区切りは同じ位置に置く。
  // 広い画面（lg 以上）では、目次を本文の右の列に置く（列は本文と同じ高さに伸び、中の目次が sticky で留まる）。狭い画面では、見出しの下に 1 行で置く。
  const toc = <TableOfContents wide={wide} active={active} follow={follow} />;
  const body = (
    <>
      {view ? (
        <>
          <LibrarySection view={view} onChanged={changed} />
          <MembershipSection view={view} onChanged={changed} />
          <NotifySection view={view} onChanged={changed} onTestSent={onTestSent} />
          <JellyfinSection view={view} onChanged={changed} />
          <BackupSection view={view} onChanged={changed} />
          <AdvancedSection view={view} onChanged={changed} open={advancedOpen} setOpen={setAdvancedOpen} />
        </>
      ) : (
        error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )
      )}
      <IdpSection Section={Section} onLoaded={markIdpLoaded} />
      <PasswordSection />
    </>
  );
  // 広い・狭いで木の形を変えない（区切りのフォームを作り直さない）。key 付きの並べ替えだけで、目次の位置を替える。
  const tocBox = (
    <Box key="toc" style={wide ? { width: 200, flexShrink: 0 } : undefined}>
      {toc}
    </Box>
  );
  const bodyBox = (
    <Stack key="body" style={{ flex: 1, minWidth: 0 }}>
      {body}
    </Stack>
  );
  return (
    <Stack>
      <Title order={2}>設定</Title>
      <Flex direction={wide ? "row" : "column"} gap={wide ? "xl" : "md"} align="stretch" wrap="nowrap">
        {wide ? [bodyBox, tocBox] : [tocBox, bodyBox]}
      </Flex>
    </Stack>
  );
}

// 目次。今いる区切りのリンクは、主色・太字・左の線で目立たせる（aria-current="location"）。ほかは小さく淡い色。
function TableOfContents({
  wide,
  active,
  follow,
}: {
  wide: boolean;
  active: string | null;
  follow: (e: React.MouseEvent<HTMLAnchorElement>, id: string) => void;
}) {
  const links = tocItems.map((t) => {
    const current = t.id === active;
    return (
      <Anchor
        key={t.id}
        href={`/settings#${t.id}`}
        size="sm"
        c={current ? "var(--mantine-primary-color-filled)" : "dimmed"}
        fw={current ? 600 : undefined}
        aria-current={current ? "location" : undefined}
        style={{ borderLeft: `2px solid ${current ? "var(--mantine-primary-color-filled)" : "transparent"}`, paddingLeft: 8 }}
        onClick={(e) => follow(e, t.id)}
      >
        {t.title}
      </Anchor>
    );
  });
  return (
    <nav aria-label="設定の区切り" style={wide ? { position: "sticky", top: 72 } : undefined}>
      {wide ? <Stack gap="xs">{links}</Stack> : <Group gap="md">{links}</Group>}
    </nav>
  );
}

function PasswordSection() {
  return (
    <Section id="password" title="Web UI のパスワード" error={null}>
      <ChangePasswordForm />
    </Section>
  );
}

interface SectionProps {
  view: SettingsView;
  onChanged: (view: SettingsView) => void;
}

// 区切りごとの保存（busy・失敗の理由・成功のトースト）。save は成功したら保存した後の設定を、失敗したら null を返す。
function useSaver(onChanged: (view: SettingsView) => void, what: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (patch: SettingsValues): Promise<SettingsView | null> => {
    setBusy(true);
    setError(null);
    try {
      const v = await patchSettings(patch, joinName(what, "を保存できませんでした。"));
      onChanged(v);
      notifySuccess(joinName(what, "を保存しました。"));
      return v;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : joinName(what, "を保存できませんでした。通信を確かめてください。"));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, save };
}

function Section({
  id,
  title,
  hint,
  error,
  warning,
  children,
}: {
  /** 目次・URL のハッシュが指す名前。 */
  id?: string;
  title: string;
  hint?: string;
  error: string | null;
  /** 保存はしたが、知らせておくこと（オレンジで出す）。 */
  warning?: string | null;
  children: React.ReactNode;
}) {
  return (
    <Card withBorder padding="md" component="section" aria-label={title} id={id} tabIndex={id ? -1 : undefined} style={{ scrollMarginTop: 72 }}>
      <Stack>
        <Title order={4}>{title}</Title>
        {hint && (
          <Text size="sm" c="dimmed">
            {hint}
          </Text>
        )}
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {warning && (
          <Alert color="orange" role="status">
            {warning}
          </Alert>
        )}
        {children}
      </Stack>
    </Card>
  );
}

// 秘密の欄。値は返らないので、設定済みかどうかだけを出す。空のまま保存したら変えない。
function SecretField({
  name,
  view,
  value,
  onChange,
  onClear,
  busy,
}: {
  name: string;
  view: SettingsView;
  value: string;
  onChange: (v: string) => void;
  onClear: () => void;
  busy: boolean;
}) {
  const label = secretLabels[name] ?? name;
  const state = view.secrets[name];
  const unreadable = state?.unreadable === true;
  return (
    <Group align="flex-end" wrap="nowrap">
      <PasswordInput
        label={label}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder={unreadable ? "読み取れません。もう一度入力してください" : state?.set ? "設定済み（変更するときだけ入力してください）" : "未設定"}
        description={unreadable ? "保存してある値を読み取れないため、未設定として扱っています。" : state?.set ? "設定済み" : "未設定"}
        autoComplete="off"
        style={{ flex: 1 }}
      />
      {state?.set && (
        <Button variant="default" color="red" onClick={onClear} disabled={busy} aria-label={joinName(label, "を削除")}>
          削除
        </Button>
      )}
    </Group>
  );
}

// フォルダ（絶対パス）の欄と、serve のマシンのフォルダを選ぶダイアログを開くボタン。選んでも保存はせず、欄に入れるだけ。
function FolderField({
  label,
  description,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  description?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Group align="flex-end" wrap="nowrap">
        <TextInput
          label={label}
          description={description}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          placeholder={placeholder}
          style={{ flex: 1 }}
        />
        <Button variant="default" onClick={() => setOpened(true)} aria-label={joinName(label, "を選ぶ")}>
          選ぶ…
        </Button>
      </Group>
      <FolderPicker opened={opened} initial={value} onClose={() => setOpened(false)} onSelect={onChange} />
    </>
  );
}

function LibrarySection({ view, onChanged }: SectionProps) {
  const [library, setLibrary] = useState(view.settings.library ?? "");
  const { busy, error, save } = useSaver(onChanged, "保存先");
  return (
    <Section
      id="library"
      title="保存先"
      hint="録音したファイルを置くフォルダ（絶対パス）です。決めるまで、録音は待機します。"
      error={error}
    >
      <FolderField label="保存先のフォルダ" value={library} onChange={setLibrary} placeholder="/library" />
      <Group>
        <Button onClick={() => save({ library: library.trim() })} loading={busy} disabled={library.trim() === ""}>
          保存
        </Button>
      </Group>
    </Section>
  );
}

// 括弧書きを除いた語は、通知の本文の domain.Membership.Label（internal/domain/membership.go）と揃える。
const membershipOptions = [
  { value: "free", label: "非会員" },
  { value: "areafree", label: "エリアフリー" },
  { value: "timefree30", label: "タイムフリー30" },
  { value: "double", label: "ダブルプラン（エリアフリーとタイムフリー30）" },
];

// 保存の時点の radiko のログインの結果（radiko_login）ごとの、保存したことと並べて出す警告（ADR 0034）。ok と null は出さない。
const radikoLoginWarnings: Record<string, string> = {
  unchecked:
    "保存しましたが、radiko に接続できず、ログインできるかは確認できませんでした。次に radiko の認証が必要になったときにログインを試し、拒まれたら通知します。",
  mismatch:
    "保存しました。radiko にはログインできましたが、エリアフリーの契約の状態が、選んだ会員種別と一致しません。会員種別と radiko の契約を確かめてください。",
};

// 会員種別と、radiko のログインに使うログイン情報。非会員でないときだけ、ログイン情報の欄を出す（そろっていなければサーバーが断る）。
// 保存するときにサーバーが radiko のログインを試し、拒まれたら保存しない（400 の理由をエラーとして出し、入れたパスワードは残す）。
// 確かめられなかった（unchecked）・食い違う（mismatch）ときは、保存したうえでオレンジの警告を出す。
// 非会員に戻して保存しても、ログイン情報は消さない（消すのは「消す」を押したときだけ）。
function MembershipSection({ view, onChanged }: SectionProps) {
  const [membership, setMembership] = useState(view.settings.membership ?? "free");
  const [mail, setMail] = useState(view.settings.radiko?.mail ?? "");
  const [password, setPassword] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const saver = useSaver(onChanged, "radiko の会員種別");
  const { busy, error } = saver;
  const member = membership !== "free";

  async function save(patch: SettingsValues): Promise<SettingsView | null> {
    setWarning(null);
    const v = await saver.save(patch);
    if (v) setWarning(v.radiko_login ? (radikoLoginWarnings[v.radiko_login] ?? null) : null);
    return v;
  }

  async function submit() {
    const patch: SettingsValues = { membership };
    if (member) patch.radiko = { mail: mail.trim(), ...(password !== "" ? { password } : {}) };
    if (await save(patch)) setPassword("");
  }

  // 保存してある会員種別が非会員でなければ、パスワードを消すとサーバーの確かめで断られるので、非会員にして一緒に送る。
  async function clearPassword() {
    const inUse = (view.settings.membership ?? "free") !== "free";
    const msg = inUse
      ? joinName(secretLabels["radiko.password"], "を削除しますか？ 会員種別がログイン情報を使っているため、会員種別を非会員にして削除します。")
      : joinName(secretLabels["radiko.password"], "を削除しますか？");
    if (!window.confirm(msg)) return;
    if (await save(inUse ? { membership: "free", radiko: { password: "" } } : { radiko: { password: "" } })) {
      if (inUse) setMembership("free");
    }
  }

  return (
    <Section
      id="membership"
      title="radiko の会員種別"
      hint="radiko と契約している会員種別です。非会員以外では、radiko のメールアドレスとパスワードでログインして録音します。"
      error={error}
      warning={warning}
    >
      <Select label="会員種別" data={membershipOptions} value={membership} onChange={(v) => v && setMembership(v)} allowDeselect={false} />
      {member && (
        <Stack gap="xs">
          <TextInput
            label="radiko のメールアドレス"
            value={mail}
            onChange={(e) => setMail(e.currentTarget.value)}
            placeholder="name@example.com"
            autoComplete="off"
          />
          <SecretField name="radiko.password" view={view} value={password} onChange={setPassword} onClear={clearPassword} busy={busy} />
        </Stack>
      )}
      <Group>
        <Button onClick={submit} loading={busy}>
          保存
        </Button>
      </Group>
    </Section>
  );
}

const channelOptions = [
  { value: "none", label: "通知先なし（履歴にだけ残す）" },
  { value: "discord", label: "Discord" },
  { value: "slack", label: "Slack" },
  { value: "email", label: "メール" },
];

// テスト通知を送った結果。noChannel は通知先なし（none）なので送らずに履歴にだけ入れたこと。
type TestResult = { sent: true; at: string } | { sent: false; error: string } | { noChannel: true };

// テスト通知のボタン。保存した通知先に送る（欄の値は送らない）。通知先の種類が none でも押せる（履歴にだけ入れ、トレイが拾う）。
// 送っている間は押せなくし、結果をボタンの下に出す。onSent は送った後（送れても送れなくても、行を書いた後）に呼ぶ。
function TestNotification({ onSent }: { onSent?: () => void }) {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  async function send() {
    setSending(true);
    setResult(null);
    try {
      const r = await sendTestNotification();
      setResult(
        r.noChannel
          ? { noChannel: true }
          : r.sent
            ? { sent: true, at: r.sentAt ?? r.notification.createdAt }
            : { sent: false, error: r.error ?? "" },
      );
      onSent?.();
    } catch (e) {
      setResult({ sent: false, error: (e instanceof Error && e.message) || "原因は不明です。" });
    } finally {
      setSending(false);
    }
  }

  return (
    <Stack gap="xs">
      <Group>
        <Button variant="default" onClick={send} disabled={sending}>
          {sending ? "送っています…" : "テスト通知を送る"}
        </Button>
        <Text size="sm">保存した通知先に送ります。</Text>
      </Group>
      {result && "noChannel" in result && (
        <Alert color="blue" role="status">
          履歴に追加しました。トレイには 1 分以内に届きます。
        </Alert>
      )}
      {result && "sent" in result && result.sent && (
        <Alert color="green" role="status">
          送りました（{formatDateTime(result.at)}）。通知先に届いたかを確かめてください。
        </Alert>
      )}
      {result && "sent" in result && !result.sent && (
        <Alert color="red" role="alert">
          送れませんでした。通知先の設定を確かめてください。
          {result.error !== "" && (
            <Text size="xs" c="dimmed">
              {result.error}
            </Text>
          )}
        </Alert>
      )}
    </Stack>
  );
}

function NotifySection({ view, onChanged, onTestSent }: SectionProps & { onTestSent?: () => void }) {
  const n = view.settings.notify;
  const [channel, setChannel] = useState(n?.channel ?? "none");
  const [success, setSuccess] = useState(n?.success ?? true);
  const [discord, setDiscord] = useState("");
  const [slack, setSlack] = useState("");
  const [host, setHost] = useState(n?.smtp?.host ?? "");
  const [port, setPort] = useState<number | string>(n?.smtp?.port || 587);
  const [username, setUsername] = useState(n?.smtp?.username ?? "");
  const [from, setFrom] = useState(n?.smtp?.from ?? "");
  const [to, setTo] = useState((n?.smtp?.to ?? []).join("\n"));
  const [smtpPassword, setSmtpPassword] = useState("");
  const { busy, error, save } = useSaver(onChanged, "通知");

  async function submit() {
    const notify: NonNullable<SettingsValues["notify"]> = { channel, success };
    if (channel === "discord" && discord !== "") notify.discord_webhook = discord;
    if (channel === "slack" && slack !== "") notify.slack_webhook = slack;
    if (channel === "email") {
      notify.smtp = {
        host: host.trim(),
        port: Number(port) || 0,
        username: username.trim(),
        from: from.trim(),
        to: to.split(/[\s,]+/).filter((s) => s !== ""),
      };
      if (smtpPassword !== "") notify.smtp.password = smtpPassword;
    }
    if (await save({ notify })) {
      setDiscord("");
      setSlack("");
      setSmtpPassword("");
    }
  }

  // 秘密を消す。保存してある通知先が使っている秘密を消すと、サーバーの確かめで断られる（選んだ通知先の秘密が無い）ので、
  // 通知先を「なし」にして一緒に送る。使っていない秘密は、秘密だけを送る。
  async function clearSecret(name: string, usedBy: string, secret: NonNullable<SettingsValues["notify"]>) {
    const inUse = n?.channel === usedBy;
    const msg = inUse
      ? joinName(secretLabels[name], "を削除しますか？ 今の通知先が使っているため、通知先を「なし」にして削除します。")
      : joinName(secretLabels[name], "を削除しますか？");
    if (!window.confirm(msg)) return;
    if (await save({ notify: inUse ? { channel: "none", ...secret } : secret })) {
      if (inUse) setChannel("none");
    }
  }

  return (
    <Section id="notify" title="通知" hint="録音の結果などを通知する先です。通知は、通知先に関わらず履歴に残ります。" error={error}>
      <Select label="通知先" data={channelOptions} value={channel} onChange={(v) => v && setChannel(v)} allowDeselect={false} />
      <TestNotification onSent={onTestSent} />
      <Switch label="録音済みの通知を送る" checked={success} onChange={(e) => setSuccess(e.currentTarget.checked)} />
      {channel === "discord" && (
        <SecretField
          name="notify.discord_webhook"
          view={view}
          value={discord}
          onChange={setDiscord}
          onClear={() => clearSecret("notify.discord_webhook", "discord", { discord_webhook: "" })}
          busy={busy}
        />
      )}
      {channel === "slack" && (
        <SecretField
          name="notify.slack_webhook"
          view={view}
          value={slack}
          onChange={setSlack}
          onClear={() => clearSecret("notify.slack_webhook", "slack", { slack_webhook: "" })}
          busy={busy}
        />
      )}
      {channel === "email" && (
        <Stack gap="xs">
          <TextInput label="SMTP のホスト" value={host} onChange={(e) => setHost(e.currentTarget.value)} placeholder="smtp.gmail.com" />
          <NumberInput label="SMTP のポート" value={port} onChange={setPort} min={1} max={65535} hideControls />
          <TextInput label="SMTP のユーザー名" value={username} onChange={(e) => setUsername(e.currentTarget.value)} />
          <SecretField
            name="notify.smtp.password"
            view={view}
            value={smtpPassword}
            onChange={setSmtpPassword}
            onClear={() => clearSecret("notify.smtp.password", "email", { smtp: { password: "" } })}
            busy={busy}
          />
          <TextInput label="送り元のアドレス" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
          <Textarea
            label="宛先のアドレス"
            description="複数の場合は、改行かカンマで区切ります。"
            value={to}
            onChange={(e) => setTo(e.currentTarget.value)}
            rows={2}
          />
        </Stack>
      )}
      <Group>
        <Button onClick={submit} loading={busy}>
          保存
        </Button>
      </Group>
    </Section>
  );
}

function JellyfinSection({ view, onChanged }: SectionProps) {
  const j = view.settings.jellyfin;
  const [enabled, setEnabled] = useState((j?.url ?? "") !== "");
  const [url, setUrl] = useState(j?.url ?? "");
  const [library, setLibrary] = useState(j?.library ?? "");
  const [apiKey, setApiKey] = useState("");
  const { busy, error, save } = useSaver(onChanged, "Jellyfin との連携");

  async function submit() {
    // 使わないと決めたら、URL・ライブラリ・API キーを全部空にする（連携をやめる）
    const patch: SettingsValues = enabled
      ? { jellyfin: { url: url.trim(), library: library.trim(), ...(apiKey !== "" ? { api_key: apiKey } : {}) } }
      : { jellyfin: { url: "", library: "", api_key: "" } };
    if (await save(patch)) setApiKey("");
  }

  return (
    <Section
      id="jellyfin"
      title="Jellyfin との連携"
      hint="任意の設定です。使うと、録音を保存するたびに、指定したライブラリの再スキャンを Jellyfin に頼みます。"
      error={error}
    >
      <Switch label="Jellyfin と連携する" checked={enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} />
      {enabled && (
        <Stack gap="xs">
          <TextInput label="Jellyfin の URL" value={url} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="http://jellyfin:8096" />
          <TextInput label="再スキャンするライブラリの名前" value={library} onChange={(e) => setLibrary(e.currentTarget.value)} />
          <SecretField
            name="jellyfin.api_key"
            view={view}
            value={apiKey}
            onChange={setApiKey}
            onClear={async () => {
              // 保存してある連携（URL がある）は API キーが要るので、連携をやめて消す。連携を使っていなければ、API キーだけを消す
              const inUse = (j?.url ?? "") !== "";
              const msg = inUse
                ? joinName(secretLabels["jellyfin.api_key"], "を削除しますか？ 連携が API キーを使っているため、Jellyfin との連携を解除して削除します。")
                : joinName(secretLabels["jellyfin.api_key"], "を削除しますか？");
              if (!window.confirm(msg)) return;
              if (await save({ jellyfin: inUse ? { url: "", library: "", api_key: "" } : { api_key: "" } }) && inUse) {
                setEnabled(false);
                setUrl("");
                setLibrary("");
              }
            }}
            busy={busy}
          />
        </Stack>
      )}
      <Group>
        <Button onClick={submit} loading={busy}>
          保存
        </Button>
      </Group>
    </Section>
  );
}

// バックアップ。serve が取る先（backup_dir）と残す数（backup_keep）を保存し、最後に自動で取れた日時を出す。
// 「ダウンロード」（GET /api/backup）は、押すと、その場で取った DB の写しをこの PC にファイルとして保存させる。
function BackupSection({ view, onChanged }: SectionProps) {
  const [busy, setBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [dir, setDir] = useState(view.settings.backup_dir ?? "");
  const [keep, setKeep] = useState<number | string>(view.settings.backup_keep ?? 7);
  const saver = useSaver(onChanged, "バックアップの設定");
  const error = saver.error ?? downloadError;

  async function download() {
    setBusy(true);
    setDownloadError(null);
    try {
      const name = await downloadBackup();
      notifySuccess(`バックアップ（${name}）をダウンロードしました。`);
    } catch (e) {
      setDownloadError(e instanceof ApiError ? e.message : "バックアップをダウンロードできませんでした。通信を確かめてください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      id="backup"
      title="バックアップ"
      hint="動かしたまま取る DB の写しです。戻すときは、サーバーを止めて、データのフォルダの DB を置き換えてください。"
      error={error}
    >
      <FolderField
        label="自動のバックアップを取る先のフォルダ"
        description="絶対パスで指定します。空の場合は自動で取らず、設定すると 24 時間ごとに取ります。"
        value={dir}
        onChange={setDir}
        placeholder="/backups"
      />
      <NumberInput label="残す数" description="新しいものからこの数だけ残します（1 以上）。" value={keep} onChange={setKeep} min={1} hideControls />
      <Text size="sm">
        最後に自動で取れた日時: {view.last_backup_at ? formatDateTime(view.last_backup_at) : "まだ取れていません"}
      </Text>
      <Group>
        <Button
          onClick={() => saver.save({ backup_dir: dir.trim(), backup_keep: typeof keep === "number" ? keep : Number(keep) })}
          loading={saver.busy}
          disabled={typeof keep !== "number" && (keep === "" || Number.isNaN(Number(keep)))}
        >
          保存
        </Button>
      </Group>
      <Group>
        <Button onClick={download} loading={busy}>
          ダウンロード
        </Button>
        <Text size="sm">この PC にファイルとして保存します。秘密の鍵は含みません。</Text>
      </Group>
    </Section>
  );
}

function AdvancedSection({ view, onChanged, open, setOpen }: SectionProps & { open: boolean; setOpen: (f: (o: boolean) => boolean) => void }) {
  const s = view.settings;
  const [muxer, setMuxer] = useState(s.muxer ?? "builtin");
  const [ffmpeg, setFfmpeg] = useState(s.ffmpeg ?? "");
  const [ffprobe, setFfprobe] = useState(s.ffprobe ?? "");
  const [truncate, setTruncate] = useState(s.truncate_artist ?? true);
  const [chapters, setChapters] = useState(s.chapters ?? true);
  const [maxAttempts, setMaxAttempts] = useState<number | string>(s.max_attempts_free ?? 10);
  const [keywordMax, setKeywordMax] = useState<number | string>(s.keyword_max_pending ?? 10);
  const [cacheMB, setCacheMB] = useState<number | string>(s.radiko?.program_cache_mb ?? 64);
  const { busy, error, save } = useSaver(onChanged, "詳細設定");

  return (
    <Stack gap="xs">
      <Group>
        <Button variant="subtle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          詳細設定
        </Button>
      </Group>
      <Collapse expanded={open}>
        <Section id="advanced" title="詳細設定" error={error}>
          <Select
            label="m4a ファイルの作り方"
            description="内蔵が既定で、ffmpeg と ffprobe は使いません。ffmpeg を選ぶと、ffmpeg と ffprobe が必要です。"
            data={[
              { value: "builtin", label: "内蔵" },
              { value: "ffmpeg", label: "ffmpeg" },
            ]}
            value={muxer}
            onChange={(v) => v && setMuxer(v)}
            allowDeselect={false}
          />
          <TextInput label="ffmpeg のパス" description="空の場合は、インストール済みの ffmpeg を自動で探します。" value={ffmpeg} onChange={(e) => setFfmpeg(e.currentTarget.value)} />
          <TextInput label="ffprobe のパス" description="空の場合は、インストール済みの ffprobe を自動で探します。" value={ffprobe} onChange={(e) => setFfprobe(e.currentTarget.value)} />
          <Switch label="出演者が長いときは短くして保存する" checked={truncate} onChange={(e) => setTruncate(e.currentTarget.checked)} />
          <Switch
            label="タイムフリーの録音にチャプターを入れる"
            description="radiko が放送の後に作るチャプターを、m4a に入れます。取れなかったときはチャプターなしで保存し、最後の放送回の終了から 6 時間までは、できたかを確かめて追加します。"
            checked={chapters}
            onChange={(e) => setChapters(e.currentTarget.checked)}
          />
          <NumberInput label="非会員の録音を試す回数の上限" value={maxAttempts} onChange={setMaxAttempts} min={1} hideControls />
          <NumberInput
            label="キーワードごとの、録音を終えていない放送回の上限"
            description="1 以上"
            value={keywordMax}
            onChange={setKeywordMax}
            min={1}
            hideControls
          />
          <NumberInput
            label="番組表のキャッシュの大きさ（MB）"
            description="保存しても、サーバーを再起動するまで効きません。"
            value={cacheMB}
            onChange={setCacheMB}
            min={1}
            hideControls
          />
          <Group>
            <Button
              loading={busy}
              onClick={() =>
                save({
                  muxer,
                  ffmpeg: ffmpeg.trim(),
                  ffprobe: ffprobe.trim(),
                  truncate_artist: truncate,
                  chapters,
                  max_attempts_free: Number(maxAttempts),
                  keyword_max_pending: Number(keywordMax),
                  radiko: { program_cache_mb: Number(cacheMB) },
                })
              }
            >
              保存
            </Button>
          </Group>
        </Section>
      </Collapse>
    </Stack>
  );
}
