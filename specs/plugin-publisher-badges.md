# Official package badges and catalog filters

A public artifact from an active Official organization is Official in the
catalog, regardless of when it was published or whether staff Featured it. An
explicit Official skill badge or existing Official package endorsement still
counts even when the owner is not an Official organization. Resolve ownership
from the artifact's current publisher, never its uploader, org memberships,
package scope, display name, or uploaded metadata.

Apply the rule to homepage rows (including Featured), public search, browse,
publisher catalogs, and detail pages, for native skills, code and bundle plugins,
and Templates. Official-only catalog filters must include inherited as well as
explicit endorsements and exclude neither on subsequent pages. A publisher's
own badge remains a separate identity signal; preserve existing publisher badge
presentation, including for individually verified personal publishers.

On public catalog reads, `isOfficial` is the effective artifact endorsement;
`ownerOfficial` (or `owner.official`) is the publisher's identity check. Never
write the effective value back to the stored endorsement or derive `channel`
from it. Resolve publisher status on the server, not from each browser row. Use the existing
OfficialBadge component. Featured membership, publication channels, security
checks, install policy, OIDC trust, and publisher verification are independent
of catalog badge/filter eligibility.
