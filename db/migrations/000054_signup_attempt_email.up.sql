-- The email that tells an account's owner someone tried to sign up with their
-- address (docs/04-api.md, Email side effects).

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN (
    'account_verification',
    'password_reset',
    'signup_attempt_notice',
    'event_rsvp_confirmation',
    'event_cancellation',
    'event_change',
    'email_change_verification',
    'email_changed_notice',
    'event_organizer_invite',
    'team_member_joined',
    'team_ownership_transferred',
    'club_claim_approved',
    'club_claim_rejected',
    'club_editor_invite',
    'club_ownership_offered',
    'club_confirmation_due'
));
