import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";

export type ManagementConfirmRequest = {
  title: string;
  body?: string;
  confirmLabel: string;
  destructive?: boolean;
  reason?: {
    label: string;
    placeholder?: string;
    required?: boolean;
    maxLength?: number;
  };
  onConfirm: (reason: string | undefined) => void;
};

export function ManagementConfirmDialog({
  request,
  onClose,
}: {
  request: (ManagementConfirmRequest & { opener: HTMLButtonElement }) | null;
  onClose: () => void;
}) {
  const reasonId = useId();
  const reasonErrorId = `${reasonId}-error`;
  const [reason, setReason] = useState("");
  const dismissedOpener = useRef<HTMLButtonElement | null>(null);
  const dismiss = () => {
    dismissedOpener.current = request?.opener ?? null;
    onClose();
  };

  useEffect(() => {
    setReason("");
  }, [request]);

  const reasonRequired = request?.reason?.required ?? false;
  const trimmedReason = reason.trim();
  const maxLength = request?.reason?.maxLength;
  // Validate what we send; a native maxLength silently drops the end of a paste.
  const reasonTooLong = maxLength !== undefined && trimmedReason.length > maxLength;
  const canConfirm = !reasonTooLong && (!reasonRequired || trimmedReason.length > 0);

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        className="management-confirm"
        onCloseAutoFocus={(event) => {
          const opener = dismissedOpener.current;
          dismissedOpener.current = null;
          // Another dialog may have taken focus or hidden this opener by the time we unmount.
          if (
            !opener?.isConnected ||
            opener.ownerDocument.activeElement !== opener.ownerDocument.body ||
            opener.closest('[aria-hidden="true"], [inert], :disabled')
          ) {
            return;
          }
          event.preventDefault();
          opener.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{request?.title}</DialogTitle>
          {request?.body ? <DialogDescription>{request.body}</DialogDescription> : null}
        </DialogHeader>
        {request?.reason ? (
          <div className="management-confirm-field">
            <label htmlFor={reasonId}>{request.reason.label}</label>
            <Textarea
              id={reasonId}
              autoFocus
              rows={3}
              aria-invalid={reasonTooLong || undefined}
              aria-describedby={reasonTooLong ? reasonErrorId : undefined}
              placeholder={request.reason.placeholder}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            {reasonTooLong ? (
              <span id={reasonErrorId} className="text-status-error-fg" role="alert">
                Shorten the reason to {maxLength} characters or fewer.
              </span>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={dismiss}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={request?.destructive ? "destructive" : "primary"}
            disabled={!canConfirm}
            onClick={() => {
              dismissedOpener.current = null;
              request?.onConfirm(trimmedReason || undefined);
              onClose();
            }}
          >
            {request?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
