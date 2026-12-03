import { useRef } from 'react'

const WIDTH = 600
const HEIGHT = 180

// A box to sign in with a finger, mouse or stylus. Calls onChange with the
// drawing as a PNG ('data:image/png;base64,...') after each stroke, or null
// when it's cleared.
//
// Pointer events cover mouse, touch and pen in one API. `touch-action: none`
// (in the CSS) stops the page scrolling while someone signs on a phone.
function SignaturePad({ onChange }) {
  const canvasRef = useRef(null)
  const drawing = useRef(false)

  function context() {
    return canvasRef.current?.getContext('2d') ?? null
  }

  // Where the pointer is, in canvas pixels (the canvas may be shown smaller).
  function point(event) {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    }
  }

  function start(event) {
    const ctx = context()
    if (!ctx) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drawing.current = true
    const { x, y } = point(event)
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#0f172a'
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  function move(event) {
    if (!drawing.current) return
    const ctx = context()
    const { x, y } = point(event)
    ctx.lineTo(x, y)
    ctx.stroke()
  }

  function end() {
    if (!drawing.current) return
    drawing.current = false
    onChange(canvasRef.current.toDataURL('image/png'))
  }

  function clear() {
    context()?.clearRect(0, 0, WIDTH, HEIGHT)
    onChange(null)
  }

  return (
    <div className="signature-pad">
      <canvas
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        aria-label="Signature box: draw your signature here"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onPointerLeave={end}
      />
      <button type="button" className="button button-secondary button-small" onClick={clear}>
        Clear
      </button>
    </div>
  )
}

export default SignaturePad
