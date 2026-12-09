# Plugin detail recovery

The canonical publisher plugin route owns its loading failures. Keep them inside
TanStack Router's route boundary so navigating to another package clears the old
failure when its match commits, rather than latching it in the outer render boundary.

“Try again” reloads the route data with `router.invalidate()`, not just the error
component. A missing or removed public package still uses the existing not-found
and viewer-private pending-listing flow; a request failure is not a missing package.
