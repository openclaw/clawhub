import { formatSecurityAuditOverview, aggregateAuditVerdict } from "clawhub-schema/securityAudit";
import { buildPluginSecurityAuditHref } from "../../src/lib/pluginRoutes";
import { buildTemplateSecurityAuditHref } from "../../src/lib/templateRoutes";
import { getPackageReleaseArtifactSha256 } from "./packageArtifacts";
import type { PublicPackageDocLike, ReleaseLike } from "./packageReadProjection";
import {
  getPackageDownloadSecurityBlock,
  getPackageTrustReasons,
  resolvePackageReleaseScanStatus,
} from "./packageSecurity";
import { publicApiOrigin } from "./publicApiOrigin";
import { toPublicPackageFamily } from "./templateStorage";

export function toPackageReleaseSecurityResponse(params: {
  request: Request;
  pkg: PublicPackageDocLike;
  release: Pick<
    ReleaseLike,
    | "_id"
    | "version"
    | "createdAt"
    | "artifactKind"
    | "clawpackSha256"
    | "npmIntegrity"
    | "npmShasum"
    | "npmTarballName"
    | "llmAnalysis"
    | "verification"
    | "manualModeration"
    | "sha256hash"
    | "endorAnalysis"
  >;
  ownerHandle?: string | null;
}) {
  const scanStatus = resolvePackageReleaseScanStatus(params.release);
  const artifactSha256 = getPackageReleaseArtifactSha256(params.release);
  const packageBlockedFromDownload = params.pkg.publicDownloadBlocked === true;
  const reasons = getPackageTrustReasons(params.release, scanStatus);
  if (packageBlockedFromDownload) reasons.push("package:malicious");
  return {
    overview: formatSecurityAuditOverview({ llmAnalysis: params.release.llmAnalysis }),
    verdict: aggregateAuditVerdict(params.release),
    securityAuditUrl: buildPackageSecurityAuditUrl(params.request, {
      name: params.pkg.name,
      family: toPublicPackageFamily(params.pkg.family),
      ownerHandle: params.ownerHandle,
      version: params.release.version,
    }),
    package: {
      name: params.pkg.name,
      displayName: params.pkg.displayName,
      family: toPublicPackageFamily(params.pkg.family),
    },
    release: {
      releaseId: params.release._id,
      version: params.release.version,
      artifactKind: params.release.artifactKind ?? null,
      ...(artifactSha256 ? { artifactSha256 } : {}),
      ...(params.release.npmIntegrity ? { npmIntegrity: params.release.npmIntegrity } : {}),
      ...(params.release.npmShasum ? { npmShasum: params.release.npmShasum } : {}),
      ...(params.release.npmTarballName ? { npmTarballName: params.release.npmTarballName } : {}),
      createdAt: params.release.createdAt,
      ...(params.release.endorAnalysis ? { endorAnalysis: params.release.endorAnalysis } : {}),
    },
    trust: {
      scanStatus,
      moderationState: params.release.manualModeration?.state ?? null,
      blockedFromDownload:
        packageBlockedFromDownload || getPackageDownloadSecurityBlock(params.release) !== null,
      reasons,
      pending: scanStatus === "pending" || scanStatus === "not-run",
      // Staleness came only from retired VirusTotal telemetry; kept for API shape.
      stale: false,
    },
  };
}

function buildPackageSecurityAuditUrl(
  request: Request,
  pkg: {
    name: string;
    family: ReturnType<typeof toPublicPackageFamily>;
    ownerHandle?: string | null;
    version: string;
  },
) {
  const templateHref =
    pkg.family === "template"
      ? buildTemplateSecurityAuditHref(pkg.name, pkg.ownerHandle, pkg.version)
      : null;
  const path =
    templateHref ??
    buildPluginSecurityAuditHref(pkg.name, {
      ownerHandle: pkg.ownerHandle,
      version: pkg.version,
    });
  return new URL(path, publicApiOrigin(request)).toString();
}
