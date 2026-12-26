import { Alert, Anchor, Stack, Text } from "@mantine/core";
import { secretLabels, type SettingsView } from "./settingsApi";

// どのページの上部にも出す帯。直るまで出し続ける（直ったかは GET /api/settings が決める）。
//   - 保存先が決まっていない: 録音だけが待たされている
//   - 復号できない秘密がある: 鍵のファイルが無い・合わない。入れ直すまで未設定として扱われる
//   - バックアップの取る先（backup_dir）が空: 自動のバックアップが止まっている
export function SettingsBanners({ view, onOpenSettings }: { view: SettingsView | null; onOpenSettings: () => void }) {
  if (!view) return null;
  const backupOff = view.settings.backup_dir === "";
  if (view.library_set && view.unreadable_secrets.length === 0 && !backupOff) return null;
  return (
    <Stack gap="xs" mb="md" data-testid="settings-banners">
      {!view.library_set && (
        <Alert color="orange" title="保存先が未設定です" role="status">
          <Text size="sm">
            保存先が決まっていないため、録音を待っています。番組表の同期と番組の操作は使えます。{" "}
            <Anchor component="button" type="button" size="sm" onClick={onOpenSettings}>
              設定を開く
            </Anchor>
          </Text>
        </Alert>
      )}
      {view.unreadable_secrets.length > 0 && (
        <Alert color="orange" title="保存済みの認証情報を入力し直してください" role="status">
          <Text size="sm">
            次の認証情報を復号できないため、未設定として扱っています:{" "}
            {view.unreadable_secrets.map((n) => secretLabels[n] ?? n).join("、")}。{" "}
            <Anchor component="button" type="button" size="sm" onClick={onOpenSettings}>
              設定を開く
            </Anchor>
          </Text>
        </Alert>
      )}
      {backupOff && (
        <Alert color="orange" title="自動のバックアップが止まっています" role="status">
          <Text size="sm">
            バックアップを取る先が決まっていないため、自動では取っていません。DB を失うと元に戻せません。{" "}
            <Anchor component="button" type="button" size="sm" onClick={onOpenSettings}>
              設定を開く
            </Anchor>
          </Text>
        </Alert>
      )}
    </Stack>
  );
}
