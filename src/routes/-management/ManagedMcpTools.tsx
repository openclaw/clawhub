import type { ManagedMcpDefinition } from "clawhub-schema";
import { PLUGIN_CATEGORY_DEFINITIONS } from "clawhub-schema/catalogMetadata";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type Ref,
} from "react";
import { api } from "../../../convex/_generated/api";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { buildPluginDetailHref } from "../../lib/pluginRoutes";

function message(error: unknown) {
  return error instanceof Error ? error.message : "The operation could not be completed.";
}

type PublicationReceipt = Pick<
  FunctionReturnType<typeof api.managedMcp.publish>,
  "releaseId" | "attemptId" | "publicationStatus"
> & { name: string; version: string };

export function ManagedMcpTools({ packageName }: { packageName?: string }) {
  const getDefinition = useAction(api.managedMcp.getDefinition);
  const unpublish = useAction(api.managedMcp.unpublish);
  const [editor, setEditor] = useState<{
    opener: HTMLButtonElement;
    definition?: ManagedMcpDefinition;
  } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const formHandle = useRef<EditorFormHandle>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const resumeEditingRef = useRef<HTMLElement>(null);
  const lastEditorControlRef = useRef<HTMLElement>(null);
  const [unpublishTarget, setUnpublishTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openingEditor, setOpeningEditor] = useState(false);
  const [status, setStatus] = useState("");
  const [publication, setPublication] = useState<PublicationReceipt | null>(null);
  const [managedId, setManagedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const editRequestRef = useRef<symbol | null>(null);
  const editorDismissalTargetRef = useRef<HTMLButtonElement>(null);
  const editorPointerDismissRef = useRef(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const unpublishTriggerRef = useRef<HTMLButtonElement>(null);
  const unpublishOpenerRef = useRef<HTMLButtonElement>(null);
  const cancelUnpublishRef = useRef<HTMLButtonElement>(null);
  const unpublishDialogRef = useRef<HTMLDivElement>(null);
  const unpublishErrorRef = useRef<HTMLParagraphElement>(null);
  const id = packageName?.startsWith("@openclaw/") ? packageName.slice("@openclaw/".length) : null;
  // Invalidate immediately on navigation, including while the new selection is being verified.
  const confirmUnpublish = unpublishTarget !== null && unpublishTarget === id && managedId === id;
  const feedback = openingEditor ? "Opening MCP editor…" : status;

  useLayoutEffect(() => {
    setOpeningEditor(false);
    return () => {
      // A reply for the previous selection must not open an editor or clear a newer request.
      editRequestRef.current = null;
    };
  }, [id]);

  useEffect(() => {
    let current = true;
    setManagedId(null);
    if (id) {
      // The scope alone does not establish ownership or a managed bundle's eligibility.
      void getDefinition({ id }).then(
        (definition) => {
          if (current && definition) setManagedId(id);
        },
        () => {
          // Ordinary packages and failed verification must not expose managed actions.
        },
      );
    }
    return () => {
      current = false;
    };
  }, [getDefinition, id]);

  useEffect(() => {
    setUnpublishTarget((target) => (target === id ? target : null));
  }, [id]);

  useEffect(() => {
    if (!confirmUnpublish || !error) return;
    const dialog = unpublishDialogRef.current;
    const active = document.activeElement;
    // Disabling the confirm button can displace focus. Don't interrupt someone who moved it.
    if (dialog && (active === dialog || !dialog.contains(active)))
      unpublishErrorRef.current?.focus();
  }, [confirmUnpublish, error]);

  useLayoutEffect(() => {
    if (confirmDiscard) keepEditingRef.current?.focus();
    else if (resumeEditingRef.current) {
      resumeEditingRef.current.focus();
      resumeEditingRef.current = null;
    }
  }, [confirmDiscard]);

  function closeEditor(restoreLauncher: boolean) {
    editorDismissalTargetRef.current = restoreLauncher ? (editor?.opener ?? null) : null;
    resumeEditingRef.current = null;
    lastEditorControlRef.current = null;
    setConfirmDiscard(false);
    setEditor(null);
  }

  async function edit(opener: HTMLButtonElement) {
    // Keep the launcher focusable with aria-disabled; guard the action itself as well.
    if (!id || managedId !== id || busy || editRequestRef.current) return;
    const request = Symbol();
    editRequestRef.current = request;
    setOpeningEditor(true);
    setError("");
    setStatus("");
    setPublication(null);
    try {
      const definition = await getDefinition({ id });
      if (editRequestRef.current !== request) return;
      if (!definition) throw new Error("Managed integration not found.");
      editorDismissalTargetRef.current = null;
      setEditor({ definition, opener });
    } catch (caught) {
      if (editRequestRef.current === request) setError(message(caught));
    } finally {
      if (editRequestRef.current === request) {
        editRequestRef.current = null;
        setOpeningEditor(false);
      }
    }
  }

  async function remove() {
    if (!unpublishTarget || !confirmUnpublish || busy) return;
    setBusy(true);
    setError("");
    try {
      await unpublish({ id: unpublishTarget });
      setUnpublishTarget(null);
      setPublication(null);
      setStatus("Unpublished. Existing installations have not been changed.");
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="my-4 grid gap-3" aria-label="Managed MCP integrations">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={addButtonRef}
          onClick={(event) => {
            editRequestRef.current = null;
            setOpeningEditor(false);
            setError("");
            setStatus("");
            setPublication(null);
            editorDismissalTargetRef.current = null;
            setEditor({ opener: event.currentTarget });
          }}
        >
          Add MCP integration
        </Button>
        {id && managedId === id ? (
          <Button
            variant="outline"
            disabled={busy}
            aria-disabled={openingEditor || undefined}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            onClick={(event) => void edit(event.currentTarget)}
          >
            Edit MCP integration
          </Button>
        ) : null}
        <Dialog
          open={confirmUnpublish}
          onOpenChange={(open) => {
            if (!open) {
              setUnpublishTarget(null);
              return;
            }
            if (!id || managedId !== id || busy || openingEditor) return;
            unpublishOpenerRef.current = unpublishTriggerRef.current;
            setError("");
            setUnpublishTarget(id);
          }}
        >
          {id && managedId === id ? (
            <DialogTrigger asChild>
              <Button ref={unpublishTriggerRef} variant="outline" disabled={busy || openingEditor}>
                Unpublish MCP integration
              </Button>
            </DialogTrigger>
          ) : null}
          <DialogContent
            ref={unpublishDialogRef}
            onOpenAutoFocus={(event) => {
              const cancel = cancelUnpublishRef.current;
              if (!cancel) return;
              event.preventDefault();
              cancel.focus();
            }}
            onCloseAutoFocus={(event) => {
              const opener = unpublishOpenerRef.current;
              if (opener?.isConnected && !opener.disabled && opener === unpublishTriggerRef.current)
                return;
              // A different selection can replace the original launcher with an identically named one.
              event.preventDefault();
              addButtonRef.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                Unpublish {unpublishTarget ? `@openclaw/${unpublishTarget}` : "integration"}?
              </DialogTitle>
              <DialogDescription>
                This stops new availability through ClawHub. It does not remove or change existing
                installations.
              </DialogDescription>
            </DialogHeader>
            {error ? (
              <p ref={unpublishErrorRef} role="alert" tabIndex={-1}>
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                ref={cancelUnpublishRef}
                variant="outline"
                onClick={() => setUnpublishTarget(null)}
              >
                Cancel
              </Button>
              <Button disabled={busy || !confirmUnpublish} onClick={() => void remove()}>
                {busy ? "Unpublishing…" : "Unpublish"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      <p role="status" className={feedback ? "section-subtitle m-0" : "sr-only"}>
        {feedback}
      </p>
      {publication ? (
        <div className="grid gap-2">
          <p className="section-subtitle m-0">
            Submission receipt · Release: {publication.releaseId}
            {publication.attemptId ? ` · Publish attempt: ${publication.attemptId}` : ""}
          </p>
          {publication.publicationStatus === "published" ? (
            <a href={buildPluginDetailHref(publication.name, { ownerHandle: "openclaw" })}>
              View published package
            </a>
          ) : null}
        </div>
      ) : null}
      {error && !confirmUnpublish ? <p role="alert">{error}</p> : null}
      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (open) return;
          if (confirmDiscard) {
            setConfirmDiscard(false);
            return;
          }
          const state = formHandle.current?.dismissalState();
          if (state === "submitting") return;
          if (state === "changed") {
            // Close takes focus before dismissal; remember the field the person was editing.
            resumeEditingRef.current = lastEditorControlRef.current;
            setConfirmDiscard(true);
            return;
          }
          closeEditor(!editorPointerDismissRef.current);
        }}
      >
        <DialogContent
          className="max-h-[85vh] overflow-y-auto sm:max-w-2xl"
          onPointerDownOutside={() => {
            // Radix dismisses the dialog in the same event. Preserve backdrop behavior.
            editorPointerDismissRef.current = true;
            queueMicrotask(() => {
              editorPointerDismissRef.current = false;
            });
          }}
          onCloseAutoFocus={(event) => {
            const opener = editorDismissalTargetRef.current;
            editorDismissalTargetRef.current = null;
            if (!opener) return;
            // The controlled editor has two launchers; Radix only tracks one DialogTrigger.
            event.preventDefault();
            // The exit animation may finish after focus has moved to another control.
            if (document.activeElement !== document.body) return;
            if (opener.isConnected && !opener.disabled) opener.focus();
            else addButtonRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {confirmDiscard
                ? "Discard unpublished changes?"
                : editor?.definition
                  ? "Publish an updated MCP integration"
                  : "Add MCP integration"}
            </DialogTitle>
            <DialogDescription>
              {confirmDiscard
                ? "Closing the editor will discard your changes."
                : "Publish a remote service connection under OpenClaw. Changes create a new version; installed connections keep their existing settings until updated."}
            </DialogDescription>
          </DialogHeader>
          {confirmDiscard ? (
            <div className="flex justify-end gap-2">
              <Button
                ref={keepEditingRef}
                variant="outline"
                onClick={() => setConfirmDiscard(false)}
              >
                Keep editing
              </Button>
              <Button variant="destructive" onClick={() => closeEditor(true)}>
                Discard changes
              </Button>
            </div>
          ) : null}
          {editor ? (
            <div
              hidden={confirmDiscard}
              onFocusCapture={(event) => {
                if (
                  event.target instanceof HTMLElement &&
                  event.currentTarget.contains(event.target)
                )
                  lastEditorControlRef.current = event.target;
              }}
            >
              <ManagedMcpForm
                ref={formHandle}
                initial={editor.definition}
                onPublished={(receipt) => {
                  editorDismissalTargetRef.current = null;
                  lastEditorControlRef.current = null;
                  setEditor(null);
                  setPublication(receipt);
                  setStatus(
                    `${receipt.name}@${receipt.version} ${receipt.publicationStatus === "published" ? "published." : "submitted for security checks. It was pending publication at submission and is not yet confirmed available for installation."}`,
                  );
                }}
              />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

type EditorFormHandle = { dismissalState: () => "unchanged" | "changed" | "submitting" };

function draftSnapshot(form: HTMLFormElement, initialSelects?: Record<string, string>) {
  const fields = new FormData(form);
  // Radix registers its native select options after mount. Use their declared initial values
  // for the opening snapshot; the closing snapshot reads the user's actual selections.
  for (const [name, value] of Object.entries(initialSelects ?? {})) fields.set(name, value);
  return JSON.stringify(
    Array.from(fields, ([name, value]) => [
      name,
      typeof value === "string" ? value : value.name,
    ]).sort(([a], [b]) => a.localeCompare(b)),
  );
}

function ManagedMcpForm({
  ref,
  initial,
  onPublished,
}: {
  ref: Ref<EditorFormHandle>;
  initial?: ManagedMcpDefinition;
  onPublished: (receipt: PublicationReceipt) => void;
}) {
  const publish = useAction(api.managedMcp.publish);
  const [auth, setAuth] = useState<string>(initial?.connection.auth.kind ?? "oauth");
  const [busy, setBusy] = useState(false);
  const [hasReplacement, setHasReplacement] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const initialDraft = useRef("");
  useLayoutEffect(() => {
    if (formRef.current)
      initialDraft.current = draftSnapshot(formRef.current, {
        auth: initial?.connection.auth.kind ?? "oauth",
        category: initial?.category ?? "integrations",
        transport: initial?.connection.transport ?? "streamable-http",
      });
  }, [initial]);
  useImperativeHandle(
    ref,
    () => ({
      dismissalState() {
        if (busy) return "submitting";
        // Rejection clears the file input, but not a previously accepted replacement.
        if (hasReplacement) return "changed";
        return formRef.current && draftSnapshot(formRef.current) !== initialDraft.current
          ? "changed"
          : "unchanged";
      },
    }),
    [busy, hasReplacement],
  );
  const [publishError, setPublishError] = useState<{ message: string } | null>(null);
  const [iconPreview, setIconPreview] = useState(initial?.icon.pngBase64 ?? "");
  const [iconReading, setIconReading] = useState(false);
  const [iconError, setIconError] = useState("");
  const [iconLicense, setIconLicense] = useState(initial?.icon.license ?? "");
  const [iconAttribution, setIconAttribution] = useState(initial?.icon.attribution ?? "");
  const [iconSourceUrl, setIconSourceUrl] = useState(initial?.icon.sourceUrl ?? "");
  const [iconLicenseUrl, setIconLicenseUrl] = useState(initial?.icon.licenseUrl ?? "");
  const parkedOriginal = useRef<
    (ManagedMcpDefinition["icon"] & Pick<ManagedMcpDefinition, "id" | "version">) | null
  >(null);
  const pickerId = useId();
  const iconErrorId = `${pickerId}-error`;
  const iconInput = useRef<HTMLInputElement>(null);
  const iconReader = useRef<FileReader | null>(null);
  const publishAlertRef = useRef<HTMLDivElement>(null);
  const publishActionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => iconReader.current?.abort(), []);
  useEffect(() => {
    if (!publishError) return;
    // The inserted error can push the retry button below the dialog viewport.
    publishAlertRef.current?.focus({ preventScroll: true });
    publishActionsRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [publishError]);
  const nextVersion = initial
    ? initial.version.replace(/\d+$/, (patch) => String(Number(patch) + 1))
    : "1.0.0";

  function selectIcon(file?: File) {
    if (file && (file.size > 512 * 1024 || file.type !== "image/png")) {
      // Reject before replacing the accepted preview or its rights. Only the native picker resets.
      if (iconInput.current) iconInput.current.value = "";
      setIconError("Choose a PNG icon no larger than 512KB.");
      return;
    }
    iconReader.current?.abort();
    iconReader.current = null;
    setIconError("");
    setIconReading(false);
    setHasReplacement(Boolean(file));
    if (!file) {
      if (!hasReplacement) return;
      const parked = parkedOriginal.current;
      const matching =
        initial &&
        parked &&
        parked.id === initial.id &&
        parked.version === initial.version &&
        parked.pngBase64 === initial.icon.pngBase64
          ? parked
          : initial?.icon;
      parkedOriginal.current = null;
      setIconPreview(initial?.icon.pngBase64 ?? "");
      setIconLicense(matching?.license ?? "");
      setIconAttribution(matching?.attribution ?? "");
      setIconSourceUrl(matching?.sourceUrl ?? "");
      setIconLicenseUrl(matching?.licenseUrl ?? "");
      return;
    }
    if (initial && !hasReplacement) {
      // Preserve the original draft only on departure from the original, never from another replacement.
      parkedOriginal.current = {
        id: initial.id,
        version: initial.version,
        pngBase64: initial.icon.pngBase64,
        license: iconLicense,
        attribution: iconAttribution,
        sourceUrl: iconSourceUrl,
        licenseUrl: iconLicenseUrl,
      };
    }
    setIconPreview("");
    // A replacement asset does not inherit the previous image's license or attribution.
    setIconLicense("");
    setIconAttribution("");
    setIconSourceUrl("");
    setIconLicenseUrl("");
    setIconReading(true);
    const reader = new FileReader();
    iconReader.current = reader;
    reader.addEventListener("load", () => {
      if (iconReader.current !== reader) return;
      setIconPreview(typeof reader.result === "string" ? (reader.result.split(",")[1] ?? "") : "");
      setIconReading(false);
    });
    reader.addEventListener("error", () => {
      if (iconReader.current !== reader) return;
      setIconError((current) => current || "Could not read icon.");
      setIconReading(false);
    });
    reader.readAsDataURL(file);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (iconReading || iconError) return;
    setBusy(true);
    setPublishError(null);
    const data = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = data.get(name);
      return typeof value === "string" ? value : "";
    };
    try {
      const definition = {
        id: text("id"),
        name: text("name"),
        company: text("company"),
        description: text("description"),
        category: text("category"),
        version: text("version"),
        ...(text("setup") ? { setup: text("setup") } : {}),
        icon: {
          pngBase64: iconPreview,
          license: iconLicense,
          attribution: iconAttribution,
          ...(iconSourceUrl ? { sourceUrl: iconSourceUrl } : {}),
          ...(iconLicenseUrl ? { licenseUrl: iconLicenseUrl } : {}),
        },
        connection: {
          url: text("url"),
          transport: text("transport"),
          auth:
            auth === "oauth"
              ? {
                  kind: auth,
                  ...(text("scope") ? { scope: text("scope") } : {}),
                  // Preserve CLI-authored CIMD identity when editing other fields.
                  ...(initial?.connection.auth.kind === "oauth" &&
                  initial.connection.auth.clientMetadataUrl
                    ? { clientMetadataUrl: initial.connection.auth.clientMetadataUrl }
                    : {}),
                }
              : auth === "api-key"
                ? { kind: auth, header: text("header"), placeholder: text("placeholder") }
                : { kind: "none" },
        },
      };
      const result = await publish({ definition });
      const name = `@openclaw/${definition.id}`;
      onPublished({
        name,
        version: definition.version,
        releaseId: result.releaseId,
        attemptId: result.attemptId,
        publicationStatus: result.publicationStatus,
      });
    } catch (caught) {
      setPublishError({ message: message(caught) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={(event) => void submit(event)} className="grid gap-4">
      <fieldset disabled={busy} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Integration id"
            name="id"
            defaultValue={initial?.id}
            readOnly={Boolean(initial)}
            placeholder="linear"
          />
          <DefinitionTextField label="Version" name="version" defaultValue={nextVersion} />
          <DefinitionTextField label="Display name" name="name" defaultValue={initial?.name} />
          <Field label="Service company" name="company" defaultValue={initial?.company} />
        </div>
        <Field
          label="Brief description"
          name="description"
          defaultValue={initial?.description}
          maxLength={300}
        />
        <SelectField
          label="Category"
          name="category"
          defaultValue={initial?.category ?? "integrations"}
          items={PLUGIN_CATEGORY_DEFINITIONS.map((item) => ({
            value: item.slug,
            label: item.label,
          }))}
        />
        <Field
          label="MCP endpoint"
          name="url"
          defaultValue={initial?.connection.url}
          type="url"
          placeholder="https://mcp.example.com/mcp"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Transport"
            name="transport"
            defaultValue={initial?.connection.transport ?? "streamable-http"}
            items={[
              { value: "streamable-http", label: "Streamable HTTP" },
              { value: "sse", label: "SSE" },
            ]}
          />
          <SelectField
            label="Authentication"
            name="auth"
            defaultValue={auth}
            onValueChange={setAuth}
            items={[
              { value: "oauth", label: "OAuth" },
              { value: "api-key", label: "API key" },
              { value: "none", label: "No authentication" },
            ]}
          />
        </div>
        {auth === "oauth" ? (
          <Field
            label="OAuth scopes (optional)"
            name="scope"
            required={false}
            defaultValue={
              initial?.connection.auth.kind === "oauth" ? initial.connection.auth.scope : ""
            }
          />
        ) : null}
        {auth === "api-key" ? (
          <>
            <Field
              label="Credential header"
              name="header"
              defaultValue={
                initial?.connection.auth.kind === "api-key"
                  ? initial.connection.auth.header
                  : "Authorization"
              }
            />
            <Field
              label="Credential placeholder"
              name="placeholder"
              defaultValue={
                initial?.connection.auth.kind === "api-key"
                  ? initial.connection.auth.placeholder
                  : ""
              }
              placeholder="Bearer ${SERVICE_API_KEY}"
            />
            <p className="section-subtitle m-0">
              Use an environment placeholder. Never enter an API key or token.
            </p>
          </>
        ) : null}
        <div className="grid gap-2">
          <Label htmlFor="mcp-setup">Essential setup notes (optional)</Label>
          <Textarea id="mcp-setup" name="setup" maxLength={2000} defaultValue={initial?.setup} />
        </div>
        <Field
          ref={iconInput}
          id={pickerId}
          label={initial ? "Replace icon (PNG, optional)" : "Icon (PNG)"}
          name="icon"
          type="file"
          accept="image/png"
          aria-describedby={iconError ? iconErrorId : undefined}
          required={!initial}
          onChange={(event) => selectIcon(event.currentTarget.files?.[0])}
        />
        {iconReading ? <p role="status">Reading icon…</p> : null}
        {iconError ? (
          <p id={iconErrorId} role="alert">
            {iconError}
          </p>
        ) : null}
        {initial && (hasReplacement || iconError) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => {
              const input = iconInput.current;
              if (!input) return;
              // The native file selection is also part of the editor's dirty-state snapshot.
              input.value = "";
              selectIcon();
              input.focus();
            }}
          >
            Use original icon
          </Button>
        ) : null}
        {iconPreview ? (
          <figure className="m-0 flex items-center gap-3">
            <img
              src={`data:image/png;base64,${iconPreview}`}
              width="64"
              height="64"
              className="object-contain"
              alt="Icon for this version"
              onError={() =>
                setIconError(
                  (current) => current || "This image could not be displayed. Choose a valid PNG.",
                )
              }
            />
            <figcaption className="section-subtitle m-0">Icon for this version</figcaption>
          </figure>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Icon license or rights"
            name="iconLicense"
            value={iconLicense}
            onChange={(event) => setIconLicense(event.currentTarget.value)}
            placeholder="MIT or provider brand terms"
          />
          <Field
            label="Icon attribution"
            name="iconAttribution"
            value={iconAttribution}
            onChange={(event) => setIconAttribution(event.currentTarget.value)}
          />
          <Field
            label="Official icon source URL"
            name="iconSourceUrl"
            type="url"
            value={iconSourceUrl}
            required={iconLicense !== "MIT"}
            onChange={(event) => setIconSourceUrl(event.currentTarget.value)}
          />
          <Field
            label="Icon license or brand terms URL"
            name="iconLicenseUrl"
            type="url"
            value={iconLicenseUrl}
            required={iconLicense !== "MIT"}
            onChange={(event) => setIconLicenseUrl(event.currentTarget.value)}
          />
        </div>
        <p className="section-subtitle m-0">
          Company logos keep their own rights and attribution. The wrapper’s MIT license does not
          license the logo.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" name="rights" required />I have the rights to
          publish this wrapper and icon under their stated licenses.
        </label>
      </fieldset>
      <p className="section-subtitle m-0">
        Normal publication checks apply. Scanning the package does not certify the remote service or
        its future tools.
      </p>
      <div ref={publishActionsRef} className="grid gap-2">
        {publishError ? (
          <Alert ref={publishAlertRef} variant="destructive" tabIndex={-1}>
            <AlertDescription>{publishError.message}</AlertDescription>
          </Alert>
        ) : null}
        <Button type="submit" disabled={busy || iconReading || Boolean(iconError)}>
          {busy ? "Submitting…" : "Publish version"}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  name,
  id = `mcp-${name}`,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={name} required {...props} />
    </div>
  );
}

// Keep these field predicates aligned with parseManagedMcpDefinition.
function DefinitionTextField({
  name,
  label,
  defaultValue,
}: {
  name: "version" | "name";
  label: string;
  defaultValue?: string;
}) {
  const [error, setError] = useState("");
  const touched = useRef(false);
  const errorId = "mcp-" + name + "-error";
  function validate(input: HTMLInputElement, disclose: boolean) {
    if (disclose) touched.current = true;
    const text = input.value;
    let validationMessage = "";
    if (text && name === "version" && !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(text)) {
      validationMessage = "Enter a stable version such as 1.2.3, with no suffix or leading zeros.";
    } else if (text && name === "name") {
      if (!text.trim()) validationMessage = "Enter a display name that is not just spaces.";
      else if (text.length > 120)
        validationMessage = "Use no more than 120 characters for the display name.";
      else if (Array.from(text).some((c) => c.charCodeAt(0) < 32 && !"\t\n\r".includes(c)))
        validationMessage = "Remove control characters from the display name.";
    }
    // An empty value belongs to the existing native required constraint.
    input.setCustomValidity(validationMessage);
    setError(
      touched.current
        ? validationMessage ||
            (input.validity.valueMissing ? "Enter a " + label.toLowerCase() + "." : "")
        : "",
    );
  }
  return (
    <div className="grid gap-1">
      <Field
        name={name}
        label={label}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => validate(event.currentTarget, false)}
        onBlur={(event) => validate(event.currentTarget, true)}
        onInvalid={(event) => validate(event.currentTarget, true)}
      />
      <span
        id={errorId}
        aria-live="polite"
        aria-atomic="true"
        className={error ? "text-sm" : "sr-only"}
      >
        {error}
      </span>
    </div>
  );
}

function SelectField({
  label,
  name,
  items,
  ...props
}: {
  label: string;
  name: string;
  items: Array<{ value: string; label: string }>;
  defaultValue: string;
  onValueChange?: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={`mcp-${name}`}>{label}</Label>
      <Select name={name} {...props}>
        <SelectTrigger id={`mcp-${name}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
