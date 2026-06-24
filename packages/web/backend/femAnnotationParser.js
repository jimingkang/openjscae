const vm = require('vm')

const AXIS_INDEX = { x: 0, y: 1, z: 2 }
const DEFAULT_TOLERANCE = 0.05

const evaluateLiteralArgs = (argsText, lineNumber) => {
  try {
    const script = new vm.Script(`[${argsText}]`, { filename: `fem-annotation-line-${lineNumber}.js` })
    return script.runInNewContext(Object.create(null), { timeout: 1000 })
  } catch (error) {
    throw new Error(`Cannot parse primitive arguments on line ${lineNumber}: ${error.message}`)
  }
}

const toNumber = (value, fallback) => {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

const toVector = (value, fallback) => {
  if (!Array.isArray(value)) return fallback.slice()
  return [
    toNumber(value[0], fallback[0]),
    toNumber(value[1], fallback[1]),
    toNumber(value[2], fallback[2])
  ]
}

const toSizeVector = (value, fallback) => {
  if (typeof value === 'number') return [value, value, value]
  return toVector(value, fallback)
}

const boundsFromBox = (size, center) => {
  const half = size.map((value) => value / 2)
  return {
    min: center.map((value, index) => value - half[index]),
    max: center.map((value, index) => value + half[index])
  }
}

const boundsFromCylinder = (radius, height, center, axis) => {
  const bounds = { min: center.slice(), max: center.slice() }
  const axisIndex = AXIS_INDEX[axis] || 2
  for (let index = 0; index < 3; index++) {
    const extent = index === axisIndex ? height / 2 : radius
    bounds.min[index] -= extent
    bounds.max[index] += extent
  }
  return bounds
}

const boundsFromPoints = (points) => {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  points.forEach((point) => {
    for (let index = 0; index < 3; index++) {
      min[index] = Math.min(min[index], point[index])
      max[index] = Math.max(max[index], point[index])
    }
  })
  return { min, max }
}

const applyTranslate = (geometry, offset) => {
  if (geometry.center) geometry.center = geometry.center.map((value, index) => value + offset[index])
  if (geometry.start) geometry.start = geometry.start.map((value, index) => value + offset[index])
  if (geometry.end) geometry.end = geometry.end.map((value, index) => value + offset[index])
  geometry.bounds = {
    min: geometry.bounds.min.map((value, index) => value + offset[index]),
    max: geometry.bounds.max.map((value, index) => value + offset[index])
  }
  return geometry
}

const parseTranslate = (code, lineNumber) => {
  const start = code.indexOf('translate(')
  if (start === -1) return { offset: [0, 0, 0], primitiveCode: code }

  let depth = 0
  let commaIndex = -1
  let endIndex = -1
  const argsStart = start + 'translate('.length
  for (let index = argsStart; index < code.length; index++) {
    const char = code[index]
    if (char === '(' || char === '[' || char === '{') depth++
    if (char === ')' || char === ']' || char === '}') {
      if (depth === 0 && char === ')') {
        endIndex = index
        break
      }
      depth--
    }
    if (char === ',' && depth === 0) {
      commaIndex = index
      break
    }
  }

  if (commaIndex === -1) return { offset: [0, 0, 0], primitiveCode: code }

  depth = 0
  for (let index = commaIndex + 1; index < code.length; index++) {
    const char = code[index]
    if (char === '(' || char === '[' || char === '{') depth++
    if (char === ')' || char === ']' || char === '}') {
      if (depth === 0 && char === ')') {
        endIndex = index
        break
      }
      depth--
    }
  }

  if (endIndex === -1) return { offset: [0, 0, 0], primitiveCode: code }

  const offsetText = code.slice(argsStart, commaIndex).trim()
  const primitiveCode = code.slice(commaIndex + 1, endIndex).trim()
  const offset = evaluateLiteralArgs(offsetText, lineNumber)[0]

  return {
    offset: toVector(offset, [0, 0, 0]),
    primitiveCode
  }
}

const extractPrimitiveCall = (code) => {
  const primitiveNames = [
    'cube',
    'cuboid',
    'roundedCuboid',
    'cylinder',
    'roundedCylinder',
    'beam'
  ]
  for (const name of primitiveNames) {
    const start = code.indexOf(`${name}(`)
    if (start === -1) continue

    let depth = 0
    for (let index = start + name.length; index < code.length; index++) {
      const char = code[index]
      if (char === '(') depth++
      if (char === ')') depth--
      if (depth === 0) {
        return {
          name,
          argsText: code.slice(start + name.length + 1, index)
        }
      }
    }
  }
  return undefined
}

const parsePrimitive = (lineCode, index, lineNumber) => {
  const translated = parseTranslate(lineCode, lineNumber)
  const primitive = extractPrimitiveCall(translated.primitiveCode)
  if (!primitive) throw new Error(`No supported FEM primitive found on line ${lineNumber}`)

  const args = evaluateLiteralArgs(primitive.argsText, lineNumber)
  const id = `primitive_${index + 1}`

  if (primitive.name === 'cube' || primitive.name === 'cuboid' || primitive.name === 'roundedCuboid') {
    const options = args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) ? args[0] : {}
    const rawSize = Array.isArray(args[0]) ? args[0] : options.size
    const size = toSizeVector(rawSize, primitive.name === 'cube' ? [1, 1, 1] : [1, 1, 1])
    const center = toVector(options.center, [0, 0, 0])
    return applyTranslate({ id, type: 'box', size, center, bounds: boundsFromBox(size, center) }, translated.offset)
  }

  if (primitive.name === 'cylinder' || primitive.name === 'roundedCylinder') {
    const options = args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) ? args[0] : {}
    const radius = toNumber(options.radius, toNumber(options.r, 1))
    const height = toNumber(options.height, toNumber(options.h, 1))
    const center = toVector(options.center, [0, 0, 0])
    const axisVector = toVector(options.axis, [0, 0, 1])
    const axis = Math.abs(axisVector[0]) > 0 ? 'x' : Math.abs(axisVector[1]) > 0 ? 'y' : 'z'
    return applyTranslate({ id, type: 'cylinder', radius, height, center, axis: axisVector, bounds: boundsFromCylinder(radius, height, center, axis) }, translated.offset)
  }

  if (primitive.name === 'beam') {
    const start = toVector(args[0], [0, 0, 0])
    const end = toVector(args[1], [1, 0, 0])
    return applyTranslate({
      id,
      type: 'beam',
      start,
      end,
      element: { type: 'beam' },
      section: { type: 'rectangular', width: 1, height: 1 },
      bounds: boundsFromPoints([start, end])
    }, translated.offset)
  }

  throw new Error(`Unsupported FEM primitive ${primitive.name} on line ${lineNumber}`)
}

