import type { ReactNode } from "react";
import "./CatalogPreviewContent.css";
import { CatalogPreviewIdentity } from "./CatalogPreviewIdentity";
import { DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export function CatalogPreviewContent({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const heading = (
    <>
      <DialogTitle>{title}</DialogTitle>
      {description ? <DialogDescription>{description}</DialogDescription> : null}
    </>
  );
  return (
    <DialogContent
      className="catalog-preview-dialog"
      onFocusCapture={(event) => {
        // The focus trap wraps with preventScroll; keep the focused control in this scrollport.
        if (event.target instanceof HTMLElement) {
          event.target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        }
      }}
      {...(!description && { "aria-describedby": undefined })}
    >
      <header className="pr-10">
        {icon ? <CatalogPreviewIdentity icon={icon}>{heading}</CatalogPreviewIdentity> : heading}
      </header>
      {children}
    </DialogContent>
  );
}
