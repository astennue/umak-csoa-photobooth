'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { toast } from 'sonner'
import { Plus, MoreHorizontal, Pencil, Trash2, Users, Search, Eye, EyeOff, KeyRound, Info } from 'lucide-react'
import { useState } from 'react'

// ─── Types ───────────────────────────────────────────────────────────────────

interface OrgOption {
  id: string
  name: string
}

interface UserRecord {
  id: string
  email: string
  name: string
  role: string
  organizationId: string | null
  active: boolean
  createdAt: string
  updatedAt: string
  organization: OrgOption | null
  visiblePassword: string | null
}

interface UsersResponse {
  success: boolean
  data: UserRecord[]
  total: number
}

interface OrgsResponse {
  success: boolean
  data: OrgOption[]
}

// ─── Role Badge Helper ─────────────────────────────────────────────────────

function getRoleBadge(role: string) {
  const config: Record<string, { label: string; className: string }> = {
    SUPER_ADMIN: {
      label: 'Super Admin',
      className: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800',
    },
    ORG_ADMIN: {
      label: 'Org Admin',
      className: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800',
    },
    FACILITATOR: {
      label: 'Facilitator',
      className: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800',
    },
  }
  const c = config[role] ?? {
    label: role,
    className: 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700',
  }
  return (
    <Badge variant="outline" className={c.className}>
      {c.label}
    </Badge>
  )
}

// ─── Per-row actions (shared by the desktop table and mobile card list) ──────

function UserRowActions({
  user,
  currentRole,
  currentOrgId,
  onEdit,
  onDelete,
}: {
  user: UserRecord
  currentRole: string | undefined
  currentOrgId: string | undefined
  onEdit: (user: UserRecord) => void
  onDelete: (user: UserRecord) => void
}) {
  if (!(currentRole === 'SUPER_ADMIN' || (currentRole === 'ORG_ADMIN' && user.role === 'FACILITATOR' && user.organizationId === currentOrgId))) {
    return null
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8">
          <MoreHorizontal className="size-4" />
          <span className="sr-only">User actions</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onEdit(user)}>
          <Pencil className="size-4 mr-2" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onDelete(user)} className="text-red-600 dark:text-red-400">
          <Trash2 className="size-4 mr-2" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ─── Password Cell ────────────────────────────────────────────────────────────

function PasswordCell({ password }: { password: string | null }) {
  const [visible, setVisible] = useState(false)

  if (password === null) {
    return <span className="text-muted-foreground">—</span>
  }

  return (
    <div className="flex items-center gap-1.5">
      <span className="font-mono text-xs tracking-wider">
        {visible ? password : '••••••••'}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
        onClick={() => setVisible(!visible)}
        tabIndex={-1}
      >
        {visible ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
      </Button>
    </div>
  )
}

// ─── Skeleton Loader ──────────────────────────────────────────────────────

function TableSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
      ))}
    </div>
  )
}

// ─── Main Users Page ─────────────────────────────────────────────────────

