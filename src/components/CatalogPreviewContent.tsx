import type { ReactNode } from "react";
import "./CatalogPreviewContent.css";
import { DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export function CatalogPreviewContent({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <DialogContent
      className="catalog-preview-dialog"
      {...(!description && { "aria-describedby": undefined })}
    >
      <header className="pr-10">
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </header>
      {children}
    </DialogContent>
  );
}
