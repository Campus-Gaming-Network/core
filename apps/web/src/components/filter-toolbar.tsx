import { Link, useHydrated, useNavigate } from "@tanstack/react-router";
import {
  Check,
  ChevronDown,
  Lock,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { filterFormSearch } from "./directory-filters";

type DirectoryPath = "/events" | "/teams" | "/clubs" | "/schools";

// The directories share one link shape; the router types each route's search
// separately, so the filter links go through this looser view.
const DirectoryLink = Link as unknown as ComponentType<{
  to: DirectoryPath;
  search: Record<string, unknown>;
  activeOptions: { exact: boolean };
  "aria-current"?: "true";
  className?: string;
  "data-refocus"?: string;
  children: ReactNode;
}>;

// Clear filters links to a wider list than the current one, so it must not
// read as the current page just because its query is a subset.
const exactMatch = { exact: true };

// Whether the filters are open on a phone. The form holds it because applying
// a filter remounts everything inside the form.
const FiltersOpenContext = createContext<
  [open: boolean, setOpen: (open: boolean) => void]
>([false, () => undefined]);

/**
 * A directory's filter form. Without JavaScript it is a plain GET form that
 * its Apply button submits. With JavaScript, changing a select or checkbox
 * navigates at once with the router, and so does a submit (Enter in a search
 * box, or the school filter choosing a school); page cursors drop because
 * they are not form fields. A date waits for a submit, so a range can be
 * picked whole. Focus returns to the control that applied the change, or to
 * the menu it sits in, once the form remounts for the new query. `formKey`
 * makes Back restore the controls from the URL.
 */
export function FilterForm({
  action,
  children,
  className,
  formKey,
}: {
  action: DirectoryPath;
  children: ReactNode;
  className?: string;
  formKey: string;
}) {
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const formRef = useRef<HTMLFormElement>(null);
  // The control that applied the change, by its `data-refocus` key or its
  // name: ids generated on the client differ after the form remounts.
  const refocus = useRef<string | undefined>(undefined);
  const filtersOpen = useState(false);

  useEffect(() => {
    const key = refocus.current;
    refocus.current = undefined;
    const form = formRef.current;
    if (!key || !form) return;
    const control =
      form.querySelector(`[data-refocus="${CSS.escape(key)}"]`) ??
      form.querySelector(`[name="${CSS.escape(key)}"]:not([type="hidden"])`);
    if (!(control instanceof HTMLElement)) return;
    const menu = control.closest("details");
    const summary = menu?.querySelector("summary");
    if (menu && summary && control !== summary && !menu.open) {
      if (menu.dataset.keepOpen === undefined) {
        summary.focus();
        return;
      }
      menu.open = true;
    }
    control.focus();
  }, [formKey]);

  function apply(form: HTMLFormElement, control: Element | null) {
    refocus.current =
      control instanceof HTMLElement && form.contains(control)
        ? (control.dataset.refocus ?? control.getAttribute("name") ?? undefined)
        : undefined;
    const search = filterFormSearch(new FormData(form).entries());
    void navigate({ to: action, search: search as never });
  }

  function applyChange(event: FormEvent<HTMLFormElement>) {
    const target = event.target;
    const applies =
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && target.type === "checkbox");
    // The changed control, not the focused one: Safari leaves a clicked
    // checkbox unfocused.
    if (applies) apply(event.currentTarget, target);
  }

  function applySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    apply(event.currentTarget, document.activeElement);
  }

  // A menu option is a link. The router prevents the default action only when
  // it handles the click, so opening one in a new tab moves no focus here.
  function rememberLink(event: MouseEvent<HTMLFormElement>) {
    if (!event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLElement>("a[data-refocus]");
    if (link && !link.hasAttribute("aria-current"))
      refocus.current = link.dataset.refocus;
  }

  return (
    <FiltersOpenContext value={filtersOpen}>
      <form
        action={action}
        className={className}
        key={formKey}
        method="get"
        onChange={hydrated ? applyChange : undefined}
        onClick={rememberLink}
        onSubmit={hydrated ? applySubmit : undefined}
        ref={formRef}
      >
        {children}
      </form>
    </FiltersOpenContext>
  );
}

