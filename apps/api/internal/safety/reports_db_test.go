package safety

import (
	"context"
	"errors"
	"testing"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

func TestTeamAndClubReportsAllowOneOpenReportPerReporter(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "safety_reports")

	var reporterID, otherReporterID, teamID, clubID string
	if err := pool.QueryRow(ctx, `
		WITH school AS (INSERT INTO schools (name, slug) VALUES ('Report U', 'report-u') RETURNING id),
		     reporter AS (
		       INSERT INTO users (email, password_hash, name, home_school_id, age_confirmed_at)
		       SELECT 'reporter@example.test', 'hash', 'Reporter', id, NOW() FROM school RETURNING id),
		     other AS (
		       INSERT INTO users (email, password_hash, name, home_school_id, age_confirmed_at)
		       SELECT 'other@example.test', 'hash', 'Other', id, NOW() FROM school RETURNING id),
		     team AS (
		       INSERT INTO teams (owner_user_id, name, slug, password_hash)
		       SELECT id, 'Spam Team', 'spam-team', 'hash' FROM other RETURNING id),
		     club AS (
		       INSERT INTO clubs (school_id, name, slug, type)
		       SELECT id, 'Spam Club', 'spam-club', 'student_club' FROM school RETURNING id),
		     hidden AS (
		       INSERT INTO clubs (school_id, name, slug, type, status)
		       SELECT id, 'Hidden Club', 'hidden-club', 'student_club', 'hidden' FROM school)
		SELECT reporter.id::text, other.id::text, team.id::text, club.id::text FROM reporter, other, team, club
	`).Scan(&reporterID, &otherReporterID, &teamID, &clubID); err != nil {
		t.Fatalf("insert fixtures: %v", err)
	}
	repository := NewPostgresRepository(pool)
	const (
		firstKey  = "00000000-0000-4000-8000-000000000001"
		secondKey = "00000000-0000-4000-8000-000000000002"
		otherKey  = "00000000-0000-4000-8000-000000000003"
		laterKey  = "00000000-0000-4000-8000-000000000004"
		clubKey   = "00000000-0000-4000-8000-000000000005"
		hiddenKey = "00000000-0000-4000-8000-000000000006"
	)

	first, err := repository.ReportTeam(ctx, reporterID, "spam-team", "Offensive name", firstKey)
	if err != nil {
		t.Fatalf("ReportTeam() error = %v", err)
	}
	if want := (Report{ID: first.ID, TargetType: ReportTargetTeam, TargetID: teamID, Status: "open"}); first != want {
		t.Fatalf("ReportTeam() = %+v, want %+v", first, want)
	}

	replayed, err := repository.ReportTeam(ctx, reporterID, "spam-team", "Offensive name", firstKey)
	if err != nil || replayed != first {
		t.Fatalf("replayed ReportTeam() = %+v, %v; want %+v", replayed, err, first)
	}

	if _, err := repository.ReportTeam(ctx, reporterID, "spam-team", "Still offensive", secondKey); !errors.Is(err, ErrReportAlreadyOpen) {
		t.Fatalf("second open ReportTeam() error = %v, want %v", err, ErrReportAlreadyOpen)
	}

	if _, err := repository.ReportTeam(ctx, otherReporterID, "spam-team", "Offensive name", otherKey); err != nil {
		t.Fatalf("ReportTeam() by another reporter error = %v", err)
	}

	if _, err := pool.Exec(ctx, `UPDATE reports SET status = 'resolved' WHERE id = $1::uuid`, first.ID); err != nil {
		t.Fatalf("resolve report: %v", err)
	}
	if _, err := repository.ReportTeam(ctx, reporterID, "spam-team", "It changed its name back", laterKey); err != nil {
		t.Fatalf("ReportTeam() after the first was resolved error = %v", err)
	}

	club, err := repository.ReportClub(ctx, reporterID, "spam-club", "Spam description", clubKey)
	if err != nil {
		t.Fatalf("ReportClub() error = %v", err)
	}
	if want := (Report{ID: club.ID, TargetType: ReportTargetClub, TargetID: clubID, Status: "open"}); club != want {
		t.Fatalf("ReportClub() = %+v, want %+v", club, want)
	}

	if _, err := repository.ReportClub(ctx, reporterID, "hidden-club", "Spam", hiddenKey); !errors.Is(err, ErrReportTargetNotFound) {
		t.Fatalf("ReportClub() on a hidden club error = %v, want %v", err, ErrReportTargetNotFound)
	}
}
