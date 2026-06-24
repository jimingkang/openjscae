const { parseFemAnnotatedSource } = require('./femAnnotationParser')

const AXIS_NAMES = ['x', 'y', 'z']

const vectorSub = (a, b) => a.map((value, index) => value - b[index])
const vectorLength = (a) => Math.sqrt(a.reduce((sum, value) => sum + value * value, 0))
const dominantAxis = (vector) => vector.reduce((best, value, index) => Math.abs(value) > Math.abs(vector[best]) ? index : best, 0)

const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback

const firstBeam = (model) => model.geometry.find((item) => item.element && item.element.type === 'beam')

const selectFixedEnd = (beam, fixedSpecs, axisIndex) => {
  const axis = AXIS_NAMES[axisIndex]
  const startValue = beam.start[axisIndex]
  const endValue = beam.end[axisIndex]
  const spec = fixedSpecs.find((item) => item.selector && item.selector.axis === axis)
  if (!spec) return { fixed: beam.start, free: beam.end }
  const value = spec.selector.value
  if (Math.abs(value - endValue) < Math.abs(value - startValue)) return { fixed: beam.end, free: beam.start }
  return { fixed: beam.start, free: beam.end }
}

const selectLoad = (forces, beamAxisIndex) => {
  for (const force of forces) {
    const vector = force.vector || [0, 0, 0]
    for (let index = 0; index < 3; index++) {
      if (Math.abs(number(vector[index], 0)) > 0) return { direction: index, value: number(vector[index], 0) }
    }
  }
  const direction = beamAxisIndex === 2 ? 1 : 2
  return { direction, value: 0 }
}

const inertiaForDirection = (section, direction, beamAxisIndex) => {
  const width = number(section.width, 1)
  const height = number(section.height, 1)
  const area = width * height
  if (direction === beamAxisIndex) return { area, inertia: 0 }

  // Convention: section width is local y, height is local z for x-axis beams.
  if (direction === 2) return { area, inertia: width * Math.pow(height, 3) / 12 }
  if (direction === 1) return { area, inertia: height * Math.pow(width, 3) / 12 }
  return { area, inertia: Math.min(width * Math.pow(height, 3), height * Math.pow(width, 3)) / 12 }
}

const beamDisplacementAt = (s, length, load, youngsModulus, area, inertia, isAxial) => {
  if (Math.abs(load) <= 0) return 0
  if (isAxial) return load * s / (youngsModulus * area)
  return load * s * s * (3 * length - s) / (6 * youngsModulus * inertia)
}

const makeSegmentSource = (segments) => `// Generated beam FEM result view.
const { cuboid } = require('@jscad/modeling').primitives
const { translate } = require('@jscad/modeling').transforms
const { colorize } = require('@jscad/modeling').colors

const segments = ${JSON.stringify(segments)}

const main = () => segments.map((segment) => (
  colorize(segment.color, translate(segment.center, cuboid({ size: segment.size })))
))

module.exports = { main }
`

const solveBeamModel = (model) => {
  const beam = firstBeam(model)
  if (!beam) return undefined

  const delta = vectorSub(beam.end, beam.start)
  const length = vectorLength(delta)
  if (length <= 0) throw new Error('Beam length must be greater than zero')

  const axisIndex = dominantAxis(delta)
  const offAxis = delta.some((value, index) => index !== axisIndex && Math.abs(value) > 1.0e-9)
  if (offAxis) throw new Error('Beam solver currently supports axis-aligned beams only')

  const fixedEnd = selectFixedEnd(beam, (model.fem && model.fem.fixed) || [], axisIndex)
  const load = selectLoad((model.fem && model.fem.forces) || [], axisIndex)
  const section = beam.section || { width: 1, height: 1 }
  const material = model.material || {}
  const youngsModulus = number(material.E || material.youngsModulus, 210e9)
  const { area, inertia } = inertiaForDirection(section, load.direction, axisIndex)
  const isAxial = load.direction === axisIndex
  if (!isAxial && inertia <= 0) throw new Error('Beam bending inertia must be greater than zero')

  const maxDisplacement = beamDisplacementAt(length, length, load.value, youngsModulus, area, inertia, isAxial)
  const targetScale = maxDisplacement === 0 ? 1 : length * 0.25 / Math.abs(maxDisplacement)
  const visualScale = Math.max(1, Math.min(targetScale, number(process.env.BEAM_VISUAL_SCALE_MAX, 250000)))
  const segmentCount = number(model.mesh && model.mesh.beamSegments, 24)
  const segments = []
  const axisDirection = fixedEnd.free[axisIndex] >= fixedEnd.fixed[axisIndex] ? 1 : -1
  const baseSize = [number(section.width, 1), number(section.width, 1), number(section.height, 1)]
  baseSize[axisIndex] = length / segmentCount

  for (let index = 0; index < segmentCount; index++) {
    const s0 = length * index / segmentCount
    const s1 = length * (index + 1) / segmentCount
    const sm = (s0 + s1) / 2
    const center = fixedEnd.fixed.slice()
    center[axisIndex] += axisDirection * sm
    center[load.direction] += beamDisplacementAt(sm, length, load.value, youngsModulus, area, inertia, isAxial) * visualScale
    const ratio = segmentCount <= 1 ? 1 : index / (segmentCount - 1)
    segments.push({
      center,
      size: baseSize,
      color: [0.1 + 0.8 * ratio, 0.35, 0.95 - 0.75 * ratio, 0.92]
    })
  }

  return {
    solved: true,
    elementType: 'beam',
    viewerSource: makeSegmentSource(segments),
    stats: {
      length,
      area,
      inertia,
      youngsModulus,
      load: load.value,
      loadDirection: AXIS_NAMES[load.direction],
      maxDisplacement,
      visualScale,
      segments: segmentCount
    },
    message: `Beam solved. Max displacement ${maxDisplacement.toExponential(6)} m. Display scale ${visualScale.toExponential(3)}x.`
  }
}

const solveBeamAnnotatedSource = (source, options) => solveBeamModel(parseFemAnnotatedSource(source, options))

module.exports = {
  solveBeamAnnotatedSource,
  solveBeamModel
}
