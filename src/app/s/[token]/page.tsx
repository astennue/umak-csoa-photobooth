import type { Metadata } from 'next'
import PhotoShareView from '@/components/photo-share-view'

export const metadata: Metadata = {
  title: 'UMak CSOA Photobooth — Digital Copy',
}

/**
 * Public share landing page for guests who scan the QR code printed on their
 * photo strip: /s/<token>. Renders the digital copy (photo strip or boomerang
 * video) with a download button — no login required.
 */
export default async function SharePage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  return <PhotoShareView token={token} />
}
