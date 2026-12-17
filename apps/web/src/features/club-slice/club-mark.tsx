import { SchoolLogo } from "../../components/school-logo";

/**
 * A club's tile in a list, drawn like the one on its page (DetailHero with the
 * club's initial and its school's logo): the school's logo on white when there
 * is one, otherwise the club's initial on the identity color, as a team's is.
 */
export function ClubMark({
  logoURL,
  name,
}: {
  logoURL?: string;
  name: string;
}) {
  return (
    <span aria-hidden="true" className="school-directory-mark">
      {name.trim().charAt(0).toUpperCase()}
      <SchoolLogo logoURL={logoURL} size={44} />
    </span>
  );
}
