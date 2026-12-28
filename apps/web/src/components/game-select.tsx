import { useHydrated } from "@tanstack/react-router";
import { X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  gameSearchResponseSchema,
  gamesListedField,
  keptGameIDsField,
  type GameSearchMatch,
} from "../features/game-picker/contracts";
import { searchCatalogGames } from "../features/game-picker/game-filter-options";
import { GameTile } from "../features/game-picker/game-tile";
import {
  gameMatchCoverURL,
  gameMatchTitle,
  maximumPickedGames,
} from "../features/game-picker/picker-helpers";
import {
  catalogGamesFromSummaries,
  chosenGameFields,
  chosenGameName,
  gameKey,
  gameOptions,
  gameSelectMessage,
  type CatalogGame,
  type ChosenGame,
  type GameSearchState,
} from "../features/game-picker/game-select-helpers";
import { FieldError } from "./enhanced-mutation";
import { isListboxKey, nextActiveIndex } from "./listbox-navigation";

const searchDelayMilliseconds = 250;

/**
 * One field for a form's games. The empty box offers `suggestions`; typing
 * searches the games already on Campus Gaming Network and, from two letters,
 * IGDB. Enter or a click chooses one, and every chosen game is listed below
 * with its cover and a Remove button. Nothing is saved until the form is
 * submitted. A catalog game is submitted as `game_ids`, an IGDB game the
 * catalog does not hold as `igdb_game_ids` (at most five). The search field is rendered from the first paint,
 * so nothing swaps when the page hydrates. Without JavaScript it is hidden
 * (the `live-only` rule in the document head) and the form's own `fallback`
 * control (a multi-select or checkboxes) takes its place.
 * The "Game not listed?" field works either way.
 */
