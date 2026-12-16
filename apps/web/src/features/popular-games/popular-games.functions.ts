import { createServerFn } from "@tanstack/react-start";
import { goBFFForCurrentRequest } from "../../server/request-boundary.server.js";
import { popularGamesInputSchema } from "./contracts.js";
import { heroGamesOperation } from "./hero-games-operations.server.js";
import { popularGamesOperation } from "./popular-games-operations.server.js";

export const getPopularGames = createServerFn({ method: "GET" })
  .validator(popularGamesInputSchema)
  .handler(async ({ data }) =>
    popularGamesOperation(data, { api: goBFFForCurrentRequest() }),
  );

export const getHeroGames = createServerFn({ method: "GET" }).handler(
  async () => heroGamesOperation({ api: goBFFForCurrentRequest() }),
);
