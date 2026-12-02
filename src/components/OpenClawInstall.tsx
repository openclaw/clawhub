import { ChevronDown, Terminal } from "lucide-react";
import { useId } from "react";
import { toast } from "sonner";
import { copyInstallText } from "../lib/copyInstallText";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

type InstallFamily = "plugins" | "skills" | "templates";

export function buildOpenClawInstallHref(family: InstallFamily, name: string) {
  return `openclaw://${family}/install?${new URLSearchParams({ name })}`;
}

function InstallCommandMenu({ command }: { command: string }) {
  const commandId = useId();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="primary"
          className="openclaw-install-button openclaw-install-toggle"
          aria-label="More install options"
        >
          <ChevronDown size={16} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={5}
        collisionPadding={12}
        className="openclaw-install-menu"
      >
        <DropdownMenuItem
          aria-label="Copy CLI command"
          aria-describedby={commandId}
          onSelect={() => {
            void copyInstallText(command, "cli").then((copied) => {
              if (copied) toast.success("CLI command copied");
              else toast.error("Could not copy CLI command");
            });
          }}
        >
          <Terminal size={16} aria-hidden="true" />
          <span className="min-w-0">
            <span>Copy CLI command</span>
            <code id={commandId} translate="no" title={command}>
              {command}
            </code>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The receiving app resolves and reviews this identity; the website grants no authority.
export function OpenClawInstall({
  family,
  name,
  cliCommand,
}: {
  family: InstallFamily;
  name: string;
  cliCommand?: string;
}) {
  const captionId = useId();
  const href = buildOpenClawInstallHref(family, name);
  const desktopLink = (
    <Button asChild variant="primary" className="openclaw-install-button">
      <a href={href} aria-describedby={captionId}>
        Install in OpenClaw
      </a>
    </Button>
  );
  return (
    <div className="openclaw-install">
      {cliCommand ? (
        <div className="openclaw-install-split">
          {desktopLink}
          <InstallCommandMenu command={cliCommand} />
        </div>
      ) : (
        desktopLink
      )}
      <small className="openclaw-install-caption" id={captionId}>
        Requires <a href="https://openclaw.ai/install">OpenClaw desktop app</a>
      </small>
    </div>
  );
}
