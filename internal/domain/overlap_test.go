package domain

import (
	"testing"
	"time"
)

func TestWeeklyOverlaps(t *testing.T) {
	today := NewBroadcastDay(2026, 12, 1)
	day := func(m time.Month, d int) BroadcastDay { return NewBroadcastDay(2026, m, d) }
	base := NewWeekly("TBS", time.Thursday, Clock{})
	tests := []struct {
		name string
		a, b Weekly
		want bool
	}{
		{"どちらも期限なし", base, base, true},
		{"A の終了日が 12/24、B の開始日が 12/31", base.WithUntil(day(12, 24)), base.WithFrom(day(12, 31)), false},
		{"A の終了日が 12/24、B の開始日が 12/24（両端を含む）", base.WithUntil(day(12, 24)), base.WithFrom(day(12, 24)), true},
		{"A の終了日が今日より前で、B に開始日が無い", base.WithUntil(day(11, 30)), base, false},
		{"終了日が今日より前で開始日の無い予約は、開始日のある期限なしの予約とも重ならない", base.WithUntil(day(11, 30)), base.WithFrom(day(11, 1)), false},
		{"A の終了日が今日で、B に開始日が無い", base.WithUntil(day(12, 1)), base, true},
		{"過ぎた期間どうしでも、開始日があれば期間で比べる", base.WithFrom(day(11, 1)).WithUntil(day(11, 30)), base.WithFrom(day(11, 30)), true},
		{"局が違う", base, NewWeekly("LFR", time.Thursday, Clock{}), false},
		{"曜日が違う", base, NewWeekly("TBS", time.Friday, Clock{}), false},
		{"開始時刻が違う", base, NewWeekly("TBS", time.Thursday, Clock{Minute: 30}), false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			for _, p := range [][2]Weekly{{tt.a, tt.b}, {tt.b, tt.a}} {
				if got := p[0].Overlaps(p[1], today); got != tt.want {
					t.Errorf("%+v と %+v: %v, want %v", p[0], p[1], got, tt.want)
				}
			}
		})
	}
}
