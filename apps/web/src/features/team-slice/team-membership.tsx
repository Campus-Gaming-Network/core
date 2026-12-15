import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useRef, useState } from "react";
import { ButtonLink } from "../../components/button-link";
import { StatusLabel } from "../../components/status-label";
import { ConfirmDialog } from "../../components/confirm-dialog";
import {
  FormErrorSummary,
  useEnhancedMutation,
} from "../../components/enhanced-mutation";
import { FormField } from "../../components/form-field";
import { PasswordInput } from "../../components/password-input";
import { Person } from "../../components/person";
import {
  type TeamMemberDTO,
  type TeamMutationResult,
  type TeamViewerState,
} from "./contracts";
import {
  joinTeam,
  leaveTeam,
  removeTeamMember,
  setTeamCaptain,
  transferTeamOwnership,
} from "./team.functions";
import { teamRoleLabel } from "./presentation";
import { formString } from "../../components/form-string";
import { Button } from "../../components/button";

export function TeamActions({
  slug,
  viewer,
}: {
  slug: string;
  viewer: TeamViewerState;
}) {
  if (viewer === "anonymous") {
    return (
      <>
        <h2 className="team-panel__title">Join this team</h2>
        <p className="form-help">
          Log in, then enter the password the team shared with you.
        </p>
        <ButtonLink
          variant="primary"
          to="/login"
          search={{ next: `/teams/${slug}` }}
        >
          Log in to join
        </ButtonLink>
      </>
    );
  }

  if (viewer === "non_member") {
    return <TeamJoinForm slug={slug} />;
  }

  return (
    <>
      <h2 className="team-panel__title">Your membership</h2>
      <p className="team-role">
        <span>Your role</span>
        <StatusLabel tone="info">{teamRoleLabel(viewer)}</StatusLabel>
      </p>
      {viewer === "owner" ? (
        <p className="form-help">
          You can manage members, captains, and ownership below. To leave the
          team, transfer ownership to another member first.
        </p>
      ) : (
        <LeaveTeamForm slug={slug} />
      )}
    </>
  );
}

export function LeaveTeamForm({ slug }: { slug: string }) {
  const runLeaveTeam = useServerFn(leaveTeam);
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setPending(true);
    let result: TeamMutationResult | undefined;
    try {
      result = await runLeaveTeam({ data: { slug } });
    } catch {
      result = undefined;
    }
    await finishTeamMutation(router, result, slug, "leave-failed");
    setPending(false);
  }

  return (
    <form action={leaveTeam.url} method="post" onSubmit={submit}>
      <input name="slug" type="hidden" value={slug} />
      <Button
        variant="secondary"
        disabled={pending}
        ref={triggerRef}
        type="submit"
      >
        {pending ? "Leaving…" : "Leave team"}
      </Button>
      <ConfirmDialog
        cancelLabel="Stay on the team"
        confirmLabel="Leave team"
        heading="Leave this team?"
        onClose={() => setConfirming(false)}
        open={confirming}
        pending={pending}
        returnFocusRef={triggerRef}
      >
        <p>
          You will come off the roster and lose any captain role. You can rejoin
          later with the team password.
        </p>
      </ConfirmDialog>
    </form>
  );
}

export function TeamJoinForm({ slug }: { slug: string }) {
  const runJoinTeam = useServerFn(joinTeam);
  const mutation = useEnhancedMutation(
    "We could not join that team. Please try again.",
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await mutation.execute(() =>
      runJoinTeam({
        data: {
          slug,
          password: formString(form, "password"),
        },
      }),
    );
  }

  const passwordErrors = mutation.fieldErrors.password;

  return (
    <form
      action={joinTeam.url}
      className="team-join-form"
      method="post"
      onSubmit={submit}
    >
      <input name="slug" type="hidden" value={slug} />
      <h2 className="team-panel__title">Join this team</h2>
      <p className="form-help">
        Enter the password the team shared with you. You only need it to join;
        anyone can see this page.
      </p>
      <FormErrorSummary
        fieldErrors={mutation.fieldErrors}
        fieldIds={{ password: "team-join-password-error" }}
        message={mutation.message}
        summaryRef={mutation.errorSummaryRef}
      />
      <FormField
        errorId="team-join-password-error"
        errors={passwordErrors}
        label="Team password"
      >
        <PasswordInput
          autoComplete="off"
          minLength={8}
          maxLength={200}
          name="password"
          required
        />
      </FormField>
      <button disabled={mutation.pending} type="submit">
        {mutation.pending ? "Joining…" : "Join team"}
      </button>
    </form>
  );
}

