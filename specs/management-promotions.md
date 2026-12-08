# Management Promotions: load failures

The Promotions list subscription can fail independently of the staff editor. A failed list read must not unmount the editor or discard an unsaved draft, and must not appear as a successful empty list.

Keep the stable Convex pagination subscription behind its own error boundary, with the editor outside it. Show a plain-language list error without server diagnostics. Retry starts a fresh subscription while preserving the editor's draft and target. Other management sections remain available. Changing the signed-in user remounts the panel rather than sharing a draft between accounts.
