import { Alert, Badge, Button, Code, CopyButton, Group, PasswordInput, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { notifySuccess } from "../ui/toast";
import { fetchIdp, IdpApiError, idpErrorMessage, saveIdp, startIdpLink, takeQuery, unlinkIdp, type IdpView } from "./idpApi";

/** 区切りの枠（SettingsPage の Section）。循環 import を避けるため、渡してもらう。 */
type SectionComponent = React.ComponentType<{ id?: string; title: string; hint?: string; error: string | null; children: React.ReactNode }>;

/**
 * 設定の画面の区切り「IdP のログイン」（ADR 0042）。IdP の設定（issuer・client id・client secret・Web UI の URL）を保存し、
 * 今のパスワードを入れて連携を始め、連携中のアカウントを出して解除できる。連携して戻ってきたときの idp_linked・idp_error は、
 * 読んだら URL から消す。
 */
// onLoaded は IdP の設定を読み終えたとき（読めなかったときも）に呼ぶ。下の区切りへ進むのを、この区切りの中身が出るまで待たせるため。
export function IdpSection({ Section, onLoaded }: { Section: SectionComponent; onLoaded?: () => void }) {
  const [view, setView] = useState<IdpView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linked] = useState(() => takeQuery("idp_linked") === "1");
  const [returnedError] = useState(() => takeQuery("idp_error"));

  useEffect(() => {
    fetchIdp()
      .then(setView, (e) => setError(e instanceof IdpApiError ? e.message : "IdP の設定を読み込めませんでした。通信を確かめてください。"))
      .finally(() => onLoaded?.());
    // 読むのは画面を出したときの一度だけ
  }, []);

  return (
    <Section
      id="idp"
      title="IdP のログイン"
      hint="自宅の IdP（OpenID Connect）でも Web UI にログインできるようにします。パスワードのログインも引き続き使えます。"
      error={error ?? (returnedError ? idpErrorMessage(returnedError) : null)}
    >
      {linked && (
        <Alert color="green" role="status">
          IdP と連携しました。
        </Alert>
      )}
      {view && <IdpBody view={view} onChanged={setView} setError={setError} />}
    </Section>
  );
}

interface BodyProps {
  view: IdpView;
  onChanged: (v: IdpView) => void;
  setError: (m: string | null) => void;
}

