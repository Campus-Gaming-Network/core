# Web design implementation plan

> Open tasks now live in [GitHub Issues](https://github.com/Campus-Gaming-Network/core/issues) and the [CGN core project board](https://github.com/orgs/Campus-Gaming-Network/projects/4). This document remains as reference; its checklists are no longer updated.

This plan translates the approved Campus Gaming Network mockups into the
existing TanStack Start application. It does not expand the product scope in
the source-of-truth product, API, database, permission, or roadmap documents.

## Approved direction

In December 2026 the web app moves to the new Campus Gaming Network brand
(#387). The mockups are the design canvas "CGN example pages"
(https://claude.ai/artifact/8Xpa4iWr83RLKx7RoucMTc): one desktop board per
route and state, a "Mobile (375px)" page, and the shared components. It
replaces the October 2026 direction, which followed the design handoff v3
(`CGN_Design_Handoff/STYLE_GUIDE.md`). Like that redesign it changes
presentation only: routes, loaders, server functions, form fields, native
form fallbacks, and permissions are unchanged. Mockup features the product
does not have are tracked as issues, not drawn as placeholders.

#387 restyled the site in passes, in one pull request. Foundation,
Components, Phones, and Shell below describe the design. Patterns and the
sections after it describe each page; their entries were rewritten where
#387 changed a page, and where one still conflicts with this section, this
section wins.

### Foundation

- Light mode only. Tokens are the first `:root` block of
  `apps/web/src/styles.css` and are listed on `/styleguide`.
- Neutrals: navy text (`#0b1620`), a deeper navy for the footer and the text
  on Mint (`#08121a`), muted text (`#4e5d6b`), a pale page canvas
  (`#f5f8fa`), white cards, hairlines (`#dce4ea`), and control edges at 3:1
  or better against white (`#7a8a99`).
- Azure has two values with separate jobs. Azure 600 (`#005ce6`, `#004ec2`
  on hover) is the one blue for text, links, filled buttons, and avatars: it
  reaches 4.5:1 on white and on the canvas. Azure 500 (`#0c6dff`) is for
  things that are not text: the focus ring, the current-tab and current-nav
  underline, icons, and the brand mark.
- Mint (`#00ffcc`) marks a connection between the viewer and an event or
  group, and nothing else: the GOING badge, the "You're going"
  confirmation, and a club page's "You're listed on CGN as a member"
  banner. It is always a fill with navy text, a darker mint edge
  (`#00a383`), and, on the confirmation, a check mark. It is never a text
  color.
- Status colors: success green (`#0b6b3a` on `#e3f9ec`); danger red
  (`#c8102e`, text `#a50e26`, tint `#fdecee`) for errors and destructive
  actions; a light-blue info tint (`#ebf3ff`, edge `#b2d1ff`). "Happening
  now" is a green band with navy text. Live red (`#e5243b`) is reserved for
  a livestream tied to an event, which the product does not have, so it is
  not used.
- No eyebrow labels: no small uppercase label sits above a page title,
  headline, or section heading, including on error pages. The heading says
  what the page or section is on its own.
- No taglines, helper text, or secondary labels: no lede under a page title,
  no description under a form section, no hint under a field or choice card,
  no placeholder that explains a field, and no muted sublabel under a link or
  card title. When a screen needs one to make sense, change the layout instead:
  clearer headings, labels, and button text, or showing a field only when it
  applies. Status, empty, and error text stays, as do disclosures that a
  privacy setting does not cover something (tournament entries, people lists).
- Fields are required unless marked: an optional field adds "(optional)" to
  its label (`FormField optional`), and no field is marked "(required)".
- Type: Inter for body text and controls (400, 600, and 700); Rubik 700
  upright (`--font-heading`) for page titles and the home page's section
  headings; Rubik ExtraBold Italic (`--font-display`) for the "CGN" wordmark,
  the site's name in the pre-launch headline, and the day number on date tiles. All are bundled with `@fontsource` and
  served from the site (`font-src 'self'`). Inter and Rubik 700 include
  their latin-ext files, which a browser fetches only for a page that needs
  them, so an event or team name with accents stays in one font. The
  ExtraBold Italic is Latin only, so it is kept to text the site writes.
  The faces are declared in `apps/web/src/fonts.css` with
  `font-display: block`, and the root route preloads the Latin files, so
  text never paints in a fallback font and then changes.
- Corners: cards 24px (20px on a phone), dialogs 20px, buttons, inputs,
  directory filters, and date tiles 12px, game covers 8-14px by size. Tags,
  badges, and tokens are fully rounded pills. A colored edge accent sits on square
  corners or is a full 1px border, never a thick one-sided border on a
  rounded element.
- Cards do not nest borders: a list inside a card separates its rows with
  hairlines, and only a list that stands alone on the page gives each row its
  own card.
- Game covers are upright portrait art at 3:4, never tilted, cropped into a
  landscape band, or set on a plate.
- A school without a logo shows a two-letter monogram (`schoolMonogram`) on
  one of ten pale tones fixed by its slug (`schoolTone`,
  `data-school-tone`). The tones are not the school's colors, and none is
  red or green.
- Spacing stays on the 4px scale (`--space-*`). No gradients, except the
  home page's welcome and the pre-launch page: a pale blue wash with a faint blue glow by the copy
  and a mint glow by the covers. Shadows only on menus and dialogs.
- The pre-launch page uses the home welcome's gradient across the whole page,
  with no header, the logo mark above the headline, and three game covers bundled with the app. In its headline
  the site's name is navy in the wordmark's italic, and "is coming in 2027" is smaller and primary blue.
  Its footer credits IGDB.com, since the FAQ page is not open yet.
- Every card takes its inside edge from `--card-padding`: 24px, or 16px in a
  side column and on a phone. Its heading, text, rows, and forms all start on
  that edge. A card heading is 19px with 12px under it. Cards sit 24px apart,
  and a side column sits 32px from the content. Help text sits 8px under its
  field, and fields sit 24px apart (16px in a form inside a card).
- On a detail page every section is a card, including a team's or club's
  About and the note that asks a visitor to log in to see people.

### Components

- **Buttons:** primary is Azure 600 with white text; secondary is white with
  a navy edge; a destructive action is white with a red edge and red text.
  A solid red fill is used only for the final confirm inside a dialog.
  Buttons and text fields are 48px tall, with a 1.5px edge, so a field and
  its button line up in a row; a small button is 32px (40px on a coarse
  pointer).
- **Tags** come in three kinds that look different from one another:
  - a static tag (event type, audience, game): a pill in sentence case, not
    interactive. Gray, except an event type, which has its own pale tint
    from the school monogram palette (`tint` on `StatusLabel`);
  - a removable token for an applied filter or a picked value: a light-blue
    pill with a labelled remove button ("Remove Street Fighter 6");
  - a status badge (`StatusLabel`): small uppercase text on a filled pill,
    in navy (Full), info blue, success green, Mint (Going), danger red
    (Cancelled), a blue-to-teal gradient (Site admin, on profiles), or a quiet gray.
- **Event row:** a four-column grid of the date tile, the first game's
  cover, the details, and an arrow. The details are the title with its
  badges, one line with the time and place, and one line with the tags and
  the going count. The whole row is the link, so it has no "View event"
  button. Inside a card the row drops its own border and background.
- **Confirm dialogs:** a white panel over a dark scrim, the heading as a
  question, one sentence on the consequence, and the buttons at the right:
  the cancel label names what is kept ("Keep event"), the confirm label
  repeats the action ("Yes, cancel event").
- **The connection banner** (`.connection-banner`): the Mint "You're going"
  message with a check mark, under the RSVP buttons once the viewer has
  answered Going. Before that, a muted line says a Going answer gets a
  confirmation email. The RSVP buttons fill Azure for whichever answer is
  chosen.

### Phones

Below 42rem:

- The event row keeps the date tile and the details, and drops the cover and
  the arrow. Badges sit above the title, and the title wraps to two lines.
- Two-column pages stack: identity, the facts, the actions (RSVP, Join,
  Follow), then the supporting cards.
- The events filters fold behind a Filters button beside the search field,
  which shows how many are applied. They open in place, two filters to a row
  with no leading icons and an opened menu across the row, and stay open
  while filters are applied. Under 26rem the scope tabs tighten so all four
  fit a 360px screen. Without JavaScript they always
  show.
- Confirm dialogs open as sheets from the bottom, with full-width stacked
  buttons and the confirm on top.
- A row with actions (members, co-organizers, invitations) puts its buttons
  on their own line under the name, at equal widths.
- The header shows the brand, notifications, and a Menu button; the menu is
  a disclosure that pushes the page down, holding the main links and the
  account links.

### Shell

- A white header with a hairline under it: the brand mark (`BrandMark`) and
  the "CGN" wordmark (the link's accessible name is "Campus Gaming
  Network"), the global links (`SiteNavigation`: Home, Events, Teams, Clubs,
  Schools; the current one in Azure 600 with an Azure 500 underline), then
  notifications and the account menu, or Log in and Sign up. Below 42rem the
  links collapse behind the Menu button.
- A deep navy footer with the brand, the footer navigation, and icon links
  to CGN's own social accounts. The accounts are one list in
  `apps/web/src/components/site-social-links.tsx`; an empty list drops the
  icons.
- Every page's `main` shares one 80rem column and gutter (16px on a phone).

### Patterns

Updated for the December 2026 design where #387 changed a page; see the
note under Approved direction.

- **Directory pages** (`/events`, `/teams`, `/schools`): `.directory-heading`
  with the h1 and the page's one action at the right; on events the
  scope tabs; a `FilterToolbar` directly over the results; the results as a stack
  of `DirectoryRow` cards; Previous and Next as small
  secondary buttons. The directories have no left column. The results sit in a
  labelled `DirectoryResults` region: while a filter or page change loads for
  more than 200 ms it is `aria-busy`, softened, with a thin sweep (static under
  reduced motion). After Previous or Next the region scrolls into view and takes
  focus, and "/" outside a text field focuses the first search field.
- **Directory row** (`DirectoryRow`): an identity tile (a calendar
  date, on event rows tinted with the host school's tone (`schoolTone`), a team or club initial, or a school logo or monogram), on event rows
  the first game's portrait cover at a fixed 3:4 size or a controller tile
  (it stands for the games, so event rows list no game names as tags; its
  alt text names them), the copy, and an arrow. The copy is the name in navy
  with its status badges beside it, an event's start time, a muted line with the host
  and the place's name (the street address is left to the detail page; a
  school's own page leaves out the host), and one line of tags and counts
  ("0 interested" is left out; school rows show teams, upcoming events, and
  members, each with an icon, leave out any count that is zero, and show none
  when they cannot be read; the school page header follows the same rule).
  The whole row is one link, so it has no action text; hovering underlines
  the name. An event row gives only the start time and its zone, since the
  calendar tile has the date and the event page has the end. The event page's
  time gives the date once for a one-day event, the year
  only outside the current year, and the time zone once unless it changes
  during the event. A list that stands alone on the page gives each row its
  own card; inside a card rows are split by hairlines. Below 30rem of list
  width the cover and arrow drop out, the badges sit above the name, and the
  name wraps to two lines. The browse API does not return the viewer's RSVP,
  so rows show no Going badge, and cost is left to the event page.
- **Tags** (`StatusLabel`): with no tone, a gray pill for a fact (audience,
  a game), or with `tint` a pale colored one (event type: Game night blue,
  LAN teal, Tournament brown, Watch party rose, Tryout indigo, Meeting
  slate, Workshop plum). With a tone or lifecycle status, a badge in
  small capitals: Upcoming info blue, "Happening now" green, Full navy
  (`strong`), the viewer's Going Mint (`mint`), Cancelled danger. An applied
  directory filter is a light-blue button. The event format is said in the location line.
- **Detail pages** (event, school, club, team): `DetailHero` (a white band
  that meets the site header, with a hairline under it: the breadcrumbs, the
  page's picture, its one h1 in Rubik 700 and its supporting lines, and the
  page's actions at the right). Each entity's picture is the same here as on
  its directory row: an event's first game's portrait cover, else the
  controller tile (a cover that fails to load gives way to it); a team's
  initial; a club's school logo, else the club's initial; a school's logo or
  monogram. Each fact is said once. The event hero holds
  the status, the title, and one line with the event type, host, and school,
  with Edit event and Tournament settings as actions for organizers. Below it,
  a tournament has its section `Tabs`; a regular event has none. The body is
  `.layout-detail.event-layout`: the summary card (`EventSummary`: when with
  the zone's full name and "Add to calendar", place with "Get directions",
  the online link or a note that it is shared with people who are going,
  each game with its cover as the icon, cost with the payment note and link,
  audience, tournament format and external bracket, going or registered
  counts with a bar for how full a capped event is, then the RSVP or
  registration controls and the event link) comes
  first in the page, so a phone shows it under the hero, and sits in a 22rem
  side column on wide screens that scrolls with the page. After an RSVP the
  page returns to `#rsvp`, the RSVP buttons. The main column holds About, Who's
  going or the entrants, requests, Organizers, Updates, Cancel this event
  (organizers), and Report. The team hero holds the school, location, and
  games, with the membership panel in the side column. The school hero holds
  the location, website, and Follow. Section `Tabs` link to existing pages
  only (Overview and Members on teams; Overview, Events, and Teams on
  schools). Other detail bodies are `.layout-detail`: a main column of
  sections and `.panel`s, and a 20rem side column of `.detail-card`s led by
  `KeyInformation`. Below 64rem it is one column.
- **Home**: for a signed-in viewer, a left column (`DirectorySidebar`: "Your
  school" and "Schools you follow" under plain sentence-case headings, the
  second left out when the viewer follows none, long names ending in an
  ellipsis; no section links, since the header is the one global
  navigation), then a
  welcome panel, three event shortcuts under it (My school or Find your
  school, Play online, Browse all events, as white tiles, each icon on a chip of its own color: blue, teal, brown), then "Your upcoming
  events" and "From schools you follow" (up to three rows each, left out when
  empty), then "Events this week" and "More events" (each a Rubik heading over one card per event row),
  then, in a row under them that stacks on a narrow screen, popular schools, "Popular
  games" (hidden when no game has an upcoming public event), and a "Host
  something" panel. The school page's side column shows "Popular games at
  \<school>" under About, on the same terms. Its header shows the school's teams, upcoming events, and members under the location, leaving out any that are zero, or nothing when the counts cannot be read. A visitor gets no left column, and the welcome
  becomes a white band across the page under the header with a large Rubik
  title and the Rocket League and Valorant covers beside it; a screen under
  52rem leaves the covers out. There is no other marketing art or "How it
  works" row.
- **Create and edit forms** (events, teams): breadcrumbs, a sticky numbered
  section nav at the left from 64rem (plain in-page links, not a stepper), and
  one 48rem column with the heading and the form. The section nav is a
  card. The event form (`sectioned-form--cards`) gives each section its own
  card and ends with Cancel at the left and the primary action at the right
  under the last one; shorter sectioned forms stay one card whose sections
  are divided by rules and end in an action bar. There is no live preview (#256).
- **Settings and account**: a left settings nav with no label of its own
  (Profile, Account, Delete account) beside the page, a row of links above it on a phone. Only
  existing sections are listed (#249-#251 track the rest). Deleting the
  account has its own page (`/settings/delete-account`) under a "Danger zone"
  heading: a panel with a full red border, a typed DELETE confirmation, and a final dialog;
  a failed native submission returns there.
- **Authentication**: one centered column: h1, a white form panel,
  a full-width blue submit, and secondary links below.
- **Text pages** (FAQ, Support, Terms, Privacy): `main.prose` at a 46rem
  measure.
- **About**: a dark band that meets the site header holds the h1; a centered column under it has the text sections, four linked
  cards for what you can do, and a donation card with its button.
- **States**: notices are tinted bars with a colored left edge and an icon;
  `Callout` is a light-blue note with rounded corners; error summaries are
  red-framed white boxes that link to each invalid field; empty and
  unavailable states are white panels with a heading and actions.

### Images

- Game covers are portrait and are shown only at portrait sizes (row
  thumbnails, the banner, and key information); they are never stretched or
  cropped into a landscape banner.
- School logos show on white tiles when the bundle has one; otherwise the tile is the school's monogram on its pale tone (`SchoolMark`). Teams always show an initial tile
  (#271). A club shows its school's logo on white, else the club's initial
  (`ClubMark`), on its row and its page alike.
- Essential text and controls are never inside an image.

### States, resilience, and accessibility

- **Route states**: the pending state is a generic skeleton (a heading, a
  filter row, and four directory-row placeholders; the shimmer runs only when
  motion is allowed, and the message stays available to screen readers).
  Error, list-unavailable, and not-found views are `.empty-state` panels with
  a primary and a secondary action. A failure at the root keeps the site
  header and footer (`SiteShell`, rendered by the root route).
  A missing event, team, or school slug answers 404 with its own title,
  `noindex`, and next steps (a missing school links to `/schools?q=` with words
  taken from the slug); error views say so when the browser is offline.
  A path no route matches, including one under a record's page such as
  `/events/<slug>/manage`, answers 404 with the site's not-found view, not the
  record's page. The event edit page answers 403 when it refuses a viewer who
  cannot edit the event or has not unlocked it.
- **Images fail soft**: game covers and school logos share
  `useImageFailure`, which also catches failures before hydration, and fall
  back to the controller tile or the initial in a box of the same size. The
  banner cover loads eagerly with a high fetch priority.
- **Accessibility baseline**: axe reports no WCAG 2.1 AA violations on any
  route at 1440 and 390 wide. Standalone links, summaries, checkboxes, and
  radios are at least 24px tall. Forced-colors rules keep tags, the chosen
  RSVP, current tabs and nav items, focus rings, the calendar tile edge, and
  the banner distinguishable, and reduced motion stops animations as well as
  transitions. Running prose is capped at 68ch.
- **Print**: pages print without the header, footer, navigation, forms, and
  buttons; the banner becomes an outlined white box; external links print
  their URL; people lists print in columns; FAQ answers print open (CSS in
  Chromium, a `beforeprint` handler elsewhere).
- **Icons**: a favicon (SVG, a 32px PNG, and a 16px PNG drawn on the pixel
  grid), an Apple touch icon, a web manifest, and a navy `theme-color` live in
  `apps/web/public` and are linked from the root route.
  `scripts/generate_brand_icons.ts` draws every icon from the brand mark's
  geometry, including the Admin Console's favicons and the docs site's
  favicon and light and dark navigation marks, and prints the paths the
  `BrandMark` components in `apps/web` and `apps/admin` use; run it with
  `node scripts/generate_brand_icons.ts` after changing the mark.
- **Share image**: `apps/web/public/og-default.png` (1200 by 630) shows the
  mark and the Rubik "CGN" wordmark over "Campus Gaming Network" and the
  tagline, on the ink ground with a 10° band. The script does not draw it, so
  redraw it by hand when the mark changes.
- **Social accounts**: `brand/social` holds the profile pictures and banners
  uploaded to the accounts the footer links to (Facebook, X, Instagram,
  LinkedIn, GitHub, Discord), each named for its platform and slot and drawn
  like the share image. They are not served by any app; redraw them with the
  share image when the mark changes.

### Interaction details

- **Directory filters** (`FilterToolbar` in `FilterForm`): search fields,
  then a row of compact filter buttons. Each is a native select ("Any
  type") or a menu (`FilterMenu`, a native disclosure). An applied filter
  turns light blue and shows its value, and "Clear filters" appears while
  any is applied, so the toolbar is its own summary of what is applied. The
  events page has the most filters, so its row sits under the title search:
  a date menu (shortcuts, then a custom range), Game, School, Format, and
  More filters (type, audience, state, Free only, Hide repeats) with a count. A
  menu closes on Escape or a press outside it, and once a choice is applied;
  More filters stays open so several can be set. Schools and
  games are lists that grow into the thousands, so they are never a select:
  events and teams search them (`SearchFilter`), with results under the field
  (each school's logo, each game's cover) and the chosen one shown as a blue
  applied filter with a clear button. The game search asks the catalog by
  name (`GET /games?q=`), and the page names a chosen game with
  `GET /games/:slug`; the whole catalog is never loaded. Schools search by
  name and filter by State. With JavaScript every change applies at once (a
  select or checkbox as it changes, a school or game when chosen or cleared,
  a name search on Enter, a custom date range on Apply dates), focus returns
  to the control that made it or its menu's button, and
  the results are announced politely. Without JavaScript the toolbar is a
  GET form with an Apply filters button, each search filter is a select of
  the chosen item and search matches, and a "Search schools / Search games"
  form above it loads matches (`school_q`, `game_q`). An empty filtered
  result names the filters and offers to remove the most restrictive one. A
  scope tab fixes its own filter (Online the format, Tournaments the type, My
  school the school): that filter shows as a dashed button with a lock, its
  value is kept in a hidden input, and Clear filters keeps the tab. The tab
  is named in the URL (`scope`), so choosing the same filter under All
  events (Format: Online) stays on All events and leaves the filter editable.
- **Page changes**: after an in-app navigation to a different page,
  `RouteAnnouncer` moves focus to the new page's h1 (without scrolling, so
  scroll restoration still decides) and announces its title politely. The
  first load, search-only changes such as filters, and hash links are left
  alone.
- **Touch targets**: on coarse pointers, header and settings links,
  pagination, text actions, form controls, and checkbox labels are at least
  44px tall, and small icon buttons (a search filter's clear, the notice
  dismiss) get an invisible 44px hit area, so the look does not change. Hover
  effects sit inside `@media (hover: hover)`.
- **No swap on hydration**: a control that needs JavaScript (the search
  filters, the school and game fields on forms) renders its live markup from
  the first paint, and its no-JavaScript fallback sits in `<noscript>`. The
  document head's noscript style hides `.live-only` and shows the toolbar's
  Apply filters button, and a live control's hidden field takes its name only
  after hydration, so exactly one control submits either way. Nothing
  appears and then disappears while a page loads.
- **Repeating events**: the new-event form shows "Repeat until" only once a
  repeat interval is chosen (CSS `:has()`, so it works without JavaScript);
  a date left in it while the event does not repeat is not sent.
- **Long forms**: event, team, club, and support forms show a character count
  on fields with a length limit; the profile page does not. The count
  (`CharacterCount` through `FormField characterCount`) counts bytes the
  way the API does, reads "You can enter up to N characters" without
  JavaScript, and announces politely after typing pauses. The section nav
  marks the section in view with `aria-current="location"` (JavaScript only).
  The start and end labels name the chosen time zone. A new event's time
  zone is the host school's (from its state, the zone most of the state
  keeps), following the host school picker until the organizer picks a zone;
  the profile's zone is the fallback. Choosing the Tournament type renames the
  submit button "Create and set up tournament", and creating the event opens
  its tournament settings.
- **Event page actions**: on devices with the Web Share API, Share opens the
  native sheet; Copy link stays as the fallback with a visible, announced
  confirmation. "Add to calendar" is a text link under the
  time. Times break only between whole pieces (date, each time, zone). An
  online or hybrid event's summary card shows the meeting link and
  a "Join online" button to people going and to organizers (the API sends
  the link to no one else); others see that the link is shared with people
  who are going. Place text never depends on whether the link is present.
- **Dates**: the calendar tile shows the month, day, and weekday in the
  event's zone, so an event row's text gives only the time ("3:45 PM – 6:45
  PM CDT"), naming the end date only when the event ends on a later day. The
  event page keeps the full date and time. On event rows the tile is the only
  place the date appears, so screen readers read it. An event in progress
  shows a green "Now" there instead of a "Happening now" tag; the event page
  says "Happening now" and when it ends in green text under its title. For an upcoming
  event starting today or tomorrow, the tile's weekday becomes a solid blue
  "Today" or "Tomorrow" label, computed in the event's zone from the moment the
  page was rendered (the root loader's `renderedAt`), which the browser
  hydrates with, so it is in the server HTML and never swaps in late. Counts use thousands
  separators.
- **Event type tags**: Tournament carries a trophy icon, Meeting a
  presentation icon, and Workshop a cog, before the word, on event rows and
  the event page. The word always carries the meaning.

### Second pass (pickers, feedback, flows)

- **Interaction states**: every control uses one 120ms ease transition (none
  under reduced motion). Hover, on pointer devices only, tints neutral
  surfaces `--color-subtle`, and pressed is one step darker; every button
  presses down 1px. Elements whose parent clips them (directory rows, tabs,
  nav items) draw the yellow and black focus ring inside their own box.
  Disabled is `not-allowed` with muted text and a dashed edge, not faded;
  pending (`aria-busy`) shows the wait cursor; an invalid field keeps its 1px
  border plus an inset red ring, so nothing shifts.
- **Pickers**: the game field (`GameSelect`) and the school field
  (`SchoolSearchSelect`) are comboboxes with a listbox (arrow keys, Enter to
  add or choose, Escape to clear). Enter in the search box never submits the
  form. The game field is one search: games already on Campus Gaming Network
  show at once and IGDB results follow after a pause, under group headings,
  each with its portrait cover or the controller tile. Any number of catalog
  games and up to five IGDB games can be added; chosen games are listed with
  their covers and a Remove button, and nothing is saved until the form's own
  button is pressed, on the profile's game lists too. School results and the chosen-school card
  show the school's logo or initial; the card has a Change button. Signup,
  settings, and the team form use the same school field. Submitted field
  names and the no-JavaScript fallbacks are unchanged.
- **Feedback**: a success notice can be dismissed once the page is
  interactive and is announced through a polite status region filled after
  hydration; a failure notice is `role="alert"` and stays. A submitting form
  gets `aria-busy` and a small spinner in its submit button. The error
  summary is the GOV.UK pattern ("There is a problem" and links to fields).
  `ConfirmDialog` starts on the safe action, traps focus, closes on Escape or
  the backdrop (not while saving), locks page scroll, and stacks its buttons
  on phones.
- **Event form**: sections run basics, when, where, games and capacity,
  cost, then visibility. With JavaScript it mirrors the server's rules (end
  after start, the repeat rules, the private password) in
  `event-form-validation.ts`, fills the end time two hours after the start
  until the organizer changes it, shows payment fields only for Paid, and
  shows the place and address only for in-person and hybrid events and the
  online link only for online and hybrid ones; without JavaScript every
  field shows and the server is the only check. The private password shows
  only while Private is selected, by CSS, so that works without JavaScript.
- **Sign up and log in**: email fields use the email keyboard and no
  autocorrect; a new password's label states its minimum length
  ("Password (8+ characters)") on signup, reset, and change password, with no
  line under the field, and a common password is refused by the API with an
  inline error; signup has no time zone
  field and sends the device's zone in a hidden input (Pacific without
  JavaScript), and settings offers a pick list of time zones; login errors add a next step (reset the
  password, resend verification, wait); expired verification and reset links
  offer a new one.
- **Team page**: the membership panel is titled for the viewer ("Join this
  team" or "Your membership"), and Transfer ownership sits under a red
  rule apart from the captain list (a rule, not a box, since it is inside
  the manage card). On a phone each member's actions take their own line
  under the name at equal widths, as do the event's co-organizer actions.
  The create form gives each section its own card, as the event form does.
- **Profiles and account**: profiles never show a filler bio or a raw ID; an
  empty bio is a prompt on your own profile and absent for others, and a
  missing school reads "No home school listed". Your schools lists
  the home school, followed schools, then events at the followed schools.
- **Profile, people, and notifications**: a profile opens on the same white
  band as the detail pages. A people page's list stands alone, so each
  person is a card; a people preview inside a card keeps hairlines. An
  unread notice is a white card with a bold title, an Azure dot, and a
  "New" badge; a read notice sits on the canvas color with a plain title.
- **Home and school pages**: the event list rules and the home page's two
  sections are in [01 — Product](./01-product.md#discover). A wordmark logo stays out of square tiles and shows wide in the
  school page's About card.
- **Text pages**: Terms and Privacy show an "On this page" list when a policy
  version defines three or more sections; FAQ links open and scroll to their
  question, and each answer has a copy-link button.

## Shared component inventory

The routes should converge on these reusable pieces as they are migrated. The
status column says which already exist and where.

| Component          | Responsibilities                                                     | Status                                                                                                                                                                                                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SiteShell`        | Header, navigation, authentication actions, footer, skip link        | Built: `apps/web/src/components/site-shell.tsx`; the root route renders it around every page and around its error view                                                                                                                                                                                                   |
| `Breadcrumbs`      | Trail of parent pages ending in the current page                     | Built: `apps/web/src/components/breadcrumbs.tsx`; used on event, school, and team pages                                                                                                                                                                                                                                  |
| `PageHeading`      | Identity mark, heading, supporting line, tags, optional actions      | Built: `apps/web/src/components/page-heading.tsx`. `PageHeading` is the detail pages' header; `PageIntro` in the same file is the `.page-heading` (or `variant="directory"`, `.directory-heading`) header of directory, form, settings, and static pages                                                                 |
| `KeyInformation`   | Description list of an entity's facts in the side panel              | Built: `apps/web/src/components/key-information.tsx`; used on event, school, and team pages                                                                                                                                                                                                                              |
| `ButtonLink`       | Primary and secondary router links drawn as buttons                  | Built: `apps/web/src/components/button-link.tsx`                                                                                                                                                                                                                                                                         |
| `Button`           | Primary, secondary, quiet, destructive, loading, disabled            | Built: `apps/web/src/components/button.tsx` (`variant` primary, secondary, or destructive, and `size="small"`). A submit button with no variant is drawn as primary. Pending forms disable the button and change its label; there is no quiet style yet                                                                  |
| `Surface`          | White bounded panel on the canvas                                    | Built: `apps/web/src/components/surface.tsx` (`variant` panel, flush, action, card, or empty, over the `.panel`, `.panel--flush`, `.action-panel`, `.detail-card`, and `.empty-state` classes in `styles.css`)                                                                                                           |
| `DirectoryRow`     | Identity tile, name, meta line, neutral labels, counts, one action   | Built: `apps/web/src/components/directory-row.tsx`; used by `EventCard` and the team and school directories                                                                                                                                                                                                              |
| `FilterToolbar`    | Search fields, filter buttons that show their value, Clear filters   | Built: `apps/web/src/components/filter-toolbar.tsx` (`FilterForm`, `FilterKeyword`, `FilterMenu`, `FilterMenuLinks`, `FilterSelect`, `FilterDate`, `FilterToggle`, `LockedFilter`, `ClearFiltersLink`, `NoScriptFilterSearch`) and `search-filter.tsx` (`SearchFilter`); used on the event, team, and school directories |
| `DirectorySidebar` | Section links, the viewer's home school, and followed schools        | Built: `apps/web/src/components/directory-sidebar.tsx`; used by `/` only, with its data from `loadDirectorySidebar` in `apps/web/src/features/account-slice/account.functions.ts`                                                                                                                                        |
| `EventRow`         | Calendar-tile date, lifecycle label, event facts, `View event`       | Built as `EventCard` on `DirectoryRow`: `apps/web/src/features/event-slice/event-card.tsx`; the account dashboard uses `DirectoryRow` too                                                                                                                                                                                |
| `DetailHero`       | White band with a game cover, logo, or monogram, the h1, and actions | Built: `apps/web/src/components/detail-hero.tsx`; used on event, school, and team pages                                                                                                                                                                                                                                  |
| `FormSectionNav`   | Numbered, sticky in-page links to a long form's sections             | Built: `apps/web/src/components/form-section-nav.tsx`; used on the event and team forms                                                                                                                                                                                                                                  |
| `StatusLabel`      | Text plus color for event, account, invitation, and request state    | Built: `apps/web/src/components/status-label.tsx` as `.tag`: neutral, or `tone` info, success, warning, or danger, with lifecycle tones from `status`                                                                                                                                                                    |
| `Avatar`           | Deterministic generated identity with accessible fallback initials   | Built: `apps/web/src/components/avatar.tsx`                                                                                                                                                                                                                                                                              |
| `SchoolMark`       | A school's logo on white, or its monogram on its pale tone           | Built: `apps/web/src/components/school-mark.tsx`; monogram and tone from `school-identity.ts`; used in directories, pickers, the sidebar, Your schools, profiles, and people pages                                                                                                                                       |
| `Tabs`             | Keyboard-accessible local navigation and selected state              | Built: `apps/web/src/components/tabs.tsx` (`Tabs` and `TabLink`); used on the school page, the event attendee page, and the events directory's scope tabs                                                                                                                                                                |
| `FormField`        | Label, help text, control, validation text, described-by wiring      | Built: `apps/web/src/components/form-field.tsx` wires the label, control, and validation text; forms have no help text; `.form-help` is for status lines such as "No one has registered yet."                                                                                                                            |
| `ErrorSummary`     | Page-level failure summary with links to invalid controls            | Built as `FormErrorSummary`: `apps/web/src/components/enhanced-mutation.tsx`                                                                                                                                                                                                                                             |
| `RSVPControl`      | Current RSVP plus Going, Maybe, and Can't go choices                 | Built: `apps/web/src/components/rsvp-control.tsx`; used on the event page                                                                                                                                                                                                                                                |
| `Notice`           | Page-level success, information, warning, and error feedback         | Built as `PageNoticeView`: `apps/web/src/components/page-notice-view.tsx`, covering success and error                                                                                                                                                                                                                    |
| `Callout`          | Filled, icon-led note for reassurance or a heads-up (not an alert)   | Built: `apps/web/src/components/callout.tsx` (`info`, `lock`, and `shield` icons, and an optional action beside the note)                                                                                                                                                                                                |
| `CalendarDate`     | Calendar-page tile for an event start date (month, day number)       | Built: `apps/web/src/components/calendar-date.tsx`; used by event rows, the account dashboard, and the event page header                                                                                                                                                                                                 |
| `Toast`            | Short live-region confirmation for enhanced interactions             | Planned                                                                                                                                                                                                                                                                                                                  |
| `Dialog`           | Focus-managed confirmation for destructive or high-impact actions    | Built as `ConfirmDialog`: `apps/web/src/components/confirm-dialog.tsx`                                                                                                                                                                                                                                                   |
| `RouteState`       | Loading, empty, unavailable, forbidden, and not-found states         | Built: `apps/web/src/components/route-boundaries.tsx` (`RoutePending`, `RouteErrorView`, `ListUnavailable`, and the default boundaries)                                                                                                                                                                                  |

Components must render useful server HTML before hydration. Enhanced controls
must preserve the existing native form fallback.

### Surfaces

Panels and detail cards use `--color-card` (white) with a
`--color-card-border` hairline on the light-gray canvas. A detail card has no
rule under its heading, and a form in a detail card drops its own box, so
nothing bordered sits inside it. A card with a heading and a list
(`.panel--flush`, such as "Events this week") has no rule between the heading
and the items or between items; spacing sets them apart. The footer and
form controls are white, and the header is navy. Form control edges use
`--color-control-border` (`#6f777b`), because the handoff's `#b1b4b6`
separator gray is below 3:1 against white. A `Callout` is a light blue tint
with rounded corners and no edge bar.

### Where shared styles live

Styles for a component that renders in more than one route area (the
directory row, identity banner, tabs, breadcrumbs, sidebar, people lists, the
form-page layout, and choice cards) live in `apps/web/src/components.css`.
The root route loads it after `styles.css`, so the component looks the same on
every page. A route area's own stylesheet (`events.css`, `teams.css`,
`account.css`) holds only rules for that area's markup and is linked from that
area's routes. When a component starts rendering in another area, move its
rules into `components.css` rather than adding a stylesheet link to the new
route.

Every rule sits in a cascade layer. `styles.css` declares the order, lowest
to highest: `base` (tokens and bare-element defaults), `components` (the
shell, layouts, and shared components), `features` (a route area's own
sheet), `overrides` (disabled and pending states, touch target sizes, and
what print must force, which no route rule may undo), and `utilities`
(single-purpose classes such as `.visually-hidden` and `.muted`). A later
layer wins whatever the specificity, so a route's sheet overrides a shared
component with a plain class selector. Do not use `!important` to win: put
the rule in the layer that should win, or, within one layer, match the
weight of the rule it competes with. The reduced-motion resets are the only
exception. Wrap a new route stylesheet in `@layer features { ... }`; a
rule outside every layer would outrank all of them, and
`apps/web/tests/stylesheet-layers.test.ts` fails if one appears. Rules nest
with native CSS nesting (`&:hover`, `@media` inside a rule); the build
flattens it for older browsers.

### Style guide page

`/styleguide` shows the tokens, type, buttons, forms, and every shared
component and state on one page, each labelled with its component and file, rendered by the real components against made-up fixtures in
`apps/web/src/features/styleguide/fixtures.ts`. It makes no API calls. It
serves locally and on staging; production (`DEPLOYMENT_ENV=production`)
answers not found. The
token lists are read from the first `:root` block of `styles.css`, so a new
token appears there without an edit.

The page is reachable in every environment, is marked `noindex`, and is not
linked from the header or footer. When a shared component is added or gains a
variant, add it to `apps/web/src/routes/styleguide.tsx`. The RSVP control is
still route-local markup rather than a component, so the page repeats it and
must be updated by hand when it changes. The school and team rows are `DirectoryRow`, but each route passes its
own fields, so the page repeats those calls.

## Route and state matrix

### Current backend support

These screens can be implemented against existing routes and contracts:

| Experience            | Existing route                       | Required states                                                                                              |
| --------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Public homepage       | `/`                                  | Events/schools available, empty, unavailable                                                                 |
| School directory      | `/schools`                           | Search, filtered, empty, unavailable, pagination                                                             |
| School page           | `/schools/:slug`                     | Active, empty, followed/unfollowed, unavailable                                                              |
| Event discovery       | `/events`                            | Scope tabs, filters, empty, unavailable, lifecycle labels, pagination                                        |
| Event detail          | `/events/:slug`                      | Upcoming, live, full, ended, private/locked, unavailable                                                     |
| Create event          | `/events/new`                        | Default, validation errors, submitting, success                                                              |
| Edit event            | `/events/:slug/edit`                 | Editable, forbidden, validation errors, cancelled; Organizers section for the creator and for a co-organizer |
| Co-organizer invite   | `/organizer-invite`                  | Signed out (to login and back), accept, invalid, wrong account                                               |
| Event attendees       | `/events/:slug/people`               | Going and Maybe tabs, empty, unavailable, pagination                                                         |
| Tournament settings   | `/events/:slug/tournament`           | Create, edit, status moves, fixed entry type once registered, not a tournament, forbidden, cancelled, ended  |
| Event updates         | `/events/:slug/activity`             | Editor view with authors, public view, empty, unavailable, pagination; Updates section on the event page     |
| School people         | `/schools/:slug/people`              | Members, empty, unavailable, pagination                                                                      |
| Team people           | `/teams/:slug/people`                | Members with roles, empty, unavailable, pagination                                                           |
| Team directory        | `/teams`                             | Search/filter, empty, unavailable, pagination                                                                |
| Team page             | `/teams/:slug`                       | Public, member, joinable, management controls                                                                |
| Authentication        | `/login`, `/signup`, password routes | Default, validation, pending, recovery, verification                                                         |
| Public profile        | `/users/:public_id`                  | Populated, minimal, unavailable, not found                                                                   |
| Your own pages        | `/account/{events,schools,teams}`    | Populated, empty, unavailable; `/account` redirects to Your events                                           |
| Edit profile          | `/settings/profile`                  | Default, validation, saved, unavailable                                                                      |
| Your data             | `/settings/data`                     | Download (wrong password, rate limited, failed), correction links                                            |
| Notifications         | `/notifications`                     | Unread and read, empty, unavailable, older pages; header bell with an unread count                           |
| Support and reporting | `/support`, event report forms       | Default, validation, submitted, unavailable                                                                  |
| Information pages     | Static routes                        | Normal, not found                                                                                            |

### Existing data that needs a new web surface

- Per-user notifications have persistence foundations, but the product docs
  intentionally defer the authenticated API and inbox UI.
- The dashboard can use existing upcoming RSVP and followed-school activity
  responses before richer invitations or notifications are added.
- The Admin Console already owns moderation operations; public-site moderation
  controls must not be copied into `apps/web`.

### Product and backend expansion required

The following mockups stay as future specifications until their owning source
documents are updated and their contracts are implemented:

- Event waitlists and promotion.
- Attendee administration and event check-in.
- Team invitation links and invitation acceptance.
- Organizer announcements and delivery history.
- Personalized recommendation preferences.
- Member directory discovery preferences.
- Post-event standings, media, recaps, and feedback.
- Connected third-party accounts.
- Organizer-approval workflow.
- User-facing appeal workflow.

## Interaction contracts

### RSVP

- The event header's panel asks "Are you going?" above the choices.
- Choices are one row of three submit buttons: Going (`yes`), Maybe
  (`maybe`), and Can't go (`no`). The chosen one carries `aria-pressed` and is
  filled in Azure whichever it is; a Going answer adds the Mint "You're
  going" confirmation under the buttons.
- Going counts toward capacity; Maybe and Can't go do not.
- A full event blocks a new Going response but does not prevent an existing
  Going attendee from changing their response. An ended event disables every
  choice and says RSVPs are closed; the chosen one keeps its fill.
- While a save is pending the buttons are `aria-disabled` rather than
  disabled, so keyboard focus stays on the pressed button. Native form
  submission remains valid.
- "I'm interested" is a separate toggle under the choices.

### Tournament registration

- On an event with tournament settings, `RegistrationPanel`
  (`apps/web/src/features/tournament-registration/registration-panel.tsx`)
  takes the RSVP panel's place: a summary ("Solo · 3 of 16 registered"), then
  one of not open yet (organizers only), open, full, closed, requested, or
  registered, and "I'm interested" under it.
- In an approval tournament the panel's heading and buttons read "Request to
  join". Requested shows the waiting request with Cancel request. On a
  paid event the open panel also shows the payment note and link.
- Open solo registration is one Register button; open team registration is one
  form per team the viewer owns or captains, with a checkbox for each member
  and the roster size in its legend ("Pick 2 to 3 players for Knights"). Each form says that entering shows the
  entrant's name to anyone signed in.
- Registered shows the entry (and its team) with Withdraw for the solo player
  or the team's owner and captains while registration is open.
- `EntrantsCard` replaces "Who's going": entrants in seed order, team rosters
  after the team's name, solo entrants as "Seed 3" for visitors, and Remove
  for organizers until the tournament starts. Every control is a native form.
- `RequestsCard` (organizers of an approval tournament) lists the pending
  requests oldest first, each with Approve, Decline, and Remove until the
  tournament starts.

### Tournament settings

- `/events/:slug/tournament`
  (`apps/web/src/features/tournament-settings/settings-panel.tsx`) is for the
  event's organizers; anyone else sees why they can't change it. The event
  page's Manage event panel links to it ("Set up tournament", then
  "Tournament settings") on a tournament-type event, which also lands there
  when it is created, and stays up after the
  event ends while the tournament is in progress, so it can be completed.
- `StatusPanel` shows the status and only the moves the API allows: open
  registration, delete, or cancel a draft; start (two or more entrants), back
  to draft (no entrants), or cancel while registration is open; complete or
  cancel once started; and only complete after the event ends. Cancelling asks
  first once the page is interactive.
- `SettingsForm` creates or replaces the settings: the game (one of the
  event's), solo or team entry with team size and substitutes, the cap, the
  close time in the event's time zone, open or organizer-approval
  registration, a bracket link to another site, rules, and prizes. The status
  panel says how many requests are waiting and links to them. Once anyone has
  registered, the entry type and team size are shown as text and sent
  unchanged. A refusal comes back as a notice in words.
- While settings exist, changing the event's type or the tournament's game
  is refused with an error; the form does not explain it up front.
- A tournament with a bracket link gets a Bracket card in the event page's side
  column: "Bracket on start.gg" (Challonge, Battlefy, or the site's host for
  anything else), opening in a new tab and announced as an external site. It
  is never embedded.
- A tournament event replaces the Overview and Going tabs with its own
  (`apps/web/src/features/tournament-bracket/`): Overview, which previews the
  first 8 entrants in seed order with "See all" when there are more, Players or
  Teams (`/events/:slug/entrants`), the full list, where organizers remove an
  entry until the start and land back on the tab, Bracket (`/events/:slug/bracket`, once
  generated), Rules and Prizes (`/events/:slug/rules` and `/prizes`, when
  written), and Schedule (`/events/:slug/schedule`) once any match has a time.
  A tab shows only when its section has content, and each is a plain link. The
  schedule lists the timed matches by day and time in the event's time zone.
- The bracket is one list of rounds, each a list of matches. On a wide screen
  the rounds sit left to right on a grid of first-round rows, each match
  centred between the two that feed it and joined to them by lines, with
  "Jump to round" links and horizontal scrolling. On a phone the same rounds
  stack, so the round-by-round list and the bracket can't disagree. A
  first-round bye shows as its entrant on a dashed card. Each match is one
  link to its page, named with both sides, their seeds and scores, and the
  outcome. A match being played has a navy "In progress" badge on its top
  edge, which keeps it the same height as the rest; the viewer's next-match
  card says "In progress" the same way and has an Azure edge. Live red is
  not used, since matches have no livestream.
- A match's page (`/events/:slug/matches/:id`) shows both sides, the score,
  the status, and where the winner goes. Organizers get two native forms
  there: the winner and both scores, or a walkover naming who advances. A
  result can be corrected until the winner's next match has one. Until a
  match has a result, organizers also set or clear its time there, read in
  the event's time zone. The settings
  page has "Generate bracket" while the tournament is in progress.
- The settings page's Seeds panel lists the entrants with a seed number each,
  saved with a native form, while registration is open or the tournament is
  in progress. The numbers must be 1 to the number of entrants, each once.
  Once a match has a result, the order is shown as text instead.

### People lists

- Signed-in viewers see who is part of an event (Going, with Maybe on its own
  tab; Interested stays a count), a school (home-school members), and a team
  (members with roles): the first eight on the page of the event, school, or
  team, and every page at `/events/:slug/people`, `/schools/:slug/people`, and
  `/teams/:slug/people`. Visitors keep the existing counts and see a log-in
  prompt, and the full pages send them to `/login`. The pages are `noindex`,
  `private, no-store`, and paginated with native Previous and Next links, and a
  list that cannot load leaves the entity page up. Anyone who turned off "Show
  me in member lists" on the Edit profile page is left out.

### Forms

- Preserve entered values on validation failure.
- Render a page-level summary before the first field.
- Repeat each message beside its field and connect it with `aria-describedby`.
- Focus the summary after an enhanced failed submission.
- Loading copy describes the actual action: `Saving…`, `Publishing…`, or
  `Sending…`.

### Dialogs and destructive actions

- Cancellation, deletion, ownership transfer, suspension, and revocation use
  an explicit confirmation step.
- Focus moves into the dialog, stays inside while open, returns to its trigger,
  and closes with Escape unless an irreversible request is pending.

### Notices

- Success confirmations use a polite live region.
- Validation and request failures use `role="alert"` only when newly rendered.
- Color is always paired with a label or explanatory text.

## Responsive acceptance criteria

- No horizontal document overflow at 320 CSS pixels.
- Primary actions remain at least 44 CSS pixels high on coarse pointers.
- Two-column detail layouts stack in reading order: identity, actions, details,
  supporting panels.
- Event rows keep the date, title, and status readable at 320 CSS pixels; a
  long title wraps to two lines before it is cut off.
- Filters wrap or stack; they do not create an internal horizontal scroller.
- Tables use a deliberately responsive row layout or a bounded table scroller.
- Server-rendered controls are not used until hydration and router navigation
  have settled in JavaScript-enabled browser tests.

## Accessibility acceptance criteria

- One `main` landmark and one visible `h1` per route.
- Route changes focus the new page heading.
- Visible focus is a 3px Azure 500 ring with a 2px gap (drawn inside the box
  where a parent clips it), at 3:1 or better against what surrounds it.
  `tests/design-token-contrast.test.ts` checks every token pair the site
  draws.
- Menus, tabs, dialogs, and form errors are keyboard accessible.
- Status is never expressed by color alone.
- All informative images have useful alternative text; decorative imagery is
  hidden from assistive technology.
- Reduced-motion preferences remove nonessential transitions.
- Automated axe checks and manual keyboard review pass at desktop and mobile
  widths. The standard is WCAG 2.1 level AA: the browser suites for web and
  admin scan with `@axe-core/playwright` using the `wcag2a`, `wcag2aa`,
  `wcag21a`, and `wcag21aa` tags, and any violation of any impact fails.
- A control a keyboard user just pressed is not disabled while its request is
  pending, because that drops focus to the page body. Use `aria-disabled` and
  ignore repeat submits.

## Deterministic design fixtures

Browser tests should cover fixed fixtures for:

- Upcoming, happening-now, full, and ended events.
- An authenticated viewer with Going, Maybe, and No RSVP states.
- Locked and unlocked private events.
- Active and empty schools.
- Populated and empty browse results.
- API-unavailable browse results.
- Valid and invalid create-event submissions.
- Member, captain, organizer, and signed-out views.
- Active, suspended, and deleted-account boundaries where supported.

Fixtures must not depend on the wall clock, random collisions, or test order.

## Delivery sequence

1. **Foundation:** tokens, light-only shell, navigation, buttons, fields,
   surfaces, focus, and responsive rules.
2. **Discovery:** homepage, school directory/pages, event directory, and team
   directory/pages.
3. **Participation:** event detail, private-event gate, Interested, editable
   RSVP, capacity, and account dashboard.
4. **Accounts:** login, signup, recovery, verification, profile, and account
   settings.
5. **Organizer work:** sectioned event form, edit/cancel flows, team creation,
   and team management supported by current APIs.
6. **System quality:** route states, validation summaries, accessibility,
   responsive checks, and screenshot regression coverage.
7. **Future product work:** implement only after the source-of-truth product,
   schema, API, permission, and roadmap documents authorize it.

## Validation for each browser-visible batch

Run, in order:

1. `pnpm run fmt`
2. `pnpm run typecheck:web`
3. `pnpm run lint:web`
4. `pnpm run test:web`
5. `pnpm run build:web`

The Playwright suites (`pnpm run test:e2e:web:dev` and `test:e2e:web`) are
paused while the UI changes quickly; see `CLAUDE.md`. When they resume, the
production suite must run immediately after the production build because it
serves the existing `apps/web/.output` bundle.
