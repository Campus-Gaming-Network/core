import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import { getClubDetail } from "../src/features/club-slice/club.functions.js";
import type { ClubDTO } from "../src/features/club-slice/contracts.js";
import { getClubEvents } from "../src/features/event-slice/event.functions.js";
import { getClubMembers } from "../src/features/people-slice/people.functions.js";
import { Route } from "../src/routes/clubs.$slug.js";
import { loadRoute } from "./route-test.js";

vi.mock("../src/features/club-slice/club.functions.js", () => ({
  getClubDetail: vi.fn(),
  runClubCommand: { url: "/test/club-command" },
}));
vi.mock("../src/features/event-slice/event.functions.js", () => ({
  getClubEvents: vi.fn(),
}));
vi.mock("../src/features/people-slice/people.functions.js", () => ({
  getClubMembers: vi.fn(),
}));

const club: ClubDTO = {
  id: "club-1",
  name: "Night Owls Esports",
  slug: "night-owls",
  type: "student_club",
  summary: "Weekly game nights.",
  school: { id: "school-1", name: "State University", slug: "state" },
  games: [],
  links: [],
  claimed: true,
  member_count: 3,
  needs_confirmation: false,
};

test("a club member sees their place in the club in Mint; anyone else sees the Join on CGN card", async () => {
  vi.mocked(getClubMembers).mockResolvedValue({ status: "unavailable" });
  vi.mocked(getClubEvents).mockResolvedValue({ events: [], unavailable: true });
  const render = async (viewer: ClubDTO["viewer"]) => {
    vi.mocked(getClubDetail).mockResolvedValue({
      status: "found",
      club: { ...club, viewer },
    });
    const markup = (
      await loadRoute(Route, "/clubs/$slug", "/clubs/night-owls")
    ).render();
    return {
      banner: markup
        .match(/class="connection-banner">([\s\S]*?)<\/p>/)?.[1]
        ?.replaceAll(/<[^>]+>/g, ""),
      joinCard: markup.includes(`aria-label="Join on CGN"`),
    };
  };

  assert.deepEqual(
    [await render({ role: "member" }), await render(undefined)],
    [
      {
        banner: "You&#x27;re listed on CGN as a member of this club.",
        joinCard: false,
      },
      { banner: undefined, joinCard: true },
    ],
  );
});
