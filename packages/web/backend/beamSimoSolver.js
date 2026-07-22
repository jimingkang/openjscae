const childProcess = require('child_process')
const fs = require('fs')
const path = require('path')
const { promisify } = require('util')

const { parseFemAnnotatedSource } = require('./femAnnotationParser')

const execFile = promisify(childProcess.execFile)
const AXIS_NAMES = ['x', 'y', 'z']
const simoSolverPath = path.join(__dirname, 'newqwen_simo.py')
const localFemPython = path.join(__dirname, '.venv', 'bin', 'python')

const vectorSub = (a, b) => a.map((value, index) => value - b[index])
const vectorLength = (a) => Math.sqrt(a.reduce((sum, value) => sum + value * value, 0))
const dominantAxis = (vector) => vector.reduce((best, value, index) => Math.abs(value) > Math.abs(vector[best]) ? index : best, 0)
const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback
const vectorScale = (a, scale) => a.map((value) => value * scale)

const firstSimoBeam = (model) => model.geometry.find((item) => item.element && item.element.type === 'beam-simo')

const resolvePythonCommand = (options) => {
  if (options && options.pythonCommand) return options.pythonCommand
  if (process.env.PYTHON_CMD) return process.env.PYTHON_CMD
  if (process.env.PYTHON) return process.env.PYTHON
  if (fs.existsSync(localFemPython)) return localFemPython
  return 'python3'
}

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
  if (direction === beamAxisIndex) return 0
  if (direction === 2) return width * Math.pow(height, 3) / 12
  if (direction === 1) return height * Math.pow(width, 3) / 12
  return Math.min(width * Math.pow(height, 3), height * Math.pow(width, 3)) / 12
}

const makeSegmentSource = (segments) => `// Generated Simo beam FEM result view.
const { cuboid } = require('@jscad/modeling').primitives
const { translate } = require('@jscad/modeling').transforms
const { colorize } = require('@jscad/modeling').colors

const segments = ${JSON.stringify(segments)}

const main = () => segments.map((segment) => (
  colorize(segment.color, translate(segment.center, cuboid({ size: segment.size })))
))

module.exports = { main }
`

const runSimoCase = async (command, payload, options) => {
  try {
    const result = await execFile(command, [simoSolverPath, JSON.stringify(payload)], {
      timeout: Number((options && options.timeoutMs) || process.env.SIMO_BEAM_TIMEOUT_MS || process.env.FEM_SOLVE_TIMEOUT_MS || 30000),
      maxBuffer: 10 * 1024 * 1024
    })
    return JSON.parse(result.stdout)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`Python command not found: ${command}. Set PYTHON_CMD=/path/to/python3.`)
    }
    const details = [error.message, error.stdout, error.stderr].filter(Boolean).join('\n')
    throw new Error(details)
  }
}

const toGlobalPoint = (s, displacement, fixed, axisIndex, axisDirection, visualScale) => {
  const mapped = fixed.slice()
  mapped[axisIndex] += axisDirection * s
  displacement.forEach((value, direction) => {
    mapped[direction] += value * visualScale
  })
  return mapped
}

