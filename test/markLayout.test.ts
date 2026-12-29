import { expect, it } from 'vitest'
import { placeMarkLabels } from '../src/markLayout'

it('keeps all eight touch targets distinct at tight course scales without moving the RC drag handle', () => {
  for (const width of [320, 390, 830]) {
    for (const spacing of [0, 1, 8, 22, 45, 72]) {
      const marks = Array.from({ length: 8 }, (_, i) => ({
        x: width / 2 + (i % 3 - 1) * spacing,
        y: 142 + (Math.floor(i / 3) - 1) * spacing,
        width: 44, height: 44, fixed: i === 1,
      }))
      const offsets = placeMarkLabels(marks, width, 284, [{ left: 0, top: 0, right: 180, bottom: 54 }])
      expect(offsets).toHaveLength(8)
      expect(offsets[1]).toEqual([0, 0])
      const boxes = offsets.map(([dx, dy], i) => ({ x: marks[i].x + dx, y: marks[i].y + dy }))
      boxes.forEach(({ x, y }, i) => {
        expect(x >= 22 && x <= width - 22 && y >= 22 && y <= 262).toBe(true)
        if (i !== 1) expect(x >= 202 || y >= 76).toBe(true)
        for (const other of boxes.slice(i + 1)) {
          expect(Math.abs(x - other.x) >= 44 || Math.abs(y - other.y) >= 44).toBe(true)
        }
      })
    }
  }
})
