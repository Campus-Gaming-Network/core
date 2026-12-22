export type DeploymentEnvironment = "local" | "staging" | "production";

type Environment = Readonly<Record<string, string | undefined>>;

const localDefaults = {
  API_INTERNAL_URL: "http://localhost:8080",
  API_SESSION_COOKIE: "cgn_session",
  SITE_URL: "http://localhost:3000",
} as const;

export function environmentValidationIssues(
  environment: Environment,
): string[] {
  const deploymentEnvironment = parseDeploymentEnvironment(
    environment.DEPLOYMENT_ENV,
  );
  if (!deploymentEnvironment) {
    return ["DEPLOYMENT_ENV must be local, staging, or production"];
  }

  const strict = deploymentEnvironment !== "local";
  const launch = launchMode(environment);
  // Launch mode runs without the API, so the settings that reach it are not
  // required.
  const strictAPI = strict && !launch;
  const issues = launchSettingIssues(environment);

  const internalURLValue = configuredValue(environment, "API_INTERNAL_URL");
  if (strictAPI && !internalURLValue) {
    issues.push("API_INTERNAL_URL must be set");
  } else {
    const internalURL = parseHTTPOrigin(
      internalURLValue ?? localDefaults.API_INTERNAL_URL,
    );
    if (!internalURL) {
      issues.push("API_INTERNAL_URL must be an absolute HTTP(S) origin");
    } else if (strictAPI && isLocalHostname(internalURL.hostname)) {
      issues.push("API_INTERNAL_URL must not use a local hostname");
    } else if (
      strictAPI &&
      internalURL.protocol !== "https:" &&
      !isRailwayPrivateHostname(internalURL.hostname)
    ) {
      issues.push(
        "API_INTERNAL_URL must use HTTPS unless it is a Railway private-network origin",
      );
    }
  }

  const analyticsIssue = plausibleDomainIssue(environment);
  if (analyticsIssue) issues.push(analyticsIssue);

  const siteURLValue = configuredValue(environment, "SITE_URL");
  if (strict && !siteURLValue) {
    issues.push("SITE_URL must be set");
  } else {
    const siteURL = parseHTTPOrigin(siteURLValue ?? localDefaults.SITE_URL);
    if (!siteURL) {
      issues.push("SITE_URL must be an absolute HTTP(S) origin");
    } else if (strict) {
      if (siteURL.protocol !== "https:") {
        issues.push("SITE_URL must use HTTPS");
      }
      if (isLocalHostname(siteURL.hostname)) {
        issues.push("SITE_URL must not use a local hostname");
      }
    }
  }

  const sessionCookieValue = configuredValue(environment, "API_SESSION_COOKIE");
  if (strictAPI && !sessionCookieValue) {
    issues.push("API_SESSION_COOKIE must be set");
  } else if (
    !validCookieName(sessionCookieValue ?? localDefaults.API_SESSION_COOKIE)
  ) {
    issues.push("API_SESSION_COOKIE must be a valid cookie name");
  }

  if (strictAPI) {
    if (configuredLength(environment, "API_PROXY_SHARED_SECRET") < 32) {
      issues.push(
        "API_PROXY_SHARED_SECRET must contain at least 32 characters",
      );
    }
    if (configuredLength(environment, "CLOUDFLARE_ORIGIN_SECRET") < 32) {
      issues.push(
        "CLOUDFLARE_ORIGIN_SECRET must contain at least 32 characters",
      );
    }
  }

  const logoBase = configuredValue(environment, "R2_PUBLIC_ASSET_ORIGIN");
  if (logoBase && !parseSchoolLogoBase(logoBase, strict)) {
    issues.push(
      strict
        ? "R2_PUBLIC_ASSET_ORIGIN must be an HTTPS origin"
        : "R2_PUBLIC_ASSET_ORIGIN must be an absolute HTTP(S) URL without a query or trailing slash",
    );
  }

  if (bundledLogosInR2(environment) && !logoBase) {
    issues.push(
      "BUNDLED_SCHOOL_LOGOS_IN_R2 requires R2_PUBLIC_ASSET_ORIGIN to be set",
    );
  }

  return issues;
}

/**
 * Whether this process serves only the pre-launch page, which collects emails
 * for the release announcement, in place of the site.
 */
export function launchMode(environment: Environment = process.env): boolean {
  return environment.LAUNCH_MODE?.trim().toLowerCase() === "true";
}

export type LaunchSettings = {
  contactEmail: string;
  resendAPIKey: string;
  segmentID: string;
};

/** The launch page's settings, or undefined outside launch mode. */
export function launchSettings(
  environment: Environment = process.env,
): LaunchSettings | undefined {
  if (!launchMode(environment)) return undefined;
  return {
    contactEmail: environment.LAUNCH_CONTACT_EMAIL?.trim() ?? "",
    resendAPIKey: environment.LAUNCH_RESEND_API_KEY?.trim() ?? "",
    segmentID: environment.LAUNCH_RESEND_SEGMENT_ID?.trim() ?? "",
  };
}

