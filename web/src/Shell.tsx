import { Alert, AppShell, Badge, Burger, Button, Group, Image, NavLink, Text, Title } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { navigate, usePathname, useSearch } from "wouter/use-browser-location";
import { ApiError } from "./api";
import { SourceLink } from "./SourceLink";
import { ShowsPage } from "./shows/ShowsPage";
import { KeywordsPage } from "./keywords/KeywordsPage";
import { JobsPage } from "./jobs/JobsPage";
import { GuidePage } from "./guide/GuidePage";
import { TokensPage } from "./tokens/TokensPage";
import { TrayLinkPage } from "./tray/TrayLinkPage";
import { NotificationsPage } from "./notifications/NotificationsPage";
import { SettingsPage } from "./settings/SettingsPage";
import { SettingsBanners } from "./settings/SettingsBanners";
import { fetchSettings, type SettingsView } from "./settings/settingsApi";
import { NotificationBanners } from "./notifications/NotificationBanners";
import { fetchNotificationStatus, markNotificationRead, type NotificationStatus } from "./notifications/notificationsApi";

// ナビゲーションのページ（ADR 0024）。key が画面の識別子、label が画面に出す名前、path が URL のパス。開く画面は下の routeOf が URL のパスで決め、label には頼らない
// （画面の名前を変えても、URL と画面の対応は変わらない）。ナビに入れない「連携」の画面（tray/、`/tray-link`、key は tray-link）もある。
// navItems の並びと label は docs/web-ui.md の「ナビは「…」の順で」と同じにする（internal/server/docs_test.go の TestNavOrderIsDocumented が label の並びを確かめる）。
export const navItems = [
  { key: "guide", label: "番組表", path: "/" },
  { key: "shows", label: "番組", path: "/shows" },
  { key: "keywords", label: "キーワード", path: "/keywords" },
  { key: "jobs", label: "ジョブ", path: "/jobs" },
  { key: "notifications", label: "通知", path: "/notifications" },
  { key: "settings", label: "設定", path: "/settings" },
  { key: "tokens", label: "API トークン", path: "/tokens" },
] as const;

type NavItem = { readonly key: Page; readonly path: string };
type Page = (typeof navItems)[number]["key"] | "tray-link";

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// URL のパスで開く画面を決める。画面を切り替えると URL も変わる（ADR 0024）。`/shows/{名前}` は番組の編集、`/jobs/{id}` はジョブの詳細を開き、
// その名前・id を param に返す（通知の画面とトーストも、通知が指すジョブ・番組をこの URL で開く）。`/notifications`（指す先の無い通知のトーストと、
// トレイの起動の「未読 N 件」のトーストが開く）と `/tray-link`（トレイの連携が開く）は今のまま。知らないパスは known を false にする
// （番組表を開き、URL を `/` に置き換える）。pathname は URL に書かれたまま（エンコードしたまま）のものを受ける。
export function routeOf(pathname: string, items: readonly NavItem[] = navItems): { page: Page; param: string | null; known: boolean } {
  if (pathname === "/tray-link") return { page: "tray-link", param: null, known: true };
  const item = items.find((x) => x.path === pathname);
  if (item) return { page: item.key, param: null, known: true };
  const m = /^\/(shows|jobs)\/([^/]+)$/.exec(pathname);
  if (m) return { page: m[1] === "jobs" ? "jobs" : "shows", param: decode(m[2]), known: true };
  return { page: "guide", param: null, known: false };
}

/**
 * 履歴の動かし方。push は履歴に積む（画面の切り替えと、詳細を開く）。replace は今の履歴を置き換える（放送日・検索の語）。
 * close は詳細を閉じる: 同じ画面の中で開いて積んだ詳細なら「戻る」と同じく 1 つ戻り、そうでなければ（URL で直接開いたなど）置き換える。
 */
export type HistoryMove = "push" | "replace" | "close";

