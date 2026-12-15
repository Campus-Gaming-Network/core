package teams

import (
	"database/sql"
)

type teamScanner interface {
	Scan(dest ...any) error
}

func scanTeam(scanner teamScanner) (Team, error) {
	var team Team
	var schoolID sql.NullString
	var schoolName sql.NullString
	var schoolSlug sql.NullString
	var schoolCity sql.NullString
	var schoolState sql.NullString
	var gameIDs []string
	var gameNames []string
	var gameSlugs []string
	var gameCovers []bool

	err := scanner.Scan(
		&team.ID,
		&team.CreatedAt,
		&team.Name,
		&team.Slug,
		&team.Description,
		&team.OwnerUserID,
		&team.MemberCount,
		&schoolID,
		&schoolName,
		&schoolSlug,
		&schoolCity,
		&schoolState,
		&gameIDs,
		&gameNames,
		&gameSlugs,
		&gameCovers,
	)
	if err != nil {
		return Team{}, err
	}

	if schoolID.Valid {
		team.School = &SchoolSummary{
			ID:    schoolID.String,
			Name:  schoolName.String,
			Slug:  schoolSlug.String,
			City:  schoolCity.String,
			State: schoolState.String,
		}
	}

	team.Games = make([]GameSummary, 0, len(gameIDs))
	for index := range gameIDs {
		team.Games = append(team.Games, GameSummary{
			ID:       gameIDs[index],
			Name:     gameNames[index],
			Slug:     gameSlugs[index],
			HasCover: gameCovers[index],
		})
	}

	return team, nil
}

func scanTeamWithRole(scanner teamScanner) (Team, error) {
	var role string
	var team Team
	var schoolID sql.NullString
	var schoolName sql.NullString
	var schoolSlug sql.NullString
	var schoolCity sql.NullString
	var schoolState sql.NullString
	var gameIDs []string
	var gameNames []string
	var gameSlugs []string
	var gameCovers []bool

	err := scanner.Scan(
		&team.ID,
		&team.CreatedAt,
		&team.Name,
		&team.Slug,
		&team.Description,
		&team.OwnerUserID,
		&team.MemberCount,
		&schoolID,
		&schoolName,
		&schoolSlug,
		&schoolCity,
		&schoolState,
		&gameIDs,
		&gameNames,
		&gameSlugs,
		&gameCovers,
		&role,
	)
	if err != nil {
		return Team{}, err
	}

	if schoolID.Valid {
		team.School = &SchoolSummary{
			ID:    schoolID.String,
			Name:  schoolName.String,
			Slug:  schoolSlug.String,
			City:  schoolCity.String,
			State: schoolState.String,
		}
	}

	team.Games = make([]GameSummary, 0, len(gameIDs))
	for index := range gameIDs {
		team.Games = append(team.Games, GameSummary{
			ID:       gameIDs[index],
			Name:     gameNames[index],
			Slug:     gameSlugs[index],
			HasCover: gameCovers[index],
		})
	}
	if role != "" {
		team.ViewerRole = &role
	}

	return team, nil
}

func teamSelectSQL(whereClause string, tailClause string) string {
	return `
		SELECT t.id::text, t.created_at, t.name, t.slug, t.description, t.owner_user_id::text,
		       COALESCE(member_counts.member_count, 0)::int,
		       s.id::text, s.name, s.slug, COALESCE(s.city, ''), COALESCE(s.state, ''),
		       COALESCE(
		           array_agg(g.id::text ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.name ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.slug ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.is_active AND EXISTS(SELECT 1 FROM game_covers gc WHERE gc.game_id = g.id)
		                     ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::boolean[]
		       )
		FROM teams t
		LEFT JOIN schools s ON s.id = t.school_id
		LEFT JOIN team_games tg ON tg.team_id = t.id
		LEFT JOIN games g ON g.id = tg.game_id AND g.deleted_at IS NULL
		LEFT JOIN LATERAL (
			SELECT COUNT(*) AS member_count
			FROM team_members m
			WHERE m.team_id = t.id
			  AND m.deleted_at IS NULL
		) member_counts ON TRUE
		WHERE ` + whereClause + `
		GROUP BY t.id, t.created_at, t.name, t.slug, t.description, t.owner_user_id,
		         s.id, s.name, s.slug, s.city, s.state, member_counts.member_count
	` + tailClause
}

func teamSelectForUserSQL(whereClause string, tailClause string) string {
	return `
		SELECT t.id::text, t.created_at, t.name, t.slug, t.description, t.owner_user_id::text,
		       COALESCE(member_counts.member_count, 0)::int,
		       s.id::text, s.name, s.slug, COALESCE(s.city, ''), COALESCE(s.state, ''),
		       COALESCE(
		           array_agg(g.id::text ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.name ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.slug ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.is_active AND EXISTS(SELECT 1 FROM game_covers gc WHERE gc.game_id = g.id)
		                     ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::boolean[]
		       ),
		       viewer_membership.role
		FROM team_members viewer_membership
		JOIN teams t ON t.id = viewer_membership.team_id
		LEFT JOIN schools s ON s.id = t.school_id
		LEFT JOIN team_games tg ON tg.team_id = t.id
		LEFT JOIN games g ON g.id = tg.game_id AND g.deleted_at IS NULL
		LEFT JOIN LATERAL (
			SELECT COUNT(*) AS member_count
			FROM team_members m
			WHERE m.team_id = t.id
			  AND m.deleted_at IS NULL
		) member_counts ON TRUE
		WHERE ` + whereClause + `
		GROUP BY t.id, t.created_at, t.name, t.slug, t.description, t.owner_user_id,
		         s.id, s.name, s.slug, s.city, s.state, member_counts.member_count,
		         viewer_membership.role, viewer_membership.created_at
	` + tailClause
}
