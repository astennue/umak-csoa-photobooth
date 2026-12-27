'use client'

import { useSession, signOut } from 'next-auth/react'
import { useState, useEffect } from 'react'
import { useAppStore, type Page } from '@/lib/store'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import {
  LayoutDashboard,
  Building2,
  Calendar,
  Users,
  ListOrdered,
  ImageIcon,
  Palette,
  Printer,
  Monitor,
  ScrollText,
  Menu,
  Moon,
  Sun,
  UserCog,
  LogOut,
  ChevronDown,
  Radio,
  Camera,
  Settings,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import Image from 'next/image'

import DashboardPage from '@/components/dashboard'
import OrganizationsPage from '@/components/organizations'
import EventsPage from '@/components/events'
import SessionsPage from '@/components/sessions'
import QueuePage from '@/components/queue'
import GalleryPage from '@/components/gallery'
import TemplatesPage from '@/components/templates'
import DevicesPage from '@/components/devices'
import AuditLogPage from '@/components/audit-log'
import PrintJobsPage from '@/components/print-jobs'
import UsersPage from '@/components/users'
import LoginPage from '@/components/login-page'
import LiveDisplayPage from '@/components/live-display'
import VirtualBackgroundPage from '@/components/virtual-background'
import SettingsPage from '@/components/settings-page'
import PhotoShareView from '@/components/photo-share-view'

type NavItem = { page: Page; label: string; icon: React.ComponentType<{ className?: string }> }

// Shared sidebar theme variables — used by the desktop sidebar, the mobile
// drawer and the provider so nav item hover/active styles resolve everywhere.
const sidebarStyleVars = {
  '--sidebar': 'transparent',
  '--sidebar-foreground': 'rgba(255,255,255,0.92)',
  '--sidebar-accent': 'rgba(255,255,255,0.08)',
  '--sidebar-accent-foreground': 'white',
  '--sidebar-border': 'rgba(255,255,255,0.08)',
  '--sidebar-primary': 'white',
  '--sidebar-primary-foreground': '#065f46',
  '--sidebar-ring': 'rgba(52,211,153,0.5)',
} as React.CSSProperties

function getNavItems(role?: string): NavItem[] {
  const allItems: (NavItem & { roles: string[] })[] = [
    { page: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'live-display', label: 'Live Display', icon: Radio, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'virtual-background', label: 'Virtual BG', icon: Camera, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'organizations', label: 'Organizations', icon: Building2, roles: ['SUPER_ADMIN', 'ORG_ADMIN'] },
    { page: 'events', label: 'Events', icon: Calendar, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'sessions', label: 'Sessions', icon: Users, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'queue', label: 'Queue', icon: ListOrdered, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'gallery', label: 'Gallery', icon: ImageIcon, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'templates', label: 'Templates', icon: Palette, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'print-jobs', label: 'Print Jobs', icon: Printer, roles: ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR'] },
    { page: 'devices', label: 'Devices', icon: Monitor, roles: ['SUPER_ADMIN', 'ORG_ADMIN'] },
    { page: 'audit', label: 'Audit Log', icon: ScrollText, roles: ['SUPER_ADMIN'] },
    { page: 'users', label: 'Users', icon: UserCog, roles: ['SUPER_ADMIN', 'ORG_ADMIN'] },
    { page: 'settings', label: 'Settings', icon: Settings, roles: ['SUPER_ADMIN'] },
  ]

  if (!role) return allItems.filter((item) => item.roles.includes('FACILITATOR')).map(({ roles, ...rest }) => rest)
  return allItems.filter((item) => item.roles.includes(role)).map(({ roles, ...rest }) => rest)
}

function getRoleBadgeColor(role: string) {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800'
    case 'ORG_ADMIN':
      return 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800'
    case 'FACILITATOR':
      return 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800'
    default:
      return 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700'
  }
}

function getRoleLabel(role: string) {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'Super Admin'
    case 'ORG_ADMIN':
      return 'Org Admin'
    case 'FACILITATOR':
      return 'Facilitator'
    default:
      return role
  }
}

function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme()

  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      aria-label="Toggle theme"
    >
      <Sun className="size-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute size-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
    </Button>
  )
}

function SidebarThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme()

  return (
    <SidebarMenuButton
      tooltip="Toggle Theme"
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      className="text-white/60 hover:bg-white/10 hover:text-white data-[active=true]:bg-white/10 data-[active=true]:text-white [&>svg]:text-emerald-300/70"
    >
      <Sun className="size-4 rotate-0 scale-100 transition-transform dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute size-4 rotate-90 scale-0 transition-transform dark:rotate-0 dark:scale-100" />
      <span>Toggle Theme</span>
    </SidebarMenuButton>
  )
}

