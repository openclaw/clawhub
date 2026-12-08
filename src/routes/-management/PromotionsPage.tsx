import { ConvexError } from "convex/values";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { getUserFacingConvexError } from "../../lib/convexError";
import {
  formatTimestamp,
  type PromotionEntry,
  type PromotionInput,
  type PromotionStatus,
} from "./managementShared";

type PromotionFormState = {
  slug: string;
  title: string;
  blurb: string;
  sponsor: string;
  provider: string;
  authChoiceId: string;
  // Keep saved instants as numbers: a local input string cannot distinguish the two autumn hours.
  startsAt: number | string;
  endsAt: number | string;
  pluginNames: string;
  models: string;
  signupUrl: string;
  docsUrl: string;
  launchPageUrl: string;
};

type PromotionPageStatus = "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
const paginationFocusClass =
  "scroll-mt-[calc(var(--site-header-height)+var(--space-2))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--oc-focus-ring)]";
type PromotionFormError =
  | { kind: "validation"; message: string }
  | { kind: "save"; message: string; submitButton: HTMLButtonElement };

const EMPTY_FORM: PromotionFormState = {
  slug: "",
  title: "",
  blurb: "",
  sponsor: "",
  provider: "",
  authChoiceId: "",
  startsAt: "",
  endsAt: "",
  pluginNames: "",
  models: "",
  signupUrl: "",
  docsUrl: "",
  launchPageUrl: "",
};