const splitFemDirectives = (commentText) => commentText
  .split('@fem:')
  .slice(1)
  .map((text) => text.replace(/\/\/\s*$/, '').trim())
  .filter(Boolean)

const selectorFromExpression = (geometry, expression) => {
  const match = expression.match(/\b([xyz])\s*=\s*(min|max|-?\d+(?:\.\d+)?)\b/i)
  if (!match) throw new Error(`Invalid FEM selector "${expression}"`)

  const axis = match[1].toLowerCase()
  const valueToken = match[2].toLowerCase()
  const axisIndex = AXIS_INDEX[axis]
  const value = valueToken === 'min'
    ? geometry.bounds.min[axisIndex]
    : valueToken === 'max'
      ? geometry.bounds.max[axisIndex]
      : Number(valueToken)

  return {
    type: 'plane',
    axis,
    value,
    tolerance: DEFAULT_TOLERANCE
  }
}

const parseFemDirective = (directive, geometry, index) => {
  const normalized = directive.replace(/\s+/g, ' ').trim()

  if (/^(fix|fixed)\b/i.test(normalized)) {
    const selectorText = normalized.replace(/^(fix|fixed)\b/i, '').trim()
    return {
      kind: 'fixed',
      value: {
        name: `fixed_${geometry.id}_${index + 1}`,
        selector: selectorFromExpression(geometry, selectorText),
        dof: ['x', 'y', 'z']
      }
    }
  }

  const elementMatch = normalized.match(/^element\s+(solid|beam-simo|beam|shell|plate)\b/i)
  if (elementMatch) {
    return {
      kind: 'element',
      value: {
        type: elementMatch[1].toLowerCase() === 'plate' ? 'shell' : elementMatch[1].toLowerCase()
      }
    }
  }

  const sectionMatch = normalized.match(/^section\s+rectangular\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/i)
  if (sectionMatch) {
    return {
      kind: 'section',
      value: {
        type: 'rectangular',
        width: Number(sectionMatch[1]),
        height: Number(sectionMatch[2])
      }
    }
  }

  const shellMatch = normalized.match(/^(shell|plate)\s+thickness\s*=?\s*(-?\d+(?:\.\d+)?)$/i)
  if (shellMatch) {
    return {
      kind: 'element',
      value: {
        type: 'shell',
        thickness: Number(shellMatch[2])
      }
    }
  }

  const loadMatch = normalized.match(/^load\s+(-?\d+(?:\.\d+)?)\s+(.+)$/i)
  if (loadMatch) {
    const magnitude = Number(loadMatch[1])
    const selector = selectorFromExpression(geometry, loadMatch[2])
    const vector = [0, 0, 0]
    vector[AXIS_INDEX[selector.axis]] = magnitude
    return {
      kind: 'force',
      value: {
        name: `load_${geometry.id}_${index + 1}`,
        selector,
        vector
      }
    }
  }

  const meshMatch = normalized.match(/^mesh\s+(-?\d+(?:\.\d+)?)$/i)
  if (meshMatch) {
    return { kind: 'mesh', value: { elementSize: Number(meshMatch[1]) } }
  }

  throw new Error(`Unsupported FEM directive "${directive}"`)
}