function UserMenu() {
  const { data: session } = useSession()
  const role = (session?.user as any)?.role as string | undefined
  const name = session?.user?.name || 'User'
  const email = session?.user?.email || ''
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="flex items-center gap-2 px-2 h-9">
          <Avatar className="size-7 ring-2 ring-emerald-500/30">
            <AvatarFallback className="text-xs bg-gradient-to-br from-emerald-500 to-emerald-700 text-white font-semibold">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="hidden sm:flex flex-col items-start text-left">
            <span className="text-xs font-medium leading-none">{name}</span>
            {role && (
              <Badge variant="outline" className={`mt-0.5 text-[10px] px-1 py-0 h-4 ${getRoleBadgeColor(role)}`}>
                {getRoleLabel(role)}
              </Badge>
            )}
          </div>
          <ChevronDown className="size-3 text-muted-foreground hidden sm:block" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium">{name}</p>
            <p className="text-xs text-muted-foreground">{email}</p>
            {role && (
              <Badge variant="outline" className={`w-fit text-[10px] mt-1 ${getRoleBadgeColor(role)}`}>
                {getRoleLabel(role)}
              </Badge>
            )}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => signOut({ callbackUrl: '/' })} className="text-red-600 dark:text-red-400 cursor-pointer">
          <LogOut className="size-4 mr-2" />
          Sign Out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AppSidebar() {
  return (
    <Sidebar
      collapsible="icon"
      className="bg-gradient-to-b from-emerald-700 via-emerald-800 to-emerald-950 dark:from-emerald-900 dark:via-emerald-950 dark:to-black border-r-0"
      style={sidebarStyleVars}
    >
      {/* Shared nav markup — also reused inside the mobile drawer (see MobileSidebarDrawer) */}
      <SidebarInner />
      <SidebarRail />
    </Sidebar>
  )
}

/**
 * Shared sidebar contents (brand header + nav items + theme toggle footer).
 * Rendered by the desktop <Sidebar> and by the mobile overlay drawer so the
 * nav definitions are never duplicated.
 */
function SidebarInner({ onNavigate }: { onNavigate?: () => void }) {
  const { data: session } = useSession()
  const role = (session?.user as any)?.role as string | undefined
  const { currentPage, setCurrentPage } = useAppStore()
  const navItems = getNavItems(role)

  return (
    <>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" tooltip="UMak CSOA" className="hover:bg-white/10">
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg overflow-hidden bg-white ring-2 ring-emerald-400/50 shadow-md shadow-emerald-900/30">
                <Image
                  src="/umak-csoa-logo.png"
                  alt="UMak CSOA"
                  width={32}
                  height={32}
                  className="object-contain"
                />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-bold text-white">UMak CSOA</span>
                <span className="truncate text-xs text-emerald-200/70">Photobooth Manager</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel className="text-emerald-300/50 uppercase tracking-wider text-[10px] font-semibold">
            Navigation
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => {
                const isActive = currentPage === item.page
                return (
                  <SidebarMenuItem key={item.page}>
                    <SidebarMenuButton
                      isActive={isActive}
                      onClick={() => {
                        setCurrentPage(item.page)
                        onNavigate?.()
                      }}
                      tooltip={item.label}
                      className={
                        isActive
                          ? 'data-[active=true]:bg-emerald-400/20 data-[active=true]:text-white data-[active=true]:font-semibold [&>svg]:text-emerald-300 hover:bg-emerald-400/25 hover:text-white'
                          : 'text-white/65 hover:bg-white/10 hover:text-white [&>svg]:text-white/45 hover:[&>svg]:text-white/80'
                      }
                    >
                      <item.icon className="size-4" />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-white/5">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarThemeToggle />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </>
  )
}

/**
 * Mobile-only navigation drawer (below md).
 * Overlay Sheet on the left with the same gradient + nav markup as the desktop
 * sidebar. Closes on navigation, on backdrop tap and via the header hamburger.
 * Above md the desktop collapsible sidebar behaves exactly as before.
 */
function MobileSidebarDrawer() {
  const [open, setOpen] = useState(false)
  const { currentPage } = useAppStore()

  // Close the drawer whenever the active page changes (i.e. on navigation).
  // Navigation also closes it directly via onNavigate — this covers programmatic
  // navigations (e.g. "Go Live" jumps) that bypass the nav buttons.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(false)
  }, [currentPage])

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="-ml-1 size-9 md:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="size-5" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="w-[17rem] sm:max-w-[17rem] p-0 gap-0 border-r-0 bg-gradient-to-b from-emerald-700 via-emerald-800 to-emerald-950 [&>button]:hidden"
        style={sidebarStyleVars}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Navigation</SheetTitle>
          <SheetDescription>Choose a page to open</SheetDescription>
        </SheetHeader>
        <div className="flex h-full w-full flex-col">
          <SidebarInner onNavigate={() => setOpen(false)} />
        </div>
      </SheetContent>
    </Sheet>
  )
}

