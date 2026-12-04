import {
  Activity,
  BookOpen,
  Bot,
  Brain,
  CalendarDays,
  ChartNoAxesCombined,
  CodeXml,
  Database,
  Files,
  GitBranch,
  Globe,
  Handshake,
  HeartPulse,
  House,
  Inbox,
  Lightbulb,
  ListChecks,
  ListTodo,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Mic,
  Monitor,
  Package,
  Paintbrush,
  Palette,
  Plane,
  Plug,
  Popcorn,
  Search,
  Server,
  Settings2,
  Shield,
  Shapes,
  Slash,
  WalletCards,
  Wrench,
  Workflow,
  Zap,
} from "lucide-react";
import type { ComponentType } from "react";

type CategoryIconComponent = ComponentType<{
  className?: string;
  size?: number;
  strokeWidth?: number;
}>;

const CATEGORY_ICONS = {
  activity: Activity,
  "book-open": BookOpen,
  bot: Bot,
  brain: Brain,
  "calendar-days": CalendarDays,
  "chart-no-axes-combined": ChartNoAxesCombined,
  "code-xml": CodeXml,
  database: Database,
  files: Files,
  "git-branch": GitBranch,
  globe: Globe,
  handshake: Handshake,
  "heart-pulse": HeartPulse,
  house: House,
  inbox: Inbox,
  lightbulb: Lightbulb,
  "list-checks": ListChecks,
  "list-todo": ListTodo,
  megaphone: Megaphone,
  "message-circle": MessageCircle,
  "message-square": MessageSquare,
  mic: Mic,
  monitor: Monitor,
  package: Package,
  paintbrush: Paintbrush,
  palette: Palette,
  plane: Plane,
  plug: Plug,
  popcorn: Popcorn,
  search: Search,
  server: Server,
  "settings-2": Settings2,
  shield: Shield,
  shapes: Shapes,
  "wallet-cards": WalletCards,
  wrench: Wrench,
  workflow: Workflow,
  zap: Zap,
} as const satisfies Record<string, CategoryIconComponent>;

export function getCategoryIconComponent(iconName: string | null | undefined) {
  if (!iconName) return null;
  return Object.hasOwn(CATEGORY_ICONS, iconName)
    ? CATEGORY_ICONS[iconName as keyof typeof CATEGORY_ICONS]
    : null;
}

export const UNRESOLVED_SKILL_CATEGORY_ICON = Slash;
