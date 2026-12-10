import type { WorkflowPublication } from "clawhub-schema";
import { ArrowUpRight } from "lucide-react";
import { CatalogDetailFact } from "./CatalogDetailLayout";

export function WorkflowPublicationFact({
  publication,
  version,
}: {
  publication?: WorkflowPublication;
  version?: string | null;
}) {
  if (!version || publication?.kind !== "github-actions") return null;
  const workflowRunHref =
    /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/u.test(publication.repository) &&
    /^\d+$/u.test(publication.runId)
      ? `https://github.com/${publication.repository}/actions/runs/${publication.runId}`
      : null;
  return (
    <CatalogDetailFact label="Published via trusted GitHub Actions" wide>
      <span>v{version}</span>
      {workflowRunHref ? (
        <a
          href={workflowRunHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`View ${publication.workflow} run for v${version} in ${publication.repository}`}
          data-analytics-public-detail=""
        >
          {publication.workflow} <ArrowUpRight size={12} aria-hidden="true" />
        </a>
      ) : (
        publication.workflow
      )}
    </CatalogDetailFact>
  );
}