function PageContent() {
  const { currentPage } = useAppStore()
  const { data: session } = useSession()
  const role = (session?.user as any)?.role as string | undefined
  const navItems = getNavItems(role)

  // Hidden self-test hook: opening /#__crash_test__ intentionally throws during
  // render so the AppErrorBoundary recovery screen can be verified end-to-end
  // in any environment. Never triggers without the explicit hash.
  if (typeof window !== 'undefined' && window.location.hash === '#__crash_test__') {
    throw new Error('Crash test: intentional client-side exception (#__crash_test__)')
  }

  const pages: Record<Page, React.ComponentType> = {
    dashboard: DashboardPage,
    'live-display': LiveDisplayPage,
    'virtual-background': VirtualBackgroundPage,
    organizations: OrganizationsPage,
    events: EventsPage,
    sessions: SessionsPage,
    queue: QueuePage,
    gallery: GalleryPage,
    templates: TemplatesPage,
    'print-jobs': PrintJobsPage,
    devices: DevicesPage,
    audit: AuditLogPage,
    users: UsersPage,
    settings: SettingsPage,
  }

  const CurrentPageComponent = pages[currentPage] ?? DashboardPage

  return (
    <SidebarInset>
      {currentPage !== 'live-display' && (
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-emerald-100/50 bg-white/80 dark:border-emerald-900/30 dark:bg-gray-950/80 backdrop-blur-md px-4">
        <MobileSidebarDrawer />
        <SidebarTrigger className="hidden md:inline-flex -ml-1" />
        <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
        <div className="flex-1">
          <h2 className="text-sm font-semibold text-foreground/80">
            {navItems.find((item) => item.page === currentPage)?.label ?? currentPage}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>
      )}
      <div className="flex flex-1 flex-col min-h-0">
        <div className={`flex-1 min-h-0 ${currentPage === 'live-display' ? 'relative p-0' : 'p-4 md:p-6'}`}>
          <CurrentPageComponent />
        </div>
        {currentPage !== 'live-display' && (
        <footer className="border-t border-emerald-100/30 dark:border-emerald-900/20 py-4 px-4 md:px-6">
          <p className="text-xs text-muted-foreground text-center">
            <span className="text-emerald-600 dark:text-emerald-400">&copy;</span>{' '}
            {new Date().getFullYear()} UMak CSOA &mdash; Center for Student Organization and Activities. University of Makati.
          </p>
        </footer>
        )}
      </div>
    </SidebarInset>
  )
}

export default function Home() {
  const { data: session, status } = useSession()

  // ── Public QR scan gate: /?scan=<token> renders the guest digital-copy view ──
  // (Checked before auth — guests scanning a printed QR code are not logged in.)
  // Reading window.location on mount is a one-time external-system read that
  // cannot happen during SSR render, hence the suppression below.
  const [scanToken, setScanToken] = useState<string | null>(null)
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('scan')
    if (raw && /^[a-z0-9]{4,32}$/i.test(raw)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setScanToken(raw)
    }
  }, [])

  if (scanToken) {
    return <PhotoShareView token={scanToken} />
  }

  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-emerald-900 via-emerald-800 to-emerald-950 relative overflow-hidden">
        {/* Decorative background elements */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-1/4 -left-1/4 w-1/2 h-1/2 rounded-full bg-emerald-600/10 blur-3xl" />
          <div className="absolute -bottom-1/4 -right-1/4 w-1/2 h-1/2 rounded-full bg-teal-600/10 blur-3xl" />
        </div>

        <div className="flex flex-col items-center gap-6 relative z-10">
          {/* Logo with animated ring */}
          <div className="relative">
            <div className="absolute -inset-2 rounded-2xl bg-emerald-400/20 animate-pulse" />
            <div className="absolute -inset-1 rounded-xl bg-emerald-400/10 animate-ping" style={{ animationDuration: '2s' }} />
            <div className="relative w-20 h-20 rounded-xl overflow-hidden bg-white shadow-xl shadow-emerald-950/50 p-2 ring-2 ring-emerald-400/40">
              <Image
                src="/umak-csoa-logo.png"
                alt="UMak CSOA"
                fill
                sizes="80px"
                loading="eager"
                className="object-contain p-1"
              />
            </div>
          </div>

          {/* App name */}
          <div className="text-center space-y-1">
            <h1 className="text-xl font-bold text-white tracking-tight">
              UMak CSOA
            </h1>
            <p className="text-sm text-emerald-300/70 font-medium">
              Photobooth Manager
            </p>
          </div>

          {/* Animated loading dots */}
          <div className="flex items-center gap-2">
            <div
              className="size-2 rounded-full bg-emerald-400 animate-bounce"
              style={{ animationDelay: '0ms', animationDuration: '800ms' }}
            />
            <div
              className="size-2 rounded-full bg-emerald-400/80 animate-bounce"
              style={{ animationDelay: '150ms', animationDuration: '800ms' }}
            />
            <div
              className="size-2 rounded-full bg-emerald-400/60 animate-bounce"
              style={{ animationDelay: '300ms', animationDuration: '800ms' }}
            />
          </div>

          <span className="text-sm text-white/40 tracking-wide">Loading...</span>
        </div>
      </div>
    )
  }

  if (!session) {
    return <LoginPage />
  }

  return (
    <SidebarProvider style={sidebarStyleVars}>
      <AppSidebar />
      <PageContent />
    </SidebarProvider>
  )
}
