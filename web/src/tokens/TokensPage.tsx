import { Alert, Button, Card, Code, Group, Loader, Stack, Text, TextInput, Title } from "@mantine/core";
import { useCallback, useEffect, useState } from "react";
import { formatDateTime } from "../jobs/format";
import { joinName } from "../ui/text";
import { notifySuccess } from "../ui/toast";
import { createToken, deleteToken, listTokens, type ApiToken, type CreatedApiToken } from "./tokensApi";

// API トークンの画面。CLI や AI が Authorization: Bearer で API を叩くための鍵を、発行・失効する。
export function TokensPage() {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // 発行した直後のトークン。そのものを見せるのはこの 1 回だけ。
  const [created, setCreated] = useState<CreatedApiToken | null>(null);

  const reload = useCallback(async (afterRevoke = false) => {
    try {
      setTokens(await listTokens());
      setError(null);
    } catch (e) {
      setError(afterRevoke ? "失効しましたが、一覧を読み直せませんでした。再読み込みしてください。" : e instanceof Error ? e.message : "API トークンを読めませんでした。再読み込みしてください。");
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function issue() {
    setBusy(true);
    setError(null);
    try {
      setCreated(await createToken(name.trim()));
      setName("");
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "API トークンを発行できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: ApiToken) {
    if (!window.confirm(`API トークン「${t.name}」を失効しますか？ このトークンを使っている CLI や AI は、API を使えなくなります。`)) return;
    setError(null);
    try {
      await deleteToken(t.id);
      if (created?.id === t.id) setCreated(null);
      notifySuccess(`API トークン「${t.name}」を失効しました。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "API トークンを失効できませんでした。");
      return;
    }
    // 失効は済んでいる。読み直しの失敗は、失効の失敗と区別して出す。
    await reload(true);
  }

  return (
    <Stack>
      <Title order={2}>API トークン</Title>
      <Text size="sm" c="dimmed">
        CLI や AI が Web UI を通さずに API を使うためのトークンです。どのトークンも、Web UI でできることは全部できます。リクエストの <Code>Authorization: Bearer</Code> に入れて使います。
      </Text>
      <Group align="flex-end" wrap="nowrap">
        <TextInput
          label="名前"
          placeholder="例: 手元の CLI"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          style={{ flex: 1 }}
        />
        <Button onClick={issue} loading={busy} disabled={name.trim() === ""}>
          発行
        </Button>
      </Group>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {created && (
        <Alert color="yellow" title={`「${created.name}」を発行しました`}>
          <Stack gap="xs">
            <Text size="sm">このトークンは今だけ表示します。あとで見られないので、控えてください。</Text>
            <Code block data-testid="new-token">
              {created.token}
            </Code>
            <Group>
              <Button size="compact-sm" variant="default" onClick={() => setCreated(null)}>
                閉じる
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {tokens === null && !error && <Loader size="sm" />}
      {tokens?.length === 0 && <Text c="dimmed">発行した API トークンはありません。</Text>}
      {tokens?.map((t) => (
        <Card key={t.id} withBorder padding="sm" data-testid="token">
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                {t.name}
              </Text>
              <Text size="sm">発行 {formatDateTime(t.createdAt)}</Text>
              <Text size="sm" c="dimmed">
                最後に使った日時 {t.lastUsedAt ? formatDateTime(t.lastUsedAt) : "未使用"}
              </Text>
            </Stack>
            <Button size="compact-sm" color="red" variant="default" onClick={() => revoke(t)} aria-label={joinName(t.name, "を失効")}>
              失効
            </Button>
          </Group>
        </Card>
      ))}
    </Stack>
  );
}
