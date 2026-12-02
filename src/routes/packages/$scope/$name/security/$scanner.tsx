import { createFileRoute } from "@tanstack/react-router";

// The parent redirects (or returns 404) for the full URL.
export const Route = createFileRoute("/packages/$scope/$name/security/$scanner")({});