export function GameSelect({
  catalogOnly = false,
  errorId,
  errors,
  excludeIDs,
  fallback,
  initialGames = [],
  label,
  optional = false,
  otherGameContext,
  otherGameErrorId,
  otherGameErrors,
  suggestions,
}: {
  /**
   * Offer only games already on CGN: no IGDB search and no "Game not
   * listed?" field, for a form whose API takes catalog games alone.
   */
  catalogOnly?: boolean;
  errorId: string;
  errors?: string[];
  /** Games never offered, such as those already in a profile list. */
  excludeIDs?: string[];
  fallback: ReactNode;
  /** The games already chosen (an edited event's), kept even if retired. */
  initialGames?: CatalogGame[];
  label: string;
  /** Mark the field "(optional)": an event may have no game, a team may not. */
  optional?: boolean;
  /**
   * Names which list the "Game not listed?" field adds to, for a screen
   * reader, where a page has one game field per list.
   */
  otherGameContext?: string;
  otherGameErrorId?: string;
  otherGameErrors?: string[];
  suggestions: CatalogGame[];
}) {
  const enhanced = useHydrated();
  const listID = useId();
  const statusID = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // The two searches answer in either order, so the highlight follows a game,
  // not a position that a late answer could give to another game.
  const [activeKey, setActiveKey] = useState<string>();
  const [catalogMatches, setCatalogMatches] = useState<CatalogGame[]>([]);
  const [catalogState, setCatalogState] = useState<GameSearchState>("idle");
  const [igdbMatches, setIGDBMatches] = useState<GameSearchMatch[]>([]);
  const [igdbState, setIGDBState] = useState<GameSearchState>("idle");
  const [chosen, setChosen] = useState<ChosenGame[]>(() =>
    initialGames.map((game) => ({ kind: "catalog", game })),
  );
  const [announcement, setAnnouncement] = useState("");

  const trimmed = query.trim();
  const chosenCatalogIDs = new Set(
    chosen.flatMap((item) => (item.kind === "catalog" ? [item.game.id] : [])),
  );
  const chosenIGDBIDs = new Set(
    chosen.flatMap((item) =>
      item.kind === "igdb" ? [item.match.igdb_id] : [],
    ),
  );
  const igdbCount = chosenIGDBIDs.size;
  const options = gameOptions({
    catalog: trimmed ? catalogMatches : suggestions,
    igdb: trimmed ? igdbMatches : [],
    excludeIDs,
  });
  const catalogCount = options.filter(({ kind }) => kind === "catalog").length;
  const activeIndex = options.findIndex(
    (option) => gameKey(option) === activeKey,
  );
  const showList = open && options.length > 0;

  useEffect(() => {
    setActiveKey(undefined);
    const searchIGDB = !catalogOnly && trimmed.length >= 2;
    if (!trimmed) setCatalogMatches([]);
    if (!searchIGDB) setIGDBMatches([]);
    setCatalogState(trimmed ? "loading" : "idle");
    setIGDBState(searchIGDB ? "loading" : "idle");
    if (!trimmed) return;

    const controller = new AbortController();
    const { signal } = controller;

    async function readCatalog() {
      try {
        const games = await searchCatalogGames(trimmed, signal);
        if (signal.aborted) return;
        setCatalogMatches(catalogGamesFromSummaries(games));
        setCatalogState("done");
      } catch {
        if (signal.aborted) return;
        setCatalogMatches([]);
        setCatalogState("error");
      }
    }

    async function readIGDB() {
      try {
        const response = await fetch(
          `/api/games/igdb-search?${new URLSearchParams({ q: trimmed })}`,
          { signal },
        );
        if (signal.aborted) return;
        if (response.status === 429) {
          setIGDBMatches([]);
          setIGDBState("limited");
          return;
        }
        if (!response.ok) throw new Error("game search failed");
        const { games } = gameSearchResponseSchema.parse(await response.json());
        if (signal.aborted) return;
        setIGDBMatches(games);
        setIGDBState("done");
      } catch {
        if (signal.aborted) return;
        setIGDBMatches([]);
        setIGDBState("error");
      }
    }

    const timer = window.setTimeout(() => {
      void readCatalog();
      if (searchIGDB) void readIGDB();
    }, searchDelayMilliseconds);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [catalogOnly, trimmed]);

  useEffect(() => {
    if (activeIndex < 0) return;
    document
      .getElementById(`${listID}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listID]);

  function isChosen(option: ChosenGame): boolean {
    return option.kind === "catalog"
      ? chosenCatalogIDs.has(option.game.id)
      : chosenIGDBIDs.has(option.match.igdb_id);
  }

  function isBlocked(option: ChosenGame): boolean {
    return option.kind === "igdb" && igdbCount >= maximumPickedGames;
  }

  function add(option: ChosenGame) {
    if (isChosen(option) || isBlocked(option)) return;
    setQuery("");
    setOpen(false);
    setChosen((current) => [...current, option]);
    setAnnouncement(`${chosenGameName(option)} chosen.`);
  }

  function remove(item: ChosenGame) {
    setChosen((current) => current.filter((other) => other !== item));
    setAnnouncement(`${chosenGameName(item)} removed.`);
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const key = event.key;
    if (isListboxKey(key) && options.length > 0) {
      event.preventDefault();
      setOpen(true);
      const next = options[nextActiveIndex(activeIndex, options.length, key)];
      setActiveKey(next && gameKey(next));
    } else if (key === "Enter") {
      // Enter adds the highlighted game; it never submits the form.
      event.preventDefault();
      const option = options[activeIndex];
      if (showList && option) add(option);
    } else if (key === "Escape" && (query || open)) {
      event.preventDefault();
      setQuery("");
      setOpen(false);
    }
  }

  const message =
    announcement ||
    gameSelectMessage({
      query: trimmed,
      catalogState,
      catalogCount,
      igdbState,
      igdbCount: options.length - catalogCount,
      igdbChosen: igdbCount,
      catalogOnly,
    });

  return (
    <>
      <div className="game-picker picker live-only">
        <label className="picker__label" htmlFor={`${listID}-input`}>
          {/* Labels are grids, so the marker shares a cell with the text. */}
          <span>
            {label}
            {optional ? (
              <span className="field-optional"> (optional)</span>
            ) : null}
          </span>
        </label>
        <input
          aria-activedescendant={
            showList && activeIndex >= 0
              ? `${listID}-option-${activeIndex}`
              : undefined
          }
          aria-autocomplete="list"
          aria-controls={`${listID}-list`}
          aria-describedby={[statusID, errors?.length ? errorId : ""]
            .filter(Boolean)
            .join(" ")}
          aria-expanded={showList}
          aria-invalid={errors?.length ? true : undefined}
          autoComplete="off"
          id={`${listID}-input`}
          maxLength={100}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setOpen(true);
            setAnnouncement("");
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search for a game"
          ref={inputRef}
          role="combobox"
          enterKeyHint="search"
          type="search"
          value={query}
        />
        <p
          aria-live="polite"
          className={
            message ? "picker__status" : "picker__status visually-hidden"
          }
          id={statusID}
          role="status"
        >
          {message}
        </p>
        <ul
          aria-busy={catalogState === "loading" || igdbState === "loading"}
          aria-label="Games"
          className="picker__options"
          hidden={!showList}
          id={`${listID}-list`}
          role="listbox"
          // Focus stays in the search box, which points at the active option.
          // A scrolling list is otherwise a tab stop, and Tab would land on it
          // just as leaving the box hides it.
          tabIndex={-1}
        >
          {showList
            ? options.map((option, index) => {
                const chosenAlready = isChosen(option);
                const blocked = !chosenAlready && isBlocked(option);
                const groupStart =
                  index === 0 || options[index - 1]?.kind !== option.kind;
                const coverURL =
                  option.kind === "catalog"
                    ? option.game.coverURL
                    : gameMatchCoverURL(option.match);
                const optionKey = gameKey(option);
                return [
                  groupStart ? (
                    <li
                      className="picker__group"
                      key={`${option.kind}-group`}
                      role="presentation"
                    >
                      {option.kind === "catalog"
                        ? "On Campus Gaming Network"
                        : "More from IGDB"}
                    </li>
                  ) : null,
                  <li
                    aria-disabled={chosenAlready || blocked || undefined}
                    aria-selected={index === activeIndex}
                    className="picker__option"
                    id={`${listID}-option-${index}`}
                    key={optionKey}
                    // Keep focus in the search box while clicking.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => add(option)}
                    onMouseMove={() => setActiveKey(optionKey)}
                    role="option"
                  >
                    <GameTile coverURL={coverURL} />
                    <span className="picker__option-text">
                      {option.kind === "catalog"
                        ? option.game.name
                        : gameMatchTitle(option.match)}
                    </span>
                    <span className="picker__option-action">
                      {chosenAlready
                        ? "Chosen"
                        : blocked
                          ? "Limit reached"
                          : "Choose"}
                    </span>
                  </li>,
                ];
              })
            : null}
        </ul>
        {chosen.length > 0 ? (
          <ul aria-label="Chosen games" className="picker__chosen">
            {chosen.map((item) => {
              const field = chosenGameFields(item);
              const name = chosenGameName(item);
              return (
                <li key={`${field.name}-${field.value}`}>
                  <GameTile
                    coverURL={
                      item.kind === "catalog"
                        ? item.game.coverURL
                        : gameMatchCoverURL(item.match)
                    }
                  />
                  <span className="picker__option-text">
                    {item.kind === "catalog"
                      ? name
                      : gameMatchTitle(item.match)}
                  </span>
                  {/* Until the page runs these are the saved games, which
                        the no-JavaScript fallback control replaces. */}
                  <input
                    name={enhanced ? field.name : keptGameIDsField}
                    type="hidden"
                    value={field.value}
                  />
                  <button
                    className="picker__remove"
                    onClick={() => remove(item)}
                    type="button"
                  >
                    <X aria-hidden="true" size={14} strokeWidth={2} />
                    Remove
                    <span className="visually-hidden"> {name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        <FieldError id={errorId} messages={errors} />
      </div>
      <noscript>
        <input name={gamesListedField} type="hidden" value="true" />
        {fallback}
      </noscript>
      {catalogOnly ? null : (
        <label>
          <span>
            Game not listed?
            {otherGameContext ? (
              <span className="visually-hidden"> {otherGameContext}</span>
            ) : null}
          </span>
          <input
            aria-describedby={
              otherGameErrors?.length ? otherGameErrorId : undefined
            }
            aria-invalid={otherGameErrors?.length ? true : undefined}
            maxLength={100}
            name="other_game"
            placeholder="Type the game's name"
          />
          {otherGameErrors?.length ? (
            <span className="form-error" id={otherGameErrorId}>
              {otherGameErrors.join(" ")}
            </span>
          ) : null}
        </label>
      )}
    </>
  );
}
