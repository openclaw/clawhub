# Promotion external destinations

The public banner must resolve its selected CTA URL as an absolute URL, without the current document as a base. An accepted value such as `https:example.test/offer` must not become a relative path on ClawHub when rendered on HTTPS.

Keep launch-page → signup → docs precedence, stored/edited values, query parameters, fragments, and existing validation/eligibility policy unchanged. Reuse the shared absolute-URL resolver at the browser-link boundary; this is not a reachability check or a new host allowlist.