const solveBeamSimoModel = async (model, options) => {
  const beam = firstSimoBeam(model)
  if (!beam) return undefined

  const delta = vectorSub(beam.end, beam.start)
  const length = vectorLength(delta)
  if (length <= 0) throw new Error('Simo beam length must be greater than zero')

  const axisIndex = dominantAxis(delta)
  const offAxis = delta.some((value, index) => index !== axisIndex && Math.abs(value) > 1.0e-9)
  if (offAxis) throw new Error('Simo beam solver currently supports axis-aligned beams only')

  const fixedEnd = selectFixedEnd(beam, (model.fem && model.fem.fixed) || [], axisIndex)
  const loadVector = sumLoads((model.fem && model.fem.forces) || [])
  if (Math.abs(loadVector[axisIndex]) > 0) throw new Error('Simo beam solver currently supports transverse loads only')

  const section = beam.section || { width: 1, height: 1 }
  const material = model.material || {}
  const youngsModulus = number(material.E || material.youngsModulus, 210e9)
  const nodeCount = number(model.mesh && (model.mesh.beamSegments || model.mesh.nodes), 40)
  const activeLoadCases = loadVector
    .map((value, direction) => ({
      direction,
      value,
      inertia: inertiaForDirection(section, direction, axisIndex),
      moment: value * length
    }))
    .filter((item) => item.direction !== axisIndex && Math.abs(item.value) > 0)

  activeLoadCases.forEach((item) => {
    if (item.inertia <= 0) throw new Error('Simo beam bending inertia must be greater than zero')
  })

  const command = resolvePythonCommand(options)
  const forceBendingVector = [0, 0, 0]
  activeLoadCases.forEach((item) => {
    forceBendingVector[item.direction] = item.value / (youngsModulus * item.inertia)
  })
  const forceBendingMagnitude = vectorLength(forceBendingVector)
  const transverseDirection = forceBendingMagnitude > 0
    ? vectorScale(forceBendingVector, 1 / forceBendingMagnitude)
    : [0, 0, 0]
  const solved = forceBendingMagnitude > 0
    ? await runSimoCase(command, {
      length,
      nodes: nodeCount,
      E: 1,
      I: 1,
      P: forceBendingMagnitude,
      loadType: 'end-force',
      loadAxis: 1
    }, options)
    : undefined

  const solvedPoints = solved && solved.points ? solved.points : []
  const pointCount = solvedPoints.length > 0 ? solvedPoints.length : nodeCount
  const nodeDisplacements = Array.from({ length: pointCount }, () => [0, 0, 0])
  const axialPositions = Array.from({ length: pointCount }, (item, index) => (
    pointCount <= 1 ? 0 : length * index / (pointCount - 1)
  ))
  const axisDirection = fixedEnd.free[axisIndex] >= fixedEnd.fixed[axisIndex] ? 1 : -1
  solvedPoints.forEach((point, index) => {
    axialPositions[index] = number(point[0], axialPositions[index])
    transverseDirection.forEach((component, direction) => {
      nodeDisplacements[index][direction] = number(point[1], 0) * component
    })
  })

  const maxDisplacement = nodeDisplacements.reduce((max, displacement) => {
    const norm = Math.sqrt(displacement.reduce((sum, value) => sum + value * value, 0))
    return Math.max(max, norm)
  }, 0)
  const preserveArcThreshold = number(process.env.SIMO_BEAM_PRESERVE_ARC_THRESHOLD, 0.05)
  const preserveArc = maxDisplacement >= length * preserveArcThreshold
  const maxRotation = number(solved && solved.stats && solved.stats.maxRotation, 0)
  const targetScale = maxDisplacement === 0 ? 1 : length * 0.25 / Math.abs(maxDisplacement)
  const visualScale = preserveArc ? 1 : Math.max(1, Math.min(targetScale, number(process.env.SIMO_BEAM_VISUAL_SCALE_MAX, process.env.BEAM_VISUAL_SCALE_MAX || 250000)))
  const baseSize = [number(section.width, 1), number(section.width, 1), number(section.height, 1)]
  baseSize[axisIndex] = length / Math.max(1, pointCount - 1)

  const segments = nodeDisplacements.map((displacement, index) => {
    const ratio = pointCount <= 1 ? 1 : index / (pointCount - 1)
    const s = axialPositions[index]
    return {
      center: toGlobalPoint(s, displacement, fixedEnd.fixed, axisIndex, axisDirection, visualScale),
      size: baseSize,
      color: [0.05 + 0.85 * ratio, 0.42, 0.9 - 0.7 * ratio, 0.92]
    }
  })

  return {
    solved: true,
    elementType: 'beam-simo',
    viewerSource: makeSegmentSource(segments),
    stats: {
      length,
      nodes: pointCount,
      youngsModulus,
      loadVector,
      loads: activeLoadCases.map((item) => ({
        direction: AXIS_NAMES[item.direction],
        value: item.value,
        inertia: item.inertia,
        equivalentEndMoment: item.moment
      })),
      forceBendingVector,
      forceBendingMagnitude,
      maxRotation,
      visualScale,
      preserveArc,
      maxDisplacement,
      segments: segments.length
    },
    message: `Simo fish-pole beam solved with ${activeLoadCases.length} tip force(s). Max displacement ${maxDisplacement.toExponential(6)} m. Tip rotation ${maxRotation.toExponential(3)} rad. Display scale ${visualScale.toExponential(3)}x.`
  }
}

const solveBeamSimoAnnotatedSource = (source, options) => solveBeamSimoModel(parseFemAnnotatedSource(source, options), options)

module.exports = {
  solveBeamSimoAnnotatedSource,
  solveBeamSimoModel
}
