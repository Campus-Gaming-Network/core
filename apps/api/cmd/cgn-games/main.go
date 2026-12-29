// Command cgn-games runs or previews the weekly import of popular IGDB games
// that the API otherwise starts itself.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"text/tabwriter"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/config"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/db"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/games"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/igdb"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/redact"
)

func main() {
	logger := redact.NewLogger(os.Stderr)
	slog.SetDefault(logger)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Stdout, logger); err != nil {
		fmt.Fprintln(os.Stderr, "cgn-games:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, stdout io.Writer, logger *slog.Logger) error {
	if len(args) == 0 || args[0] != "import" {
		return errors.New("usage: cgn-games import [-dry-run]")
	}
	flags := flag.NewFlagSet("import", flag.ContinueOnError)
	dryRun := flags.Bool("dry-run", false, "print what an import would add and leave out, and store nothing")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if !cfg.IGDBConfigured() {
		return errors.New("IGDB_CLIENT_ID and IGDB_CLIENT_SECRET must be set")
	}
	database, err := db.Open(ctx, cfg.DatabaseURL, db.Options{MaxConns: cfg.DBMaxConns})
	if err != nil {
		return err
	}
	defer database.Close()
	importer := games.NewImporter(games.NewPostgresRepository(database), igdb.NewClient(igdb.Config{
		ClientID: cfg.IGDBClientID, ClientSecret: cfg.IGDBClientSecret,
		APIURL: cfg.IGDBAPIURL, TokenURL: cfg.IGDBTokenURL, ImageURL: cfg.IGDBImageURL,
	}), logger)

	if *dryRun {
		candidates, err := importer.Plan(ctx)
		if err != nil {
			return err
		}
		return printPlan(stdout, candidates)
	}
	result, ran, err := importer.Run(ctx)
	if err != nil {
		return err
	}
	if !ran {
		fmt.Fprintln(stdout, "No import is due.")
		return nil
	}
	fmt.Fprintf(stdout, "Added %d games and left out %d.\n", result.Added, result.Skipped)
	return nil
}

func printPlan(stdout io.Writer, candidates []games.ImportCandidate) error {
	table := tabwriter.NewWriter(stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(table, "RANK\tIGDB ID\tGAME\tRESULT")
	added := 0
	for _, candidate := range candidates {
		outcome := string(candidate.Skip)
		if outcome == "" {
			outcome = "add"
			added++
		}
		fmt.Fprintf(table, "%d\t%d\t%s\t%s\n", candidate.Rank, candidate.ID, candidate.Name, outcome)
	}
	fmt.Fprintf(table, "\nWould add %d of %d games.\n", added, len(candidates))
	return table.Flush()
}
