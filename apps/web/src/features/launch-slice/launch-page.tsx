import { useServerFn } from "@tanstack/react-start";
import { CircleCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BrandMark } from "../../components/brand-mark";
import { FormField } from "../../components/form-field";
import { emailInputProps } from "../auth-flow-slice/field-props";
import {
  launchMessages,
  trapField,
  type LaunchSignupResult,
  type LaunchStatus,
} from "./contracts";
import fortniteCover from "./covers/fortnite.jpg";
import minecraftCover from "./covers/minecraft.jpg";
import rocketLeagueCover from "./covers/rocket-league.jpg";
import { joinLaunchList } from "./launch.functions";

// Bundled because launch mode runs without the API that serves covers.
const covers = [
  { game: "Rocket League", url: rocketLeagueCover },
  { game: "Minecraft", url: minecraftCover },
  { game: "Fortnite", url: fortniteCover },
];

const errorId = "launch-email-error";

export function LaunchPage({
  initialStatus,
}: {
  initialStatus?: LaunchStatus;
}) {
  const runJoin = useServerFn(joinLaunchList);
  const inputRef = useRef<HTMLInputElement>(null);
  const joinedRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState<LaunchSignupResult>();

  useEffect(() => {
    if (!submitted) return;
    if (submitted.status === "joined") joinedRef.current?.focus();
    else inputRef.current?.focus();
  }, [submitted]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    try {
      setSubmitted(await runJoin({ data }));
    } catch {
      setSubmitted({ status: "failed", message: launchMessages.failed });
    } finally {
      setPending(false);
    }
  }

  const status = submitted?.status ?? initialStatus;
  const error =
    status && status !== "joined" ? launchMessages[status] : undefined;

  return (
    <main className="launch-page">
      <div className="launch-copy">
        <BrandMark className="launch-mark" />
        <h1>
          Campus Gaming Network <span>is coming in 2027</span>
        </h1>
        <p className="launch-lede">
          Where college gamers meet, team up, and play.
        </p>
        {status === "joined" ? (
          <div
            className="launch-joined"
            ref={joinedRef}
            role="status"
            tabIndex={-1}
          >
            <CircleCheck aria-hidden="true" size={24} strokeWidth={1.75} />
            <p>You’re on the list. We’ll email you when the site goes live.</p>
          </div>
        ) : (
          <>
            <p>Get notified when the site goes live.</p>
            <form
              action={joinLaunchList.url}
              aria-busy={pending || undefined}
              className="launch-form"
              method="post"
              onSubmit={submit}
            >
              <FormField
                errorId={errorId}
                errors={error ? [error] : undefined}
                label="Email"
              >
                <input
                  name="email"
                  {...emailInputProps}
                  ref={inputRef}
                  required
                />
              </FormField>
              <div aria-hidden="true" className="visually-hidden">
                <label>
                  Website
                  <input autoComplete="off" name={trapField} tabIndex={-1} />
                </label>
              </div>
              <button disabled={pending} type="submit">
                Notify me
              </button>
            </form>
          </>
        )}
      </div>
      <div className="launch-covers">
        {covers.map(({ game, url }) => (
          <img
            alt={game}
            decoding="async"
            height={352}
            key={game}
            src={url}
            width={264}
          />
        ))}
      </div>
    </main>
  );
}
