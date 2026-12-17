import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { allTimeZones, TimeZoneSelect } from "../components/time-zone-select";
import { useServerFn } from "@tanstack/react-start";
import type { FormEvent } from "react";
import {
  FormErrorSummary,
  useEnhancedMutation,
} from "../components/enhanced-mutation";
import { useUnsavedChangesGuard } from "../components/unsaved-changes";
import { FormField } from "../components/form-field";
import { FormSection } from "../components/form-section";
import { pageNoticeKey } from "../components/page-notice";
import { PageNoticeView } from "../components/page-notice-view";
import { RouteErrorView, RoutePending } from "../components/route-boundaries";
import {
  getAccountProfile,
  updateAccountProfile,
} from "../features/account-slice/account.functions";
import type { AccountProfileDTO } from "../features/account-slice/contracts";
import { ProfileGamesEditor } from "../features/profile-games/profile-games-editor";
import { getProfileGames } from "../features/profile-games/profile-games.functions";
import {
  settingsNotices,
  settingsProfileHead,
} from "../features/account-slice/presentation";
import { formString } from "../components/form-string";
import { PageIntro } from "../components/page-heading";
import { HomeSchoolForm } from "../features/account-slice/home-school-form";
import { getSignupSchools } from "../features/auth-flow-slice/auth-flow.functions";

// The API accepts at most three social links; rows are numbered from zero.
const socialLinkSlots = [0, 1, 2];

export const Route = createFileRoute("/settings/profile")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { settings?: keyof typeof settingsNotices; school_q?: string } => {
    const settings = pageNoticeKey(settingsNotices, search.settings);
    const schoolQuery =
      typeof search.school_q === "string"
        ? search.school_q.trim().slice(0, 100)
        : "";
    return {
      ...(settings ? { settings } : {}),
      ...(schoolQuery ? { school_q: schoolQuery } : {}),
    };
  },
  loaderDeps: ({ search }) => ({ schoolQuery: search.school_q ?? "" }),
  loader: async ({ context, deps }) => {
    const [result, games, schoolSearch] = await Promise.all([
      getAccountProfile(),
      getProfileGames(),
      getSignupSchools({ data: deps.schoolQuery }),
    ]);
    if (result.status === "unauthenticated") {
      throw redirect({
        to: "/login",
        search: { next: "/settings/profile" },
      });
    }
    if (result.status !== "found") {
      throw new Error("Account details are unavailable");
    }
    return {
      // A signed-out games read means the session ended between the reads.
      games:
        games.status === "unauthenticated"
          ? { status: "unavailable" as const }
          : games,
      profile: result.profile,
      schoolSearch,
      publicOrigin: context.publicOrigin,
      timeZones: allTimeZones(),
    };
  },
  staleTime: 0,
  headers: () => ({ "cache-control": "private, no-store", vary: "Cookie" }),
  head: ({ loaderData }) => settingsProfileHead(loaderData?.publicOrigin),
  pendingComponent: ProfilePending,
  errorComponent: ProfileError,
  component: SettingsProfilePage,
});

function SettingsProfilePage() {
  const { games, profile, schoolSearch, timeZones } = Route.useLoaderData();
  const search = Route.useSearch();
  const schoolNotice = search.settings?.startsWith("school-")
    ? search.settings
    : undefined;

  return (
    <>
      <PageIntro
        title="Edit profile"
        actions={
          <Link
            className="link"
            to="/users/$id"
            params={{ id: profile.public_id }}
          >
            View public profile
          </Link>
        }
      />
      <PageNoticeView
        notice={
          search.settings && !schoolNotice
            ? settingsNotices[search.settings]
            : undefined
        }
      />
      <ProfileForm profile={profile} timeZones={timeZones} />
      <HomeSchoolForm
        current={profile.home_school}
        notice={schoolNotice ? settingsNotices[schoolNotice] : undefined}
        query={search.school_q ?? ""}
        schools={schoolSearch.schools}
        searchFailed={schoolSearch.failed}
      />
      <ProfileGamesEditor page={games} />
    </>
  );
}

