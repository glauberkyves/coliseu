// Ícones Lucide como strings SVG (para usar dentro dos templates HTML).
import {
  ArrowDown,
  ArrowLeft,
  ListTodo,
  NotebookPen,
  ArrowLeftRight,
  ArrowUp,
  Bell,
  Blocks,
  Box,
  CaseSensitive,
  Check,
  CodeXml,
  CircleCheck,
  CircleDot,
  CircleDashed,
  CircleX,
  Clock,
  Copy,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  GitPullRequestDraft,
  MessageSquare,
  Mic,
  UserCheck,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Gauge,
  Globe,
  Hand,
  File,
  FileText,
  Folder,
  Shield,
  Columns2,
  Pause,
  PictureInPicture2,
  ScrollText,
  Ellipsis,
  FolderOpen,
  Keyboard,
  LoaderCircle,
  Palette,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  RotateCw,
  ImagePlus,
  Maximize2,
  Minimize2,
  Sparkles,
  Square,
  RefreshCw,
  Regex,
  Rows2,
  Search,
  Settings,
  Smartphone,
  Menu,
  SquareTerminal,
  Trash2,
  UserRound,
  X,
  createElement,
} from "lucide";

const ICONS = {
  arrowDown: ArrowDown,
  arrowLeft: ArrowLeft,
  todo: ListTodo,
  notes: NotebookPen,
  arrowUp: ArrowUp,
  bell: Bell,
  blocks: Blocks,
  box: Box,
  caseSensitive: CaseSensitive,
  check: Check,
  code: CodeXml,
  circleCheck: CircleCheck,
  record: CircleDot,
  circleDashed: CircleDashed,
  circleX: CircleX,
  clock: Clock,
  copy: Copy,
  external: ExternalLink,
  branch: GitBranch,
  pr: GitPullRequest,
  prDraft: GitPullRequestDraft,
  message: MessageSquare,
  mic: Mic,
  userCheck: UserCheck,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,
  chevronLeft: ChevronLeft,
  gauge: Gauge,
  globe: Globe,
  hand: Hand,
  file: FileText,
  shield: Shield,
  folder: FolderOpen,
  folderClosed: Folder,
  fileBlank: File,
  keyboard: Keyboard,
  loader: LoaderCircle,
  more: Ellipsis,
  palette: Palette,
  panel: PanelLeft,
  pencil: Pencil,
  plus: Plus,
  play: Play,
  stop: Square,
  restart: RotateCw,
  image: ImagePlus,
  maximize: Maximize2,
  minimize: Minimize2,
  sparkles: Sparkles,
  refresh: RefreshCw,
  regex: Regex,
  search: Search,
  settings: Settings,
  phone: Smartphone,
  menu: Menu,
  splitDown: Rows2,
  splitRight: Columns2,
  swap: ArrowLeftRight,
  terminal: SquareTerminal,
  pause: Pause,
  float: PictureInPicture2,
  logs: ScrollText,
  trash: Trash2,
  user: UserRound,
  x: X,
} as const;

export type IconName = keyof typeof ICONS;

const cache = new Map<string, string>();

/** SVG do ícone como string. `size` em px. */
export function icon(name: IconName, size = 15, cls = ""): string {
  const key = `${name}:${size}:${cls}`;
  let svg = cache.get(key);
  if (!svg) {
    const el = createElement(ICONS[name], {
      width: size,
      height: size,
      "stroke-width": 1.75,
      class: `i ${cls}`.trim(),
      "aria-hidden": "true",
    });
    svg = el.outerHTML;
    cache.set(key, svg);
  }
  return svg;
}

/** Símbolo estilizado do Claude (estrela de raios). */
export function claudeMark(size = 14): string {
  const rays = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    const long = i % 2 === 0 ? 10.5 : 8.2;
    const x = 12 + Math.cos(a) * long;
    const y = 12 + Math.sin(a) * long;
    return `<line x1="12" y1="12" x2="${x.toFixed(2)}" y2="${y.toFixed(2)}"/>`;
  }).join("");
  return `<svg class="i mark-claude" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><g stroke="currentColor" stroke-width="2.6" stroke-linecap="round">${rays}</g></svg>`;
}

// Logos das marcas (só o desenho, na cor do texto). OpenAI e Docker: Simple Icons (CC0);
// Grok: LobeHub Icons (MIT).
const brand = (cls: string, d: string, size: number) =>
  `<svg class="i ${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="${d}"/></svg>`;

export const openaiMark = (size = 14) => brand("mark-openai", "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z", size);

export const dockerMark = (size = 14) => brand("mark-docker", "M13.983 11.078h2.119a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.119a.185.185 0 00-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 00.186-.186V3.574a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 00.186-.186V6.29a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 00.184-.186V6.29a.185.185 0 00-.185-.185H8.1a.185.185 0 00-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 00.185-.186V6.29a.185.185 0 00-.185-.185H5.136a.186.186 0 00-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 00.185-.185V9.006a.185.185 0 00-.184-.186h-2.12a.186.186 0 00-.186.186v1.887c0 .102.084.185.186.185m-2.92 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.082.185.185.185M23.763 9.89c-.065-.051-.672-.51-1.954-.51-.338.001-.676.03-1.01.087-.248-1.7-1.653-2.53-1.716-2.566l-.344-.199-.226.327c-.284.438-.49.922-.612 1.43-.23.97-.09 1.882.403 2.661-.595.332-1.55.413-1.744.42H.751a.751.751 0 00-.75.748 11.376 11.376 0 00.692 4.062c.545 1.428 1.355 2.48 2.41 3.124 1.18.723 3.1 1.137 5.275 1.137.983.003 1.963-.086 2.93-.266a12.248 12.248 0 003.823-1.389c.98-.567 1.86-1.288 2.61-2.136 1.252-1.418 1.998-2.997 2.553-4.4h.221c1.372 0 2.215-.549 2.68-1.009.309-.293.55-.65.707-1.046l.098-.288Z", size);

export const grokMark = (size = 14) => brand("mark-grok", "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815", size);