function toDatetimeLocal(value: number) {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  const milliseconds = String(date.getMilliseconds()).padStart(3, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${milliseconds}`;
}

function scheduleInputValue(value: number | string) {
  return typeof value === "number" ? toDatetimeLocal(value) : value;
}

function scheduleTimestamp(value: number | string) {
  return typeof value === "number" ? value : new Date(value).getTime();
}

function escapeModelField(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("|", "\\|");
}

function parseModelLine(line: string) {
  const fields = [""];
  let escaped = false;

  for (const character of line) {
    const fieldIndex = fields.length - 1;
    if (escaped) {
      fields[fieldIndex] += character === "\\" || character === "|" ? character : `\\${character}`;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === "|") {
      fields.push("");
    } else {
      fields[fieldIndex] += character;
    }
  }
  if (escaped) fields[fields.length - 1] += "\\";

  return fields.map((field) => field.trim());
}

function promotionToForm(promotion: PromotionEntry): PromotionFormState {
  return {
    slug: promotion.slug,
    title: promotion.title,
    blurb: promotion.blurb,
    sponsor: promotion.sponsor ?? "",
    provider: promotion.provider ?? "",
    authChoiceId: promotion.authChoiceId ?? "",
    startsAt: promotion.startsAt,
    endsAt: promotion.endsAt,
    pluginNames: (promotion.pluginNames ?? []).join(", "),
    models: promotion.models
      .map((model) => {
        const modelRef = escapeModelField(model.modelRef);
        const alias = model.alias ? escapeModelField(model.alias) : "";
        if (model.suggestedDefault) {
          return `${modelRef} | ${alias} | default`;
        }
        return alias ? `${modelRef} | ${alias}` : modelRef;
      })
      .join("\n"),
    signupUrl: promotion.signupUrl ?? "",
    docsUrl: promotion.docsUrl ?? "",
    launchPageUrl: promotion.launchPageUrl ?? "",
  };
}

function parseForm(form: PromotionFormState): { input: PromotionInput } | { error: string } {
  const startsAt = scheduleTimestamp(form.startsAt);
  const endsAt = scheduleTimestamp(form.endsAt);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) {
    return { error: "Start and end times are required." };
  }

  const models: PromotionInput["models"] = [];
  for (const line of form.models.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const fields = parseModelLine(trimmed);
    if (fields.length > 3) {
      return { error: "Model lines may contain at most three fields." };
    }
    const [modelRef = "", alias = "", flag = ""] = fields;
    if (!modelRef) {
      return { error: "Each non-empty model line must start with a model reference." };
    }
    if (flag && flag.toLowerCase() !== "default") {
      return { error: 'The third model field must be "default" when provided.' };
    }
    models.push({
      modelRef,
      ...(alias ? { alias } : {}),
      ...(flag.toLowerCase() === "default" ? { suggestedDefault: true } : {}),
    });
  }
  if (models.length === 0) {
    return { error: "At least one model line is required (modelRef | alias | default)." };
  }

  const pluginNames = form.pluginNames
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  return {
    input: {
      slug: form.slug.trim().toLowerCase(),
      title: form.title.trim(),
      blurb: form.blurb.trim(),
      ...(form.sponsor.trim() ? { sponsor: form.sponsor.trim() } : {}),
      startsAt,
      endsAt,
      ...(form.provider.trim() ? { provider: form.provider.trim() } : {}),
      ...(form.authChoiceId.trim() ? { authChoiceId: form.authChoiceId.trim() } : {}),
      ...(pluginNames.length > 0 ? { pluginNames } : {}),
      models,
      ...(form.signupUrl.trim() ? { signupUrl: form.signupUrl.trim() } : {}),
      ...(form.docsUrl.trim() ? { docsUrl: form.docsUrl.trim() } : {}),
      ...(form.launchPageUrl.trim() ? { launchPageUrl: form.launchPageUrl.trim() } : {}),
    },
  };
}

function statusBadgeLabel(promotion: PromotionEntry, now: number) {
  if (promotion.status !== "active") return promotion.status;
  if (now < promotion.startsAt) return "active (starts soon)";
  if (now > promotion.endsAt) return "active (window over)";
  return "active";
}

// One timer for the list, even when several promotions change at the same instant.
function usePromotionWindowClock(promotions: PromotionEntry[] | undefined) {
  const [, refresh] = useReducer((tick: number) => tick + 1, 0);
  const now = Date.now();
  let next = Infinity;
  for (const promotion of promotions ?? []) {
    if (promotion.status !== "active") continue;
    if (now < promotion.startsAt) next = Math.min(next, promotion.startsAt);
    else if (now <= promotion.endsAt) next = Math.min(next, promotion.endsAt + 1);
  }

  useEffect(() => {
    if (!Number.isFinite(next)) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const remaining = next - Date.now();
      if (remaining <= 0) refresh();
      // Delays above the signed 32-bit browser limit wrap instead of waiting.
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [next]);
  return now;
}

export function PromotionsPage({
  promotions,
  pageStatus = promotions === undefined ? "LoadingFirstPage" : "Exhausted",
  loadError = false,
  onRetry,
  onCreate,
  onLoadMore,
  onUpdate,
  onSetStatus,
}: {
  promotions: PromotionEntry[] | undefined;
  pageStatus?: PromotionPageStatus;
  loadError?: boolean;
  onRetry?: () => void;
  onCreate: (input: PromotionInput) => Promise<void>;
  onLoadMore?: () => void;
  onUpdate: (targetSlug: string, input: PromotionInput) => Promise<void>;
  onSetStatus: (
    slug: string,
    ...change:
      | [status: "active", opener: HTMLButtonElement]
      | [status: Exclude<PromotionStatus, "active">]
  ) => void;
}) {
  const [form, setForm] = useState<PromotionFormState>(EMPTY_FORM);
  const [editing, setEditing] = useState<{ slug: string; trigger: HTMLButtonElement } | null>(null);
  const editingSlug = editing?.slug ?? null;
  const promotionsHeadingRef = useRef<HTMLHeadingElement>(null);
  const editorHeadingRef = useRef<HTMLHeadingElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const [formError, setFormError] = useState<PromotionFormError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pageRequest, setPageRequest] = useState<
    { after: PromotionEntry["_id"] | null; rows: PromotionEntry[] } | "complete" | null
  >(null);
  const listRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  const paginationStatusRef = useRef<HTMLParagraphElement>(null);
  const nextPromotionRef = useRef<HTMLHeadingElement>(null);
  const previousPageStatus = useRef(pageStatus);
  const promotionCount = promotions?.length ?? 0;
  const pendingRequest = pageRequest === "complete" ? null : pageRequest;
  const previousLastId = pendingRequest?.after;
  // Anchor to the previous last row even if a new draft arrives at the top while loading.
  const boundaryIndex = previousLastId
    ? promotions?.findIndex((promotion) => promotion._id === previousLastId)
    : undefined;
  const nextPromotionId =
    previousLastId === null
      ? promotions?.[0]?._id
      : boundaryIndex !== undefined && boundaryIndex >= 0
        ? promotions?.[boundaryIndex + 1]?._id
        : undefined;
  const canLoadMore = pageStatus === "CanLoadMore" && !pendingRequest;
  const loadingMore =
    pageStatus === "LoadingMore" || (!!pendingRequest && pageStatus !== "Exhausted");
  // Keep the prior rows mounted for the reset layout effect, which hands off focus before paint.
  const displayedPromotions = promotions ?? pendingRequest?.rows;
  const showPager = canLoadMore || loadingMore || pendingRequest;
  const countText = `${promotionCount} ${promotionCount === 1 ? "promotion" : "promotions"} shown.`;
  let paginationStatus = "";
  if (pageStatus === "LoadingFirstPage") {
    if (pageRequest) paginationStatus = "Reloading promotions…";
  } else if (showPager || pageRequest) {
    const pendingText = loadingMore ? "Loading more promotions… " : "";
    const exhaustedText = pageStatus === "Exhausted" ? " No more promotions." : "";
    paginationStatus = pendingText + countText + exhaustedText;
  }
  const now = usePromotionWindowClock(displayedPromotions);
  const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scheduleHint = `Browser time zone: ${browserTimeZone}`;

  useLayoutEffect(() => {
    const wasLoadingMore = previousPageStatus.current === "LoadingMore";
    previousPageStatus.current = pageStatus;
    if (!pendingRequest) return;
    if (pageStatus === "LoadingMore") {
      if (promotions && promotions !== pendingRequest.rows) {
        setPageRequest({ ...pendingRequest, rows: promotions });
      }
      return;
    }
    if (pageStatus === "CanLoadMore" && !wasLoadingMore && !nextPromotionId) return;

    // A Convex cursor reset invalidates the old list boundary, not just the next page.
    const restarted = pageStatus === "LoadingFirstPage";
    const button = loadMoreRef.current;
    const activeElement = button?.ownerDocument.activeElement;
    // Preserve focus on surviving controls; only the pager and, on a reset, the rows go away.
    if (
      button &&
      (activeElement === button || (restarted && listRef.current?.contains(activeElement ?? null)))
    ) {
      const target = restarted
        ? promotionsHeadingRef.current
        : (nextPromotionRef.current ?? paginationStatusRef.current);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    }
    setPageRequest("complete");
  }, [nextPromotionId, pendingRequest, pageStatus, promotions]);

  useEffect(() => {
    const heading = editorHeadingRef.current;
    if (!editing || !heading) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "center" });
  }, [editing]);

  useEffect(() => {
    const alert = formErrorRef.current;
    if (!formError || !alert) return;
    if (formError.kind === "save") {
      const { activeElement, body } = alert.ownerDocument;
      // Keep the alert visible without stealing focus if the user moved on during the save.
      if (activeElement !== formError.submitButton && activeElement !== body) return;
    }
    alert.focus({ preventScroll: true });
    alert.scrollIntoView({ block: "center" });
  }, [formError]);

  const setField = (field: keyof PromotionFormState) => (value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }));
  };

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditing(null);
    setFormError(null);
  };

  const cancelEdit = () => {
    const trigger = editing?.trigger;
    const target =
      trigger?.isConnected && !trigger.disabled ? trigger : promotionsHeadingRef.current;
    // Move focus before resetting the form unmounts the focused Cancel button.
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    resetForm();
  };

  const submit = async (submitButton: HTMLButtonElement) => {
    if (submitting) return;
    const parsed = parseForm(form);
    if ("error" in parsed) {
      // Keep each failed attempt distinct so repeating the same error returns focus to it.
      setFormError({ kind: "validation", message: parsed.error });
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      if (editingSlug) await onUpdate(editingSlug, parsed.input);
      else await onCreate(parsed.input);
      resetForm();
    } catch (error) {
      // Only explicit application error data is intended for display, not transport errors or stacks.
      const detail = getUserFacingConvexError(
        error instanceof ConvexError ? { data: error.data } : null,
        "Try again.",
      );
      const message = `Could not save this promotion. ${detail}`;
      // If the user left Promotions while saving, there is no editor to show the failure.
      if (!submitButton.isConnected) toast.error(message);
      else setFormError({ kind: "save", message, submitButton });
    } finally {
      setSubmitting(false);
    }
  };

  const errorAlert = formError ? (
    <Alert
      ref={formErrorRef}
      variant="destructive"
      tabIndex={-1}
      className="mt-3 focus:outline-2 focus:outline-offset-2 focus:outline-[color:var(--oc-focus-ring)]"
    >
      <AlertDescription>{formError.message}</AlertDescription>
    </Alert>
  ) : null;

  return (
    <div className="management-view">
      <h2
        ref={promotionsHeadingRef}
        tabIndex={-1}
        className={`section-title text-[1.2rem] m-0 ${paginationFocusClass}`}
      >
        Promotions
      </h2>
      <p className="section-subtitle m-0 mt-1">
        Promotional offers surfaced to the OpenClaw CLI at runtime. New promotions start as drafts;
        only active promotions inside their window are visible publicly.
      </p>

      <div ref={listRef} className="management-list">
        {loadError ? (
          <Alert variant="destructive">
            <AlertDescription>
              Could not load promotions. Your draft is still here.
            </AlertDescription>
            {onRetry ? (
              <Button type="button" variant="outline" className="mt-3" onClick={onRetry}>
                Try again
              </Button>
            ) : null}
          </Alert>
        ) : displayedPromotions === undefined ? (
          <div className="management-empty">Loading promotions…</div>
        ) : displayedPromotions.length === 0 ? (
          <div className="management-empty">No promotions yet. Create the first one below.</div>
        ) : (
          displayedPromotions.map((promotion) => (
            <div key={promotion._id} className="management-item">
              <div className="management-item-main">
                <h3
                  ref={promotion._id === nextPromotionId ? nextPromotionRef : undefined}
                  tabIndex={-1}
                  className={`m-0 w-fit text-inherit font-bold ${paginationFocusClass}`}
                >
                  {promotion.title}
                </h3>
                <div className="section-subtitle m-0">
                  {promotion.slug}
                  {promotion.sponsor ? ` · ${promotion.sponsor}` : ""}
                  {promotion.provider ? ` · via ${promotion.provider}` : ""} ·{" "}
                  {formatTimestamp(promotion.startsAt)} → {formatTimestamp(promotion.endsAt)}
                </div>
                <div className="management-tags">
                  <Badge>{statusBadgeLabel(promotion, now)}</Badge>
                  {promotion.models.map((model) => (
                    <Badge key={model.modelRef}>
                      {model.modelRef}
                      {model.suggestedDefault ? " ★" : ""}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="management-actions management-action-grid">
                <Button
                  className="management-action-btn"
                  type="button"
                  disabled={submitting}
                  aria-label={`Edit ${promotion.title} (${promotion.slug})`}
                  onClick={(event) => {
                    setForm(promotionToForm(promotion));
                    // Each click should return to the editor, even for the same draft.
                    setEditing({ slug: promotion.slug, trigger: event.currentTarget });
                    setFormError(null);
                  }}
                >
                  Edit
                </Button>
                {promotion.status === "draft" ? (
                  <Button
                    className="management-action-btn"
                    type="button"
                    aria-label={`Activate ${promotion.title} (${promotion.slug})`}
                    onClick={(event) => onSetStatus(promotion.slug, "active", event.currentTarget)}
                  >
                    Activate
                  </Button>
                ) : null}
                {promotion.status === "active" ? (
                  <Button
                    className="management-action-btn"
                    type="button"
                    aria-label={`End ${promotion.title} (${promotion.slug})`}
                    onClick={() => onSetStatus(promotion.slug, "ended")}
                  >
                    End
                  </Button>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>
      {onLoadMore && !loadError ? (
        <div
          className={
            paginationStatus ? "mt-3 flex flex-wrap items-center justify-between gap-2" : undefined
          }
        >
          <p
            ref={paginationStatusRef}
            role="status"
            tabIndex={-1}
            className={`section-subtitle m-0 ${paginationFocusClass}`}
          >
            {paginationStatus}
          </p>
          {showPager ? (
            <Button
              ref={loadMoreRef}
              type="button"
              variant="outline"
              aria-disabled={!canLoadMore || undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              onClick={() => {
                if (!canLoadMore || !promotions) return;
                setPageRequest({ after: promotions.at(-1)?._id ?? null, rows: promotions });
                onLoadMore();
              }}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          ) : null}
        </div>
      ) : null}

      <h3 ref={editorHeadingRef} tabIndex={-1} className="section-title text-[1.05rem] m-0 mt-6">
        {editingSlug ? `Edit "${editingSlug}"` : "Create promotion"}
      </h3>
      {formError?.kind === "validation" ? errorAlert : null}
      <fieldset className="promotion-form-grid min-w-0" disabled={submitting}>
        <PromotionField id="promotion-slug" label="Slug *">
          <Input
            id="promotion-slug"
            value={form.slug}
            placeholder="spring-models-launch"
            onChange={(event) => setField("slug")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-title" label="Title *">
          <Input
            id="promotion-title"
            value={form.title}
            placeholder="Free models from Acme"
            onChange={(event) => setField("title")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-sponsor" label="Sponsor">
          <Input
            id="promotion-sponsor"
            value={form.sponsor}
            placeholder="Acme"
            onChange={(event) => setField("sponsor")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-blurb" label="Blurb *" className="promotion-form-field-wide">
          <Textarea
            id="promotion-blurb"
            rows={2}
            className="min-h-[64px]"
            value={form.blurb}
            placeholder="A limited-time free model offer."
            onChange={(event) => setField("blurb")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-starts" label="Starts *" hint={scheduleHint}>
          <Input
            id="promotion-starts"
            type="datetime-local"
            step="0.001"
            aria-describedby="promotion-starts-hint"
            value={scheduleInputValue(form.startsAt)}
            onChange={(event) => setField("startsAt")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-ends" label="Ends *" hint={scheduleHint}>
          <Input
            id="promotion-ends"
            type="datetime-local"
            step="0.001"
            aria-describedby="promotion-ends-hint"
            value={scheduleInputValue(form.endsAt)}
            onChange={(event) => setField("endsAt")(event.target.value)}
          />
        </PromotionField>
        <PromotionField
          id="promotion-models"
          label="Models *"
          hint="One per line: modelRef | alias | default — alias is a typed identifier (letters, digits, . _ : - only, no spaces)"
          className="promotion-form-field-wide"
        >
          <Textarea
            id="promotion-models"
            rows={3}
            className="mono min-h-[84px]"
            value={form.models}
            placeholder="provider/org/model-name | model-alias | default"
            onChange={(event) => setField("models")(event.target.value)}
          />
        </PromotionField>
        <PromotionField
          id="promotion-provider"
          label="Provider"
          hint="Provider id the CLI resolves locally"
        >
          <Input
            id="promotion-provider"
            value={form.provider}
            placeholder="provider-id"
            onChange={(event) => setField("provider")(event.target.value)}
          />
        </PromotionField>
        <PromotionField
          id="promotion-auth-choice"
          label="Auth choice"
          hint="Onboarding auth choice id"
        >
          <Input
            id="promotion-auth-choice"
            value={form.authChoiceId}
            placeholder="provider-api-key"
            onChange={(event) => setField("authChoiceId")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-plugins" label="Plugins" hint="Comma-separated package names">
          <Input
            id="promotion-plugins"
            value={form.pluginNames}
            placeholder="plugin-name, another-plugin"
            onChange={(event) => setField("pluginNames")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-signup-url" label="Signup URL">
          <Input
            id="promotion-signup-url"
            value={form.signupUrl}
            placeholder="https://…"
            onChange={(event) => setField("signupUrl")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-docs-url" label="Docs URL">
          <Input
            id="promotion-docs-url"
            value={form.docsUrl}
            placeholder="https://…"
            onChange={(event) => setField("docsUrl")(event.target.value)}
          />
        </PromotionField>
        <PromotionField id="promotion-launch-url" label="Launch page URL">
          <Input
            id="promotion-launch-url"
            value={form.launchPageUrl}
            placeholder="https://…"
            onChange={(event) => setField("launchPageUrl")(event.target.value)}
          />
        </PromotionField>
      </fieldset>
      {formError?.kind === "save" ? errorAlert : null}
      <div className="mt-4 flex items-center gap-2">
        <Button
          type="button"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          onClick={(event) => void submit(event.currentTarget)}
          aria-disabled={submitting || undefined}
        >
          {editingSlug ? "Save changes" : "Create draft"}
        </Button>
        {editingSlug ? (
          <Button type="button" variant="outline" onClick={cancelEdit} disabled={submitting}>
            Cancel edit
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function PromotionField({
  id,
  label,
  hint,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className ? `promotion-form-field ${className}` : "promotion-form-field"}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="promotion-form-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