/**
 * Clears the filters: a plain link back to the directory, keeping only what
 * `search` holds (such as the events tab's own filter).
 */
export function ClearFiltersLink({
  search = {},
  to,
}: {
  search?: Record<string, string>;
  to: DirectoryPath;
}) {
  return (
    <DirectoryLink
      activeOptions={exactMatch}
      className="filter-toolbar__clear"
      search={search}
      to={to}
    >
      <X aria-hidden="true" size={14} strokeWidth={2} />
      Clear filters
    </DirectoryLink>
  );
}

export function ResultsAnnouncement({ message }: { message: string }) {
  return (
    <p aria-live="polite" className="visually-hidden" role="status">
      {message}
    </p>
  );
}

/**
 * The filters over a directory's results: an optional search field, then a
 * row of compact filter buttons, and Clear filters while any is applied. Wrap
 * it in `FilterForm`. Without JavaScript, `Apply filters` submits it; with
 * JavaScript each control applies as it changes and the button is hidden.
 *
 * Give `appliedCount` for a long row: it then sits on its own line under the
 * search field, and on a phone it folds behind a Filters button that shows
 * the count. Styles live in components.css.
 */
export function FilterToolbar({
  appliedCount,
  children,
  clear,
  label,
  search,
}: {
  appliedCount?: number;
  children?: ReactNode;
  clear?: ReactNode;
  label: string;
  search?: ReactNode;
}) {
  const [open, setOpen] = useContext(FiltersOpenContext);
  const filtersId = useId();
  const folds = appliedCount !== undefined;
  return (
    <div
      className={`filter-toolbar${folds ? " filter-toolbar--folds" : ""}`}
      data-open={open ? "" : undefined}
    >
      {search ? <div className="filter-toolbar__search">{search}</div> : null}
      {folds ? (
        <button
          aria-controls={filtersId}
          aria-expanded={open}
          className="filter-button filter-toolbar__toggle live-only"
          data-active={appliedCount > 0 ? "" : undefined}
          onClick={() => setOpen(!open)}
          type="button"
        >
          <SlidersHorizontal aria-hidden="true" size={16} strokeWidth={2} />
          Filters{appliedCount > 0 ? ` (${appliedCount})` : ""}
        </button>
      ) : null}
      <div
        aria-label={label}
        className="filter-toolbar__filters"
        id={filtersId}
        role="group"
      >
        {children}
        {clear}
        <button className="filter-toolbar__apply" type="submit">
          Apply filters
        </button>
      </div>
    </div>
  );
}

/** The search over a directory's own names or titles. Enter applies it. */
export function FilterKeyword({
  id,
  label,
  maxLength,
  value,
}: {
  id: string;
  label: string;
  maxLength?: number;
  value?: string;
}) {
  return (
    <div className="filter-search">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <Search
        aria-hidden="true"
        className="filter-search__icon"
        size={18}
        strokeWidth={2}
      />
      <input
        defaultValue={value}
        enterKeyHint="search"
        id={id}
        maxLength={maxLength}
        name="q"
        placeholder={label}
        type="search"
      />
    </div>
  );
}

/**
 * A filter button that opens a panel: date shortcuts, a school search, or a
 * few smaller filters together. It is a native disclosure, so it opens
 * without JavaScript. With JavaScript it closes on Escape and on a press or
 * focus outside it, and a search inside it takes focus as it opens.
 *
 * The button shows `value` while one is applied and `placeholder`
 * otherwise. `count` is for a panel of several filters. `refocus` names the
 * menu for `FilterForm`: a link or button inside it with the same
 * `data-refocus` returns focus to the menu's button.
 */