function IdpBody({ view, onChanged, setError }: BodyProps) {
  const [issuer, setIssuer] = useState(view.issuer);
  const [clientId, setClientId] = useState(view.client_id);
  const [webUrl, setWebUrl] = useState(view.web_url);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(clearSecret: boolean) {
    setBusy(true);
    setError(null);
    try {
      const values = { issuer, client_id: clientId, web_url: webUrl };
      const v = await saveIdp(clearSecret ? { ...values, client_secret: "" } : secret !== "" ? { ...values, client_secret: secret } : values);
      onChanged(v);
      setSecret("");
      notifySuccess("IdP の設定を保存しました。");
    } catch (err) {
      setError(err instanceof IdpApiError ? err.message : "IdP の設定を保存できませんでした。通信を確かめてください。");
    } finally {
      setBusy(false);
    }
  }

  const unreadable = view.client_secret_unreadable;
  return (
    <Stack>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <Stack>
          <TextInput label="issuer" value={issuer} onChange={(e) => setIssuer(e.currentTarget.value)} placeholder="https://idp.example" autoComplete="off" />
          <TextInput label="client id" value={clientId} onChange={(e) => setClientId(e.currentTarget.value)} autoComplete="off" />
          <Group align="flex-end" wrap="nowrap">
            <PasswordInput
              label="client secret"
              value={secret}
              onChange={(e) => setSecret(e.currentTarget.value)}
              placeholder={unreadable ? "復号できません。入力し直してください" : view.client_secret_set ? "設定済み（変えるときだけ入力）" : "未設定（省略すると secret を送りません）"}
              description={unreadable ? "復号できないため、未設定として扱っています。" : view.client_secret_set ? "設定済み" : "未設定"}
              autoComplete="off"
              style={{ flex: 1 }}
            />
            {view.client_secret_set && (
              <Button variant="default" color="red" disabled={busy} aria-label="client secret を削除" onClick={() => void save(true)}>
                削除
              </Button>
            )}
          </Group>
          <TextInput
            label="Web UI の URL"
            description="ブラウザで Web UI を開く URL です。パスは付けません（例: https://rajikura.example）。"
            value={webUrl}
            onChange={(e) => setWebUrl(e.currentTarget.value)}
            autoComplete="off"
          />
          <Button type="submit" loading={busy}>
            保存
          </Button>
        </Stack>
      </form>

      {view.redirect_url !== "" && (
        <Stack gap={4}>
          <Text size="sm">IdP に登録するリダイレクト URL</Text>
          <Group gap="xs" wrap="nowrap">
            <Code style={{ flex: 1, wordBreak: "break-all" }}>{view.redirect_url}</Code>
            <CopyButton value={view.redirect_url}>
              {({ copied, copy }) => (
                <Button variant="default" size="xs" onClick={copy}>
                  {copied ? "コピーしました" : "コピー"}
                </Button>
              )}
            </CopyButton>
          </Group>
        </Stack>
      )}

      {view.redirect_url !== "" && !view.web_host_allowed && (
        <Alert color="orange" role="status">
          Web UI の URL のホスト名（{view.web_host}）が、サーバーの起動の設定の許すホスト名に入っていません。このままだと IdP からの戻りが拒否されます。許すホスト名に追加して、サーバーを起動し直してください。
        </Alert>
      )}

      <LinkPart view={view} onChanged={onChanged} setError={setError} />
    </Stack>
  );
}

function LinkPart({ view, onChanged, setError }: BodyProps) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [openUrl, setOpenUrl] = useState<string | null>(null);

  async function link(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOpenUrl(null);
    try {
      const url = await startIdpLink(password);
      setPassword("");
      window.location.assign(url);
    } catch (err) {
      if (err instanceof IdpApiError) {
        setError(err.message);
        if (err.webUrl) setOpenUrl(err.webUrl);
      } else {
        setError("IdP との連携を始められませんでした。通信を確かめてください。");
      }
      setBusy(false);
    }
  }

  async function unlink() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await unlinkIdp());
      notifySuccess("連携を解除しました。");
    } catch (err) {
      setError(err instanceof IdpApiError ? err.message : "連携を解除できませんでした。通信を確かめてください。");
    } finally {
      setBusy(false);
    }
  }

  if (view.binding) {
    return (
      <Group justify="space-between">
        <Group gap="xs">
          <Text size="sm">連携中のアカウント</Text>
          <Badge variant="light" size="lg" tt="none">
            {view.binding.preferred_username || view.binding.email || view.binding.subject}
          </Badge>
        </Group>
        <Button variant="default" color="red" loading={busy} onClick={() => void unlink()}>
          連携を解除
        </Button>
      </Group>
    );
  }
  if (view.issuer === "" || view.client_id === "" || view.web_url === "") {
    return (
      <Text size="sm" c="dimmed">
        IdP の設定を保存すると、連携を始められます。
      </Text>
    );
  }
  return (
    <form onSubmit={(e) => void link(e)}>
      <Stack>
        {openUrl && (
          <Alert color="orange" role="status">
            連携は、Web UI の URL で開いた画面からだけ始められます。<a href={openUrl + "/settings"}>{openUrl}</a> で開き直してください。
          </Alert>
        )}
        <PasswordInput
          label="今のパスワード（IdP との連携用）"
          description="IdP と連携するには、今のパスワードの入力が必要です。"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          autoComplete="current-password"
          required
        />
        <Button type="submit" loading={busy}>
          IdP と連携する
        </Button>
      </Stack>
    </form>
  );
}