const parseFemAnnotatedSource = (source, options) => {
  const geometry = []
  const fixed = []
  const forces = []
  let mesh = { elementSize: 2 }

  source.split(/\r?\n/).forEach((line, lineIndex) => {
    if (!line.includes('@fem:')) return

    const commentStart = line.indexOf('//')
    if (commentStart === -1) throw new Error(`FEM annotations must be line comments on line ${lineIndex + 1}`)

    const lineCode = line.slice(0, commentStart).trim().replace(/[;,]\s*$/, '')
    const commentText = line.slice(commentStart)
    const primitive = parsePrimitive(lineCode, geometry.length, lineIndex + 1)

    splitFemDirectives(commentText).forEach((directive, directiveIndex) => {
      const parsed = parseFemDirective(directive, primitive, directiveIndex)
      if (parsed.kind === 'fixed') fixed.push(parsed.value)
      if (parsed.kind === 'force') forces.push(parsed.value)
      if (parsed.kind === 'mesh') mesh = Object.assign({}, mesh, parsed.value)
      if (parsed.kind === 'element') primitive.element = Object.assign({}, primitive.element, parsed.value)
      if (parsed.kind === 'section') primitive.section = parsed.value
    })

    geometry.push(Object.assign({}, primitive, { bounds: undefined }))
  })

  if (geometry.length === 0) throw new Error('No @fem annotations found. Add comments like // @fem: fix x=min // @fem: load 1000 z=max')

  const result = geometry.length === 1 ? geometry[0].id : 'fem_result'
  if (geometry.length > 1) {
    geometry.push({
      id: result,
      type: 'fuse',
      items: geometry.map((item) => item.id)
    })
  }

  return {
    name: options && options.filename ? String(options.filename).replace(/\.[^.]+$/, '') : 'jscad_fem_model',
    geometry,
    result,
    mesh,
    fem: { fixed, forces }
  }
}

const formatNumber = (value) => {
  const number = Number(value)
  return Number.isFinite(number) ? String(number) : '0'
}

const scadVector = (value) => `[${value.map(formatNumber).join(', ')}]`

const compileGeometryToScad = (geometry) => {
  if (geometry.element && (geometry.element.type === 'beam' || geometry.element.type === 'beam-simo')) {
    throw new Error('Beam elements are recognized, but the OpenSCAD/Gmsh solve route only supports solid tetra elements. Use a solid cube/cylinder for Solve FEM, or use the FreeCAD beam compiler path.')
  }
  if (geometry.element && geometry.element.type === 'shell') {
    throw new Error('Shell/plate elements are recognized, but the OpenSCAD/Gmsh solve route only supports solid tetra elements. Use solid tetra meshing or a FreeCAD shell compiler path.')
  }

  if (geometry.type === 'box') {
    return `translate(${scadVector(geometry.center || [0, 0, 0])}) cube(${scadVector(geometry.size || [1, 1, 1])});`
  }

  if (geometry.type === 'cylinder') {
    const axis = geometry.axis || [0, 0, 1]
    if (Math.abs(axis[0]) > 0 || Math.abs(axis[1]) > 0) {
      throw new Error('oscad2fem.py conversion currently supports z-axis cylinders only')
    }
    return `translate(${scadVector(geometry.center || [0, 0, 0])}) cylinder(h=${formatNumber(geometry.height)}, r=${formatNumber(geometry.radius)});`
  }

  return ''
}