export function FilterMenu({
  children,
  count = 0,
  defaultOpen,
  icon,
  keepOpen = false,
  label,
  placeholder = label,
  refocus,
  value,
}: {
  children: ReactNode;
  count?: number;
  defaultOpen?: boolean;
  icon?: ReactNode;
  /** Stay open after a change inside it, so several can be made. */
  keepOpen?: boolean;
  label: string;
  placeholder?: string;
  refocus?: string;
  value?: string;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      const menu = menuRef.current;
      const panel = panelRef.current;
      if (!menu || !panel || !(event.target instanceof Node)) return;
      if (menu.contains(event.target)) return;
      // On a phone the panel is in the page's flow. Closing it there would
      // move whatever is being pressed out from under the finger.
      if (getComputedStyle(panel).position !== "absolute") return;
      menu.open = false;
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  function onToggle() {
    const menu = menuRef.current;
    const panel = panelRef.current;
    if (!menu || !panel) return;
    setOpen(menu.open);
    if (!menu.open) {
      setAlignEnd(false);
      return;
    }
    setAlignEnd(
      panel.getBoundingClientRect().right >
        document.documentElement.clientWidth,
    );
    panel.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    const menu = menuRef.current;
    // A search inside the menu uses the first Escape to clear its text.
    if (event.key !== "Escape" || event.defaultPrevented || !menu?.open) return;
    menu.open = false;
    menu.querySelector("summary")?.focus();
  }

  return (
    <details
      className="filter-menu"
      data-keep-open={keepOpen ? "" : undefined}
      onKeyDown={onKeyDown}
      onToggle={onToggle}
      open={defaultOpen}
      ref={menuRef}
    >
      <summary
        className="filter-button"
        data-active={value || count > 0 ? "" : undefined}
        data-refocus={refocus}
      >
        {icon}
        <span className="filter-button__text">
          {value ? (
            <>
              <span className="visually-hidden">{label}: </span>
              {value}
            </>
          ) : (
            placeholder
          )}
          {count > 0 ? ` (${count})` : ""}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="filter-button__chevron"
          size={16}
          strokeWidth={2}
        />
      </summary>
      <div
        className="filter-menu__panel"
        data-align={alignEnd ? "end" : undefined}
        ref={panelRef}
      >
        {children}
      </div>
    </details>
  );
}

/**
 * One choice from a short list, as links in a `FilterMenu`. Each link is the
 * whole query it leads to, so it works without JavaScript. The form still
 * needs the current value in a field of its own.
 */
export function FilterMenuLinks({
  label,
  options,
  refocus,
  to,
}: {
  label: string;
  options: {
    current: boolean;
    label: string;
    search: Record<string, unknown>;
  }[];
  refocus: string;
  to: DirectoryPath;
}) {
  return (
    <ul aria-label={label} className="filter-menu__links">
      {options.map((option) => (
        <li key={option.label}>
          <DirectoryLink
            activeOptions={exactMatch}
            aria-current={option.current ? "true" : undefined}
            data-refocus={refocus}
            search={option.search}
            to={to}
          >
            {option.label}
            {option.current ? (
              <Check aria-hidden="true" size={16} strokeWidth={2.5} />
            ) : null}
          </DirectoryLink>
        </li>
      ))}
    </ul>
  );
}

/**
 * One filter as a native select. In the toolbar it is a compact button that
 * reads "Any type" until a value is applied; in a menu (`layout="field"`) it
 * is a labelled field.
 */
export function FilterSelect({
  label,
  layout = "button",
  name,
  options,
  value,
}: {
  label: string;
  layout?: "button" | "field";
  name: string;
  options: { value: string; label: string }[];
  value?: string;
}) {
  const inToolbar = layout === "button";
  return (
    <label
      className={
        inToolbar ? "filter-button filter-button--select" : "filter-field"
      }
      data-active={value ? "" : undefined}
    >
      <span className={inToolbar ? "visually-hidden" : undefined}>{label}</span>
      <select defaultValue={value ?? ""} name={name}>
        <option value="">Any {label.toLowerCase()}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The order of a directory's results: a menu of links, one per order. Links
 * rather than a select, because a select that reloads the results on change
 * reorders the page while a keyboard user arrows through its options (WCAG
 * 3.2.2). The first option is the default order and has no `sort` value, so
 * the default keeps the URL clean; a hidden field carries the current order
 * through the form's other filters.
 */
export function SortSelect({
  options,
  search,
  to,
  value,
}: {
  options: [{ label: string }, ...{ value: string; label: string }[]];
  /** The current query, without its cursors. */
  search: Record<string, unknown>;
  to: DirectoryPath;
  value?: string;
}) {
  const [defaultOrder, ...others] = options;
  const orders = [{ value: undefined, label: defaultOrder.label }, ...others];
  const current =
    orders.find((order) => order.value === (value || undefined)) ?? orders[0];
  return (
    <>
      {value ? <input name="sort" type="hidden" value={value} /> : null}
      <FilterMenu label="Sort by" refocus="sort" value={current.label}>
        <FilterMenuLinks
          label="Sort by"
          options={orders.map((order) => ({
            current: order === current,
            label: order.label,
            search: { ...search, sort: order.value },
          }))}
          refocus="sort"
          to={to}
        />
      </FilterMenu>
    </>
  );
}

export function FilterDate({
  label,
  name,
  value,
}: {
  label: string;
  name: string;
  value?: string;
}) {
  return (
    <label className="filter-field">
      <span>{label}</span>
      <input defaultValue={value ?? ""} name={name} type="date" />
    </label>
  );
}

export function FilterToggle({
  checked,
  label,
  name,
  value,
}: {
  checked: boolean;
  label: string;
  name: string;
  value: string;
}) {
  return (
    <label className="filter-check">
      <input
        defaultChecked={checked}
        name={name}
        type="checkbox"
        value={value}
      />
      {label}
    </label>
  );
}

/**
 * A filter another control has set, such as the Online tab's format: shown
 * with a lock and kept in the form, but not changeable here.
 */
export function LockedFilter({
  label,
  name,
  reason,
  value,
  valueLabel,
}: {
  label: string;
  name: string;
  reason: string;
  value: string;
  valueLabel: string;
}) {
  return (
    <span
      className="filter-button filter-button--locked"
      title={`Set by ${reason}`}
    >
      <Lock aria-hidden="true" size={14} strokeWidth={2} />
      <span className="filter-button__name">{label}</span>
      <span className="filter-button__text">{valueLabel}</span>
      <span className="visually-hidden">, set by {reason}</span>
      <input name={name} type="hidden" value={value} />
    </span>
  );
}

/**
 * Without JavaScript, the search filters cannot search as you type, so this
 * GET form above the toolbar does it: each field reloads the page with its
 * `*_q` parameter, and the matches fill the filter's select. `preserve`
 * carries the page's other filters through the search.
 */
export function NoScriptFilterSearch({
  action,
  fields,
  preserve,
}: {
  action: DirectoryPath;
  fields: { label: string; name: string; query?: string }[];
  preserve: Record<string, string | undefined>;
}) {
  return (
    <noscript>
      <form action={action} className="search-bar compact" method="get">
        {Object.entries(preserve).map(([name, value]) =>
          value ? (
            <input key={name} name={name} type="hidden" value={value} />
          ) : null,
        )}
        {fields.map((field) => (
          <label key={field.name}>
            {field.label}
            <input
              defaultValue={field.query ?? ""}
              name={field.name}
              placeholder="Type a name"
              enterKeyHint="search"
              type="search"
            />
          </label>
        ))}
        <button type="submit">Search</button>
      </form>
    </noscript>
  );
}
