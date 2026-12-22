package app

import (
	"errors"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/t-seki/rajikura/internal/config"
	"github.com/t-seki/rajikura/internal/domain"
	"github.com/t-seki/rajikura/internal/library"
	"github.com/t-seki/rajikura/internal/notify"
	"github.com/t-seki/rajikura/internal/radiko"
	"github.com/t-seki/rajikura/internal/secret"
)

// useMember は、偽の radiko を使う radiko.Client を会員（ログイン情報あり）にし、ログインの結果をサービスの異常につなぐ（cmd と同じ）。
func (e *env) useMember(areaFree bool) *radiko.Client {
	e.t.Helper()
	c := e.app.Fetcher.(*radiko.Client)
	c.Account = func() (radiko.Account, bool) {
		return radiko.Account{Mail: "me@example.com", Password: "pass", AreaFree: areaFree}, true
	}
	c.OnLogin = e.app.LoginResult
	// LoginResult は、結果が届いた時点の会員種別が非会員なら始まりを書かないので、会員にしておく。
	e.app.Membership = domain.MembershipTimeFree30
	if areaFree {
		e.app.Membership = domain.MembershipAreaFree
	}
	return c
}

// radiko がログインを拒んだら、非会員として認証して録り続け、サービスの異常（radiko のログインの失敗）の始まりを書く。
// ログインが通ったら（保存してセッションを捨てた後）、復旧を書く。
func TestLoginRejectedRecordsAsFreeAndNotifies(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	c := e.useMember(true)
	e.fake.set(func(f *fakeRadiko) { f.loginReject = true })
	if err := e.app.Startup(e.ctx); err != nil {
		t.Fatal(err)
	}
	if !e.runDue() {
		t.Fatal("実行されない")
	}
	e.checkNotifications()
	got := d.take()
	if len(got) != 2 || !strings.Contains(got[0], "【radiko のログインの失敗】") || !strings.Contains(got[0], "拒みました") ||
		!strings.Contains(got[1], "【録音済み】") {
		t.Fatalf("通知 = %q", got)
	}
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || !ongoing {
		t.Fatalf("radiko のログインの失敗が続いていない: %v, %v", ongoing, err)
	}
	// 続いている間は書かず、ログインし直さない（非会員として録る）。
	if !e.runDue() {
		t.Fatal("2 件目が実行されない")
	}
	e.checkNotifications()
	d.expectOne(t, "【録音済み】")
	e.fake.set(func(f *fakeRadiko) {
		if f.logins != 1 || len(f.authSessions) == 0 || f.authSessions[len(f.authSessions)-1] != "" {
			t.Errorf("logins = %d, auth2 sessions = %q; want one rejected login and non-member auth", f.logins, f.authSessions)
		}
		f.loginReject = false
	})

	// 保存したら（セッションを捨てる）、次の認証でログインし直し、通ったら復旧を書く。
	c.ResetLogin()
	if _, err := c.Authenticate(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.checkNotifications()
	d.expectOne(t, "【復旧】", "radiko のログイン")
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || ongoing {
		t.Fatalf("ongoing = %v, %v", ongoing, err)
	}
}

// ログインの応答のエリアフリーの値が、選んだ会員種別と食い違うときも、radiko のログインの失敗として知らせる。
func TestLoginAreaFreeMismatchNotifies(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	c := e.useMember(true)
	e.fake.set(func(f *fakeRadiko) { f.loginAreaFree = "0" })
	tok, err := c.Authenticate(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if tok.Session != "sess1" || tok.AreaFree {
		t.Fatalf("token = %+v", tok)
	}
	e.checkNotifications()
	if got := d.expectOne(t, "【radiko のログインの失敗】", "選んだ会員種別「エリアフリー」と一致しません"); strings.Contains(got, "areafree") {
		t.Errorf("通知に内部の値が出ている: %q", got)
	}
	// ネットワークの失敗ではない、通ったログインは続けて書かない。食い違いが無くなったら復旧。
	e.fake.set(func(f *fakeRadiko) { f.loginAreaFree = "1" })
	c.ResetLogin()
	if _, err := c.Authenticate(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.checkNotifications()
	d.expectOne(t, "【復旧】")
}

// radiko のログインの失敗が続いている間に会員種別を非会員にして保存したら、radiko のログインを止めたことを復旧として閉じる。
// 会員（areafree）のまま、会員種別を書かずにほかの設定を保存しても閉じない。異常が続いていなければ、非会員にしても書かない。
func TestSettingsAppliedFreeClosesLoginAnomaly(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	s := &Settings{Store: e.store, Secrets: secret.Load(filepath.Join(t.TempDir(), config.KeyFile)), Log: e.app.log(),
		Build: func(c config.Config) Runtime {
			return Runtime{Config: c, Media: e.media, Preset: library.Jellyfin{}, Notifier: e.app.Notifier}
		}}
	if err := s.Load(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.app.Live = s.Runtime
	s.OnApply = e.app.SettingsApplied
	c := e.app.Fetcher.(*radiko.Client)
	c.Account = s.RadikoAccount
	c.OnLogin = e.app.LoginResult
	e.fake.set(func(f *fakeRadiko) { f.loginReject = true })

	// 異常が続いていないときに非会員を保存しても、復旧は書かない。
	freeM := string(domain.MembershipFree)
	if _, err := s.Apply(e.ctx, config.Patch{Membership: &freeM}); err != nil {
		t.Fatal(err)
	}
	e.checkNotifications()
	d.expectNone(t)

	mail, pass, m := "me@example.com", "pass", string(domain.MembershipAreaFree)
	if _, err := s.Apply(e.ctx, config.Patch{Membership: &m, Radiko: &config.RadikoPatch{Mail: &mail, Password: &pass}}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Authenticate(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.checkNotifications()
	d.expectOne(t, "【radiko のログインの失敗】")

	// 会員種別を書かずに、ほかの設定だけを保存しても閉じない（会員種別は areafree のまま）。
	keep := 5
	if _, err := s.Apply(e.ctx, config.Patch{KeywordMaxPending: &keep}); err != nil {
		t.Fatal(err)
	}
	e.checkNotifications()
	d.expectNone(t)

	if _, err := s.Apply(e.ctx, config.Patch{Membership: &freeM}); err != nil {
		t.Fatal(err)
	}
	e.checkNotifications()
	d.expectOne(t, "【復旧】", "非会員")
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || ongoing {
		t.Fatalf("ongoing = %v, %v", ongoing, err)
	}
}

// radiko のログインの要求の間に会員種別を非会員にして保存したら、後から届いた拒否・食い違いの結果では始まりを書かない。
// 会員のままなら書く。
func TestLoginResultAfterSwitchingToFree(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	m := domain.MembershipFree
	e.app.Live = func() Runtime { return Runtime{Config: config.Config{Membership: m}, Notifier: e.app.Notifier} }
	rejected := radiko.LoginEvent{Err: radiko.ErrLoginRejected}
	mismatch := radiko.LoginEvent{Mismatch: true, AreaFreeValue: "0"}
	e.app.LoginResult(rejected)
	e.app.LoginResult(mismatch)
	e.checkNotifications()
	d.expectNone(t)
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || ongoing {
		t.Fatalf("ongoing = %v, %v; want no anomaly for free", ongoing, err)
	}
	m = domain.MembershipAreaFree
	e.app.LoginResult(rejected)
	e.checkNotifications()
	d.expectOne(t, "【radiko のログインの失敗】")
}

// 番組表の tsplus_in_ng を放送回に渡し、0 でなければタイムフリー30・ダブルプランでも録音期限が 7 日になる。
func TestToAiringsTSPlusInNG(t *testing.T) {
	as := toAirings([]radiko.Program{
		{StationID: "TBS", Start: jst(2026, 10, 5, 10, 0), End: jst(2026, 10, 5, 11, 0), TSInNG: "0", TSPlusInNG: "1"},
		{StationID: "TBS", Start: jst(2026, 10, 5, 11, 0), End: jst(2026, 10, 5, 12, 0), TSInNG: "0", TSPlusInNG: "0"},
	})
	if as[0].TimeFree.PlusInNG != 1 || as[1].TimeFree.PlusInNG != 0 {
		t.Fatalf("airings = %+v", as)
	}
	for _, m := range []domain.Membership{domain.MembershipTimeFree30, domain.MembershipDouble} {
		if got, want := domain.AiringDeadline(as[0], m), jst(2026, 10, 13, 5, 0); !got.Equal(want) {
			t.Errorf("%s: tsplus_in_ng の放送回の録音期限 = %v, want %v（7 日）", m, got, want)
		}
		if got, want := domain.AiringDeadline(as[1], m), jst(2026, 11, 5, 5, 0); !got.Equal(want) {
			t.Errorf("%s: 録音期限 = %v, want %v（30 日）", m, got, want)
		}
	}
}

// 会員種別を保存したら再起動なしで効き、まだ終わっていないジョブの録音期限が付け直され、radiko のログインのセッションを捨てる。
func TestSettingsAppliedMembership(t *testing.T) {
	e := newFlowEnv(t)
	s := &Settings{Store: e.store, Secrets: secret.Load(filepath.Join(t.TempDir(), config.KeyFile)), Log: e.app.log(),
		Build: func(c config.Config) Runtime { return Runtime{Config: c, Media: e.media, Preset: library.Jellyfin{}} }}
	if err := s.Load(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.app.Live = s.Runtime
	s.OnApply = e.app.SettingsApplied
	c := e.app.Fetcher.(*radiko.Client)
	c.Account = s.RadikoAccount
	if err := e.app.Startup(e.ctx); err != nil {
		t.Fatal(err)
	}
	j := e.job(flatShow.Name)
	free := domain.JobDeadline(j.Airings, domain.MembershipFree)
	if !j.Deadline.Equal(free) {
		t.Fatalf("deadline = %v, want %v", j.Deadline, free)
	}
	// 非会員: ログインしない。
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "" {
		t.Fatalf("token = %+v, %v", tok, err)
	}

	mail, pass, m := "me@example.com", "pass", string(domain.MembershipTimeFree30)
	if _, err := s.Apply(e.ctx, config.Patch{Membership: &m, Radiko: &config.RadikoPatch{Mail: &mail, Password: &pass}}); err != nil {
		t.Fatal(err)
	}
	if got := e.app.membership(); got != domain.MembershipTimeFree30 {
		t.Fatalf("membership = %s, want timefree30（保存したらすぐ効く）", got)
	}
	// 録音期限の付け直しは展開役が行う（保存は待たない）。
	e.expandPending()
	thirty := domain.JobDeadline(j.Airings, domain.MembershipTimeFree30)
	if j := e.job(flatShow.Name); !j.Deadline.Equal(thirty) || thirty.Equal(free) {
		t.Fatalf("deadline = %v, want %v（30 日に付け直す）", j.Deadline, thirty)
	}
	// 会員: 次の認証でログインする。
	tok, err := c.Authenticate(e.ctx)
	if err != nil || tok.Session != "sess1" {
		t.Fatalf("token = %+v, %v", tok, err)
	}
	// ログイン情報を保存したらセッションを捨て、次の認証でログインし直す。
	pass2 := "pass2"
	if _, err := s.Apply(e.ctx, config.Patch{Radiko: &config.RadikoPatch{Password: &pass2}}); err != nil {
		t.Fatal(err)
	}
	e.expandPending()
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "sess2" {
		t.Fatalf("token = %+v, %v; want a new session", tok, err)
	}
	if j := e.job(flatShow.Name); !j.Deadline.Equal(thirty) {
		t.Fatalf("会員種別を変えない保存で、録音期限が変わった: %v", j.Deadline)
	}

	// 非会員に戻すと、7 日に戻り、ログインしない。
	freeM := string(domain.MembershipFree)
	if _, err := s.Apply(e.ctx, config.Patch{Membership: &freeM}); err != nil {
		t.Fatal(err)
	}
	e.expandPending()
	if j := e.job(flatShow.Name); !j.Deadline.Equal(free) {
		t.Fatalf("deadline = %v, want %v", j.Deadline, free)
	}
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "" {
		t.Fatalf("token = %+v, %v; want a non-member token", tok, err)
	}
	e.fake.set(func(f *fakeRadiko) {
		if f.logins != 2 {
			t.Errorf("logins = %d, want 2", f.logins)
		}
	})
}

// useSettingsLogin は、設定（Settings）を偽の radiko を使う radiko.Client につなぐ（cmd と同じ。保存の前に radiko のログインを試す）。
// 会員種別をエリアフリーにし、ログイン情報（me@example.com / pass）を保存してから返す（保存の時点のログインは通る）。
func (e *env) useSettingsLogin() (*Settings, *radiko.Client) {
	e.t.Helper()
	s := &Settings{Store: e.store, Secrets: secret.Load(filepath.Join(e.t.TempDir(), config.KeyFile)), Log: e.app.log(),
		Build: func(c config.Config) Runtime {
			return Runtime{Config: c, Media: e.media, Preset: library.Jellyfin{}, Notifier: e.app.Notifier}
		}}
	if err := s.Load(e.ctx); err != nil {
		e.t.Fatal(err)
	}
	e.app.Live = s.Runtime
	s.OnApply = e.app.SettingsApplied
	c := e.app.Fetcher.(*radiko.Client)
	c.Account = s.RadikoAccount
	c.OnLogin = e.app.LoginResult
	s.Login = c
	mail, pass, m := "me@example.com", "pass", string(domain.MembershipAreaFree)
	r, err := s.Save(e.ctx, config.Patch{Membership: &m, Radiko: &config.RadikoPatch{Mail: &mail, Password: &pass}})
	if err != nil || r.RadikoLogin != RadikoLoginOK {
		e.t.Fatalf("save = %+v, %v", r.RadikoLogin, err)
	}
	return s, c
}

// storedSettings は DB にある設定の本文と、暗号化した秘密の名前（名前の順）。
func (e *env) storedSettings() string {
	e.t.Helper()
	body, sealed, err := e.store.Settings(e.ctx)
	if err != nil {
		e.t.Fatal(err)
	}
	names := make([]string, 0, len(sealed))
	for name, b := range sealed {
		names = append(names, name+"="+string(b))
	}
	slices.Sort(names)
	return body + "\n" + strings.Join(names, "\n")
}

// 保存の時点の radiko のログインが通ったら、そのセッションを持たせ、次の認証ではログインし直さない（ADR 0034）。
func TestSaveLoginAdoptsSession(t *testing.T) {
	e := newFlowEnv(t)
	_, c := e.useSettingsLogin()
	tok, err := c.Authenticate(e.ctx)
	if err != nil || tok.Session != "sess1" || !tok.AreaFree {
		t.Fatalf("token = %+v, %v; want the session from saving", tok, err)
	}
	e.fake.set(func(f *fakeRadiko) {
		if f.logins != 1 {
			t.Errorf("logins = %d, want 1（保存の時点の 1 回だけ）", f.logins)
		}
	})
}

// radiko が保存の時点のログインを拒んだら、保存を断る（400 の *InvalidSettingsError）。DB・写し・持っているセッションを変えず、
// サービスの異常も書かない。
func TestSaveLoginRejectedKeepsEverything(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	s, c := e.useSettingsLogin()
	e.checkNotifications()
	d.take() // 保存の時点で通った復旧などは見ない
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "sess1" {
		t.Fatalf("token = %+v, %v", tok, err)
	}
	before, beforeDB := s.Current(), e.storedSettings()
	e.fake.set(func(f *fakeRadiko) { f.loginReject = true })
	pass := "wrong"
	keep := 7
	_, err := s.Save(e.ctx, config.Patch{KeywordMaxPending: &keep, Radiko: &config.RadikoPatch{Password: &pass}})
	var invalid *InvalidSettingsError
	if !errors.As(err, &invalid) || !strings.Contains(err.Error(), "拒んだ") {
		t.Fatalf("err = %v, want *InvalidSettingsError about the rejected login", err)
	}
	if got := s.Current(); got.RadikoPassword != before.RadikoPassword || got.KeywordMaxPending != before.KeywordMaxPending {
		t.Fatalf("写しが変わった: password changed = %v, keyword_max_pending = %d", got.RadikoPassword != before.RadikoPassword, got.KeywordMaxPending)
	}
	if got := e.storedSettings(); got != beforeDB {
		t.Fatalf("DB の設定が変わった")
	}
	// 持っているセッションはそのまま（ログインし直さない）。
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "sess1" {
		t.Fatalf("token = %+v, %v; want the kept session", tok, err)
	}
	e.fake.set(func(f *fakeRadiko) {
		if f.logins != 2 {
			t.Errorf("logins = %d, want 2（最初の保存と、断った保存の 2 回）", f.logins)
		}
	})
	e.checkNotifications()
	d.expectNone(t)
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || ongoing {
		t.Fatalf("ongoing = %v, %v; want no anomaly", ongoing, err)
	}
}

// radiko のログインの失敗が続き、拒まれた印が立っている間に、拒まれるログイン情報を保存しても、印と異常はそのまま
// （ログインし直さず、復旧も書かない）。
func TestSaveLoginRejectedKeepsRejectedMarkAndAnomaly(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	s, c := e.useSettingsLogin()
	// セッションを捨て（保存の時点の試しを使わない保存の代わり）、次の認証で拒まれて異常が始まる。
	c.ResetLogin()
	e.fake.set(func(f *fakeRadiko) { f.loginReject = true })
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "" {
		t.Fatalf("token = %+v, %v; want a non-member token", tok, err)
	}
	e.checkNotifications()
	d.take()
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || !ongoing {
		t.Fatalf("ongoing = %v, %v; want the login anomaly", ongoing, err)
	}
	pass := "wrong"
	var invalid *InvalidSettingsError
	if _, err := s.Save(e.ctx, config.Patch{Radiko: &config.RadikoPatch{Password: &pass}}); !errors.As(err, &invalid) {
		t.Fatalf("err = %v, want *InvalidSettingsError", err)
	}
	// 拒まれた印は残る（ログインし直さない）。
	e.fake.set(func(f *fakeRadiko) { f.loginReject = false })
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "" {
		t.Fatalf("token = %+v, %v; want the rejected mark kept", tok, err)
	}
	e.fake.set(func(f *fakeRadiko) {
		if f.logins != 3 {
			t.Errorf("logins = %d, want 3（最初の保存・拒まれた認証・断った保存）", f.logins)
		}
	})
	e.checkNotifications()
	d.expectNone(t)
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || !ongoing {
		t.Fatalf("ongoing = %v, %v; want the anomaly kept", ongoing, err)
	}
	// 正しいログイン情報を保存したら、保存の時点で通り、異常の復旧を書く。
	pass = "pass"
	if r, err := s.Save(e.ctx, config.Patch{Radiko: &config.RadikoPatch{Password: &pass}}); err != nil || r.RadikoLogin != RadikoLoginOK {
		t.Fatalf("save = %+v, %v", r, err)
	}
	e.checkNotifications()
	d.expectOne(t, "【復旧】", "radiko のログイン")
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "sess4" {
		t.Fatalf("token = %+v, %v; want the session from saving", tok, err)
	}
}

// 保存の時点の radiko のログインが 5xx なら、保存して unchecked を返し、次の認証で radiko のログインをし直す。
func TestSaveLoginServerErrorSavesUnchecked(t *testing.T) {
	e := newFlowEnv(t)
	s, c := e.useSettingsLogin()
	e.fake.set(func(f *fakeRadiko) { f.loginStatus = http.StatusServiceUnavailable })
	pass := "pass2"
	r, err := s.Save(e.ctx, config.Patch{Radiko: &config.RadikoPatch{Password: &pass}})
	if err != nil || r.RadikoLogin != RadikoLoginUnchecked {
		t.Fatalf("save = %+v, %v; want unchecked", r.RadikoLogin, err)
	}
	if s.Current().RadikoPassword != "pass2" {
		t.Fatal("保存していない")
	}
	e.fake.set(func(f *fakeRadiko) { f.loginStatus = 0 })
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "sess3" {
		t.Fatalf("token = %+v, %v; want a new login after the save", tok, err)
	}
	if ongoing, err := e.store.AnomalyOngoing(e.ctx, notify.KindLogin); err != nil || ongoing {
		t.Fatalf("ongoing = %v, %v", ongoing, err)
	}
}

// 保存の時点の radiko のログインが通ったが、エリアフリーの値が食い違うなら、保存して mismatch を返し、異常を書き、セッションを持たせる。
func TestSaveLoginMismatchSavesAndNotifies(t *testing.T) {
	e := newFlowEnv(t)
	d := e.useDiscord()
	s, c := e.useSettingsLogin()
	e.checkNotifications()
	d.take()
	e.fake.set(func(f *fakeRadiko) { f.loginAreaFree = "0" })
	pass := "pass2"
	r, err := s.Save(e.ctx, config.Patch{Radiko: &config.RadikoPatch{Password: &pass}})
	if err != nil || r.RadikoLogin != RadikoLoginMismatch {
		t.Fatalf("save = %+v, %v; want mismatch", r.RadikoLogin, err)
	}
	e.checkNotifications()
	if got := d.expectOne(t, "【radiko のログインの失敗】", "選んだ会員種別「エリアフリー」と一致しません"); strings.Contains(got, "areafree") {
		t.Errorf("通知に内部の値が出ている: %q", got)
	}
	if tok, err := c.Authenticate(e.ctx); err != nil || tok.Session != "sess2" {
		t.Fatalf("token = %+v, %v; want the session from saving", tok, err)
	}
}

// 試さない保存: 非会員にする保存、ほかの設定だけの保存、Login が nil の Settings。
func TestSaveWithoutLoginTry(t *testing.T) {
	e := newFlowEnv(t)
	s, _ := e.useSettingsLogin()
	keep := 5
	if r, err := s.Save(e.ctx, config.Patch{KeywordMaxPending: &keep}); err != nil || r.RadikoLogin != "" {
		t.Fatalf("save = %+v, %v", r, err)
	}
	freeM := string(domain.MembershipFree)
	if r, err := s.Save(e.ctx, config.Patch{Membership: &freeM}); err != nil || r.RadikoLogin != "" {
		t.Fatalf("save = %+v, %v", r, err)
	}
	e.fake.set(func(f *fakeRadiko) {
		if f.logins != 1 {
			t.Errorf("logins = %d, want 1（最初の保存だけ）", f.logins)
		}
	})
}
