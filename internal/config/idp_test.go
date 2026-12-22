package config

import "testing"

func TestNormalizeIdP(t *testing.T) {
	got, err := NormalizeIdP(IdP{Issuer: " https://idp.example/ ", ClientID: " rajikura ", WebURL: "https://rajikura.example:8443/"})
	if err != nil {
		t.Fatal(err)
	}
	want := IdP{Issuer: "https://idp.example/", ClientID: "rajikura", WebURL: "https://rajikura.example:8443"}
	if got != want {
		t.Errorf("got %+v、want %+v", got, want)
	}
	if got.RedirectURL() != "https://rajikura.example:8443/api/idp/callback" || got.WebHost() != "rajikura.example:8443" ||
		got.IssuerHostname() != "idp.example" {
		t.Errorf("RedirectURL %q WebHost %q IssuerHostname %q", got.RedirectURL(), got.WebHost(), got.IssuerHostname())
	}
	if empty, err := NormalizeIdP(IdP{}); err != nil || empty.Configured() || empty.RedirectURL() != "" {
		t.Errorf("空 = %+v, %v", empty, err)
	}
	for _, p := range []IdP{
		{Issuer: "https://idp.example", ClientID: "a"},
		{Issuer: "idp.example", ClientID: "a", WebURL: "https://r.example"},
		{Issuer: "https://idp.example", ClientID: "a", WebURL: "https://r.example/ui"},
		{Issuer: "https://idp.example?x=1", ClientID: "a", WebURL: "https://r.example"},
		{Issuer: "https://idp.example", ClientID: "a", WebURL: "https://u:p@r.example"},
		{Issuer: "https://idp.example", ClientID: "a", WebURL: "https://r.example#x"},
		{Issuer: "https://", ClientID: "a", WebURL: "https://r.example"},
	} {
		if _, err := NormalizeIdP(p); err == nil {
			t.Errorf("%+v を受け付けた", p)
		}
	}
}

// Given IdP の設定に誤りがある、When NormalizeIdP を呼ぶ、Then エラー文が全文で一致する。
func TestNormalizeIdPErrorMessages(t *testing.T) {
	ok := func(p IdP) IdP {
		if p.Issuer == "" {
			p.Issuer = "https://idp.example"
		}
		if p.ClientID == "" {
			p.ClientID = "a"
		}
		if p.WebURL == "" {
			p.WebURL = "https://r.example"
		}
		return p
	}
	for _, c := range []struct {
		name string
		in   IdP
		want string
	}{
		{"web_url だけ空", IdP{Issuer: "https://idp.example", ClientID: "a"},
			"IdP の設定には issuer・client_id・web_url がすべて必要です（web_url が未入力です）。"},
		{"複数が空", IdP{Issuer: "https://idp.example"},
			"IdP の設定には issuer・client_id・web_url がすべて必要です（client_id・web_url が未入力です）。"},
		{"web_url にパス", ok(IdP{WebURL: "https://r.example/ui"}),
			`web_url "https://r.example/ui" にパスは書けません。https://rajikura.example のように、scheme と host だけを入力してください。`},
		{"URL として読めない", ok(IdP{Issuer: "http://[::1"}),
			`issuer "http://[::1" は URL として読み取れません。`},
		{"http・https でない", ok(IdP{Issuer: "idp.example"}),
			`issuer "idp.example" は http:// か https:// で始めてください。`},
		{"host が無い", ok(IdP{Issuer: "https://"}),
			`issuer "https://" に host がありません。`},
		{"ユーザー名・パスワード", ok(IdP{WebURL: "https://u:p@r.example"}),
			`web_url "https://u:p@r.example" にユーザー名・パスワードは書けません。`},
		{"? がある", ok(IdP{Issuer: "https://idp.example?x=1"}),
			`issuer "https://idp.example?x=1" に ? や # は書けません。`},
		{"# がある", ok(IdP{WebURL: "https://r.example#x"}),
			`web_url "https://r.example#x" に ? や # は書けません。`},
	} {
		t.Run(c.name, func(t *testing.T) {
			_, err := NormalizeIdP(c.in)
			if err == nil || err.Error() != c.want {
				t.Errorf("got %v\nwant %s", err, c.want)
			}
		})
	}
}
