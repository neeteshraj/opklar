// Icons8 "Fluency Systems Regular" (https://icons8.com). The console shows no attribution link, which the
// Icons8 free licence requires: shipping these needs a paid Icons8 licence. Each PNG is a mask over currentColor, so an
// icon takes the colour of the text around it and follows the theme. They render as <svg> elements, so
// styles written for SVG icons (size-*, text-*, [&_svg]) apply unchanged.
import type { SVGProps } from 'react'
import { cn } from '@/lib/utils'

const files = import.meta.glob<string>('../assets/icons8/*.png', { eager: true, query: '?url', import: 'default' })

export type IconProps = SVGProps<SVGSVGElement>
export type LucideIcon = (props: IconProps) => React.JSX.Element

function icon(name: string, file: string): LucideIcon {
  const src = files[`../assets/icons8/${file}.png`]
  if (!src) throw new Error(`missing icon ${file}`)
  const mask = `url("${src}") center / contain no-repeat`
  const Icon = ({ className, style, ...props }: IconProps) => (
    <svg aria-hidden={props['aria-label'] ? undefined : true} {...props} className={cn('size-4 shrink-0', className)} style={{ backgroundColor: 'currentColor', mask, WebkitMask: mask, ...style }} />
  )
  Icon.displayName = name
  return Icon
}

export const Activity = icon('Activity', 'pulse')
export const AlertTriangle = icon('AlertTriangle', 'error')
export const ArrowDown = icon('ArrowDown', 'down')
export const ArrowLeft = icon('ArrowLeft', 'left')
export const ArrowRight = icon('ArrowRight', 'right')
export const ArrowUp = icon('ArrowUp', 'up')
export const BellOff = icon('BellOff', 'no-reminders')
export const BellRing = icon('BellRing', 'appointment-reminders')
export const Bookmark = icon('Bookmark', 'bookmark-ribbon')
export const Bug = icon('Bug', 'bug')
export const Check = icon('Check', 'checkmark')
export const CheckCheck = icon('CheckCheck', 'double-tick')
export const CheckCircle2 = icon('CheckCircle2', 'ok')
export const ChevronDown = icon('ChevronDown', 'expand-arrow')
export const ChevronRight = icon('ChevronRight', 'forward')
export const ChevronUp = icon('ChevronUp', 'collapse-arrow')
export const ChevronsUpDown = icon('ChevronsUpDown', 'sorting-arrows')
export const Clock = icon('Clock', 'clock')
export const Copy = icon('Copy', 'copy')
export const Database = icon('Database', 'database')
export const Eye = icon('Eye', 'visible')
export const EyeOff = icon('EyeOff', 'hide')
export const Filter = icon('Filter', 'filter')
export const FolderKanban = icon('FolderKanban', 'folder-invoices')
export const Gauge = icon('Gauge', 'speed')
export const GitBranch = icon('GitBranch', 'code-fork')
export const Globe = icon('Globe', 'globe')
export const Inbox = icon('Inbox', 'inbox')
export const KeyRound = icon('KeyRound', 'key')
export const LayoutDashboard = icon('LayoutDashboard', 'dashboard-layout')
export const LayoutGrid = icon('LayoutGrid', 'squared-menu')
export const LineChart = icon('LineChart', 'line-chart')
export const Loader2 = icon('Loader2', 'loading')
export const LogOut = icon('LogOut', 'exit')
export const Monitor = icon('Monitor', 'monitor')
export const Moon = icon('Moon', 'crescent-moon')
export const MoreHorizontal = icon('MoreHorizontal', 'more')
export const MoveLeft = icon('MoveLeft', 'long-arrow-left')
export const MoveRight = icon('MoveRight', 'long-arrow-right')
export const Network = icon('Network', 'mind-map')
export const Pause = icon('Pause', 'pause')
export const Pencil = icon('Pencil', 'edit')
export const Play = icon('Play', 'play')
export const Plug = icon('Plug', 'electrical')
export const Plus = icon('Plus', 'plus-math')
export const Power = icon('Power', 'shutdown')
export const RefreshCw = icon('RefreshCw', 'refresh')
export const Repeat2 = icon('Repeat2', 'repeat')
export const RotateCcw = icon('RotateCcw', 'undo')
export const Route = icon('Route', 'route')
export const Rows3 = icon('Rows3', 'rows')
export const ScrollText = icon('ScrollText', 'regular-document')
export const Search = icon('Search', 'search')
export const Send = icon('Send', 'sent')
export const Server = icon('Server', 'server')
export const Settings = icon('Settings', 'settings')
export const Bot = icon('Bot', 'chatbot')
export const Users = icon('Users', 'conference-call')
export const UserRound = icon('UserRound', 'user')
export const SlidersHorizontal = icon('SlidersHorizontal', 'sorting-options')
export const Star = icon('Star', 'star')
export const StarFilled = icon('StarFilled', 'star-filled')
export const ShieldCheck = icon('ShieldCheck', 'security-checked')
export const Sun = icon('Sun', 'sun')
export const Target = icon('Target', 'goal')
export const Trash2 = icon('Trash2', 'trash')
export const Waypoints = icon('Waypoints', 'tree-structure')
export const X = icon('X', 'multiply')
export const Zap = icon('Zap', 'flash-on')
export const Router = icon('Router', 'router')
export const MemoryStick = icon('MemoryStick', 'memory-slot')
export const ListOrdered = icon('ListOrdered', 'queue')
export const Cloud = icon('Cloud', 'cloud')
export const AppWindow = icon('AppWindow', 'browser-window')
export const Ship = icon('Ship', 'ship-wheel')
export const Box = icon('Box', 'box')
export const GripVertical = icon('GripVertical', 'drag-reorder')
export const Braces = icon('Braces', 'code')
export const FileUp = icon('FileUp', 'import')
export const Download = icon('Download', 'download')
export const XIcon = X
export const SearchIcon = Search
export const CheckIcon = Check
export const ChevronDownIcon = ChevronDown
export const ChevronUpIcon = ChevronUp
export const ChevronRightIcon = ChevronRight
