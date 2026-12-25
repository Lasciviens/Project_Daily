import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { Button, cx } from '../../../shared/ui'
import { haptic } from '../../../shared/utils/haptics'

// Camera barcode scanner. iOS Safari has NO native BarcodeDetector, so we try
// the native API first (Android/desktop Chrome) and fall back to @zxing/browser
// — dynamically imported so the ~200KB decoder is code-split out of the main
// bundle and only loads when the scanner is actually opened. A manual number
// entry is always available (some cameras/lighting just won't read a code).

/** The frame stays green for a moment. The code is looked up meanwhile, so nothing waits for it. */
const CAUGHT_MS = 450

interface Props {
  open:       boolean
  onClose:    () => void
  onDetected: (code: string) => void
}

// Minimal shape of the native BarcodeDetector (not in TS lib DOM yet).
interface NativeDetector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
type DetectorCtor = new (opts?: { formats?: string[] }) => NativeDetector

export function BarcodeScanner({ open, onClose, onDetected }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState<'idle' | 'starting' | 'scanning' | 'error'>('idle')
  const [manual, setManual] = useState('')
  const stopRef = useRef<() => void>(() => {})
  const stillRef = useRef<HTMLCanvasElement>(null)
  const [caught, setCaught] = useState(false)
  useEffect(() => {
    if (!caught) return
    const id = window.setTimeout(() => setCaught(false), CAUGHT_MS)
    return () => window.clearTimeout(id)
  }, [caught])

  useEffect(() => {
    if (!open) return
    let cancelled = false

    async function start() {
      setStatus('starting'); setManual('')
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        setStatus('scanning')

        const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
        if (Native) {
          const detector = new Native({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] })
          let raf = 0
          const tick = async () => {
            if (cancelled) return
            try {
              const found = await detector.detect(video)
              if (found[0]?.rawValue) { hit(found[0].rawValue); return }
            } catch { /* transient decode miss */ }
            raf = requestAnimationFrame(tick)
          }
          raf = requestAnimationFrame(tick)
          stopRef.current = () => { cancelAnimationFrame(raf); stream.getTracks().forEach(t => t.stop()) }
        } else {
          // iOS / no native support → ZXing from the live stream.
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          const reader = new BrowserMultiFormatReader()
          const controls = await reader.decodeFromVideoElement(video, (result) => {
            if (result) hit(result.getText())
          })
          stopRef.current = () => { controls.stop(); stream.getTracks().forEach(t => t.stop()) }
        }
      } catch {
        if (!cancelled) setStatus('error')
      }
    }

    function hit(code: string) {
      const clean = code.replace(/\D/g, '')
      if (clean.length < 6) return
      // The picture it was read from stays: a stopped camera is black on an iPhone.
      const video = videoRef.current, still = stillRef.current
      if (video && still) {
        still.width = video.videoWidth
        still.height = video.videoHeight
        still.getContext('2d')?.drawImage(video, 0, 0)
      }
      stopRef.current()
      if (cancelled) return
      haptic('success')
      setCaught(true)
      onDetected(clean)
    }

    start()
    return () => { cancelled = true; stopRef.current() }
  }, [open, onDetected])

  const submitManual = () => { if (manual.length >= 6) { stopRef.current(); onDetected(manual) } }

  return (
    <ModalShell
      open={open || caught}
      onClose={() => { setCaught(false); onClose() }}
      title="Scan barcode"
      size="sm"
      mobile="fullscreen"
      bodyClassName="p-0"
      footer={
        // Manual fallback — always available (some cameras/lighting just won't read a code).
        <div className="flex items-center gap-2">
          <input
            value={manual}
            onChange={e => setManual(e.target.value.replace(/\D/g, ''))}
            inputMode="numeric"
            aria-label="Barcode number"
            placeholder="Or type the barcode number"
            className="input flex-1 tabular-nums"
            onKeyDown={e => { if (e.key === 'Enter') submitManual() }}
          />
          <Button variant="primary" disabled={manual.length < 6} onClick={submitManual}>Look up</Button>
        </div>
      }
    >
      {/* Always-dark camera well: video reads best on black in both themes. */}
      <div className="relative flex aspect-[4/3] items-center justify-center bg-scrim">
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
        <canvas ref={stillRef} aria-hidden className={cx('absolute inset-0 h-full w-full object-cover', !caught && 'hidden')} />
        {(status === 'scanning' || caught) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className={cx('grid h-24 w-3/4 place-items-center rounded-lg shadow-[0_0_0_9999px_rgb(0_0_0/0.35)] transition-[border-color,transform] duration-150',
              caught ? 'scale-105 border-4 border-success' : 'border-2 border-accent-400/80')}>
              {caught && <span role="status" aria-label="Barcode read" className="motion-check-pop grid h-11 w-11 place-items-center rounded-full bg-success text-white"><Check aria-hidden className="h-6 w-6" strokeWidth={3} /></span>}
            </div>
          </div>
        )}
        {status === 'starting' && <p className="absolute text-body text-white">Starting camera…</p>}
        {status === 'error' && <p className="absolute px-6 text-center text-body text-white">Camera unavailable. Enter the barcode number below instead.</p>}
      </div>
    </ModalShell>
  )
}