const selectorLocation = (selector) => {
  if (!selector || selector.type !== 'plane') throw new Error('oscad2fem.py only supports plane selectors')
  if (selector.axis !== 'z') return formatNumber(selector.value)
  return selector.value >= 0 ? 'max' : 'min'
}

const compileFemModelToScad = (model) => {
  const geometry = model.geometry.filter((item) => item.type !== 'fuse')
  const fem = model.fem || {}
  const mesh = model.mesh || {}
  const lines = [
    '// Generated from JSCAD @fem annotations for oscad2fem.py'
  ]

  if (Number.isFinite(Number(mesh.elementSize))) {
    lines.push(`// @fem: mesh ${formatNumber(mesh.elementSize)}`)
  }

  ;(fem.fixed || []).forEach((item) => {
    const selector = item.selector || {}
    if (selector.type !== 'plane') throw new Error('oscad2fem.py only supports plane fixed selectors')
    lines.push(`// @fem: fix ${selector.axis}=${formatNumber(selector.value)}`)
  })

  ;(fem.forces || []).forEach((item) => {
    const selector = item.selector || {}
    const vector = item.vector || [0, 0, 0]
    if (selector.axis !== 'z') throw new Error('oscad2fem.py only supports z-axis loads')
    lines.push(`// @fem: load ${formatNumber(vector[2])} z=${selectorLocation(selector)}`)
  })

  lines.push('')
  if (geometry.length > 1) lines.push('union() {')
  geometry.forEach((item) => {
    const line = compileGeometryToScad(item)
    lines.push(geometry.length > 1 ? `  ${line}` : line)
  })
  if (geometry.length > 1) lines.push('}')

  return `${lines.join('\n')}\n`
}

const compileFemAnnotatedSourceToScad = (source, options) => compileFemModelToScad(parseFemAnnotatedSource(source, options))

const compileBeamGeometryToViewerLine = (geometry) => {
  const start = geometry.start || [0, 0, 0]
  const end = geometry.end || [1, 0, 0]
  const section = geometry.section || { width: 1, height: 1 }
  const delta = end.map((value, index) => value - start[index])
  const axisIndex = delta.reduce((best, value, index) => Math.abs(value) > Math.abs(delta[best]) ? index : best, 0)
  const length = Math.abs(delta[axisIndex])
  if (length <= 0) throw new Error('Beam length must be greater than zero')
  const midpoint = start.map((value, index) => (value + end[index]) / 2)
  const size = [section.width || 1, section.height || 1, section.height || 1]
  size[axisIndex] = length
  if (delta.some((value, index) => index !== axisIndex && Math.abs(value) > 1.0e-9)) {
    throw new Error('Beam preview currently supports axis-aligned beams only')
  }
  return `translate(${JSON.stringify(midpoint)}, cuboid({ size: ${JSON.stringify(size)} }))`
}

const compileFemModelToViewerSource = (model) => {
  const beamGeometry = model.geometry.filter((item) => item.element && (item.element.type === 'beam' || item.element.type === 'beam-simo'))
  if (beamGeometry.length === 0) return undefined
  const lines = beamGeometry.map(compileBeamGeometryToViewerLine)
  return `// Beam preview generated for the OpenJSCAD viewer.
const { cuboid } = require('@jscad/modeling').primitives
const { translate } = require('@jscad/modeling').transforms

const main = () => [
  ${lines.join(',\n  ')}
]

module.exports = { main }
`
}

const compileFemAnnotatedSourceToViewerSource = (source, options) => compileFemModelToViewerSource(parseFemAnnotatedSource(source, options))

module.exports = {
  compileFemAnnotatedSourceToScad,
  compileFemAnnotatedSourceToViewerSource,
  compileFemModelToScad,
  compileFemModelToViewerSource,
  parseFemAnnotatedSource
}
