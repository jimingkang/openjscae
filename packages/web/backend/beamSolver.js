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

const sumLoads = (forces) => {
  const loadVector = [0, 0, 0]
  for (const force of forces) {
    const vector = force.vector || [0, 0, 0]
    for (let index = 0; index < 3; index++) {
      loadVector[index] += number(vector[index], 0)
    }
  }
  return loadVector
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
  const loadVector = sumLoads((model.fem && model.fem.forces) || [])
  const section = beam.section || { width: 1, height: 1 }
  const material = model.material || {}
  const youngsModulus = number(material.E || material.youngsModulus, 210e9)
  const loadCases = loadVector.map((value, direction) => {
    const { area, inertia } = inertiaForDirection(section, direction, axisIndex)
    const isAxial = direction === axisIndex
    if (Math.abs(value) > 0 && !isAxial && inertia <= 0) throw new Error('Beam bending inertia must be greater than zero')
    return { direction, value, area, inertia, isAxial }
  })
  const activeLoadCases = loadCases.filter((item) => Math.abs(item.value) > 0)
  const endDisplacement = loadCases.map((item) => beamDisplacementAt(length, length, item.value, youngsModulus, item.area, item.inertia, item.isAxial))
  const maxDisplacement = Math.sqrt(endDisplacement.reduce((sum, value) => sum + value * value, 0))
  const targetScale = maxDisplacement === 0 ? 1 : length * 0.25 / maxDisplacement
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
    loadCases.forEach((item) => {
      center[item.direction] += beamDisplacementAt(sm, length, item.value, youngsModulus, item.area, item.inertia, item.isAxial) * visualScale
    })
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
      youngsModulus,
      loadVector,
      loads: activeLoadCases.map((item) => ({
        direction: AXIS_NAMES[item.direction],
        value: item.value,
        area: item.area,
        inertia: item.inertia,
        axial: item.isAxial
      })),
      endDisplacement,
      maxDisplacement,
      visualScale,
      segments: segmentCount
    },
    message: `Beam solved with ${activeLoadCases.length} load(s). Max displacement ${maxDisplacement.toExponential(6)} m. Display scale ${visualScale.toExponential(3)}x.`
  }
}

const solveBeamAnnotatedSource = (source, options) => solveBeamModel(parseFemAnnotatedSource(source, options))

module.exports = {
  solveBeamAnnotatedSource,
  solveBeamModel
}
