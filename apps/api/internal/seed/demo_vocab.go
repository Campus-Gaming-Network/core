package seed

// Hand-written vocabulary for the demo dataset. gofakeit supplies names and
// streets; these lists give events, teams, profiles, and moderation records
// gaming-specific wording.

// demoGames are the games demo events and teams use. The real catalog is
// imported from IGDB.
var demoGames = [][2]string{
	{"Rocket League", "rocket-league"}, {"Valorant", "valorant"},
	{"League of Legends", "league-of-legends"}, {"Overwatch 2", "overwatch-2"},
	{"Super Smash Bros. Ultimate", "super-smash-bros-ultimate"}, {"Counter-Strike 2", "counter-strike-2"},
}

// demoEventKinds holds the title wording for each event type, so a title never
// contradicts its type. Demo tournaments are all single elimination, so no
// tournament title may name another format.
var demoEventKinds = map[string][]string{
	"game_night":  {"Casual Night", "Team Scrims", "Practice Block", "Free Play"},
	"lan":         {"LAN Party", "Console LAN", "Overnight LAN"},
	"tournament":  {"Open Tournament", "Community Cup", "Bracket Night", "Single Elim Showdown"},
	"watch_party": {"Watch Party", "Finals Viewing", "Pro League Watch Party"},
	"tryout":      {"Varsity Tryouts", "Roster Tryouts", "JV Tryouts"},
	"meeting":     {"Club Meeting", "Officer Meeting", "Interest Meeting"},
	"workshop":    {"Beginner Clinic", "Coaching Session", "Bootcamp", "Casting Workshop"},
	"other":       {"Charity Stream", "Showmatch", "Meet and Greet"},
}

var demoEventModifiers = []string{
	"Spring Edition", "Fall Kickoff", "Study Break", "Midnight Run", "Rookie Series", "Grand Slam",
	"Weekend Special", "Friendly", "Pro-Am", "All Comers", "Season Opener", "Alumni Edition",
}

// demoLongTitleSuffix gives a few events a title long enough to wrap. With the
// longest school name it still fits the API's 120-byte limit.
const demoLongTitleSuffix = " with Door Prizes and Snacks"

var demoEventAudiences = []string{"open", "collegiate", "campus", "members"}

var demoEventTypes = []string{
	"game_night", "lan", "tournament", "watch_party", "tryout", "meeting", "workshop", "other",
}

var demoEventVenues = []string{
	"Student Union Ballroom", "Esports Arena", "Engineering Hall 204", "Library Media Lab",
	"Recreation Center Annex", "Innovation Commons", "Residence Hall Lounge", "Campus Theater",
}

var demoEventPitches = []string{
	"Bring your own controller or headset.",
	"All skill levels are welcome.",
	"Expect a relaxed bracket with prizes for the top finishers.",
	"We will split into balanced teams on arrival.",
	"Snacks and drinks are provided.",
	"Spectators are welcome and there is a casting desk.",
	"Sign in at the front table and check the pinned channel for updates.",
	"We start on time, so plan to arrive ten minutes early.",
}

var demoPaymentNotes = []string{
	"Entry fee goes to the prize pool and is paid to the organizer at check-in.",
	"Venmo the organizer after you RSVP.",
	"Cash donation at the door supports travel to nationals.",
}

// demoStateTimezones gives the zone most of a state keeps, matching
// stateTimeZones in apps/web/src/features/event-slice/event-time.ts, plus the
// Pacific territories in the school catalog.
var demoStateTimezones = map[string]string{
	"CT": "America/New_York", "DC": "America/New_York", "DE": "America/New_York", "GA": "America/New_York",
	"MA": "America/New_York", "MD": "America/New_York", "ME": "America/New_York", "NC": "America/New_York",
	"NH": "America/New_York", "NJ": "America/New_York", "NY": "America/New_York", "OH": "America/New_York",
	"PA": "America/New_York", "RI": "America/New_York", "SC": "America/New_York", "VA": "America/New_York",
	"VT": "America/New_York", "WV": "America/New_York", "IN": "America/New_York", "KY": "America/New_York",
	"MI": "America/New_York", "FL": "America/New_York",
	"AL": "America/Chicago", "AR": "America/Chicago", "IA": "America/Chicago", "IL": "America/Chicago",
	"LA": "America/Chicago", "MN": "America/Chicago", "MO": "America/Chicago", "MS": "America/Chicago",
	"OK": "America/Chicago", "WI": "America/Chicago", "TX": "America/Chicago", "TN": "America/Chicago",
	"KS": "America/Chicago", "NE": "America/Chicago", "ND": "America/Chicago", "SD": "America/Chicago",
	"CO": "America/Denver", "MT": "America/Denver", "NM": "America/Denver", "UT": "America/Denver",
	"WY": "America/Denver", "ID": "America/Denver",
	"CA": "America/Los_Angeles", "NV": "America/Los_Angeles", "OR": "America/Los_Angeles", "WA": "America/Los_Angeles",
	"AZ": "America/Phoenix",
	"AK": "America/Anchorage",
	"HI": "Pacific/Honolulu",
	"PR": "America/Puerto_Rico", "VI": "America/Puerto_Rico",
	"GU": "Pacific/Guam", "MP": "Pacific/Guam",
	"AS": "Pacific/Pago_Pago",
	"FM": "Pacific/Pohnpei",
	"MH": "Pacific/Majuro",
	"PW": "Pacific/Palau",
}

