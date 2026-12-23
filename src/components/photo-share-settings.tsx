'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { QrCode, Save } from 'lucide-react'
import { toast } from 'sonner'

const EXPIRATION_OPTIONS: { value: string; label: string }[] = [
  { value: '1', label: '1 hour' },
  { value: '6', label: '6 hours' },
  { value: '12', label: '12 hours' },
  { value: '24', label: '1 day' },
  { value: '72', label: '3 days' },
  { value: '168', label: '7 days' },
  { value: '720', label: '30 days' },
  { value: '2160', label: '90 days' },
  { value: '8760', label: '1 year' },
  { value: '0', label: 'Never expires' },
]

/**
 * QR Photo Sharing settings — how long guest digital-copy links stay valid.
 */
export default function PhotoShareSettings() {
  const queryClient = useQueryClient()
  const [edited, setEdited] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['app-settings'],
    queryFn: async () => {
      const res = await fetch('/api/settings/app')
      if (!res.ok) throw new Error('Failed to load settings')
      const json = await res.json()
      return json.data ?? json
    },
  })

  // Derived: the saved value from the server, or the locally edited override
  const saved =
    data?.photoShareExpirationHours !== undefined
      ? String(data.photoShareExpirationHours)
      : '168'
  const selected = edited ?? saved

  const saveMutation = useMutation({
    mutationFn: async (hours: string) => {
      const res = await fetch('/api/settings/app', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoShareExpirationHours: parseInt(hours, 10) }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to save')
      return json
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['app-settings'] })
      setEdited(null)
      toast.success('QR sharing settings saved')
    },
    onError: (err: Error) => {
      toast.error('Error', { description: err.message })
    },
  })

  const dirty = edited !== null && edited !== saved

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <QrCode className="size-5 text-emerald-600 dark:text-emerald-400" />
          QR Photo Sharing
        </CardTitle>
        <CardDescription>
          Photo strips with QR enabled get a scannable code linking guests to a digital copy of
          their photo. Set how long those digital-copy links stay accessible.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-2 min-w-56">
            <Label htmlFor="qr-expiration">Digital copy link expires after</Label>
            <Select value={selected} onValueChange={setEdited} disabled={isLoading}>
              <SelectTrigger id="qr-expiration" className="w-full">
                <SelectValue placeholder="Select duration" />
              </SelectTrigger>
              <SelectContent>
                {EXPIRATION_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            onClick={() => saveMutation.mutate(selected)}
            disabled={isLoading || !dirty || saveMutation.isPending}
            className="gap-2"
          >
            <Save className="size-4" />
            {saveMutation.isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          QR can be turned on/off per template in the Templates editor (&quot;QR Code on
          Strip&quot;). Links created before a change keep their original expiry; only new strips
          use the updated duration.
        </p>
      </CardContent>
    </Card>
  )
}
