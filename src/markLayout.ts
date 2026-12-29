export interface LabelBox {
  left: number
  top: number
  right: number
  bottom: number
}

interface MarkAnchor {
  x: number
  y: number
  width: number
  height: number
  fixed: boolean
}

export function boxesOverlap(first: LabelBox, second: LabelBox): boolean {
  return first.left < second.right && first.right > second.left
    && first.top < second.bottom && first.bottom > second.top
}

export function labelBox({ x, y, width, height }: MarkAnchor, [dx, dy]: [number, number]): LabelBox {
  return {
    left: x + dx - width / 2 - 1, right: x + dx + width / 2 + 1,
    top: y + dy - height / 2 - 1, bottom: y + dy + height / 2 + 1,
  }
}

// Move only the label and its hit area. Leave a visible dot at each crowded
// coordinate, with enough space between the dot and its label for a leader.
export function placeMarkLabels(marks: MarkAnchor[], width: number, height: number, reserved: LabelBox[]) {
  const occupied = [...reserved]
  const offsets = marks.map((): [number, number] => [0, 0])
  const visible = marks.filter(({ x, y }) => x >= 0 && y >= 0 && x <= width && y <= height)
  for (const mark of visible) {
    if (mark.fixed) occupied.push(labelBox(mark, [0, 0]))
  }
  for (const mark of visible) {
    if (mark.fixed) continue
    const offset = offsets[marks.indexOf(mark)]
    const start = labelBox(mark, [0, 0])
    const free = (box: LabelBox) => box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height
      && !occupied.some(other => boxesOverlap(box, other))
    const coversPoint = (box: LabelBox) => visible.some(other => other !== mark
      && other.x >= box.left - 4 && other.x <= box.right + 4
      && other.y >= box.top - 4 && other.y <= box.bottom + 4)
    if (!free(start) || coversPoint(start)) {
      let best = Infinity
      // Fan out from nearby points rather than drawing leaders through
      // the opposite end of the starting line or the other gate label.
      const outward = visible.reduce((sum, other) => {
        const dx = mark.x - other.x
        const dy = mark.y - other.y
        const d = Math.hypot(dx, dy)
        if (d > 0 && d < 50) {
          sum.x += dx / (d * d)
          sum.y += dy / (d * d)
        }
        return sum
      }, { x: 0, y: 0 })
      const length = Math.hypot(outward.x, outward.y)
      // Prefer the nearest free space. In a dense group, keep individual
      // buttons reachable even if some of the position dots coincide.
      for (let radius = 32; radius <= 192 && radius < best; radius += 8) {
        for (let i = 0; i < 32; i++) {
          const angle = i * Math.PI / 16
          const dx = Math.round(radius * Math.cos(angle))
          const dy = Math.round(radius * Math.sin(angle))
          const box = labelBox(mark, [dx, dy])
          if (!free(box)) continue
          const alignment = length ? (Math.cos(angle) * outward.x + Math.sin(angle) * outward.y) / length : 1
          const crossesLabel = occupied.some(other => {
            for (let step = 12; step < radius; step += 12) {
              const x = mark.x + dx * step / radius
              const y = mark.y + dy * step / radius
              if (x > other.left && x < other.right && y > other.top && y < other.bottom) return true
            }
            return false
          })
          const score = radius + (1 - alignment) * 22 + (coversPoint(box) ? 120 : 0) + (crossesLabel ? 90 : 0)
          if (score < best) {
            best = score
            offset[0] = dx
            offset[1] = dy
          }
        }
      }
    }
    occupied.push(labelBox(mark, offset))
  }
  return offsets
}
