import { useId } from "react";
import { Button } from "./ui/button";

type InstallFamily = "plugins" | "skills" | "templates";

// The receiving app resolves and reviews this identity; the website grants no authority.
export function OpenClawInstall({ family, name }: { family: InstallFamily; name: string }) {
  const captionId = useId();
  const href = `openclaw://${family}/install?${new URLSearchParams({ name })}`;

  return (
    <div className="openclaw-install">
      <Button asChild variant="primary" className="openclaw-install-button">
        <a href={href} aria-describedby={captionId}>
          Install in OpenClaw
        </a>
      </Button>
      <small className="openclaw-install-caption" id={captionId}>
        Requires <a href="https://openclaw.ai/install">OpenClaw desktop app</a>
      </small>
    </div>
  );
}
