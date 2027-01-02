export const FEATURE_AVAILABILITY = {
  creatorSpace: {
    enabled: false,
    reason:
      "Creator Space is temporarily unavailable while production database setup and verification are completed.",
  },
  googleDrive: {
    enabled: false,
    reason:
      "Google Drive backup is temporarily unavailable while authorization and synchronization are being tested.",
  },
  supportReports: {
    enabled: false,
    reason:
      "Report submission and the support inbox are temporarily unavailable while the production database is prepared.",
  },
} as const;

export type TemporarilyUnavailableFeature =
  "creatorSpace" | "googleDrive" | "supportReports";

export function getTemporarilyUnavailableApiFeature(
  pathname: string,
): { feature: TemporarilyUnavailableFeature; reason: string } | null {
  if (
    !FEATURE_AVAILABILITY.creatorSpace.enabled &&
    (pathname === "/api/creator-space" ||
      pathname.startsWith("/api/creator-space/"))
  ) {
    return {
      feature: "creatorSpace",
      reason: FEATURE_AVAILABILITY.creatorSpace.reason,
    };
  }

  if (
    (!FEATURE_AVAILABILITY.creatorSpace.enabled ||
      !FEATURE_AVAILABILITY.googleDrive.enabled) &&
    pathname === "/api/google/oauth-code"
  ) {
    return {
      feature: "googleDrive",
      reason: FEATURE_AVAILABILITY.googleDrive.reason,
    };
  }

  if (
    !FEATURE_AVAILABILITY.supportReports.enabled &&
    pathname.startsWith("/api/support/")
  ) {
    return {
      feature: "supportReports",
      reason: FEATURE_AVAILABILITY.supportReports.reason,
    };
  }

  return null;
}
