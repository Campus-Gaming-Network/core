import { createFileRoute, Link } from "@tanstack/react-router";
import { publicPageHead } from "../components/public-page-head";
import { Surface } from "../components/surface";

const description =
  "How Campus Gaming Network connects collegiate gamers with events, teams, clubs, and campus activity.";

export const Route = createFileRoute("/about")({
  loader: ({ context }) => context.publicOrigin,
  head: ({ loaderData }) =>
    publicPageHead(loaderData, { title: "About", description, path: "/about" }),
  component: AboutPage,
});

function AboutPage() {
  return (
    <main className="about-page">
      <header className="about-hero">
        <p className="eyebrow">About</p>
        <h1>About Campus Gaming Network</h1>
        <p className="lede">
          One place for college gamers in the United States to find events,
          teams, clubs, and other players at their own school and at other
          campuses.
        </p>
      </header>
      <section aria-labelledby="about-why">
        <h2 id="about-why">Why it exists</h2>
        <p>
          Gaming on a campus is usually spread across group chats, club pages,
          and flyers. If you are new, or your school has no club for your game,
          it is hard to know who is playing and when. Campus Gaming Network puts
          each school’s events, teams, and clubs on one page, for casual and
          competitive players alike.
        </p>
      </section>
      <section aria-labelledby="about-what">
        <h2 id="about-what">What you can do</h2>
        <ul className="about-cards">
          <li>
            <Link className="about-card" to="/schools">
              <strong>Find your school</strong>
              <span>
                See who is playing on your campus, and follow other schools.
              </span>
            </Link>
          </li>
          <li>
            <Link className="about-card" to="/events">
              <strong>Browse events</strong>
              <span>
                RSVP and add them to your calendar, or host your own with
                friends helping you run it.
              </span>
            </Link>
          </li>
          <li>
            <Link className="about-card" to="/teams">
              <strong>Start or join a team</strong>
              <span>For the games you play.</span>
            </Link>
          </li>
          <li>
            <Link className="about-card" to="/clubs">
              <strong>Find your school’s gaming clubs</strong>
              <span>And esports programs, and see how to join them.</span>
            </Link>
          </li>
        </ul>
        <p>
          You can also show the games you play on your profile, and see what is
          popular at your school. Browsing schools, events, teams, and clubs
          does not need an account. The <Link to="/faq">FAQ</Link> covers how
          each of these works.
        </p>
      </section>
      <section aria-labelledby="about-who">
        <h2 id="about-who">Who it is for</h2>
        <p>
          Anyone 18 or older with a tie to college gaming: students, graduate
          students, alumni, faculty, and staff. Any email address works, and
          verifying a .edu address adds a verified student badge to your
          profile.
        </p>
      </section>
      <section aria-labelledby="about-run">
        <h2 id="about-run">How it is run</h2>
        <p>
          Campus Gaming Network is an independent project built and maintained
          by one developer. It is not run by a school, a game publisher, or a
          tournament organizer. Accounts are free.
        </p>
      </section>
      <Surface
        aria-labelledby="about-support"
        className="about-donate"
        variant="panel"
      >
        <div>
          <h2 id="about-support">Support the project</h2>
          <p className="muted">
            Donations are optional and help pay for hosting and development.
            Donating does not change your account or unlock anything.
          </p>
        </div>
        <a
          className="button button--secondary"
          href="https://buymeacoffee.com/cgnbrandon"
          rel="noreferrer"
        >
          Buy Me a Coffee
        </a>
      </Surface>
      <section aria-labelledby="about-contact">
        <h2 id="about-contact">Get in touch</h2>
        <p>
          Questions, feedback, or a school that is missing? Send a{" "}
          <Link to="/support">support request</Link>. Run a club that is not
          listed? Send a{" "}
          <Link to="/support" search={{ topic: "club" }}>
            club request
          </Link>
          . You do not need an account.
        </p>
      </section>
    </main>
  );
}