// demoTimezone returns the zone for a school's state, or Eastern when the
// school has no state on record.
func demoTimezone(state string) string {
	if zone, ok := demoStateTimezones[state]; ok {
		return zone
	}
	return "America/New_York"
}

var demoTeamSuffixes = []string{
	"Esports", "Gaming", "Varsity", "JV", "Academy", "Red", "Blue", "Black", "Gold",
	"Collective", "Squad", "Club",
}

var demoTeamMascots = []string{
	"Phoenix", "Wolves", "Titans", "Vipers", "Ravens", "Comets", "Nova", "Storm",
	"Knights", "Falcons", "Wildcats", "Dragons", "Rogues", "Sentinels",
}

var demoTeamBios = []string{
	"We scrim twice a week and review replays on Sundays.",
	"New players are welcome, whatever your rank.",
	"We compete in collegiate leagues every fall and spring.",
	"Tryouts open at the start of each semester.",
	"Most of us met in the residence halls and never stopped queueing.",
	"We are looking for a dedicated support player and a backup shot caller.",
	"Practice runs from 7 to 9 PM, and hanging out afterward is optional.",
	"Win or lose, we go out for late-night food.",
	"We travel to two or three LANs a year.",
	"Ask a captain for the password if you would like to join.",
}

var demoUserBios = []string{
	"Support main who will always peel for you.",
	"Computer science major, weekend tournament organizer.",
	"Looking for a regular group to queue with after class.",
	"I play a bit of everything and finish very little of it.",
	"Former high school team captain, now playing for fun.",
	"I cast and stream our club matches.",
	"Usually online after 8 PM.",
	"Ask me about controller settings.",
	"Trying to climb out of gold before I graduate.",
	"Happy to coach beginners.",
}

var demoUnicodeNames = []string{
	"José Álvarez", "Nguyễn Thị Mai", "Zoë Müller", "李小龍", "Søren Østergaard",
	"Amélie Dubois", "Łukasz Kowalski", "Priya Raghavan", "Dmitri Ivanov",
}

var demoSocialLabels = []struct{ Label, URL string }{
	{"Twitch", "https://twitch.tv/"},
	{"YouTube", "https://youtube.com/@"},
	{"Steam", "https://steamcommunity.com/id/"},
	{"X", "https://x.com/"},
	{"Discord", "https://discord.com/users/"},
}

var demoReportReasons = []string{
	"Spam promotion in the event description.",
	"This event looks like a duplicate of another listing.",
	"The organizer is using offensive language in the title.",
	"Suspicious payment link on this event.",
	"This profile appears to impersonate another student.",
	"Harassment in the pinned event discussion.",
	"Event lists the wrong school and location.",
}

var demoResolutionNotes = []string{
	"Reviewed and removed the offending text.",
	"No violation found; closed without action.",
	"Contacted the organizer, who corrected the listing.",
	"Merged with an earlier report.",
}

var demoTicketSubjects = []string{
	"Cannot verify my school email",
	"Change my home school",
	"Event capacity is not updating",
	"Request to add a new game",
	"My school logo is missing",
	"Password reset email never arrived",
	"How do I transfer event ownership?",
	"Report a bug with recurring events",
}

var demoTicketMessages = []string{
	"I tried again this morning and it still does not work. Please advise.",
	"Happy to provide screenshots if that helps.",
	"This started after I updated my profile last week.",
	"Our club is hosting a large event soon and needs this sorted.",
}

var demoNotificationKinds = []struct{ Type, Title, Body, Entity string }{
	{"event.reminder", "Event starting soon", "An event you RSVPed to starts within the day.", "event"},
	{"event.cancelled", "Event cancelled", "An organizer cancelled an event you RSVPed to.", "event"},
	{"rsvp.confirmed", "RSVP confirmed", "Your RSVP was recorded.", "event"},
	{"team.member_joined", "New teammate", "Someone joined your team.", "team"},
	{"school.follow", "New followers", "Players from your school followed the same schools as you.", ""},
}
