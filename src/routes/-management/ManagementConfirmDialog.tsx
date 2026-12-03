import { useEffect, useRef, useState } from "react";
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
  const canConfirm = !reasonRequired || reason.trim().length > 0;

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
          <label className="management-confirm-field">
            <span>{request.reason.label}</span>
            <Textarea
              autoFocus
              rows={3}
              maxLength={request.reason.maxLength}
              placeholder={request.reason.placeholder}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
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
              request?.onConfirm(reason.trim() || undefined);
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