// push で積んだ履歴の state に、積む前の URL を入れておく。close で、閉じた先の URL がそれと同じなら戻る（同じ履歴が 2 つ並ばないように）。
type HistoryState = { rajikuraBack?: string } | null;

function useGo() {
  // 戻るを頼んでから popstate が来るまでの間に、もう一度 close を頼まれても、2 つ戻らない
  const backPending = useRef(false);
  useEffect(() => {
    const done = () => {
      backPending.current = false;
    };
    window.addEventListener("popstate", done);
    return () => window.removeEventListener("popstate", done);
  }, []);
  return useCallback((to: string, how: HistoryMove = "push") => {
    const here = window.location.pathname + window.location.search;
    if (to === here) return;
    const state = window.history.state as HistoryState;
    if (how === "close") {
      if (backPending.current) return;
      if (state?.rajikuraBack === to) {
        backPending.current = true;
        window.history.back();
        return;
      }
      navigate(to, { replace: true });
    } else if (how === "replace") {
      navigate(to, { replace: true, state });
    } else {
      navigate(to, { state: { rajikuraBack: here } });
    }
  }, []);
}

// 未読の数と帯の元（通知の /api/notifications/status と、設定の /api/settings）を読み直す間隔。
const statusInterval = 60_000;

// version は /api/me の版。空ならナビに出さない。
export function Shell({ onLogout, version }: { onLogout: () => Promise<void>; version: string }) {
  const [opened, { toggle, close }] = useDisclosure();
  const pathname = usePathname();
  const search = useSearch();
  const go = useGo();
  const { page, param, known } = routeOf(pathname);
  useEffect(() => {
    if (!known) navigate("/", { replace: true });
  }, [known]);
  // 番組表の「番組を開く」「番組の設定を開く」と、キーワードの「追加した放送回」の番組の名前は、その番組の編集の URL へ移る。
  const openShowPage = useCallback((name: string) => go(`/shows/${encodeURIComponent(name)}`), [go]);
  // 番組表の検索の「このキーワードで録音」で、キーワードの画面の作るダイアログに入れる語。開いたら null に戻す。
  // URL には載せない（再読み込みすると下書きは消える）。
  const [keywordDraft, setKeywordDraft] = useState<string | null>(null);
  const clearKeywordDraft = useCallback(() => setKeywordDraft(null), []);
  const openJob = useCallback((id: number) => go(`/jobs/${id}`), [go]);
  const closeJob = useCallback(() => go("/jobs", "close"), [go]);
  const closeEdit = useCallback(() => go("/shows", "close"), [go]);
  // 無いジョブ・無い番組の URL は、一覧の URL に置き換える（閉じるボタンの close と違い、一覧から開いていても戻らない）
  const missingJob = useCallback(() => navigate("/jobs", { replace: true }), []);
  const missingEdit = useCallback(() => navigate("/shows", { replace: true }), []);
  const guideNavigate = useCallback((s: string, how: HistoryMove) => go(`/${s}`, how), [go]);

  const [error, setError] = useState<string | null>(null);
  // 未読の数と帯の元。読めなければ前の値のまま（初めから読めなければ出さない）。
  const [status, setStatus] = useState<NotificationStatus | null>(null);

  // 設定の帯（保存先が無い・復号できない秘密）の元。読めなければ前の値のまま（初めから読めなければ出さない）。
  const [settings, setSettings] = useState<SettingsView | null>(null);

  const reloadBanners = useCallback(() => {
    fetchNotificationStatus().then(setStatus, () => {});
    fetchSettings().then(setSettings, () => {});
  }, []);

  // トレイのトーストが開く URL の `notification=<通知の id>` は、どの画面でも受ける: その 1 件を既読にし、結果を待たずに URL から
  // このキーだけを消す（ほかのクエリとパスは残し、履歴は積まない）。既読にできたら未読の数と帯を読み直す。失敗しても画面は
  // ふつうに出し、console.warn だけ出す。
  useEffect(() => {
    const params = new URLSearchParams(search);
    const raw = params.get("notification");
    if (raw === null) return;
    params.delete("notification");
    const rest = params.toString();
    navigate(pathname + (rest ? `?${rest}` : ""), { replace: true, state: window.history.state });
    const id = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id)) {
      console.warn("URL の notification が通知の id ではない:", raw);
      return;
    }
    markNotificationRead(id).then(reloadBanners, (e) => console.warn("通知を既読にできなかった:", e));
  }, [pathname, search, reloadBanners]);

  useEffect(() => {
    reloadBanners();
    const id = setInterval(reloadBanners, statusInterval);
    return () => clearInterval(id);
  }, [reloadBanners]);

  async function doLogout() {
    setError(null);
    try {
      await onLogout();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ログアウトできませんでした。");
    }
  }

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 200, breakpoint: "sm", collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group wrap="nowrap">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="メニュー" />
            <Group gap="xs" wrap="nowrap">
              <Image src="/favicon.svg" alt="" w={28} h={28} />
              <Title order={3}>rajikura</Title>
            </Group>
          </Group>
          <SourceLink />
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="xs" component="nav" aria-label="ナビゲーション">
        {navItems.map((item) => (
          <NavLink
            key={item.key}
            component={Link}
            href={item.path}
            label={item.label}
            rightSection={
              item.key === "notifications" && status && status.unread > 0 ? (
                <Badge size="sm" circle={status.unread < 10} aria-label={`未読の通知 ${status.unread} 件`}>
                  {status.unread > 99 ? "99+" : status.unread}
                </Badge>
              ) : undefined
            }
            active={item.key === page}
            onClick={(e: React.MouseEvent) => {
              // 今の URL と同じなら、同じ履歴を積まない
              if (item.path === pathname + search) e.preventDefault();
              close();
            }}
          />
        ))}
        {/* ログアウトはナビの項目（NavLink）にしない。バージョンの上に置く */}
        <Button variant="default" size="xs" mt="auto" mx="sm" onClick={() => {
            // 押したらメニューを閉じてから、失敗の Alert を見せる（狭い画面でメニューが Main を覆うかは未確認）
            close();
            doLogout();
          }}
        >
          ログアウト
        </Button>
        {version && (
          <Text size="xs" c="dimmed" mt="sm" px="sm" aria-label="rajikura のバージョン">
            {version}
          </Text>
        )}
      </AppShell.Navbar>
      <AppShell.Main>
        {error && (
          <Alert color="red" role="alert" mb="md">
            {error}
          </Alert>
        )}
        <SettingsBanners view={settings} onOpenSettings={() => go("/settings")} />
        <NotificationBanners status={status} onOpenHistory={() => go("/notifications")} />
        {page === "tray-link" ? (
          <TrayLinkPage search={search} />
        ) : page === "guide" ? (
          <GuidePage
            search={known ? search : ""}
            onNavigate={guideNavigate}
            onOpenShow={openShowPage}
            onCreateKeyword={(words) => {
              setKeywordDraft(words);
              go("/keywords");
            }}
          />
        ) : page === "shows" ? (
          <ShowsPage openName={param} onOpenEdit={openShowPage} onCloseEdit={closeEdit} onMissingEdit={missingEdit} onOpenGuide={go} />
        ) : page === "keywords" ? (
          <KeywordsPage draftWords={keywordDraft} onDraftHandled={clearKeywordDraft} onOpenShow={openShowPage} />
        ) : page === "jobs" ? (
          <JobsPage openId={param} onOpenJob={openJob} onCloseJob={closeJob} onMissingJob={missingJob} onOpenGuide={go} />
        ) : page === "notifications" ? (
          <NotificationsPage onRead={reloadBanners} onOpenLink={(link) => go(link)} />
        ) : page === "settings" ? (
          <SettingsPage onChanged={setSettings} onTestSent={reloadBanners} />
        ) : (
          <TokensPage />
        )}
      </AppShell.Main>
    </AppShell>
  );
}
