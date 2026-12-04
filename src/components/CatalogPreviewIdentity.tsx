import type { ReactNode } from "react";
import "./CatalogPreviewIdentity.css";

export function CatalogPreviewIdentity({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="catalog-preview-identity">
      <span className="catalog-preview-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
