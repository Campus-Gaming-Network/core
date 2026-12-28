import {
  createFileRoute,
  Link,
  notFound,
  redirect,
} from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent } from "react";
import { Breadcrumbs, BreadcrumbLink } from "../components/breadcrumbs";
import { ButtonLink } from "../components/button-link";
import {
  FieldError,
  FormErrorSummary,
  fieldErrorProps,
  useEnhancedMutation,
} from "../components/enhanced-mutation";
import { FormField } from "../components/form-field";
import { FormSection } from "../components/form-section";
import { GameSelect } from "../components/game-select";
import { PageIntro } from "../components/page-heading";
import { PageNoticeView } from "../components/page-notice-view";
import { PasswordInput } from "../components/password-input";
import { RouteErrorView, RoutePending } from "../components/route-boundaries";
import {
  NoScriptSchoolSearch,
  SchoolSearchSelect,
} from "../components/school-search-select";
import { useUnsavedChangesGuard } from "../components/unsaved-changes";
import {
  catalogGamesFromSummaries,
  mergeGames,
} from "../features/game-picker/game-select-helpers";
import {
  validateEditTeamSearch,
  type GameSummaryDTO,
  type SchoolSummaryDTO,
  type TeamDTO,
} from "../features/team-slice/contracts";
import {
  editTeamHead,
  editTeamNotices,
} from "../features/team-slice/presentation";
import {
  editTeam,
  getEditTeamPage,
  resetTeamPassword,
} from "../features/team-slice/team.functions";
import teamCSS from "../features/team-slice/teams.css?url";
import { ownedSearch } from "../search-params";

const validateSearch = ownedSearch(validateEditTeamSearch, {
  school_q: true,
  team: true,
});

export const Route = createFileRoute("/teams/$slug_/edit")({
  validateSearch,
  loaderDeps: ({ search }) => ({ schoolQuery: search.school_q ?? "" }),
  loader: async ({ context, deps, params }) => {
    const result = await getEditTeamPage({
      data: { slug: params.slug, schoolQuery: deps.schoolQuery },
    });
    if (result.status === "unauthenticated") {
      throw redirect({
        to: "/login",
        search: { next: `/teams/${encodeURIComponent(params.slug)}/edit` },
      });
    }
    if (result.status === "not_found") throw notFound();
    if (result.status === "error")
      throw new Error("Team editing is unavailable");
    return { result, publicOrigin: context.publicOrigin, slug: params.slug };
  },
  staleTime: 0,
  headers: () => ({ "cache-control": "private, no-store", vary: "Cookie" }),
  head: ({ loaderData, params }) => {
    const head = editTeamHead(params.slug, loaderData?.publicOrigin);
    return {
      ...head,
      links: [...head.links, { rel: "stylesheet", href: teamCSS }],
    };
  },
  pendingComponent: () => <RoutePending message="Loading team…" />,
  errorComponent: () => (
    <RouteErrorView
      title="Team unavailable"
      heading="We could not load this team's settings."
    />
  ),
  component: EditTeamPage,
});

function EditTeamPage() {
  const { result, slug } = Route.useLoaderData();
  const search = Route.useSearch();
  if (result.status !== "ready") {
    return (
      <main className="form-page">
        <PageIntro
          title="Only the team's owner can edit it"
          actions={
            <Link
              className="button button--secondary"
              params={{ slug }}
              to="/teams/$slug"
            >
              Back to the team
            </Link>
          }
        />
      </main>
    );
  }
  const { team } = result;
  return (
    <main className="form-page">
      <Breadcrumbs current="Edit">
        <BreadcrumbLink to="/teams/$slug" params={{ slug: team.slug }}>
          {team.name}
        </BreadcrumbLink>
      </Breadcrumbs>
      <div className="form-page__body">
        <PageIntro title={<>Edit {team.name}</>} />
        <PageNoticeView
          notice={search.team ? editTeamNotices[search.team] : undefined}
        />
        <NoScriptSchoolSearch
          action={`/teams/${encodeURIComponent(team.slug)}/edit`}
          query={search.school_q ?? ""}
        />
        <TeamDetailsForm
          games={result.games}
          schoolQuery={search.school_q ?? ""}
          schoolSearchFailed={result.schoolSearchFailed}
          schools={result.schools}
          team={team}
        />
        <JoinPasswordForm slug={team.slug} />
      </div>
    </main>
  );
}

