# Management section navigation

At widths up to 480 px, Management exposes its role-filtered section links through
an expandable picker. Section selection preserves native link and browser-history
behavior, closes the picker, and returns focus to its updated section label.

When a responsive layout change hides the focused navigation control, move focus
to its visible equivalent: the picker when narrowing, or the current section link
when widening. If the current view has no section link, focus the first available
section link without navigating. Do not redirect ordinary focus changes away
from visible controls.