export default function UsersPage() {
  const { data: session } = useSession()
  const queryClient = useQueryClient()
  const currentRole = (session?.user as any)?.role as string | undefined
  const currentOrgId = (session?.user as any)?.organizationId as string | undefined

  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [selectedUser, setSelectedUser] = useState<UserRecord | null>(null)

  // Form state
  const [formName, setFormName] = useState('')
  const [formEmail, setFormEmail] = useState('')
  const [formPassword, setFormPassword] = useState('')
  const [formRole, setFormRole] = useState('FACILITATOR')
  const [formOrgId, setFormOrgId] = useState('')
  const [showFormPassword, setShowFormPassword] = useState(false)
  const [showEditPassword, setShowEditPassword] = useState(false)

  // Fetch users - scoped to org
  const { data: usersData, isLoading, isError, refetch: refetchUsers } = useQuery<UsersResponse>({
    queryKey: ['users', currentRole, currentOrgId],
    queryFn: () => {
      const params = new URLSearchParams()
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      return fetch(`/api/users?${params.toString()}`).then((r) => r.json())
    },
    retry: 2,
  })

  // Fetch organizations for dropdown - scoped to org
  const { data: orgsData } = useQuery<OrgsResponse>({
    queryKey: ['org-options', currentRole, currentOrgId],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '100' })
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      return fetch(`/api/organizations?${params.toString()}`).then((r) => r.json())
    },
    retry: 2,
  })

  const orgs = orgsData?.data ?? []
  const users = usersData?.data ?? []

  // Filter users by search
  const filteredUsers = users.filter(
    (u) =>
      u.name.toLowerCase().includes(search.toLowerCase()) ||
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      u.role.toLowerCase().includes(search.toLowerCase())
  )

  // Create user mutation
  const createMutation = useMutation({
    mutationFn: async (data: { email: string; password: string; name: string; role: string; organizationId: string }) => {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, userRole: currentRole, userOrgId: currentOrgId }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to create user')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      toast.success('User created successfully')
      closeCreateDialog()
    },
    onError: (err: Error) => {
      toast.error(err.message)
    },
  })

  // Update user mutation
  const updateMutation = useMutation({
    mutationFn: async (data: { id: string; name: string; email: string; role: string; organizationId: string; active: boolean; password?: string }) => {
      const res = await fetch(`/api/users/${data.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, userRole: currentRole, userOrgId: currentOrgId }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to update user')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      toast.success('User updated successfully')
      closeEditDialog()
    },
    onError: (err: Error) => {
      toast.error(err.message)
    },
  })

  // Delete user mutation
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const params = new URLSearchParams()
      if (currentRole) params.set('userRole', currentRole)
      if (currentOrgId) params.set('userOrgId', currentOrgId)
      const res = await fetch(`/api/users/${id}?${params.toString()}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to delete user')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      toast.success('User deleted successfully')
      setDeleteOpen(false)
      setSelectedUser(null)
    },
    onError: (err: Error) => {
      toast.error(err.message)
    },
  })

  function closeCreateDialog() {
    setCreateOpen(false)
    setFormName('')
    setFormEmail('')
    setFormPassword('')
    setFormRole(currentRole === 'ORG_ADMIN' ? 'FACILITATOR' : 'FACILITATOR')
    setFormOrgId(currentRole === 'ORG_ADMIN' ? (currentOrgId || '') : '')
  }

  function openEditDialog(user: UserRecord) {
    setSelectedUser(user)
    setFormName(user.name)
    setFormEmail(user.email)
    setFormPassword('')
    setFormRole(user.role)
    setFormOrgId(user.organizationId || '')
    setEditOpen(true)
  }

  function closeEditDialog() {
    setEditOpen(false)
    setSelectedUser(null)
    setFormName('')
    setFormEmail('')
    setFormPassword('')
    setFormRole('FACILITATOR')
    setFormOrgId('')
  }

  function openCreateDialog() {
    setFormRole(currentRole === 'ORG_ADMIN' ? 'FACILITATOR' : 'FACILITATOR')
    setFormOrgId(currentRole === 'ORG_ADMIN' ? (currentOrgId || '') : '')
    setCreateOpen(true)
  }

  function handleCreate() {
    if (!formName || !formEmail || !formPassword) {
      toast.error('Please fill in all required fields')
      return
    }
    if (currentRole === 'SUPER_ADMIN' && (formRole === 'ORG_ADMIN' || formRole === 'FACILITATOR') && !formOrgId) {
      toast.error('Organization is required for this role')
      return
    }
    createMutation.mutate({
      email: formEmail,
      password: formPassword,
      name: formName,
      role: formRole,
      organizationId: formOrgId,
    })
  }

  function handleUpdate() {
    if (!selectedUser || !formName || !formEmail) {
      toast.error('Please fill in all required fields')
      return
    }
    if (currentRole === 'SUPER_ADMIN' && (formRole === 'ORG_ADMIN' || formRole === 'FACILITATOR') && !formOrgId) {
      toast.error('Organization is required for this role')
      return
    }
    updateMutation.mutate({
      id: selectedUser.id,
      name: formName,
      email: formEmail,
      role: formRole,
      organizationId: formOrgId,
      active: selectedUser.active,
      ...(formPassword ? { password: formPassword } : {}),
    })
  }

  // Available roles based on current user's role
  // SUPER_ADMIN can create any role, ORG_ADMIN can only create FACILITATOR
  const availableRoles = currentRole === 'SUPER_ADMIN'
    ? ['SUPER_ADMIN', 'ORG_ADMIN', 'FACILITATOR']
    : currentRole === 'ORG_ADMIN'
    ? ['FACILITATOR']
    : [] // FACILITATOR shouldn't reach this page (guarded above)

  // Available orgs based on current user's role
  const availableOrgs = currentRole === 'SUPER_ADMIN'
    ? orgs
    : currentRole === 'ORG_ADMIN'
    ? orgs.filter((o) => o.id === currentOrgId)
    : []

  // FACILITATOR should not access this page
  if (currentRole === 'FACILITATOR') {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4">
        <div className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 p-4">
          <Users className="size-8 text-emerald-600 dark:text-emerald-400" />
        </div>
        <h2 className="text-xl font-semibold">Access Restricted</h2>
        <p className="text-muted-foreground text-center max-w-sm">
          Facilitators do not have access to user management. Contact your organization admin for assistance.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">User Management</h1>
          <p className="text-muted-foreground">
            Manage system users and their roles.
          </p>
        </div>
        {(currentRole === 'SUPER_ADMIN' || currentRole === 'ORG_ADMIN') && (
          <Button onClick={openCreateDialog} className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white">
            <Plus className="size-4 mr-2" />
            Add User
          </Button>
        )}
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          placeholder="Search users..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9 focus-visible:ring-emerald-500"
        />
      </div>

      {/* Users Table */}
      <Card className="border-l-4 border-l-emerald-500">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="size-5" />
            Users
          </CardTitle>
          <CardDescription>
            {filteredUsers.length} user{filteredUsers.length !== 1 ? 's' : ''} found
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <TableSkeleton />
          ) : isError ? (
            <div className="flex flex-col items-center justify-center py-8 gap-3">
              <p className="text-sm text-destructive">Failed to load users.</p>
              <Button variant="outline" size="sm" onClick={() => refetchUsers()}>
                Retry
              </Button>
            </div>
          ) : (
            <>
              {/* Table view (md and up) */}
              <div className="hidden md:block overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead className="hidden md:table-cell">Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden md:table-cell">Password</TableHead>
                    <TableHead className="hidden lg:table-cell">Organization</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-12"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center">
                        <div className="flex flex-col items-center gap-2">
                          <Users className="size-8 text-emerald-400/60" />
                          <span className="text-muted-foreground">No users found.</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredUsers.map((user) => (
                      <TableRow key={user.id} className="hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20">
                        <TableCell className="font-medium">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-sm font-medium">{user.name}</span>
                            <span className="md:hidden text-xs text-muted-foreground">{user.email}</span>
                          </div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-sm text-muted-foreground">{user.email}</TableCell>
                        <TableCell>{getRoleBadge(user.role)}</TableCell>
                        <TableCell className="hidden md:table-cell">
                          <PasswordCell password={user.visiblePassword} />
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-sm">
                          {user.organization?.name || '—'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={
                              user.active
                                ? 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800'
                                : 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:border-gray-700'
                            }
                          >
                            {user.active ? 'Active' : 'Inactive'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <UserRowActions user={user} currentRole={currentRole} currentOrgId={currentOrgId} onEdit={openEditDialog} onDelete={(u) => { setSelectedUser(u); setDeleteOpen(true) }} />
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
              </div>

              {/* Mobile card list (below md) — mirrors the table above */}
              <div className="md:hidden divide-y">
                {filteredUsers.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-8">
                    <Users className="size-8 text-emerald-400/60" />
                    <span className="text-muted-foreground">No users found.</span>
                  </div>
                ) : (
                  filteredUsers.map((user) => (
                    <div key={user.id} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{user.name}</p>
                          <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                        </div>
                        <Badge
                          variant="outline"
                          className={
                            user.active
                              ? 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800'
                              : 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:border-gray-700'
                          }
                        >
                          {user.active ? 'Active' : 'Inactive'}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        {getRoleBadge(user.role)}
                        {user.organization && (
                          <span className="text-xs text-muted-foreground truncate">{user.organization.name}</span>
                        )}
                      </div>
                      <div className="flex justify-end">
                        <UserRowActions user={user} currentRole={currentRole} currentOrgId={currentOrgId} onEdit={openEditDialog} onDelete={(u) => { setSelectedUser(u); setDeleteOpen(true) }} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Create User Dialog */}
      <Dialog open={createOpen} onOpenChange={(open) => { if (!open) closeCreateDialog() }}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New User</DialogTitle>
            <DialogDescription>
              Add a new user to the system.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-muted/50 p-3 flex items-start gap-2.5">
            <KeyRound className="size-4 text-muted-foreground mt-0.5 shrink-0" />
            <p className="text-xs text-muted-foreground">
              Passwords are visible to authorized administrators (Super Admin and Org Admin) for account management purposes.
            </p>
          </div>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="create-name">Name *</Label>
              <Input
                id="create-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="Full name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-email">Email *</Label>
              <Input
                id="create-email"
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="email@umak.edu.ph"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-password">Password *</Label>
              <div className="relative">
                <Input
                  id="create-password"
                  type={showFormPassword ? 'text' : 'password'}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  className="pr-10"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 -translate-y-1/2 size-7 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowFormPassword(!showFormPassword)}
                  tabIndex={-1}
                >
                  {showFormPassword ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-role">Role *</Label>
              <Select value={formRole} onValueChange={(val) => { setFormRole(val); if (val !== 'ORG_ADMIN' && val !== 'FACILITATOR') setFormOrgId('') }}>
                <SelectTrigger id="create-role">
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  {availableRoles.map((role) => (
                    <SelectItem key={role} value={role}>
                      {getRoleLabel(role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {currentRole === 'SUPER_ADMIN' && formRole === 'ORG_ADMIN' && (
              <div className="space-y-2">
                <Label htmlFor="create-org">Organization *</Label>
                <Select value={formOrgId} onValueChange={setFormOrgId}>
                  <SelectTrigger id="create-org">
                    <SelectValue placeholder="Select organization (required)" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableOrgs.map((org) => (
                      <SelectItem key={org.id} value={org.id}>
                        {org.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {currentRole === 'SUPER_ADMIN' && formRole === 'FACILITATOR' && (
              <div className="space-y-2">
                <Label htmlFor="create-org">Organization *</Label>
                <Select value={formOrgId} onValueChange={setFormOrgId}>
                  <SelectTrigger id="create-org">
                    <SelectValue placeholder="Select organization (required)" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableOrgs.map((org) => (
                      <SelectItem key={org.id} value={org.id}>
                        {org.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {currentRole === 'ORG_ADMIN' && currentOrgId && (
              <div className="space-y-2">
                <Label>Organization</Label>
                <Input
                  value={orgs.find((o) => o.id === currentOrgId)?.name || 'Your Organization'}
                  disabled
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeCreateDialog}>
              Cancel
            </Button>
            <Button
              onClick={handleCreate}
              disabled={createMutation.isPending}
              className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white"
            >
              {createMutation.isPending ? 'Creating...' : 'Create User'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog open={editOpen} onOpenChange={(open) => { if (!open) closeEditDialog() }}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit User</DialogTitle>
            <DialogDescription>
              Update user information. Leave password blank to keep it unchanged.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-name">Name *</Label>
              <Input
                id="edit-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="Full name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-email">Email *</Label>
              <Input
                id="edit-email"
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="email@umak.edu.ph"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-password">New Password</Label>
              <div className="relative">
                <Input
                  id="edit-password"
                  type={showEditPassword ? 'text' : 'password'}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder="Leave blank to keep current"
                  className="pr-10"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 -translate-y-1/2 size-7 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowEditPassword(!showEditPassword)}
                  tabIndex={-1}
                >
                  {showEditPassword ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-role">Role *</Label>
              {currentRole === 'ORG_ADMIN' ? (
                <Input value={getRoleLabel(formRole)} disabled />
              ) : (
                <Select value={formRole} onValueChange={(val) => { setFormRole(val); if (val !== 'ORG_ADMIN' && val !== 'FACILITATOR') setFormOrgId('') }}>
                  <SelectTrigger id="edit-role">
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableRoles.map((role) => (
                      <SelectItem key={role} value={role}>
                        {getRoleLabel(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            {currentRole === 'SUPER_ADMIN' && formRole === 'ORG_ADMIN' && (
              <div className="space-y-2">
                <Label htmlFor="edit-org">Organization *</Label>
                <Select value={formOrgId} onValueChange={setFormOrgId}>
                  <SelectTrigger id="edit-org">
                    <SelectValue placeholder="Select organization (required)" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableOrgs.map((org) => (
                      <SelectItem key={org.id} value={org.id}>
                        {org.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {currentRole === 'SUPER_ADMIN' && formRole === 'FACILITATOR' && (
              <div className="space-y-2">
                <Label htmlFor="edit-org">Organization *</Label>
                <Select value={formOrgId} onValueChange={setFormOrgId}>
                  <SelectTrigger id="edit-org">
                    <SelectValue placeholder="Select organization (required)" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableOrgs.map((org) => (
                      <SelectItem key={org.id} value={org.id}>
                        {org.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {currentRole === 'ORG_ADMIN' && currentOrgId && (
              <div className="space-y-2">
                <Label>Organization</Label>
                <Input
                  value={orgs.find((o) => o.id === currentOrgId)?.name || 'Your Organization'}
                  disabled
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeEditDialog}>
              Cancel
            </Button>
            <Button
              onClick={handleUpdate}
              disabled={updateMutation.isPending}
              className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white"
            >
              {updateMutation.isPending ? 'Updating...' : 'Update User'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete User Confirmation */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete User</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete {selectedUser?.name}? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setSelectedUser(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => selectedUser && deleteMutation.mutate(selectedUser.id)}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function getRoleLabel(role: string) {
  switch (role) {
    case 'SUPER_ADMIN': return 'Super Admin'
    case 'ORG_ADMIN': return 'Org Admin'
    case 'FACILITATOR': return 'Facilitator'
    default: return role
  }
}