export function TeamManagementPanel({
  members,
  slug,
}: {
  members: TeamMemberDTO[];
  slug: string;
}) {
  const manageableMembers = members.filter((member) => member.role !== "owner");

  return (
    <div className="team-management-panel">
      <section
        className="team-management-section"
        aria-labelledby="captain-management"
      >
        <h3 id="captain-management">Members and captains</h3>
        <p className="form-help">
          Owners can make or remove captains and remove members at any time. A
          removed member can rejoin with the team password.
        </p>
        {manageableMembers.length > 0 ? (
          <ul className="team-management-list">
            {manageableMembers.map((member) => (
              <CaptainManagementRow
                key={member.user_id}
                member={member}
                slug={slug}
              />
            ))}
          </ul>
        ) : (
          <p className="form-help">
            Members will appear here after they join with the team password.
          </p>
        )}
      </section>

      <section
        className="team-management-section team-management-section--danger"
        aria-labelledby="ownership-transfer"
      >
        <h3 id="ownership-transfer">Transfer ownership</h3>
        {manageableMembers.length > 0 ? (
          <TransferOwnershipForm members={manageableMembers} slug={slug} />
        ) : (
          <p className="form-help">
            Add another member before transferring ownership.
          </p>
        )}
      </section>
    </div>
  );
}

export function CaptainManagementRow({
  member,
  slug,
}: {
  member: TeamMemberDTO;
  slug: string;
}) {
  const runSetTeamCaptain = useServerFn(setTeamCaptain);
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const isCaptain = member.role === "captain";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCaptain && !confirming) {
      setConfirming(true);
      return;
    }
    setPending(true);
    let result: TeamMutationResult | undefined;
    try {
      result = await runSetTeamCaptain({
        data: {
          slug,
          user_id: member.user_id,
          captain: !isCaptain,
        },
      });
    } catch {
      result = undefined;
    }
    await finishTeamMutation(router, result, slug, "manage-failed");
    setPending(false);
  }

  return (
    <li className="team-management-row">
      <Person
        detail={teamRoleLabel(member.role)}
        id={member.user_id}
        name={member.name}
      />
      <div className="team-management-row__actions">
        <form action={setTeamCaptain.url} method="post" onSubmit={submit}>
          <input name="slug" type="hidden" value={slug} />
          <input name="user_id" type="hidden" value={member.user_id} />
          <input
            name="captain"
            type="hidden"
            value={isCaptain ? "false" : "true"}
          />
          <Button
            aria-label={`${isCaptain ? "Remove captain" : "Make captain"} ${member.name}`}
            variant="secondary"
            size="small"
            disabled={pending}
            ref={triggerRef}
            type="submit"
          >
            {pending
              ? "Updating…"
              : isCaptain
                ? "Remove captain"
                : "Make captain"}
          </Button>
          <ConfirmDialog
            cancelLabel="Keep captain"
            confirmLabel="Remove captain"
            heading={`Remove ${member.name} as captain?`}
            onClose={() => setConfirming(false)}
            open={confirming}
            pending={pending}
            returnFocusRef={triggerRef}
          >
            <p>
              They will remain a team member but will lose captain permissions.
            </p>
          </ConfirmDialog>
        </form>
        <RemoveMemberForm member={member} slug={slug} />
      </div>
    </li>
  );
}

