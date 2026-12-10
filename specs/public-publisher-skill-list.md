# Public publisher skill listing

The owner filter on `GET /api/v1/skills` is a public profile read, not a management API. Resolve the normalized handle to the same visible publisher and read the same indexed skill rows as the profile’s Skills tab. Do not substitute creator identity, organization membership, dashboard reads, or a filter over a global page. An owner’s API token affects the existing read quota, not the result.

- Never enumerate hidden, withdrawn, soft-deleted, removed, malware-blocked or privately staged work. A hosted skill awaiting its first public release can have an active parent: use the existing browse-version resolver on both profile and API. A pending update only appears if it has a prior approved fallback, and may not expose the pending version or its tags. Reuse the normal v1 checked-version projection for tags and latest-version metadata.
- Return the same empty page for an unknown, disabled or public-skill-less publisher. Read past private rows internally. The external cursor is bound to the requested handle and the last **public** row; return it only when another public result exists. A raw continuation, a short page due to filtering, or a count of skipped rows can disclose that private inventory exists.
- Use the profile’s recent order, with index tie-breakers. A cursor locates an index position, not a permission or an immutable snapshot. The public owner marker also lets separately released clients detect older servers that silently ignore the filter.

Authenticated full inventory would require its own publisher-management authorization, lifecycle statuses and pagination design. It is deliberately not a mode of this public endpoint.
