import { PageIntro } from "../../components/page-heading";

/**
 * What the launch page does with an address. The full site's privacy policy
 * describes accounts, which do not exist until launch.
 */
export function LaunchPrivacyPage({ contactEmail }: { contactEmail: string }) {
  return (
    <main className="prose policy-page">
      <PageIntro title="Privacy" />
      <p>
        We collect the email address you enter on this site. We use it only to
        tell you when Campus Gaming Network goes live.
      </p>
      <p>
        Resend, our email provider, stores the list and sends the announcement
        for us. We do not sell your address or share it with anyone else.
      </p>
      <p>
        We delete the list after the announcement is sent. To be removed sooner,
        email <a href={`mailto:${contactEmail}`}>{contactEmail}</a>. The
        announcement also has an unsubscribe link.
      </p>
      <p>
        This site sets no cookies. We count page visits with Plausible
        Analytics, which uses your IP address and browser type to count unique
        visitors and does not store them. When the site hits an error, it sends
        a report to Sentry without your email address.
      </p>
    </main>
  );
}