function ProfileForm({
  profile,
  timeZones,
}: {
  profile: AccountProfileDTO;
  timeZones: string[];
}) {
  const runUpdate = useServerFn(updateAccountProfile);
  const { formRef, dialog: leaveDialog } = useUnsavedChangesGuard();
  const mutation = useEnhancedMutation(
    "We could not update your profile. Please try again.",
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const socialLinks = socialLinkSlots.flatMap((index) => {
      const label = formString(form, `social_label_${index}`);
      const url = formString(form, `social_url_${index}`);
      return label || url ? [{ label, url }] : [];
    });
    await mutation.execute(() =>
      runUpdate({
        data: {
          name: formString(form, "name"),
          bio: formString(form, "bio"),
          timezone: formString(form, "timezone"),
          social_links: socialLinks,
          discord_username: formString(form, "discord_username"),
          // A "false" input comes before the checkbox, so the last value is
          // the checkbox when it is checked and the "false" when it is not.
          show_in_lists: form.getAll("show_in_lists").at(-1) === "true",
        },
      }),
    );
  }

  // The URL rows hold the URL links. A Discord username has its own field.
  const savedLinks = profile.social_links ?? [];
  const socialLinks = savedLinks.filter((link) => link.kind === "url");
  const discordLink = savedLinks.find((link) => link.kind === "discord");
  const socialRows = socialLinkSlots.map((index) => (
    <div className="split-fields" key={index}>
      <FormField
        errorId={`profile-social_label_${index}-error`}
        errors={mutation.fieldErrors[`social_label_${index}`]}
        label="Label"
      >
        <input
          aria-label={`Social link ${index + 1} label`}
          defaultValue={socialLinks[index]?.label ?? ""}
          autoComplete="off"
          maxLength={40}
          name={`social_label_${index}`}
        />
      </FormField>
      <FormField
        errorId={`profile-social_url_${index}-error`}
        errors={mutation.fieldErrors[`social_url_${index}`]}
        label="URL"
      >
        <input
          aria-label={`Social link ${index + 1} URL`}
          defaultValue={socialLinks[index]?.url ?? ""}
          autoCapitalize="none"
          autoComplete="off"
          inputMode="url"
          maxLength={500}
          name={`social_url_${index}`}
          placeholder="https://..."
          spellCheck={false}
          // Not type="url": the browser would refuse a link without
          // "https://" before the form can add it.
          type="text"
        />
      </FormField>
    </div>
  ));
  // Show the saved links plus one empty row. The remaining rows stay in the
  // form behind a native disclosure, so they submit with or without
  // JavaScript.
  const shownSocialRows = Math.min(socialRows.length, socialLinks.length + 1);
  const hiddenSocialRowHasError = socialLinkSlots
    .slice(shownSocialRows)
    .some(
      (index) =>
        mutation.fieldErrors[`social_label_${index}`] ||
        mutation.fieldErrors[`social_url_${index}`],
    );

  return (
    <>
      <form
        action={updateAccountProfile.url}
        className="form-stack sectioned-form"
        method="post"
        ref={formRef}
        onSubmit={submit}
      >
        <FormErrorSummary
          fieldErrors={mutation.fieldErrors}
          fieldIds={Object.fromEntries(
            Object.keys(mutation.fieldErrors).map((field) => [
              field,
              `profile-${field}-error`,
            ]),
          )}
          message={mutation.message}
          summaryRef={mutation.errorSummaryRef}
        />
        <FormSection title="About you">
          <FormField
            errorId="profile-name-error"
            errors={mutation.fieldErrors.name}
            label="Name"
          >
            <input
              name="name"
              autoComplete="name"
              defaultValue={profile.name}
              required
              maxLength={120}
            />
          </FormField>
          <FormField
            characterCount
            errorId="profile-bio-error"
            errors={mutation.fieldErrors.bio}
            label="Bio"
            optional
          >
            <textarea
              name="bio"
              defaultValue={profile.bio ?? ""}
              maxLength={2000}
              rows={5}
            />
          </FormField>
          <FormField
            errorId="profile-timezone-error"
            errors={mutation.fieldErrors.timezone}
            label="Time zone"
          >
            <TimeZoneSelect
              defaultValue={profile.timezone}
              name="timezone"
              zones={timeZones}
            />
          </FormField>
        </FormSection>
        <FormSection title="Social links">
          {socialRows.slice(0, shownSocialRows)}
          {shownSocialRows < socialRows.length ? (
            <details
              className="more-social-links"
              open={hiddenSocialRowHasError}
            >
              <summary>Add another link</summary>
              <div className="more-social-links-fields">
                {socialRows.slice(shownSocialRows)}
              </div>
            </details>
          ) : null}
          <FormField
            errorId="profile-discord_username-error"
            errors={mutation.fieldErrors.discord_username}
            label="Discord username"
            optional
          >
            <input
              autoCapitalize="none"
              autoComplete="off"
              defaultValue={discordLink?.username ?? ""}
              maxLength={33}
              name="discord_username"
              spellCheck={false}
            />
          </FormField>
        </FormSection>
        <FormSection title="Privacy">
          <p className="form-help">
            Your public profile can be seen by anyone, including people who are
            not signed in: your name, bio, school and its city, member type,
            roles, social links, Discord username, and game lists. Your email,
            time zone, and RSVPs are never on it.
          </p>
          <input name="show_in_lists" type="hidden" value="false" />
          <label className="checkbox-field">
            <input
              aria-describedby="profile-show-in-lists-help"
              defaultChecked={profile.show_in_lists}
              name="show_in_lists"
              type="checkbox"
              value="true"
            />
            <span>Show me in member lists</span>
          </label>
          <p className="form-help" id="profile-show-in-lists-help">
            Signed-in people can see you in event, school, team, and club lists.
            If you turn this off, other members won’t see you there, but the
            people who run them still can: event organizers, school admins, team
            owners, club owners and editors, and Campus Gaming Network admins.
            Tournament entries always show your name to signed-in people.
          </p>
        </FormSection>
        <div className="form-actions">
          <button type="submit" disabled={mutation.pending}>
            {mutation.pending ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
      {leaveDialog}
    </>
  );
}

function ProfilePending() {
  return <RoutePending message="Loading your profile…" />;
}

function ProfileError() {
  return (
    <RouteErrorView
      title="Profile unavailable"
      heading="We could not load your profile."
    />
  );
}