export function RemoveMemberForm({
  member,
  slug,
}: {
  member: TeamMemberDTO;
  slug: string;
}) {
  const runRemoveTeamMember = useServerFn(removeTeamMember);
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setPending(true);
    let result: TeamMutationResult | undefined;
    try {
      result = await runRemoveTeamMember({
        data: { slug, user_id: member.user_id },
      });
    } catch {
      result = undefined;
    }
    await finishTeamMutation(router, result, slug, "manage-failed");
    setPending(false);
  }

  return (
    <form action={removeTeamMember.url} method="post" onSubmit={submit}>
      <input name="slug" type="hidden" value={slug} />
      <input name="user_id" type="hidden" value={member.user_id} />
      <Button
        aria-label={`Remove ${member.name} from the team`}
        variant="secondary"
        size="small"
        disabled={pending}
        ref={triggerRef}
        type="submit"
      >
        {pending ? "Removing…" : "Remove"}
      </Button>
      <ConfirmDialog
        cancelLabel="Keep member"
        confirmLabel="Remove member"
        heading={`Remove ${member.name} from the team?`}
        onClose={() => setConfirming(false)}
        open={confirming}
        pending={pending}
        returnFocusRef={triggerRef}
      >
        <p>
          They will come off the roster and lose any captain role. They can
          rejoin with the team password.
        </p>
      </ConfirmDialog>
    </form>
  );
}

export function TransferOwnershipForm({
  members,
  slug,
}: {
  members: TeamMemberDTO[];
  slug: string;
}) {
  const runTransferTeamOwnership = useServerFn(transferTeamOwnership);
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [selectedOwnerName, setSelectedOwnerName] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!confirming) {
      const selectedID = formString(form, "new_owner_user_id");
      setSelectedOwnerName(
        members.find((member) => member.user_id === selectedID)?.name ??
          "this member",
      );
      setConfirming(true);
      return;
    }
    setPending(true);
    let result: TeamMutationResult | undefined;
    try {
      result = await runTransferTeamOwnership({
        data: {
          slug,
          new_owner_user_id: formString(form, "new_owner_user_id"),
        },
      });
    } catch {
      result = undefined;
    }
    await finishTeamMutation(router, result, slug, "manage-failed");
    setPending(false);
  }

  return (
    <form
      action={transferTeamOwnership.url}
      className="team-transfer-form"
      method="post"
      onSubmit={submit}
    >
      <input name="slug" type="hidden" value={slug} />
      <label>
        New owner
        <select
          defaultValue={members[0]?.user_id}
          name="new_owner_user_id"
          required
        >
          {members.map((member) => (
            <option key={member.user_id} value={member.user_id}>
              {member.name} · {teamRoleLabel(member.role)}
            </option>
          ))}
        </select>
      </label>
      <p className="form-help">
        Ownership transfer is immediate. You will remain a member after the
        transfer.
      </p>
      <Button
        variant="destructive"
        disabled={pending}
        ref={triggerRef}
        type="submit"
      >
        Transfer ownership
      </Button>
      <ConfirmDialog
        cancelLabel="Keep ownership"
        confirmLabel="Yes, transfer ownership"
        heading={`Transfer ownership to ${selectedOwnerName}?`}
        onClose={() => setConfirming(false)}
        open={confirming}
        pending={pending}
        returnFocusRef={triggerRef}
      >
        <p>
          The transfer is immediate. You will remain a member, but the new owner
          will control team roles and future ownership transfers.
        </p>
      </ConfirmDialog>
    </form>
  );
}

export async function finishTeamMutation(
  router: ReturnType<typeof useRouter>,
  result: TeamMutationResult | undefined,
  slug: string,
  failure: "manage-failed" | "leave-failed",
) {
  await router.invalidate();
  await router.navigate({
    href:
      result?.status === "success"
        ? result.redirectTo
        : `/teams/${encodeURIComponent(slug)}?team=${failure}`,
    replace: true,
  });
}
