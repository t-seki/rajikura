package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/t-seki/rajikura/internal/domain"
)

func TestWeeklyOverlapRefused(t *testing.T) {
	ctx := context.Background()
	today := domain.NewBroadcastDay(2026, 12, 1)
	weekly := domain.NewWeekly("TBS", time.Thursday, domain.Clock{})
	disabled := func(name string) domain.Show {
		s := domain.NewShow(name, weekly)
		s.Disabled = true
		return s
	}
	refused := func(t *testing.T, err error, with string) {
		t.Helper()
		var overlap *WeeklyOverlapError
		if !errors.As(err, &overlap) {
			t.Fatalf("err = %v, want WeeklyOverlapError", err)
		}
		if overlap.ShowName != with || overlap.Weekly != weekly {
			t.Errorf("overlap = %+v, want %s の %+v", overlap, with, weekly)
		}
	}
	names := func(t *testing.T, s *Store) []string {
		t.Helper()
		shows, err := s.ListShows(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, sh := range shows {
			out = append(out, sh.Name)
		}
		return out
	}

	t.Run("作ると置き換えで断り、何も保存しない", func(t *testing.T) {
		s, _ := openTemp(t)
		if err := s.CreateShow(ctx, domain.NewShow("A", weekly), today); err != nil {
			t.Fatal(err)
		}
		refused(t, s.CreateShow(ctx, domain.NewShow("B", weekly), today), "A")
		if got := names(t, s); len(got) != 1 {
			t.Errorf("番組 = %v", got)
		}
		if err := s.CreateShow(ctx, domain.NewShow("B"), today); err != nil {
			t.Fatal(err)
		}
		refused(t, s.ReplaceShow(ctx, "B", domain.NewShow("C", weekly), today), "A")
		if got := names(t, s); len(got) != 2 || got[1] != "B" {
			t.Errorf("番組 = %v", got)
		}
		if got, _ := s.GetShow(ctx, "B"); len(got.Weekly) != 0 {
			t.Errorf("B の毎週の予約 = %+v", got.Weekly)
		}
	})
	t.Run("同じ番組の置き換え・名前の変更・同じ番組の中の重なりは断らない", func(t *testing.T) {
		s, _ := openTemp(t)
		if err := s.CreateShow(ctx, domain.NewShow("A", weekly, weekly), today); err != nil {
			t.Fatal(err)
		}
		if err := s.ReplaceShow(ctx, "A", domain.NewShow("A", weekly), today); err != nil {
			t.Fatal(err)
		}
		if err := s.ReplaceShow(ctx, "A", domain.NewShow("A2", weekly), today); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("無効な番組とは比べず、無効として保存するときも確かめない", func(t *testing.T) {
		s, _ := openTemp(t)
		if err := s.CreateShow(ctx, disabled("A"), today); err != nil {
			t.Fatal(err)
		}
		if err := s.CreateShow(ctx, domain.NewShow("B", weekly), today); err != nil {
			t.Fatal(err)
		}
		if err := s.CreateShow(ctx, disabled("C"), today); err != nil {
			t.Fatal(err)
		}
		if err := s.ReplaceShow(ctx, "C", disabled("C"), today); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("有効に戻すときに断り、無効のまま残る", func(t *testing.T) {
		s, _ := openTemp(t)
		if err := s.PutShows(ctx, []domain.Show{disabled("A"), domain.NewShow("B", weekly)}); err != nil {
			t.Fatal(err)
		}
		refused(t, s.SetShowEnabled(ctx, "A", true, today), "B")
		if got, _ := s.GetShow(ctx, "A"); !got.Disabled {
			t.Error("A が有効になった")
		}
		if err := s.SetShowEnabled(ctx, "無い", true, today); !errors.Is(err, ErrNotFound) {
			t.Errorf("無い番組: %v", err)
		}
	})
	t.Run("前から重なる番組を有効のまま有効にするのは断らず、無効にもできる", func(t *testing.T) {
		s, _ := openTemp(t)
		if err := s.PutShows(ctx, []domain.Show{domain.NewShow("A", weekly), domain.NewShow("B", weekly)}); err != nil {
			t.Fatal(err)
		}
		if err := s.SetShowEnabled(ctx, "A", true, today); err != nil {
			t.Fatal(err)
		}
		refused(t, s.ReplaceShow(ctx, "A", domain.NewShow("A", weekly), today), "B")
		if err := s.SetShowEnabled(ctx, "A", false, today); err != nil {
			t.Fatal(err)
		}
	})
}