function launchSettingIssues(environment: Environment): string[] {
  const value = environment.LAUNCH_MODE?.trim().toLowerCase();
  // A misspelled value must not quietly open the whole site.
  if (value && value !== "true" && value !== "false") {
    return ["LAUNCH_MODE must be true or false"];
  }
  const settings = launchSettings(environment);
  if (!settings) return [];

  const issues: string[] = [];
  if (!settings.contactEmail) issues.push("LAUNCH_CONTACT_EMAIL must be set");
  if (!settings.resendAPIKey) issues.push("LAUNCH_RESEND_API_KEY must be set");
  if (!settings.segmentID) issues.push("LAUNCH_RESEND_SEGMENT_ID must be set");
  return issues;
}

/**
 * Where school logos are served from, or undefined when logos are not
 * configured or the value is unsafe. The main site loads logo images from this
 * address for admin-uploaded logos. Bundled local logos need no configuration.
 */
export function schoolLogoBase(
  environment: Environment = process.env,
): string | undefined {
  const value = configuredValue(environment, "R2_PUBLIC_ASSET_ORIGIN");
  const strict =
    parseDeploymentEnvironment(environment.DEPLOYMENT_ENV) !== "local";
  return value && parseSchoolLogoBase(value, strict) ? value : undefined;
}

/**
 * Where the bundled school logos are served from when they have been synced
 * to the logo bucket (`pnpm run sync:school-logos`), or undefined to serve the
 * copies in this application's own public directory.
 */
export function bundledSchoolLogoBase(
  environment: Environment = process.env,
): string | undefined {
  const base = schoolLogoBase(environment);
  return base && bundledLogosInR2(environment) ? `${base}/bundled` : undefined;
}

function bundledLogosInR2(environment: Environment): boolean {
  return environment.BUNDLED_SCHOOL_LOGOS_IN_R2?.trim() === "true";
}

export function assertSafeEnvironment(
  environment: Environment = process.env,
): void {
  const issues = environmentValidationIssues(environment);
  if (issues.length === 0) {
    return;
  }

  throw new Error(`[configuration] Unsafe configuration: ${issues.join("; ")}`);
}

export function validatedPublicOrigin(
  environment: Environment = process.env,
): string {
  assertSafeEnvironment(environment);

  return new URL(
    configuredValue(environment, "SITE_URL") ?? localDefaults.SITE_URL,
  ).origin;
}

/**
 * The environment this process runs in. A missing or unusable DEPLOYMENT_ENV
 * counts as local, which the production preflight already refuses to boot with.
 */
export function runtimeEnvironment(
  environment: Environment = process.env,
): DeploymentEnvironment {
  return parseDeploymentEnvironment(environment.DEPLOYMENT_ENV) ?? "local";
}

function parseDeploymentEnvironment(
  value: string | undefined,
): DeploymentEnvironment | undefined {
  const normalized =
    value === undefined || value === "" ? "local" : value.trim().toLowerCase();
  if (
    normalized === "local" ||
    normalized === "staging" ||
    normalized === "production"
  ) {
    return normalized;
  }
  return undefined;
}

function configuredValue(
  environment: Environment,
  key: string,
): string | undefined {
  const value = environment[key];
  return value?.trim() ? value : undefined;
}

function configuredLength(environment: Environment, key: string): number {
  return configuredValue(environment, key)?.trim().length ?? 0;
}

function parseHTTPOrigin(value: string): URL | undefined {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    if (
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      (parsed.pathname !== "" && parsed.pathname !== "/") ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

/**
 * The asset base is an HTTPS origin in staging and production. Locally it may
 * be plain HTTP and carry the storage bucket's path.
 */
function parseSchoolLogoBase(value: string, strict: boolean): URL | undefined {
  try {
    const parsed = new URL(value);
    const valid =
      (parsed.protocol === "https:" ||
        (!strict && parsed.protocol === "http:")) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash &&
      !value.endsWith("/") &&
      (!strict || parsed.pathname === "/");
    return valid ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function validCookieName(value: string): boolean {
  const separators = '()<>@,;:\\"/[]?={} \t';
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (
      codePoint < 0x21 ||
      codePoint > 0x7e ||
      separators.includes(character)
    ) {
      return false;
    }
  }
  return value.length > 0;
}

function isLocalHostname(value: string): boolean {
  const hostname = value
    .toLowerCase()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/\.$/, "");
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "::1" ||
    hostname === "::" ||
    hostname === "0.0.0.0" ||
    hostname.startsWith("127.")
  );
}

function isRailwayPrivateHostname(value: string): boolean {
  const hostname = value.toLowerCase().replace(/\.$/, "");
  return hostname.endsWith(".railway.internal");
}

const hostnamePattern =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function plausibleDomain(
  environment: Environment = process.env,
): string | undefined {
  const value = environment.PLAUSIBLE_DOMAIN?.trim().toLowerCase();
  return value ? value : undefined;
}

export function plausibleDomainIssue(
  environment: Environment,
): string | undefined {
  const domain = plausibleDomain(environment);
  return domain && !hostnamePattern.test(domain)
    ? "PLAUSIBLE_DOMAIN must be a hostname such as campusgamingnetwork.com"
    : undefined;
}