function TeamDetailsForm({
  games,
  schoolQuery,
  schoolSearchFailed,
  schools,
  team,
}: {
  games: GameSummaryDTO[];
  schoolQuery: string;
  schoolSearchFailed: boolean;
  schools: SchoolSummaryDTO[];
  team: TeamDTO;
}) {
  const runEditTeam = useServerFn(editTeam);
  const { formRef, dialog: leaveDialog } = useUnsavedChangesGuard();
  const mutation = useEnhancedMutation(
    "We could not save the team's details. Please try again.",
  );
  const teamGameIDs = new Set(team.games.map((game) => game.id));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await mutation.execute(() => runEditTeam({ data }));
  }

  const gameErrors = mutation.fieldErrors.game_ids;
  const schoolErrors = mutation.fieldErrors.school_id;
  return (
    <>
      <form
        action={editTeam.url}
        className="form-stack sectioned-form sectioned-form--cards"
        method="post"
        onSubmit={submit}
        ref={formRef}
      >
        <input name="slug" type="hidden" value={team.slug} />
        <FormErrorSummary
          fieldErrors={mutation.fieldErrors}
          fieldIds={{
            name: "team-name-error",
            description: "team-description-error",
            school_id: "team-school-error",
            game_ids: "team-games-error",
            other_game: "team-other-game-error",
          }}
          message={mutation.message}
          summaryRef={mutation.errorSummaryRef}
        />
        <FormSection id="team-details" title="Team details">
          <FormField
            characterCount
            errorId="team-name-error"
            errors={mutation.fieldErrors.name}
            label="Team name"
          >
            <input
              autoComplete="off"
              defaultValue={team.name}
              maxLength={120}
              name="name"
              required
            />
          </FormField>
          <FormField
            characterCount
            errorId="team-description-error"
            errors={mutation.fieldErrors.description}
            label="Description"
            optional
          >
            <textarea
              defaultValue={team.description}
              maxLength={5000}
              name="description"
              rows={6}
            />
          </FormField>
          <SchoolSearchSelect
            className="team-school-field"
            defaultSchool={team.school}
            defaultValue={team.school?.id ?? ""}
            describedBy={schoolErrors?.length ? "team-school-error" : undefined}
            emptyLabel="No school link"
            initialQuery={schoolQuery}
            initialSchools={schools}
            initialSearchFailed={schoolSearchFailed}
            invalid={Boolean(schoolErrors?.length)}
            label="School link"
            name="school_id"
            valueField="id"
          />
          <FieldError id="team-school-error" messages={schoolErrors} />
          <GameSelect
            errorId="team-games-error"
            errors={gameErrors}
            fallback={
              <fieldset
                className="team-game-group"
                tabIndex={-1}
                {...fieldErrorProps(gameErrors, "team-games-error")}
              >
                <legend>Games</legend>
                <div className="team-option-list">
                  {mergeGames<GameSummaryDTO>(team.games, games).map((game) => (
                    <label className="checkbox-field" key={game.id}>
                      <input
                        defaultChecked={teamGameIDs.has(game.id)}
                        name="game_ids"
                        type="checkbox"
                        value={game.id}
                      />
                      {game.name}
                    </label>
                  ))}
                </div>
                <FieldError id="team-games-error" messages={gameErrors} />
              </fieldset>
            }
            initialGames={catalogGamesFromSummaries(team.games)}
            label="Games"
            otherGameErrorId="team-other-game-error"
            otherGameErrors={mutation.fieldErrors.other_game}
            suggestions={catalogGamesFromSummaries(games)}
          />
        </FormSection>
        <div className="form-actions">
          <ButtonLink
            params={{ slug: team.slug }}
            to="/teams/$slug"
            variant="secondary"
          >
            Cancel
          </ButtonLink>
          <button type="submit" disabled={mutation.pending}>
            {mutation.pending ? "Saving…" : "Save details"}
          </button>
        </div>
      </form>
      {leaveDialog}
    </>
  );
}

function JoinPasswordForm({ slug }: { slug: string }) {
  const runResetTeamPassword = useServerFn(resetTeamPassword);
  const mutation = useEnhancedMutation(
    "We could not change the join password. Please try again.",
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await mutation.execute(() => runResetTeamPassword({ data }));
  }

  return (
    <form
      action={resetTeamPassword.url}
      className="form-stack sectioned-form sectioned-form--cards"
      method="post"
      onSubmit={submit}
    >
      <input name="slug" type="hidden" value={slug} />
      <FormErrorSummary
        fieldErrors={mutation.fieldErrors}
        fieldIds={{ password: "team-new-password-error" }}
        message={mutation.message}
        summaryRef={mutation.errorSummaryRef}
      />
      <FormSection id="team-access" title="Join password">
        <FormField
          errorId="team-new-password-error"
          errors={mutation.fieldErrors.password}
          label="New join password (8+ characters)"
        >
          <PasswordInput
            autoComplete="off"
            maxLength={200}
            minLength={8}
            name="password"
            required
          />
        </FormField>
      </FormSection>
      <div className="form-actions">
        <button type="submit" disabled={mutation.pending}>
          {mutation.pending ? "Changing…" : "Change join password"}
        </button>
      </div>
    </form>
  );
}
