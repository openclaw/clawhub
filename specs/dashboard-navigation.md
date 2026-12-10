# Dashboard publisher navigation

The selected dashboard publisher is part of the URL (`ownerHandle`), alongside the catalog filter, search, sort, and view. Opening an item and returning with browser Back, or reloading the dashboard, must restore that publisher rather than apply the saved filters to the personal inventory.

Resolve the handle only against the signed-in user's `publishers.listMine` results. Missing, unknown, or no-longer-accessible handles fall back to the existing default publisher; a URL never grants access to another publisher. Row links and publishing actions use the resolved publisher.
