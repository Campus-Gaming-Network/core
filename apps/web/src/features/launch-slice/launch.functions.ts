import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { launchSettings } from "../../server/environment.server.js";
import {
  isNativeFormPost,
  sendGoalForCurrentRequest,
  setPrivateNoStoreResponse,
} from "../../server/request-boundary.server.js";
import {
  launchMessages,
  parseLaunchSignup,
  type LaunchSignupResult,
} from "./contracts.js";
import { joinLaunchListOperation } from "./launch-operations.server.js";

export const joinLaunchList = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .validator((input: FormData) => parseLaunchSignup(input))
  .handler(async ({ data }): Promise<LaunchSignupResult> => {
    setPrivateNoStoreResponse();
    const result: LaunchSignupResult = data
      ? await joinLaunchListOperation(data, {
          settings: launchSettings(),
          sendGoal: sendGoalForCurrentRequest,
        })
      : { status: "invalid", message: launchMessages.invalid };
    if (isNativeFormPost()) {
      throw redirect({ href: `/?launch=${result.status}`, statusCode: 303 });
    }
    return result;
  });
