import { captureAnalyticsOperation } from "./analyticsEvents";
import { copyText } from "./clipboard";

type CopyMethod = "cli" | "skills" | "prompt" | "link";

export async function copyInstallText(text: string, method?: CopyMethod) {
  const operation = captureAnalyticsOperation();
  const copied = await copyText(text).catch(() => false);
  operation?.emit("copy_action", {
    content_type: "install",
    action_result: copied ? "success" : "error",
    ui_location: "install",
    method,
  });
  return copied;
}
